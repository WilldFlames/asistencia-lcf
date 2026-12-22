const router = require("express").Router();
const { pool } = require("../db");
const { fechaCR } = require("../utils/lectivo");
const { ANIO, META_MINUTOS, CARGOS, programasActivos } = require("../utils/programas-estudiantiles");

const nombre = alias => `TRIM(CONCAT_WS(' ',${alias}.nombre,${alias}.primer_apellido,${alias}.segundo_apellido))`;
const esId = id => Number.isSafeInteger(id) && id > 0 && id <= 2147483647;
const docentes = ["profesor", "profesor_guia"];
const personal = ["admin", "administrativo", "orientador", "auxiliar", "secretaria", ...docentes];

function exigir(condicion, status, mensaje) {
  if (!condicion) throw Object.assign(new Error(mensaje), { status });
}

const ruta = fn => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error:error.message });
    if (error.code === "23505") return res.status(409).json({ error:"Ya existe un registro para esa selección." });
    next(error);
  }
};

async function transaccion(fn) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    // Comparte el bloqueo por año de Matrícula al validar el padrón de 2027.
    await db.query("SELECT pg_advisory_xact_lock($1)", [ANIO]);
    const resultado = await fn(db);
    await db.query("COMMIT");
    return resultado;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}

async function permisos(usuario, db = pool) {
  const admin = usuario.rol === "admin";
  const activo = await programasActivos(db);
  const r = await db.query(`SELECT programa,coordinador FROM programas_equipo
    WHERE anio=$1 AND usuario_id=$2`, [ANIO,usuario.id]);
  const servicio = r.rows.find(x => x.programa === "servicio");
  const guia = activo && docentes.includes(usuario.rol) && (await seccionesGuia(db,usuario)).length > 0;
  const elecciones = admin || activo && r.rows.some(x => x.programa === "elecciones");
  const inicio = await db.query("SELECT iniciado_en FROM servicio_comunal_inicio WHERE anio=$1", [ANIO]);
  const iniciado = inicio.rows[0]?.iniciado_en ?? null;
  return { admin, activo, guia, vista_previa_guia:admin && !activo, elecciones, iniciado,
    coordina:admin || !!(activo && servicio?.coordinador),
    tutor:!!(activo && iniciado && servicio && !servicio.coordinador) };
}

function programaValido(programa) {
  exigir(["elecciones","servicio"].includes(programa), 404, "Programa no encontrado.");
}

router.get("/acceso", ruta(async (req,res) => res.json(await permisos(req.session.usuario))));

router.get("/equipos/:programa", ruta(async (req,res) => {
  exigir(req.session.usuario.rol === "admin", 403, "Esta configuración corresponde a Administración.");
  const {programa} = req.params;
  programaValido(programa);
  const r = await pool.query(`SELECT u.id,u.rol,${nombre("u")} AS nombre,pe.coordinador
    FROM usuarios u LEFT JOIN programas_equipo pe ON pe.usuario_id=u.id AND pe.anio=$1 AND pe.programa=$2
    WHERE u.activo AND NOT COALESCE(u.eliminado,false) AND u.rol=ANY($3::text[])
    ORDER BY u.primer_apellido,u.segundo_apellido,u.nombre`, [ANIO,programa,personal]);
  res.json(r.rows);
}));

