const router = require("express").Router();
const { pool } = require("../db");
const { obtenerAnioActivo } = require("../utils/lectivo");
const asyncRoute = fn => (req,res,next) => Promise.resolve(fn(req,res,next)).catch(next);

const INICIO_EPI = 2027;
const nombre = alias => `TRIM(CONCAT_WS(' ',${alias}.nombre,${alias}.primer_apellido,${alias}.segundo_apellido))`;

async function permisosEPI(usuario) {
  const anio = await obtenerAnioActivo();
  const configurar = usuario.rol === "admin";
  const {rows} = await pool.query(`
    SELECT em.nivel FROM epi_miembros em JOIN usuarios u ON u.id=em.usuario_id
    WHERE em.usuario_id=$1 AND em.activo=true AND u.activo=true AND NOT COALESCE(u.eliminado,false)
      AND u.rol IN ('profesor','profesor_guia')
  `,[usuario.id]);
  const nivel = rows[0]?.nivel ?? null;
  const operativo = anio >= INICIO_EPI;
  const miembroActivo = operativo && nivel!==null;
  return {anio,operativo,configurar,nivel,anio_minimo:INICIO_EPI,
    acceso:configurar || miembroActivo, miembro_activo:miembroActivo};
}

const accesoOperativo = asyncRoute(async (req,res,next) => {
  const epi = await permisosEPI(req.session.usuario);
  if(!epi.operativo)
    return res.status(403).json({error:"El seguimiento EPI se habilita al activar el curso lectivo 2027."});
  if(!epi.miembro_activo)
    return res.status(403).json({error:"Las alertas de EPI están disponibles únicamente para integrantes activos del comité."});
  req.epi=epi;
  next();
});

router.get("/acceso",asyncRoute(async (req,res) => {
  res.json(await permisosEPI(req.session.usuario));
}));

router.get("/miembros",asyncRoute(async (req,res) => {
  if(req.session.usuario.rol!=="admin")
    return res.status(403).json({error:"Solo Administración puede configurar EPI."});
  const r=await pool.query(`SELECT em.*,${nombre("u")} AS nombre,u.cedula
    FROM epi_miembros em JOIN usuarios u ON u.id=em.usuario_id WHERE em.activo=true ORDER BY em.nivel`);
  res.json(r.rows);
}));

router.put("/miembros/:nivel",asyncRoute(async (req,res) => {
  if(req.session.usuario.rol!=="admin")
    return res.status(403).json({error:"Solo Administración puede configurar EPI."});
  const nivel=Number(req.params.nivel),uid=Number(req.body?.usuario_id);
  if(!Number.isInteger(nivel)||nivel<7||nivel>11||!Number.isInteger(uid)||uid<1)
    return res.status(400).json({error:"Nivel o funcionario inválido."});
  const docente=await pool.query(`SELECT 1 FROM usuarios WHERE id=$1 AND activo=true
    AND NOT COALESCE(eliminado,false) AND rol IN ('profesor','profesor_guia')`,[uid]);
  if(!docente.rows.length)
    return res.status(400).json({error:"EPI debe estar integrado por profesores activos."});
  const client=await pool.connect();
  try{
    await client.query("BEGIN");
    await client.query("DELETE FROM epi_miembros WHERE nivel=$1 OR usuario_id=$2",[nivel,uid]);
    await client.query("INSERT INTO epi_miembros(usuario_id,nivel,asignado_por) VALUES($1,$2,$3)",
      [uid,nivel,req.session.usuario.id]);
    await client.query("COMMIT");
    res.json({ok:true});
  }catch(e){
    await client.query("ROLLBACK");
    throw e;
  }finally{client.release();}
}));

router.get("/alertas",accesoOperativo,asyncRoute(async (req,res) => {
  const {anio,nivel}=req.epi;
  if(req.query.anio && Number(req.query.anio)!==anio)
    return res.status(403).json({error:"EPI atiende las alertas del curso lectivo activo."});
  const r=await pool.query(`
    SELECT at.id,at.estado,at.fecha_activacion,at.observacion_inicial,at.riesgo_ausentismo,at.categorias,
      ${nombre("e")} AS estudiante_nombre,e.cedula,s.nombre AS seccion,s.nivel,
      COALESCE(m.nombre,'Actuación institucional') AS materia,${nombre("u")} AS profesor,
      (SELECT COUNT(*)::int FROM alerta_temprana_seguimientos_epi x WHERE x.alerta_id=at.id) AS seguimientos_epi
    FROM alertas_tempranas at JOIN estudiantes e ON e.id=at.estudiante_id
    JOIN secciones s ON s.id=at.seccion_id LEFT JOIN materias m ON m.id=at.materia_id
    JOIN usuarios u ON u.id=at.profesor_id
    WHERE at.anio=$1 AND s.nivel=$2 AND at.estado NOT IN ('cerrada','eliminada')
    ORDER BY s.nivel,s.nombre,e.primer_apellido,e.segundo_apellido,e.nombre,at.id
  `,[anio,nivel]);
  res.json({nivel,solo_lectura:false,anio,alertas:r.rows});
}));

