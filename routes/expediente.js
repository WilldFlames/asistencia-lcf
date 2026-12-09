const router = require("express").Router();
const { pool } = require("../db");
const { requireAuth, requireRol, tieneRol } = require("../middleware/auth");
const { obtenerAnioActivo } = require("../utils/lectivo");
const { calcularPromedioEstudianteArchivado } = require("./calificaciones");

const { cuposSeparadosVigentes } = require("../utils/cupos-matricula");

const canManage = requireRol("admin","auxiliar");
const canReadAcademic = requireRol("admin","auxiliar","profesor","profesor_guia","orientador");

function esDocenteArchivo(usuario){
  return !tieneRol(usuario,["admin","auxiliar"])
    && tieneRol(usuario,["profesor","profesor_guia","orientador"]);
}

function aportePonderado(nota,peso){
  if(nota===null||nota===undefined||peso===null||peso===undefined) return null;
  return Number(nota)*Number(peso)/100;
}

function promedioTieneDatos(est){
  const rubros=est?.rubros||{};
  if(est?.modo_simplificado) return Object.values(rubros).some(r=>r?.nota_100!==null&&r?.nota_100!==undefined);
  return Object.values(rubros).some(r=>Number(r?.cant_con_nota||0)>0);
}

// ── BUSCAR ESTUDIANTE POR CÉDULA ──────────────────────────────────────────────
router.get("/buscar/:cedula", requireAuth, async (req, res) => {
  const r = await pool.query(`
    SELECT e.*, s.nombre AS seccion_nombre, s.nivel
    FROM estudiantes e
    LEFT JOIN secciones s ON s.id=e.seccion_id
    WHERE e.cedula=$1
  `, [req.params.cedula.trim()]);
  if (!r.rows.length) return res.status(404).json({ error: "Estudiante no encontrado" });
  const est = r.rows[0];

  // Encargados actuales
  const encs = await pool.query(
    "SELECT * FROM encargados WHERE estudiante_id=$1 ORDER BY es_principal DESC",
    [est.id]
  );

  // Historial de años
  const hist = await pool.query(
    "SELECT * FROM expediente_historico WHERE estudiante_id=$1 ORDER BY anio DESC",
    [est.id]
  );

  // Matrícula registrada
  const mat = await pool.query(
    "SELECT m.*, s.nombre AS sec_nombre, u.nombre AS conf_nombre, u.primer_apellido AS conf_ap1 FROM matricula m LEFT JOIN secciones s ON s.id=m.seccion_id LEFT JOIN usuarios u ON u.id=m.confirmado_por WHERE m.estudiante_id=$1 ORDER BY m.anio DESC",
    [est.id]
  );

  res.json({ estudiante: est, encargados: encs.rows, historial: hist.rows, matriculas: mat.rows });
});

// ── ARCHIVAR AÑO ACTUAL ───────────────────────────────────────────────────────
// Toma una foto de todos los estudiantes activos con su sección y encargados
router.post("/archivar-anio", canManage, async (req, res) => {
  const { anio } = req.body;
  if (!anio) return res.status(400).json({ error: "El año es requerido" });
  const uid = req.session.usuario.id;

  const estudiantes = await pool.query(`
    SELECT e.*, s.nombre AS seccion_nombre, s.nivel
    FROM estudiantes e
    LEFT JOIN secciones s ON s.id=e.seccion_id
    WHERE e.activo=true
  `);

  let archivados = 0, omitidos = 0;
  for (const est of estudiantes.rows) {
    const encs = await pool.query("SELECT * FROM encargados WHERE estudiante_id=$1", [est.id]);
    try {
      await pool.query(`
        INSERT INTO expediente_historico (estudiante_id, anio, seccion_nombre, nivel, encargados_snap, archivado_por)
        VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT (estudiante_id, anio) DO UPDATE SET
          seccion_nombre=$3, nivel=$4, encargados_snap=$5, archivado_por=$6
      `, [est.id, anio, est.seccion_nombre||"", est.nivel||null, JSON.stringify(encs.rows), uid]);
      archivados++;
    } catch(e) { omitidos++; }
  }

  res.json({ ok: true, archivados, omitidos, anio });
});