router.put("/equipos/:programa", ruta(async (req,res) => {
  const usuario = req.session.usuario;
  exigir(usuario.rol === "admin", 403, "Esta configuración corresponde a Administración.");
  const {programa} = req.params;
  programaValido(programa);
  const coordinador = Number(req.body.coordinador);
  const integrantes = listaIds(req.body.integrantes);
  exigir(esId(coordinador) && !integrantes.includes(coordinador), 400, "Seleccioná un coordinador y participantes distintos.");
  await transaccion(async db => {
    const ids = [coordinador, ...integrantes];
    const personalActivo = await db.query(`SELECT id,rol FROM usuarios WHERE id=ANY($1::int[])
      AND activo AND NOT COALESCE(eliminado,false) AND rol=ANY($2::text[])`, [ids,personal]);
    exigir(personalActivo.rowCount === ids.length, 400, "Todas las personas seleccionadas deben estar activas.");
    if (programa === "servicio") {
      exigir(personalActivo.rows.every(u => u.id === coordinador || docentes.includes(u.rol)), 400, "Los tutores deben ser docentes activos.");
      const asignados = await db.query(`SELECT 1 FROM servicio_comunal_grupos WHERE anio=$1
        AND NOT(tutor_id=ANY($2::int[])) LIMIT 1`, [ANIO,integrantes]);
      exigir(!asignados.rowCount, 409, "Hay grupos que todavía tienen a cargo un tutor que intentás retirar.");
    }
    await db.query("DELETE FROM programas_equipo WHERE anio=$1 AND programa=$2", [ANIO,programa]);
    await db.query(`INSERT INTO programas_equipo(anio,programa,usuario_id,coordinador,asignado_por)
      SELECT $1,$2,id,id=$3,$4 FROM unnest($5::int[]) AS equipo(id)`, [ANIO,programa,coordinador,usuario.id,ids]);
  });
  res.json({ok:true});
}));

function listaIds(valor) {
  exigir(Array.isArray(valor), 400, "Enviá una lista de personas.");
  const ids = valor.map(Number);
  exigir(ids.every(esId) && new Set(ids).size === ids.length, 400, "La lista contiene personas repetidas o inválidas.");
  return ids;
}

function cargosRecibidos(valor) {
  exigir(valor && typeof valor === "object", 400, "Indicá las personas por cargo.");
  const cargos = CARGOS.filter(c => valor[c] !== undefined && valor[c] !== null && valor[c] !== "");
  const ids = listaIds(cargos.map(c => valor[c]));
  return { cargos, ids };
}

async function padron(db, activo, {seccion = null, nivel = null, ids = null} = {}) {
  const fuente = activo ? "e.seccion_id" : "m.seccion_id";
  const matricula = activo ? "" : `JOIN matricula m ON m.estudiante_id=e.id AND m.anio=$1
    AND m.estado IS DISTINCT FROM 'eliminada' AND m.completada=true`;
  const estado = activo ? "e.activo AND NOT COALESCE(e.archivado,false)" :
    "(e.activo AND NOT COALESCE(e.archivado,false) OR m.reingreso_archivo=true)";
  const r = await db.query(`SELECT e.id,${nombre("e")} AS nombre,s.id AS seccion_id,s.nombre AS seccion
    FROM estudiantes e ${matricula} JOIN secciones s ON s.id=${fuente}
    JOIN secciones_anio sa ON sa.seccion_id=s.id AND sa.anio=$1 AND sa.activa
    WHERE ${estado} AND ($2::int IS NULL OR s.id=$2)
      AND ($3::int IS NULL OR s.nivel=$3) AND ($4::int[] IS NULL OR e.id=ANY($4))
    ORDER BY s.nombre,e.primer_apellido,e.segundo_apellido,e.nombre`, [ANIO,seccion,nivel,ids]);
  return r.rows;
}

async function seccionesGuia(db, usuario, vistaPrevia = false) {
  const r = await db.query(`SELECT s.id,s.nombre
    FROM secciones s JOIN secciones_anio sa ON sa.seccion_id=s.id AND sa.anio=$1 AND sa.activa
    LEFT JOIN seccion_guia_anio g ON g.seccion_id=s.id AND g.anio=sa.anio
    WHERE $3::boolean OR g.profesor_id=$2 ORDER BY s.nivel,s.nombre`, [ANIO,usuario.id,vistaPrevia]);
  return r.rows;
}

router.get("/guia", ruta(async (req,res) => {
  const usuario = req.session.usuario;
  const p = await permisos(usuario);
  exigir(p.guia || p.vista_previa_guia, 403, "La directiva se habilita en 2027 para la persona guía de la sección.");
  const secciones = await seccionesGuia(pool,usuario,p.vista_previa_guia);
  if (!req.query.seccion) return res.json({secciones});
  const seccion = Number(req.query.seccion);
  exigir(secciones.some(s => s.id === seccion), 403, "Esa sección no está a tu cargo.");
  const estudiantes = await padron(pool,p.activo,{seccion});
  const r = await pool.query("SELECT cargo,estudiante_id FROM directivas_seccion WHERE anio=$1 AND seccion_id=$2", [ANIO,seccion]);
  res.json({secciones,estudiantes,cargos:Object.fromEntries(r.rows.map(x => [x.cargo,x.estudiante_id]))});
}));

