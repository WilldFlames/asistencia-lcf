const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const frontend = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");

test("los seis documentos de matricula usan el generador PDF MEP", () => {
  const llamadasEsperadas = [
    'imprimirPDFMEP("FICHA DE MATRÍCULA 2027"',
    'imprimirPDFMEP(`DECLARACIÓN DE COMPROMISO DE MATRÍCULA · CURSO LECTIVO ${curso}`',
    'imprimirPDFMEP("AUTORIZACIÓN PARA EL USO DE IMAGEN"',
    'imprimirPDFMEP(`FORMULARIO PARA SOLICITUD DE BECA DE COMEDOR ${anio}`',
    'imprimirPDFMEP("SOLICITUD DE VALORACIÓN DE ADECUACIÓN CURRICULAR"',
    'imprimirPDFMEP(`BIENVENIDA Y HORARIO DE CLASES · CURSO LECTIVO ${anio}`',
  ];

  for (const llamada of llamadasEsperadas) {
    assert.ok(frontend.includes(llamada), `Falta migrar: ${llamada}`);
  }
});

test("la autorizacion de imagen esta disponible en el asistente", () => {
  assert.match(frontend, /Autorización de Uso de Imagen/);
  assert.match(frontend, /onclick="imprimirAutorizacionImagenFuera\(\)"/);
});

test("los modales no se cierran al hacer clic en el fondo", () => {
  assert.doesNotMatch(frontend, /if\s*\(\s*e\.target\s*===\s*o\s*\)\s*o\.classList\.remove\(["']show["']\)/);
  assert.match(frontend, /function cerrarModal\(id\)/);
});

test("el compromiso usa la fecha de firma de Costa Rica y Pago queda fuera de los documentos",()=>{
  const compromiso=frontend.split("async function imprimirCompromiso(){")[1].split("async function imprimirAutorizacionImagen(){")[0];
  assert.match(compromiso,/const fechaFirma=fmtF\(fechaHoyCR\(\)\)/);
  assert.match(compromiso,/Firmo conforme en el Liceo de Calle Fallas el <strong>\$\{fechaFirma\}/);
  assert.doesNotMatch(compromiso,/día ___|mes ___/);
  const documentos=frontend.slice(frontend.indexOf("async function imprimirFichaMatricula"),frontend.indexOf("async function finalizarMatricula"));
  assert.doesNotMatch(documentos,/mat-pago|\.pago\b/);
});
