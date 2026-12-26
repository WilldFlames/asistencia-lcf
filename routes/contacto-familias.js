const { Router } = require("express");
const { createHash } = require("node:crypto");
const { pool } = require("../db");
const { obtenerPeriodoActual } = require("../utils/lectivo");
const { notificarCedula } = require("../utils/push-familias");

const esId = id => Number.isInteger(id) && id > 0 && id <= 2147483647;
const paginaMensajes = 50;

async function contactos(db, {lado, docenteId, estudianteId, cedula, listarPadron=false}) {
  const {anio,nombre:periodo} = await obtenerPeriodoActual(db);
  const r = await db.query(`
    WITH padron AS (
      SELECT e.id AS estudiante_id,e.seccion_id,e.subgrupo,
        TRIM(CONCAT_WS(' ',e.nombre,e.primer_apellido,e.segundo_apellido)) AS estudiante,
        s.nombre AS seccion,
        p.id AS encargado_id,p.cedula,
        TRIM(CONCAT_WS(' ',enc.nombre,enc.primer_apellido,enc.segundo_apellido)) AS encargado
      FROM estudiantes e
      JOIN secciones s ON s.id=e.seccion_id
      LEFT JOIN encargados enc ON enc.estudiante_id=e.id AND enc.es_principal
      LEFT JOIN padres_acceso p ON p.cedula=regexp_replace(translate(enc.cedula,'./-' || chr(92),''),'[[:space:]]','','g')
        AND p.activo AND p.servicio_habilitado
      WHERE e.activo AND NOT COALESCE(e.archivado,false)
        AND ($7::boolean OR p.id IS NOT NULL)
        AND ($4::int IS NULL OR e.id=$4) AND ($5::text IS NULL OR p.cedula=$5)
    ), vinculados AS (
      SELECT ec.estudiante_id,a.profesor_id AS docente_id,m.nombre AS materia,false AS guia
      FROM padron ec
      JOIN asignaciones a ON a.seccion_id=ec.seccion_id AND COALESCE(a.anio,$1)=$1
        AND COALESCE(a.activa,true)
        AND (COALESCE(BTRIM(a.subgrupo),'')='' OR UPPER(BTRIM(a.subgrupo))=UPPER(BTRIM(ec.subgrupo)))
      JOIN materias m ON m.id=a.materia_id AND m.nombre NOT IN ('Guía','Orientación')
      WHERE (
        COALESCE(a.periodo,'I Período')=$2
        OR (COALESCE(a.periodo,'I Período')='I Período' AND $2='II Período'
          AND ($1<2027 OR m.nombre NOT IN ('Artes Industriales','Educación para el Hogar'))
          AND NOT EXISTS(
            SELECT 1 FROM asignaciones a2 WHERE a2.seccion_id=a.seccion_id AND a2.materia_id=a.materia_id
              AND a2.periodo=$2 AND COALESCE(a2.anio,$1)=$1 AND COALESCE(a2.activa,true)
              AND (COALESCE(BTRIM(a2.subgrupo),'')='' OR UPPER(BTRIM(a2.subgrupo))=UPPER(BTRIM(ec.subgrupo)))
          ))
      )
      UNION ALL
      SELECT ec.estudiante_id,CASE WHEN ga.seccion_id IS NOT NULL THEN ga.profesor_id ELSE g.profesor_id END,NULL::text,true
      FROM padron ec
      LEFT JOIN seccion_guia_anio ga ON ga.seccion_id=ec.seccion_id AND ga.anio=$1
      LEFT JOIN seccion_guia g ON g.seccion_id=ec.seccion_id
    ), agrupados AS (
      SELECT estudiante_id,docente_id,STRING_AGG(DISTINCT materia,', ' ORDER BY materia) AS materias_clase,
        BOOL_OR(NOT guia) AS es_clase,BOOL_OR(guia) AS es_guia
      FROM vinculados WHERE docente_id IS NOT NULL AND ($3::int IS NULL OR docente_id=$3)
      GROUP BY estudiante_id,docente_id
    )
    SELECT ec.*,ag.docente_id,ag.materias_clase,ag.es_clase,ag.es_guia,
      CONCAT_WS(', ',ag.materias_clase,CASE WHEN ag.es_guia THEN 'Profesor guía' END) AS materias,
      TRIM(CONCAT_WS(' ',u.nombre,u.primer_apellido,u.segundo_apellido)) AS docente,
      c.id AS conversacion_id,m.ultimo,m.pendientes,permiso.contactable
    FROM agrupados ag
    JOIN padron ec ON ec.estudiante_id=ag.estudiante_id
    JOIN usuarios u ON u.id=ag.docente_id AND u.activo AND NOT COALESCE(u.eliminado,false)
      AND u.rol IN ('profesor','profesor_guia')
    CROSS JOIN LATERAL (
      SELECT ec.encargado_id IS NOT NULL AND
        regexp_replace(translate(u.cedula,'./-' || chr(92),''),'[[:space:]]','','g')<>ec.cedula AS contactable
    ) permiso
    LEFT JOIN conversaciones_familia c ON permiso.contactable AND c.anio=$1 AND c.estudiante_id=ec.estudiante_id
      AND c.docente_id=ag.docente_id AND c.encargado_id=ec.encargado_id
    LEFT JOIN LATERAL (
      SELECT MAX(creado_en) AS ultimo,COUNT(*) FILTER (WHERE remitente<>$6 AND leido_en IS NULL)::int AS pendientes
      FROM mensajes_familia WHERE conversacion_id=c.id
    ) m ON true
    WHERE $7::boolean OR permiso.contactable
    ORDER BY m.ultimo DESC NULLS LAST,ec.seccion,ec.estudiante,docente`,
    [anio,periodo,docenteId,estudianteId,cedula,lado,listarPadron]);
  return {anio,filas:r.rows};
}