router.put("/guia/:seccion", ruta(async (req,res) => {
  const usuario = req.session.usuario;
  const seccion = Number(req.params.seccion);
  const {cargos,ids} = cargosRecibidos(req.body.cargos);
  await transaccion(async db => {
    const p = await permisos(usuario,db);
    exigir(p.guia && (await seccionesGuia(db,usuario)).some(s => s.id === seccion), 403,
      "Solo la persona guía puede guardar la directiva de su sección cuando 2027 está activo.");
    const elegibles = await padron(db,p.activo,{seccion,ids});
    exigir(elegibles.length === ids.length, 400, "Seleccioná estudiantes de la sección indicada.");
    const r = await db.query(`SELECT d.estudiante_id FROM directivas_seccion d JOIN tribunal_electoral t
      ON t.anio=d.anio AND t.estudiante_id=d.estudiante_id
      WHERE d.anio=$1 AND d.seccion_id=$2 AND d.cargo='presidente'`, [ANIO,seccion]);
    exigir(!r.rowCount || cargos.length === CARGOS.length && ids[cargos.indexOf("presidente")] === r.rows[0].estudiante_id,
      409, "El Comité debe actualizar primero el Tribunal Electoral.");
    await db.query("DELETE FROM directivas_seccion WHERE anio=$1 AND seccion_id=$2", [ANIO,seccion]);
    await db.query(`INSERT INTO directivas_seccion(anio,seccion_id,cargo,estudiante_id,registrado_por)
      SELECT $1,$2,cargo,id,$3 FROM unnest($4::text[],$5::int[]) AS puestos(cargo,id)`, [ANIO,seccion,usuario.id,cargos,ids]);
  });
  res.json({ok:true});
}));

async function directivasCompletas(db) {
  return (await db.query(`SELECT s.nombre AS seccion,d.seccion_id,
    jsonb_object_agg(d.cargo,jsonb_build_object('id',e.id,'nombre',${nombre("e")})) AS cargos
    FROM directivas_seccion d JOIN estudiantes e ON e.id=d.estudiante_id JOIN secciones s ON s.id=d.seccion_id
    WHERE d.anio=$1 GROUP BY d.seccion_id,s.nombre HAVING COUNT(*)=$2 ORDER BY s.nombre`, [ANIO,CARGOS.length])).rows;
}

router.get("/elecciones", ruta(async (req,res) => {
  exigir((await permisos(req.session.usuario)).elecciones, 403, "Esta consulta corresponde al Comité de Elecciones Estudiantiles.");
  const directivas = await directivasCompletas(pool);
  const t = await pool.query("SELECT cargo,estudiante_id FROM tribunal_electoral WHERE anio=$1", [ANIO]);
  res.json({directivas,tribunal:Object.fromEntries(t.rows.map(x => [x.cargo,x.estudiante_id]))});
}));

router.put("/elecciones/tribunal", ruta(async (req,res) => {
  const usuario = req.session.usuario;
  const {cargos,ids} = cargosRecibidos(req.body.cargos);
  await transaccion(async db => {
    const p = await permisos(usuario,db);
    exigir(p.elecciones, 403, "Esta configuración corresponde al Comité de Elecciones Estudiantiles.");
    const directivas = await directivasCompletas(db);
    const matriculados = await padron(db,p.activo,{ids});
    const candidatos = new Map(directivas.map(d => [d.cargos.presidente.id,d.seccion_id]));
    exigir(matriculados.length === ids.length && matriculados.every(e => candidatos.get(e.id) === e.seccion_id),
      400, "El Tribunal se elige entre presidencias matriculadas de directivas completas.");
    await db.query("DELETE FROM tribunal_electoral WHERE anio=$1", [ANIO]);
    await db.query(`INSERT INTO tribunal_electoral(anio,cargo,estudiante_id,registrado_por)
      SELECT $1,cargo,id,$2 FROM unnest($3::text[],$4::int[]) AS puestos(cargo,id)`, [ANIO,usuario.id,cargos,ids]);
  });
  res.json({ok:true});
}));

