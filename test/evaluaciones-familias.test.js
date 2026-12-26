const test = require('node:test');
const assert = require('node:assert/strict');
const { notasPublicables, notasPublicadasFamilia } = require('../utils/evaluaciones-familias');

test('publicar examen conserva el cero y calcula el aporte sobre la ponderación registrada', async () => {
  const db = { query: async (sql, args) => {
    assert.match(sql, /puntos_obtenidos IS NOT NULL/);
    assert.deepEqual(args, [18, [5, 6]]);
    return { rows:[{ estudiante_id:5, puntos_obtenidos:"30" }, { estudiante_id:6, puntos_obtenidos:"0" }] };
  }};
  const publicables = await notasPublicables(db, {
    id:18, tipo:"examen", nombre:"Prueba", puntaje_total:40, valor_porcentual:20,
    fecha_texto:"2027-03-15", periodo:"I Período"
  }, [5,6]);
  assert.deepEqual(publicables.map(p => [p.nota.puntos,p.nota.nota,p.nota.porcentaje_obtenido]), [[30,75,15],[0,0,0]]);
  assert.equal(publicables[0].nota.valor_porcentual,20);
  assert.equal(publicables[0].nota.observacion,null);
});

test('el resultado familiar consulta solo las copias publicadas del estudiante y curso solicitados', async () => {
  const db = { query: async (sql, args) => {
    assert.match(sql, /FROM evaluaciones_notas_publicadas/);
    assert.match(sql, /p\.estudiante_id=\$1 AND e\.anio=\$2/);
    assert.deepEqual(args,[5,2027]);
    return { rows:[
      {materia_id:3,materia_nombre:"Matemática",nota:{tipo:"tarea",nota:80},evaluacion_id:1},
      {materia_id:3,materia_nombre:"Matemática",nota:{tipo:"examen",nota:75},evaluacion_id:2}
    ] };
  }};
  const materias = await notasPublicadasFamilia(db,5,2027);
  assert.deepEqual(materias.map(m=>m.nombre),["Matemática"]);
  assert.deepEqual(materias[0].evaluaciones.map(e=>e.nota),[80,75]);
});
