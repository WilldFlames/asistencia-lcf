const router = require("express").Router();
const { pool } = require("../db");
const { requireAuth, requireRol, tieneRol } = require("../middleware/auth");
const { obtenerAnioActivo } = require("../utils/lectivo");

// Fecha actual en Costa Rica (UTC-6)
function fechaCR(){
  const ahora = new Date();
  const offsetCR = -6 * 60; // minutos
  const localMs = ahora.getTime() + (ahora.getTimezoneOffset() + offsetCR) * 60000;
  return new Date(localMs).toISOString().slice(0,10);
}
// Hora actual en Costa Rica
function horaCR(){
  const ahora = new Date();
  const offsetCR = -6 * 60;
  const localMs = ahora.getTime() + (ahora.getTimezoneOffset() + offsetCR) * 60000;
  const local = new Date(localMs);
  const h = String(local.getUTCHours()).padStart(2,'0');
  const m = String(local.getUTCMinutes()).padStart(2,'0');
  return `${h}:${m}`;
}

// Quién puede registrar escaneo: cocinera, admin, miembros del comité comedor
function canRegistrar(req, res, next){
  const u = req.session.usuario;
  if(!u) return res.status(401).json({ error:"No autorizado" });
  if(u.rol==="admin" || u.rol==="cocinera") return next();
  pool.query("SELECT 1 FROM comedor_comite WHERE usuario_id=$1", [u.id])
    .then(r => r.rows.length ? next() : res.status(403).json({ error:"Sin permisos para escanear" }))
    .catch(() => res.status(403).json({ error:"Sin permisos para escanear" }));
}

// Quién puede ver reportes: admin, comité comedor, auxiliar
function requireComedor(req, res, next){
  const u = req.session.usuario;
  if(!u) return res.status(401).json({ error:"No autorizado" });
  if(u.rol==="admin" || u.rol==="cocinera") return next();
  pool.query("SELECT 1 FROM comedor_comite WHERE usuario_id=$1", [u.id])
    .then(r => r.rows.length ? next() : res.status(403).json({ error:"Sin permisos" }))
    .catch(() => res.status(403).json({ error:"Sin permisos" }));
}

// Acceso institucional al Carnet: administrador o integrante registrado del
// Comité de Comedor. La cocinera conserva su acceso operativo al comedor,
// pero no obtiene por ese solo rol las listas completas para carnets.
function requireCarnetComite(req, res, next){
  const u = req.session.usuario;
  if(!u) return res.status(401).json({ error:"No autorizado" });
  if(u.rol === "admin") return next();
  pool.query("SELECT 1 FROM comedor_comite WHERE usuario_id=$1", [u.id])
    .then(r => r.rows.length ? next() : res.status(403).json({ error:"Sin permisos para administrar carnets" }))
    .catch(next);
}

// ── ESTUDIANTES DEL COMEDOR (con estado de asistencia del día) ───────
router.get("/estudiantes", requireAuth, async (req, res) => {
  const u = req.session.usuario;
  const fecha = req.query.fecha || fechaCR();
  const seccionId = req.query.seccion_id || null;
  const activo=await obtenerAnioActivo();
  const anio=parseInt(req.query.anio)||activo;

  // Si es orientador → solo sus secciones asignadas
  const esOrientador = u.rol === 'orientador' || u.rol === 'profesor_guia';
  let whereSeccion = '';
  let params = [fecha,anio,activo];

  if (esOrientador) {
    // Obtener secciones donde este usuario es orientador (tabla seccion_orientador)
    const secsR = await pool.query(
      "SELECT seccion_id FROM seccion_orientador WHERE orientador_id=$1", [u.id]
    );
    if (!secsR.rows.length) return res.json([]);
    const secIds = secsR.rows.map(r => r.seccion_id);
    params.push(secIds);
    whereSeccion = `AND e.seccion_id = ANY($${params.length}::int[])`;
  } else if (seccionId) {
    params.push(seccionId);
    whereSeccion = `AND e.seccion_id=$${params.length}`;
  }

  const r = await pool.query(`
    SELECT e.id, e.cedula, e.nombre, e.primer_apellido, e.segundo_apellido,
      CASE WHEN $2=$3 THEN COALESCE(bca.estado='aprobado',e.becado)
        ELSE COALESCE(bca.estado='aprobado',false) END AS becado,
      bca.estado AS beca_estado,s.nombre AS seccion_nombre,
      ca.id AS asistencia_id, ca.registrado_por
    FROM estudiantes e
    LEFT JOIN secciones s ON s.id=e.seccion_id
    LEFT JOIN becas_comedor_anio bca ON bca.estudiante_id=e.id AND bca.anio=$2
    LEFT JOIN comedor_asistencia ca ON ca.estudiante_id=e.id AND ca.fecha=$1
    WHERE e.activo=true AND (e.archivado=false OR e.archivado IS NULL) ${whereSeccion}
    ORDER BY e.primer_apellido, e.segundo_apellido, e.nombre
  `, params);
  res.json(r.rows);
});

