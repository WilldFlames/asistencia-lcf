const router = require("express").Router();
const bcrypt = require("bcryptjs");
const { pool } = require("../db");
const { requireAuth } = require("../middleware/auth");
const { obtenerAnioActivo, obtenerCalendario, obtenerRangoPeriodo } = require("../utils/lectivo");
const { obtenerLecciones } = require("./horarios");
const { archivarConductaDetallada } = require("../utils/archivo-conducta");
const { registrarAvisosMovimiento } = require("../utils/movimiento-estudiante");
const { MAX_CUPO, MAX_REPITENTES, MAX_NO_REPITENTES, cuposSeparadosVigentes, errorCupoSeccion } = require("../utils/cupos-matricula");

async function avisarMatriculaEnSeccion(db, estudianteId, anio, seccionId, seccionNombre, subgrupo) {
  const r=await db.query(`SELECT TRIM(CONCAT_WS(' ',nombre,primer_apellido,segundo_apellido)) AS nombre
    FROM estudiantes WHERE id=$1`,[estudianteId]);
  const grupo=subgrupo?` · Grupo ${subgrupo}`:"";
  return registrarAvisosMovimiento(db,{
    seccionId,subgrupo,anio,referenciaId:estudianteId,tipo:"matricula_estudiante",
    mensaje:`🎓 ${r.rows[0].nombre} fue matriculado en ${seccionNombre}${grupo} para el curso ${anio}.`
  });
}

async function canAccess(req, res, next) {
  const u = req.session.usuario;
  if(!u) return res.status(401).json({ error:"No autorizado" });
  if(["admin","auxiliar","administrativo"].includes(u.rol)) return next();
  try {
    const r = await pool.query("SELECT 1 FROM matricula_comite WHERE usuario_id=$1", [u.id]);
    if(r.rows.length) return next();
  } catch(e) { console.error("canAccess matricula:", e.message); }
  return res.status(403).json({ error:"Sin permisos" });
}

// Pertenecer al Comité de Matrícula permite colaborar con el módulo, pero no
// concede por sí solo acceso a datos sensibles de convivencia. Dirección puede
// administrarlos siempre; Orientación y Auxiliares únicamente cuando además
// forman parte del comité.
async function canManageRestrictions(req, res, next) {
  const u = req.session.usuario;
  if(!u) return res.status(401).json({ error:"No autorizado" });
  if(u.rol === "admin") return next();
  const funciones = u.funciones_extra || [];
  const rolAutorizado = ["orientador","auxiliar"].includes(u.rol) ||
    funciones.some(f => ["orientador","auxiliar"].includes(f));
  if(!rolAutorizado)
    return res.status(403).json({ error:"Solo Dirección, Orientación o Auxiliares asignados al Comité de Matrícula pueden gestionar restricciones." });
  try {
    const miembro = await pool.query("SELECT 1 FROM matricula_comite WHERE usuario_id=$1", [u.id]);
    if(miembro.rows.length) return next();
  } catch(e) { console.error("canManageRestrictions matricula:", e.message); }
  return res.status(403).json({ error:"Debe estar asignado al Comité de Matrícula para gestionar restricciones." });
}

function puedeGestionarBloqueos(req, res, next){
  const u=req.session.usuario;
  if(u && ["admin","administrativo","orientador"].includes(u.rol)) return next();
  return res.status(403).json({error:"Solo Dirección, administración u orientación pueden gestionar matrículas restringidas."});
}

async function bloqueoPendiente(estudianteId, anio, db=pool){
  const r=await db.query(`SELECT b.*,TRIM(CONCAT_WS(' ',u.nombre,u.primer_apellido,u.segundo_apellido)) AS creado_por_nombre
    FROM bloqueos_matricula b LEFT JOIN usuarios u ON u.id=b.creado_por
    WHERE b.estudiante_id=$1 AND b.anio=$2 AND b.activo=true AND b.autorizado_at IS NULL`,[estudianteId,anio]);
  return r.rows[0]||null;
}

async function condicionIdiomaTec(estudianteId,anio,db=pool){
  const r=await db.query(`SELECT t.condicion,m.convocatoria_estado
    FROM idioma_tecnologia_transicion t
    LEFT JOIN matricula m ON m.estudiante_id=t.estudiante_id AND m.anio=t.anio AND m.estado<>'eliminada'
    WHERE t.estudiante_id=$1 AND t.anio=$2`,[estudianteId,anio]);
  const {condicion,convocatoria_estado:resultado}=r.rows[0]||{};
  return {
    voca:condicion==='voca',
    enEspera:['convo','aplazado'].includes(condicion)&&!['aprobado','reprobado'].includes(resultado),
  };
}

const esAuxiliarReingreso=u=>u?.rol==="auxiliar";

function limpiarCedula(cedula){
  return String(cedula??"").replace(/[\s\-./\\]/g,"");
}

async function habilitarFamiliasMatricula(db,estudianteId,anio,uid){
  const r=await db.query(`SELECT enc.cedula FROM matricula m
    LEFT JOIN encargados enc ON enc.estudiante_id=m.estudiante_id AND enc.es_principal=true
    WHERE m.estudiante_id=$1 AND m.anio=$2 AND m.completada=true AND m.pago=true`,[estudianteId,anio]);
  if(!r.rows.length)return null;
  const cedula=limpiarCedula(r.rows[0].cedula);
  if(!cedula)return "sin_principal";
  const actual=await db.query("SELECT activo,servicio_habilitado FROM padres_acceso WHERE cedula=$1 FOR UPDATE",[cedula]);
  if(actual.rows.length && actual.rows[0].activo!==true)return "bloqueado";
  if(actual.rows[0]?.servicio_habilitado)return "ya_activado";
  if(actual.rows.length){
    await db.query(`UPDATE padres_acceso SET servicio_habilitado=true,
      servicio_habilitado_at=NOW(),servicio_habilitado_por=$2,
      servicio_deshabilitado_at=NULL,servicio_deshabilitado_por=NULL WHERE cedula=$1`,[cedula,uid]);
    return "activado";
  }
  const hash=await bcrypt.hash(cedula,10);
  const activado=await db.query(`INSERT INTO padres_acceso
    (cedula,password_hash,primer_login,activo,servicio_habilitado,servicio_habilitado_at,servicio_habilitado_por)
    VALUES($1,$2,true,true,true,NOW(),$3)
    ON CONFLICT(cedula) DO UPDATE SET servicio_habilitado=true,
      servicio_habilitado_at=NOW(),servicio_habilitado_por=$3,
      servicio_deshabilitado_at=NULL,servicio_deshabilitado_por=NULL
    WHERE padres_acceso.activo=true AND padres_acceso.servicio_habilitado IS DISTINCT FROM true
    RETURNING cedula`,[cedula,hash,uid]);
  if(activado.rows.length)return "activado";
  const vigente=await db.query("SELECT activo FROM padres_acceso WHERE cedula=$1",[cedula]);
  return vigente.rows[0]?.activo===true?"ya_activado":"bloqueado";
}

async function eleccionArchivada(id,anio,db=pool){
  const ultima=await db.query(`SELECT m.idioma,m.tecnologia
    FROM matricula m JOIN secciones s ON s.id=m.seccion_id
    WHERE m.estudiante_id=$1 AND m.estado IS DISTINCT FROM 'eliminada'
      AND s.nivel IN (10,11) AND m.anio<=$2
    ORDER BY m.anio DESC,m.id DESC LIMIT 1`,[id,anio]);
  return ultima.rows[0]||{};
}

async function permisoReingreso(estudianteId,anio,u,db=pool){
  const r=await db.query(`SELECT sr.id,sr.estado,sr.decidida_por,sr.nota
    FROM solicitudes_reingreso_matricula sr JOIN estudiantes e ON e.id=sr.estudiante_id
    WHERE sr.estudiante_id=$1 AND sr.anio=$2 AND sr.solicitada_por=$3
      AND e.archivado=true AND sr.retiro_en IS NOT DISTINCT FROM e.fecha_retiro
    ORDER BY sr.id DESC LIMIT 1`,[estudianteId,anio,u.id]);
  const solicitud=r.rows[0]||null;
  return {solicitud,puede:solicitud?.estado==="aprobada"};
}

router.get("/reingresos/:anio",canAccess,async(req,res)=>{
  if(!esAuxiliarReingreso(req.session.usuario))return res.status(403).json({error:"Solo auxiliares gestionan aprobaciones de reingreso."});
  const anio=Number(req.params.anio);
  if(!Number.isInteger(anio))return res.status(400).json({error:"Curso lectivo inválido."});
  const r=await pool.query(`SELECT sr.id,sr.motivo,e.cedula,
    CONCAT_WS(' ',e.primer_apellido,e.segundo_apellido,e.nombre) AS estudiante,
    CONCAT_WS(' ',u.nombre,u.primer_apellido,u.segundo_apellido) AS solicitante
    FROM solicitudes_reingreso_matricula sr
    JOIN estudiantes e ON e.id=sr.estudiante_id JOIN usuarios u ON u.id=sr.solicitada_por
    WHERE sr.anio=$1 AND sr.estado='pendiente' AND e.archivado=true
      AND sr.retiro_en IS NOT DISTINCT FROM e.fecha_retiro AND sr.solicitada_por<>$2
    ORDER BY sr.id`,[anio,req.session.usuario.id]);
  res.set("Cache-Control","no-store").json(r.rows);
});

router.post("/reingresos",canAccess,async(req,res)=>{
  const anio=Number(req.body?.anio),id=Number(req.body?.estudiante_id);
  const motivo=String(req.body?.motivo||"").trim();
  const u=req.session.usuario;
  const actual=await obtenerAnioActivo();
  if(![actual,actual+1].includes(anio)||!Number.isSafeInteger(id)||id<1||!motivo||motivo.length>500)
    return res.status(400).json({error:"Indicá el estudiante, el curso y un motivo de hasta 500 caracteres."});
  const client=await pool.connect();
  try{
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)",[anio]);
    const anterior=await permisoReingreso(id,anio,u,client);
    if(anterior.puede||anterior.solicitud?.estado==="pendiente"){
      await client.query("COMMIT");
      return res.json({estado:anterior.solicitud?.estado||"aprobada"});
    }
    const r=await client.query(`INSERT INTO solicitudes_reingreso_matricula
      (estudiante_id,anio,retiro_en,solicitada_por,motivo)
      SELECT e.id,$2,e.fecha_retiro,$3,$4 FROM estudiantes e WHERE e.id=$1 AND e.archivado=true
      RETURNING estado`,[id,anio,u.id,motivo]);
    await client.query("COMMIT");
    if(!r.rows.length)return res.status(409).json({error:"El expediente ya no está en Archivo."});
    res.json(r.rows[0]);
  }catch(e){
    await client.query("ROLLBACK");
    res.status(500).json({error:"No se pudo solicitar el reingreso."});
  }finally{client.release();}
});

router.put("/reingresos/:id",canAccess,async(req,res)=>{
  const u=req.session.usuario;
  if(!esAuxiliarReingreso(u))return res.status(403).json({error:"Solo auxiliares pueden decidir un reingreso."});
  const id=String(req.params.id),estado=req.body?.estado,nota=String(req.body?.nota||"").trim();
  if(!/^\d{1,18}$/.test(id)||!["aprobada","rechazada"].includes(estado)||nota.length>500)
    return res.status(400).json({error:"La decisión o la nota es inválida."});
  const r=await pool.query(`UPDATE solicitudes_reingreso_matricula sr
    SET estado=$2,decidida_por=$3,decidida_en=NOW(),nota=$4
    FROM estudiantes e WHERE sr.id=$1 AND sr.estado='pendiente' AND e.id=sr.estudiante_id
      AND e.archivado=true AND sr.retiro_en IS NOT DISTINCT FROM e.fecha_retiro AND sr.solicitada_por<>$3
    RETURNING sr.estado`,[id,estado,u.id,nota||null]);
  if(!r.rows.length)return res.status(409).json({error:"La solicitud requiere otra auxiliar o ya dejó de estar pendiente."});
  res.json(r.rows[0]);
});

// ── LISTAR MATRÍCULAS ─────────────────────────────────────────────────
router.get("/", canAccess, async (req, res) => {
  const anioActivo = await obtenerAnioActivo();
  const anio = parseInt(req.query.anio) || anioActivo;
  const r = await pool.query(`
    SELECT e.id, e.cedula, e.nombre, e.primer_apellido, e.segundo_apellido,
      e.tipo_ingreso, e.nivel_matricula, it.condicion AS condicion_idioma_tecnologia,
      COALESCE(ma.completada, CASE WHEN $2 THEN e.matricula_completada ELSE false END) AS matricula_completada,
      COALESCE(ma.estado, CASE WHEN $2 AND e.matricula_completada THEN 'completa' ELSE 'pendiente' END) AS matricula_estado,
      ma.seccion_origen_nombre, ma.pendiente_desde, ma.matricula_tardia_at, ma.destino_borrador,
      COALESCE(ma.convocatoria,false) AS convocatoria,
      COALESCE(ma.repitente,false) AS repitente,
      ma.convocatoria_estado, ma.nivel_solicitado, ma.nivel_origen,
      ma.convocatoria_resuelta_at,
      COALESCE(destino.nivel, CASE WHEN $2 THEN s.nivel END) AS nivel_seccion_matricula,
      ma.seccion_id AS matricula_seccion_id,
      ma.seccion_nombre AS matricula_seccion_nombre,
      ma.idioma AS matricula_idioma,
      ma.tecnologia AS matricula_tecnologia,
      ma.subgrupo AS matricula_subgrupo,
      e.idioma, e.tecnologia, eleccion_anterior.idioma AS idioma_heredado,
      eleccion_anterior.tecnologia AS tecnologia_heredada,
      eleccion_anterior.idioma_paso_11,eleccion_anterior.tecnologia_paso_11,eleccion_anterior.nuevo_sin_seccion,
      eleccion_anterior.repite_undecimo,eleccion_anterior.idioma_repite_11,eleccion_anterior.tecnologia_repite_11, eleccion_anterior.seccion_destino AS seccion_heredada,
      e.boleta_entregada,
      e.seccion_id, s.nombre AS seccion_nombre, e.created_at
    FROM estudiantes e
    LEFT JOIN secciones s ON s.id=e.seccion_id
    LEFT JOIN matricula ma ON ma.estudiante_id=e.id AND ma.anio=$1
    LEFT JOIN secciones destino ON destino.id=ma.seccion_id
    LEFT JOIN idioma_tecnologia_transicion it ON it.estudiante_id=e.id AND it.anio=$1
    ${unirEleccionAnterior("$1")}
    WHERE (e.activo=true AND COALESCE(e.archivado,false)=false OR ma.reingreso_archivo=true AND ma.completada=true)
      AND COALESCE(ma.estado,'') <> 'eliminada'
      AND it.condicion IS DISTINCT FROM 'voca'
    ORDER BY e.primer_apellido, e.segundo_apellido, e.nombre
  `, [anio, anio === anioActivo]);
  res.json(r.rows);
});

// Refresco liviano de una sola fila. La pantalla de matrícula usa este
// endpoint después de guardar para no volver a descargar y dibujar todo el
// padrón institucional.
router.get("/estudiante/:id", canAccess, async (req, res) => {
  const estudianteId = parseInt(req.params.id);
  const anioActivo = await obtenerAnioActivo();
  const anio = parseInt(req.query.anio) || anioActivo;
  if(!estudianteId) return res.status(400).json({ error:"Estudiante inválido" });
  const r = await pool.query(`
    SELECT e.id, e.cedula, e.nombre, e.primer_apellido, e.segundo_apellido,
      e.tipo_ingreso, e.nivel_matricula, it.condicion AS condicion_idioma_tecnologia,
      COALESCE(ma.completada, CASE WHEN $3 THEN e.matricula_completada ELSE false END) AS matricula_completada,
      COALESCE(ma.estado, CASE WHEN $3 AND e.matricula_completada THEN 'completa' ELSE 'pendiente' END) AS matricula_estado,
      ma.seccion_origen_nombre, ma.pendiente_desde, ma.matricula_tardia_at, ma.destino_borrador,
      COALESCE(ma.convocatoria,false) AS convocatoria,
      COALESCE(ma.repitente,false) AS repitente,
      ma.convocatoria_estado, ma.nivel_solicitado, ma.nivel_origen,
      ma.convocatoria_resuelta_at,
      COALESCE(destino.nivel, CASE WHEN $3 THEN s.nivel END) AS nivel_seccion_matricula,
      ma.seccion_id AS matricula_seccion_id,
      ma.seccion_nombre AS matricula_seccion_nombre,
      ma.idioma AS matricula_idioma,
      ma.tecnologia AS matricula_tecnologia,
      ma.subgrupo AS matricula_subgrupo,
      e.idioma, e.tecnologia, eleccion_anterior.idioma AS idioma_heredado,
      eleccion_anterior.tecnologia AS tecnologia_heredada,
      eleccion_anterior.idioma_paso_11,eleccion_anterior.tecnologia_paso_11,eleccion_anterior.nuevo_sin_seccion,
      eleccion_anterior.repite_undecimo,eleccion_anterior.idioma_repite_11,eleccion_anterior.tecnologia_repite_11, eleccion_anterior.seccion_destino AS seccion_heredada,
      e.boleta_entregada,
      e.seccion_id, s.nombre AS seccion_nombre, e.created_at
    FROM estudiantes e
    LEFT JOIN secciones s ON s.id=e.seccion_id
    LEFT JOIN matricula ma ON ma.estudiante_id=e.id AND ma.anio=$2
    LEFT JOIN secciones destino ON destino.id=ma.seccion_id
    LEFT JOIN idioma_tecnologia_transicion it ON it.estudiante_id=e.id AND it.anio=$2
    ${unirEleccionAnterior("$2")}
    WHERE e.id=$1 AND (e.activo=true AND COALESCE(e.archivado,false)=false OR ma.reingreso_archivo=true AND ma.completada=true)
      AND COALESCE(ma.estado,'') <> 'eliminada'
      AND it.condicion IS DISTINCT FROM 'voca'
  `, [estudianteId, anio, anio === anioActivo]);
  res.json(r.rows[0] || null);
});

// ── CARGAR POR CÉDULA (busca en estudiantes y prematrícula) ──────────
router.get("/cedula/:cedula", canAccess, async (req, res) => {
  res.set("Cache-Control","no-store");
  const cedula = limpiarCedula(req.params.cedula);
  if(!cedula)return res.status(400).json({error:"Ingresá una cédula válida."});
  const anio = parseInt(req.query.anio) || await obtenerAnioActivo();

  // Archivo puede consultarse por cédula desde Matrícula.
  const r = await pool.query(`
    SELECT e.*, s.nombre AS seccion_nombre,s.nivel AS nivel_actual,ma.seccion_id AS matricula_seccion_id,
      eleccion_anterior.idioma AS idioma_heredado,eleccion_anterior.tecnologia AS tecnologia_heredada,
      eleccion_anterior.idioma_paso_11,eleccion_anterior.tecnologia_paso_11,eleccion_anterior.nuevo_sin_seccion,
      eleccion_anterior.repite_undecimo,eleccion_anterior.idioma_repite_11,eleccion_anterior.tecnologia_repite_11, eleccion_anterior.seccion_destino AS seccion_heredada,
      ma.destino_borrador,ma.firmante_autorizado,ma.pago,it.condicion AS condicion_idioma_tecnologia,
      COALESCE(ma.convocatoria,false) AS convocatoria,
      COALESCE(ma.repitente,false) AS repitente,
      ma.convocatoria_estado, ma.nivel_solicitado, ma.nivel_origen, ma.seccion_origen_nombre,
      ma.estado AS matricula_estado_anual,
      ma.idioma AS matricula_idioma, ma.tecnologia AS matricula_tecnologia,
      ma.subgrupo AS matricula_subgrupo, ma.completada AS matricula_completada_anual
    FROM estudiantes e
    LEFT JOIN secciones s ON s.id=e.seccion_id
    LEFT JOIN matricula ma ON ma.estudiante_id=e.id AND ma.anio=$2
    LEFT JOIN idioma_tecnologia_transicion it ON it.estudiante_id=e.id AND it.anio=$2
    ${unirEleccionAnterior("$2")}
    WHERE regexp_replace(translate(e.cedula, './-' || chr(92), ''), '[[:space:]]', '', 'g')=$1
    LIMIT 2
  `, [cedula, anio]);

  if(r.rows.length>1)return res.status(409).json({error:"Hay más de un expediente con esa cédula. Solicitá revisión a Administración."});
  if(r.rows.length){
    const ficha=r.rows[0];
    const bloqueo=await bloqueoPendiente(ficha.id,anio);
    if(bloqueo)return res.json({fuente:"matricula_restringida",bloqueo});
    if(ficha.archivado){
      const eleccion=await eleccionArchivada(ficha.id,anio);
      const permiso=await permisoReingreso(ficha.id,anio,req.session.usuario);
      const archivo={id:ficha.id,cedula:ficha.cedula,nombre:ficha.nombre,
        primer_apellido:ficha.primer_apellido,segundo_apellido:ficha.segundo_apellido,
        seccion_archivo:ficha.seccion_archivo,fecha_retiro:ficha.fecha_archivo||ficha.fecha_retiro,
        idioma:ficha.idioma||eleccion.idioma,tecnologia:ficha.tecnologia||eleccion.tecnologia,
        permiso_reingreso:permiso};
      if(!permiso.puede)return res.json({fuente:"archivo",...archivo});
      Object.assign(ficha,archivo);
    }
    if(r.rows[0].condicion_idioma_tecnologia==='voca')
      return res.status(409).json({error:"Estudiante marcado VOCA para este año. No corresponde matricularlo en el liceo."});
    const encs = await pool.query(
      "SELECT * FROM encargados WHERE estudiante_id=$1 ORDER BY es_principal DESC",
      [r.rows[0].id]
    );
    return res.json({ fuente:"estudiante", ...r.rows[0], encargados: encs.rows });
  }

  // 2. Buscar en prematrícula
  try {
    const p = await pool.query(`
      SELECT pm.*,
        pe.parentesco, pe.cedula AS enc_cedula,
        pe.nombre AS enc_nombre, pe.primer_apellido AS enc_ap1,
        pe.segundo_apellido AS enc_ap2, pe.nacionalidad AS enc_nacionalidad,
        pe.fecha_nacimiento AS enc_fecha_nac
      FROM prematricula pm
      LEFT JOIN prematricula_encargado pe ON pe.prematricula_id=pm.id
      WHERE regexp_replace(translate(pm.cedula, './-' || chr(92), ''), '[[:space:]]', '', 'g')=$1
      ORDER BY pm.id DESC LIMIT 1
    `, [cedula]);
    if(p.rows.length) return res.json({ fuente:"prematricula", ...p.rows[0] });
  } catch(e) { console.error("matricula GET /cedula prematricula:", e.message); }

  return res.json(null);
});