// ── REGISTRAR MATRÍCULA ───────────────────────────────────────────────────────
router.post("/matricula", canManage, async (req, res) => {
  const { estudiante_id, anio, seccion_id, num_boleta, observaciones } = req.body;
  if (!estudiante_id || !anio) return res.status(400).json({ error: "Datos incompletos" });
  const uid = req.session.usuario.id;

  if(seccion_id && cuposSeparadosVigentes(anio)){
    const r=await pool.query(`UPDATE matricula SET num_boleta=$4,confirmado_por=$5,observaciones=$6
      WHERE estudiante_id=$1 AND anio=$2 AND seccion_id=$3 RETURNING id`,
      [estudiante_id,anio,seccion_id,num_boleta||"",uid,observaciones||""]);
    if(!r.rows.length)
      return res.status(409).json({error:"Asigná la sección desde el módulo de Matrícula para validar los cupos."});
    return res.json({ok:true});
  }

  // Obtener nombre de sección
  let secNombre = "";
  if (seccion_id) {
    const s = await pool.query("SELECT nombre FROM secciones WHERE id=$1", [seccion_id]);
    secNombre = s.rows[0]?.nombre || "";
  }

  await pool.query(`
    INSERT INTO matricula (estudiante_id, anio, seccion_id, seccion_nombre, num_boleta, confirmado_por, observaciones)
    VALUES ($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT (estudiante_id, anio) DO UPDATE SET
      seccion_id=$3, seccion_nombre=$4, num_boleta=$5, confirmado_por=$6, observaciones=$7
  `, [estudiante_id, anio, seccion_id||null, secNombre, num_boleta||"", uid, observaciones||""]);

  res.json({ ok: true });
});

// ── APLICAR MATRÍCULAS (pasar sección de matrícula a estudiante) ──────────────
router.post("/aplicar-matriculas", canManage, async (req, res) => {
  const { anio } = req.body;
  if (!anio) return res.status(400).json({ error: "El año es requerido" });
  if(cuposSeparadosVigentes(anio))
    return res.status(409).json({error:"Aplicá las matrículas desde el módulo de Matrícula."});

  const mats = await pool.query(
    "SELECT * FROM matricula WHERE anio=$1 AND seccion_id IS NOT NULL", [anio]
  );

  let aplicados = 0;
  for (const m of mats.rows) {
    await pool.query("UPDATE estudiantes SET seccion_id=$1 WHERE id=$2", [m.seccion_id, m.estudiante_id]);
    aplicados++;
  }

  res.json({ ok: true, aplicados });
});

// ── ESTADÍSTICAS DE MATRÍCULA ─────────────────────────────────────────────────
router.get("/matricula/stats/:anio", canManage, async (req, res) => {
  const anio = req.params.anio;
  // Contar estudiantes activos
  const total = await pool.query(`SELECT COUNT(*) AS c FROM estudiantes e
    LEFT JOIN matricula m ON m.estudiante_id=e.id AND m.anio=$1
    WHERE e.activo=true AND (e.archivado=false OR e.archivado IS NULL)
      AND COALESCE(m.estado,'') <> 'eliminada'`, [anio]);
  // Solo contar matrículas de estudiantes que SIGUEN activos (evita pendientes negativos)
  const matriculados = await pool.query(`
    SELECT COUNT(*) AS c FROM matricula m
    JOIN estudiantes e ON e.id=m.estudiante_id
    WHERE m.anio=$1 AND e.activo=true AND (e.archivado=false OR e.archivado IS NULL)
      AND COALESCE(m.estado,'') <> 'eliminada'
  `, [anio]);
  const totalN = parseInt(total.rows[0].c);
  const matN   = parseInt(matriculados.rows[0].c);
  res.json({
    total: totalN,
    matriculados: matN,
    pendientes: Math.max(0, totalN - matN)   // nunca negativo
  });
});

