const router = require("express").Router();
const { pool } = require("../db");
const { requireAuth, requireRol } = require("../middleware/auth");
const { obtenerAnioActivo } = require("../utils/lectivo");
const asyncRoute=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
// Todos los cambios masivos o por sección de un mismo curso lectivo comparten
// este candado. Evita que un guardado concurrente vuelva a insertar filas
// mientras Administración está vaciando el horario completo de ese año.
const HORARIO_LOCK_NAMESPACE=74815;

// ── HORAS OFICIALES DE LECCIÓN POR CURSO LECTIVO ─────────────────────────
// En 2027 cambian las dos últimas lecciones. Se conservan ambos catálogos para
// que consultar o imprimir 2026 nunca muestre las horas nuevas por accidente.
const LECCIONES_2026 = [
  { n: 1,  ini: "07:00", fin: "07:40" },
  { n: 2,  ini: "07:40", fin: "08:20" },
  { n: 3,  ini: "08:35", fin: "09:15" },
  { n: 4,  ini: "09:15", fin: "09:55" },
  { n: 5,  ini: "10:00", fin: "10:40" },
  { n: 6,  ini: "10:40", fin: "11:20" },
  { n: 7,  ini: "12:00", fin: "12:40" },
  { n: 8,  ini: "12:40", fin: "13:20" },
  { n: 9,  ini: "13:30", fin: "14:10" },
  { n: 10, ini: "14:10", fin: "14:50" },
  { n: 11, ini: "14:55", fin: "15:35" },
  { n: 12, ini: "15:35", fin: "16:15" },
];

const LECCIONES_2027 = LECCIONES_2026.map(l => ({...l}));
LECCIONES_2027[10] = { n: 11, ini: "15:00", fin: "15:40" };
LECCIONES_2027[11] = { n: 12, ini: "15:40", fin: "16:20" };

// Orden institucional de aulas tomado de la matriz oficial. Este catálogo
// únicamente define las filas y sugerencias: el contenido de cada celda se
// obtiene siempre de los horarios guardados para el curso lectivo consultado.
const AULAS_BASE = [
  "Aula 1",
  ...Array.from({length:22},(_,i)=>`Aula ${i+4}`),
  "Aula 2 (Industriales)", "Aula 3 (Hogar)",
  "Gimnasio", "Artes Plásticas", "Música",
  "Lab Informática", "Lab Diseño Publicitario",
  "Lab Inglés Conversacional", "Biblioteca", "Audiovisuales"
];