// ── GUARDAR DATOS DEL ESTUDIANTE (Paso 1) ────────────────────────────
router.post("/guardar", canAccess, async (req, res) => {
  try {
  const {
    cedula:cedulaIngresada, nombre, primer_apellido, segundo_apellido, fecha_nacimiento,
    sexo, nacionalidad, correo, institucion_procedencia,
    provincia, canton, distrito, direccion_exacta,
    habita_con, habita_con_otro, adecuacion, tipo_ingreso, nivel_matricula,
    enfermedad, medicamento, telefonos_emergencia, encargados, anio, repitente
  } = req.body;

  const cedula=limpiarCedula(cedulaIngresada);
  if(!cedula||!nombre||!primer_apellido)
    return res.status(400).json({ error:"Datos incompletos." });

  const encargadosValidos = Array.isArray(encargados)
    ? encargados.filter(e => String(e?.nombre||"").trim())
    : [];
  const principales = encargadosValidos.filter(e => e.es_principal === true);
  if(!encargadosValidos.length)
    return res.status(400).json({ error:"La matrícula debe tener al menos un encargado." });
  if(principales.length !== 1)
    return res.status(400).json({ error:"Debe designar exactamente un encargado principal." });
  if(!limpiarCedula(principales[0].cedula) || !String(principales[0].primer_apellido||"").trim())
    return res.status(400).json({ error:"El encargado principal debe tener cédula, nombre y primer apellido." });

  const autorizados = Array.isArray(encargados)
    ? encargados.filter(e => e?.es_autorizado_matricula === true)
    : [];
  const autorizado = autorizados[0];
  if(autorizados.length > 1 || autorizado?.es_principal === true)
    return res.status(400).json({error:"Seleccioná solo un encargado adicional como autorizado para firmar."});
  if(autorizado && (!limpiarCedula(autorizado.cedula) ||
    !String(autorizado.nombre||"").trim() || !String(autorizado.primer_apellido||"").trim() ||
    encargadosValidos.some(e=>e!==autorizado && limpiarCedula(e.cedula)===limpiarCedula(autorizado.cedula))))
    return res.status(400).json({error:"El encargado autorizado debe tener cédula propia, nombre y primer apellido."});
  const firmante = autorizado ? {
    cedula:String(autorizado.cedula).trim(), nombre:String(autorizado.nombre).trim(),
    primer_apellido:String(autorizado.primer_apellido).trim(), segundo_apellido:autorizado.segundo_apellido||null,
    parentesco:autorizado.parentesco||null, telefono:autorizado.telefono||null, celular:autorizado.celular||null,
  } : null;
  const actualizarFirmante = encargadosValidos.some(e=>Object.hasOwn(e,"es_autorizado_matricula"));

  const uid = req.session.usuario.id;
  
  // Verificar que las columnas nuevas existen (pueden no existir en DB antigua)
  try {
    await pool.query("SELECT sexo, correo, provincia, canton, distrito, direccion_exacta, habita_con, habita_con_otro, adecuacion, tipo_ingreso, nivel_matricula, institucion_procedencia, enfermedad, medicamento, telefonos_emergencia FROM estudiantes LIMIT 0");
  } catch(colErr) {
    return res.status(500).json({ error: "Columnas de matrícula no encontradas en BD. Reiniciá el servidor para aplicar la migración." });
  }

  const client = await pool.connect();
  let guardada=false;
  try {
    await client.query("BEGIN");
    const existe = await client.query(`SELECT id,archivado FROM estudiantes
      WHERE regexp_replace(translate(cedula, './-' || chr(92), ''), '[[:space:]]', '', 'g')=$1 LIMIT 2 FOR UPDATE`,[cedula]);
    if(existe.rows.length>1)return res.status(409).json({error:"Hay más de un expediente con esa cédula. Solicitá revisión a Administración."});
    let estId;

    const anioActivo=await obtenerAnioActivo(client);
    const anioDestino = parseInt(anio) || anioActivo;
    if(existe.rows[0]?.archivado && !(await permisoReingreso(existe.rows[0].id,anioDestino,req.session.usuario,client)).puede)
      return res.status(409).json({error:"Estudiante en Archivo. Solicitá aprobación de reingreso a una auxiliar.",reingreso_requerido:true});
    if(existe.rows.length){
      if((await condicionIdiomaTec(existe.rows[0].id,anioDestino,client)).voca)
        return res.status(409).json({error:"Estudiante marcado VOCA para este año."});
      const bloqueo=await bloqueoPendiente(existe.rows[0].id,anioDestino,client);
      if(bloqueo) return res.status(423).json({error:`MATRÍCULA RESTRINGIDA. Motivo: ${bloqueo.motivo}. Se requiere autorización de Dirección para continuar.`,matricula_restringida:true,bloqueo});
      if(req.body.convocatoria!==true && Number(req.body.seccion_id)>0){
        const convivencia=await validarConvivencia(existe.rows[0].id,anioDestino,Number(req.body.seccion_id),anioDestino===anioActivo,client);
        if(convivencia.error)return res.status(409).json(convivencia.error);
      }
    }

    if(req.body.convocatoria!==true && Number(req.body.seccion_id)>0){
      const seccion=await seccionDestinoMatricula(client,Number(req.body.seccion_id),anioDestino);
      if(!seccion || Number(seccion.nivel)!==Number(nivel_matricula))
        return res.status(409).json({error:"Elegí una sección activa del nivel seleccionado."});
      if(Number(seccion.nivel)>=10){
        const previa=existe.rows.length?await client.query(`SELECT e.idioma AS est_idioma,e.tecnologia AS est_tecnologia,
          ma.idioma AS mat_idioma,ma.tecnologia AS mat_tecnologia,
          eleccion_anterior.idioma AS idioma_heredado,eleccion_anterior.tecnologia AS tecnologia_heredada,
          eleccion_anterior.idioma_paso_11,eleccion_anterior.tecnologia_paso_11,eleccion_anterior.nuevo_sin_seccion,
          eleccion_anterior.repite_undecimo,eleccion_anterior.idioma_repite_11,eleccion_anterior.tecnologia_repite_11
          FROM estudiantes e LEFT JOIN matricula ma ON ma.estudiante_id=e.id AND ma.anio=$2 AND ma.estado IS DISTINCT FROM 'eliminada'
          ${unirEleccionAnterior("$2")} WHERE e.id=$1`,[existe.rows[0].id,anioDestino]):{rows:[]};
        const ficha=previa.rows[0]||{nuevo_sin_seccion:tipo_ingreso==="nuevo"};
        if(tipo_ingreso && tipo_ingreso!=="nuevo")ficha.nuevo_sin_seccion=false;
        const eleccion=elegirParaMatricula(ficha,Number(seccion.nivel),req.body,idiomaSeccionMatricula(seccion,anioDestino));
        const error=validarEleccionSeccion(seccion,anioDestino,eleccion);
        if(error)return res.status(409).json(error);
      }
    }

    if(existe.rows.length){
      estId = existe.rows[0].id;
      await client.query(`
        UPDATE estudiantes SET
          nombre=$1, primer_apellido=$2, segundo_apellido=$3, fecha_nacimiento=$4,
          sexo=$5, nacionalidad=$6, correo=$7, institucion_procedencia=$8,
          provincia=$9, canton=$10, distrito=$11, direccion_exacta=$12,
          habita_con=$13, habita_con_otro=$14, adecuacion=$15, tipo_ingreso=COALESCE($16,tipo_ingreso),
          nivel_matricula=$17, enfermedad=$18, medicamento=$19,
          telefonos_emergencia=$20, activo=CASE WHEN archivado THEN activo ELSE true END
        WHERE id=$21
      `, [nombre, primer_apellido, segundo_apellido, fecha_nacimiento||null,
          sexo||null, nacionalidad||null, correo||null, institucion_procedencia||null,
          provincia||null, canton||null, distrito||null, direccion_exacta||null,
          habita_con||null, habita_con_otro||null, adecuacion||'ninguna',
          tipo_ingreso||null, nivel_matricula||null,
          enfermedad||null, medicamento||null, telefonos_emergencia||null, estId]);
    } else {
      const r = await client.query(`
        INSERT INTO estudiantes
          (cedula, nombre, primer_apellido, segundo_apellido, fecha_nacimiento,
           sexo, nacionalidad, correo, institucion_procedencia,
           provincia, canton, distrito, direccion_exacta,
           habita_con, habita_con_otro, adecuacion, tipo_ingreso, nivel_matricula,
           enfermedad, medicamento, telefonos_emergencia, activo)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,true)
        RETURNING id
      `, [cedula, nombre, primer_apellido, segundo_apellido, fecha_nacimiento||null,
          sexo||null, nacionalidad||null, correo||null, institucion_procedencia||null,
          provincia||null, canton||null, distrito||null, direccion_exacta||null,
          habita_con||null, habita_con_otro||null, adecuacion||'ninguna',
          tipo_ingreso||'regular', nivel_matricula||null,
          enfermedad||null, medicamento||null, telefonos_emergencia||null]);
      estId = r.rows[0].id;
    }

    // Guardar los encargados y la firma anual en la misma transacción.

    await client.query("DELETE FROM encargados WHERE estudiante_id=$1", [estId]);
    for(const e of encargadosValidos){
      await client.query(`
        INSERT INTO encargados
          (estudiante_id, parentesco, cedula, nombre, primer_apellido,
           segundo_apellido, nacionalidad, profesion, lugar_trabajo,
           telefono, celular, telefono_trabajo, email, es_principal)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
      `, [estId, e.parentesco||null, e.cedula||null, e.nombre||null, e.primer_apellido||null,
          e.segundo_apellido||null, e.nacionalidad||null, e.profesion||null, e.lugar_trabajo||null,
          e.telefono||null, e.celular||null, e.telefono_trabajo||null, e.email||null, e.es_principal===true]);
    }

    // Crear o reactivar el borrador anual. Guardar el paso 1 no equivale a
    // finalizar: la bandera completada solo cambia en /completar.
    const destino=Object.hasOwn(req.body,'seccion_id')?{
      seccion_id:Number(req.body.seccion_id)||null,idioma:String(req.body.idioma||''),tecnologia:String(req.body.tecnologia||''),
      nivel:Number(nivel_matricula)||null,convocatoria:req.body.convocatoria===true,repitente:repitente===true,convocatoria_manual:req.body.convocatoria_manual===true,
    }:null;
    await client.query(`INSERT INTO matricula(estudiante_id,anio,completada,estado,confirmado_por,repitente,destino_borrador,firmante_autorizado,pago)
      VALUES($1,$2,false,'pendiente',$3,$4,$5::jsonb,$6::jsonb,COALESCE($8,false))
      ON CONFLICT(estudiante_id,anio) DO UPDATE SET
        estado=CASE WHEN matricula.estado='eliminada' THEN 'pendiente' ELSE matricula.estado END,
        confirmado_por=CASE WHEN matricula.completada THEN matricula.confirmado_por ELSE $3 END,repitente=CASE WHEN matricula.seccion_id IS NULL THEN $4 ELSE matricula.repitente END,
        destino_borrador=COALESCE($5::jsonb,matricula.destino_borrador),
        firmante_autorizado=CASE WHEN $7 OR matricula.estado='eliminada' THEN $6::jsonb ELSE matricula.firmante_autorizado END,
        pago=COALESCE($8,CASE WHEN matricula.estado='eliminada' THEN false ELSE matricula.pago END)`,
      [estId,anioDestino,uid,repitente===true,destino?JSON.stringify(destino):null,firmante?JSON.stringify(firmante):null,actualizarFirmante,typeof req.body.pago==="boolean"?req.body.pago:null]);
    await client.query("COMMIT");
    guardada=true;
    res.json({ ok:true, estudiante_id: estId });
  } finally {
    // También cierra la transacción cuando una validación devuelve un error.
    try{if(!guardada)await client.query("ROLLBACK");}
    finally{client.release();}
  }
  } catch(err) {
    console.error('guardar matricula error:', err.message);
    return res.status(500).json({ error: err.message });
  }
});

// ── GUARDAR BECA COMEDOR ──────────────────────────────────────────────
router.post("/beca-comedor", canAccess, async (req, res) => {
  const { estudiante_id, cedula_estudiante, personas_hogar, tipo_vivienda,
          vive_con, recibe_avancemos, monto_avancemos,
          otros_ingresos, motivos, integrantes } = req.body;
  const anioDestino=parseInt(req.body.anio)||await obtenerAnioActivo();

  const personas=Number(personas_hogar);
  if(!Number.isInteger(personas)||personas<1||personas>20)
    return res.status(400).json({error:"Indique entre 1 y 20 personas en el hogar."});
  if(integrantes!==undefined && (!Array.isArray(integrantes)||integrantes.length!==personas))
    return res.status(400).json({error:"Complete un registro por cada persona del hogar."});
  const familia=(integrantes||[]).map(p=>({
    nombre:String(p?.nombre??'').trim(),
    identificacion:String(p?.identificacion??'').trim(),
    parentesco:String(p?.parentesco??'').trim(),
    edad:p?.edad===''||p?.edad==null?null:Number(p.edad),
    ocupacion:String(p?.ocupacion??'').trim(),
    ingreso:p?.ingreso===''||p?.ingreso==null?NaN:Number(p.ingreso),
  }));
  if(familia.some(p=>!p.nombre||!p.parentesco||!Number.isFinite(p.ingreso)||p.ingreso<0||p.ingreso>9999999999
    || (p.edad!==null&&(!Number.isInteger(p.edad)||p.edad<0||p.edad>130))))
    return res.status(400).json({error:"Revise nombre, parentesco, edad e ingreso por persona. Puede indicar ₡0 si no recibe ingresos."});
  const total=req.body.ingreso_mensual;
  const ingreso=familia.length?familia.reduce((suma,p)=>suma+Math.round(p.ingreso*100),0)/100
    : total==null||String(total).trim()===""?NaN:Math.round(Number(total)*100)/100;
  if(!Number.isFinite(ingreso)||ingreso<0||ingreso>=10000000000)
    return res.status(400).json({error:"Ingresá un total mensual válido entre ₡0 y ₡9.999.999.999,99."});
  const percapita = personas > 0 ? ingreso/personas : ingreso;

  let clasificacion, resolucion;
  if(percapita < 100000){
    clasificacion="Alta vulnerabilidad";   resolucion="aprobado";
  } else if(percapita <= 180000){
    clasificacion="Vulnerabilidad media";  resolucion="aprobado";
  } else if(percapita <= 300000){
    clasificacion="Vulnerabilidad baja";   resolucion="pendiente";
  } else {
    clasificacion="Fuera de prioridad";    resolucion="pendiente";
  }

  const client=await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)",[anioDestino]);
    const guardada=await client.query(`
      INSERT INTO solicitud_beca_comedor
        (estudiante_id, cedula_estudiante, personas_hogar, tipo_vivienda, vive_con,
         ingreso_mensual, recibe_avancemos, monto_avancemos, otros_ingresos, motivos,
         ingreso_percapita, clasificacion, resolucion, registrado_por,anio_destino,integrantes)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb) RETURNING id
    `, [estudiante_id||null, cedula_estudiante||null, personas, tipo_vivienda||null,
        vive_con||null, ingreso, recibe_avancemos||false, monto_avancemos||0,
        otros_ingresos||null, motivos||null, percapita, clasificacion,
        resolucion, req.session.usuario.id,anioDestino,JSON.stringify(familia)]);
    if(estudiante_id){
      await client.query(`INSERT INTO becas_comedor_anio
        (estudiante_id,anio,estado,solicitud_id,actualizado_por) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(estudiante_id,anio) DO UPDATE SET estado=EXCLUDED.estado,
        solicitud_id=EXCLUDED.solicitud_id,actualizado_por=EXCLUDED.actualizado_por,updated_at=NOW()`,
        [estudiante_id,anioDestino,resolucion,guardada.rows[0].id,req.session.usuario.id]);
      if(anioDestino===await obtenerAnioActivo(client)){
        await client.query("UPDATE estudiantes SET becado=$1 WHERE id=$2",
          [resolucion==="aprobado",estudiante_id]);
      }
    }
    await client.query("COMMIT");
  } catch(e) {
    await client.query("ROLLBACK");
    console.error('beca-comedor:', e.message);
    return res.status(500).json({ error: "No se pudo guardar la solicitud: " + e.message });
  } finally {
    client.release();
  }

  res.json({ ok:true, percapita, clasificacion, resolucion, ingreso_mensual:ingreso, integrantes:familia });
});

// ── GUARDAR ADECUACIÓN ────────────────────────────────────────────────
router.post("/adecuacion", canAccess, async (req, res) => {
  const { estudiante_id, motivo, antecedentes } = req.body;
  const tipo=String(req.body?.tipo||"");
  const anio=parseInt(req.body?.anio);
  if(!estudiante_id || !anio || !["no_significativa","significativa","acceso"].includes(tipo) || !String(motivo||"").trim())
    return res.status(400).json({ error:"Estudiante, año, tipo y motivo son obligatorios." });
  try {
    const existente=await pool.query(`SELECT id,estado FROM solicitud_adecuacion
      WHERE estudiante_id=$1 AND anio_destino=$2 AND estado IN ('guardada','enviada')
      ORDER BY id DESC LIMIT 1`,[estudiante_id,anio]);
    if(existente.rows[0]?.estado==='enviada')
      return res.status(409).json({ error:"Esta solicitud ya fue enviada al Comité de Apoyo y no puede reemplazarse desde matrícula." });
    if(existente.rows.length){
      await pool.query(`UPDATE solicitud_adecuacion SET tipo=$1,motivo=$2,antecedentes=$3,
        registrado_por=$4,updated_at=NOW() WHERE id=$5`,
        [tipo,String(motivo).trim(),String(antecedentes||'').trim(),req.session.usuario.id,existente.rows[0].id]);
    }else{
      await pool.query(`INSERT INTO solicitud_adecuacion
        (estudiante_id,tipo,motivo,antecedentes,anio_destino,estado,registrado_por)
        VALUES ($1,$2,$3,$4,$5,'guardada',$6)`,
        [estudiante_id,tipo,String(motivo).trim(),String(antecedentes||'').trim(),anio,req.session.usuario.id]);
    }
  } catch(e) {
    console.error('adecuacion error:', e.message);
    return res.status(500).json({ error: "No se pudo guardar la solicitud: " + e.message });
  }
  res.json({ ok:true });
});

// ── MATRÍCULA RESTRINGIDA (bloqueo individual) ───────────────────────
router.get("/bloqueos-estudiantes/:anio", puedeGestionarBloqueos, async (req,res)=>{
  const anio=parseInt(req.params.anio),activo=await obtenerAnioActivo();
  if(!anio) return res.status(400).json({error:"Año inválido."});
  const esActual=anio===activo;
  const r=await pool.query(`SELECT e.id,e.cedula,e.nombre,e.primer_apellido,e.segundo_apellido,e.subgrupo,
      CASE WHEN $2::boolean THEN e.seccion_id ELSE COALESCE(m.seccion_id,e.seccion_id) END AS seccion_id,
      s.nombre AS seccion_nombre
    FROM estudiantes e LEFT JOIN matricula m ON m.estudiante_id=e.id AND m.anio=$1
    LEFT JOIN secciones s ON s.id=CASE WHEN $2::boolean THEN e.seccion_id ELSE COALESCE(m.seccion_id,e.seccion_id) END
    WHERE e.activo=true AND COALESCE(e.archivado,false)=false
    ORDER BY e.primer_apellido,e.segundo_apellido,e.nombre`,[anio,esActual]);
  res.json(r.rows);
});

router.get("/bloqueos/:anio", puedeGestionarBloqueos, async (req,res)=>{
  const anio=parseInt(req.params.anio);
  if(!anio) return res.status(400).json({error:"Año inválido."});
  const r=await pool.query(`SELECT b.*,e.cedula,e.nombre,e.primer_apellido,e.segundo_apellido,
      s.nombre AS seccion_nombre,
      TRIM(CONCAT_WS(' ',uc.nombre,uc.primer_apellido,uc.segundo_apellido)) AS creado_por_nombre,
      TRIM(CONCAT_WS(' ',ua.nombre,ua.primer_apellido,ua.segundo_apellido)) AS autorizado_por_nombre
    FROM bloqueos_matricula b JOIN estudiantes e ON e.id=b.estudiante_id
    LEFT JOIN secciones s ON s.id=e.seccion_id LEFT JOIN usuarios uc ON uc.id=b.creado_por
    LEFT JOIN usuarios ua ON ua.id=b.autorizado_por
    WHERE b.anio=$1 AND b.activo=true ORDER BY e.primer_apellido,e.segundo_apellido,e.nombre`,[anio]);
  res.json(r.rows);
});

