const router = require("express").Router();
const { pool } = require("../db");
const { requireAuth, requireRol } = require("../middleware/auth");
const { obtenerAnioActivo } = require("../utils/lectivo");
const { notificarEstudiante } = require("../utils/push-familias");
const { exigirAccesoEstudiante } = require("../utils/acceso-estudiantes");
const { sincronizarExpedienteConductaAbierto } = require("../utils/sincronizar-expediente-conducta");

const canManage = requireRol("admin","auxiliar","profesor_guia");

// ── INFRACCIONES (catálogo) ───────────────────────────────────────────────────
router.get("/infracciones", requireAuth, async (req, res) => {
  const r = await pool.query("SELECT * FROM infracciones ORDER BY tipo, puntos, id");
  res.json(r.rows);
});

// ── BOLETAS DE UN ESTUDIANTE ──────────────────────────────────────────────────
router.get("/estudiante/:id", requireAuth, exigirAccesoEstudiante(req=>req.params.id), async (req, res) => {
  const { desde, hasta } = req.query;
  const anio = await obtenerAnioActivo();
  let sql = `
    SELECT b.*,
      i.tipo AS infraccion_tipo,
      i.puntos,
      i.descripcion AS infraccion_desc,
      COALESCE(m.nombre,h.materia_nombre) AS materia_nombre,
      u.nombre AS prof_nombre,
      u.primer_apellido AS prof_ap1,
      u.segundo_apellido AS prof_ap2,
      r.nombre AS reg_nombre,
      r.primer_apellido AS reg_ap1,
      r.segundo_apellido AS reg_ap2,
      r.rol AS reg_rol,
      ap.nombre AS apoyo_nombre,
      ap.primer_apellido AS apoyo_ap1,
      ap.segundo_apellido AS apoyo_ap2,
      ap.rol AS apoyo_rol,
      dp.numero AS debido_proceso_numero,
      dp.anio AS debido_proceso_anio,h.responsable_nombre AS responsable_historico
    FROM boletas_conducta b
    JOIN infracciones i ON i.id = b.infraccion_id
    LEFT JOIN asignaciones a ON a.id = b.asignacion_id
    LEFT JOIN materias m ON m.id = a.materia_id
    LEFT JOIN usuarios u ON u.id = a.profesor_id
    JOIN usuarios r ON r.id = b.registrado_por
    LEFT JOIN usuarios ap ON ap.id = b.usuario_apoyo_id
    LEFT JOIN debidos_procesos dp ON dp.id = b.debido_proceso_id
    LEFT JOIN expediente_conducta_detalle h ON h.estudiante_id=b.estudiante_id AND h.boleta_origen_id=b.id
    WHERE b.estudiante_id = $1
      AND (b.debido_proceso_id IS NULL OR dp.estado='resuelto'
        OR (dp.estado IN ('pendiente_archivo','archivado') AND dp.estado_previo_archivo='resuelto'))
  `;
  const params = [req.params.id];
  if(!desde || !hasta){
    params.push(anio);
    sql += ` AND EXTRACT(YEAR FROM b.fecha)::int=$${params.length}`;
  }
  if (desde) { params.push(desde); sql += ` AND b.fecha >= $${params.length}`; }
  if (hasta) { params.push(hasta); sql += ` AND b.fecha <= $${params.length}`; }
  sql += " ORDER BY b.fecha DESC, b.created_at DESC";

  const r = await pool.query(sql, params);
  const totalRebajado = r.rows.reduce((s, b) => s + (b.puntos || 0), 0);
  const notaConduccion = Math.max(0, 100 - totalRebajado);

  res.json({ boletas: r.rows, totalRebajado, notaConducta: notaConduccion });
});

// Datos autorrellenables para la notificación de condición aplazada.
router.get("/estudiante/:id/carta-aplazado", requireAuth, exigirAccesoEstudiante(req=>req.params.id), async (req,res)=>{
  const r=await pool.query(`SELECT e.id,e.cedula,e.nombre,e.primer_apellido,e.segundo_apellido,
      s.id AS seccion_id,s.nombre AS seccion_nombre,s.nivel,
      ug.nombre AS guia_nombre,ug.primer_apellido AS guia_ap1,ug.segundo_apellido AS guia_ap2
    FROM estudiantes e LEFT JOIN secciones s ON s.id=e.seccion_id
    LEFT JOIN seccion_guia sg ON sg.seccion_id=s.id
    LEFT JOIN usuarios ug ON ug.id=sg.profesor_id
    WHERE e.id=$1`,[req.params.id]);
  if(!r.rows.length) return res.status(404).json({error:"Estudiante no encontrado."});
  res.json(r.rows[0]);
});

// Resultado anual definitivo después del Trabajo Educativo Sustitutivo. No
// altera ni borra boletas de ningún período; únicamente permite que Conducta
// muestre la nota final oficial cuando el expediente ya fue concluido.
router.get("/estudiante/:id/resultado-tes", requireAuth, exigirAccesoEstudiante(req=>req.params.id), async (req,res)=>{
  const anio=Number(req.query.anio)||await obtenerAnioActivo();
  const r=await pool.query(`SELECT numero,anio,estado,resultado_tes,calificacion_tes,nota_final_conducta
    FROM expedientes_conducta_tes WHERE estudiante_id=$1 AND anio=$2
      AND estado IN ('cerrado_aprobado','cerrado_no_aprobado') LIMIT 1`,[req.params.id,anio]);
  res.json(r.rows[0]||null);
});

