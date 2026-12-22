const router = require("express").Router();
const { pool } = require("../db");
const { requireAuth } = require("../middleware/auth");
const { obtenerAnioActivo, fechaCR } = require("../utils/lectivo");
const { anioConsulta } = require("../utils/consulta-lectiva");

const INICIO = { oficio: 181, circular: 1, minuta: 88, proceso: 50, protocolo: 1 };

const TIPOS_PROTOCOLO = [
  "Pautas generales para protocolos de actuación en situaciones de violencia y riesgo",
  "Protocolo de actuación en situaciones de bullying",
  "Protocolo de atención del bullying contra la población LGTBI",
  "Protocolo de actuación en situaciones de hallazgo, tenencia y uso de armas",
  "Protocolo de actuación en situaciones de hallazgo, tenencia, consumo y tráfico de drogas",
  "Protocolo de actuación en situaciones de violencia física, psicológica, sexual, acoso y hostigamiento sexual",
  "Protocolo de atención a población estudiantil con lesiones autoinfligidas y/o riesgo por tentativa de suicidio",
  "Atención del embarazo y maternidad en personas menores de edad en el sistema educativo",
  "Protocolo de actuación institucional para restitución de derechos - víctimas de trata de personas",
  "Protocolo de actuación en situaciones de discriminación racial y xenofobia",
];

const ROLES_CONSEC = ['admin','auxiliar','orientador','profesor_guia','profesor','secretaria','administrativo'];

function canUse(req, res, next) {
  const u = req.session.usuario;
  if(!u) return res.status(401).json({ error:"No autorizado" });
  const fx = u.funciones_extra || [];
  if(ROLES_CONSEC.includes(u.rol) || fx.includes("profesor_guia") || fx.includes("orientador") ||
     fx.includes('comite_evaluacion') || fx.includes('comite_tecnico_asesor'))
    return next();
  return res.status(403).json({ error:"Sin permisos" });
}

function puedeCircular(u){
  const fx=u?.funciones_extra||[];
  return u?.rol==='secretaria' || fx.includes('comite_evaluacion') || fx.includes('comite_tecnico_asesor');
}

// ── LISTAR ───────────────────────────────────────────────────────────
router.get("/", requireAuth, canUse, async (req, res) => {
  const u = req.session.usuario;
  const esSecretaria = u.rol === "secretaria" || u.rol === "admin";
  const { tipo } = req.query;
  if(tipo==='circular' && !puedeCircular(u))
    return res.status(403).json({error:'Circular está disponible únicamente para Secretaría y el Comité de Evaluación/Técnico Asesor.'});
  let q = `
    SELECT c.*,
      u.nombre AS sol_nombre, u.primer_apellido AS sol_ap1, u.segundo_apellido AS sol_ap2,
      e.nombre AS est_nombre, e.primer_apellido AS est_ap1, e.segundo_apellido AS est_ap2, e.cedula AS est_cedula,
      s.nombre AS seccion_nombre
    FROM consecutivos c
    JOIN usuarios u ON u.id=c.solicitante_id
    LEFT JOIN estudiantes e ON e.id=c.estudiante_id
    LEFT JOIN secciones s ON s.id=c.seccion_id
    WHERE c.eliminado=false AND c.anio=$1
  `;
  const params = [await anioConsulta(req)];
  if(!puedeCircular(u)) q += ` AND c.tipo<>'circular'`;
  if(!esSecretaria){ params.push(u.id); q += ` AND c.solicitante_id=$${params.length}`; }
  if(tipo){ params.push(tipo); q += ` AND c.tipo=$${params.length}`; }
  q += " ORDER BY c.tipo, c.numero";
  const r = await pool.query(q, params);
  res.json(r.rows);
});