// ── ARCHIVO DE TRASLADOS DE SECCIÓN ──────────────────────────────────
// Es independiente del archivo de retirados: la persona continúa activa y
// aquí solo aparecen las materias en las que cambió el docente responsable.
router.get("/traslados", canReadAcademic, async (req,res)=>{
  const soloDocente=esDocenteArchivo(req.session.usuario);
  const r=await pool.query(`
    SELECT t.id,t.estudiante_id,t.anio,t.fecha,t.seccion_origen_nombre,
      t.seccion_destino_nombre,t.justificacion,t.materias_cambiadas,t.created_at,
      e.cedula,e.nombre,e.primer_apellido,e.segundo_apellido,e.subgrupo,
      TRIM(CONCAT_WS(' ',u.nombre,u.primer_apellido,u.segundo_apellido)) AS realizado_por_nombre,
      COUNT(d.id)::int AS registros_academicos
    FROM expediente_traslados t
    JOIN estudiantes e ON e.id=t.estudiante_id
    LEFT JOIN usuarios u ON u.id=t.realizado_por
    LEFT JOIN expediente_traslado_academico d ON d.traslado_id=t.id
    WHERE ($1::boolean=false OR EXISTS (
      SELECT 1 FROM expediente_traslado_academico permiso
      WHERE permiso.traslado_id=t.id
        AND (permiso.profesor_origen_id=$2 OR permiso.profesor_destino_id=$2)
    ))
    GROUP BY t.id,e.id,u.id
    ORDER BY t.fecha DESC,t.created_at DESC,e.primer_apellido,e.segundo_apellido,e.nombre
  `,[soloDocente,req.session.usuario.id]);
  res.json(r.rows);
});

router.get("/traslados/:trasladoId", canReadAcademic, async (req,res)=>{
  const soloDocente=esDocenteArchivo(req.session.usuario);
  const cab=await pool.query(`
    SELECT t.*,e.cedula,e.nombre,e.primer_apellido,e.segundo_apellido,e.subgrupo,
      TRIM(CONCAT_WS(' ',u.nombre,u.primer_apellido,u.segundo_apellido)) AS realizado_por_nombre
    FROM expediente_traslados t
    JOIN estudiantes e ON e.id=t.estudiante_id
    LEFT JOIN usuarios u ON u.id=t.realizado_por
    WHERE t.id=$1 AND ($2::boolean=false OR EXISTS (
      SELECT 1 FROM expediente_traslado_academico permiso
      WHERE permiso.traslado_id=t.id
        AND (permiso.profesor_origen_id=$3 OR permiso.profesor_destino_id=$3)
    ))
  `,[req.params.trasladoId,soloDocente,req.session.usuario.id]);
  if(!cab.rows.length) return res.status(404).json({error:"Traslado no encontrado o sin permiso de consulta."});
  const det=await pool.query(`
    SELECT d.*,regla.porc_cotidiano,regla.porc_tareas,regla.porc_pruebas,
      regla.porc_proyectos,regla.porc_asistencia
    FROM expediente_traslado_academico d
    JOIN expediente_traslados t ON t.id=d.traslado_id
    LEFT JOIN secciones sec ON sec.id=t.seccion_origen_id
    LEFT JOIN materia_regla_evaluacion mre ON mre.materia_id=d.materia_id
      AND sec.nivel BETWEEN mre.nivel_min AND mre.nivel_max
    LEFT JOIN materia_evaluacion_oficial regla ON regla.id=mre.regla_id
    WHERE d.traslado_id=$1
      AND ($2::boolean=false OR d.profesor_origen_id=$3 OR d.profesor_destino_id=$3)
    ORDER BY d.periodo,d.materia_nombre
  `,[req.params.trasladoId,soloDocente,req.session.usuario.id]);
  const detalle=det.rows.map(x=>({
    ...x,
    nota_cotidiano:aportePonderado(x.nota_cotidiano,x.porc_cotidiano),
    nota_tareas:aportePonderado(x.nota_tareas,x.porc_tareas),
    nota_pruebas:aportePonderado(x.nota_pruebas,x.porc_pruebas),
    nota_proyecto:aportePonderado(x.nota_proyecto,x.porc_proyectos)
  }));
  res.json({traslado:cab.rows[0],detalle});
});