// ── REGISTRAR BOLETA ──────────────────────────────────────────────────────────
// Una boleta puede atribuirse a:
//   - Una asignación (materia + profesor)  → asignacion_id
//   - Un orientador/auxiliar/administrativo → usuario_apoyo_id
//   - Nadie en particular (la atiende solo el guía) → ambos null
// Son mutuamente excluyentes; si llegan los dos, ganan en orden: asignación primero.
router.post("/", canManage, async (req, res) => {
  const { estudiante_id, infraccion_id, asignacion_id, usuario_apoyo_id, fecha, observacion } = req.body;
  if (!estudiante_id || !infraccion_id || !fecha)
    return res.status(400).json({ error: "Estudiante, infracción y fecha son requeridos" });

  const asigFinal  = asignacion_id ? +asignacion_id : null;
  const apoyoFinal = (!asigFinal && usuario_apoyo_id) ? +usuario_apoyo_id : null;

  let r;
  try {
    r = await pool.query(`
    INSERT INTO boletas_conducta (estudiante_id, infraccion_id, asignacion_id, usuario_apoyo_id, registrado_por, fecha, observacion)
    VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id,periodo_conducta
    `, [estudiante_id, infraccion_id, asigFinal, apoyoFinal, req.session.usuario.id, fecha, observacion||""]);
  } catch (e) {
    if(e.constraint==="boleta_periodo_lectivo")
      return res.status(400).json({error:e.message});
    if(e.code==="22007" || e.code==="22008")
      return res.status(400).json({error:"Ingresá una fecha válida para la boleta."});
    console.error("guardar boleta:",e.message);
    return res.status(500).json({error:"No se pudo guardar la boleta."});
  }
  const anioBoleta=Number(String(fecha).slice(0,4))||await obtenerAnioActivo();
  await sincronizarExpedienteConductaAbierto(estudiante_id,anioBoleta);
  await notificarEstudiante(estudiante_id, {
    title: "Nueva boleta de conducta",
    body: "Se registró una boleta de conducta para {estudiante}. Ingrese al portal para revisar la información.",
    url: "/?app=familias&abrir=conducta",
    tag: `boleta-conducta-${r.rows[0].id}`,
  });
  res.json({ ok: true, id: r.rows[0].id, periodo: r.rows[0].periodo_conducta });
});

// ── ELIMINAR BOLETA ───────────────────────────────────────────────────────────
router.delete("/:id", canManage, async (req, res) => {
  const borrada=await pool.query("DELETE FROM boletas_conducta WHERE id=$1 RETURNING estudiante_id,fecha::text", [req.params.id]);
  if(borrada.rows.length){
    const x=borrada.rows[0], anioBoleta=Number(String(x.fecha).slice(0,4))||await obtenerAnioActivo();
    await sincronizarExpedienteConductaAbierto(x.estudiante_id,anioBoleta);
  }
  res.json({ ok: true });
});

// ── ASIGNACIONES DEL USUARIO ACTUAL (para selector de materia) ────────────────
// Devuelve opciones para el selector "Asignar a" al registrar una boleta.
// Incluye:
//   - Asignaciones materia+profesor de la sección (lo de toda la vida).
//   - Personal de apoyo (orientadores, auxiliares, administrativos) sin materia,
//     para que también puedan figurar como quien atendió la boleta.
// El frontend agrupa por tipo con optgroup.
router.get("/mis-asignaciones/:seccion_id", requireAuth, async (req, res) => {
  const anio = await obtenerAnioActivo();
  // Asignaciones reales (profesor + materia en esa sección)
  const asig = await pool.query(`
    SELECT a.id, m.nombre AS materia_nombre,
           u.nombre AS prof_nombre, u.primer_apellido AS prof_ap1, u.segundo_apellido AS prof_ap2
    FROM asignaciones a
    JOIN materias m ON m.id = a.materia_id
    JOIN usuarios u ON u.id = a.profesor_id
    WHERE a.seccion_id = $1 AND a.anio=$2
    ORDER BY m.nombre
  `, [req.params.seccion_id, anio]);

  // Personal de apoyo: orientadores, auxiliares, administrativos
  // (activos, sin importar la sección).
  let apoyo = { rows: [] };
  try {
    apoyo = await pool.query(`
      SELECT id, nombre, primer_apellido, segundo_apellido, rol
      FROM usuarios
      WHERE activo = true
        AND rol IN ('orientador','auxiliar','administrativo')
      ORDER BY rol, nombre, primer_apellido, segundo_apellido
    `);
  } catch (e) {
    // Si la columna 'activo' no existe en algún ambiente antiguo, cae al
    // catch y devolvemos lista vacía de apoyo en lugar de romper la pantalla.
    console.error("conducta mis-asignaciones apoyo:", e.message);
  }

  res.json({
    asignaciones: asig.rows,
    apoyo: apoyo.rows,
  });
});

module.exports = router;
