const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const raiz = path.join(__dirname, "..");
const leer = archivo => fs.readFileSync(path.join(raiz, archivo), "utf8");
const db = leer("db.js");
const matricula = leer("routes/matricula.js");
const config = leer("routes/configAnio.js");
const horarios = leer("routes/horarios.js");
const admin = leer("routes/admin.js");
const frontend = leer("public/index.html");

test("la configuración académica está separada por curso lectivo", () => {
  for (const tabla of [
    "anios_lectivos", "cierres_anio", "secciones_anio",
    "seccion_guia_anio", "seccion_orientador_anio"
  ]) assert.match(db, new RegExp(`CREATE TABLE IF NOT EXISTS ${tabla}`));

  assert.match(db, /asignaciones_unique_anio/);
  assert.match(config, /JOIN secciones_anio/);
  assert.match(config, /LEFT JOIN seccion_guia_anio/);
  assert.match(config, /LEFT JOIN seccion_orientador_anio/);
});

test("el cambio de año es revisable, atómico e idempotente", () => {
  assert.match(matricula, /previsualizar-aplicar/);
  assert.match(matricula, /pg_advisory_xact_lock/);
  assert.match(matricula, /SELECT aplicado_at FROM cierres_anio/);
  assert.match(matricula, /INSERT INTO cierres_anio/);
  assert.match(matricula, /boletas_archivadas: boletasArchivadas/);
  assert.doesNotMatch(matricula, /DELETE FROM boletas_conducta/);
  assert.match(matricula, /WHERE COALESCE\(a\.anio,\$1\)=\$1/);
  assert.match(matricula, /UPDATE anios_lectivos SET estado='cerrado'/);
  assert.match(matricula, /UPDATE anios_lectivos SET estado='activo'/);
});

test("los horarios y sus asignaciones validan sección y año", () => {
  assert.match(horarios, /a\.anio = \$2/);
  assert.match(horarios, /seccion_id=\$2 AND anio=\$3/);
  assert.match(horarios, /seccion_guia_anio/);
});

test("solo administración puede ver asignaciones, secciones y horarios futuros", () => {
  assert.match(horarios, /async function anioVisiblePara/);
  assert.match(horarios, /req\.session\?\.usuario\?\.rol==='admin'/);
  assert.match(admin, /req\.session\?\.usuario\?\.rol === 'admin' && solicitado/);
  assert.match(frontend, /anioInput\.disabled = !esAdminH/);
  assert.match(frontend, /Los profesores, guías y[\s\S]*curso lectivo activo/);
});

test("el frontend usa el año activo y el calendario configurado", () => {
  assert.match(frontend, /ANIO_LECTIVO_ACTIVO/);
  assert.match(frontend, /CALENDARIO_LECTIVO/);
  assert.match(frontend, /config-anio\/vigente/);
  assert.match(frontend, /previsualizar-aplicar/);
  assert.match(frontend, /rangoPeriodoFrontend/);
  assert.doesNotMatch(frontend, /Fechas Clave 2026/);
});

test("todos los bloques JavaScript del HTML conservan sintaxis válida", () => {
  const bloques = [...frontend.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
    .map(m => m[1]).filter(codigo => codigo.trim());
  // La aplicación mantiene un único bloque principal; las etiquetas <script>
  // adicionales visibles en el texto pertenecen a plantillas de impresión.
  assert.ok(bloques.length >= 1);
  bloques.forEach((codigo, i) => assert.doesNotThrow(
    () => new vm.Script(codigo, { filename: `index-inline-${i + 1}.js` })
  ));
});

test("el cierre conserva los datos académicos por año y activa solo las becas del destino", () => {
  const calificaciones = leer("routes/calificaciones.js");
  const comedor = leer("routes/comedor.js");

  assert.match(db, /ALTER TABLE evaluaciones ADD COLUMN IF NOT EXISTS anio INTEGER/);
  assert.match(db, /ALTER TABLE periodos_cerrados ADD COLUMN IF NOT EXISTS anio INTEGER/);
  assert.match(calificaciones, /e\.periodo\s*= \$5 AND e\.anio=\$6/);
  assert.match(calificaciones, /AND periodo=\$5 AND anio=\$6 AND reabierto_en IS NULL/);
  assert.match(matricula, /archivarConductaDetallada\(client,\{anio:anioAnt\}\)/);
  assert.match(matricula, /SELECT DISTINCT fi\.usuario_id,'adecuacion', \$1, \$2::int/);
  assert.match(matricula, /WHERE b\.estudiante_id=e\.id AND b\.anio=\$1 AND b\.estado='aprobado'/);
  assert.match(comedor, /b\.estudiante_id=e\.id AND b\.anio=\$2/);
  assert.match(comedor, /COUNT\(\*\) FILTER \(WHERE ca\.tipo='becado'\)/);
});

test("las listas renuevan el catálogo de secciones de una sesión abierta", async () => {
  const codigo = frontend.match(/async function cargarFiltroSeccionesEstudiantes\(\)\{[\s\S]*?\n\}/)[0];
  const filtro = { id: "filtro-seccion-est", value: "1", opciones: ["1"] };
  const contexto = {
    allSecciones: [{ id: 1 }],
    document: { getElementById: () => filtro },
    api: async url => {
      assert.equal(url, "/api/admin/secciones");
      return [{ id: 2 }];
    },
    poblarSel: () => {
      filtro.opciones = contexto.allSecciones.map(seccion => String(seccion.id));
      filtro.value = "";
    },
    tieneAlgunRol: () => false
  };

  const recargar = vm.runInNewContext(`(${codigo})`, contexto);
  await recargar();
  assert.deepEqual(filtro.opciones, ["2"]);
  assert.equal(filtro.value, "");
  filtro.value = "2";
  await recargar();
  assert.equal(filtro.value, "2");
  assert.match(frontend, /abrirFormatosListaEstudiantes\(\)\{\s*await cargarFiltroSeccionesEstudiantes\(\)/);
});

test("el cierre de sétimo a noveno completa las letras faltantes antes de aplicar la sección", () => {
  const inicio = matricula.indexOf("Completar subgrupos de matrículas antiguas");
  const fin = matricula.indexOf("const apl = await client.query", inicio);
  assert.ok(inicio >= 0 && fin > inicio);
  const bloque = matricula.slice(inicio, fin);
  assert.match(bloque, /s\.nivel BETWEEN 7 AND 9/);
  assert.match(bloque, /ELSE UPPER\(BTRIM\(e\.subgrupo\)\)/);
  assert.match(bloque, /m\.subgrupo IS NULL OR m\.subgrupo NOT IN \('A','B'\)/);
  assert.match(bloque, /balancearSubgrupos\(client,false,m\.seccion_id,m\.estudiante_id,anio\)/);
  assert.match(matricula.slice(fin), /WHEN m\.subgrupo IN \('A','B'\) THEN m\.subgrupo/);
});