// ── CREAR — INSERT con número calculado dentro de la misma query ─────
// Usa un CTE que calcula y reserva el número en una sola operación atómica
router.post("/", requireAuth, canUse, async (req, res) => {
  const u = req.session.usuario;
  const { tipo, fecha, destinatario, motivo_oficio, solicitado_por_cargo,
          estudiante_id, solicitante_cargo, seccion_id, motivo_proceso,
          digitado_por_cargo, tipo_protocolo,
          solicitante_id: sol_id_body } = req.body;

  if(!tipo || !INICIO[tipo]) return res.status(400).json({ error:"Tipo inválido" });
  if(tipo==='circular' && !puedeCircular(u))
    return res.status(403).json({error:'Solo Secretaría y el Comité de Evaluación/Técnico Asesor pueden reservar circulares.'});

  // Bloqueo: los consecutivos de tipo "proceso" y "protocolo" se asignan
  // exclusivamente desde sus módulos correspondientes (Debidos Procesos y
  // Protocolos), que llaman a asignarConsecutivoInterno directamente.
  // Esto evita duplicación con los expedientes asociados.
  if(tipo === "proceso"){
    return res.status(400).json({
      error: "Los consecutivos de Debido Proceso se generan automáticamente desde el módulo ⚖️ Debidos Procesos al iniciar el acta de apertura."
    });
  }
  if(tipo === "protocolo"){
    return res.status(400).json({
      error: "Los consecutivos de Protocolo se generan automáticamente desde el módulo 🛡️ Protocolos al iniciar un nuevo protocolo."
    });
  }

  const solicitante_id = (u.rol === "secretaria" && sol_id_body) ? sol_id_body : u.id;
  const anio = await obtenerAnioActivo();
  const inicio = anio >= 2027 ? 1 : INICIO[tipo];
  const fechaVal = fecha || fechaCR();

  // Reintentos con backoff — sin LOCK TABLE para evitar deadlocks
  for(let intento = 0; intento < 10; intento++){
    if(intento > 0){
      // Espera aleatoria entre 20-150ms para evitar que dos usuarios reintenten al mismo tiempo
      await new Promise(r => setTimeout(r, 20 + Math.random() * 130));
    }
    try {
      // Busca únicamente candidatos reales (inicio y sucesores de números
      // existentes). Nunca materializa una serie gigante en PostgreSQL.
      const r = await pool.query(`
        WITH candidatos AS (
          SELECT $1::int AS numero
          UNION ALL
          SELECT c.numero+1 FROM consecutivos c
          WHERE c.tipo=$2 AND c.anio=$14 AND c.eliminado=false AND c.numero >= $1
        ), siguiente AS (
          SELECT MIN(c.numero)::int AS numero FROM candidatos c
          WHERE NOT EXISTS (
            SELECT 1 FROM consecutivos usados
            WHERE usados.tipo=$2 AND usados.anio=$14 AND usados.numero=c.numero AND usados.eliminado=false
          )
        )
        INSERT INTO consecutivos
          (tipo, numero, solicitante_id, fecha, destinatario, motivo_oficio, solicitado_por_cargo,
           estudiante_id, solicitante_cargo, seccion_id, motivo_proceso,
           digitado_por_cargo, tipo_protocolo, anio)
        SELECT $2, siguiente.numero, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14
        FROM siguiente
        WHERE siguiente.numero IS NOT NULL
        RETURNING *
      `, [inicio, tipo, solicitante_id, fechaVal,
          destinatario||null, motivo_oficio||null, solicitado_por_cargo||null,
          estudiante_id||null, solicitante_cargo||null, seccion_id||null, motivo_proceso||null,
          digitado_por_cargo||null, tipo_protocolo||null,anio]);

      if(r.rows.length === 0){
        return res.status(400).json({ error:`No hay consecutivos disponibles para ${tipo}` });
      }

      return res.json({ ok:true, consecutivo: r.rows[0], numero: r.rows[0].numero });

    } catch(e) {
      // Solo reintentar en colisión de unicidad
      if(e.code === "23505"){
        continue;
      }
      return res.status(500).json({ error: e.message });
    }
  }

  return res.status(409).json({ error:"No se pudo asignar. Intente de nuevo." });
});

