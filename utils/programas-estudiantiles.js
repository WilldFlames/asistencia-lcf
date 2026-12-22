const ANIO = 2027;
const META_MINUTOS = 30 * 60;
const CARGOS = ["presidente", "vicepresidente", "tesorero", "fiscal", "vocal_1", "vocal_2"];

async function prepararProgramasEstudiantiles(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS programas_equipo (
      anio INTEGER REFERENCES anios_lectivos(anio) ON DELETE RESTRICT,
      programa TEXT CHECK(programa IN ('elecciones','servicio')),
      usuario_id INTEGER REFERENCES usuarios(id) ON DELETE RESTRICT,
      coordinador BOOLEAN NOT NULL,
      asignado_por INTEGER NOT NULL REFERENCES usuarios(id),
      PRIMARY KEY(anio, programa, usuario_id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS programas_un_coordinador
      ON programas_equipo(anio, programa) WHERE coordinador;
    CREATE TABLE IF NOT EXISTS directivas_seccion (
      anio INTEGER REFERENCES anios_lectivos(anio) ON DELETE RESTRICT,
      seccion_id INTEGER REFERENCES secciones(id) ON DELETE RESTRICT,
      cargo TEXT CHECK(cargo IN ('presidente','vicepresidente','tesorero','fiscal','vocal_1','vocal_2')),
      estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE RESTRICT,
      registrado_por INTEGER NOT NULL REFERENCES usuarios(id),
      PRIMARY KEY(anio,seccion_id,cargo),
      UNIQUE(anio,seccion_id,estudiante_id)
    );
    CREATE TABLE IF NOT EXISTS tribunal_electoral (
      anio INTEGER REFERENCES anios_lectivos(anio) ON DELETE RESTRICT,
      cargo TEXT CHECK(cargo IN ('presidente','vicepresidente','tesorero','fiscal','vocal_1','vocal_2')),
      estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE RESTRICT,
      registrado_por INTEGER NOT NULL REFERENCES usuarios(id),
      PRIMARY KEY(anio,cargo),
      UNIQUE(anio,estudiante_id)
    );
    CREATE TABLE IF NOT EXISTS servicio_comunal_inicio (
      anio INTEGER PRIMARY KEY REFERENCES anios_lectivos(anio) ON DELETE RESTRICT,
      iniciado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
      iniciado_por INTEGER NOT NULL REFERENCES usuarios(id)
    );
    CREATE TABLE IF NOT EXISTS servicio_comunal_grupos (
      id SERIAL PRIMARY KEY,
      anio INTEGER NOT NULL REFERENCES anios_lectivos(anio) ON DELETE RESTRICT,
      objetivo TEXT NOT NULL,
      tutor_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
      creado_por INTEGER NOT NULL REFERENCES usuarios(id),
      UNIQUE(id,anio)
    );
    CREATE TABLE IF NOT EXISTS servicio_comunal_integrantes (
      grupo_id INTEGER,
      estudiante_id INTEGER REFERENCES estudiantes(id) ON DELETE RESTRICT,
      anio INTEGER NOT NULL,
      seccion_id INTEGER NOT NULL REFERENCES secciones(id) ON DELETE RESTRICT,
      cerrado_en TIMESTAMPTZ,
      cerrado_por INTEGER REFERENCES usuarios(id),
      PRIMARY KEY(grupo_id,estudiante_id),
      UNIQUE(anio,estudiante_id),
      FOREIGN KEY(grupo_id,anio) REFERENCES servicio_comunal_grupos(id,anio) ON DELETE RESTRICT
    );
    CREATE TABLE IF NOT EXISTS servicio_comunal_horas (
      grupo_id INTEGER,
      estudiante_id INTEGER,
      fecha DATE,
      minutos INTEGER NOT NULL CHECK(minutos BETWEEN 1 AND 1440),
      registrado_por INTEGER NOT NULL REFERENCES usuarios(id),
      PRIMARY KEY(grupo_id,estudiante_id,fecha),
      FOREIGN KEY(grupo_id,estudiante_id) REFERENCES servicio_comunal_integrantes(grupo_id,estudiante_id) ON DELETE RESTRICT
    )
  `);
}

async function programasActivos(db) {
  const r = await db.query("SELECT 1 FROM anios_lectivos WHERE anio=$1 AND estado='activo'", [ANIO]);
  return r.rowCount > 0;
}

async function servicioFamilia(db, estudianteId) {
  const r = await db.query(`SELECT i.grupo_id,i.cerrado_en
    FROM servicio_comunal_integrantes i
    JOIN servicio_comunal_inicio si ON si.anio=i.anio
    JOIN anios_lectivos al ON al.anio=i.anio AND al.estado='activo'
    WHERE i.anio=$1 AND i.estudiante_id=$2`, [ANIO,estudianteId]);
  if (!r.rows.length) return { disponible:false };
  const {grupo_id, cerrado_en} = r.rows[0];
  const h = await db.query(`SELECT fecha::text,minutos FROM servicio_comunal_horas
    WHERE grupo_id=$1 AND estudiante_id=$2 ORDER BY fecha DESC`, [grupo_id,estudianteId]);
  const minutos = h.rows.reduce((total, registro) => total + registro.minutos, 0);
  return { disponible:true, minutos, restantes:Math.max(0, META_MINUTOS - minutos), cerrado:!!cerrado_en, registros:h.rows };
}

module.exports = { ANIO, META_MINUTOS, CARGOS, prepararProgramasEstudiantiles, programasActivos, servicioFamilia };