// ── ESCANEO DE CÉDULA (cocinera / admin) ─────────────────────────────
router.post("/escaneo", canRegistrar, async (req, res) => {
  const { cedula } = req.body;
  if(!cedula) return res.status(400).json({ error:"Cédula requerida" });
  const fecha = fechaCR();   // ← Fecha Costa Rica
  const hora  = horaCR();
  const anio=await obtenerAnioActivo();

  const estR = await pool.query(`
    SELECT e.*,COALESCE(b.estado='aprobado',e.becado) AS becado,s.nombre AS seccion_nombre
    FROM estudiantes e
    LEFT JOIN secciones s ON s.id=e.seccion_id
    LEFT JOIN becas_comedor_anio b ON b.estudiante_id=e.id AND b.anio=$2
    WHERE e.cedula=$1 AND e.activo=true AND (e.archivado=false OR e.archivado IS NULL)
  `, [cedula.trim(),anio]);

  if(!estR.rows.length) return res.status(404).json({ error:"Estudiante no encontrado en el sistema" });
  const est = estR.rows[0];

  // Verificar si ya comió hoy
  const ya = await pool.query("SELECT id FROM comedor_asistencia WHERE estudiante_id=$1 AND fecha=$2", [est.id, fecha]);
  const nuevo = ya.rows.length === 0;

  if(nuevo){
    await pool.query(`
      INSERT INTO comedor_asistencia (estudiante_id, fecha, tipo, registrado_por)
      VALUES ($1,$2,$3,$4)
    `, [est.id, fecha, est.becado ? 'becado' : 'regular', req.session.usuario.id]);
  }

  res.json({
    ok:true,nuevo,hora,estudiante:est,
    repetido:!nuevo,
    alerta:!nuevo?"El estudiante ya había sido registrado hoy. No se agregó una segunda ración.":null
  });
});

// ── ESTADÍSTICAS DEL ESCÁNER (cocinera/admin) ───────────────────────
router.get("/stats/:fecha", requireAuth, async (req, res) => {
  const r = await pool.query(`
    SELECT
      COUNT(*) AS total,
      COUNT(*) FILTER (WHERE ca.tipo='becado') AS becados,
      COUNT(*) FILTER (WHERE ca.tipo='regular') AS regulares
    FROM comedor_asistencia ca
    JOIN estudiantes e ON e.id=ca.estudiante_id
    WHERE ca.fecha=$1
  `, [req.params.fecha]);
  res.json(r.rows[0]||{total:0,becados:0,regulares:0});
});

// ── ASISTENCIA DEL DÍA COMPLETA (reporte) ───────────────────────────
router.get("/asistencia/:fecha", requireAuth, async (req, res) => {
  const r = await pool.query(`
    SELECT ca.*, e.nombre, e.primer_apellido, e.segundo_apellido, e.cedula, ca.tipo='becado' AS becado,
      s.nombre AS seccion_nombre
    FROM comedor_asistencia ca
    JOIN estudiantes e ON e.id=ca.estudiante_id
    LEFT JOIN secciones s ON s.id=e.seccion_id
    WHERE ca.fecha=$1
    ORDER BY e.primer_apellido, e.segundo_apellido, e.nombre
  `, [req.params.fecha]);
  res.json(r.rows);
});

// ── REPORTE POR PERÍODO ──────────────────────────────────────────────
router.get("/reporte", requireComedor, async (req, res) => {
  const { desde, hasta } = req.query;
  if(!desde||!hasta) return res.status(400).json({ error:"Fechas requeridas" });
  const resumen = await pool.query(`
    SELECT ca.fecha,
      COUNT(*) FILTER (WHERE ca.tipo='becado') AS becados,
      COUNT(*) FILTER (WHERE ca.tipo='regular') AS regulares,
      COUNT(*) AS total
    FROM comedor_asistencia ca
    JOIN estudiantes e ON e.id=ca.estudiante_id
    WHERE ca.fecha BETWEEN $1 AND $2
    GROUP BY ca.fecha ORDER BY ca.fecha
  `, [desde, hasta]);
  res.json({ resumen: resumen.rows });
});

// ── CARNET INSTITUCIONAL PARA EL COMITÉ DE COMEDOR ───────────────
// Estas rutas son deliberadamente exclusivas del módulo Carnet. Un miembro
// del comité necesita generar carnets de todo el colegio, aunque como docente
// solo atienda algunas secciones. No se amplían sus permisos generales sobre
// asistencia, calificaciones, expedientes ni el resto de /api/estudiantes.
router.get("/carnet/secciones", requireCarnetComite, async (req, res) => {
  const anio = await obtenerAnioActivo();
  const r = await pool.query(`
    SELECT s.id, s.nombre, s.nivel
    FROM secciones s
    JOIN secciones_anio sa ON sa.seccion_id=s.id
    WHERE sa.anio=$1 AND sa.activa=true
    ORDER BY s.nivel, s.nombre
  `, [anio]);
  res.json(r.rows);
});