router.get("/servicio", ruta(async (req,res) => {
  const usuario = req.session.usuario;
  const p = await permisos(usuario);
  exigir(p.coordina || p.tutor, 403, "Servicio Comunal está disponible para el equipo asignado.");
  const r = await pool.query(`SELECT g.id,g.objetivo,g.tutor_id,${nombre("u")} AS tutor,
    jsonb_agg(jsonb_build_object('id',e.id,'nombre',${nombre("e")},'seccion',s.nombre,'cerrado',i.cerrado_en IS NOT NULL,
      'minutos',COALESCE(h.minutos,0),'registros',COALESCE(h.registros,'[]'::jsonb)) ORDER BY e.primer_apellido,e.segundo_apellido,e.nombre) AS integrantes
    FROM servicio_comunal_grupos g JOIN usuarios u ON u.id=g.tutor_id
    JOIN servicio_comunal_integrantes i ON i.grupo_id=g.id
    JOIN estudiantes e ON e.id=i.estudiante_id JOIN secciones s ON s.id=i.seccion_id
    LEFT JOIN LATERAL (SELECT SUM(minutos)::int AS minutos,
      jsonb_agg(jsonb_build_object('fecha',fecha::text,'minutos',minutos) ORDER BY fecha DESC) AS registros
      FROM servicio_comunal_horas WHERE grupo_id=g.id AND estudiante_id=e.id) h ON true
    WHERE g.anio=$1 AND ($2::boolean OR g.tutor_id=$3)
    GROUP BY g.id,u.id ORDER BY g.id`, [ANIO,p.coordina,usuario.id]);
  const tutores = p.coordina && !p.iniciado ? (await pool.query(`SELECT u.id,${nombre("u")} AS nombre
    FROM programas_equipo pe JOIN usuarios u ON u.id=pe.usuario_id
    WHERE pe.anio=$1 AND pe.programa='servicio' AND NOT pe.coordinador AND u.activo
    ORDER BY u.primer_apellido,u.segundo_apellido,u.nombre`, [ANIO])).rows : [];
  const estudiantes = p.coordina && !p.iniciado ? await padron(pool,p.activo,{nivel:10}) : [];
  const ocupados = new Set(r.rows.flatMap(g => g.integrantes.map(e => e.id)));
  res.json({permisos:p,grupos:r.rows,tutores,estudiantes:estudiantes.filter(e => !ocupados.has(e.id))});
}));