// ── HISTORIAL ACADÉMICO (auxiliares/admin) ──────────────────────────────
// Devuelve las notas archivadas por año/período/materia de un estudiante,
// con totales de asistencia (ausencias, tardías, justificadas).
router.get("/:id/historial-academico", canReadAcademic, async (req, res) => {
  const soloDocente=esDocenteArchivo(req.session.usuario);
  const r = await pool.query(`
    SELECT ea.anio, ea.periodo, ea.seccion_nombre, ea.materia_nombre, ea.profesor_nombre,
      nota_cotidiano, nota_tareas, nota_pruebas, nota_proyecto, nota_asistencia,
      nota_total, ausencias, ausencias_just, tardias, conducta_nota,
      regla.porc_cotidiano,regla.porc_tareas,regla.porc_pruebas,
      regla.porc_proyectos,regla.porc_asistencia
    FROM expediente_academico ea
    LEFT JOIN secciones sec ON sec.nombre=ea.seccion_nombre
    LEFT JOIN materias mat ON mat.nombre=ea.materia_nombre
    LEFT JOIN materia_regla_evaluacion mre ON mre.materia_id=mat.id
      AND sec.nivel BETWEEN mre.nivel_min AND mre.nivel_max
    LEFT JOIN materia_evaluacion_oficial regla ON regla.id=mre.regla_id
    WHERE ea.estudiante_id = $1
      AND ($2::boolean=false OR EXISTS (
        SELECT 1 FROM asignaciones a
        JOIN materias ma ON ma.id=a.materia_id
        JOIN secciones sa ON sa.id=a.seccion_id
        JOIN estudiantes est ON est.id=ea.estudiante_id
        WHERE a.profesor_id=$3 AND a.anio=ea.anio
          AND ma.nombre=ea.materia_nombre AND sa.nombre=ea.seccion_nombre
          AND (a.subgrupo IS NULL OR a.subgrupo=est.subgrupo)
      ))
    ORDER BY ea.anio DESC, ea.periodo, ea.materia_nombre
  `, [req.params.id,soloDocente,req.session.usuario.id]);
  const filas=new Map(r.rows.map(x=>{
    const fila={...x,
      nota_cotidiano:aportePonderado(x.nota_cotidiano,x.porc_cotidiano),
      nota_tareas:aportePonderado(x.nota_tareas,x.porc_tareas),
      nota_pruebas:aportePonderado(x.nota_pruebas,x.porc_pruebas),
      nota_proyecto:aportePonderado(x.nota_proyecto,x.porc_proyectos)
      // La asistencia ya se archiva como puntos aportados al total.
    };
    return [`${fila.anio}|${fila.periodo}|${fila.materia_nombre}`,fila];
  }));

  // Si el retiro ocurrió durante el curso actual, las notas todavía viven en
  // las tablas operativas. Las calculamos incluyendo expresamente al estudiante
  // archivado (su seccion_id ya es NULL) y las mezclamos con el histórico.
  const estR=await pool.query(`
    SELECT e.id,e.subgrupo,e.seccion_archivo,
      COALESCE(e.seccion_id,s_arch.id) AS consulta_seccion_id,
      COALESCE(s_actual.nombre,e.seccion_archivo,s_arch.nombre) AS consulta_seccion_nombre
    FROM estudiantes e
    LEFT JOIN secciones s_actual ON s_actual.id=e.seccion_id
    LEFT JOIN secciones s_arch ON s_arch.nombre=e.seccion_archivo
    WHERE e.id=$1
  `,[req.params.id]);
  if(estR.rows.length&&estR.rows[0].consulta_seccion_id){
    const est=estR.rows[0],anio=await obtenerAnioActivo();
    const bases=await pool.query(`
      SELECT DISTINCT a.profesor_id,a.seccion_id,a.materia_id,a.subgrupo,
        m.nombre AS materia_nombre,s.nombre AS seccion_nombre,
        u.nombre AS prof_nombre,u.primer_apellido AS prof_ap1,u.segundo_apellido AS prof_ap2
      FROM asignaciones a
      JOIN materias m ON m.id=a.materia_id
      JOIN secciones s ON s.id=a.seccion_id
      JOIN usuarios u ON u.id=a.profesor_id
      WHERE a.anio=$1 AND a.seccion_id=$2
        AND ($4::boolean=false OR a.profesor_id=$5)
        AND (a.subgrupo IS NULL OR a.subgrupo=$3)
      ORDER BY m.nombre,a.profesor_id,a.subgrupo
    `,[anio,est.consulta_seccion_id,est.subgrupo||null,soloDocente,req.session.usuario.id]);
    for(const a of bases.rows){
      for(const periodo of ["I Período","II Período"]){
        try{
          const data=await calcularPromedioEstudianteArchivado(
            a.profesor_id,a.seccion_id,a.materia_id,a.subgrupo,periodo,req.params.id
          );
          const nota=data?.estudiantes?.find(x=>Number(x.estudiante_id)===Number(req.params.id));
          if(!nota||!promedioTieneDatos(nota)) continue;
          const rb=nota.rubros||{};
          const fila={
            anio,periodo,seccion_nombre:a.seccion_nombre,materia_nombre:a.materia_nombre,
            profesor_nombre:[a.prof_nombre,a.prof_ap1,a.prof_ap2].filter(Boolean).join(" "),
            nota_cotidiano:rb.cotidiano?.pct??null,
            nota_tareas:rb.tarea?.pct??null,
            nota_pruebas:rb.examen?.pct??null,
            nota_proyecto:rb.proyecto?.pct??null,
            nota_asistencia:nota.asistencia?.puntos_mep??nota.asistencia?.pct??null,
            nota_total:nota.total??null,
            ausencias:nota.asistencia?.lecciones_ausentes_injust||0,
            ausencias_just:0,tardias:0,conducta_nota:null
          };
          filas.set(`${anio}|${periodo}|${a.materia_nombre}`,fila);
        }catch(error){
          console.warn(`Consulta académica archivada ${req.params.id}, ${a.materia_nombre}, ${periodo}:`,error.message);
        }
      }
    }
  }
  // Agrupar por año → período → materias
  const porAnio = {};
  [...filas.values()].sort((a,b)=>Number(b.anio)-Number(a.anio)||String(a.periodo).localeCompare(String(b.periodo))||String(a.materia_nombre).localeCompare(String(b.materia_nombre))).forEach(row => {
    if(!porAnio[row.anio]) porAnio[row.anio] = { I: [], II: [], seccion: row.seccion_nombre };
    const p = row.periodo === "I Período" ? "I" : "II";
    porAnio[row.anio][p].push(row);
  });
  res.json({ estudiante_id: parseInt(req.params.id), historial: porAnio });
});