router.post("/bloqueos", puedeGestionarBloqueos, async (req,res)=>{
  const anio=parseInt(req.body.anio), estudianteId=parseInt(req.body.estudiante_id);
  const motivo=String(req.body.motivo||'').trim();
  if(!anio||!estudianteId||motivo.length<5) return res.status(400).json({error:"Seleccione estudiante, año y escriba el motivo."});
  await pool.query("INSERT INTO anios_lectivos(anio,estado) VALUES($1,'preparacion') ON CONFLICT(anio) DO NOTHING",[anio]);
  await pool.query(`INSERT INTO bloqueos_matricula(anio,estudiante_id,motivo,activo,creado_por,creado_at,autorizado_por,autorizado_at,autorizacion_nota,levantado_por,levantado_at)
    VALUES($1,$2,$3,true,$4,NOW(),NULL,NULL,NULL,NULL,NULL)
    ON CONFLICT(anio,estudiante_id) DO UPDATE SET motivo=EXCLUDED.motivo,activo=true,creado_por=EXCLUDED.creado_por,
      creado_at=NOW(),autorizado_por=NULL,autorizado_at=NULL,autorizacion_nota=NULL,levantado_por=NULL,levantado_at=NULL,solicitud_autorizacion=NULL`,
    [anio,estudianteId,motivo,req.session.usuario.id]);
  res.json({ok:true});
});

router.post("/bloqueos/:id/solicitar", canAccess, async (req,res)=>{
  const id=Number(req.params.id), anio=Number(req.body?.anio);
  const motivo=String(req.body?.motivo||"").trim();
  if(!Number.isSafeInteger(id)||id<1||!Number.isInteger(anio)||!motivo||motivo.length>500)
    return res.status(400).json({error:"Indicá un motivo de hasta 500 caracteres."});
  const r=await pool.query(`UPDATE bloqueos_matricula SET solicitud_autorizacion=
      COALESCE(solicitud_autorizacion,jsonb_build_object('solicitada_por',$3::int,'motivo',$4::text,'solicitada_at',NOW()))
    WHERE id=$1 AND anio=$2 AND activo=true AND autorizado_at IS NULL RETURNING id`,
    [id,anio,req.session.usuario.id,motivo]);
  if(!r.rows.length)return res.status(409).json({error:"La matrícula ya no tiene una restricción pendiente."});
  res.json({ok:true});
});

router.post("/bloqueos/:id/autorizar", puedeGestionarBloqueos, async (req,res)=>{
  if(req.session.usuario.rol!=="admin") return res.status(403).json({error:"Solo Dirección puede autorizar una matrícula restringida."});
  const nota=String(req.body?.nota||'').trim();
  const r=await pool.query(`UPDATE bloqueos_matricula SET autorizado_por=$1,autorizado_at=NOW(),autorizacion_nota=$2
    WHERE id=$3 AND activo=true RETURNING id`,[req.session.usuario.id,nota||null,req.params.id]);
  if(!r.rows.length) return res.status(404).json({error:"Restricción no encontrada."});
  res.json({ok:true});
});

router.delete("/bloqueos/:id", puedeGestionarBloqueos, async (req,res)=>{
  const r=await pool.query(`UPDATE bloqueos_matricula SET activo=false,levantado_por=$1,levantado_at=NOW()
    WHERE id=$2 AND activo=true RETURNING id`,[req.session.usuario.id,req.params.id]);
  if(!r.rows.length) return res.status(404).json({error:"Restricción no encontrada."});
  res.json({ok:true});
});

// ── COMPLETAR MATRÍCULA ───────────────────────────────────────────────
router.post("/completar/:id", canAccess, async (req, res) => {
  const client=await pool.connect();
  let confirmada=false;
  const cerrar=async body=>{
    const familias_lcf=await habilitarFamiliasMatricula(client,req.params.id,anio,req.session.usuario.id);
    await client.query("COMMIT");
    confirmada=true;
    return res.json({...body,familias_lcf});
  };
  let anio;
  try{
    await client.query("BEGIN");
    anio = parseInt(req.body?.anio || req.query.anio) || await obtenerAnioActivo(client);
    await client.query("SELECT pg_advisory_xact_lock($1)",[anio]);
    const anioActivo = await obtenerAnioActivo(client);
    const convocatoria = req.body?.convocatoria === true;
    let nivelSolicitado = parseInt(req.body?.nivel_solicitado) || null;
    const uid = req.session.usuario.id;
    const ficha=await client.query(`SELECT e.archivado,m.convocatoria,m.convocatoria_estado,m.nivel_origen
      FROM estudiantes e LEFT JOIN matricula m ON m.estudiante_id=e.id AND m.anio=$2
      WHERE e.id=$1 FOR UPDATE OF e`,[req.params.id,anio]);
    if(!ficha.rows.length)return res.status(404).json({error:"Estudiante no encontrado."});
    const pendienteConvocatoria=ficha.rows[0].convocatoria && ficha.rows[0].convocatoria_estado==="pendiente";
    if(anio===anioActivo && anio>=2027 && pendienteConvocatoria && !convocatoria)
      return res.status(409).json({error:"Usá Resolver en la lista de Matrícula para registrar el resultado de la Convocatoria y asignar la sección.",convocatoria_pendiente:true});
    const reingreso=!!ficha.rows[0]?.archivado;
    if(reingreso && !(await permisoReingreso(req.params.id,anio,req.session.usuario,client)).puede)
      return res.status(409).json({error:"El reingreso requiere aprobación de una auxiliar.",reingreso_requerido:true});
    const transicion=await condicionIdiomaTec(req.params.id,anio,client);
    if(transicion.voca)return res.status(409).json({error:"Estudiante marcado VOCA para este año."});
    // La selección de matrícula es manual. El expediente oficial conserva sus reglas por año.
    const controlConv=await client.query(`SELECT condicion,nivel,modo_informativo,total_aplazadas,limite_institucional
      FROM convocatoria_expedientes WHERE estudiante_id=$1 AND anio=$2`,[req.params.id,anio-1]);
    const control=controlConv.rows[0];
    if((anio-1)>=2027 && control && !control.modo_informativo){
      if(!convocatoria && ['con_derecho','sincronizado','pendiente'].includes(control.condicion))
        return res.status(409).json({error:"El expediente oficial tiene convocatoria pendiente. Si corresponde dejar la matrícula en espera, marcá Convocatoria manualmente."});
      if(['bloqueado_limite','bloqueado_ausentismo','repite'].includes(control.condicion)){
        if(convocatoria)return res.status(409).json({error:"El expediente oficial indica que debe repetir. Quitá la marca de Convocatoria."});
        nivelSolicitado=Number(control.nivel);
      }
    }
    const bloqueo=await bloqueoPendiente(req.params.id,anio,client);
    if(bloqueo) return res.status(423).json({error:`MATRÍCULA RESTRINGIDA. Motivo: ${bloqueo.motivo}. Dirección debe autorizarla antes de finalizar.`,matricula_restringida:true,bloqueo});
    if(convocatoria){
      const est = await client.query(`SELECT e.id,e.nivel_matricula,s.nivel AS nivel_actual
        FROM estudiantes e LEFT JOIN secciones s ON s.id=e.seccion_id WHERE e.id=$1`, [req.params.id]);
      if(!est.rows.length) return res.status(404).json({ error:"Estudiante no encontrado." });
      const nivelDestino = nivelSolicitado || parseInt(est.rows[0].nivel_matricula) || null;
      if(!nivelDestino) return res.status(400).json({ error:"Indique el nivel que cursaría si aprueba la convocatoria." });
      const nivelOrigen = ficha.rows[0].nivel_origen || parseInt(est.rows[0].nivel_actual) || Math.max(7, nivelDestino - 1);
      await client.query(`INSERT INTO matricula
        (estudiante_id,anio,seccion_id,seccion_nombre,completada,estado,confirmado_por,
         convocatoria,convocatoria_estado,nivel_solicitado,nivel_origen,
         convocatoria_resuelta_por,convocatoria_resuelta_at,reingreso_archivo)
        VALUES ($1,$2,NULL,'',true,'convocatoria',$3,true,'pendiente',$4,$5,NULL,NULL,$6)
        ON CONFLICT (estudiante_id,anio) DO UPDATE SET
          seccion_id=NULL,seccion_nombre='',completada=true,estado='convocatoria',confirmado_por=$3,
          convocatoria=true,convocatoria_estado='pendiente',nivel_solicitado=$4,nivel_origen=$5,
          convocatoria_resuelta_por=NULL,convocatoria_resuelta_at=NULL,reingreso_archivo=$6`,
        [req.params.id,anio,uid,nivelDestino,nivelOrigen,reingreso]);
      if(anio === anioActivo)
        await client.query("UPDATE estudiantes SET seccion_id=NULL,matricula_completada=false WHERE id=$1", [req.params.id]);
      await client.query(`UPDATE prematricula p SET estado='matriculado'
        FROM estudiantes e WHERE e.id=$1 AND p.cedula=e.cedula`,[req.params.id]);
      return await cerrar({ok:true,convocatoria:true,estado:"pendiente",nivel_solicitado:nivelDestino,nivel_origen:nivelOrigen});
    }
    if(req.body?.seccion_id){
      const solicitud={session:req.session,body:{...req.body,anio,estudiante_id:Number(req.params.id),
        nivel_solicitado:nivelSolicitado,forzar:false}};
      const {status,body}=await asignarMatricula(solicitud,client,req.body.convocatoria===false);
      if(status!==200)return res.status(status).json(body);
      await client.query(`UPDATE matricula SET nivel_solicitado=$3 WHERE estudiante_id=$1 AND anio=$2`,
        [req.params.id,anio,nivelSolicitado]);
      await client.query(`UPDATE prematricula p SET estado='matriculado'
        FROM estudiantes e WHERE e.id=$1 AND p.cedula=e.cedula`,[req.params.id]);
      return await cerrar({...body,convocatoria:false});
    }
    if(req.body?.requiere_seccion===true||reingreso)
      return res.status(400).json({error:"Elegí una sección para finalizar la matrícula."});
    await client.query(`INSERT INTO matricula
      (estudiante_id,anio,completada,estado,confirmado_por,convocatoria,convocatoria_estado,nivel_solicitado,nivel_origen)
      VALUES ($1,$2,true,'completa',$3,false,NULL,$4,NULL)
      ON CONFLICT (estudiante_id,anio) DO UPDATE SET
        completada=true,
        estado=CASE
          WHEN matricula.estado='pendiente_matricula' AND matricula.seccion_id IS NULL THEN 'pendiente_matricula'
          WHEN matricula.convocatoria=true AND matricula.convocatoria_estado IN ('aprobado','reprobado') THEN matricula.estado
          ELSE 'completa' END,
        confirmado_por=$3,
        convocatoria=CASE WHEN matricula.convocatoria_estado IN ('aprobado','reprobado') THEN true ELSE false END,
        convocatoria_estado=CASE WHEN matricula.convocatoria_estado IN ('aprobado','reprobado')
          THEN matricula.convocatoria_estado ELSE NULL END,
        nivel_solicitado=COALESCE($4,matricula.nivel_solicitado),
        nivel_origen=CASE WHEN matricula.convocatoria_estado IN ('aprobado','reprobado')
          THEN matricula.nivel_origen ELSE NULL END`,
      [req.params.id,anio,uid,nivelSolicitado]);
    if(anio === anioActivo)
      await client.query("UPDATE estudiantes SET matricula_completada=true WHERE id=$1", [req.params.id]);
    await client.query(`UPDATE prematricula p SET estado='matriculado'
      FROM estudiantes e WHERE e.id=$1 AND p.cedula=e.cedula`,[req.params.id]);
    await cerrar({ok:true,convocatoria:false});
  }catch(e){
    return res.status(500).json({error:"No se pudo finalizar la matrícula."});
  }finally{
    try{if(!confirmada)await client.query("ROLLBACK");}
    finally{client.release();}
  }
});

// ── ELIMINAR MATRÍCULA (soft delete) ─────────────────────────────────
router.delete("/:id", canAccess, async (req, res) => {
  const { justificacion, anio } = req.body || {};
  if(!justificacion?.trim())
    return res.status(400).json({ error:"La justificación es obligatoria." });
  const r = await pool.query("SELECT id FROM estudiantes WHERE id=$1", [req.params.id]);
  if(!r.rows.length) return res.status(404).json({ error:"No encontrado." });
  const anioActivo = await obtenerAnioActivo();
  const anioObjetivo = parseInt(anio) || anioActivo;
  if(anioObjetivo !== anioActivo){
    await pool.query(`INSERT INTO matricula(estudiante_id,anio,completada,estado,confirmado_por,observaciones)
      VALUES($1,$2,false,'eliminada',$3,$4)
      ON CONFLICT(estudiante_id,anio) DO UPDATE SET completada=false,estado='eliminada',
        seccion_id=NULL,seccion_nombre='',confirmado_por=$3,observaciones=$4`,
      [req.params.id,anioObjetivo,req.session.usuario.id,justificacion.trim()]);
    await pool.query(`UPDATE solicitud_adecuacion SET estado='cancelada',updated_at=NOW()
      WHERE estudiante_id=$1 AND anio_destino=$2 AND estado='guardada'`,[req.params.id,anioObjetivo]);
    return res.json({ ok:true, matricula_anual_eliminada:true });
  }
  // Get cedula to revert prematricula
  const est = await pool.query("SELECT cedula FROM estudiantes WHERE id=$1", [req.params.id]);
  await pool.query("UPDATE estudiantes SET activo=false, matricula_completada=false WHERE id=$1", [req.params.id]);
  // Revertir estado de prematrícula si existe
  if(est.rows.length) {
    try {
      await pool.query(
        "UPDATE prematricula SET estado='pendiente' WHERE cedula=$1 AND estado='matriculado'",
        [est.rows[0].cedula]
      );
    } catch(e) { console.error("matricula UPDATE prematricula pendiente:", e.message); }
  }
  res.json({ ok:true });
});

// ═══════════════════════════════════════════════════════════════════════════
//  MATRÍCULA CON SECCIÓN POR AÑO (cupos, idioma, tecnología)
// ═══════════════════════════════════════════════════════════════════════════

async function anioActualCR(){ return obtenerAnioActivo(); }

// Las restricciones se guardan una sola vez por pareja y año. Internamente
// siempre se conserva primero el ID menor, por eso funcionan en ambos sentidos.
function normalizarPareja(estudianteA, estudianteB){
  const a = parseInt(estudianteA);
  const b = parseInt(estudianteB);
  return a < b ? [a,b] : [b,a];
}

async function listarRestricciones(anio, estudianteId = null){
  const activo = await obtenerAnioActivo();
  const esActual = Number(anio) === activo;
  const params = [Number(anio), esActual];
  let filtro = "";
  if(estudianteId){
    params.push(Number(estudianteId));
    filtro = "AND (r.estudiante_a_id=$3 OR r.estudiante_b_id=$3)";
  }
  const r = await pool.query(`
    SELECT r.id, r.anio, r.estudiante_a_id, r.estudiante_b_id, r.motivo,
      r.creada_at,
      ea.cedula AS estudiante_a_cedula,
      ea.nombre AS estudiante_a_nombre, ea.primer_apellido AS estudiante_a_ap1, ea.segundo_apellido AS estudiante_a_ap2,
      eb.cedula AS estudiante_b_cedula,
      eb.nombre AS estudiante_b_nombre, eb.primer_apellido AS estudiante_b_ap1, eb.segundo_apellido AS estudiante_b_ap2,
      CASE WHEN $2::boolean THEN ea.seccion_id ELSE ma.seccion_id END AS estudiante_a_seccion_id,
      CASE WHEN $2::boolean THEN eb.seccion_id ELSE mb.seccion_id END AS estudiante_b_seccion_id,
      sa.nombre AS estudiante_a_seccion,
      sb.nombre AS estudiante_b_seccion,
      (CASE WHEN $2::boolean THEN ea.seccion_id ELSE ma.seccion_id END IS NOT NULL
       AND CASE WHEN $2::boolean THEN ea.seccion_id ELSE ma.seccion_id END =
           CASE WHEN $2::boolean THEN eb.seccion_id ELSE mb.seccion_id END) AS conflicto_actual,
      TRIM(CONCAT_WS(' ', u.nombre, u.primer_apellido, u.segundo_apellido)) AS creada_por_nombre
    FROM restricciones_matricula r
    JOIN estudiantes ea ON ea.id=r.estudiante_a_id
    JOIN estudiantes eb ON eb.id=r.estudiante_b_id
    LEFT JOIN matricula ma ON ma.estudiante_id=ea.id AND ma.anio=r.anio
    LEFT JOIN matricula mb ON mb.estudiante_id=eb.id AND mb.anio=r.anio
    LEFT JOIN secciones sa ON sa.id=CASE WHEN $2::boolean THEN ea.seccion_id ELSE ma.seccion_id END
    LEFT JOIN secciones sb ON sb.id=CASE WHEN $2::boolean THEN eb.seccion_id ELSE mb.seccion_id END
    LEFT JOIN usuarios u ON u.id=r.creada_por
    WHERE r.anio=$1 AND r.activa=true ${filtro}
    ORDER BY ea.primer_apellido, ea.segundo_apellido, ea.nombre,
             eb.primer_apellido, eb.segundo_apellido, eb.nombre
  `, params);
  return r.rows;
}

// ── RESTRICCIONES DE CONVIVENCIA POR AÑO ─────────────────────────────
// Lista institucional, sin limitarla a los grupos del usuario. Se usa solo
// dentro del módulo autorizado de restricciones para poder relacionar a dos
// estudiantes de cualquier sección del colegio.
router.get("/restricciones-estudiantes/:anio", canManageRestrictions, async (req, res) => {
  const anio = parseInt(req.params.anio);
  if(!anio) return res.status(400).json({ error:"Año inválido" });
  const activo = await obtenerAnioActivo();
  const esActual = anio === activo;
  const r = await pool.query(`
    SELECT e.id, e.cedula, e.nombre, e.primer_apellido, e.segundo_apellido,
      e.subgrupo,
      CASE WHEN $2::boolean THEN e.seccion_id ELSE COALESCE(m.seccion_id,e.seccion_id) END AS seccion_id,
      s.nombre AS seccion_nombre
    FROM estudiantes e
    LEFT JOIN matricula m ON m.estudiante_id=e.id AND m.anio=$1
    LEFT JOIN secciones s ON s.id=CASE WHEN $2::boolean THEN e.seccion_id ELSE COALESCE(m.seccion_id,e.seccion_id) END
    WHERE e.activo=true AND COALESCE(e.archivado,false)=false
    ORDER BY e.primer_apellido,e.segundo_apellido,e.nombre
  `, [anio, esActual]);
  res.json(r.rows);
});

// Catálogo completo para el filtro. No depende de que una sección ya tenga
// estudiantes matriculados, por lo que también aparecen las secciones vacías.
router.get("/restricciones-secciones/:anio", canManageRestrictions, async (req, res) => {
  const anio = parseInt(req.params.anio);
  if(!anio) return res.status(400).json({ error:"Año inválido" });
  const r = await pool.query(`
    SELECT s.id AS seccion_id,s.nombre,s.nivel
    FROM secciones s
    WHERE NOT EXISTS (SELECT 1 FROM secciones_anio WHERE anio=$1)
       OR EXISTS (SELECT 1 FROM secciones_anio sa
                  WHERE sa.anio=$1 AND sa.seccion_id=s.id AND sa.activa=true)
    ORDER BY s.nivel,s.nombre
  `,[anio]);
  res.json(r.rows);
});

router.get("/restricciones/:anio", canAccess, async (req, res) => {
  const anio = parseInt(req.params.anio);
  if(!anio) return res.status(400).json({ error:"Año inválido" });
  res.json(await listarRestricciones(anio, req.query.estudiante_id));
});

router.post("/restricciones", canManageRestrictions, async (req, res) => {
  const anio = parseInt(req.body.anio);
  const est1 = parseInt(req.body.estudiante_a_id);
  const est2 = parseInt(req.body.estudiante_b_id);
  const motivo = String(req.body.motivo || "").trim();
  if(!anio || !est1 || !est2) return res.status(400).json({ error:"Seleccione los dos estudiantes y el año." });
  if(est1 === est2) return res.status(400).json({ error:"Debe seleccionar dos estudiantes diferentes." });
  if(motivo.length < 5) return res.status(400).json({ error:"Escriba el motivo de la restricción." });
  if(motivo.length > 500) return res.status(400).json({ error:"El motivo no puede superar 500 caracteres." });
  const estudiantes = await pool.query(`SELECT id FROM estudiantes
    WHERE id=ANY($1::int[]) AND activo=true AND COALESCE(archivado,false)=false`, [[est1,est2]]);
  if(estudiantes.rows.length !== 2)
    return res.status(404).json({ error:"Uno de los estudiantes no existe o está archivado." });
  await pool.query("INSERT INTO anios_lectivos (anio,estado) VALUES ($1,'preparacion') ON CONFLICT (anio) DO NOTHING", [anio]);
  const [a,b] = normalizarPareja(est1,est2);
  const guardada = await pool.query(`
    INSERT INTO restricciones_matricula
      (anio,estudiante_a_id,estudiante_b_id,motivo,activa,creada_por,eliminada_por,eliminada_at)
    VALUES ($1,$2,$3,$4,true,$5,NULL,NULL)
    ON CONFLICT (anio,estudiante_a_id,estudiante_b_id) DO UPDATE SET
      motivo=EXCLUDED.motivo, activa=true, creada_por=EXCLUDED.creada_por,
      creada_at=NOW(), eliminada_por=NULL, eliminada_at=NULL
    RETURNING id
  `, [anio,a,b,motivo,req.session.usuario.id]);
  const fila = (await listarRestricciones(anio)).find(x=>x.id===guardada.rows[0].id);
  res.json({ ok:true, restriccion:fila, conflicto_actual:!!fila?.conflicto_actual });
});

router.delete("/restricciones/:id", canManageRestrictions, async (req, res) => {
  const r = await pool.query(`UPDATE restricciones_matricula
    SET activa=false,eliminada_por=$1,eliminada_at=NOW()
    WHERE id=$2 AND activa=true RETURNING id`, [req.session.usuario.id,req.params.id]);
  if(!r.rows.length) return res.status(404).json({ error:"Restricción no encontrada." });
  res.json({ ok:true });
});