router.get("/carnet/estudiantes", requireCarnetComite, async (req, res) => {
  const seccionId = Number(req.query.seccion_id);
  if(!Number.isInteger(seccionId) || seccionId <= 0)
    return res.status(400).json({ error:"Sección inválida" });

  const r = await pool.query(`
    SELECT e.id, e.cedula, e.nombre, e.primer_apellido,
      e.segundo_apellido, e.fecha_nacimiento, e.seccion_id, e.subgrupo,
      e.becado, s.nombre AS seccion_nombre,
      COALESCE(OCTET_LENGTH(e.foto_url) > 0, false) AS tiene_foto
    FROM estudiantes e
    LEFT JOIN secciones s ON s.id=e.seccion_id
    WHERE e.seccion_id=$1
      AND e.activo=true
      AND (e.archivado=false OR e.archivado IS NULL)
    ORDER BY e.primer_apellido, e.segundo_apellido, e.nombre
  `, [seccionId]);
  res.json(r.rows);
});

router.get("/carnet/fotos", requireCarnetComite, async (req, res) => {
  const ids = String(req.query.ids || "").split(",")
    .map(valor => Number.parseInt(valor, 10))
    .filter(id => Number.isInteger(id) && id > 0)
    .slice(0, 100);
  if(!ids.length) return res.json({});

  const r = await pool.query(`
    SELECT id, foto_url
    FROM estudiantes
    WHERE id=ANY($1::int[])
      AND activo=true
      AND (archivado=false OR archivado IS NULL)
  `, [ids]);
  const fotos = {};
  for(const row of r.rows) fotos[row.id] = row.foto_url || null;
  res.json(fotos);
});

// ── GESTIÓN COMITÉ DE COMEDOR ────────────────────────────────────────
router.get("/comite", requireAuth, async (req, res) => {
  const r = await pool.query(`
    SELECT cc.*, u.nombre, u.primer_apellido, u.segundo_apellido, u.cedula, u.rol, u.id AS usuario_id
    FROM comedor_comite cc JOIN usuarios u ON u.id=cc.usuario_id
  `);
  res.json(r.rows);
});

router.post("/comite", requireRol("admin"), async (req, res) => {
  const { usuario_id } = req.body;
  if(!usuario_id) return res.status(400).json({ error:"usuario_id requerido" });
  // Insertar nuevo miembro sin borrar los existentes (antes borraba TODO el comité)
  const existe = await pool.query("SELECT 1 FROM comedor_comite WHERE usuario_id=$1", [usuario_id]);
  if(existe.rows.length) return res.status(409).json({ error:"Este usuario ya está en el comité." });
  await pool.query("INSERT INTO comedor_comite (usuario_id) VALUES ($1)", [usuario_id]);
  res.json({ ok: true });
});

router.delete("/comite/:id", requireRol("admin"), async (req, res) => {
  await pool.query("DELETE FROM comedor_comite WHERE id=$1", [req.params.id]);
  res.json({ ok: true });
});

// ── ACTUALIZAR BECAS (orientador) ────────────────────────────────────
router.post("/actualizar-becas", requireAuth, async (req, res) => {
  const u = req.session.usuario;
  const fx = u.funciones_extra || [];
  const puede = u.rol==="orientador" || fx.includes("orientador") || u.rol==="admin" || u.rol==="auxiliar";
  if(!puede) return res.status(403).json({ error:"Sin permisos" });

  const { ids_con_beca, ids_sin_beca } = req.body;
  const activo=await obtenerAnioActivo();
  const anio=parseInt(req.body.anio)||activo;
  if(!Array.isArray(ids_con_beca)||!Array.isArray(ids_sin_beca))
    return res.status(400).json({ error:"Datos inválidos" });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if(ids_con_beca.length) await client.query(`INSERT INTO becas_comedor_anio(estudiante_id,anio,estado,actualizado_por)
      SELECT UNNEST($1::int[]),$2,'aprobado',$3 ON CONFLICT(estudiante_id,anio) DO UPDATE SET
      estado='aprobado',actualizado_por=$3,updated_at=NOW()`,[ids_con_beca,anio,u.id]);
    if(ids_sin_beca.length) await client.query(`INSERT INTO becas_comedor_anio(estudiante_id,anio,estado,actualizado_por)
      SELECT UNNEST($1::int[]),$2,'rechazado',$3 ON CONFLICT(estudiante_id,anio) DO UPDATE SET
      estado='rechazado',actualizado_por=$3,updated_at=NOW()`,[ids_sin_beca,anio,u.id]);
    if(anio===activo){
      if(ids_con_beca.length) await client.query("UPDATE estudiantes SET becado=true WHERE id=ANY($1::int[])",[ids_con_beca]);
      if(ids_sin_beca.length) await client.query("UPDATE estudiantes SET becado=false WHERE id=ANY($1::int[])",[ids_sin_beca]);
    }
    await client.query("COMMIT");
    res.json({ ok:true, con_beca: ids_con_beca.length, sin_beca: ids_sin_beca.length });
  } catch(e) {
    await client.query("ROLLBACK");
    res.status(500).json({ error: e.message });
  } finally {
    client.release();
  }
});

module.exports = router;