const guardarGrupo = ruta(async (req,res) => {
  const usuario = req.session.usuario;
  const grupoExistente = req.params.grupo ? Number(req.params.grupo) : null;
  exigir(grupoExistente===null || esId(grupoExistente),400,"Grupo inválido.");
  const objetivo = String(req.body.objetivo ?? "").trim();
  const tutor = Number(req.body.tutor_id);
  const ids = listaIds(req.body.estudiantes);
  exigir(objetivo.length > 0 && objetivo.length <= 2000 && esId(tutor) && ids.length >= 1 && ids.length <= 6,
    400, "Indicá el objetivo, el tutor y de 1 a 6 estudiantes.");
  const id = await transaccion(async db => {
    const p = await permisos(usuario,db);
    exigir(p.coordina, 403, "La creación corresponde a la coordinación de Servicio Comunal.");
    exigir(!p.iniciado, 409, "La conformación de grupos ya concluyó con el inicio general.");
    const asignado = await db.query(`SELECT 1 FROM programas_equipo pe JOIN usuarios u ON u.id=pe.usuario_id
      WHERE pe.anio=$1 AND pe.programa='servicio' AND NOT pe.coordinador AND pe.usuario_id=$2
        AND u.activo AND NOT COALESCE(u.eliminado,false) AND u.rol=ANY($3::text[])`, [ANIO,tutor,docentes]);
    exigir(asignado.rowCount, 400, "Seleccioná un tutor activo de Servicio Comunal.");
    const estudiantes = await padron(db,p.activo,{nivel:10,ids});
    exigir(estudiantes.length === ids.length, 400, "Cada integrante debe estar matriculado en décimo.");
    const r = grupoExistente
      ? await db.query(`UPDATE servicio_comunal_grupos SET objetivo=$2,tutor_id=$3
          WHERE anio=$1 AND id=$4 RETURNING id`, [ANIO,objetivo,tutor,grupoExistente])
      : await db.query(`INSERT INTO servicio_comunal_grupos(anio,objetivo,tutor_id,creado_por)
          VALUES($1,$2,$3,$4) RETURNING id`, [ANIO,objetivo,tutor,usuario.id]);
    exigir(r.rowCount,404,"Grupo no encontrado.");
    const grupo = r.rows[0].id;
    if (grupoExistente) await db.query("DELETE FROM servicio_comunal_integrantes WHERE grupo_id=$1", [grupo]);
    await db.query(`INSERT INTO servicio_comunal_integrantes(grupo_id,anio,estudiante_id,seccion_id)
      SELECT $1,$2,id,seccion FROM unnest($3::int[],$4::int[]) AS miembros(id,seccion)`,
      [grupo,ANIO,estudiantes.map(e => e.id),estudiantes.map(e => e.seccion_id)]);
    return grupo;
  });
  res.status(grupoExistente ? 200 : 201).json({id});
});
router.post("/servicio/grupos", guardarGrupo);
router.put("/servicio/grupos/:grupo", guardarGrupo);

router.post("/servicio/iniciar", ruta(async (req,res) => {
  const usuario = req.session.usuario;
  await transaccion(async db => {
    const p = await permisos(usuario,db);
    exigir(p.coordina, 403, "El inicio corresponde a la coordinación de Servicio Comunal.");
    exigir(p.activo, 409, "Aplicá Matrículas 2027 antes de iniciar el Servicio Comunal.");
    if (p.iniciado) return;
    const r = await db.query("SELECT estudiante_id FROM servicio_comunal_integrantes WHERE anio=$1", [ANIO]);
    exigir(r.rowCount > 0, 409, "Creá al menos un grupo antes de iniciar.");
    const ids = r.rows.map(x => x.estudiante_id);
    exigir((await padron(db,true,{nivel:10,ids})).length === ids.length, 409,
      "Revisá los grupos. La matrícula vigente dejó algún integrante fuera de décimo.");
    await db.query("INSERT INTO servicio_comunal_inicio(anio,iniciado_por) VALUES($1,$2)", [ANIO,usuario.id]);
    await db.query(`INSERT INTO avisos_familia(estudiante_id,tipo,titulo,cuerpo,clave)
      SELECT id,'servicio_comunal','Inició el Servicio Comunal Estudiantil',
        'Podés consultar el registro y las horas restantes en el apartado Servicio Comunal.',
        'servicio-comunal-inicio-'||$1::int||'-'||id
      FROM unnest($2::int[]) AS estudiantes(id) ON CONFLICT(clave) DO NOTHING`, [ANIO,ids]);
  });
  res.json({ok:true});
}));

async function grupoDelTutor(db, usuario, grupo) {
  const p = await permisos(usuario,db);
  exigir(p.tutor && esId(grupo), 403, "Esta acción corresponde al tutor cuando el Servicio Comunal está iniciado.");
  const r = await db.query("SELECT objetivo FROM servicio_comunal_grupos WHERE id=$1 AND anio=$2 AND tutor_id=$3",
    [grupo,ANIO,usuario.id]);
  exigir(r.rowCount, 403, "Ese grupo no está a tu cargo.");
  return r.rows[0];
}