// ── ELIMINAR ─────────────────────────────────────────────────────────
router.delete("/:id", requireAuth, canUse, async (req, res) => {
  const { justificacion } = req.body || {};
  if(!justificacion || !justificacion.trim())
    return res.status(400).json({ error:"La justificación es obligatoria." });
  const u = req.session.usuario;
  const r = await pool.query("SELECT solicitante_id,tipo,anio FROM consecutivos WHERE id=$1", [req.params.id]);
  if(!r.rows.length) return res.status(404).json({ error:"No encontrado" });
  if(Number(r.rows[0].anio)!==await obtenerAnioActivo())
    return res.status(403).json({error:"El consecutivo histórico está disponible solo para consulta."});
  if(r.rows[0].tipo==='circular' && !puedeCircular(u))
    return res.status(403).json({error:'Sin permiso para modificar circulares.'});
  const esSecretaria = u.rol === "secretaria" || u.rol === "admin";
  if(!esSecretaria && r.rows[0].solicitante_id !== u.id)
    return res.status(403).json({ error:"Solo podés eliminar tus propios consecutivos" });
  await pool.query(
    "UPDATE consecutivos SET eliminado=true, justificacion_eliminacion=$1 WHERE id=$2",
    [justificacion.trim(), req.params.id]
  );
  res.json({ ok:true });
});

// ── TIPOS DE PROTOCOLO ───────────────────────────────────────────────
router.get("/tipos-protocolo", requireAuth, (req, res) => {
  res.json(TIPOS_PROTOCOLO);
});

// Helper exportable: asigna un consecutivo programáticamente desde otros módulos.
// Devuelve { id, numero } o lanza error.
async function asignarConsecutivoInterno(tipo, solicitanteId, datos = {}, db = pool) {
  if (!INICIO[tipo]) throw new Error(`Tipo de consecutivo inválido: ${tipo}`);
  const anio = datos.anio ?? await obtenerAnioActivo(db);
  const inicio = anio >= 2027 ? 1 : INICIO[tipo];
  const fechaVal = fechaCR();
  for (let intento = 0; intento < 10; intento++) {
    if (intento > 0) await new Promise(r => setTimeout(r, 20 + Math.random() * 130));
    try {
      const r = await db.query(`
        WITH candidatos AS (
          SELECT $1::int AS numero
          UNION ALL
          SELECT c.numero+1 FROM consecutivos c
          WHERE c.tipo=$2 AND c.anio=$8 AND c.eliminado=false AND c.numero >= $1
        ), siguiente AS (
          SELECT MIN(c.numero)::int AS numero FROM candidatos c
          WHERE NOT EXISTS (
            SELECT 1 FROM consecutivos usados
            WHERE usados.tipo=$2 AND usados.anio=$8 AND usados.numero=c.numero AND usados.eliminado=false
          )
        )
        INSERT INTO consecutivos
          (tipo, numero, solicitante_id, fecha,
           estudiante_id, motivo_proceso, seccion_id, anio)
        SELECT $2, siguiente.numero, $3, $4, $5, $6, $7, $8
        FROM siguiente
        WHERE siguiente.numero IS NOT NULL
        ON CONFLICT DO NOTHING
        RETURNING id, numero
      `, [inicio, tipo, solicitanteId, fechaVal,
          datos.estudiante_id || null, datos.motivo_proceso || null, datos.seccion_id || null, anio]);
      if (!r.rows.length) continue;
      return r.rows[0];
    } catch (e) {
      if (e.code === "23505") continue; // colisión: reintentar
      throw e;
    }
  }
  throw new Error("No se pudo asignar consecutivo tras múltiples intentos");
}

module.exports = router;
module.exports.asignarConsecutivoInterno = asignarConsecutivoInterno;