// Conducta detallada por año y período. Une las boletas aún operativas con el
// retrato histórico conservado antes del cierre anual. Para años anteriores
// donde solo existe el resumen legado, muestra la nota sin inventar boletas.
router.get("/:id/conducta-desglosada", canManage, async (req,res)=>{
  const [hist,actual,resumen]=await Promise.all([
    pool.query(`SELECT boleta_origen_id,anio,periodo,fecha::text,infraccion_tipo,puntos,
      infraccion_descripcion,observacion,materia_nombre,responsable_nombre,registrado_por_nombre,aplica_rebajo
      FROM expediente_conducta_detalle WHERE estudiante_id=$1 ORDER BY fecha DESC,id DESC`,[req.params.id]),
    pool.query(`SELECT b.id AS boleta_origen_id,EXTRACT(YEAR FROM b.fecha)::int AS anio,
      CASE
        WHEN b.periodo_conducta IN ('I Período','II Período') THEN b.periodo_conducta
        WHEN al.periodo_i_inicio IS NOT NULL AND b.fecha BETWEEN al.periodo_i_inicio AND al.periodo_i_fin THEN 'I Período'
        WHEN al.periodo_ii_inicio IS NOT NULL AND b.fecha BETWEEN al.periodo_ii_inicio AND al.periodo_ii_fin THEN 'II Período'
        WHEN EXTRACT(MONTH FROM b.fecha)::int<=7 THEN 'I Período' ELSE 'II Período'
      END AS periodo,b.fecha::text,i.tipo AS infraccion_tipo,i.puntos,
      i.descripcion AS infraccion_descripcion,b.observacion,m.nombre AS materia_nombre,
      COALESCE(b.debido_proceso_id IS NULL OR dp.estado='resuelto'
        OR (dp.estado IN ('pendiente_archivo','archivado') AND dp.estado_previo_archivo='resuelto'),false) AS aplica_rebajo,
      NULLIF(TRIM(CONCAT_WS(' ',COALESCE(u.nombre,ap.nombre),COALESCE(u.primer_apellido,ap.primer_apellido),COALESCE(u.segundo_apellido,ap.segundo_apellido))), '') AS responsable_nombre,
      NULLIF(TRIM(CONCAT_WS(' ',reg.nombre,reg.primer_apellido,reg.segundo_apellido)), '') AS registrado_por_nombre
      FROM boletas_conducta b
      JOIN infracciones i ON i.id=b.infraccion_id
      LEFT JOIN asignaciones a ON a.id=b.asignacion_id
      LEFT JOIN materias m ON m.id=a.materia_id
      LEFT JOIN usuarios u ON u.id=a.profesor_id
      LEFT JOIN usuarios ap ON ap.id=b.usuario_apoyo_id
      LEFT JOIN usuarios reg ON reg.id=b.registrado_por
      LEFT JOIN anios_lectivos al ON al.anio=EXTRACT(YEAR FROM b.fecha)::int
      LEFT JOIN debidos_procesos dp ON dp.id=b.debido_proceso_id
      WHERE b.estudiante_id=$1 ORDER BY b.fecha DESC,b.id DESC`,[req.params.id]),
    pool.query(`SELECT anio,periodo,conducta_nota,nota_total FROM expediente_academico
      WHERE estudiante_id=$1 AND materia_nombre='Conducta' ORDER BY anio DESC,periodo`,[req.params.id])
  ]);
  const boletas=new Map();
  hist.rows.forEach(x=>boletas.set(Number(x.boleta_origen_id),x));
  actual.rows.forEach(x=>{
    const id=Number(x.boleta_origen_id);
    const archivada=boletas.get(id);
    boletas.set(id,{
      ...x,materia_nombre:x.materia_nombre??archivada?.materia_nombre,
      responsable_nombre:x.responsable_nombre??archivada?.responsable_nombre
    });
  });
  const historial={};
  const grupo=(anio,periodo)=>{
    if(!historial[anio]) historial[anio]={};
    const clave=periodo==="I Período"?"I":"II";
    if(!historial[anio][clave]) historial[anio][clave]={periodo,boletas:[],total_rebajado:0,nota:100,solo_resumen:false};
    return historial[anio][clave];
  };
  [...boletas.values()].sort((a,b)=>String(b.fecha).localeCompare(String(a.fecha))).forEach(b=>{
    const g=grupo(b.anio,b.periodo);
    g.boletas.push(b);
    if(b.aplica_rebajo) g.total_rebajado+=Number(b.puntos||0);
    g.nota=Math.max(0,100-g.total_rebajado);
  });
  resumen.rows.forEach(x=>{
    const g=grupo(x.anio,x.periodo);
    if(!g.boletas.length){g.nota=Number(x.conducta_nota??x.nota_total??100);g.solo_resumen=true;}
  });
  res.json({estudiante_id:Number(req.params.id),historial});
});

module.exports = router;