async function conflictosEnSeccion(estudianteId, anio, seccionId, esActual, db = pool){
  const r = await db.query(`
    WITH restringidos AS (
      SELECT id AS restriccion_id,
             CASE WHEN estudiante_a_id=$1 THEN estudiante_b_id ELSE estudiante_a_id END AS otro_id,
             motivo
      FROM restricciones_matricula
      WHERE anio=$2 AND activa=true AND (estudiante_a_id=$1 OR estudiante_b_id=$1)
    )
    SELECT rr.restriccion_id, rr.otro_id, rr.motivo, e.nombre, e.primer_apellido, e.segundo_apellido, s.nombre AS seccion_nombre
    FROM restringidos rr
    JOIN estudiantes e ON e.id=rr.otro_id
    LEFT JOIN matricula m ON m.estudiante_id=e.id AND m.anio=$2
    LEFT JOIN secciones s ON s.id=CASE WHEN $4::boolean THEN e.seccion_id ELSE m.seccion_id END
    WHERE CASE WHEN $4::boolean THEN e.seccion_id ELSE m.seccion_id END=$3
      AND (e.activo=true AND COALESCE(e.archivado,false)=false OR NOT $4::boolean AND m.reingreso_archivo=true)
    ORDER BY e.primer_apellido,e.segundo_apellido,e.nombre
  `, [estudianteId,anio,seccionId,esActual]);
  return r.rows;
}

async function excepcionAprobada(estudianteId, anio, seccionId, conflictos, db=pool){
  if(!conflictos.length) return null;
  const ids=conflictos.map(x=>Number(x.restriccion_id)).sort((a,b)=>a-b);
  const r=await db.query(`SELECT * FROM excepciones_restriccion_matricula
    WHERE estudiante_id=$1 AND anio=$2 AND seccion_id=$3 AND estado='aprobada'
    ORDER BY resuelta_at DESC,id DESC`,[estudianteId,anio,seccionId]);
  return r.rows.find(x=>{
    const guardadas=Array.isArray(x.restriccion_ids)?x.restriccion_ids.map(Number):[];
    return ids.every(id=>guardadas.includes(id));
  })||null;
}

async function validarConvivencia(estudianteId,anio,seccionId,esActual,db){
  const incompatibles=await conflictosEnSeccion(estudianteId,anio,seccionId,esActual,db);
  const excepcion=await excepcionAprobada(estudianteId,anio,seccionId,incompatibles,db);
  if(!incompatibles.length || excepcion)return {excepcion};
  const nombres=incompatibles.map(e=>[e.nombre,e.primer_apellido,e.segundo_apellido].filter(Boolean).join(" ")).join(", ");
  return {error:{
    error:`El estudiante tiene una restricción de convivencia con ${nombres} en la sección ${incompatibles[0].seccion_nombre}. Motivo: ${incompatibles[0].motivo}. Elegí otra sección o solicitá aprobación a Dirección.`,
    restriccion:true,requiere_excepcion:true,incompatibles,estudiante_id:estudianteId
  }};
}

// Solicitar una excepción no levanta el bloqueo individual de matrícula: ese
// bloqueo es absoluto y se valida antes de crear o utilizar la solicitud.
router.post('/restricciones-excepciones', canAccess, async (req,res)=>{
  const estudianteId=parseInt(req.body.estudiante_id);
  const anio=parseInt(req.body.anio);
  const seccionId=parseInt(req.body.seccion_id);
  const motivo=String(req.body.motivo||'').trim();
  if(!estudianteId||!anio||!seccionId||motivo.length<10)
    return res.status(400).json({error:'Indique estudiante, sección y una justificación de al menos 10 caracteres.'});
  const bloqueo=await bloqueoPendiente(estudianteId,anio);
  if(bloqueo) return res.status(423).json({error:`Este estudiante tiene una restricción absoluta de matrícula: ${bloqueo.motivo}`,matricula_restringida:true});
  const esActual=anio===await obtenerAnioActivo();
  const conflictos=await conflictosEnSeccion(estudianteId,anio,seccionId,esActual);
  if(!conflictos.length) return res.status(409).json({error:'Ya no existe un conflicto de restricción en esa sección.'});
  await pool.query(`UPDATE excepciones_restriccion_matricula SET estado='cancelada'
    WHERE estudiante_id=$1 AND anio=$2 AND seccion_id=$3 AND estado='pendiente'`,[estudianteId,anio,seccionId]);
  const r=await pool.query(`INSERT INTO excepciones_restriccion_matricula
    (anio,estudiante_id,seccion_id,restriccion_ids,motivo_solicitud,solicitada_por)
    VALUES($1,$2,$3,$4::jsonb,$5,$6) RETURNING *`,[
      anio,estudianteId,seccionId,JSON.stringify(conflictos.map(x=>Number(x.restriccion_id))),motivo,req.session.usuario.id
    ]);
  await pool.query(`INSERT INTO notificaciones(usuario_id,tipo,mensaje)
    SELECT id,'matricula', $1 FROM usuarios WHERE rol='admin' AND activo=true`,
    [`⚠️ Solicitud de excepción de restricción para matrícula ${anio}. Requiere decisión de Dirección.`]);
  res.json({ok:true,solicitud:r.rows[0]});
});

router.get('/restricciones-excepciones/:anio', canAccess, async (req,res)=>{
  const anio=parseInt(req.params.anio);
  const r=await pool.query(`SELECT x.*,s.nombre AS seccion_nombre,
      TRIM(CONCAT_WS(' ',e.primer_apellido,e.segundo_apellido,e.nombre)) AS estudiante_nombre,
      TRIM(CONCAT_WS(' ',u.nombre,u.primer_apellido,u.segundo_apellido)) AS solicitante_nombre
    FROM excepciones_restriccion_matricula x
    JOIN estudiantes e ON e.id=x.estudiante_id JOIN secciones s ON s.id=x.seccion_id
    LEFT JOIN usuarios u ON u.id=x.solicitada_por
    WHERE x.anio=$1 ORDER BY CASE x.estado WHEN 'pendiente' THEN 0 ELSE 1 END,x.solicitada_at DESC`,[anio]);
  res.json(r.rows);
});

router.post('/restricciones-excepciones/:id/resolver', requireAuth, async (req,res)=>{
  if(req.session.usuario.rol!=='admin') return res.status(403).json({error:'Solo Dirección puede resolver esta excepción.'});
  const estado=String(req.body.estado||'');
  const respuesta=String(req.body.respuesta||'').trim();
  if(!['aprobada','rechazada'].includes(estado)) return res.status(400).json({error:'Decisión inválida.'});
  const r=await pool.query(`UPDATE excepciones_restriccion_matricula SET estado=$1,respuesta=$2,
    resuelta_por=$3,resuelta_at=NOW() WHERE id=$4 AND estado='pendiente' RETURNING *`,
    [estado,respuesta,req.session.usuario.id,req.params.id]);
  if(!r.rows.length) return res.status(409).json({error:'La solicitud ya fue resuelta o no existe.'});
  if(r.rows[0].solicitada_por) await pool.query(`INSERT INTO notificaciones(usuario_id,tipo,mensaje)
    VALUES($1,'matricula',$2)`,[r.rows[0].solicitada_por,`Dirección ${estado==='aprobada'?'aprobó':'rechazó'} la excepción de matrícula solicitada.`]);
  res.json({ok:true,solicitud:r.rows[0]});
});

// Subgrupo según tecnología:
//   Inglés Conversacional = A
//   Diseño Publicitario   = B
//   Matem/AMPROSA         = B (misma B — por sección se elige UNA de las dos B)
async function balancearSubgrupos(db,esActual,seccion_id,estudiante_id,a){
  const balance=esActual
    ? await db.query(`SELECT COUNT(*) FILTER(WHERE UPPER(COALESCE(e.subgrupo,''))='A')::int AS a,
        COUNT(*) FILTER(WHERE UPPER(COALESCE(e.subgrupo,''))='B')::int AS b FROM estudiantes e
        WHERE e.seccion_id=$1 AND e.id<>$2 AND e.activo=true AND COALESCE(e.archivado,false)=false`,[seccion_id,estudiante_id])
    : await db.query(`SELECT COUNT(*) FILTER(WHERE UPPER(COALESCE(m.subgrupo,''))='A')::int AS a,
        COUNT(*) FILTER(WHERE UPPER(COALESCE(m.subgrupo,''))='B')::int AS b FROM matricula m
        JOIN estudiantes e ON e.id=m.estudiante_id WHERE m.seccion_id=$1 AND m.anio=$2 AND m.estudiante_id<>$3
        AND COALESCE(m.estado,'')<>'eliminada' AND (e.activo=true AND COALESCE(e.archivado,false)=false OR m.reingreso_archivo=true)`,[seccion_id,a,estudiante_id]);
  return Number(balance.rows[0]?.a||0)<=Number(balance.rows[0]?.b||0)?'A':'B';
}

function subgrupoDeTecnologia(tec){
  if(!tec) return null;
  if(/conversacional/i.test(tec)) return 'A';
  if(/publicitario/i.test(tec)) return 'B';
  if(/amprosa|matem/i.test(tec)) return 'B';
  return null;
}

const SECCIONES_IDIOMA_2027={
  "10-1":"Inglés","10-2":"Francés","10-3":"Inglés","10-4":"Inglés","10-5":"Inglés",
  "11-1":"Inglés","11-2":"Francés","11-3":"Inglés","11-4":"Inglés"
};

function idiomaSeccionMatricula(seccion,anio){
  const nivel=Number(seccion.nivel);
  if(nivel<10)return null;
  if(anio===2027 && (nivel===10||nivel===11))
    return Object.hasOwn(SECCIONES_IDIOMA_2027,seccion.nombre)?SECCIONES_IDIOMA_2027[seccion.nombre]:null;
  return seccion.idioma||"Inglés";
}

function unirEleccionAnterior(anioSql){
  // La sección vigente puede quedar vacía al aplicar el año. El origen anual
  // conserva de dónde viene el estudiante mientras sigue pendiente.
  // En 2026 el idioma de undécimo lo determina la sección. La ficha puede
  // conservar la elección registrada en otro curso.
  return `LEFT JOIN LATERAL (
    SELECT anterior.idioma,anterior.tecnologia,
      (e.tipo_ingreso='nuevo' AND e.seccion_id IS NULL AND NOT COALESCE(e.archivado,false)
        AND COALESCE(destino.seccion_origen_nombre,'')=''
        AND NOT EXISTS(SELECT 1 FROM matricula historial
          WHERE historial.estudiante_id=e.id AND historial.seccion_id IS NOT NULL
            AND historial.estado IS DISTINCT FROM 'eliminada')) AS nuevo_sin_seccion,
      CASE WHEN decimo.seccion='10-3' THEN 'Francés'
           WHEN decimo.seccion IN ('10-1','10-2','10-4','10-5') THEN 'Inglés' END AS idioma_paso_11,
      CASE WHEN decimo.seccion IN ('10-1','10-2','10-3','10-4','10-5') THEN
        CASE UPPER(BTRIM(decimo.subgrupo))
          WHEN 'A' THEN 'Inglés Conversacional'
          WHEN 'B' THEN 'Diseño Publicitario' END
      END AS tecnologia_paso_11,
      CASE WHEN decimo.seccion='10-3' THEN '11-2'
           WHEN ${anioSql}=2027 AND procedencia.anio=2026 AND seccion_origen.nombre='11-3' THEN '11-2' END AS seccion_destino,
      repeticion.es_undecimo AS repite_undecimo,
      CASE WHEN repeticion.es_undecimo THEN COALESCE(
        CASE WHEN procedencia.anio=2026 THEN CASE WHEN seccion_origen.nombre='11-3' THEN 'Francés'
          ELSE NULLIF(idioma_origen.idioma,'') END END,
        CASE WHEN anterior.nivel=11 AND anterior.anio=procedencia.anio THEN NULLIF(anterior.idioma,'') END,
        NULLIF(e.idioma,''),NULLIF(destino.idioma,''),NULLIF(idioma_origen.idioma,''),
        CASE WHEN procedencia.anio=2026 AND seccion_origen.nivel=11 THEN 'Inglés' END)
      END AS idioma_repite_11,
      tecnologia_previa.nombre AS tecnologia_repite_11
    FROM (SELECT 1) base
    LEFT JOIN LATERAL (
      SELECT anterior.anio,anterior.idioma,anterior.tecnologia,anterior.subgrupo,origen.nombre,origen.nivel
      FROM matricula anterior JOIN secciones origen ON origen.id=anterior.seccion_id
      WHERE anterior.estudiante_id=e.id AND anterior.anio<${anioSql}
        AND anterior.estado IS DISTINCT FROM 'eliminada' AND origen.nivel IN (10,11)
        AND (origen.nivel=11 OR (${anioSql}=2027 AND anterior.anio=2026 AND origen.nivel=10)
          OR NULLIF(anterior.idioma,'') IS NOT NULL OR NULLIF(anterior.tecnologia,'') IS NOT NULL)
      ORDER BY anterior.anio DESC LIMIT 1
    ) anterior ON true
    LEFT JOIN secciones vigente ON vigente.id=e.seccion_id
    LEFT JOIN matricula destino ON destino.estudiante_id=e.id AND destino.anio=${anioSql}
      AND destino.estado IS DISTINCT FROM 'eliminada'
    LEFT JOIN anios_lectivos origen_activo ON origen_activo.estado='activo' AND origen_activo.anio<${anioSql}
    CROSS JOIN LATERAL (
      SELECT COALESCE(NULLIF(destino.seccion_origen_nombre,''),
          CASE WHEN origen_activo.anio IS NOT NULL THEN vigente.nombre END,
          CASE WHEN e.archivado THEN NULLIF(e.seccion_archivo,'') END,
          CASE WHEN destino.nivel_origen IS NULL OR destino.nivel_origen=anterior.nivel THEN anterior.nombre END) AS nombre,
        CASE WHEN NULLIF(destino.seccion_origen_nombre,'') IS NOT NULL THEN ${anioSql}-1
             WHEN origen_activo.anio IS NOT NULL AND vigente.id IS NOT NULL THEN origen_activo.anio
             WHEN e.archivado AND NULLIF(e.seccion_archivo,'') IS NOT NULL
               THEN COALESCE(CASE WHEN anterior.nombre=e.seccion_archivo THEN anterior.anio END,EXTRACT(YEAR FROM e.fecha_retiro)::int)
             ELSE anterior.anio END AS anio
    ) procedencia
    LEFT JOIN secciones seccion_origen ON seccion_origen.nombre=procedencia.nombre
    CROSS JOIN LATERAL (
      SELECT (COALESCE(seccion_origen.nivel,destino.nivel_origen)=11) IS TRUE AS es_undecimo,
        UPPER(BTRIM(COALESCE(CASE WHEN anterior.nivel=11 AND anterior.anio=procedencia.anio
          THEN NULLIF(BTRIM(anterior.subgrupo),'') END,e.subgrupo))) AS subgrupo
    ) repeticion
    LEFT JOIN secciones_idioma idioma_origen ON idioma_origen.seccion_id=seccion_origen.id AND idioma_origen.anio=procedencia.anio
    LEFT JOIN secciones_config config_origen ON config_origen.seccion_id=seccion_origen.id AND config_origen.anio=procedencia.anio
    LEFT JOIN LATERAL (
      SELECT MIN(m.nombre) AS nombre
      FROM asignaciones a JOIN materias m ON m.id=a.materia_id
      WHERE ${anioSql}=2027 AND procedencia.anio=2026 AND repeticion.es_undecimo
        AND a.seccion_id=seccion_origen.id AND a.anio=procedencia.anio
        AND m.nombre IN ('Inglés Conversacional','Diseño Publicitario','Matem/AMPROSA')
        AND (UPPER(BTRIM(a.subgrupo))=repeticion.subgrupo AND repeticion.subgrupo IN ('A','B')
          OR COALESCE(repeticion.subgrupo,'') NOT IN ('A','B') AND EXISTS (
            SELECT 1 FROM sesiones_asistencia ses JOIN asistencia asist ON asist.sesion_id=ses.id
            WHERE ses.asignacion_id=a.id AND asist.estudiante_id=e.id AND asist.estado IN ('P','T')))
      HAVING COUNT(DISTINCT m.nombre)=1
    ) tecnologia_asignada ON true
    LEFT JOIN LATERAL (
      SELECT catalogo.nombre
      FROM (VALUES
        (1,CASE WHEN anterior.nivel=11 AND anterior.anio=procedencia.anio THEN anterior.tecnologia END),
        (2,e.tecnologia),(3,destino.tecnologia),
        (4,CASE repeticion.subgrupo WHEN 'A' THEN 'Inglés Conversacional' WHEN 'B' THEN config_origen.tec_b END),
        (5,tecnologia_asignada.nombre)
      ) dato(prioridad,nombre)
      JOIN (VALUES ('ingles conversacional','Inglés Conversacional'),('diseno publicitario','Diseño Publicitario'),
        ('matem/amprosa','Matem/AMPROSA')) catalogo(clave,nombre)
        ON catalogo.clave=translate(lower(BTRIM(regexp_replace(dato.nombre,'[[:space:]]+',' ','g'))),'áéíóúñ','aeioun')
      WHERE repeticion.es_undecimo
      ORDER BY dato.prioridad LIMIT 1
    ) tecnologia_previa ON true
    CROSS JOIN LATERAL (
      SELECT CASE WHEN repeticion.es_undecimo THEN NULL
             WHEN ${anioSql}=2027 AND anterior.anio=2026 AND anterior.nivel=10 THEN anterior.nombre
             WHEN ${anioSql}=2027 AND anterior.anio IS DISTINCT FROM 2026
               THEN COALESCE(NULLIF(destino.seccion_origen_nombre,''),
                 CASE WHEN EXISTS(SELECT 1 FROM anios_lectivos WHERE anio=2026 AND estado='activo')
                   THEN CASE WHEN vigente.nivel=10 THEN vigente.nombre
                     WHEN e.archivado AND e.seccion_archivo LIKE '10-%' THEN e.seccion_archivo END
                 END)
             END AS seccion,
        CASE WHEN anterior.anio=2026 AND anterior.nivel=10
             THEN COALESCE(NULLIF(BTRIM(anterior.subgrupo),''),e.subgrupo)
             ELSE e.subgrupo END AS subgrupo
    ) decimo
  ) eleccion_anterior ON true`;
}

function tecnologiaBSeccionMatricula(seccion,anio){
  if(anio===2027 && Number(seccion.nivel)===11 && Object.hasOwn(SECCIONES_IDIOMA_2027,seccion.nombre))
    return "Diseño Publicitario";
  return seccion.tec_b;
}

function elegirParaMatricula(ficha,nivel,solicitud,idiomaSeccion){
  const repiteUndecimo=nivel===11&&ficha.repite_undecimo===true;
  const idioma=repiteUndecimo?ficha.idioma_repite_11:
    (nivel===11&&ficha.idioma_paso_11) || ficha.idioma_heredado || ficha.est_idioma || ficha.mat_idioma;
  const tecnologia=repiteUndecimo?ficha.tecnologia_repite_11:
    (nivel===11&&ficha.tecnologia_paso_11) || ficha.tecnologia_heredada || ficha.est_tecnologia || ficha.mat_tecnologia;
  const ingresoManual=nivel===11 && !repiteUndecimo && ficha.nuevo_sin_seccion===true && !idioma && !tecnologia;
  return {
    idioma:idioma || (nivel===10?(solicitud.idioma||idiomaSeccion):ingresoManual?solicitud.idioma||null:null),
    tecnologia:tecnologia || ((nivel===10||ingresoManual)?solicitud.tecnologia||null:null)
  };
}

function validarEleccionSeccion(seccion,anio,eleccion){
  const nivel=Number(seccion.nivel);
  if(nivel<10)return null;
  if(!["Inglés","Francés"].includes(eleccion.idioma) ||
      !["Inglés Conversacional","Diseño Publicitario","Matem/AMPROSA"].includes(eleccion.tecnologia))
    return {error:nivel===11
      ?"Falta el idioma o la tecnología del curso anterior en el expediente. Solicitá una revisión antes de matricular en undécimo."
      :"Registrá un idioma y una tecnología válidos para décimo."};
  if(idiomaSeccionMatricula(seccion,anio)!==eleccion.idioma)
    return {error:`La sección ${seccion.nombre} no está habilitada para ${eleccion.idioma} en este curso lectivo.`,idioma_conflicto:true};
  if(subgrupoDeTecnologia(eleccion.tecnologia)==="B" && seccion.tec_b!==eleccion.tecnologia)
    return {error:`La sección ${seccion.nombre} no ofrece ${eleccion.tecnologia}. Elegí otra sección.`,tec_conflicto:true};
  return null;
}

async function seccionDestinoMatricula(db,id,anio){
  const r=await db.query(`SELECT s.id,s.nombre,s.nivel,si.idioma,sc.tec_b
    FROM secciones s JOIN secciones_anio sa ON sa.seccion_id=s.id AND sa.anio=$2 AND sa.activa=true
    LEFT JOIN secciones_idioma si ON si.seccion_id=s.id AND si.anio=$2
    LEFT JOIN secciones_config sc ON sc.seccion_id=s.id AND sc.anio=$2
    WHERE s.id=$1`,[id,anio]);
  const seccion=r.rows[0];
  return seccion&&{...seccion,tec_b:tecnologiaBSeccionMatricula(seccion,anio)};
}