router.post("/servicio/grupos/:grupo/horas", ruta(async (req,res) => {
  const usuario = req.session.usuario;
  const grupo = Number(req.params.grupo);
  const ids = listaIds(req.body.estudiantes);
  const fecha = String(req.body.fecha || "");
  const dia = new Date(fecha + "T12:00:00Z");
  const minutos = Number(req.body.minutos);
  exigir(/^2027-\d{2}-\d{2}$/.test(fecha) && !Number.isNaN(dia.getTime()) &&
    dia.toISOString().slice(0,10) === fecha && fecha <= fechaCR(), 400, "Registrá una fecha válida de 2027.");
  exigir(ids.length > 0 && ids.length <= 6 && Number.isInteger(minutos) && minutos >= 1 && minutos <= 1440,
    400, "Seleccioná participantes y registrá una duración válida.");
  await transaccion(async db => {
    await grupoDelTutor(db,usuario,grupo);
    const alumnos = await db.query(`SELECT estudiante_id,cerrado_en FROM servicio_comunal_integrantes
      WHERE grupo_id=$1 AND estudiante_id=ANY($2::int[]) FOR UPDATE`, [grupo,ids]);
    exigir(alumnos.rowCount === ids.length && alumnos.rows.every(e => !e.cerrado_en), 409,
      "Seleccioná únicamente integrantes del grupo con el servicio abierto.");
    await db.query(`INSERT INTO servicio_comunal_horas(grupo_id,estudiante_id,fecha,minutos,registrado_por)
      SELECT $1,id,$2,$3,$4 FROM unnest($5::int[]) AS participantes(id)`, [grupo,fecha,minutos,usuario.id,ids]);
  });
  res.status(201).json({ok:true});
}));

router.post("/servicio/grupos/:grupo/cerrar/:estudiante", ruta(async (req,res) => {
  const usuario = req.session.usuario;
  const grupo = Number(req.params.grupo);
  const estudiante = Number(req.params.estudiante);
  exigir(esId(estudiante), 400, "Estudiante inválido.");
  await transaccion(async db => {
    await grupoDelTutor(db,usuario,grupo);
    const r = await db.query(`SELECT i.cerrado_en,COALESCE((SELECT SUM(h.minutos)::int FROM servicio_comunal_horas h
       WHERE h.grupo_id=i.grupo_id AND h.estudiante_id=i.estudiante_id),0) AS minutos
       FROM servicio_comunal_integrantes i WHERE i.grupo_id=$1 AND i.estudiante_id=$2 FOR UPDATE OF i`, [grupo,estudiante]);
    exigir(r.rowCount, 404, "Estudiante fuera del grupo.");
    exigir(r.rows[0].minutos >= META_MINUTOS, 409, "El estudiante todavía no cumple las 30 horas.");
    if (!r.rows[0].cerrado_en) await db.query(`UPDATE servicio_comunal_integrantes SET cerrado_en=now(),cerrado_por=$3
      WHERE grupo_id=$1 AND estudiante_id=$2`, [grupo,estudiante,usuario.id]);
  });
  res.json({ok:true});
}));

router.get("/servicio/grupos/:grupo/constancia/:estudiante", ruta(async (req,res) => {
  const usuario = req.session.usuario;
  const grupo = Number(req.params.grupo);
  const estudiante = Number(req.params.estudiante);
  exigir(esId(estudiante), 400, "Estudiante inválido.");
  const g = await grupoDelTutor(pool,usuario,grupo);
  const r = await pool.query(`SELECT ${nombre("e")} AS estudiante,e.cedula,s.nombre AS seccion,
    ${nombre("u")} AS tutor,i.cerrado_en,COALESCE(SUM(h.minutos),0)::int AS minutos
    FROM servicio_comunal_integrantes i JOIN estudiantes e ON e.id=i.estudiante_id JOIN secciones s ON s.id=i.seccion_id
    JOIN usuarios u ON u.id=i.cerrado_por LEFT JOIN servicio_comunal_horas h
      ON h.grupo_id=i.grupo_id AND h.estudiante_id=i.estudiante_id
    WHERE i.grupo_id=$1 AND i.estudiante_id=$2 AND i.cerrado_en IS NOT NULL
    GROUP BY i.grupo_id,i.estudiante_id,e.id,s.id,u.id HAVING SUM(h.minutos)>=$3`, [grupo,estudiante,META_MINUTOS]);
  exigir(r.rowCount, 409, "La constancia se emite después de cerrar las 30 horas.");
  res.json({...r.rows[0],objetivo:g.objetivo,anio:ANIO});
}));

module.exports = router;