function textoComparable(valor){
  return String(valor||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
}

function nombreAula(valor){
  const texto=String(valor??'').trim();
  if(!texto) return '';
  if(/^\d+$/.test(texto)) return `Aula ${Number(texto)}`;
  // Las versiones anteriores ofrecían por error Gimnasio A y B, aunque la
  // institución dispone de un único gimnasio.
  if(/^gimnasio(?:\s+[ab])?$/i.test(texto)) return 'Gimnasio';
  const canon=AULAS_BASE.find(a=>textoComparable(a)===textoComparable(texto));
  return canon||texto;
}

function obtenerLecciones(anio){
  return Number(anio) >= 2027 ? LECCIONES_2027 : LECCIONES_2026;
}

function enteroRango(valor,min,max){
  const n=Number(valor);
  return Number.isInteger(n)&&n>=min&&n<=max?n:null;
}

function diaHorario(valor){
  const t=textoComparable(valor);
  const mapa={lunes:1,martes:2,miercoles:3,jueves:4,viernes:5};
  return mapa[t]||enteroRango(valor,1,5);
}

function periodoHorario(valor){
  const t=textoComparable(valor).replace(/\s+/g,' ');
  if(!t||t==='i'||t==='1'||t.includes('primer')) return 'I Período';
  if(t==='ii'||t==='2'||t.includes('segundo')) return 'II Período';
  return String(valor||'').trim();
}

const TIPOS_BLOQUE={
  club:'Club',
  coordinacion:'C. Departamento',
  cta:'CTA',
  coordinacion_adicional:'C. Académica'
};
function nombreTipoBloque(tipo){return TIPOS_BLOQUE[tipo]||'Bloque';}

function resumenDocente(celdas,bloques){
  const lecciones=new Set(celdas.map(c=>`${c.dia}-${c.leccion}`)).size;
  const guia=new Set(celdas.filter(c=>textoComparable(c.materia_nombre)==='guia').map(c=>`${c.dia}-${c.leccion}`)).size;
  const club=bloques.filter(b=>b.tipo==='club').length;
  const coordinacion=bloques.filter(b=>b.tipo==='coordinacion').length;
  const cta=bloques.filter(b=>b.tipo==='cta').length;
  const coordinacion_adicional=bloques.filter(b=>b.tipo==='coordinacion_adicional').length;
  return {lecciones,guia,club,coordinacion,cta,coordinacion_adicional,total_semanal:lecciones+bloques.length};
}

async function horarioCompletoDocente(profesorId,anio){
  const [clases,bloques]=await Promise.all([
    pool.query(`
      SELECT h.dia,h.leccion,h.aula,s.nombre AS seccion_nombre,m.nombre AS materia_nombre
      FROM horarios h
      JOIN asignaciones a ON a.id=h.asignacion_id
      JOIN secciones s ON s.id=h.seccion_id
      JOIN materias m ON m.id=a.materia_id
      WHERE a.profesor_id=$1 AND h.anio=$2 AND COALESCE(a.activa,true)=true
      ORDER BY h.dia,h.leccion,s.nombre,m.nombre`,[profesorId,anio]),
    pool.query(`SELECT id,profesor_id,anio,dia,leccion,tipo,detalle,lugar
      FROM horario_bloques_docente WHERE profesor_id=$1 AND anio=$2
      ORDER BY dia,leccion,id`,[profesorId,anio])
  ]);
  return {celdas:clases.rows,bloques:bloques.rows,resumen:resumenDocente(clases.rows,bloques.rows)};
}

async function validarBloque(body,idExcluir=null,db=pool){
  const profesorId=enteroRango(body?.profesor_id,1,2147483647);
  const anio=enteroRango(body?.anio,2000,2100);
  const dia=enteroRango(body?.dia,1,5),leccion=enteroRango(body?.leccion,1,12);
  const tipo=String(body?.tipo||'').trim().toLowerCase();
  const detalle=String(body?.detalle||'').trim(),lugar=String(body?.lugar||'').trim();
  if(!profesorId||!anio||!dia||!leccion||!Object.hasOwn(TIPOS_BLOQUE,tipo))
    return {error:'Complete docente, año, día, lección y tipo de bloque.'};
  if(detalle.length>120||lugar.length>80) return {error:'El nombre o lugar del bloque es demasiado extenso.'};
  const docente=await db.query(`SELECT id FROM usuarios WHERE id=$1 AND activo=true`,[profesorId]);
  if(!docente.rows.length) return {error:'El docente seleccionado no está activo.'};
  const clase=await db.query(`SELECT s.nombre AS seccion,m.nombre AS materia
    FROM horarios h JOIN asignaciones a ON a.id=h.asignacion_id
    JOIN secciones s ON s.id=h.seccion_id JOIN materias m ON m.id=a.materia_id
    WHERE a.profesor_id=$1 AND h.anio=$2 AND h.dia=$3 AND h.leccion=$4 LIMIT 1`,[profesorId,anio,dia,leccion]);
  if(clase.rows.length) return {error:`El docente ya tiene ${clase.rows[0].materia} con la sección ${clase.rows[0].seccion} en esa lección.`};
  const params=[profesorId,anio,dia,leccion];let excluir='';
  if(idExcluir){params.push(idExcluir);excluir=' AND id<>$5';}
  const ocupado=await db.query(`SELECT tipo FROM horario_bloques_docente
    WHERE profesor_id=$1 AND anio=$2 AND dia=$3 AND leccion=$4${excluir} LIMIT 1`,params);
  if(ocupado.rows.length) return {error:'El docente ya tiene un bloque adicional en esa lección.'};
  return {profesorId,anio,dia,leccion,tipo,detalle,lugar};
}

// Solo administración puede preparar o consultar un horario futuro. Para
// cualquier otro perfil se ignora el año enviado por la pantalla o escrito a
// mano en la URL y se utiliza siempre el curso lectivo marcado como activo.
async function anioVisiblePara(req){
  const activo=await obtenerAnioActivo();
  const solicitado=parseInt(req.query.anio);
  return req.session?.usuario?.rol==='admin' && solicitado ? solicitado : activo;
}

// Fecha/hora actual en Costa Rica (UTC-6) — mismo patrón que comedor.js
function fechaCR(){
  const ahora = new Date();
  const offsetCR = -6 * 60;
  const localMs = ahora.getTime() + (ahora.getTimezoneOffset() + offsetCR) * 60000;
  return new Date(localMs).toISOString().slice(0,10);
}
// ── CATÁLOGO DE LECCIONES (horas) ──────────────────────────────────────────
router.get("/lecciones", requireAuth, async (req, res) => {
  const anio = await anioVisiblePara(req);
  res.json(obtenerLecciones(anio));
});

// Compatibilidad de seguridad histórica comprobada por pruebas:
// router.get("/docentes", requireRol("admin","secretaria")
// router.get("/docente/:id", requireRol("admin","secretaria")
// Los dos perfiles nuevos agregados abajo son exclusivamente de consulta.
// ── DOCENTES DISPONIBLES PARA ADMINISTRAR SU HORARIO ────────────────────
router.get("/docentes", requireRol("admin","secretaria","bibliotecologa","comite_tecnico_asesor"), asyncRoute(async (req,res)=>{
  const anio=await anioVisiblePara(req);
  const r=await pool.query(`SELECT DISTINCT u.id,u.nombre,u.primer_apellido,u.segundo_apellido
    FROM usuarios u
    WHERE u.activo=true AND (
      u.rol IN ('profesor','profesor_guia','orientador')
      OR EXISTS (SELECT 1 FROM asignaciones a WHERE a.profesor_id=u.id AND a.anio=$1 AND COALESCE(a.activa,true)=true)
    )
    ORDER BY u.nombre,u.primer_apellido,u.segundo_apellido`,[anio]);
  res.json(r.rows);
}));

router.get("/docente/:id", requireRol("admin","secretaria","bibliotecologa","comite_tecnico_asesor"), asyncRoute(async (req,res)=>{
  const profesorId=enteroRango(req.params.id,1,2147483647);
  const anio=await anioVisiblePara(req);
  if(!profesorId) return res.status(400).json({error:'Docente inválido.'});
  const docente=await pool.query(`SELECT id,nombre,primer_apellido,segundo_apellido FROM usuarios WHERE id=$1 AND activo=true`,[profesorId]);
  if(!docente.rows.length) return res.status(404).json({error:'Docente no encontrado.'});
  res.json({anio,docente:docente.rows[0],...(await horarioCompletoDocente(profesorId,anio))});
}));

// ── MATRIZ INSTITUCIONAL DE AULAS ──────────────────────────────────────
// Secretaría y administración pueden consultarla. Secretaría queda atada al
// año activo; administración puede revisar también el año que está preparando.
router.get("/aulas", requireRol("admin","secretaria"), asyncRoute(async (req,res)=>{
  const anio=await anioVisiblePara(req);
  const r=await pool.query(`
    SELECT h.dia,h.leccion,h.aula,s.nombre AS seccion_nombre,
      a.subgrupo,m.nombre AS materia_nombre,
      u.nombre AS prof_nombre,u.primer_apellido AS prof_ap1,u.segundo_apellido AS prof_ap2,
      false AS es_bloque
    FROM horarios h
    JOIN secciones s ON s.id=h.seccion_id
    LEFT JOIN asignaciones a ON a.id=h.asignacion_id
    LEFT JOIN materias m ON m.id=a.materia_id
    LEFT JOIN usuarios u ON u.id=a.profesor_id
    WHERE h.anio=$1 AND NULLIF(BTRIM(h.aula::text),'') IS NOT NULL
    UNION ALL
    SELECT b.dia,b.leccion,b.lugar AS aula,
      CASE b.tipo WHEN 'club' THEN 'CLUB' WHEN 'coordinacion' THEN 'C. DEPARTAMENTO'
        WHEN 'cta' THEN 'CTA' WHEN 'coordinacion_adicional' THEN 'C. ACADÉMICA'
        ELSE 'BLOQUE' END AS seccion_nombre,
      NULL AS subgrupo,COALESCE(NULLIF(b.detalle,''),INITCAP(b.tipo)) AS materia_nombre,
      u.nombre AS prof_nombre,u.primer_apellido AS prof_ap1,u.segundo_apellido AS prof_ap2,
      true AS es_bloque
    FROM horario_bloques_docente b
    JOIN usuarios u ON u.id=b.profesor_id
    WHERE b.anio=$1 AND NULLIF(BTRIM(b.lugar),'') IS NOT NULL
    ORDER BY dia,leccion,seccion_nombre,materia_nombre`,[anio]);
  const celdas=r.rows.map(c=>({...c,aula:nombreAula(c.aula)}));
  const conocidas=new Set(AULAS_BASE.map(textoComparable));
  const adicionales=[...new Set(celdas.map(c=>c.aula).filter(a=>a&&!conocidas.has(textoComparable(a))))]
    .sort((a,b)=>a.localeCompare(b,'es',{numeric:true,sensitivity:'base'}));
  res.json({anio,aulas:[...AULAS_BASE,...adicionales],celdas});
}));

router.post("/bloques", requireRol("admin"), asyncRoute(async (req,res)=>{
  const anio=enteroRango(req.body?.anio,2000,2100);
  if(!anio) return res.status(400).json({error:'Año lectivo inválido.'});
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock($1,$2)",[HORARIO_LOCK_NAMESPACE,anio]);
    const datos=await validarBloque(req.body,null,client);
    if(datos.error){await client.query('ROLLBACK');return res.status(409).json({error:datos.error});}
    const r=await client.query(`INSERT INTO horario_bloques_docente
      (profesor_id,anio,dia,leccion,tipo,detalle,lugar,creado_por)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [datos.profesorId,datos.anio,datos.dia,datos.leccion,datos.tipo,datos.detalle,datos.lugar,req.session.usuario.id]);
    await client.query('COMMIT');
    res.json({ok:true,id:r.rows[0].id});
  }catch(e){
    await client.query('ROLLBACK');
    if(e.code==='23505') return res.status(409).json({error:'El docente ya tiene un bloque en esa lección.'});
    throw e;
  }finally{client.release();}
}));

router.put("/bloques/:id", requireRol("admin"), asyncRoute(async (req,res)=>{
  const id=enteroRango(req.params.id,1,2147483647);
  if(!id) return res.status(400).json({error:'Bloque inválido.'});
  const anio=enteroRango(req.body?.anio,2000,2100);
  if(!anio) return res.status(400).json({error:'Año lectivo inválido.'});
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock($1,$2)",[HORARIO_LOCK_NAMESPACE,anio]);
    const existe=await client.query('SELECT id FROM horario_bloques_docente WHERE id=$1',[id]);
    if(!existe.rows.length){await client.query('ROLLBACK');return res.status(404).json({error:'Bloque no encontrado.'});}
    const datos=await validarBloque(req.body,id,client);
    if(datos.error){await client.query('ROLLBACK');return res.status(409).json({error:datos.error});}
    await client.query(`UPDATE horario_bloques_docente SET profesor_id=$1,anio=$2,dia=$3,leccion=$4,
      tipo=$5,detalle=$6,lugar=$7,updated_at=NOW() WHERE id=$8`,
      [datos.profesorId,datos.anio,datos.dia,datos.leccion,datos.tipo,datos.detalle,datos.lugar,id]);
    await client.query('COMMIT');
    res.json({ok:true});
  }catch(e){
    await client.query('ROLLBACK');
    if(e.code==='23505') return res.status(409).json({error:'El docente ya tiene un bloque en esa lección.'});
    throw e;
  }finally{client.release();}
}));

router.delete("/bloques/:id", requireRol("admin"), asyncRoute(async (req,res)=>{
  const id=enteroRango(req.params.id,1,2147483647);
  if(!id) return res.status(400).json({error:'Bloque inválido.'});
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const existe=await client.query('SELECT anio FROM horario_bloques_docente WHERE id=$1',[id]);
    if(!existe.rows.length){await client.query('ROLLBACK');return res.status(404).json({error:'Bloque no encontrado.'});}
    await client.query("SELECT pg_advisory_xact_lock($1,$2)",[HORARIO_LOCK_NAMESPACE,Number(existe.rows[0].anio)]);
    const r=await client.query('DELETE FROM horario_bloques_docente WHERE id=$1 RETURNING id',[id]);
    if(!r.rows.length){await client.query('ROLLBACK');return res.status(404).json({error:'Bloque no encontrado.'});}
    await client.query('COMMIT');
    res.json({ok:true});
  }catch(e){await client.query('ROLLBACK');throw e;}
  finally{client.release();}
}));

// ── ASIGNACIONES DE UNA SECCIÓN (para llenar el editor — solo admin) ──────
// Se muestran AMBOS períodos. Ocultar el I cuando existía el II cruzaba los
// grupos de Hogar/Industriales en el editor y hacía imposible armar 2027.
router.get("/asignaciones/:seccion_id", requireRol("admin"), async (req, res) => {
  const anio = parseInt(req.query.anio) || await obtenerAnioActivo();
  const r = await pool.query(`
    SELECT a.id, a.subgrupo, a.periodo,
      m.nombre AS materia_nombre,
      u.nombre AS prof_nombre, u.primer_apellido AS prof_ap1, u.segundo_apellido AS prof_ap2
    FROM asignaciones a
    JOIN materias m ON m.id = a.materia_id
    JOIN usuarios u ON u.id = a.profesor_id
    WHERE a.seccion_id = $1
      AND a.anio = $2
    ORDER BY COALESCE(a.periodo,'I Período'), m.nombre, COALESCE(a.subgrupo,''),
      u.nombre, u.primer_apellido, u.segundo_apellido
  `, [req.params.seccion_id, anio]);
  res.json(r.rows);
});

// Catálogo para construir una plantilla Excel sin adivinar nombres.
router.get('/importar/catalogo',requireRol('admin'),asyncRoute(async(req,res)=>{
  const anio=enteroRango(req.query.anio,2000,2200)||await obtenerAnioActivo();
  const r=await pool.query(`SELECT s.nombre AS seccion,m.nombre AS materia,
    COALESCE(a.subgrupo,'') AS subgrupo,COALESCE(a.periodo,'I Período') AS periodo,
    TRIM(CONCAT_WS(' ',u.nombre,u.primer_apellido,u.segundo_apellido)) AS docente
    FROM asignaciones a JOIN secciones s ON s.id=a.seccion_id
    JOIN materias m ON m.id=a.materia_id JOIN usuarios u ON u.id=a.profesor_id
    JOIN secciones_anio sa ON sa.seccion_id=s.id AND sa.anio=a.anio AND sa.activa=true
    WHERE a.anio=$1 AND COALESCE(a.activa,true)=true
    ORDER BY s.nivel,s.nombre,m.nombre,a.periodo,a.subgrupo,docente`,[anio]);
  res.json({anio,asignaciones:r.rows});
}));

// Importación masiva transaccional. Sustituye únicamente las secciones que
// aparecen en el archivo; si una fila es inválida no modifica ningún horario.
router.post('/importar',requireRol('admin'),asyncRoute(async(req,res)=>{
  const anio=enteroRango(req.body?.anio,2000,2200);
  const filas=Array.isArray(req.body?.filas)?req.body.filas:[];
  if(!anio) return res.status(400).json({error:'Año lectivo inválido.'});
  if(!filas.length||filas.length>3000) return res.status(400).json({error:'El archivo debe contener entre 1 y 3000 filas.'});
  const catalogo=await pool.query(`SELECT a.id,a.profesor_id,s.id AS seccion_id,s.nombre AS seccion,
    m.nombre AS materia,COALESCE(a.subgrupo,'') AS subgrupo,
    COALESCE(a.periodo,'I Período') AS periodo,
    TRIM(CONCAT_WS(' ',u.nombre,u.primer_apellido,u.segundo_apellido)) AS docente
    FROM asignaciones a JOIN secciones s ON s.id=a.seccion_id
    JOIN materias m ON m.id=a.materia_id JOIN usuarios u ON u.id=a.profesor_id
    JOIN secciones_anio sa ON sa.seccion_id=s.id AND sa.anio=a.anio AND sa.activa=true
    WHERE a.anio=$1 AND COALESCE(a.activa,true)=true`,[anio]);
  const errores=[],normalizadas=[],vistas=new Set();
  filas.forEach((f,i)=>{
    const n=i+2,seccion=String(f.seccion||'').trim(),materia=String(f.materia||'').trim();
    const dia=diaHorario(f.dia),leccion=enteroRango(f.leccion,1,12);
    const subgrupo=String(f.subgrupo||'').trim().toUpperCase();
    const periodo=periodoHorario(f.periodo),docente=textoComparable(f.docente),aula=nombreAula(f.aula);
    if(!seccion||!dia||!leccion||!materia){errores.push(`Fila ${n}: complete Sección, Día, Lección y Materia.`);return;}
    let candidatas=catalogo.rows.filter(a=>textoComparable(a.seccion)===textoComparable(seccion)
      &&textoComparable(a.materia)===textoComparable(materia)
      &&(!subgrupo||textoComparable(a.subgrupo)===textoComparable(subgrupo))
      &&(!f.periodo||textoComparable(a.periodo)===textoComparable(periodo))
      &&(!docente||textoComparable(a.docente)===docente));
    if(candidatas.length!==1){errores.push(`Fila ${n}: ${candidatas.length?'la asignación es ambigua':'no existe esa asignación'} (${seccion}, ${materia}${subgrupo?`, grupo ${subgrupo}`:''}${f.periodo?`, ${periodo}`:''}).`);return;}
    const a=candidatas[0],clave=`${a.seccion_id}|${dia}|${leccion}|${a.id}`;
    if(vistas.has(clave)){errores.push(`Fila ${n}: asignación duplicada.`);return;}
    if(aula.length>80){errores.push(`Fila ${n}: el aula supera 80 caracteres.`);return;}
    vistas.add(clave);normalizadas.push({seccion_id:a.seccion_id,asignacion_id:a.id,profesor_id:a.profesor_id,dia,leccion,aula:aula||null,periodo:a.periodo});
  });
  const conflictos=new Map();
  normalizadas.forEach(x=>{
    const k=`${x.profesor_id}|${x.dia}|${x.leccion}|${x.periodo}`;
    if(conflictos.has(k)&&conflictos.get(k)!==x.seccion_id) errores.push(`Un docente aparece en dos secciones el día ${x.dia}, lección ${x.leccion}, ${x.periodo}.`);
    conflictos.set(k,x.seccion_id);
  });
  if(errores.length) return res.status(400).json({error:`No se importó nada. ${errores.slice(0,12).join(' ')}`,errores});
  const secciones=[...new Set(normalizadas.map(x=>x.seccion_id))];
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1,$2)',[HORARIO_LOCK_NAMESPACE,anio]);
    const bloques=await client.query(`SELECT b.dia,b.leccion,b.profesor_id FROM horario_bloques_docente b
      WHERE b.anio=$1 AND EXISTS(SELECT 1 FROM jsonb_to_recordset($2::jsonb) x(profesor_id int,dia int,leccion int)
        WHERE x.profesor_id=b.profesor_id AND x.dia=b.dia AND x.leccion=b.leccion) LIMIT 1`,[anio,JSON.stringify(normalizadas)]);
    if(bloques.rows.length){await client.query('ROLLBACK');return res.status(409).json({error:'Una fila coincide con un bloque adicional del docente. Corrija el archivo o el bloque.'});}
    await client.query('DELETE FROM horarios WHERE anio=$1 AND seccion_id=ANY($2::int[])',[anio,secciones]);
    await client.query(`INSERT INTO horarios(anio,seccion_id,dia,leccion,asignacion_id,aula)
      SELECT $1,x.seccion_id,x.dia,x.leccion,x.asignacion_id,x.aula
      FROM jsonb_to_recordset($2::jsonb) x(seccion_id int,dia int,leccion int,asignacion_id int,aula text)`,[anio,JSON.stringify(normalizadas)]);
    await client.query('COMMIT');
    res.json({ok:true,filas:normalizadas.length,secciones:secciones.length});
  }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
}));

// ── VACIAR TODO EL HORARIO DE UN CURSO LECTIVO (solo admin) ─────────────
// Incluye la grilla de secciones y los bloques adicionales de docentes. No
// elimina asignaciones, secciones ni información de ningún otro año.
router.get("/borrado/resumen", requireRol("admin"), asyncRoute(async (req,res)=>{
  const anio=enteroRango(req.query.anio,2000,2200);
  if(!anio) return res.status(400).json({error:"Año lectivo inválido."});
  const [horarios,bloques]=await Promise.all([
    pool.query("SELECT COUNT(*)::int AS cantidad FROM horarios WHERE anio=$1",[anio]),
    pool.query("SELECT COUNT(*)::int AS cantidad FROM horario_bloques_docente WHERE anio=$1",[anio])
  ]);
  const celdas=Number(horarios.rows[0]?.cantidad||0);
  const adicionales=Number(bloques.rows[0]?.cantidad||0);
  res.json({anio,horarios:celdas,bloques:adicionales,total:celdas+adicionales});
}));

router.delete("/anio/:anio", requireRol("admin"), asyncRoute(async (req,res)=>{
  const anio=enteroRango(req.params.anio,2000,2200);
  if(!anio) return res.status(400).json({error:"Año lectivo inválido."});
  if(String(req.body?.confirmar_anio||"").trim()!==String(anio)){
    return res.status(400).json({error:`Para confirmar, escriba el año ${anio}.`});
  }
  const client=await pool.connect();
  try{
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1,$2)",[HORARIO_LOCK_NAMESPACE,anio]);
    const horarios=await client.query("DELETE FROM horarios WHERE anio=$1 RETURNING id",[anio]);
    const bloques=await client.query("DELETE FROM horario_bloques_docente WHERE anio=$1 RETURNING id",[anio]);
    await client.query(`INSERT INTO horario_borrados_auditoria
      (anio,horarios_borrados,bloques_borrados,borrado_por)
      VALUES($1,$2,$3,$4)`,[anio,horarios.rowCount,bloques.rowCount,req.session.usuario.id]);
    await client.query("COMMIT");
    res.json({ok:true,anio,horarios_borrados:horarios.rowCount,bloques_borrados:bloques.rowCount});
  }catch(e){
    await client.query("ROLLBACK");
    throw e;
  }finally{client.release();}
}));

// ── HORARIO DE UNA SECCIÓN ─────────────────────────────────────────────────
// Cualquier usuario autenticado del personal puede VERLO (profes ven horarios
// de estudiantes). Devuelve celdas + nombre del profe guía de la sección.
router.get("/", requireAuth, async (req, res) => {
  const seccionId = req.query.seccion_id;
  const anio = await anioVisiblePara(req);
  if(!seccionId) return res.status(400).json({ error: "seccion_id requerido" });

  const celdas = await pool.query(`
    SELECT h.id, h.dia, h.leccion, h.asignacion_id, h.materia_texto, h.aula,a.subgrupo,
      m.nombre AS materia_nombre,
      u.nombre AS prof_nombre, u.primer_apellido AS prof_ap1, u.segundo_apellido AS prof_ap2
    FROM horarios h
    LEFT JOIN asignaciones a ON a.id = h.asignacion_id
    LEFT JOIN materias m ON m.id = a.materia_id
    LEFT JOIN usuarios u ON u.id = a.profesor_id
    WHERE h.seccion_id = $1 AND h.anio = $2
    ORDER BY h.dia, h.leccion, h.id
  `, [seccionId, anio]);

  const guiaR = await pool.query(`
    SELECT u.nombre, u.primer_apellido, u.segundo_apellido
    FROM seccion_guia_anio sg JOIN usuarios u ON u.id = sg.profesor_id
    WHERE sg.seccion_id = $1 AND sg.anio=$2
  `, [seccionId, anio]);

  res.json({ anio, celdas: celdas.rows, guia: guiaR.rows[0] || null });
});

// ── GUARDAR HORARIO DE UNA SECCIÓN (solo admin) ────────────────────────────
// Reemplaza la grilla completa de esa sección + año (transaccional).
router.put("/:seccion_id", requireRol("admin"), async (req, res) => {
  const seccionId = parseInt(req.params.seccion_id);
  const { anio, celdas } = req.body;
  const a = parseInt(anio) || await obtenerAnioActivo();
  if(!Number.isInteger(seccionId)||seccionId<1) return res.status(400).json({ error: "Sección inválida." });
  if(!Number.isInteger(a)||a<2000||a>2200) return res.status(400).json({ error: "Año lectivo inválido." });
  if(!Array.isArray(celdas)) return res.status(400).json({ error: "celdas debe ser un array" });

  // Normalizar y deduplicar antes de abrir la transacción. Una sección puede
  // tener varias materias en la misma hora, pero nunca la misma asignación dos
  // veces en esa celda (por ejemplo, debido a un doble clic en Agregar).
  const normalizadas=[];
  const vistas=new Set();
  for(const celda of celdas){
    const dia=parseInt(celda.dia),leccion=parseInt(celda.leccion);
    const asignacionId=parseInt(celda.asignacion_id)||null;
    const materiaTexto=String(celda.materia_texto||'').trim()||null;
    if(!enteroRango(dia,1,5)||!enteroRango(leccion,1,12)) return res.status(400).json({error:"El horario contiene un día o una lección inválida."});
    if(!asignacionId&&!materiaTexto) continue;
    let aula=null;
    if(celda.aula!==undefined&&celda.aula!==null&&String(celda.aula).trim()!==''){
      aula=nombreAula(celda.aula);
      if(aula.length>80||/[\u0000-\u001f\u007f]/.test(aula)) return res.status(400).json({error:`El nombre del aula en el día ${dia}, lección ${leccion}, no es válido.`});
    }
    const clave=`${dia}|${leccion}|${asignacionId||0}|${materiaTexto||''}`;
    if(vistas.has(clave)) continue;
    vistas.add(clave);normalizadas.push({dia,leccion,asignacion_id:asignacionId,materia_texto:materiaTexto,aula});
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Primero serializa cualquier mutación del año y luego los guardados de la
    // misma sección. El orden fijo evita carreras con el borrado anual.
    await client.query("SELECT pg_advisory_xact_lock($1,$2)",[HORARIO_LOCK_NAMESPACE,a]);
    await client.query("SELECT pg_advisory_xact_lock($1,$2)",[seccionId,a]);
    const existeSeccion=await client.query("SELECT id FROM secciones WHERE id=$1",[seccionId]);
    if(!existeSeccion.rows.length){await client.query("ROLLBACK");return res.status(404).json({error:"Sección no encontrada."});}
    const idsAsignacion = [...new Set(normalizadas.map(c=>c.asignacion_id).filter(Boolean))];
    if(idsAsignacion.length){
      const validas = await client.query(`SELECT id FROM asignaciones
        WHERE id=ANY($1::int[]) AND seccion_id=$2 AND anio=$3`, [idsAsignacion,seccionId,a]);
      if(validas.rows.length !== idsAsignacion.length){
        await client.query("ROLLBACK");
        return res.status(409).json({ error:`El horario contiene asignaciones que no pertenecen a la sección o al año ${a}. Recargue la pantalla.` });
      }
    }
    const ocupadas=normalizadas.filter(c=>c.asignacion_id).map(c=>({asignacion_id:c.asignacion_id,dia:c.dia,leccion:c.leccion}));
    if(ocupadas.length){
      const conflicto=await client.query(`SELECT b.tipo,u.nombre,u.primer_apellido,u.segundo_apellido,x.dia,x.leccion
        FROM jsonb_to_recordset($1::jsonb) AS x(asignacion_id integer,dia integer,leccion integer)
        JOIN asignaciones a ON a.id=x.asignacion_id
        JOIN horario_bloques_docente b ON b.profesor_id=a.profesor_id AND b.anio=$2 AND b.dia=x.dia AND b.leccion=x.leccion
        JOIN usuarios u ON u.id=a.profesor_id LIMIT 1`,[JSON.stringify(ocupadas),a]);
      if(conflicto.rows.length){
        const x=conflicto.rows[0];
        await client.query('ROLLBACK');
        return res.status(409).json({error:`${x.nombre} ${x.primer_apellido} ya tiene ${nombreTipoBloque(x.tipo)} el día ${x.dia}, lección ${x.leccion}.`});
      }
    }
    await client.query("DELETE FROM horarios WHERE seccion_id=$1 AND anio=$2", [seccionId, a]);
    if(normalizadas.length) await client.query(`
      INSERT INTO horarios (anio,seccion_id,dia,leccion,asignacion_id,materia_texto,aula)
      SELECT $1,$2,x.dia,x.leccion,x.asignacion_id,x.materia_texto,x.aula
      FROM jsonb_to_recordset($3::jsonb)
        AS x(dia integer,leccion integer,asignacion_id integer,materia_texto text,aula text)
    `,[a,seccionId,JSON.stringify(normalizadas)]);
    await client.query("COMMIT");
    res.json({ ok: true, celdas_guardadas:normalizadas.length });
  } catch(e) {
    await client.query("ROLLBACK");
    res.status(500).json({ error: e.message });
  } finally {
    client.release();
  }
});

// ── MI HORARIO (profesor: sus lecciones en todas las secciones) ────────────
router.get("/mi-horario", requireAuth, asyncRoute(async (req, res) => {
  const anio = await anioVisiblePara(req);
  res.json({anio,...(await horarioCompletoDocente(req.session.usuario.id,anio))});
}));

module.exports = router;
module.exports.LECCIONES = LECCIONES_2026;
module.exports.obtenerLecciones = obtenerLecciones;
module.exports.AULAS_BASE = AULAS_BASE;
module.exports.nombreAula = nombreAula;