// ── CUPOS POR SECCIÓN PARA UN AÑO (con desglose por subgrupo A/B) ────────
// Año actual → cuenta estudiantes activos en cada sección.
// Año futuro → cuenta filas de matrícula de ese año.
// Cupo máximo total: 26 · Máximo por subgrupo (A o B): 13
router.get("/cupos/:anio", canAccess, async (req, res) => {
  res.set("Cache-Control","no-store");
  const anio = parseInt(req.params.anio);
  if(!anio) return res.status(400).json({ error: "Año inválido" });
  const esActual = anio === await anioActualCR();
  const q = esActual ? `
    SELECT s.id AS seccion_id, s.nombre, s.nivel, si.idioma, sc.tec_b,
      COUNT(e.id)::int AS ocupados,
      COUNT(e.id) FILTER (WHERE COALESCE(mr.repitente,false)=true)::int AS repitentes,
      COUNT(*) FILTER (WHERE CASE
        WHEN UPPER(COALESCE(e.subgrupo,'')) IN ('A','B') THEN UPPER(e.subgrupo)
        WHEN e.tecnologia='Inglés Conversacional' THEN 'A'
        WHEN e.tecnologia IN ('Diseño Publicitario','Matem/AMPROSA') THEN 'B'
        ELSE UPPER(COALESCE(e.subgrupo,'')) END = 'A')::int AS ocupados_a,
      COUNT(*) FILTER (WHERE CASE
        WHEN UPPER(COALESCE(e.subgrupo,'')) IN ('A','B') THEN UPPER(e.subgrupo)
        WHEN e.tecnologia='Inglés Conversacional' THEN 'A'
        WHEN e.tecnologia IN ('Diseño Publicitario','Matem/AMPROSA') THEN 'B'
        ELSE UPPER(COALESCE(e.subgrupo,'')) END = 'B')::int AS ocupados_b
    FROM secciones s
    JOIN secciones_anio san ON san.seccion_id=s.id AND san.anio=$1 AND san.activa=true
    LEFT JOIN secciones_idioma si ON si.seccion_id = s.id AND si.anio = $1
    LEFT JOIN secciones_config sc ON sc.seccion_id = s.id AND sc.anio = $1
    LEFT JOIN estudiantes e ON e.seccion_id = s.id
      AND e.activo = true AND (e.archivado = false OR e.archivado IS NULL)
    LEFT JOIN matricula mr ON mr.estudiante_id=e.id AND mr.anio=$1 AND COALESCE(mr.estado,'')<>'eliminada'
    GROUP BY s.id, si.idioma, sc.tec_b ORDER BY s.nivel, s.nombre
  ` : `
    SELECT s.id AS seccion_id, s.nombre, s.nivel, si.idioma, sc.tec_b,
      COUNT(m.id)::int AS ocupados,
      COUNT(m.id) FILTER (WHERE COALESCE(m.repitente,false)=true)::int AS repitentes,
      COUNT(*) FILTER (WHERE CASE
        WHEN UPPER(COALESCE(m.subgrupo,'')) IN ('A','B') THEN UPPER(m.subgrupo)
        WHEN m.tecnologia='Inglés Conversacional' THEN 'A'
        WHEN m.tecnologia IN ('Diseño Publicitario','Matem/AMPROSA') THEN 'B'
        ELSE UPPER(COALESCE(m.subgrupo,'')) END = 'A')::int AS ocupados_a,
      COUNT(*) FILTER (WHERE CASE
        WHEN UPPER(COALESCE(m.subgrupo,'')) IN ('A','B') THEN UPPER(m.subgrupo)
        WHEN m.tecnologia='Inglés Conversacional' THEN 'A'
        WHEN m.tecnologia IN ('Diseño Publicitario','Matem/AMPROSA') THEN 'B'
        ELSE UPPER(COALESCE(m.subgrupo,'')) END = 'B')::int AS ocupados_b
    FROM secciones s
    JOIN secciones_anio san ON san.seccion_id=s.id AND san.anio=$1 AND san.activa=true
    LEFT JOIN secciones_idioma si ON si.seccion_id = s.id AND si.anio = $1
    LEFT JOIN secciones_config sc ON sc.seccion_id = s.id AND sc.anio = $1
    LEFT JOIN matricula m ON m.seccion_id = s.id AND m.anio = $1
      AND COALESCE(m.estado,'') <> 'eliminada'
      AND EXISTS (SELECT 1 FROM estudiantes e WHERE e.id=m.estudiante_id
        AND (e.activo=true AND COALESCE(e.archivado,false)=false OR m.reingreso_archivo=true))
    GROUP BY s.id, si.idioma, sc.tec_b ORDER BY s.nivel, s.nombre
  `;
  const r = await pool.query(q, [anio]);
  const MAX_SUB = 13;
  const separados=cuposSeparadosVigentes(anio);
  res.json(r.rows.map(x => {
    const noRepitentes=x.ocupados-x.repitentes;
    const libres=Math.max(0,MAX_CUPO-x.ocupados);
    const libresRepitentes=Math.min(libres,Math.max(0,MAX_REPITENTES-x.repitentes));
    const libresNoRepitentes=separados?Math.min(libres,Math.max(0,MAX_NO_REPITENTES-noRepitentes)):libres;
    return {
      ...x,
      idioma_matricula:idiomaSeccionMatricula(x,anio),
      tec_b:tecnologiaBSeccionMatricula(x,anio),
      max:MAX_CUPO, max_repitentes: MAX_REPITENTES, max_no_repitentes:MAX_NO_REPITENTES,
      max_subgrupo:MAX_SUB, cupos_separados:separados, no_repitentes:noRepitentes,
      disponibles:Math.min(libres,libresRepitentes+libresNoRepitentes),
      disponibles_a:Math.max(0,MAX_SUB-x.ocupados_a),
      disponibles_b:Math.max(0,MAX_SUB-x.ocupados_b),
      repitentes_disponibles:libresRepitentes, no_repitentes_disponibles:libresNoRepitentes
    };
  }));
});

async function ocupacionSeccion(db,anio,esActual,seccionId,estudianteId,subgrupo){
  const resultado=esActual
    ? await db.query(`SELECT COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE m.repitente)::int AS repitentes,
        COUNT(*) FILTER (WHERE CASE
          WHEN UPPER(COALESCE(e.subgrupo,'')) IN ('A','B') THEN UPPER(e.subgrupo)
          WHEN e.tecnologia='Inglés Conversacional' THEN 'A'
          WHEN e.tecnologia IN ('Diseño Publicitario','Matem/AMPROSA') THEN 'B'
          ELSE '' END=$4)::int AS subgrupo
      FROM estudiantes e LEFT JOIN matricula m ON m.estudiante_id=e.id AND m.anio=$2
        AND m.estado IS DISTINCT FROM 'eliminada'
      WHERE e.seccion_id=$1 AND e.id<>$3 AND e.activo=true AND NOT COALESCE(e.archivado,false)`,
      [seccionId,anio,estudianteId,subgrupo||""])
    : await db.query(`SELECT COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE m.repitente)::int AS repitentes,
        COUNT(*) FILTER (WHERE CASE
          WHEN UPPER(COALESCE(m.subgrupo,'')) IN ('A','B') THEN UPPER(m.subgrupo)
          WHEN m.tecnologia='Inglés Conversacional' THEN 'A'
          WHEN m.tecnologia IN ('Diseño Publicitario','Matem/AMPROSA') THEN 'B'
          ELSE '' END=$4)::int AS subgrupo
      FROM matricula m JOIN estudiantes e ON e.id=m.estudiante_id
      WHERE m.seccion_id=$1 AND m.anio=$2 AND m.estudiante_id<>$3
        AND m.estado IS DISTINCT FROM 'eliminada'
        AND (e.activo=true AND NOT COALESCE(e.archivado,false) OR m.reingreso_archivo=true)`,
      [seccionId,anio,estudianteId,subgrupo||""]);
  return resultado.rows[0];
}

function validarCupoMatricula(req,{nivel,cupo,repitente,mismaSeccion=false,mismaCategoria=false,separados,nombre,forzar}){
  const esAdmin=req.session.usuario.rol==="admin";
  const permiteExcepcionNoRepitentes=separados&&esAdmin&&(nivel===10||nivel===11);
  const autorizarRepitentes=esAdmin&&req.body.autorizar_cupo_repitente===true;
  const autorizarNoRepitentes=permiteExcepcionNoRepitentes&&req.body.autorizar_cupo_no_repitente===true;
  const error=errorCupoSeccion({ocupados:cupo.total,repitentes:cupo.repitentes,esRepitente:repitente,
    mismaSeccion,mismaCategoria,separados,forzar:forzar&&esAdmin,autorizarRepitentes,autorizarNoRepitentes,nombre});
  if(error)return {error:{...error,
    puede_autorizar_cupo_repitente:!!(separados&&esAdmin&&error.repitentes_lleno),
    puede_autorizar_cupo_no_repitente:!!(permiteExcepcionNoRepitentes&&error.no_repitentes_lleno)
  }};
  const verificarCategoria=separados&&!(mismaSeccion&&mismaCategoria);
  const excepcionRepitentes=verificarCategoria&&repitente&&autorizarRepitentes&&cupo.repitentes>=MAX_REPITENTES;
  const excepcionNoRepitentes=verificarCategoria&&!repitente&&autorizarNoRepitentes&&cupo.total-cupo.repitentes>=MAX_NO_REPITENTES;
  return {excepcionRepitentes,excepcionNoRepitentes};
}

async function registrarExcepcionCupoMatricula(db,estudianteId,usuarioId,anio,seccion,cupo,repitente){
  const tipo=repitente?'excepcion_cupo_repitentes':'excepcion_cupo_no_repitentes';
  const categoria=repitente?'repitentes':'nuevos o promovidos';
  const ocupados=repitente?cupo.repitentes:cupo.total-cupo.repitentes;
  await db.query(`INSERT INTO historial_estudiante
    (estudiante_id,tipo,valor_anterior,valor_nuevo,justificacion,usuario_id)
    VALUES($1,$2,$3,$4,$5,$6)`,
    [estudianteId,tipo,`${ocupados} ${categoria}`,`${ocupados+1} ${categoria} · ${seccion} · ${anio}`,
      "Cupo excepcional autorizado por Administración.",usuarioId]);
}

// ── ASIGNAR SECCIÓN (año actual o futuro) ────────────────────────────────
// body: { estudiante_id, anio, seccion_id, idioma, tecnologia, forzar }
// - Año actual  → actualiza estudiantes.seccion_id directamente (comportamiento clásico)
// - Año futuro  → guarda en la tabla matricula; NO toca la sección vigente.
//   El cambio real ocurre con POST /aplicar/:anio al arrancar el año nuevo.
// - Administración puede autorizar cupos adicionales según nivel y categoría.
async function asignarMatricula(req, db, quitarConvocatoria=false){
  const fallo=(status,body)=>({status,body});
  const { estudiante_id, anio, seccion_id, forzar } = req.body;
  const a = parseInt(anio);
  if(!estudiante_id || !a || !seccion_id)
    return fallo(400,{ error: "estudiante_id, anio y seccion_id son requeridos" });

  const u = req.session.usuario;
  await db.query("SELECT pg_advisory_xact_lock($1)",[a]);
  const activo = await obtenerAnioActivo(db);
  const esActual = a === activo;
  const separados=cuposSeparadosVigentes(a);
  const transicion=await condicionIdiomaTec(estudiante_id,a,db);
  if(transicion.voca)return fallo(409,{error:"Estudiante marcado VOCA para este año."});
  const bloqueo=await bloqueoPendiente(estudiante_id,a,db);
  if(bloqueo) return fallo(423,{error:`MATRÍCULA RESTRINGIDA. ${bloqueo.motivo}`,matricula_restringida:true});
  const estadoConv = await db.query(`SELECT convocatoria,convocatoria_estado,estado,completada FROM matricula
    WHERE estudiante_id=$1 AND anio=$2 AND COALESCE(estado,'') <> 'eliminada'`, [estudiante_id,a]);
  if(!quitarConvocatoria && estadoConv.rows[0]?.convocatoria && estadoConv.rows[0]?.convocatoria_estado === 'pendiente'){
    return fallo(409,{
      error:"Este estudiante está en espera por convocatoria. Primero registre en febrero si aprobó o reprobó; solamente después se puede asignar su sección.",
      convocatoria_pendiente:true
    });
  }

  const {excepcion,error:conflicto}=await validarConvivencia(estudiante_id,a,seccion_id,esActual,db);
  if(conflicto)return fallo(409,conflicto);

  // ── Verificar cupos (excluyendo al propio estudiante) ──────────────────
  // Cupo total 26 + cupo por subgrupo 13 (aplica en 10° y 11° con tecnologías)
  const MAX_SUB = 13;
  const seccion=await seccionDestinoMatricula(db,seccion_id,a);
  if(!seccion)return fallo(404,{error:"Sección no encontrada."});
  const secNombre=seccion.nombre;
  const nivelDestino=Number(seccion.nivel);
  const controlConv=await db.query(`SELECT condicion,nivel,modo_informativo,total_aplazadas,limite_institucional
    FROM convocatoria_expedientes WHERE estudiante_id=$1 AND anio=$2`,[estudiante_id,a-1]);
  const control=controlConv.rows[0];
  // 2026 fue año informativo. Sus resultados jamás bloquean matrícula 2027.
  if((a-1)>=2027 && control && !control.modo_informativo){
    if(['con_derecho','sincronizado','pendiente'].includes(control.condicion)){
      return fallo(409,{error:'El estudiante todavía tiene pruebas de ampliación o Estrategia de Promoción pendientes. Puede completar la matrícula provisional, pero no elegir sección.',convocatoria_pendiente:true});
    }
    if(['bloqueado_limite','bloqueado_ausentismo','repite'].includes(control.condicion) && nivelDestino!==Number(control.nivel)){
      return fallo(409,{error:`El estudiante debe repetir ${control.nivel}° y únicamente puede matricularse en ese mismo nivel.`,repite_nivel:Number(control.nivel)});
    }
    if(control.condicion==='aprobado' && Number(control.nivel)<11 && nivelDestino!==Number(control.nivel)+1){
      return fallo(409,{error:`El estudiante aprobó su proceso y debe matricular ${Number(control.nivel)+1}°.`});
    }
  }
  const historial=await db.query(`SELECT e.idioma AS est_idioma,e.tecnologia AS est_tecnologia,
      m.idioma AS mat_idioma,m.tecnologia AS mat_tecnologia,
      eleccion_anterior.idioma AS idioma_heredado,eleccion_anterior.tecnologia AS tecnologia_heredada,
      eleccion_anterior.idioma_paso_11,eleccion_anterior.tecnologia_paso_11,eleccion_anterior.nuevo_sin_seccion,
      eleccion_anterior.repite_undecimo,eleccion_anterior.idioma_repite_11,eleccion_anterior.tecnologia_repite_11,m.subgrupo AS mat_subgrupo,m.seccion_id AS mat_seccion,e.subgrupo AS est_subgrupo,e.seccion_id AS est_seccion,
      origen.nivel AS nivel_actual,e.archivado,m.nivel_origen,
      COALESCE(m.repitente,false) AS repitente
    FROM estudiantes e LEFT JOIN matricula m ON m.estudiante_id=e.id AND m.anio=$2 AND m.estado IS DISTINCT FROM 'eliminada'
    LEFT JOIN secciones origen ON origen.id=e.seccion_id
    ${unirEleccionAnterior("$2")}
    WHERE e.id=$1 AND (e.activo=true OR e.archivado=true) FOR UPDATE OF e`,[estudiante_id,a]);
  // La elección registrada en Idioma/Tecnología pertenece al estudiante y es
  // la fuente oficial. Matrícula la hereda; solo pregunta cuando aún no existe.
  const ficha=historial.rows[0];
  if(!ficha)return fallo(404,{error:'Estudiante no encontrado.'});
  const reingreso=!!ficha.archivado;
  const permiso=reingreso?await permisoReingreso(estudiante_id,a,u,db):null;
  if(reingreso&&!permiso.puede)return fallo(409,{error:"El reingreso requiere aprobación de una auxiliar.",reingreso_requerido:true});
  if(req.body.nivel_solicitado && nivelDestino!==Number(req.body.nivel_solicitado))
    return fallo(409,{error:'La sección no corresponde al nivel seleccionado.'});
  if(!esActual && ficha.nivel_actual && (nivelDestino<Number(ficha.nivel_actual)||nivelDestino>Number(ficha.nivel_actual)+1))
    return fallo(409,{error:'La sección debe ser del nivel actual o del siguiente.'});
  const eleccion=nivelDestino>=10
    ? elegirParaMatricula(ficha,nivelDestino,req.body,idiomaSeccionMatricula(seccion,a))
    : {idioma:null,tecnologia:null};
  const conflictoEleccion=validarEleccionSeccion(seccion,a,eleccion);
  if(conflictoEleccion)return fallo(409,conflictoEleccion);
  const {idioma:idiomaEf,tecnologia:tecnologiaEf}=eleccion;
  let sub=nivelDestino>=10?subgrupoDeTecnologia(tecnologiaEf):null;
  const subPrevio=String(ficha.mat_subgrupo||'').toUpperCase();
  const mismaSeccion=Number(esActual?ficha.est_seccion:ficha.mat_seccion)===Number(seccion_id);
  const grupoRegistrado=String(esActual?ficha.est_subgrupo||"":subPrevio).toUpperCase();
  const talleres=a>=2027 && nivelDestino>=7 && nivelDestino<=9;
  const dobleIngles=nivelDestino>=10 && tecnologiaEf==='Inglés Conversacional' && seccion.tec_b==='Inglés Conversacional';
  if(talleres || dobleIngles){
    const grupoActual=esActual?ficha.est_subgrupo
      : subPrevio||(dobleIngles&&Number(ficha.nivel_actual)>=10?ficha.est_subgrupo:null);
    if(['A','B'].includes(grupoActual) && (dobleIngles || mismaSeccion)) sub=grupoActual;
    else {
      sub=await balancearSubgrupos(db,esActual,seccion_id,estudiante_id,a);
    }
  }
  const cupo=await ocupacionSeccion(db,a,esActual,seccion_id,estudiante_id,sub);
  const solicitaRepitencia=typeof req.body.repitente==="boolean"?req.body.repitente:ficha.repitente;
  let repitente=solicitaRepitencia;
  if(separados && (!mismaSeccion || solicitaRepitencia!==ficha.repitente)){
    const origen=Number(ficha.nivel_origen || (ficha.repite_undecimo?11:a>activo?ficha.nivel_actual:0));
    const resultado=estadoConv.rows[0]?.convocatoria_estado;
    if(resultado==="reprobado" || (a>2027 && !control?.modo_informativo &&
      ["bloqueado_limite","bloqueado_ausentismo","repite"].includes(control?.condicion))) repitente=true;
    else if(resultado==="aprobado") repitente=false;
    else if(origen>=7 && origen<=11 && !reingreso) repitente=nivelDestino===origen;
  }
  const conservaSubgrupo=separados&&mismaSeccion&&grupoRegistrado===sub;
  if(sub && cupo.subgrupo>=MAX_SUB && !conservaSubgrupo){
    return fallo(409,{
      error:`El Grupo ${sub} de esta sección alcanzó el máximo obligatorio (${cupo.subgrupo}/${MAX_SUB}). Seleccione otra sección.`,
      subgrupo_lleno:true
    });
  }

  const mismaCategoria=repitente===ficha.repitente;
  const {error:errorCupo,excepcionRepitentes,excepcionNoRepitentes}=validarCupoMatricula(req,{
    nivel:nivelDestino,cupo,repitente,mismaSeccion,mismaCategoria,separados,nombre:secNombre,forzar});
  if(errorCupo)return fallo(409,errorCupo);

  if(esActual){
    // Asignación inmediata + actualiza idioma/tecnología del estudiante
    await db.query(`
      UPDATE estudiantes SET seccion_id=$1, matricula_completada=true,activo=true,archivado=false,
        idioma = COALESCE($2, idioma),
        tecnologia = COALESCE($3, tecnologia),
        subgrupo = COALESCE($4, subgrupo), nivel_matricula=$6
      WHERE id=$5
    `, [seccion_id, idiomaEf, tecnologiaEf, sub, estudiante_id,nivelDestino]);
  }
  // En ambos casos queda registrado en la tabla matricula (historial por año)
  await db.query(`
    INSERT INTO matricula (estudiante_id, anio, seccion_id, seccion_nombre, idioma, tecnologia, subgrupo, confirmado_por, completada, estado,repitente,reingreso_archivo)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true,'completa',$9,$10)
    ON CONFLICT (estudiante_id, anio) DO UPDATE SET
      seccion_id=$3, seccion_nombre=$4,
      idioma=COALESCE($5, matricula.idioma),
      tecnologia=COALESCE($6, matricula.tecnologia),
      subgrupo=COALESCE($7, matricula.subgrupo),
      estado=CASE WHEN matricula.convocatoria=true AND matricula.convocatoria_estado IN ('aprobado','reprobado')
        THEN matricula.estado ELSE 'completa' END,
      completada=true,repitente=$9,destino_borrador=NULL,reingreso_archivo=$10 OR matricula.reingreso_archivo,
      matricula_tardia_at=CASE WHEN matricula.estado='pendiente_matricula' THEN NOW() ELSE matricula.matricula_tardia_at END,
      matricula_tardia_por=CASE WHEN matricula.estado='pendiente_matricula' THEN $8 ELSE matricula.matricula_tardia_por END,
      confirmado_por=$8,
      convocatoria=CASE WHEN $11 AND matricula.convocatoria_estado='pendiente' THEN false ELSE matricula.convocatoria END,
      convocatoria_estado=CASE WHEN $11 AND matricula.convocatoria_estado='pendiente' THEN NULL ELSE matricula.convocatoria_estado END,
      nivel_origen=CASE WHEN $11 AND matricula.convocatoria_estado='pendiente' THEN NULL ELSE matricula.nivel_origen END
  `, [estudiante_id, a, seccion_id, secNombre, idiomaEf, tecnologiaEf, sub, u.id,repitente,reingreso,quitarConvocatoria]);
  if(reingreso){
    await db.query(`INSERT INTO historial_estudiante
      (estudiante_id,tipo,valor_anterior,valor_nuevo,justificacion,usuario_id)
      VALUES($1,'reingreso_matricula','Archivo',$2,$3,$4)`,[estudiante_id,`${secNombre} · ${a}`,
      `Aprobación de reingreso N.º ${permiso.solicitud.id}`,u.id]);
  }

  if(excepcionRepitentes||excepcionNoRepitentes)
    await registrarExcepcionCupoMatricula(db,estudiante_id,u.id,a,secNombre,cupo,repitente);

  const fueMatriculaTardia=estadoConv.rows[0]?.estado==='pendiente_matricula';
  if(fueMatriculaTardia){
    await db.query(`INSERT INTO historial_estudiante
      (estudiante_id,tipo,valor_anterior,valor_nuevo,justificacion,usuario_id)
      VALUES($1,'matricula_tardia',$2,$3,$4,$5)`,[
        estudiante_id,`Pendiente de matrícula ${a}`,`Matrícula ${a} activa en ${secNombre}`,
        'Ingreso posterior a la aplicación general de matrícula',u.id
      ]);
  }

  const ingresoEnSeccion=Number(ficha.est_seccion)!==Number(seccion_id) || reingreso || !estadoConv.rows[0]?.completada;
  const avisosDocentes=esActual && a>=2027 && ingresoEnSeccion
    ? await avisarMatriculaEnSeccion(db,estudiante_id,a,seccion_id,secNombre,sub) : 0;
  return {status:200,body:{ok:true,aplicado_directo:esActual,seccion_nombre:secNombre,subgrupo:sub,
    excepcion_restriccion:!!excepcion,excepcion_cupo_repitentes:excepcionRepitentes,excepcion_cupo_no_repitente:excepcionNoRepitentes,
    matricula_tardia:fueMatriculaTardia,avisos_docentes:avisosDocentes}};
}

