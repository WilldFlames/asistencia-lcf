const { aporteEvaluacion } = require("./calculo-calificaciones");

const TIPOS_PUBLICABLES = new Set(["examen", "tarea", "proyecto"]);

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
  const observaciones = examen ? [] : (await db.query(`SELECT estudiante_id,observacion FROM evaluacion_observaciones
    WHERE evaluacion_id=$1 AND estudiante_id=ANY($2::int[])`, [evaluacion.id,ids])).rows;
  const observacionPorEstudiante = new Map(observaciones.map(o => [o.estudiante_id,o.observacion]));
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
    nota:{
      nombre:evaluacion.nombre, fecha:evaluacion.fecha_texto, tipo:evaluacion.tipo, periodo:evaluacion.periodo,
      puntos, total:maximo, nota:Number(((puntos/maximo)*100).toFixed(1)),
      valor_porcentual:peso,
      porcentaje_obtenido:peso === null ? null : Number(aporteEvaluacion(puntos,maximo,peso).toFixed(2)),
      observacion:observacionPorEstudiante.get(estudiante_id) || null,
      etapas
    }
  }));
}

async function notasPublicadasFamilia(db, estudianteId, anio) {
  const r = await db.query(`SELECT m.id AS materia_id,m.nombre AS materia_nombre,p.nota,
      p.publicada_en,e.id AS evaluacion_id
    FROM evaluaciones_notas_publicadas p
    JOIN evaluaciones e ON e.id=p.evaluacion_id
    JOIN materias m ON m.id=e.materia_id
    WHERE p.estudiante_id=$1 AND e.anio=$2
    ORDER BY m.nombre,m.id,p.nota->>'periodo',p.nota->>'fecha' DESC,e.id DESC`, [estudianteId,anio]);
  const materias = new Map();
  for (const fila of r.rows) {
    if (!materias.has(fila.materia_id)) materias.set(fila.materia_id, {
      id:fila.materia_id, nombre:fila.materia_nombre, evaluaciones:[]
    });
    materias.get(fila.materia_id).evaluaciones.push({
      ...fila.nota, id:fila.evaluacion_id, publicada_en:fila.publicada_en
    });
  }
  return [...materias.values()];
}

module.exports = { TIPOS_PUBLICABLES, padronEvaluacion, notasPublicables, notasPublicadasFamilia };
