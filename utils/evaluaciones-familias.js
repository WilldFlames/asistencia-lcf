const { aporteEvaluacion } = require("./calculo-calificaciones");

const TIPOS_PUBLICABLES = new Set(["examen", "tarea", "proyecto", "cotidiano"]);
const incluyeObservacionesAlPublicarNotas = tipo => tipo === "tarea" || tipo === "proyecto";

function datosEvaluacion(evaluacion) {
  return {nombre:evaluacion.nombre, fecha:evaluacion.fecha_texto, tipo:evaluacion.tipo, periodo:evaluacion.periodo};
}

async function observacionesPublicables(db, evaluacion, ids) {
  if (!ids.length) return [];
  const r = await db.query(`SELECT estudiante_id,observacion FROM evaluacion_observaciones
    WHERE evaluacion_id=$1 AND estudiante_id=ANY($2::int[]) AND observacion ~ '[^[:space:]]'`, [evaluacion.id,ids]);
  return r.rows.map(({estudiante_id,observacion})=>({
    estudiante_id,contenido:{...datosEvaluacion(evaluacion),observacion:observacion.trim()}
  }));
}

async function padronEvaluacion(db, evaluacion) {
  const r = await db.query(`SELECT id FROM estudiantes
    WHERE seccion_id=$1 AND activo=true AND NOT COALESCE(archivado,false)
      AND ($2::text IS NULL OR subgrupo=$2)`, [evaluacion.seccion_id, evaluacion.subgrupo || null]);
  return r.rows.map(e => e.id);
}

async function notasPublicables(db, evaluacion, ids) {
  if (!ids.length) return [];
  const examen = evaluacion.tipo === "examen";
  const registros = examen
    ? await db.query(`SELECT estudiante_id,puntos_obtenidos FROM notas_examen
        WHERE evaluacion_id=$1 AND estudiante_id=ANY($2::int[]) AND puntos_obtenidos IS NOT NULL`, [evaluacion.id,ids])
    : await db.query(`SELECT n.estudiante_id,n.puntaje,i.descripcion,i.puntaje_maximo
        FROM notas_indicador n JOIN indicadores i ON i.id=n.indicador_id AND i.evaluacion_id=n.evaluacion_id
        WHERE n.evaluacion_id=$1 AND n.estudiante_id=ANY($2::int[]) AND n.puntaje IS NOT NULL
        ORDER BY n.estudiante_id,i.orden,i.id`, [evaluacion.id,ids]);
  const maximo = examen ? Number(evaluacion.puntaje_total) : Number((await db.query(
    "SELECT COALESCE(SUM(puntaje_maximo),0) AS total FROM indicadores WHERE evaluacion_id=$1", [evaluacion.id]
  )).rows[0].total);
  if (!(maximo > 0)) return [];
  const porEstudiante = new Map();
  for (const nota of registros.rows) {
    const puntos = Number(examen ? nota.puntos_obtenidos : nota.puntaje);
    const sub = porEstudiante.get(nota.estudiante_id) || {puntos:0,etapas:[]};
    sub.puntos += puntos;
    if (evaluacion.tipo === "proyecto") {
      const total = Number(nota.puntaje_maximo);
      sub.etapas.push({nombre:nota.descripcion, puntos, total, nota:Number(((puntos/total)*100).toFixed(1))});
    }
    porEstudiante.set(nota.estudiante_id,sub);
  }
  const peso = examen && Number(evaluacion.valor_porcentual) > 0 ? Number(evaluacion.valor_porcentual) : null;
  return [...porEstudiante].map(([estudiante_id, {puntos,etapas}]) => ({
    estudiante_id,
    contenido:{
      ...datosEvaluacion(evaluacion), puntos, total:maximo,
      ...(evaluacion.tipo === "cotidiano" ? {} : {nota:Number(((puntos/maximo)*100).toFixed(1)),
      valor_porcentual:peso,
      porcentaje_obtenido:peso === null ? null : Number(aporteEvaluacion(puntos,maximo,peso).toFixed(2)),
      etapas})
    }
  }));
}

async function notasPublicadasFamilia(db, estudianteId, anio) {
  const r = await db.query(`WITH p AS (
      SELECT evaluacion_id,nota,publicada_en FROM evaluaciones_notas_publicadas WHERE estudiante_id=$1
    ), o AS (
      SELECT evaluacion_id,contenido,publicada_en FROM evaluaciones_observaciones_publicadas WHERE estudiante_id=$1
    )
    SELECT m.id AS materia_id,m.nombre AS materia_nombre,
      COALESCE(o.contenido,'{}'::jsonb) || COALESCE(p.nota-'observacion','{}'::jsonb) AS nota,
      COALESCE(o.contenido->>'observacion',p.nota->>'observacion') AS observacion,
      GREATEST(p.publicada_en,o.publicada_en) AS publicada_en,e.id AS evaluacion_id
    FROM p FULL JOIN o USING(evaluacion_id)
    JOIN evaluaciones e ON e.id=COALESCE(p.evaluacion_id,o.evaluacion_id)
    JOIN materias m ON m.id=e.materia_id
    WHERE e.anio=$2
    ORDER BY m.nombre,m.id,COALESCE(p.nota,o.contenido)->>'periodo',
      COALESCE(p.nota,o.contenido)->>'fecha' DESC,e.id DESC`, [estudianteId,anio]);
  const materias = new Map();
  for (const fila of r.rows) {
    if (!materias.has(fila.materia_id)) materias.set(fila.materia_id, {
      id:fila.materia_id, nombre:fila.materia_nombre, evaluaciones:[]
    });
    materias.get(fila.materia_id).evaluaciones.push({
      ...fila.nota, observacion:fila.observacion, id:fila.evaluacion_id, publicada_en:fila.publicada_en
    });
  }
  return [...materias.values()];
}

module.exports = { TIPOS_PUBLICABLES, incluyeObservacionesAlPublicarNotas, padronEvaluacion, notasPublicables, observacionesPublicables, notasPublicadasFamilia };