router.post("/asignar", canAccess, async (req,res)=>{
  const client=await pool.connect();
  try{
    await client.query("BEGIN");
    const {status,body}=await asignarMatricula(req,client);
    await client.query(status===200?"COMMIT":"ROLLBACK");
    res.status(status).json(body);
  }catch(e){
    await client.query("ROLLBACK");
    res.status(500).json({error:e.message});
  }finally{client.release();}
});

// ── ASIGNACIONES FUTURAS DE UN AÑO (para pintar la lista) ────────────────
router.get("/asignaciones/:anio", canAccess, async (req, res) => {
  const anio = parseInt(req.params.anio);
  const r = await pool.query(`
    SELECT m.estudiante_id, m.seccion_id, m.seccion_nombre, m.idioma, m.tecnologia, m.subgrupo,
      m.convocatoria, m.convocatoria_estado, m.nivel_solicitado, m.nivel_origen,m.repitente
    FROM matricula m JOIN estudiantes e ON e.id=m.estudiante_id
    WHERE m.anio=$1 AND COALESCE(m.estado,'') <> 'eliminada'
      AND (e.activo=true AND COALESCE(e.archivado,false)=false OR m.reingreso_archivo=true AND m.completada=true)
  `, [anio]);
  res.json(r.rows);
});

// Vista previa segura del cambio de año. No modifica absolutamente nada;
// permite que el administrador vea las cantidades reales antes de confirmar.
router.get("/previsualizar-aplicar/:anio", requireAuth, async (req, res) => {
  const u = req.session.usuario;
  if(u.rol !== "admin") return res.status(403).json({ error:"Solo el administrador puede revisar el cierre de año" });
  const anio = parseInt(req.params.anio);
  const anioOrigen = await obtenerAnioActivo();
  if(!anio || anio !== anioOrigen + 1)
    return res.status(409).json({ error:`El año activo es ${anioOrigen}. Solo se puede preparar el cierre hacia ${anioOrigen + 1}.` });

  const [calendario, cierre, cantidades] = await Promise.all([
    obtenerCalendario(anio),
    pool.query("SELECT aplicado_at FROM cierres_anio WHERE anio_destino=$1", [anio]),
    pool.query(`SELECT
      (SELECT COUNT(*)::int FROM estudiantes e
         WHERE e.activo=true AND COALESCE(e.archivado,false)=false
           AND NOT EXISTS (SELECT 1 FROM matricula mx WHERE mx.estudiante_id=e.id
             AND mx.anio=$1 AND mx.estado='eliminada')
         AND NOT EXISTS(SELECT 1 FROM idioma_tecnologia_transicion it
           WHERE it.estudiante_id=e.id AND it.anio=$1 AND it.condicion='voca')) AS estudiantes_activos,
      (SELECT COUNT(*)::int FROM matricula m JOIN estudiantes e ON e.id=m.estudiante_id
         WHERE m.anio=$1 AND m.seccion_id IS NOT NULL
           AND COALESCE(m.estado,'') <> 'eliminada'
           AND (e.activo=true AND COALESCE(e.archivado,false)=false OR m.reingreso_archivo=true AND m.completada=true)) AS con_matricula,
      (SELECT COUNT(*)::int FROM estudiantes e WHERE e.activo=true AND COALESCE(e.archivado,false)=false
         AND NOT EXISTS (SELECT 1 FROM matricula mx WHERE mx.estudiante_id=e.id
           AND mx.anio=$1 AND mx.estado='eliminada')
         AND NOT EXISTS (SELECT 1 FROM matricula m WHERE m.estudiante_id=e.id AND m.anio=$1
           AND COALESCE(m.estado,'') <> 'eliminada'
           AND (m.seccion_id IS NOT NULL OR
             (m.convocatoria=true AND m.convocatoria_estado='pendiente' AND (m.completada=true OR m.estado='convocatoria'))))
         AND NOT EXISTS(SELECT 1 FROM idioma_tecnologia_transicion it
           WHERE it.estudiante_id=e.id AND it.anio=$1 AND it.condicion='voca')) AS sin_matricula,
      (SELECT COUNT(*)::int FROM matricula m JOIN estudiantes e ON e.id=m.estudiante_id
         WHERE m.anio=$1 AND m.convocatoria=true AND m.convocatoria_estado='pendiente'
           AND COALESCE(m.estado,'') <> 'eliminada'
           AND (e.activo=true AND COALESCE(e.archivado,false)=false OR m.reingreso_archivo=true AND m.completada=true)) AS convocatoria_pendiente,
      (SELECT COUNT(*)::int FROM asignaciones WHERE anio=$2) AS asignaciones_origen,
      (SELECT COUNT(*)::int FROM asignaciones WHERE anio=$1) AS asignaciones_destino,
      (SELECT COUNT(*)::int FROM secciones_anio WHERE anio=$1 AND activa=true) AS secciones_destino,
      (SELECT COUNT(*)::int FROM seccion_guia_anio WHERE anio=$1 AND profesor_id IS NOT NULL) AS guias_destino,
      (SELECT COUNT(*)::int FROM seccion_orientador_anio WHERE anio=$1 AND orientador_id IS NOT NULL) AS orientadores_destino,
      (SELECT COUNT(*)::int FROM solicitud_adecuacion sa JOIN matricula m
         ON m.estudiante_id=sa.estudiante_id AND m.anio=sa.anio_destino
         JOIN estudiantes e ON e.id=m.estudiante_id
         WHERE sa.anio_destino=$1 AND sa.estado='guardada' AND m.completada=true
           AND COALESCE(m.estado,'') <> 'eliminada'
           AND (e.activo=true AND COALESCE(e.archivado,false)=false OR m.reingreso_archivo=true AND m.seccion_id IS NOT NULL)) AS adecuaciones_por_enviar,
      (SELECT COUNT(*)::int
         FROM restricciones_matricula r
         JOIN matricula ma ON ma.estudiante_id=r.estudiante_a_id AND ma.anio=r.anio
         JOIN matricula mb ON mb.estudiante_id=r.estudiante_b_id AND mb.anio=r.anio
         JOIN estudiantes ea ON ea.id=ma.estudiante_id AND (ea.activo=true AND COALESCE(ea.archivado,false)=false OR ma.reingreso_archivo=true)
         JOIN estudiantes eb ON eb.id=mb.estudiante_id AND (eb.activo=true AND COALESCE(eb.archivado,false)=false OR mb.reingreso_archivo=true)
         WHERE r.anio=$1 AND r.activa=true AND ma.seccion_id IS NOT NULL
           AND COALESCE(ma.estado,'') <> 'eliminada' AND COALESCE(mb.estado,'') <> 'eliminada'
           AND ma.seccion_id=mb.seccion_id
           AND NOT EXISTS (SELECT 1 FROM excepciones_restriccion_matricula x
             WHERE x.anio=r.anio AND x.seccion_id=ma.seccion_id AND x.estado='aprobada'
               AND x.estudiante_id IN (r.estudiante_a_id,r.estudiante_b_id)
               AND x.restriccion_ids @> jsonb_build_array(r.id))) AS conflictos_restricciones
    `, [anio, anioOrigen])
  ]);
  const fechasCompletas = !!(calendario.periodo_i_inicio && calendario.periodo_i_fin &&
    calendario.periodo_ii_inicio && calendario.periodo_ii_fin);
  res.json({
    anio_origen: anioOrigen,
    anio_destino: anio,
    ya_aplicado: cierre.rows.length > 0,
    calendario_completo: fechasCompletas,
    calendario,
    ...cantidades.rows[0]
  });
});

