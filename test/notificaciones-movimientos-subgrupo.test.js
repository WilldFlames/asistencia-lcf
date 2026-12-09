const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const leer = archivo => fs.readFileSync(path.join(__dirname, '..', archivo), 'utf8');
const ruta = leer('routes/estudiantes.js');
const movimiento = leer('utils/movimiento-estudiante.js');
const matricula = leer('routes/matricula.js');

test('los movimientos de estudiantes respetan el año activo y el subgrupo de cada asignación', () => {
  assert.match(movimiento, /a\.anio=\$3 AND COALESCE\(a\.activa,true\)/);
  assert.match(movimiento, /COALESCE\(BTRIM\(a\.subgrupo\),''\)=''/);
  assert.match(movimiento, /COALESCE\(\$2::text,''\)=''/);
  assert.match(movimiento, /UPPER\(BTRIM\(a\.subgrupo\)\)=UPPER\(\$2::text\)/);
});

test('el profesor guía conserva los avisos de toda su sección sin duplicarlos', () => {
  assert.match(movimiento, /UNION\s+SELECT sg\.profesor_id AS destinatario_id/);
  assert.match(movimiento, /FROM seccion_guia sg\s+WHERE sg\.seccion_id=\$1/);
});

test('ingresos, traslados, retiros y reactivaciones usan el filtro común', () => {
  for (const llamada of [
    "notificarMovimientoEstudiante(seccion_id, subgrupo, msg, 'reingreso_estudiante')",
    "notificarMovimientoEstudiante(seccion_id, subgrupo, msg, 'nuevo_estudiante')",
    "notificarMovimientoEstudiante(seccionAnteriorId, est.subgrupo, msgAnterior, 'cambio_seccion')",
    "notificarMovimientoEstudiante(seccion_id, est.subgrupo, msgNueva, 'cambio_seccion')",
    'notificarMovimientoEstudiante(est.sec_id, est.subgrupo, msg, "archivo_estudiante")',
    'notificarMovimientoEstudiante(secNueva.id, est.subgrupo, msg, "reactivacion_estudiante", u.id)'
  ]) assert.ok(ruta.includes(llamada), `Falta aplicar el filtro en: ${llamada}`);
  assert.match(ruta, /await registrarAvisosMovimiento\(db,\{seccionId,subgrupo,mensaje,tipo,excluirUsuarioId\}\)/);
});

test('la matrícula en el curso activo avisa al entrar a la sección y al resolver Convocatoria', () => {
  assert.match(matricula, /esActual && a>=2027 && ingresoEnSeccion[\s\S]*?await avisarMatriculaEnSeccion\(db/);
  const resolver = matricula.slice(matricula.indexOf('router.post("/convocatoria/:id/resolver"'));
  assert.match(resolver, /esActual && anio>=2027[\s\S]*?await avisarMatriculaEnSeccion\(client/);
  assert.ok(resolver.indexOf('await avisarMatriculaEnSeccion(client') < resolver.indexOf('await client.query("COMMIT")'));
  assert.match(matricula, /pendienteConvocatoria && !convocatoria/);
});
