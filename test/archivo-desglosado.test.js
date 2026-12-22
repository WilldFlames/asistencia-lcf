const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const root=path.join(__dirname,'..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const db=read('db.js');
const estudiantes=read('routes/estudiantes.js');
const expediente=read('routes/expediente.js');
const calificaciones=read('routes/calificaciones.js');
const matricula=read('routes/matricula.js');
const frontend=read('public/index.html');
const conducta=read('utils/archivo-conducta.js');
const convocatoria=read('routes/convocatoria.js');

test('al archivar se conserva el promedio por rubro solo para períodos con datos',()=>{
  assert.match(calificaciones,/estudianteForzadoId=null/);
  assert.match(calificaciones,/\$3::int IS NOT NULL AND e\.id = \$3/);
  assert.match(calificaciones,/calcularPromedioEstudianteArchivado/);
  assert.match(estudiantes,/promedioArchivadoTieneDatos/);
  assert.match(estudiantes,/for\(const periodo of periodos\)/);
  assert.match(estudiantes,/INSERT INTO expediente_academico/);
  assert.ok(estudiantes.indexOf('archivarResumenAcademicoEstudiante(est,anioArchivo)')<estudiantes.indexOf('// Archivar — mantener activo=true'));
});

test('cada boleta se conserva antes del retiro individual y del cierre anual',()=>{
  assert.match(db,/CREATE TABLE IF NOT EXISTS expediente_conducta_detalle/);
  assert.match(db,/UNIQUE\(estudiante_id, boleta_origen_id\)/);
  assert.match(conducta,/INSERT INTO expediente_conducta_detalle/);
  assert.match(conducta,/infraccion_descripcion,observacion,materia_nombre,responsable_nombre,registrado_por_nombre,aplica_rebajo/);
  assert.match(estudiantes,/archivarConductaDetallada\(pool,\{estudianteId:est\.id,anio:anioArchivo\}\)/);
  assert.ok(matricula.indexOf('archivarConductaDetallada(client,{anio:anioAnt})')<matricula.indexOf('DELETE FROM asignaciones'));
});

test('el cierre anual rescata también a estudiantes archivados con notas parciales',()=>{
  assert.match(calificaciones,/calcularPromediosParaArchivo = async function\(client, profesor_id, seccion_id, materia_id, subgrupo, periodo, estudianteId = null, anio=null\)/);
  assert.match(matricula,/const archivadosPreviosR = await client\.query/);
  assert.match(matricula,/JOIN secciones s ON s\.nombre = e\.seccion_archivo/);
  assert.match(matricula,/a\.subgrupo, periodo, estudiante\.id/);
  assert.match(matricula,/if\(!tieneDatos && !est\.asistencia\?\.total_lecciones\) continue/);
});

test('el retiro excluye materias sin promedio y respeta el semestre real de talleres',()=>{
  assert.match(estudiantes,/m\.nombre NOT IN \('Guía','Orientación','Fortalecimiento Matemático'\)/);
  assert.match(estudiantes,/ARRAY_AGG\(DISTINCT COALESCE\(a\.periodo,'I Período'\)/);
  assert.match(estudiantes,/\['Educación para el Hogar','Artes Industriales'\]\.includes/);
  assert.match(estudiantes,/const periodos=semestral\?\(a\.periodos_asignados\|\|\[\]\):\["I Período","II Período"\]/);
});

test('las materias existen antes de enlazar las reglas REAC y Biología solo usa 10°-11°',()=>{
  const indiceSemilla=db.indexOf("for (const materia of [...MATERIAS_DEFAULT,'Inglés Conversacional','Diseño Publicitario'])");
  const indiceMapeo=db.indexOf('const mapeoMaterias = [');
  assert.ok(indiceSemilla>=0 && indiceSemilla<indiceMapeo);
  assert.match(db,/\{ materia:'Biología',\s+regla:'acad_10_11',\s+lvl:\[10,11\] \}/);
  assert.doesNotMatch(db,/materia:'Biología'[\s\S]{0,80}lvl:\[7,9\]/);
});

test('Guía hereda Conducta una sola vez y Orientación no lleva nota',()=>{
  assert.match(db,/mat\.nombre IN \('Guía','Orientación'\)/);
  assert.doesNotMatch(db,/\{ materia:'Guía',\s+regla:/);
  assert.doesNotMatch(db,/\{ materia:'Orientación',\s+regla:/);
  assert.match(estudiantes,/Guía se conserva mediante el archivo de Conducta; Orientación no lleva nota/);
  assert.match(convocatoria,/Guía equivale a Conducta, que se incorpora una sola vez más abajo/);
  assert.match(convocatoria,/materia_nombre:"Conducta"/);
  assert.match(frontend,/Guía utiliza la misma nota de <strong>Conducta<\/strong>/);
  assert.match(frontend,/Orientación no lleva nota/);
});

test('Música usa 45-10-40-5 desde sétimo hasta undécimo',()=>{
  assert.match(db,/"Artes Plásticas","Música","Informática Educativa"/);
  assert.match(db,/cod:'musica_7_11'[\s\S]{0,140}lvl:\[7,11\][\s\S]{0,100}pc:45, pt:10, pp:0,\s+ppr:40, pa:5/);
  assert.match(db,/materia:'Música',\s+regla:'musica_7_11',\s+lvl:\[7,11\]/);
  assert.match(db,/mat\.nombre='Música'/);
  assert.doesNotMatch(db,/materia:'Música'[\s\S]{0,80}regla:'practica_7_9'/);
});

test('el Archivo muestra promedios y conducta desglosados por los períodos existentes',()=>{
  assert.match(expediente,/\/:id\/historial-academico/);
  assert.match(expediente,/promedioTieneDatos/);
  assert.match(expediente,/\/:id\/conducta-desglosada/);
  assert.match(expediente,/solo_resumen/);
  assert.match(frontend,/Promedios desglosados por período/);
  assert.match(frontend,/Conducta desglosada por período/);
  assert.match(frontend,/No hay calificaciones cargadas para mostrar/);
  assert.match(frontend,/No hay boletas de conducta registradas/);
  assert.match(frontend,/conducta-desglosada/);
  assert.match(frontend,/const pctArchivo=/);
  assert.match(frontend,/Cot\. %/);
  assert.match(frontend,/pctArchivo\(m\.nota_cotidiano\)/);
  assert.match(frontend,/pct\(m\.nota_cotidiano\)/);
});