// ── APLICAR MATRÍCULAS DE UN AÑO (solo admin, un botón al arrancar) ──────
// 1. ARCHIVAR resumen académico del año anterior (nota por materia/período + faltas)
//    en la tabla `expediente_academico`. Este resumen lo consultan auxiliares/admin
//    desde el Expediente del estudiante (tab "Historial Académico").
// 2. Limpiar la asistencia operativa del año anterior luego de archivarla.
//    Las evaluaciones y sus notas se conservan en el año que les corresponde.
// 3. Cada estudiante con matrícula+sección del año nuevo pasa a su sección.
// 4. Los estudiantes activos SIN matrícula quedan SIN SECCIÓN.
// 5. Se LIMPIAN los vínculos de profesor guía y orientador.
// 6. Se BORRAN las asignaciones viejas (con todos sus datos ligados por CASCADE).
router.post("/aplicar/:anio", requireAuth, async (req, res) => {
  const u = req.session.usuario;
  if(u.rol !== "admin") return res.status(403).json({ error: "Solo el administrador puede aplicar matrículas" });
  const anio = parseInt(req.params.anio);
  if(!anio) return res.status(400).json({ error: "Año inválido" });
  const anioAnt = await obtenerAnioActivo();
  if(anio !== anioAnt + 1)
    return res.status(409).json({ error:`El año activo es ${anioAnt}. Solo se puede aplicar ${anioAnt + 1}.` });
  const calendario = await obtenerCalendario(anio);
  const fechasOk = calendario.periodo_i_inicio && calendario.periodo_i_fin &&
    calendario.periodo_ii_inicio && calendario.periodo_ii_fin;
  if(!fechasOk)
    return res.status(409).json({ error:`Antes de aplicar ${anio}, complete las cuatro fechas lectivas en Configurar Año.` });

  // Importar calculadora de promedios del módulo calificaciones (para el resumen)
  const { calcularPromediosParaArchivo } = require("./calificaciones");

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [anio]);
    const ya = await client.query("SELECT aplicado_at FROM cierres_anio WHERE anio_destino=$1", [anio]);
    if(ya.rows.length){
      await client.query("ROLLBACK");
      return res.status(409).json({ error:`Las matrículas ${anio} ya fueron aplicadas. No se ejecutó ninguna limpieza adicional.` });
    }

    if(await obtenerAnioActivo(client)!==anioAnt){
      await client.query("ROLLBACK");
      return res.status(409).json({error:"Cambió el curso activo. Volvé a abrir la vista previa."});
    }

    // Una marca individual de "no puede matricular" tiene prioridad absoluta:
    // no la sustituye una excepción de convivencia ni un cambio de sección.
    const bloqueadosAsignados=await client.query(`SELECT b.estudiante_id,b.motivo
      FROM bloqueos_matricula b JOIN matricula m ON m.estudiante_id=b.estudiante_id AND m.anio=b.anio
      WHERE b.anio=$1 AND b.activo=true AND b.autorizado_at IS NULL
        AND m.seccion_id IS NOT NULL AND COALESCE(m.estado,'')<>'eliminada' LIMIT 10`,[anio]);
    if(bloqueadosAsignados.rows.length){
      await client.query('ROLLBACK');
      return res.status(409).json({error:`No se puede aplicar ${anio}: hay estudiantes marcados expresamente como “no pueden matricular”. Quite su asignación antes de continuar.`,bloqueos:bloqueadosAsignados.rows});
    }

    // Última barrera antes de tocar datos históricos: si se creó una
    // restricción después de haber asignado las secciones, el cierre se detiene.
    const conflictosRestriccion = await client.query(`
      SELECT r.id, s.nombre AS seccion_nombre,
        TRIM(CONCAT_WS(' ', ea.nombre,ea.primer_apellido,ea.segundo_apellido)) AS estudiante_a,
        TRIM(CONCAT_WS(' ', eb.nombre,eb.primer_apellido,eb.segundo_apellido)) AS estudiante_b
      FROM restricciones_matricula r
      JOIN matricula ma ON ma.estudiante_id=r.estudiante_a_id AND ma.anio=r.anio
      JOIN matricula mb ON mb.estudiante_id=r.estudiante_b_id AND mb.anio=r.anio
      JOIN estudiantes ea ON ea.id=r.estudiante_a_id
      JOIN estudiantes eb ON eb.id=r.estudiante_b_id
      JOIN secciones s ON s.id=ma.seccion_id
      WHERE r.anio=$1 AND r.activa=true AND ma.seccion_id IS NOT NULL
        AND (ea.activo=true AND COALESCE(ea.archivado,false)=false OR ma.reingreso_archivo=true)
        AND (eb.activo=true AND COALESCE(eb.archivado,false)=false OR mb.reingreso_archivo=true)
        AND COALESCE(ma.estado,'') <> 'eliminada' AND COALESCE(mb.estado,'') <> 'eliminada'
        AND ma.seccion_id=mb.seccion_id
        AND NOT EXISTS (SELECT 1 FROM excepciones_restriccion_matricula x
          WHERE x.anio=r.anio AND x.seccion_id=ma.seccion_id AND x.estado='aprobada'
            AND x.estudiante_id IN (r.estudiante_a_id,r.estudiante_b_id)
            AND x.restriccion_ids @> jsonb_build_array(r.id))
      ORDER BY s.nombre LIMIT 10
    `, [anio]);
    if(conflictosRestriccion.rows.length){
      await client.query("ROLLBACK");
      const c = conflictosRestriccion.rows[0];
      return res.status(409).json({
        error:`No se puede aplicar ${anio}: hay ${conflictosRestriccion.rows.length} restricción(es) con estudiantes en la misma sección. Revise primero ${c.estudiante_a} y ${c.estudiante_b} en ${c.seccion_nombre}.`,
        conflictos_restricciones: conflictosRestriccion.rows
      });
    }

    // ── 1. ARCHIVAR RESUMEN ACADÉMICO DEL AÑO ANTERIOR ─────────────────
    // Por cada asignación activa (del año en curso, que es el que estamos
    // cerrando), calculamos su promedio por período y guardamos el resumen
    // por cada estudiante activo de esa sección/subgrupo.
    const asigsR = await client.query(`
      SELECT a.id AS asig_id, a.profesor_id, a.seccion_id, a.materia_id, a.subgrupo, curso.periodo,
        s.nombre AS seccion_nombre, m.nombre AS materia_nombre,
        u.primer_apellido AS prof_ap1, u.nombre AS prof_nombre
      FROM asignaciones a
      JOIN secciones s ON s.id = a.seccion_id
      JOIN materias m ON m.id = a.materia_id
      JOIN usuarios u ON u.id = a.profesor_id
      CROSS JOIN LATERAL (
        SELECT COALESCE(a.periodo,'I Período') AS periodo
        UNION ALL
        SELECT 'II Período'
        WHERE COALESCE(a.periodo,'I Período')='I Período'
          AND ($1<2027 OR m.nombre NOT IN ('Educación para el Hogar','Artes Industriales'))
          AND NOT EXISTS (
            SELECT 1 FROM asignaciones segunda
            WHERE COALESCE(segunda.anio,$1)=$1 AND segunda.profesor_id=a.profesor_id
              AND segunda.seccion_id=a.seccion_id AND segunda.materia_id=a.materia_id
              AND COALESCE(segunda.subgrupo,'')=COALESCE(a.subgrupo,'')
              AND segunda.periodo='II Período'
          )
      ) curso
      WHERE COALESCE(a.anio,$1)=$1
    `, [anioAnt]);

    let archivadas = 0, saltadas = 0;
    const erroresArchivo = [];
    for(const a of asigsR.rows){
      try {
        // Calcular promedios por estudiante (usando la lógica existente)
        const data = await calcularPromediosParaArchivo(client, a.profesor_id, a.seccion_id, a.materia_id, a.subgrupo, a.periodo,null,anioAnt);
        if(!data || !Array.isArray(data.estudiantes)){
          saltadas++;
          erroresArchivo.push(`Asignación ${a.asig_id} (${a.seccion_nombre} - ${a.materia_nombre}): no produjo un resumen válido.`);
          continue;
        }
        const profNom = `${a.prof_nombre||''} ${a.prof_ap1||''}`.trim();
        for(const est of data.estudiantes){
          const rb = est.total===null?{}:est.rubros||{};
          await client.query(`
            INSERT INTO expediente_academico (
              estudiante_id, anio, periodo, seccion_nombre, materia_nombre, profesor_nombre,
              nota_cotidiano, nota_tareas, nota_pruebas, nota_proyecto, nota_asistencia, nota_total,
              ausencias, ausencias_just, tardias
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
            ON CONFLICT (estudiante_id, anio, periodo, materia_nombre) DO UPDATE SET
              seccion_nombre = EXCLUDED.seccion_nombre,
              profesor_nombre = EXCLUDED.profesor_nombre,
              nota_cotidiano = EXCLUDED.nota_cotidiano,
              nota_tareas = EXCLUDED.nota_tareas,
              nota_pruebas = EXCLUDED.nota_pruebas,
              nota_proyecto = EXCLUDED.nota_proyecto,
              nota_asistencia = EXCLUDED.nota_asistencia,
              nota_total = EXCLUDED.nota_total,
              ausencias = EXCLUDED.ausencias,
              ausencias_just = EXCLUDED.ausencias_just,
              tardias = EXCLUDED.tardias
          `, [
            est.estudiante_id, anioAnt, a.periodo, a.seccion_nombre, a.materia_nombre, profNom,
            rb.cotidiano ? rb.cotidiano.nota_100 : null,
            rb.tarea     ? rb.tarea.nota_100     : null,
            rb.examen    ? rb.examen.nota_100    : null,
            rb.proyecto  ? rb.proyecto.nota_100  : null,
            est.asistencia?.pct ?? null,
            est.total ?? null,
            est.asistencia ? (est.asistencia.lecciones_ausentes_injust || 0) : 0,
            est.asistencia?.lecciones_ausentes_just || 0,
            est.asistencia?.tardias || 0
          ]);
          archivadas++;
        }
      } catch(e) {
        console.warn(`Archivo asig ${a.asig_id}:`, e.message);
        saltadas++;
        erroresArchivo.push(`Asignación ${a.asig_id} (${a.seccion_nombre} - ${a.materia_nombre}): ${e.message}`);
      }
    }

    // También conservamos las calificaciones parciales de quienes ya habían
    // sido enviados al Archivo antes de instalar esta mejora. Esos estudiantes
    // ya no tienen seccion_id, pero seccion_archivo conserva el grupo en el que
    // estaban. Sin este paso, sus registros actuales podrían perderse al cerrar
    // el curso lectivo.
    const archivadosPreviosR = await client.query(`
      SELECT e.id, e.subgrupo, s.id AS seccion_id, s.nombre AS seccion_nombre
      FROM estudiantes e
      JOIN secciones s ON s.nombre = e.seccion_archivo
      WHERE e.archivado = true
    `);
    const asignacionesBase = [...new Map(asigsR.rows.map(a => [
      `${a.profesor_id}|${a.seccion_id}|${a.materia_id}|${a.subgrupo || ''}`,
      a
    ])).values()];
    for(const estudiante of archivadosPreviosR.rows){
      const basesEstudiante = asignacionesBase.filter(a =>
        Number(a.seccion_id) === Number(estudiante.seccion_id)
        && (!a.subgrupo || a.subgrupo === estudiante.subgrupo)
      );
      for(const a of basesEstudiante){
        for(const periodo of ['I Período', 'II Período']){
          try {
            const data = await calcularPromediosParaArchivo(
              client, a.profesor_id, a.seccion_id, a.materia_id,
              a.subgrupo, periodo, estudiante.id,anioAnt
            );
            if(!data || !Array.isArray(data.estudiantes)) continue;
            const est = data.estudiantes.find(x => Number(x.estudiante_id) === Number(estudiante.id));
            if(!est) continue;
            const rb = est.total===null?{}:est.rubros||{};
            const tieneDatos = est.modo_simplificado
              ? Object.values(rb).some(r => r && r.nota_100 !== null && r.nota_100 !== undefined)
              : Object.values(rb).some(r => r && Number(r.cant_con_nota || 0) > 0);
            if(!tieneDatos && !est.asistencia?.total_lecciones) continue;
            const profNom = `${a.prof_nombre||''} ${a.prof_ap1||''}`.trim();
            await client.query(`
              INSERT INTO expediente_academico (
                estudiante_id, anio, periodo, seccion_nombre, materia_nombre, profesor_nombre,
                nota_cotidiano, nota_tareas, nota_pruebas, nota_proyecto, nota_asistencia, nota_total,
                ausencias, ausencias_just, tardias
              ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
              ON CONFLICT (estudiante_id, anio, periodo, materia_nombre) DO UPDATE SET
                seccion_nombre = EXCLUDED.seccion_nombre,
                profesor_nombre = EXCLUDED.profesor_nombre,
                nota_cotidiano = EXCLUDED.nota_cotidiano,
                nota_tareas = EXCLUDED.nota_tareas,
                nota_pruebas = EXCLUDED.nota_pruebas,
                nota_proyecto = EXCLUDED.nota_proyecto,
                nota_asistencia = EXCLUDED.nota_asistencia,
                nota_total = EXCLUDED.nota_total,
                ausencias = EXCLUDED.ausencias,
                ausencias_just = EXCLUDED.ausencias_just,
                tardias = EXCLUDED.tardias
            `, [
              est.estudiante_id, anioAnt, periodo, estudiante.seccion_nombre, a.materia_nombre, profNom,
              rb.cotidiano ? rb.cotidiano.nota_100 : null,
              rb.tarea ? rb.tarea.nota_100 : null,
              rb.examen ? rb.examen.nota_100 : null,
              rb.proyecto ? rb.proyecto.nota_100 : null,
              est.asistencia?.pct ?? null,
              est.total ?? null,
              est.asistencia ? (est.asistencia.lecciones_ausentes_injust || 0) : 0,
              est.asistencia?.lecciones_ausentes_just || 0,
              est.asistencia?.tardias || 0
            ]);
            archivadas++;
          } catch(e) {
            saltadas++;
            erroresArchivo.push(`Estudiante archivado ${estudiante.id} (${a.seccion_nombre} - ${a.materia_nombre}, ${periodo}): ${e.message}`);
          }
        }
      }
    }

    // Regla de seguridad: si una sola asignación no pudo archivarse, no se
    // borra absolutamente nada del año anterior. El ROLLBACK deja todo igual.
    if(erroresArchivo.length){
      const error = new Error(`No se aplicó ${anio}: ${erroresArchivo.length} asignación(es) no pudieron archivarse. No se borró ningún dato. Revise el detalle e inténtelo nuevamente.`);
      error.status = 409;
      error.detalles = erroresArchivo.slice(0, 20);
      throw error;
    }

    // Resumen de conducta por período/año → guardar como una "materia virtual" Conducta
    try {
      const conductaR = await client.query(`
        SELECT b.estudiante_id,b.fecha::text,b.periodo_conducta,i.puntos,COALESCE(s.nombre,e.seccion_archivo) AS seccion_nombre
        FROM boletas_conducta b
        JOIN infracciones i ON i.id = b.infraccion_id
        LEFT JOIN estudiantes e ON e.id = b.estudiante_id
        LEFT JOIN secciones s ON s.id = e.seccion_id
        LEFT JOIN debidos_procesos dp ON dp.id=b.debido_proceso_id
        WHERE EXTRACT(YEAR FROM b.fecha)::int=$1
          AND (b.debido_proceso_id IS NULL OR dp.estado='resuelto'
            OR (dp.estado IN ('pendiente_archivo','archivado') AND dp.estado_previo_archivo='resuelto'))
      `,[anioAnt]);
      const rangosI  = await obtenerRangoPeriodo('I Período', client, anioAnt);
      const rangosII = await obtenerRangoPeriodo('II Período', client, anioAnt);
      const enRango = (b,rg) => b.fecha>=rg.desde && b.fecha<=rg.hasta;
      const porEst = {};
      conductaR.rows.forEach(b => {
        if(!porEst[b.estudiante_id]) porEst[b.estudiante_id] = { I: 0, II: 0, secc: b.seccion_nombre };
        if(b.periodo_conducta==="I Período" || (!b.periodo_conducta && enRango(b,rangosI)))
          porEst[b.estudiante_id].I+=Number(b.puntos||0);
        if(b.periodo_conducta==="II Período" || (!b.periodo_conducta && enRango(b,rangosII)))
          porEst[b.estudiante_id].II+=Number(b.puntos||0);
      });
      for(const [eid, dat] of Object.entries(porEst)){
        for(const [per, key] of [['I Período','I'],['II Período','II']]){
          const nota = Math.max(0, 100 - dat[key]);
          await client.query(`
            INSERT INTO expediente_academico (
              estudiante_id, anio, periodo, seccion_nombre, materia_nombre,
              nota_total, conducta_nota
            ) VALUES ($1,$2,$3,$4,'Conducta',$5,$5)
            ON CONFLICT (estudiante_id, anio, periodo, materia_nombre) DO UPDATE SET
              seccion_nombre = EXCLUDED.seccion_nombre,
              nota_total = EXCLUDED.nota_total,
              conducta_nota = EXCLUDED.conducta_nota
          `, [parseInt(eid), anioAnt, per, dat.secc, nota]);
        }
      }
    } catch(e) {
      const error = new Error(`No se aplicó ${anio}: no fue posible archivar la conducta. No se borró ningún dato. Detalle: ${e.message}`);
      error.status = 409;
      throw error;
    }

    // El detalle conserva materia y responsables antes de retirar las
    // asignaciones viejas. Las boletas originales respaldan TES y Debidos Procesos.
    const boletasArchivadas = await archivarConductaDetallada(client,{anio:anioAnt});

    // Completar subgrupos de matrículas antiguas de sétimo a noveno antes
    // de mover al estudiante. Los grupos ya registrados tienen prioridad.
    await client.query(`
      UPDATE matricula m
      SET subgrupo=CASE
        WHEN UPPER(BTRIM(m.subgrupo)) IN ('A','B') THEN UPPER(BTRIM(m.subgrupo))
        ELSE UPPER(BTRIM(e.subgrupo)) END
      FROM estudiantes e,secciones s
      WHERE m.anio=$1 AND m.estudiante_id=e.id AND m.seccion_id=s.id
        AND s.nivel BETWEEN 7 AND 9 AND m.estado IS DISTINCT FROM 'eliminada'
        AND (e.activo AND NOT COALESCE(e.archivado,false) OR m.reingreso_archivo AND m.completada)
        AND (UPPER(BTRIM(m.subgrupo)) IN ('A','B') OR UPPER(BTRIM(e.subgrupo)) IN ('A','B'))
        AND (m.subgrupo IS NULL OR m.subgrupo NOT IN ('A','B'))
    `,[anio]);
    const sinSubgrupo=await client.query(`
      SELECT m.id,m.estudiante_id,m.seccion_id
      FROM matricula m JOIN estudiantes e ON e.id=m.estudiante_id
      JOIN secciones s ON s.id=m.seccion_id
      WHERE m.anio=$1 AND s.nivel BETWEEN 7 AND 9 AND m.estado IS DISTINCT FROM 'eliminada'
        AND (e.activo AND NOT COALESCE(e.archivado,false) OR m.reingreso_archivo AND m.completada)
        AND (m.subgrupo IS NULL OR m.subgrupo NOT IN ('A','B'))
      ORDER BY m.seccion_id,m.created_at,m.id
    `,[anio]);
    for(const m of sinSubgrupo.rows){
      const subgrupo=await balancearSubgrupos(client,false,m.seccion_id,m.estudiante_id,anio);
      await client.query("UPDATE matricula SET subgrupo=$2 WHERE id=$1",[m.id,subgrupo]);
    }

    // ── 3. Estudiantes → nueva sección + idioma/tecnología/subgrupo ───
    const apl = await client.query(`
      UPDATE estudiantes e SET
        seccion_id = m.seccion_id,
        archivado  = false,
        activo     = true,
        idioma     = COALESCE(m.idioma, e.idioma),
        tecnologia = COALESCE(m.tecnologia, e.tecnologia),
        subgrupo   = CASE
          WHEN m.subgrupo IN ('A','B') THEN m.subgrupo
          WHEN COALESCE(m.tecnologia,e.tecnologia)='Inglés Conversacional' THEN 'A'
          WHEN COALESCE(m.tecnologia,e.tecnologia) IN ('Diseño Publicitario','Matem/AMPROSA') THEN 'B'
          ELSE COALESCE(m.subgrupo,e.subgrupo) END,
        nivel_matricula = s.nivel,
        matricula_completada = COALESCE(m.completada,true)
      FROM matricula m JOIN secciones s ON s.id=m.seccion_id
      WHERE m.estudiante_id = e.id AND m.anio = $1 AND m.seccion_id IS NOT NULL
        AND COALESCE(m.estado,'') <> 'eliminada'
        AND (e.activo = true AND COALESCE(e.archivado,false)=false OR m.reingreso_archivo=true AND m.completada=true)
      RETURNING e.id
    `, [anio]);

    // Las solicitudes digitadas durante la matrícula se entregan al Comité
    // de Apoyo únicamente cuando el nuevo curso lectivo se aplica. Hasta este
    // punto eran borradores y no marcaban ninguna adecuación como aprobada.
    const solicitudesMatricula=await client.query(`
      SELECT sa.*,TRIM(CONCAT_WS(' ',e.nombre,e.primer_apellido,e.segundo_apellido)) AS estudiante_nombre
      FROM solicitud_adecuacion sa
      JOIN estudiantes e ON e.id=sa.estudiante_id
      JOIN matricula m ON m.estudiante_id=sa.estudiante_id AND m.anio=sa.anio_destino
      WHERE sa.anio_destino=$1 AND sa.estado='guardada' AND m.completada=true
        AND COALESCE(m.estado,'') <> 'eliminada'
        AND e.activo=true AND COALESCE(e.archivado,false)=false
      ORDER BY sa.id FOR UPDATE OF sa`,[anio]);
    let adecuacionesEnviadas=0;
    for(const sol of solicitudesMatricula.rows){
      const detalle=[String(sol.motivo||'').trim(),String(sol.antecedentes||'').trim()
        ? `Antecedentes: ${String(sol.antecedentes).trim()}`:''].filter(Boolean).join('\n\n');
      let comite=await client.query(`SELECT id FROM solicitudes_adecuacion_docente
        WHERE solicitud_matricula_id=$1 LIMIT 1`,[sol.id]);
      if(!comite.rows.length){
        comite=await client.query(`INSERT INTO solicitudes_adecuacion_docente
          (estudiante_id,profesor_id,tipo,motivo,origen,solicitud_matricula_id)
          VALUES($1,$2,$3,$4,'matricula',$5) RETURNING id`,
          [sol.estudiante_id,sol.registrado_por||u.id,sol.tipo,detalle,sol.id]);
      }
      const solicitudComiteId=comite.rows[0].id;
      await client.query(`UPDATE solicitud_adecuacion SET estado='enviada',
        solicitud_comite_id=$1,updated_at=NOW() WHERE id=$2`,[solicitudComiteId,sol.id]);
      await client.query(`INSERT INTO notificaciones(usuario_id,tipo,mensaje,referencia_id,destino)
        SELECT DISTINCT fi.usuario_id,'adecuacion', $1, $2::int, 'adecuaciones'
        FROM funciones_institucionales fi JOIN usuarios u ON u.id=fi.usuario_id
        WHERE fi.tipo='comite_apoyo' AND u.activo=true`,
        [`🧩 Nueva solicitud de adecuación de matrícula: ${sol.estudiante_nombre}.`,solicitudComiteId]);
      adecuacionesEnviadas++;
    }

    // Guardar el origen de las convocatorias que siguen en espera antes
    // de quitar su sección vigente. Conserva la elección heredada de décimo.
    await client.query(`UPDATE matricula m
      SET seccion_origen_nombre=COALESCE(NULLIF(m.seccion_origen_nombre,''),s.nombre),
          nivel_origen=COALESCE(m.nivel_origen,s.nivel)
      FROM estudiantes e JOIN secciones s ON s.id=e.seccion_id
      WHERE m.anio=$1 AND m.estudiante_id=e.id AND m.seccion_id IS NULL
        AND m.completada AND m.convocatoria AND m.convocatoria_estado='pendiente'
        AND m.estado IS DISTINCT FROM 'eliminada'`,[anio]);

    // ── 4. Activos sin matrícula → lista anual de espera ──────────────
    // Para 2026→2027 no se hereda ningún bloqueo académico de Convocatoria:
    // 2026 fue expresamente un año informativo. Desde los resultados de 2027
    // sí se preservarán los estados de convocatoria que correspondan.
    await client.query(`
      INSERT INTO matricula(estudiante_id,anio,seccion_id,seccion_nombre,seccion_origen_nombre,
        completada,estado,pendiente_desde,confirmado_por,convocatoria,convocatoria_estado,nivel_origen)
      SELECT e.id,$1,NULL,'',COALESCE(s.nombre,''),false,'pendiente_matricula',NOW(),$3,
        false,NULL,s.nivel
      FROM estudiantes e LEFT JOIN secciones s ON s.id=e.seccion_id
      WHERE e.activo=true AND COALESCE(e.archivado,false)=false
        AND NOT EXISTS(SELECT 1 FROM idioma_tecnologia_transicion it
          WHERE it.estudiante_id=e.id AND it.anio=$1 AND it.condicion='voca')
        AND NOT EXISTS (SELECT 1 FROM matricula mx WHERE mx.estudiante_id=e.id AND mx.anio=$1
          AND mx.estado='eliminada')
        AND NOT EXISTS (SELECT 1 FROM matricula mx WHERE mx.estudiante_id=e.id AND mx.anio=$1
          AND mx.seccion_id IS NOT NULL AND COALESCE(mx.estado,'')<>'eliminada')
      ON CONFLICT(estudiante_id,anio) DO UPDATE SET
        seccion_origen_nombre=COALESCE(NULLIF(matricula.seccion_origen_nombre,''),EXCLUDED.seccion_origen_nombre),
        nivel_origen=COALESCE(matricula.nivel_origen,EXCLUDED.nivel_origen),
        pendiente_desde=COALESCE(matricula.pendiente_desde,NOW()), completada=false,
        estado=CASE WHEN $2::boolean AND NOT EXISTS(SELECT 1 FROM idioma_tecnologia_transicion it
          WHERE it.estudiante_id=matricula.estudiante_id AND it.anio=$1 AND it.condicion IN ('convo','aplazado')) THEN 'pendiente_matricula'
          WHEN matricula.convocatoria=true THEN matricula.estado ELSE 'pendiente_matricula' END,
        convocatoria=CASE WHEN $2::boolean AND NOT EXISTS(SELECT 1 FROM idioma_tecnologia_transicion it
          WHERE it.estudiante_id=matricula.estudiante_id AND it.anio=$1 AND it.condicion IN ('convo','aplazado'))
          THEN false ELSE matricula.convocatoria END,
        convocatoria_estado=CASE WHEN $2::boolean AND NOT EXISTS(SELECT 1 FROM idioma_tecnologia_transicion it
          WHERE it.estudiante_id=matricula.estudiante_id AND it.anio=$1 AND it.condicion IN ('convo','aplazado'))
          THEN NULL ELSE matricula.convocatoria_estado END
      WHERE NOT (matricula.completada IS TRUE AND matricula.estado IS NOT DISTINCT FROM 'convocatoria'
        AND matricula.convocatoria IS TRUE AND matricula.convocatoria_estado IS NOT DISTINCT FROM 'pendiente')
    `,[anio,anioAnt<=2026,u.id]);

    await client.query(`
      UPDATE estudiantes SET seccion_id = NULL, matricula_completada=false
      WHERE activo = true AND (archivado = false OR archivado IS NULL)
        AND id NOT IN (SELECT estudiante_id FROM matricula WHERE anio = $1
          AND seccion_id IS NOT NULL AND COALESCE(estado,'') <> 'eliminada')
    `, [anio]);
    const espera=await client.query(`SELECT
      COUNT(*) FILTER (WHERE m.estado='pendiente_matricula')::int AS pendientes,
      COUNT(*) FILTER (WHERE m.convocatoria AND m.convocatoria_estado='pendiente')::int AS convocatorias
      FROM matricula m JOIN estudiantes e ON e.id=m.estudiante_id
      WHERE m.anio=$1 AND m.seccion_id IS NULL AND m.estado IS DISTINCT FROM 'eliminada'
        AND (e.activo=true AND COALESCE(e.archivado,false)=false OR m.reingreso_archivo AND m.completada)
        AND NOT EXISTS(SELECT 1 FROM idioma_tecnologia_transicion it
          WHERE it.anio=m.anio AND it.estudiante_id=e.id AND it.condicion='voca')`,[anio]);
    const {pendientes,convocatorias}=espera.rows[0];

    // Guardar becas antiguas que solo tenían el indicador global y preparar
    // el indicador operativo con las resoluciones del nuevo curso.
    await client.query(`INSERT INTO becas_comedor_anio(estudiante_id,anio,estado,actualizado_por)
      SELECT id,$1,'aprobado',$2 FROM estudiantes WHERE becado IS TRUE
      ON CONFLICT(estudiante_id,anio) DO NOTHING`,[anioAnt,u.id]);
    await client.query(`UPDATE estudiantes e SET becado=EXISTS(
        SELECT 1 FROM becas_comedor_anio b WHERE b.estudiante_id=e.id AND b.anio=$1 AND b.estado='aprobado')`,[anio]);

    // ── 5. Limpiar guía y orientador ──────────────────────────────────
    await client.query("DELETE FROM seccion_guia");
    const guiaAplicada = await client.query(`INSERT INTO seccion_guia (seccion_id,profesor_id)
      SELECT seccion_id,profesor_id FROM seccion_guia_anio
      WHERE anio=$1 AND profesor_id IS NOT NULL RETURNING seccion_id`, [anio]);
    await client.query("DELETE FROM seccion_orientador");
    const oriAplicada = await client.query(`INSERT INTO seccion_orientador (seccion_id,orientador_id)
      SELECT seccion_id,orientador_id FROM seccion_orientador_anio
      WHERE anio=$1 AND orientador_id IS NOT NULL RETURNING seccion_id`, [anio]);

    // ── 5.b. Borrar horarios del año anterior (los del año nuevo, si el
    //         admin ya los creó por adelantado, quedan intactos) ─────────
    const horBorrados = await client.query(
      "DELETE FROM horarios WHERE anio = $1 OR anio IS NULL RETURNING id",
      [anioAnt]
    );
    const bloquesHorarioBorrados = await client.query(
      "DELETE FROM horario_bloques_docente WHERE anio = $1 RETURNING id",
      [anioAnt]
    );

    // ── 6. BORRAR asignaciones del año anterior (cascade borra sesiones,
    //         y notas simplificadas ligadas). Las del año NUEVO que el admin
    //         haya preparado quedan intactas para que los profes arranquen
    //         febrero con todo listo. ─────────────────────────────────────
    const asigBorradas = await client.query(
      "DELETE FROM asignaciones WHERE COALESCE(anio, $1) = $1 RETURNING id",
      [anioAnt]
    );

    // Contar cuántas asignaciones del año nuevo ya estaban preparadas
    const asigNuevas = await client.query(
      "SELECT COUNT(*)::int AS c FROM asignaciones WHERE anio = $1", [anio]
    );

    await client.query("UPDATE anios_lectivos SET estado='cerrado',updated_at=NOW() WHERE anio=$1", [anioAnt]);
    await client.query(`UPDATE anios_lectivos SET estado='activo',aplicado_at=NOW(),aplicado_por=$2,updated_at=NOW()
      WHERE anio=$1`, [anio,u.id]);
    const resumenCierre = {
      aplicados: apl.rows.length, sin_seccion: pendientes, convocatoria_pendiente:convocatorias,
      asignaciones_borradas: asigBorradas.rows.length,
      boletas_borradas: 0, boletas_archivadas: boletasArchivadas,
      bloques_horario_borrados: bloquesHorarioBorrados.rows.length,
      resumenes_archivados: archivadas, resumenes_saltados: saltadas,
      adecuaciones_enviadas: adecuacionesEnviadas
    };
    await client.query(`INSERT INTO cierres_anio (anio_destino,anio_origen,aplicado_por,resumen)
      VALUES ($1,$2,$3,$4::jsonb)`, [anio,anioAnt,u.id,JSON.stringify(resumenCierre)]);

    await client.query("COMMIT");
    res.json({
      ok: true,
      aplicados: apl.rows.length,
      sin_seccion: pendientes, convocatoria_pendiente:convocatorias,
      guias_limpiadas: 0,
      orientadores_limpiados: 0,
      guias_aplicadas: guiaAplicada.rows.length,
      orientadores_aplicados: oriAplicada.rows.length,
      asignaciones_borradas: asigBorradas.rows.length,
      asignaciones_nuevas_preparadas: asigNuevas.rows[0].c,
      boletas_borradas: 0, boletas_archivadas: boletasArchivadas,
      horarios_borrados: horBorrados.rows.length,
      bloques_horario_borrados: bloquesHorarioBorrados.rows.length,
      resumenes_archivados: archivadas,
      resumenes_saltados: saltadas,
      adecuaciones_enviadas: adecuacionesEnviadas,
      anio,
      anio_archivado: anioAnt
    });
  } catch(e) {
    await client.query("ROLLBACK");
    console.error("Aplicar matrículas:", e);
    res.status(e.status || 500).json({ error: e.message, detalles: e.detalles || undefined });
  } finally {
    client.release();
  }
});