router.get("/alertas/:id",accesoOperativo,asyncRoute(async (req,res) => {
  const id=Number(req.params.id);
  if(!Number.isInteger(id)||id<1) return res.status(400).json({error:"Alerta inválida."});
  const r=await pool.query(`
    SELECT at.*,${nombre("e")} AS estudiante_nombre,e.cedula,s.nombre AS seccion,s.nivel,
      COALESCE(m.nombre,'Actuación institucional') AS materia,${nombre("u")} AS profesor
    FROM alertas_tempranas at JOIN estudiantes e ON e.id=at.estudiante_id
    JOIN secciones s ON s.id=at.seccion_id LEFT JOIN materias m ON m.id=at.materia_id
    JOIN usuarios u ON u.id=at.profesor_id
    WHERE at.id=$1 AND at.anio=$2 AND at.estado<>'eliminada'
  `,[id,req.epi.anio]);
  const alerta=r.rows[0];
  if(!alerta) return res.status(404).json({error:"Alerta no encontrada en el curso activo."});
  if(Number(alerta.nivel)!==req.epi.nivel)
    return res.status(403).json({error:"La alerta no pertenece a su nivel EPI."});

  const s=await pool.query(`
    SELECT x.*,${nombre("u")} AS registrado_por_nombre FROM alerta_temprana_seguimientos_epi x
    JOIN usuarios u ON u.id=x.registrado_por WHERE x.alerta_id=$1 ORDER BY x.created_at,x.id
  `,[id]);
  res.json({alerta,seguimientos:s.rows,editable:alerta.estado!=="cerrada"});
}));

router.post("/alertas/:id/seguimientos",accesoOperativo,asyncRoute(async (req,res) => {
  const id=Number(req.params.id);
  const contenido=String(req.body?.contenido||"").trim();
  const tipo=req.body?.tipo==="seguimiento" ? "seguimiento" : "recomendacion";
  if(!Number.isInteger(id)||id<1||contenido.length<5)
    return res.status(400).json({error:"Seleccione la alerta y escriba un seguimiento o una recomendación."});
  const client=await pool.connect();
  try{
    await client.query("BEGIN");
    const r=await client.query(`
      SELECT at.profesor_id,s.nivel,${nombre("e")} AS estudiante
      FROM alertas_tempranas at JOIN estudiantes e ON e.id=at.estudiante_id
      JOIN secciones s ON s.id=at.seccion_id
      WHERE at.id=$1 AND at.anio=$2 AND at.estado NOT IN ('cerrada','eliminada') FOR UPDATE OF at
    `,[id,req.epi.anio]);
    const alerta=r.rows[0];
    if(!alerta || Number(alerta.nivel)!==req.epi.nivel){
      await client.query("ROLLBACK");
      return alerta
        ? res.status(403).json({error:"La alerta no pertenece a su nivel EPI."})
        : res.status(404).json({error:"Alerta abierta no encontrada en el curso activo."});
    }

    const seguimiento=await client.query(`INSERT INTO alerta_temprana_seguimientos_epi
      (alerta_id,tipo,contenido,registrado_por) VALUES($1,$2,$3,$4) RETURNING id`,
      [id,tipo,contenido,req.session.usuario.id]);
    await client.query(`INSERT INTO notificaciones(usuario_id,tipo,mensaje,referencia_id,destino)
      VALUES($1,'seguimiento_epi',$2,$3,$4)`,
      [alerta.profesor_id,`EPI registró ${tipo} para ${alerta.estudiante}.`,id,`alerta-temprana:${id}`]);
    await client.query("COMMIT");
    res.json({ok:true,id:seguimiento.rows[0].id});
  }catch(e){
    await client.query("ROLLBACK");
    throw e;
  }finally{client.release();}
}));

module.exports=router;
