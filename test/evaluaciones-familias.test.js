const test = require('node:test');
const assert = require('node:assert/strict');
const { notasPublicables, observacionesPublicables, notasPublicadasFamilia } = require('../utils/evaluaciones-familias');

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
  assert.deepEqual(publicables.map(({ contenido }) => [contenido.puntos,contenido.nota,contenido.porcentaje_obtenido]), [[30,75,15],[0,0,0]]);
  assert.equal(publicables[0].contenido.valor_porcentual,20);
  assert.equal(Object.hasOwn(publicables[0].contenido,'observacion'),false);
});

test('publicar cotidiano conserva los puntos y el total de indicadores sin agregar notas', async () => {
  const db = { query: async (sql) => sql.includes('SUM(') ? {rows:[{total:'6'}]} : {rows:[
    {estudiante_id:5,puntaje:'2'},{estudiante_id:5,puntaje:'3'},{estudiante_id:6,puntaje:'0'}
  ]}};
  const evaluacion = {id:20,tipo:'cotidiano',nombre:'Práctica',fecha_texto:'2027-03-15',periodo:'I Período'};
  const datos = {tipo:'cotidiano',nombre:'Práctica',fecha:'2027-03-15',periodo:'I Período',total:6};
  assert.deepEqual(await notasPublicables(db,evaluacion,[5,6]),[
    {estudiante_id:5,contenido:{...datos,puntos:5}},
    {estudiante_id:6,contenido:{...datos,puntos:0}}
  ]);
});

test('publicar observaciones toma solo comentarios con texto del padrón y no copia calificaciones', async () => {
  const db = { query: async (sql,args) => {
    assert.match(sql,/estudiante_id=ANY/);
    assert.match(sql,/observacion ~ '\[\^\[:space:\]\]'/);
    assert.deepEqual(args,[20,[5,6]]);
    return {rows:[{estudiante_id:5,observacion:'  Revisá la consigna.  '}]};
  }};
  const evaluacion = {id:20,tipo:'examen',nombre:'Prueba',fecha_texto:'2027-03-15',periodo:'I Período'};
  assert.deepEqual(await observacionesPublicables(db,evaluacion,[5,6]),[{
    estudiante_id:5,contenido:{nombre:'Prueba',fecha:'2027-03-15',tipo:'examen',periodo:'I Período',observacion:'Revisá la consigna.'}
  }]);
});

test('el resultado familiar consulta solo las copias publicadas del estudiante y curso solicitados', async () => {
  const db = { query: async (sql, args) => {
    assert.match(sql, /FROM evaluaciones_notas_publicadas WHERE estudiante_id=\$1/);
    assert.match(sql, /FROM evaluaciones_observaciones_publicadas WHERE estudiante_id=\$1/);
    assert.match(sql, /WHERE e\.anio=\$2/);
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