// ── RESOLUCIÓN DE CONVOCATORIA ────────────────────────────────────────────
// Resolver en febrero únicamente las matrículas que quedaron pendientes por
// convocatoria. Aprobado: conserva el nivel solicitado. Reprobado: vuelve al
// nivel que cursaba, pero se elige una sección disponible de ese nivel.
router.post("/convocatoria/:id/resolver", canAccess, async (req, res) => {
  const estudianteId = parseInt(req.params.id);
  const anio = parseInt(req.body?.anio);
  const resultado = String(req.body?.resultado || "").toLowerCase();
  const seccionId = parseInt(req.body?.seccion_id);
  const forzar = req.body?.forzar === true && req.session.usuario.rol === "admin";
  if(!estudianteId || !anio || !seccionId || !["aprobado","reprobado"].includes(resultado))
    return res.status(400).json({ error:"Indique año, resultado y sección." });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)",[anio]);
    const mr = await client.query(`SELECT m.*,e.archivado,e.idioma AS est_idioma,e.tecnologia AS est_tecnologia,
        e.subgrupo AS est_subgrupo,eleccion_anterior.idioma AS idioma_heredado,
        eleccion_anterior.tecnologia AS tecnologia_heredada,
        eleccion_anterior.idioma_paso_11,eleccion_anterior.tecnologia_paso_11,eleccion_anterior.nuevo_sin_seccion,
        eleccion_anterior.repite_undecimo,eleccion_anterior.idioma_repite_11,eleccion_anterior.tecnologia_repite_11
      FROM matricula m JOIN estudiantes e ON e.id=m.estudiante_id
      ${unirEleccionAnterior("$2")}
      WHERE m.estudiante_id=$1 AND m.anio=$2 AND COALESCE(m.estado,'') <> 'eliminada'
        AND (e.activo=true AND COALESCE(e.archivado,false)=false OR m.reingreso_archivo=true) FOR UPDATE OF m,e`, [estudianteId,anio]);
    if(!mr.rows.length){ await client.query("ROLLBACK"); return res.status(404).json({ error:"Matrícula no encontrada." }); }
    const m = mr.rows[0];
    if(m.archivado && !(await permisoReingreso(estudianteId,anio,req.session.usuario,client)).puede){
      await client.query("ROLLBACK");
      return res.status(409).json({error:"El reingreso requiere aprobación de una auxiliar.",reingreso_requerido:true});
    }
    if((await condicionIdiomaTec(estudianteId,anio,client)).voca){
      await client.query("ROLLBACK");
      return res.status(409).json({error:"Estudiante marcado VOCA para este año."});
    }
    if(!m.convocatoria || m.convocatoria_estado !== "pendiente"){
      await client.query("ROLLBACK");
      return res.status(409).json({ error:"Solo se pueden resolver estudiantes que estén en convocatoria pendiente." });
    }
    // Los resultados de 2026 son informativos. Al resolver una matrícula
    // desde 2028 se respeta la decisión oficial del curso de origen.
    if((anio-1)>=2027){
      const control=await client.query(`SELECT condicion,nivel,modo_informativo FROM convocatoria_expedientes
        WHERE estudiante_id=$1 AND anio=$2`,[estudianteId,anio-1]);
      const oficial=control.rows[0];
      if(oficial && !oficial.modo_informativo && resultado==="aprobado" &&
        ["bloqueado_limite","bloqueado_ausentismo","repite"].includes(oficial.condicion)){
        await client.query("ROLLBACK");
        return res.status(409).json({error:`El expediente de ${anio-1} indica que debe repetir ${oficial.nivel}.°.`,repite_nivel:oficial.nivel});
      }
    }
    const nivelDestino = resultado === "aprobado" ? parseInt(m.nivel_solicitado) : parseInt(m.nivel_origen);
    const repitente=resultado==="reprobado" || m.repitente===true;
    if(!nivelDestino){ await client.query("ROLLBACK"); return res.status(409).json({ error:"La matrícula no conserva el nivel necesario para resolver la convocatoria." }); }
    const seccion=await seccionDestinoMatricula(client,seccionId,anio);
    if(!seccion || Number(seccion.nivel)!==nivelDestino){
      await client.query("ROLLBACK");
      return res.status(409).json({ error:`Seleccione una sección activa de nivel ${nivelDestino} para el ${anio}.` });
    }
    const bloqueo=await bloqueoPendiente(estudianteId,anio,client);
    if(bloqueo){
      await client.query('ROLLBACK');
      return res.status(423).json({error:`MATRÍCULA RESTRINGIDA. ${bloqueo.motivo}`,matricula_restringida:true});
    }
    const esActual = anio === await obtenerAnioActivo(client);
    const incompatibles = await conflictosEnSeccion(estudianteId,anio,seccionId,esActual,client);
    const excepcion=incompatibles.length
      ? await excepcionAprobada(estudianteId,anio,seccionId,incompatibles,client) : null;
    if(incompatibles.length && !excepcion){
      await client.query("ROLLBACK");
      const nombres=incompatibles.map(x=>`${x.nombre||''} ${x.primer_apellido||''} ${x.segundo_apellido||''}`.replace(/\s+/g,' ').trim()).join(', ');
      return res.status(409).json({ error:`No se puede usar esa sección: existe una restricción de convivencia con ${nombres}. Seleccione otra sección o solicite aprobación de Dirección.`, restriccion:true,requiere_excepcion:true,incompatibles });
    }
    const eleccion=nivelDestino>=10
      ? elegirParaMatricula({...m,mat_idioma:m.idioma,mat_tecnologia:m.tecnologia},nivelDestino,
          m.destino_borrador||{},m.destino_borrador?.idioma)
      : {idioma:null,tecnologia:null};
    const conflictoEleccion=validarEleccionSeccion(seccion,anio,eleccion);
    if(conflictoEleccion){
      await client.query("ROLLBACK");
      return res.status(409).json(conflictoEleccion);
    }
    const {idioma:idiomaEf,tecnologia:tecnologiaEf}=eleccion;
    let subgrupoEf=nivelDestino>=10?subgrupoDeTecnologia(tecnologiaEf):null;
    if((anio>=2027 && nivelDestino<10) || (tecnologiaEf==="Inglés Conversacional"&&seccion.tec_b==="Inglés Conversacional"))
      subgrupoEf=await balancearSubgrupos(client,esActual,seccionId,estudianteId,anio);
    const cupo=await ocupacionSeccion(client,anio,esActual,seccionId,estudianteId,subgrupoEf);
    if(subgrupoEf && cupo.subgrupo>=13){
      await client.query("ROLLBACK");
      return res.status(409).json({error:`El Grupo ${subgrupoEf} de esa sección alcanzó el máximo obligatorio (${cupo.subgrupo}/13). Seleccione otra sección.`,subgrupo_lleno:true});
    }
    const separados=cuposSeparadosVigentes(anio);
    const {error:errorCupo,excepcionRepitentes,excepcionNoRepitentes}=validarCupoMatricula(req,{
      nivel:nivelDestino,cupo,repitente,separados,nombre:seccion.nombre,forzar});
    if(errorCupo){
      await client.query("ROLLBACK");
      return res.status(409).json(errorCupo);
    }
    const estado = resultado === "aprobado" ? "convocatoria_aprobada" : "convocatoria_reprobada";
    await client.query(`UPDATE matricula SET seccion_id=$1,seccion_nombre=$2,
      estado=$3,completada=true,convocatoria_estado=$4,
      idioma=COALESCE($5,idioma),tecnologia=COALESCE($6,tecnologia),subgrupo=COALESCE($7,subgrupo),
      convocatoria_resuelta_por=$8,convocatoria_resuelta_at=NOW(),destino_borrador=NULL,repitente=$11
      WHERE estudiante_id=$9 AND anio=$10`,
      [seccionId,seccion.nombre,estado,resultado,idiomaEf,tecnologiaEf,subgrupoEf,
       req.session.usuario.id,estudianteId,anio,repitente]);
    if(esActual){
      await client.query(`UPDATE estudiantes SET seccion_id=$1,nivel_matricula=$2,activo=true,archivado=false,
        idioma=COALESCE($3,idioma),tecnologia=COALESCE($4,tecnologia),
        subgrupo=COALESCE($5,subgrupo),matricula_completada=true WHERE id=$6`,
        [seccionId,nivelDestino,idiomaEf,tecnologiaEf,subgrupoEf,estudianteId]);
    }
    await client.query(`INSERT INTO historial_estudiante
      (estudiante_id,tipo,valor_anterior,valor_nuevo,justificacion,usuario_id)
      VALUES ($1,'resolucion_convocatoria','Convocatoria pendiente',$2,$3,$4)`,
      [estudianteId,`${resultado} - ${seccion.nombre}`,
       resultado === "aprobado" ? `Avanza al nivel ${nivelDestino}` : `Permanece en el nivel ${nivelDestino}`,
       req.session.usuario.id]);
    if(excepcionRepitentes||excepcionNoRepitentes)
      await registrarExcepcionCupoMatricula(client,estudianteId,req.session.usuario.id,anio,seccion.nombre,cupo,repitente);
    const avisosDocentes=esActual && anio>=2027
      ? await avisarMatriculaEnSeccion(client,estudianteId,anio,seccionId,seccion.nombre,subgrupoEf) : 0;
    await client.query("COMMIT");
    res.json({ ok:true,resultado,nivel:nivelDestino,seccion_id:seccionId,seccion_nombre:seccion.nombre,
      aplicado_directo:esActual,excepcion_cupo_repitentes:excepcionRepitentes,excepcion_cupo_no_repitente:excepcionNoRepitentes,
      avisos_docentes:avisosDocentes });
  } catch(e) {
    try{ await client.query("ROLLBACK"); }catch{}
    console.error("Resolver convocatoria:",e);
    res.status(500).json({ error:e.message });
  } finally { client.release(); }
});

// Datos oficiales para la carta de bienvenida y el horario individual. La
// sección sale de la matrícula anual, no de la sección del año anterior.
router.get("/carta-horario/:id/:anio", canAccess, async (req, res) => {
  const estudianteId=parseInt(req.params.id), anio=parseInt(req.params.anio);
  if(!estudianteId||!anio) return res.status(400).json({ error:"Datos inválidos." });
  const er=await pool.query(`SELECT e.id,e.cedula,e.nombre,e.primer_apellido,e.segundo_apellido,
      m.seccion_id,m.seccion_nombre,m.subgrupo,m.idioma,m.tecnologia,m.convocatoria,m.convocatoria_estado,s.nivel,
      m.firmante_autorizado,m.confirmado_por,
      jsonb_build_object('nombre',f.nombre,'primer_apellido',f.primer_apellido,
        'segundo_apellido',f.segundo_apellido) AS funcionario,
      (SELECT jsonb_build_object('nombre',enc.nombre,'primer_apellido',enc.primer_apellido,
        'segundo_apellido',enc.segundo_apellido,'cedula',enc.cedula)
        FROM encargados enc WHERE enc.estudiante_id=e.id AND enc.es_principal=true LIMIT 1) AS firmante_principal
    FROM estudiantes e JOIN matricula m ON m.estudiante_id=e.id AND m.anio=$2
    LEFT JOIN usuarios f ON f.id=m.confirmado_por
    JOIN secciones s ON s.id=m.seccion_id WHERE e.id=$1 AND m.seccion_id IS NOT NULL
      AND COALESCE(m.estado,'') <> 'eliminada'
      AND (e.activo=true AND COALESCE(e.archivado,false)=false OR m.reingreso_archivo=true AND m.completada=true)`, [estudianteId,anio]);
  if(!er.rows.length) return res.status(409).json({ error:"Primero debe asignar una sección para poder generar la carta y el horario." });
  if(er.rows[0].convocatoria && er.rows[0].convocatoria_estado === "pendiente")
    return res.status(409).json({ error:"La carta se genera después de resolver la convocatoria y asignar la sección." });
  const [cr,gr] = await Promise.all([
    pool.query(`SELECT h.dia,h.leccion,h.aula,h.materia_texto,a.subgrupo,
        m.nombre AS materia_nombre
      FROM horarios h LEFT JOIN asignaciones a ON a.id=h.asignacion_id
      LEFT JOIN materias m ON m.id=a.materia_id
      WHERE h.seccion_id=$1 AND h.anio=$2 ORDER BY h.dia,h.leccion,h.id`, [er.rows[0].seccion_id,anio]),
    pool.query(`SELECT u.nombre,u.primer_apellido,u.segundo_apellido
      FROM seccion_guia_anio sg JOIN usuarios u ON u.id=sg.profesor_id
      WHERE sg.seccion_id=$1 AND sg.anio=$2 LIMIT 1`, [er.rows[0].seccion_id,anio])
  ]);
  const {funcionario,confirmado_por,...estudiante}=er.rows[0];
  res.json({estudiante,anio,guia:gr.rows[0]||null,
    funcionario:confirmado_por&&funcionario.nombre?funcionario:{
      nombre:req.session.usuario.nombre,primer_apellido:req.session.usuario.primer_apellido,
      segundo_apellido:req.session.usuario.segundo_apellido},
    lecciones:obtenerLecciones(anio),celdas:cr.rows });
});

// ── SECCIONES DE FRANCÉS POR AÑO ─────────────────────────────────────────
// GET: marcas del año. PUT (solo admin): marcar/desmarcar una sección.
router.get("/secciones-idioma/:anio", canAccess, async (req, res) => {
  const r = await pool.query(
    "SELECT seccion_id, idioma FROM secciones_idioma WHERE anio=$1", [parseInt(req.params.anio)]);
  res.json(r.rows);
});

router.put("/secciones-idioma", requireAuth, async (req, res) => {
  const u = req.session.usuario;
  if(u.rol !== "admin") return res.status(403).json({ error: "Solo el administrador puede marcar secciones de idioma" });
  const { seccion_id, anio, idioma } = req.body;
  const a = parseInt(anio);
  if(!seccion_id || !a) return res.status(400).json({ error: "seccion_id y anio requeridos" });
  if(idioma && idioma !== "Francés")
    return res.status(400).json({ error: "Idioma inválido (solo 'Francés' o vacío)" });
  if(idioma){
    await pool.query(`
      INSERT INTO secciones_idioma (seccion_id, anio, idioma) VALUES ($1,$2,$3)
      ON CONFLICT (seccion_id, anio) DO UPDATE SET idioma=$3
    `, [seccion_id, a, idioma]);
  } else {
    await pool.query("DELETE FROM secciones_idioma WHERE seccion_id=$1 AND anio=$2", [seccion_id, a]);
  }
  res.json({ ok: true });
});

// ═══════════════════════════════════════════════════════════════════════════
//  IDIOMA Y TECNOLOGÍA — módulo de la orientadora de 9° (9° → 10°)
// ═══════════════════════════════════════════════════════════════════════════

// Middleware de LECTURA: admin, auxiliar, administrativo, orientador (todos ven)
async function canIdiomaTec(req, res, next){
  const u = req.session.usuario;
  if(!u) return res.status(401).json({ error: "No autorizado" });
  const fx = u.funciones_extra || [];
  if(["admin","auxiliar","administrativo"].includes(u.rol)) return next();
  if(u.rol === "orientador" || fx.includes("orientador")) return next();
  return res.status(403).json({ error: "Sin permisos" });
}

// Middleware de ESCRITURA: solo admin, administrativo y orientador
// (auxiliares SOLO ven, no editan idioma/tecnología/boleta desde este módulo)
async function canEditarIdiomaTec(req, res, next){
  const u = req.session.usuario;
  if(!u) return res.status(401).json({ error: "No autorizado" });
  const fx = u.funciones_extra || [];
  if(["admin","administrativo"].includes(u.rol)) return next();
  if(u.rol === "orientador" || fx.includes("orientador")) return next();
  return res.status(403).json({ error: "Los auxiliares tienen acceso de solo lectura en este módulo. Para modificar idioma/tecnología, hacelo desde el módulo de Matrícula al asignar la sección." });
}

// Lista estudiantes de NOVENO. Orientador → solo sus secciones asignadas.
// Auxiliares y administrativos → todas las secciones (solo lectura).
router.get("/idioma-tecnologia", canIdiomaTec, async (req, res) => {
  const u = req.session.usuario;
  const fx = u.funciones_extra || [];
  const esOrientador = (u.rol === "orientador" || fx.includes("orientador")) &&
                       !["admin","auxiliar","administrativo"].includes(u.rol);
  const puedeEditar = ["admin","administrativo"].includes(u.rol) ||
                      u.rol === "orientador" || fx.includes("orientador");
  const anioDestino=(await obtenerAnioActivo())+1;
  let filtro = "", params = [anioDestino];
  if(esOrientador){
    const secs = await pool.query("SELECT seccion_id FROM seccion_orientador WHERE orientador_id=$1", [u.id]);
    if(!secs.rows.length) return res.json({ puede_editar: puedeEditar, anio_destino:anioDestino, estudiantes: [] });
    params.push(secs.rows.map(r=>r.seccion_id));
    filtro = `AND e.seccion_id = ANY($${params.length}::int[])`;
  }
  const r = await pool.query(`
    SELECT e.id, e.cedula, e.nombre, e.primer_apellido, e.segundo_apellido,
      e.idioma, e.tecnologia, e.boleta_entregada, s.nombre AS seccion_nombre,
      COALESCE(it.condicion,'regular') AS condicion,it.numero_boleta
    FROM estudiantes e
    JOIN secciones s ON s.id = e.seccion_id
    LEFT JOIN idioma_tecnologia_transicion it ON it.estudiante_id=e.id AND it.anio=$1
    WHERE e.activo = true AND (e.archivado = false OR e.archivado IS NULL)
      AND s.nivel = 9 ${filtro}
    ORDER BY e.primer_apellido, e.segundo_apellido, e.nombre
  `, params);
  res.json({ puede_editar: puedeEditar, anio_destino:anioDestino, estudiantes: r.rows });
});

async function guardarDatoTransicion(req,res,campo){
  const id=Number(req.params.id), condicion=req.body?.condicion;
  const cambiaCondicion=campo==="condicion";
  const numero=typeof req.body?.numero_boleta==="string"?req.body.numero_boleta.trim():null;
  if(!Number.isSafeInteger(id)||id<1)
    return res.status(400).json({error:"Estudiante inválido."});
  if(cambiaCondicion&&!['regular','voca','convo','aplazado'].includes(condicion))
    return res.status(400).json({error:"Seleccione una condición válida."});
  if(!cambiaCondicion&&(numero===null||numero.length>40))
    return res.status(400).json({error:"El número de boleta admite hasta 40 caracteres."});
  const client=await pool.connect();
  try{
    await client.query("BEGIN");
    const anio=(await obtenerAnioActivo(client))+1;
    await client.query("SELECT pg_advisory_xact_lock($1)",[anio]);
    if(Number(req.body.anio)!==anio){
      await client.query("ROLLBACK");
      return res.status(409).json({error:"Cambió el curso lectivo. Volvé a abrir Idioma y Tecnología."});
    }
    const u=req.session.usuario;
    const accesoInstitucional=['admin','administrativo'].includes(u.rol);
    const est=await client.query(`SELECT ma.seccion_id AS reserva
      FROM estudiantes e JOIN secciones s ON s.id=e.seccion_id
      LEFT JOIN matricula ma ON ma.estudiante_id=e.id AND ma.anio=$2 AND ma.estado<>'eliminada'
      WHERE e.id=$1 AND e.activo=true AND COALESCE(e.archivado,false)=false AND s.nivel=9
        AND ($3::boolean OR EXISTS(SELECT 1 FROM seccion_orientador so
          WHERE so.seccion_id=e.seccion_id AND so.orientador_id=$4))`,[id,anio,accesoInstitucional,u.id]);
    if(!est.rows.length || (cambiaCondicion && est.rows[0].reserva && condicion!=='regular')){
      await client.query("ROLLBACK");
      return res.status(409).json({error:est.rows.length
        ?"La matrícula ya tiene una sección asignada. Revisá esa asignación antes de cambiar la condición."
        :"La persona estudiante no está en las secciones de noveno que podés editar."});
    }
    if(cambiaCondicion){
      await client.query(`INSERT INTO idioma_tecnologia_transicion(estudiante_id,anio,condicion,actualizado_por)
        VALUES($1,$2,$3,$4) ON CONFLICT(estudiante_id,anio) DO UPDATE SET
        condicion=EXCLUDED.condicion,actualizado_por=EXCLUDED.actualizado_por,actualizado_en=NOW()`,[id,anio,condicion,u.id]);
    }else{
      await client.query(`INSERT INTO idioma_tecnologia_transicion(estudiante_id,anio,condicion,numero_boleta,actualizado_por)
        VALUES($1,$2,'regular',$3,$4) ON CONFLICT(estudiante_id,anio) DO UPDATE SET
        numero_boleta=EXCLUDED.numero_boleta,actualizado_por=EXCLUDED.actualizado_por,actualizado_en=NOW()`,
      [id,anio,numero||null,u.id]);
    }
    await client.query("COMMIT");
    res.json(cambiaCondicion?{condicion}:{numero_boleta:numero||null});
  }catch(e){
    await client.query("ROLLBACK");
    res.status(500).json({error:cambiaCondicion?"No se pudo actualizar la condición.":"No se pudo guardar el número de boleta."});
  }finally{client.release();}
}

router.put("/idioma-tecnologia/:id/condicion",canEditarIdiomaTec,(req,res)=>guardarDatoTransicion(req,res,"condicion"));
router.put("/idioma-tecnologia/:id/numero-boleta",canEditarIdiomaTec,(req,res)=>guardarDatoTransicion(req,res,"numero_boleta"));
// Guardar idioma/tecnología de un estudiante (autosave por fila) — solo editores
router.put("/idioma-tecnologia/:id", canEditarIdiomaTec, async (req, res) => {
  const { idioma, tecnologia } = req.body;
  if(idioma && !['Inglés','Francés'].includes(idioma))
    return res.status(400).json({error:'Idioma inválido.'});
  if(tecnologia && !['Inglés Conversacional','Diseño Publicitario','Matem/AMPROSA'].includes(tecnologia))
    return res.status(400).json({error:'Tecnología inválida.'});
  const subgrupo=subgrupoDeTecnologia(tecnologia);
  const anioActivo=await obtenerAnioActivo();
  // En noveno no se cambia el subgrupo vigente: A/B corresponde al próximo
  // curso y se materializa en la reserva de matrícula 10°.
  const actualizada=await pool.query(`UPDATE estudiantes e SET idioma=$1, tecnologia=$2
    FROM secciones s WHERE e.id=$3 AND s.id=e.seccion_id AND s.nivel=9
      AND e.activo=true AND COALESCE(e.archivado,false)=false RETURNING e.id`,
    [idioma||null,tecnologia||null,req.params.id]);
  if(!actualizada.rows.length)
    return res.status(409).json({error:"La elección se registra en noveno. En décimo y undécimo se conserva la del expediente."});
  // Si ya existía una reserva del próximo curso, se sincroniza para que el
  // conteo por sección no conserve una elección anterior.
  await pool.query(`UPDATE matricula SET idioma=$1,tecnologia=$2,subgrupo=$3
    WHERE estudiante_id=$4 AND anio=$5+1 AND COALESCE(estado,'')<>'eliminada'
      AND seccion_id IN (SELECT id FROM secciones WHERE nivel=10)`,
    [idioma||null,tecnologia||null,subgrupo,req.params.id,anioActivo]);
  res.json({ ok: true });
});

// Marcar/desmarcar boleta entregada (autosave) — admin/administrativo/auxiliar/orientador
// (auxiliar sí puede marcar cuando recibe la boleta al momento de matricular)
router.put("/boleta-entregada/:id", canIdiomaTec, async (req, res) => {
  const { entregada } = req.body;
  await pool.query("UPDATE estudiantes SET boleta_entregada=$1 WHERE id=$2",
    [entregada ? true : false, req.params.id]);
  res.json({ ok: true });
});

module.exports = router;