function versionContacto(fila, anio = fila.anio) {
  return createHash("sha256").update([anio,fila.estudiante_id,fila.docente_id,fila.encargado_id].join(":")).digest("base64url");
}

function publicarContacto(fila, lado, anio) {
  const docente = lado === "docente";
  return {
    id:docente ? fila.estudiante_id : fila.docente_id,
    nombre:docente ? fila.estudiante : fila.docente,
    otro:docente ? (fila.contactable ? fila.encargado : "") : fila.estudiante,
    seccion:fila.seccion,
    materias:fila.materias,
    pendientes:fila.pendientes,
    ultimo:fila.ultimo,
    contactable:fila.contactable,
    version:fila.contactable ? versionContacto(fila,anio) : null,
    ...(docente ? {
      grupos:[...(fila.es_clase ? [fila.seccion] : []), ...(fila.es_guia ? [fila.seccion+" G"] : [])],
      materias_clase:fila.materias_clase,
      motivo:!fila.encargado_id ? "Sin acceso habilitado a LCF Familias" :
        !fila.contactable ? "Tu propia cuenta familiar" : null
    } : {})
  };
}

function crearRouterContacto(lado) {
  const router = Router({mergeParams:true});
  const docente = lado === "docente";
  const contexto = (req,contacto=null) => ({
    lado,
    docenteId:docente ? Number(req.session.usuario.id) : contacto,
    estudianteId:docente ? contacto : req.hijo.id,
    cedula:docente ? null : req.session.padre.cedula
  });
  const ruta = fn => async (req,res,next) => {
    try {
      res.set("Cache-Control","no-store");
      if (!docente && req.session.padre.modo_prueba)
        return res.status(403).json({error:"La vista administrativa no tiene acceso a estas conversaciones."});
      return await fn(req,res);
    } catch (error) { next(error); }
  };
  async function contacto(req,db=pool) {
    const id = Number(req.params.contacto);
    if (!esId(id)) return null;
    const {anio,filas} = await contactos(db,contexto(req,id));
    return filas[0] ? {...filas[0],anio} : null;
  }

  router.get("/",ruta(async (req,res) => {
    const {anio,filas} = await contactos(pool,{...contexto(req),listarPadron:docente});
    res.json({contactos:filas.map(fila=>publicarContacto(fila,lado,anio))});
  }));

  router.get("/:contacto",ruta(async (req,res) => {
    const fila = await contacto(req);
    if (!fila) return res.status(403).json({error:"El contacto ya no está disponible."});
    const antes = req.query.antes === undefined ? null : Number(req.query.antes);
    if (antes !== null && !esId(antes)) return res.status(400).json({error:"Mensaje inválido."});
    const r = await pool.query(`SELECT id,remitente,texto,creado_en,leido_en
      FROM mensajes_familia WHERE conversacion_id=$1 AND ($2::int IS NULL OR id<$2)
      ORDER BY id DESC LIMIT $3`,[fila.conversacion_id,antes,paginaMensajes+1]);
    res.json({contacto:publicarContacto(fila,lado),anterior:r.rows.length>paginaMensajes,
      mensajes:r.rows.slice(0,paginaMensajes).reverse()});
  }));

  router.post("/:contacto",ruta(async (req,res) => {
    const texto = typeof req.body?.texto === "string" ? req.body.texto.trim() : "";
    const envio = req.body?.envio_id;
    if (!texto || texto.length>2000 || typeof envio !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(envio))
      return res.status(400).json({error:"Escribí un mensaje de hasta 2000 caracteres."});

    const client = await pool.connect();
    let fila, nuevo;
    try {
      await client.query("BEGIN");
      fila = await contacto(req,client);
      if (!fila) {
        await client.query("ROLLBACK");
        return res.status(403).json({error:"El contacto ya no está disponible."});
      }
      if (req.body.version !== versionContacto(fila)) {
        await client.query("ROLLBACK");
        return res.status(409).json({error:"El contacto cambió. Revisá la conversación antes de enviar."});
      }
      const c = await client.query(`INSERT INTO conversaciones_familia(anio,estudiante_id,docente_id,encargado_id)
        VALUES($1,$2,$3,$4) ON CONFLICT(anio,estudiante_id,docente_id,encargado_id)
        DO UPDATE SET anio=EXCLUDED.anio RETURNING id`,
        [fila.anio,fila.estudiante_id,fila.docente_id,fila.encargado_id]);
      const m = await client.query(`INSERT INTO mensajes_familia(conversacion_id,remitente,envio_id,texto)
        VALUES($1,$2,$3,$4) ON CONFLICT(conversacion_id,remitente,envio_id) DO NOTHING RETURNING id`,
        [c.rows[0].id,lado,envio,texto]);
      nuevo = m.rows[0];
      if (!docente && nuevo) await client.query(`INSERT INTO notificaciones(usuario_id,tipo,mensaje,referencia_id,destino)
        VALUES($1,'mensaje_familia','Tenés un nuevo mensaje de una familia. Abrí Mensajes para leerlo.',$2,$3)`,
        [fila.docente_id,nuevo.id,"mensaje-familia:" + fila.estudiante_id]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(()=>{});
      throw error;
    } finally { client.release(); }

    res.status(nuevo ? 201 : 200).json({ok:true});
    if (docente && nuevo) notificarCedula(fila.cedula,{
      title:"Nuevo mensaje del liceo",
      body:"Tenés un mensaje. Entrá a LCF Familias para leerlo.",
      url:`/?app=familias&abrir=mensajes&hijo=${fila.estudiante_id}&docente=${fila.docente_id}`
    }).catch(error=>console.error("Aviso de mensajería familiar:",error.message));
  }));

  router.put("/:contacto/leer",ruta(async (req,res) => {
    const fila = await contacto(req);
    if (!fila) return res.status(403).json({error:"El contacto ya no está disponible."});
    if (req.body?.version !== versionContacto(fila))
      return res.status(409).json({error:"El contacto cambió. Actualizá la conversación."});
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || ids.length>paginaMensajes || !ids.every(esId))
      return res.status(400).json({error:"La lista de mensajes no es válida."});
    if (ids.length) await pool.query(`WITH leidos AS (
        UPDATE mensajes_familia SET leido_en=NOW()
        WHERE conversacion_id=$1 AND remitente<>$2 AND leido_en IS NULL AND id=ANY($3::int[])
        RETURNING id
      )
      UPDATE notificaciones SET leida=true
      WHERE $2='docente' AND usuario_id=$4 AND tipo='mensaje_familia' AND referencia_id IN(SELECT id FROM leidos)`,
      [fila.conversacion_id,lado,ids,fila.docente_id]);
    res.json({ok:true});
  }));
  return router;
}

module.exports = { crearRouterContacto };
