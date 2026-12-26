require("dotenv").config();
const { Pool } = require("pg");

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : false,
});

const MATERIAS_DEFAULT = [
  "Español","Estudios Sociales","Matemática","Ciencias","Cívica",
  "Inglés","Francés","Artes Industriales","Artes Plásticas","Música","Informática Educativa",
  "Ética y Valores","Guía","Orientación","Educación Física","Educación para el Hogar",
  "Biología","Física Matemática","Química","Filosofía","Psicología",
  "Educación para la Paz","Fortalecimiento Matemático"
];

async function initDB() {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS usuarios (
        id               SERIAL PRIMARY KEY,
        cedula           TEXT UNIQUE NOT NULL,
        nombre           TEXT NOT NULL,
        primer_apellido  TEXT NOT NULL,
        segundo_apellido TEXT NOT NULL,
        email            TEXT,
        password_hash    TEXT NOT NULL,
        rol              TEXT NOT NULL CHECK(rol IN ('admin','auxiliar','orientador','profesor_guia','profesor','cocinera')),
        primer_login     BOOLEAN DEFAULT true,
        activo           BOOLEAN DEFAULT true,
        created_at       TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS secciones (
        id     SERIAL PRIMARY KEY,
        nombre TEXT UNIQUE NOT NULL,
        nivel  INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS materias (
        id     SERIAL PRIMARY KEY,
        nombre TEXT UNIQUE NOT NULL
      );

      CREATE TABLE IF NOT EXISTS asignaciones (
        id               SERIAL PRIMARY KEY,
        profesor_id      INTEGER REFERENCES usuarios(id) ON DELETE CASCADE,
        seccion_id       INTEGER REFERENCES secciones(id) ON DELETE CASCADE,
        materia_id       INTEGER REFERENCES materias(id) ON DELETE CASCADE,
        lecciones_semana INTEGER DEFAULT 4,
        UNIQUE(profesor_id, seccion_id, materia_id)
      );

      CREATE TABLE IF NOT EXISTS seccion_guia (
        seccion_id  INTEGER PRIMARY KEY REFERENCES secciones(id) ON DELETE CASCADE,
        profesor_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS seccion_orientador (
        id            SERIAL PRIMARY KEY,
        seccion_id    INTEGER REFERENCES secciones(id) ON DELETE CASCADE,
        orientador_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        UNIQUE(seccion_id, orientador_id)
      );

      CREATE TABLE IF NOT EXISTS estudiantes (
        id               SERIAL PRIMARY KEY,
        cedula           TEXT UNIQUE NOT NULL,
        nombre           TEXT NOT NULL,
        primer_apellido  TEXT NOT NULL,
        segundo_apellido TEXT NOT NULL,
        fecha_nacimiento DATE,
        seccion_id       INTEGER REFERENCES secciones(id) ON DELETE SET NULL,
        activo           BOOLEAN DEFAULT true,
        created_at       TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS encargados (
        id               SERIAL PRIMARY KEY,
        estudiante_id    INTEGER REFERENCES estudiantes(id) ON DELETE CASCADE,
        cedula           TEXT DEFAULT '',
        nombre           TEXT NOT NULL,
        primer_apellido  TEXT NOT NULL,
        segundo_apellido TEXT DEFAULT '',
        parentesco       TEXT DEFAULT '',
        telefono         TEXT DEFAULT '',
        celular          TEXT DEFAULT '',
        telefono_trabajo TEXT DEFAULT '',
        lugar_trabajo    TEXT DEFAULT '',
        email            TEXT DEFAULT '',
        direccion        TEXT DEFAULT '',
        es_principal     BOOLEAN DEFAULT false,
        created_at       TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS sesiones_asistencia (
        id            SERIAL PRIMARY KEY,
        asignacion_id INTEGER REFERENCES asignaciones(id) ON DELETE CASCADE,
        fecha         DATE NOT NULL,
        lecciones     INTEGER NOT NULL DEFAULT 1,
        created_at    TIMESTAMP DEFAULT NOW(),
        UNIQUE(asignacion_id, fecha)
      );

      CREATE TABLE IF NOT EXISTS asistencia (
        id                SERIAL PRIMARY KEY,
        sesion_id         INTEGER REFERENCES sesiones_asistencia(id) ON DELETE CASCADE,
        estudiante_id     INTEGER REFERENCES estudiantes(id) ON DELETE CASCADE,
        estado            TEXT NOT NULL CHECK(estado IN ('P','A','T')),
        lecciones_ausentes INTEGER DEFAULT NULL,
        lecciones_tardias  INTEGER DEFAULT NULL,
        justificada       BOOLEAN DEFAULT false,
        motivo            TEXT DEFAULT '',
        UNIQUE(sesion_id, estudiante_id)
      );

      CREATE TABLE IF NOT EXISTS observaciones_diarias (
        id            SERIAL PRIMARY KEY,
        estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        usuario_id    INTEGER NOT NULL REFERENCES usuarios(id),
        fecha         DATE NOT NULL,
        observacion   TEXT NOT NULL,
        created_at    TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS infracciones (
        id          SERIAL PRIMARY KEY,
        tipo        TEXT NOT NULL CHECK(tipo IN ('muy_leve','leve','grave','muy_grave','gravisima')),
        puntos      INTEGER NOT NULL,
        descripcion TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS boletas_conducta (
        id               SERIAL PRIMARY KEY,
        estudiante_id    INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        infraccion_id    INTEGER NOT NULL REFERENCES infracciones(id),
        asignacion_id    INTEGER REFERENCES asignaciones(id) ON DELETE SET NULL,
        registrado_por   INTEGER NOT NULL REFERENCES usuarios(id),
        fecha            DATE NOT NULL,
        observacion      TEXT DEFAULT '',
        created_at       TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS informes (
        id              SERIAL PRIMARY KEY,
        remitente_id    INTEGER REFERENCES usuarios(id),
        destinatario_id INTEGER REFERENCES usuarios(id),
        estudiante_id   INTEGER REFERENCES estudiantes(id),
        conducta        TEXT DEFAULT '',
        participacion   TEXT DEFAULT '',
        trabajos        TEXT DEFAULT '',
        nota_estimada   TEXT DEFAULT '',
        recomendaciones TEXT DEFAULT '',
        observaciones   TEXT DEFAULT '',
        -- Campos de respuesta estructurada
        resp_asistencia       TEXT DEFAULT '',
        resp_trabajo_cotidiano TEXT DEFAULT '',
        resp_tareas           TEXT DEFAULT '',
        resp_examenes         TEXT DEFAULT '',
        resp_comportamiento   TEXT DEFAULT '',
        resp_observaciones    TEXT DEFAULT '',
        respuesta       TEXT DEFAULT '',
        respondido      BOOLEAN DEFAULT false,
        fecha_respuesta TIMESTAMP,
        leido           BOOLEAN DEFAULT false,
        created_at      TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS consecutivos (
        id              SERIAL PRIMARY KEY,
        tipo            TEXT NOT NULL CHECK(tipo IN ('oficio','circular','minuta','proceso','protocolo')),
        numero          INTEGER NOT NULL,
        solicitante_id  INTEGER NOT NULL REFERENCES usuarios(id),
        -- Campos comunes
        fecha           DATE NOT NULL DEFAULT CURRENT_DATE,
        -- Oficio
        destinatario    TEXT,
        motivo_oficio   TEXT,
        solicitado_por_cargo TEXT,
        -- Minuta
        estudiante_id   INTEGER REFERENCES estudiantes(id),
        solicitante_cargo TEXT,
        -- Proceso
        seccion_id      INTEGER REFERENCES secciones(id),
        motivo_proceso  TEXT,
        -- Protocolo
        digitado_por_cargo TEXT,
        tipo_protocolo  TEXT,
        -- Control
        eliminado       BOOLEAN DEFAULT false,
        justificacion_eliminacion TEXT,
        created_at      TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS comedor_asistencia (
        id             SERIAL PRIMARY KEY,
        estudiante_id  INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        fecha          DATE NOT NULL,
        tipo           TEXT DEFAULT 'regular',  -- becado / regular
        registrado_por INTEGER REFERENCES usuarios(id),
        created_at     TIMESTAMP DEFAULT NOW(),
        UNIQUE(estudiante_id, fecha)
      );

      CREATE TABLE IF NOT EXISTS comedor_comite (
        id          SERIAL PRIMARY KEY,
        usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        created_at  TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS expediente_historico (
        id               SERIAL PRIMARY KEY,
        estudiante_id    INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        anio             INTEGER NOT NULL,
        seccion_nombre   TEXT DEFAULT '',
        nivel            INTEGER DEFAULT NULL,
        encargados_snap  JSONB DEFAULT '[]',
        archivado_por    INTEGER REFERENCES usuarios(id),
        created_at       TIMESTAMP DEFAULT NOW(),
        UNIQUE(estudiante_id, anio)
      );

      CREATE TABLE IF NOT EXISTS matricula (
        id               SERIAL PRIMARY KEY,
        estudiante_id    INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        anio             INTEGER NOT NULL,
        seccion_id       INTEGER REFERENCES secciones(id) ON DELETE SET NULL,
        seccion_nombre   TEXT DEFAULT '',
        num_boleta       TEXT DEFAULT '',
        confirmado_por   INTEGER REFERENCES usuarios(id),
        observaciones    TEXT DEFAULT '',
        convocatoria     BOOLEAN DEFAULT false,
        convocatoria_estado TEXT DEFAULT NULL,
        nivel_solicitado INTEGER DEFAULT NULL,
        nivel_origen     INTEGER DEFAULT NULL,
        convocatoria_resuelta_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        convocatoria_resuelta_at TIMESTAMP DEFAULT NULL,
        created_at       TIMESTAMP DEFAULT NOW(),
        UNIQUE(estudiante_id, anio)
      );

      CREATE TABLE IF NOT EXISTS notificaciones (
        id         SERIAL PRIMARY KEY,
        usuario_id INTEGER REFERENCES usuarios(id) ON DELETE CASCADE,
        tipo       TEXT NOT NULL,
        mensaje    TEXT NOT NULL,
        leida      BOOLEAN DEFAULT false,
        created_at TIMESTAMP DEFAULT NOW()
      );
    `);

    // ── MIGRACIONES ────────────────────────────────────────────────────────────
    await client.query(`ALTER TABLE asistencia ADD COLUMN IF NOT EXISTS lecciones_ausentes INTEGER DEFAULT NULL`);
    // lecciones_tardias: cantidad de lecciones en que el estudiante llegó tarde.
    // Aplica solo cuando estado='T'. NULL para P y A. Para T sin valor explícito = 1 (comportamiento histórico).
    // Regla MEP: 2 tardías = 1 ausencia (se aplica en reportes y cálculos derivados).
    await client.query(`ALTER TABLE asistencia ADD COLUMN IF NOT EXISTS lecciones_tardias INTEGER DEFAULT NULL`);

    // boletas_conducta.usuario_apoyo_id: cuando la boleta no se atribuye a una
    // materia (asignacion_id NULL), permite asociarla a un orientador, auxiliar
    // o administrativo. El frontend muestra estos como "personal de apoyo".
    await client.query(`ALTER TABLE boletas_conducta ADD COLUMN IF NOT EXISTS usuario_apoyo_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL`);

    // ── MODO SIMPLIFICADO (DOS NIVELES + PERIODOS) ───────────────────────────
    // Una asignación se considera "simplificada" si:
    //   - La materia está marcada como simplificada (afecta a TODOS los profes
    //     que dan esa materia, en todos los periodos), O
    //   - Esa asignación específica está marcada Y el periodo actual está en
    //     la lista de periodos simplificados de la asignación.
    //
    // Caso de uso: Ética y Valores siempre va simplificada → marcamos la
    // MATERIA. Otra materia donde el sistema arrancó tarde → marcamos la
    // ASIGNACIÓN con ['I Período'] solamente; en II Período se usa normal.
    await client.query(`ALTER TABLE materias ADD COLUMN IF NOT EXISTS modo_simplificado BOOLEAN DEFAULT false`);
    await client.query(`ALTER TABLE asignaciones ADD COLUMN IF NOT EXISTS modo_simplificado BOOLEAN DEFAULT false`);
    // Lista de periodos donde aplica el modo simplificado de la asignación.
    // Por defecto vacío. Valores válidos: 'I Período', 'II Período', 'III Período'.
    await client.query(`ALTER TABLE asignaciones ADD COLUMN IF NOT EXISTS simplificado_periodos TEXT[] DEFAULT ARRAY[]::TEXT[]`);

    // Tabla donde se guardan los porcentajes por rubro de estudiantes en
    // asignaciones simplificadas. Una fila por (estudiante, asignación, periodo).
    // Valores 0-100. NULL si el profe aún no calificó ese rubro.
    await client.query(`
      CREATE TABLE IF NOT EXISTS calificaciones_simplificadas (
        id              SERIAL PRIMARY KEY,
        asignacion_id   INTEGER NOT NULL REFERENCES asignaciones(id) ON DELETE CASCADE,
        estudiante_id   INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        periodo         TEXT NOT NULL,
        pct_cotidiano   NUMERIC(5,2),
        pct_tareas      NUMERIC(5,2),
        pct_pruebas     NUMERIC(5,2),
        pct_proyectos   NUMERIC(5,2),
        observaciones   TEXT DEFAULT '',
        registrado_por  INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        updated_at      TIMESTAMP DEFAULT NOW(),
        UNIQUE(asignacion_id, estudiante_id, periodo)
      )
    `);

    // ── CARTAS DE AUSENTISMO ─────────────────────────────────────────────────
    // Registro histórico de las cartas que entrega el profesorado al encargado.
    // Snapshot de los datos en el momento de emisión (cantidad de ausencias y %)
    // para que el registro sea auditable aunque cambien después.
    await client.query(`
      CREATE TABLE IF NOT EXISTS cartas_ausentismo (
        id                  SERIAL PRIMARY KEY,
        estudiante_id       INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        asignacion_id       INTEGER REFERENCES asignaciones(id) ON DELETE SET NULL,
        emitida_por         INTEGER NOT NULL REFERENCES usuarios(id),
        fecha               DATE NOT NULL DEFAULT CURRENT_DATE,
        periodo             TEXT NOT NULL,
        materia             TEXT NOT NULL,
        ausencias           INTEGER NOT NULL DEFAULT 0,
        total_lecciones     INTEGER NOT NULL DEFAULT 0,
        porcentaje          NUMERIC(5,2) NOT NULL DEFAULT 0,
        observaciones       TEXT DEFAULT '',
        created_at          TIMESTAMP DEFAULT NOW()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_cartas_ausentismo_est ON cartas_ausentismo(estudiante_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_cartas_ausentismo_emit ON cartas_ausentismo(emitida_por)`);

    // notificaciones.referencia_id: enlaza la notificación con la entidad referida (ej. boleta).
    // Permite que al hacer click en la notificación, el sistema pueda navegar al objeto.
    // Antes el código intentaba insertar este campo pero la columna no existía → INSERT
    // fallaba silenciosamente (catch en el caller) y el guía nunca recibía notificaciones
    // de boletas automáticas.
    await client.query(`ALTER TABLE notificaciones ADD COLUMN IF NOT EXISTS referencia_id INTEGER DEFAULT NULL`);
    await client.query(`ALTER TABLE informes ADD COLUMN IF NOT EXISTS resp_asistencia TEXT DEFAULT ''`);
    await client.query(`ALTER TABLE informes ADD COLUMN IF NOT EXISTS resp_trabajo_cotidiano TEXT DEFAULT ''`);
    await client.query(`ALTER TABLE informes ADD COLUMN IF NOT EXISTS resp_tareas TEXT DEFAULT ''`);
    await client.query(`ALTER TABLE informes ADD COLUMN IF NOT EXISTS resp_examenes TEXT DEFAULT ''`);
    await client.query(`ALTER TABLE informes ADD COLUMN IF NOT EXISTS resp_comportamiento TEXT DEFAULT ''`);
    await client.query(`ALTER TABLE informes ADD COLUMN IF NOT EXISTS resp_observaciones TEXT DEFAULT ''`);
    await client.query(`ALTER TABLE informes ADD COLUMN IF NOT EXISTS resumen_academico JSONB DEFAULT '[]'::jsonb`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS justificacion_cambio_seccion TEXT DEFAULT NULL`);
    await client.query(`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS primer_login BOOLEAN DEFAULT true`);
    // Baja segura del personal: la cuenta desaparece de la gestión diaria,
    // pero sus referencias históricas se conservan para no romper documentos.
    await client.query(`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS eliminado BOOLEAN NOT NULL DEFAULT false`);
    await client.query(`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS eliminado_at TIMESTAMP DEFAULT NULL`);
    await client.query(`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS eliminado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS subgrupo TEXT DEFAULT NULL`);
    await client.query(`ALTER TABLE asignaciones ADD COLUMN IF NOT EXISTS subgrupo TEXT DEFAULT NULL`);
    // Marca de vigencia: cuando arranca un año nuevo (Aplicar Matrículas),
    // las asignaciones del año anterior pasan a activa=false. Las nuevas
    // se crean con activa=true. El historial no se borra.
    await client.query(`ALTER TABLE asignaciones ADD COLUMN IF NOT EXISTS activa BOOLEAN DEFAULT true`);
    await client.query(`ALTER TABLE asignaciones ADD COLUMN IF NOT EXISTS anio INTEGER DEFAULT NULL`);

    // ── EXPEDIENTE ACADÉMICO: resumen histórico por año ──────────────────
    // Se llena al presionar "Aplicar Matrículas" del año siguiente. Guarda un
    // resumen compacto por estudiante × año × período × materia (nota + faltas).
    // Los datos crudos (sesiones_asistencia, asistencia, evaluaciones, notas)
    // se BORRAN después de guardar aquí. Solo auxiliares/admin lo consultan.
    await client.query(`
      CREATE TABLE IF NOT EXISTS expediente_academico (
        id             SERIAL PRIMARY KEY,
        estudiante_id  INTEGER REFERENCES estudiantes(id) ON DELETE CASCADE,
        anio           INTEGER NOT NULL,
        periodo        TEXT NOT NULL,
        seccion_nombre TEXT,
        materia_nombre TEXT NOT NULL,
        profesor_nombre TEXT,
        nota_cotidiano NUMERIC,
        nota_tareas    NUMERIC,
        nota_pruebas   NUMERIC,
        nota_proyecto  NUMERIC,
        nota_asistencia NUMERIC,
        nota_total     NUMERIC,
        ausencias      INTEGER DEFAULT 0,
        ausencias_just INTEGER DEFAULT 0,
        tardias        INTEGER DEFAULT 0,
        conducta_nota  NUMERIC,
        created_at     TIMESTAMP DEFAULT NOW(),
        UNIQUE(estudiante_id, anio, periodo, materia_nombre)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_exp_acad_estudiante ON expediente_academico(estudiante_id, anio)`);

    // Archivo parcial creado cuando una persona estudiante cambia de sección
    // durante el curso. Solo conserva las asignaturas cuyo docente cambia;
    // el estudiante permanece activo y su expediente de retiro no se altera.
    await client.query(`
      CREATE TABLE IF NOT EXISTS expediente_traslados (
        id                    BIGSERIAL PRIMARY KEY,
        estudiante_id         INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        anio                  INTEGER NOT NULL,
        fecha                 DATE NOT NULL DEFAULT CURRENT_DATE,
        seccion_origen_id     INTEGER REFERENCES secciones(id) ON DELETE SET NULL,
        seccion_origen_nombre TEXT NOT NULL DEFAULT '',
        seccion_destino_id    INTEGER REFERENCES secciones(id) ON DELETE SET NULL,
        seccion_destino_nombre TEXT NOT NULL DEFAULT '',
        justificacion         TEXT DEFAULT '',
        materias_cambiadas    TEXT DEFAULT '',
        realizado_por         INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        created_at            TIMESTAMP DEFAULT NOW()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_exp_traslados_estudiante
      ON expediente_traslados(estudiante_id,anio,fecha)`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS expediente_traslado_academico (
        id                    BIGSERIAL PRIMARY KEY,
        traslado_id           BIGINT NOT NULL REFERENCES expediente_traslados(id) ON DELETE CASCADE,
        periodo               TEXT NOT NULL,
        materia_id            INTEGER REFERENCES materias(id) ON DELETE SET NULL,
        materia_nombre        TEXT NOT NULL,
        profesor_origen_id    INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        profesor_origen_nombre TEXT,
        profesor_destino_id   INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        profesor_destino_nombre TEXT,
        nota_cotidiano        NUMERIC,
        nota_tareas           NUMERIC,
        nota_pruebas          NUMERIC,
        nota_proyecto         NUMERIC,
        nota_asistencia       NUMERIC,
        nota_total            NUMERIC,
        ausencias             INTEGER DEFAULT 0,
        ausencias_just        INTEGER DEFAULT 0,
        tardias               INTEGER DEFAULT 0,
        created_at            TIMESTAMP DEFAULT NOW(),
        UNIQUE(traslado_id,periodo,materia_nombre)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_exp_traslado_acad
      ON expediente_traslado_academico(traslado_id,materia_nombre,periodo)`);

    // Detalle histórico de conducta. Conserva cada boleta antes de que el
    // cierre anual limpie los datos operativos, de modo que el Archivo pueda
    // mostrar no solo la nota, sino también fecha, falta, puntos y responsables.
    await client.query(`
      CREATE TABLE IF NOT EXISTS expediente_conducta_detalle (
        id                      SERIAL PRIMARY KEY,
        estudiante_id           INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        boleta_origen_id         INTEGER NOT NULL,
        anio                    INTEGER NOT NULL,
        periodo                 TEXT NOT NULL,
        fecha                   DATE NOT NULL,
        infraccion_tipo         TEXT,
        puntos                  INTEGER NOT NULL DEFAULT 0,
        infraccion_descripcion  TEXT,
        observacion             TEXT,
        materia_nombre          TEXT,
        responsable_nombre      TEXT,
        registrado_por_nombre   TEXT,
        created_at              TIMESTAMP DEFAULT NOW(),
        UNIQUE(estudiante_id, boleta_origen_id)
      )
    `);
    await client.query(`ALTER TABLE expediente_conducta_detalle
      ADD COLUMN IF NOT EXISTS aplica_rebajo BOOLEAN NOT NULL DEFAULT true`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_exp_conducta_est ON expediente_conducta_detalle(estudiante_id, anio, periodo)`);
    await client.query(`ALTER TABLE encargados ADD COLUMN IF NOT EXISTS cedula TEXT DEFAULT ''`);
    await client.query(`ALTER TABLE encargados ADD COLUMN IF NOT EXISTS lugar_trabajo TEXT DEFAULT ''`);
    await client.query(`ALTER TABLE encargados ADD COLUMN IF NOT EXISTS telefono_trabajo TEXT DEFAULT ''`);
    await client.query(`ALTER TABLE encargados ALTER COLUMN es_principal SET DEFAULT false`);
    await client.query(`UPDATE encargados SET es_principal=false WHERE es_principal IS NULL`);
    // Cada estudiante conserva exactamente un principal entre sus encargados.
    // Si los datos antiguos tenÃ­an ninguno o varios, se prioriza el que ya
    // estaba marcado y, como desempate, el registro mÃ¡s antiguo.
    await client.query(`
      WITH ordenados AS (
        SELECT id,
          ROW_NUMBER() OVER (
            PARTITION BY estudiante_id
            ORDER BY CASE WHEN es_principal THEN 0 ELSE 1 END, id
          ) AS posicion
        FROM encargados
        WHERE estudiante_id IS NOT NULL
      )
      UPDATE encargados e
      SET es_principal=(o.posicion=1)
      FROM ordenados o
      WHERE e.id=o.id AND e.es_principal IS DISTINCT FROM (o.posicion=1)
    `);
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS encargados_un_principal_por_estudiante
      ON encargados(estudiante_id) WHERE es_principal=true
    `);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS foto_url TEXT DEFAULT NULL`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS archivado BOOLEAN DEFAULT false`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS fecha_archivo DATE DEFAULT NULL`);
    // Conserva la sección que tenía la persona al momento de archivarla. La
    // sección activa se limpia, pero el expediente debe seguir mostrándola.
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS seccion_archivo TEXT DEFAULT NULL`);
    // Auditoría del retiro: quién lo hizo, cuándo y con qué motivo
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS retirado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS fecha_retiro TIMESTAMP DEFAULT NULL`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS motivo_retiro TEXT DEFAULT NULL`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS motivo_archivo TEXT DEFAULT NULL`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS justificacion_archivo TEXT DEFAULT NULL`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS becado BOOLEAN DEFAULT false`);
    // Idioma y tecnología del estudiante (digitados por orientadora de 9° o en matrícula)
    // idioma: 'Inglés' | 'Francés' · tecnologia: 'Inglés Conversacional' | 'Diseño Publicitario'
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS idioma TEXT DEFAULT NULL`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS tecnologia TEXT DEFAULT NULL`);
    // Marca si el estudiante ya entregó la boleta (usada en Idioma/Tecnología y Matrícula)
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS boleta_entregada BOOLEAN DEFAULT false`);
    // Matrícula del año siguiente: sección futura + idioma/tecnología/subgrupo elegidos
    // (subgrupo: Inglés Conversacional = 'A' · Diseño Publicitario = 'B')
    await client.query(`ALTER TABLE matricula ADD COLUMN IF NOT EXISTS idioma TEXT DEFAULT NULL`);
    await client.query(`ALTER TABLE matricula ADD COLUMN IF NOT EXISTS tecnologia TEXT DEFAULT NULL`);
    await client.query(`ALTER TABLE matricula ADD COLUMN IF NOT EXISTS subgrupo TEXT DEFAULT NULL`);
    // Secciones exclusivas de un idioma POR AÑO (la sección de francés cambia:
    // 2026 → 10-3 y 11-3 · 2027 → 10-2 y 11-2). El sistema valida al asignar.
    await client.query(`
      CREATE TABLE IF NOT EXISTS secciones_idioma (
        id         SERIAL PRIMARY KEY,
        seccion_id INTEGER REFERENCES secciones(id) ON DELETE CASCADE,
        anio       INTEGER NOT NULL,
        idioma     TEXT NOT NULL,
        UNIQUE(seccion_id, anio)
      )
    `);
    // Config del A/B por sección y año — para pre-cargar el año nuevo:
    //   tec_b: qué tecnología B ofrece la sección (Diseño Publicitario o Matem/AMPROSA)
    //          (el A siempre es Inglés Conversacional). Solo aplica en 10° y 11°.
    //   taller_a / taller_b: qué taller cae en cada subgrupo en 7°-9°
    //          (Educación para el Hogar / Artes Industriales)
    await client.query(`
      CREATE TABLE IF NOT EXISTS secciones_config (
        id         SERIAL PRIMARY KEY,
        seccion_id INTEGER REFERENCES secciones(id) ON DELETE CASCADE,
        anio       INTEGER NOT NULL,
        tec_b      TEXT DEFAULT NULL,
        taller_a   TEXT DEFAULT NULL,
        taller_b   TEXT DEFAULT NULL,
        UNIQUE(seccion_id, anio)
      )
    `);
    // Ampliar constraint de rol para incluir todos los roles
    try {
      await client.query(`ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS usuarios_rol_check`);
      await client.query(`ALTER TABLE usuarios ADD CONSTRAINT usuarios_rol_check CHECK(rol IN ('admin','auxiliar','orientador','profesor_guia','profesor','cocinera','secretaria','administrativo','junta','seguridad','bibliotecologa'))`);
    } catch(e) { /* ya existe con los valores correctos */ }
    await client.query(`ALTER TABLE matricula ADD COLUMN IF NOT EXISTS num_boleta TEXT DEFAULT ''`);
    // ── PREMATRÍCULA ─────────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS prematricula (
        id SERIAL PRIMARY KEY,
        -- Datos del estudiante
        cedula TEXT NOT NULL,
        nombre TEXT NOT NULL,
        primer_apellido TEXT NOT NULL,
        segundo_apellido TEXT NOT NULL,
        fecha_nacimiento DATE,
        nacionalidad TEXT DEFAULT 'Costa Rica',
        centro_procedencia TEXT,
        -- Estado
        consecutivo_prematricula INTEGER,
        estado TEXT DEFAULT 'pendiente' CHECK(estado IN ('pendiente','prematriculado','matriculado','retirado')),
        -- Control
        registrado_por INTEGER REFERENCES usuarios(id),
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS prematricula_cedula_uq ON prematricula(cedula)`);
    await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS prematricula_consec_uq ON prematricula(consecutivo_prematricula) WHERE consecutivo_prematricula IS NOT NULL`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS prematricula_encargado (
        id SERIAL PRIMARY KEY,
        prematricula_id INTEGER NOT NULL REFERENCES prematricula(id) ON DELETE CASCADE,
        parentesco TEXT,
        cedula TEXT,
        nombre TEXT NOT NULL,
        primer_apellido TEXT NOT NULL,
        segundo_apellido TEXT,
        fecha_nacimiento DATE,
        nacionalidad TEXT DEFAULT 'Costa Rica',
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    // Columna telefono agregada después de la creación inicial (aditivo)
    await client.query(`ALTER TABLE prematricula_encargado ADD COLUMN IF NOT EXISTS telefono TEXT DEFAULT ''`);

    // ── MATRICULA (extiende estudiantes con campos 2027) ──────────────
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS sexo TEXT DEFAULT NULL`);
    await client.query(`ALTER TABLE asistencia ADD COLUMN IF NOT EXISTS escapado BOOLEAN DEFAULT FALSE`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS escapado BOOLEAN DEFAULT FALSE`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS boleta_escape_id INTEGER DEFAULT NULL`);
    await client.query(`ALTER TABLE asistencia ADD COLUMN IF NOT EXISTS boleta_ausencia_id INTEGER DEFAULT NULL`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS nacionalidad TEXT DEFAULT NULL`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS correo TEXT DEFAULT NULL`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS provincia TEXT DEFAULT NULL`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS canton TEXT DEFAULT NULL`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS distrito TEXT DEFAULT NULL`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS direccion_exacta TEXT DEFAULT NULL`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS habita_con TEXT DEFAULT NULL`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS habita_con_otro TEXT DEFAULT NULL`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS adecuacion TEXT DEFAULT 'ninguna' CHECK(adecuacion IN ('ninguna','significativa','no_significativa'))`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS tipo_ingreso TEXT DEFAULT 'regular' CHECK(tipo_ingreso IN ('regular','prematricula','nuevo'))`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS nivel_matricula INTEGER DEFAULT NULL`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS matricula_completada BOOLEAN DEFAULT false`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS institucion_procedencia TEXT DEFAULT NULL`);
    // Médico
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS enfermedad TEXT DEFAULT NULL`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS medicamento TEXT DEFAULT NULL`);
    await client.query(`ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS telefonos_emergencia TEXT DEFAULT NULL`);

    // ── SOLICITUD BECA COMEDOR (matrícula) ────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS solicitud_beca_comedor (
        id SERIAL PRIMARY KEY,
        estudiante_id INTEGER REFERENCES estudiantes(id),
        cedula_estudiante TEXT,
        -- Familia
        personas_hogar INTEGER,
        tipo_vivienda TEXT,
        vive_con TEXT,
        ingreso_mensual NUMERIC(12,2),
        recibe_avancemos BOOLEAN DEFAULT false,
        monto_avancemos NUMERIC(12,2),
        otros_ingresos TEXT,
        motivos TEXT,
        -- Análisis interno
        ingreso_percapita NUMERIC(12,2),
        clasificacion TEXT,
        resolucion TEXT DEFAULT 'pendiente',
        observaciones TEXT,
        -- Control
        registrado_por INTEGER REFERENCES usuarios(id),
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    await client.query(`ALTER TABLE solicitud_beca_comedor ADD COLUMN IF NOT EXISTS anio_destino INTEGER DEFAULT NULL`);
    await client.query(`ALTER TABLE solicitud_beca_comedor ADD COLUMN IF NOT EXISTS integrantes JSONB NOT NULL DEFAULT '[]'::jsonb`);
    await client.query(`UPDATE solicitud_beca_comedor SET anio_destino=2027 WHERE anio_destino IS NULL`);
    // Padrón anual: evita que una solicitud para 2027 modifique la beca
    // vigente de 2026 y permite preparar el comedor antes del cambio de año.
    await client.query(`CREATE TABLE IF NOT EXISTS becas_comedor_anio (
      estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
      anio INTEGER NOT NULL,
      estado TEXT NOT NULL DEFAULT 'pendiente' CHECK(estado IN ('pendiente','aprobado','rechazado')),
      solicitud_id INTEGER REFERENCES solicitud_beca_comedor(id) ON DELETE SET NULL,
      actualizado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      updated_at TIMESTAMP DEFAULT NOW(),
      PRIMARY KEY(estudiante_id,anio)
    )`);

    // ── SOLICITUD ADECUACIÓN CURRICULAR ──────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS solicitud_adecuacion (
        id SERIAL PRIMARY KEY,
        estudiante_id INTEGER REFERENCES estudiantes(id),
        motivo TEXT,
        antecedentes TEXT,
        registrado_por INTEGER REFERENCES usuarios(id),
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    // La solicitud digitada durante matrícula permanece como borrador hasta
    // que administración aplique el nuevo curso lectivo.
    await client.query(`ALTER TABLE solicitud_adecuacion ADD COLUMN IF NOT EXISTS tipo TEXT DEFAULT 'significativa'`);
    await client.query(`ALTER TABLE solicitud_adecuacion ADD COLUMN IF NOT EXISTS anio_destino INTEGER DEFAULT NULL`);
    await client.query(`ALTER TABLE solicitud_adecuacion ADD COLUMN IF NOT EXISTS estado TEXT DEFAULT 'guardada'`);
    await client.query(`ALTER TABLE solicitud_adecuacion ADD COLUMN IF NOT EXISTS solicitud_comite_id INTEGER DEFAULT NULL`);
    await client.query(`ALTER TABLE solicitud_adecuacion ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT NOW()`);
    await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS solicitud_adecuacion_matricula_vigente_uq
      ON solicitud_adecuacion(estudiante_id,anio_destino)
      WHERE estado IN ('guardada','enviada') AND anio_destino IS NOT NULL`);

    // ── COMITÉ DE MATRÍCULA (hasta 6 personas) ───────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS matricula_comite (
        id SERIAL PRIMARY KEY,
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);

    // Actualizar CHECK de prematricula.estado para incluir 'prematriculado'
    try {
      await client.query(`ALTER TABLE prematricula DROP CONSTRAINT IF EXISTS prematricula_estado_check`);
      await client.query(`ALTER TABLE prematricula ADD CONSTRAINT prematricula_estado_check
        CHECK(estado IN ('pendiente','prematriculado','matriculado','retirado'))`);
    } catch(e) {}

    // ── TABLA MEDIDAS ESTUDIANTILES ─────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS medidas_estudiantiles (
        id            SERIAL PRIMARY KEY,
        estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        tipo          TEXT NOT NULL CHECK(tipo IN ('precautoria','suspension','educacion_hibrida')),
        fecha_inicio  DATE NOT NULL,
        fecha_fin     DATE NOT NULL,
        observacion   TEXT DEFAULT '',
        creado_por    INTEGER REFERENCES usuarios(id),
        created_at    TIMESTAMP DEFAULT NOW()
      )
    `);
    await client.query(`ALTER TABLE medidas_estudiantiles ADD COLUMN IF NOT EXISTS activa BOOLEAN DEFAULT true`);
    await client.query(`ALTER TABLE medidas_estudiantiles ADD COLUMN IF NOT EXISTS encargado_id INTEGER REFERENCES encargados(id) ON DELETE SET NULL`);
    await client.query("CREATE INDEX IF NOT EXISTS idx_medidas_est ON medidas_estudiantiles(estudiante_id)");
    await client.query("CREATE INDEX IF NOT EXISTS idx_medidas_tipo ON medidas_estudiantiles(tipo)");
    await client.query("CREATE INDEX IF NOT EXISTS idx_medidas_fechas ON medidas_estudiantiles(fecha_inicio, fecha_fin)");

    // Limpiar estudiantes duplicados (misma cédula en misma sección)
    // Mantiene el más reciente, desactiva los anteriores
    try {
      await client.query(`
        UPDATE estudiantes SET activo=false
        WHERE id IN (
          SELECT id FROM (
            SELECT id,
              ROW_NUMBER() OVER (PARTITION BY cedula, seccion_id ORDER BY id DESC) AS rn
            FROM estudiantes
            WHERE activo=true AND seccion_id IS NOT NULL
          ) sub
          WHERE rn > 1
        )
      `);
    } catch(e) { console.log('Dedup migration:', e.message); }

    // Migrar constraint UNIQUE de consecutivos a índice parcial (solo activos)
    // Esto permite reusar números eliminados
    try {
      await client.query(`ALTER TABLE consecutivos DROP CONSTRAINT IF EXISTS consecutivos_tipo_numero_key`);
    } catch(e) {}
    // Circular usa una serie propia y los mismos campos administrativos del
    // oficio. Reinstalar el CHECK permite actualizar bases ya desplegadas.
    await client.query(`ALTER TABLE consecutivos DROP CONSTRAINT IF EXISTS consecutivos_tipo_check`);
    await client.query(`ALTER TABLE consecutivos ADD CONSTRAINT consecutivos_tipo_check
      CHECK(tipo IN ('oficio','circular','minuta','proceso','protocolo'))`);
    // Columnas faltantes en encargados (usadas en matrícula)
    await client.query(`ALTER TABLE encargados ADD COLUMN IF NOT EXISTS nacionalidad TEXT DEFAULT NULL`);
    await client.query(`ALTER TABLE encargados ADD COLUMN IF NOT EXISTS profesion TEXT DEFAULT NULL`);

    // Retirar las restricciones antiguas de asignaciones. No se vuelven a
    // crear aquí porque todavía no contemplaban curso lectivo y podían hacer
    // fallar un reinicio después de preparar asignaciones del año siguiente.
    // Más abajo se instala la clave definitiva: subgrupo + período + año.
    await client.query(`ALTER TABLE asignaciones DROP CONSTRAINT IF EXISTS asignaciones_profesor_id_seccion_id_materia_id_key`);
    await client.query(`ALTER TABLE asignaciones DROP CONSTRAINT IF EXISTS asignaciones_unique_subgrupo`);
    await client.query(`ALTER TABLE asignaciones DROP CONSTRAINT IF EXISTS asignaciones_unique_periodo`);

    // ── PERÍODO LECTIVO en asignaciones ─────────────────────────────────────
    // Permite tener dos asignaciones distintas para el mismo profesor/sección/materia,
    // una por cada período. Las asistencias e historial del I Período quedan
    // preservadas en su asignación original.
    // Default 'I Período' para todas las existentes (que se crearon antes de esta migración).
    await client.query(`ALTER TABLE asignaciones ADD COLUMN IF NOT EXISTS periodo TEXT DEFAULT 'I Período'`);
    await client.query(`UPDATE asignaciones SET periodo='I Período' WHERE periodo IS NULL`);
    // La restricción nueva por período+año se crea después de inicializar
    // anios_lectivos y normalizar las filas heredadas.

    // ── REGISTRO DE INTERCAMBIOS Hogar↔Industriales ─────────────────────────
    // Audita cada vez que se ejecuta el intercambio en II Período, para poder
    // revertir o consultar después.
    await client.query(`
      CREATE TABLE IF NOT EXISTS intercambios_periodo (
        id            SERIAL PRIMARY KEY,
        nivel         INTEGER NOT NULL,
        seccion_id    INTEGER NOT NULL REFERENCES secciones(id),
        asig_hogar_i  INTEGER REFERENCES asignaciones(id) ON DELETE SET NULL,
        asig_indus_i  INTEGER REFERENCES asignaciones(id) ON DELETE SET NULL,
        asig_hogar_ii INTEGER REFERENCES asignaciones(id) ON DELETE SET NULL,
        asig_indus_ii INTEGER REFERENCES asignaciones(id) ON DELETE SET NULL,
        ejecutado_por INTEGER REFERENCES usuarios(id),
        revertido     BOOLEAN DEFAULT false,
        created_at    TIMESTAMP DEFAULT NOW()
      )
    `);

    // Tabla genérica de flags / configuración del sistema (clave-valor).
    // Usada por procesos de migración únicos (ej: re-compresión de fotos)
    // para evitar correrlos dos veces.
    await client.query(`
      CREATE TABLE IF NOT EXISTS sistema_flags (
        codigo     TEXT PRIMARY KEY,
        valor      TEXT,
        creado_en  TIMESTAMP DEFAULT NOW()
      )
    `);

    // ── CURSOS LECTIVOS Y CAMBIO DE AÑO SEGURO ──────────────────────
    // El año activo ya no depende del reloj del servidor. Esto permite cerrar
    // 2026 y activar 2027 incluso si el trámite se hace en enero.
    await client.query(`
      CREATE TABLE IF NOT EXISTS anios_lectivos (
        anio               INTEGER PRIMARY KEY,
        estado             TEXT NOT NULL DEFAULT 'preparacion'
                           CHECK(estado IN ('preparacion','activo','cerrado')),
        periodo_i_inicio   DATE,
        periodo_i_fin      DATE,
        periodo_ii_inicio  DATE,
        periodo_ii_fin     DATE,
        aplicado_at        TIMESTAMP,
        aplicado_por       INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        created_at         TIMESTAMP DEFAULT NOW(),
        updated_at         TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS cierres_anio (
        anio_destino INTEGER PRIMARY KEY,
        anio_origen  INTEGER NOT NULL,
        aplicado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        aplicado_at TIMESTAMP DEFAULT NOW(),
        resumen JSONB DEFAULT '{}'::jsonb
      );

      CREATE TABLE IF NOT EXISTS secciones_anio (
        seccion_id INTEGER NOT NULL REFERENCES secciones(id) ON DELETE CASCADE,
        anio       INTEGER NOT NULL REFERENCES anios_lectivos(anio) ON DELETE CASCADE,
        activa     BOOLEAN NOT NULL DEFAULT true,
        PRIMARY KEY(seccion_id, anio)
      );

      CREATE TABLE IF NOT EXISTS seccion_guia_anio (
        seccion_id INTEGER NOT NULL REFERENCES secciones(id) ON DELETE CASCADE,
        anio       INTEGER NOT NULL REFERENCES anios_lectivos(anio) ON DELETE CASCADE,
        profesor_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        PRIMARY KEY(seccion_id, anio)
      );

      CREATE TABLE IF NOT EXISTS seccion_orientador_anio (
        seccion_id INTEGER NOT NULL REFERENCES secciones(id) ON DELETE CASCADE,
        anio       INTEGER NOT NULL REFERENCES anios_lectivos(anio) ON DELETE CASCADE,
        orientador_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        PRIMARY KEY(seccion_id, anio)
      );

      CREATE TABLE IF NOT EXISTS restricciones_matricula (
        id               SERIAL PRIMARY KEY,
        anio             INTEGER NOT NULL REFERENCES anios_lectivos(anio) ON DELETE CASCADE,
        estudiante_a_id  INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        estudiante_b_id  INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        motivo           TEXT NOT NULL,
        activa           BOOLEAN NOT NULL DEFAULT true,
        creada_por       INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        creada_at        TIMESTAMP DEFAULT NOW(),
        eliminada_por    INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        eliminada_at     TIMESTAMP,
        CHECK (estudiante_a_id < estudiante_b_id),
        UNIQUE (anio, estudiante_a_id, estudiante_b_id)
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_restricciones_matricula_anio
      ON restricciones_matricula(anio, activa)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_restricciones_matricula_est_a
      ON restricciones_matricula(estudiante_a_id, anio) WHERE activa=true`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_restricciones_matricula_est_b
      ON restricciones_matricula(estudiante_b_id, anio) WHERE activa=true`);

    // Aprobación excepcional para compartir sección. La restricción original
    // permanece activa y la autorización queda limitada a año/sección/alumno.
    await client.query(`
      CREATE TABLE IF NOT EXISTS excepciones_restriccion_matricula (
        id BIGSERIAL PRIMARY KEY,
        anio INTEGER NOT NULL REFERENCES anios_lectivos(anio) ON DELETE CASCADE,
        estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        seccion_id INTEGER NOT NULL REFERENCES secciones(id) ON DELETE CASCADE,
        restriccion_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
        motivo_solicitud TEXT NOT NULL,
        estado TEXT NOT NULL DEFAULT 'pendiente'
          CHECK (estado IN ('pendiente','aprobada','rechazada','cancelada')),
        solicitada_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        solicitada_at TIMESTAMP NOT NULL DEFAULT NOW(),
        resuelta_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        resuelta_at TIMESTAMP,
        respuesta TEXT DEFAULT ''
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_excepcion_restriccion_busqueda
      ON excepciones_restriccion_matricula(anio,estudiante_id,seccion_id,estado)`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS bloqueos_matricula (
        id SERIAL PRIMARY KEY,
        anio INTEGER NOT NULL REFERENCES anios_lectivos(anio) ON DELETE CASCADE,
        estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        motivo TEXT NOT NULL,
        activo BOOLEAN NOT NULL DEFAULT true,
        creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        creado_at TIMESTAMP DEFAULT NOW(),
        autorizado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        autorizado_at TIMESTAMP,
        autorizacion_nota TEXT,
        levantado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        levantado_at TIMESTAMP,
        UNIQUE (anio, estudiante_id)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_bloqueos_matricula_activos
      ON bloqueos_matricula(anio, estudiante_id) WHERE activo=true`);

    await client.query(`ALTER TABLE bloqueos_matricula ADD COLUMN IF NOT EXISTS solicitud_autorizacion JSONB`);

    // ── SIN DERECHO A CONVOCATORIA POR AUSENTISMO ───────────────────────
    // Cada docente registra su decisión por estudiante y asignatura. Se
    // conserva una fotografía del cálculo anual que la justificó, aun si la
    // asignación se elimina al cerrar el curso lectivo.
    await client.query(`
      CREATE TABLE IF NOT EXISTS convocatoria_ausentismo (
        id                  SERIAL PRIMARY KEY,
        anio                INTEGER NOT NULL REFERENCES anios_lectivos(anio) ON DELETE RESTRICT,
        estudiante_id       INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        asignacion_id       INTEGER REFERENCES asignaciones(id) ON DELETE SET NULL,
        profesor_id         INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
        materia             TEXT NOT NULL,
        seccion             TEXT NOT NULL,
        ausencias           INTEGER NOT NULL DEFAULT 0,
        total_lecciones     INTEGER NOT NULL DEFAULT 0,
        porcentaje          NUMERIC(5,2) NOT NULL DEFAULT 0,
        fecha_desde         DATE NOT NULL,
        fecha_hasta         DATE NOT NULL,
        fundamento          TEXT NOT NULL,
        observaciones       TEXT DEFAULT '',
        activa              BOOLEAN NOT NULL DEFAULT true,
        confirmada_docente  BOOLEAN NOT NULL DEFAULT false,
        confirmada_por      INTEGER REFERENCES usuarios(id) ON DELETE RESTRICT,
        confirmada_at       TIMESTAMP,
        marcada_at          TIMESTAMP DEFAULT NOW(),
        actualizada_at      TIMESTAMP DEFAULT NOW(),
        UNIQUE(anio, estudiante_id, asignacion_id, profesor_id)
      )
    `);
    await client.query(`ALTER TABLE convocatoria_ausentismo ADD COLUMN IF NOT EXISTS confirmada_docente BOOLEAN NOT NULL DEFAULT false`);
    await client.query(`ALTER TABLE convocatoria_ausentismo ADD COLUMN IF NOT EXISTS confirmada_por INTEGER REFERENCES usuarios(id) ON DELETE RESTRICT`);
    await client.query(`ALTER TABLE convocatoria_ausentismo ADD COLUMN IF NOT EXISTS confirmada_at TIMESTAMP`);
    // Antes de existir estas tres columnas, convocatoria_ausentismo solamente
    // recibía filas desde el botón manual "Marcar sin derecho" del profesor.
    // Recuperar esa decisión histórica evita que una actualización borre de la
    // vista el asterisco y el color rojo. El cálculo superior al 20 % continúa
    // siendo solo un candidato y no inserta ninguna fila por sí mismo.
    await client.query(`UPDATE convocatoria_ausentismo SET
        confirmada_docente=true,
        confirmada_por=profesor_id,
        confirmada_at=COALESCE(actualizada_at,marcada_at,NOW())
      WHERE confirmada_docente=false
        AND confirmada_por IS NULL
        AND confirmada_at IS NULL`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_conv_aus_prof
      ON convocatoria_ausentismo(anio, profesor_id, activa)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_conv_aus_est
      ON convocatoria_ausentismo(anio, estudiante_id, activa)`);

    // Notificación formal entregada cuando la asistencia es inferior al 80 %.
    // Conserva una fotografía de los datos que se imprimieron y permite
    // distinguir la primera entrega de sus reimpresiones posteriores.
    await client.query(`
      CREATE TABLE IF NOT EXISTS notificaciones_ampliacion_asistencia (
        id                  SERIAL PRIMARY KEY,
        convocatoria_id     INTEGER UNIQUE NOT NULL REFERENCES convocatoria_ausentismo(id) ON DELETE RESTRICT,
        estudiante_id       INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE RESTRICT,
        profesor_id         INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
        entregada_por       INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
        anio                INTEGER NOT NULL,
        materia             TEXT NOT NULL,
        seccion             TEXT NOT NULL,
        total_lecciones     INTEGER NOT NULL DEFAULT 0,
        lecciones_asistidas INTEGER NOT NULL DEFAULT 0,
        porcentaje_asistencia NUMERIC(5,2) NOT NULL DEFAULT 0,
        entregada_en        TIMESTAMP NOT NULL DEFAULT NOW(),
        reimpresiones       INTEGER NOT NULL DEFAULT 0,
        ultima_reimpresion  TIMESTAMP
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_notif_ampliacion_est
      ON notificaciones_ampliacion_asistencia(estudiante_id,anio)`);

    // 2026 conserva las fechas oficiales que ya utilizaba el sistema. El 2027
    // se crea en preparación y el administrador debe registrar sus fechas.
    await client.query(`
      INSERT INTO anios_lectivos
        (anio, estado, periodo_i_inicio, periodo_i_fin, periodo_ii_inicio, periodo_ii_fin)
      VALUES
        (2026, 'activo', '2026-02-23', '2026-07-03', '2026-07-20', '2026-12-09'),
        (2027, 'preparacion', NULL, NULL, NULL, NULL)
      ON CONFLICT (anio) DO NOTHING
    `);
    // Si una base futura arranca sin fila activa, activar el año calendario.
    await client.query(`
      INSERT INTO anios_lectivos (anio, estado)
      SELECT EXTRACT(YEAR FROM CURRENT_DATE)::int, 'activo'
      WHERE NOT EXISTS (SELECT 1 FROM anios_lectivos WHERE estado='activo')
      ON CONFLICT (anio) DO UPDATE SET estado='activo'
    `);
    await client.query(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname='anios_lectivos_un_activo')
           AND (SELECT COUNT(*) FROM anios_lectivos WHERE estado='activo') <= 1 THEN
          CREATE UNIQUE INDEX anios_lectivos_un_activo
            ON anios_lectivos ((estado)) WHERE estado='activo';
        END IF;
      END $$
    `);

    // Habilitar las secciones existentes para 2026 y 2027 sin alterar el
    // catálogo global. Desde ahora crear/eliminar en Configurar Año modifica
    // esta disponibilidad anual, no destruye la sección histórica.
    await client.query(`
      INSERT INTO secciones_anio (seccion_id, anio, activa)
      SELECT s.id, a.anio, true FROM secciones s
      CROSS JOIN (SELECT anio FROM anios_lectivos WHERE anio IN (2026, 2027)) a
      WHERE NOT EXISTS (SELECT 1 FROM secciones_anio existente WHERE existente.anio=a.anio)
      ON CONFLICT (seccion_id, anio) DO NOTHING
    `);

    // Copiar los vínculos vigentes de guía/orientación al año activo una sola vez.
    await client.query(`
      INSERT INTO seccion_guia_anio (seccion_id, anio, profesor_id)
      SELECT sg.seccion_id, al.anio, sg.profesor_id
      FROM seccion_guia sg
      CROSS JOIN LATERAL (SELECT anio FROM anios_lectivos WHERE estado='activo' LIMIT 1) al
      ON CONFLICT (seccion_id, anio) DO NOTHING
    `);
    await client.query(`
      INSERT INTO seccion_orientador_anio (seccion_id, anio, orientador_id)
      SELECT so.seccion_id, al.anio, so.orientador_id
      FROM seccion_orientador so
      CROSS JOIN LATERAL (SELECT anio FROM anios_lectivos WHERE estado='activo' LIMIT 1) al
      WHERE so.orientador_id IS NOT NULL
      ON CONFLICT (seccion_id, anio) DO NOTHING
    `);

    // Toda asignación vieja pertenece al año activo al momento de instalar
    // este parche. La clave anterior no incluía año y bloqueaba preparar 2027.
    await client.query(`
      UPDATE asignaciones SET anio=(SELECT anio FROM anios_lectivos WHERE estado='activo' LIMIT 1)
      WHERE anio IS NULL
    `);
    await client.query(`ALTER TABLE asignaciones DROP CONSTRAINT IF EXISTS asignaciones_unique_periodo`);
    // Bases antiguas pueden contener duplicados permitidos por valores NULL.
    // En ese caso no se aborta el despliegue: la API igualmente impide crear
    // nuevos duplicados y el índice se podrá crear cuando se depuren los viejos.
    await client.query(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname='asignaciones_unique_anio')
           AND NOT EXISTS (
             SELECT 1 FROM asignaciones
             GROUP BY profesor_id, seccion_id, materia_id,
               COALESCE(subgrupo,''), COALESCE(periodo,'I Período'), anio
             HAVING COUNT(*) > 1
           ) THEN
          CREATE UNIQUE INDEX asignaciones_unique_anio
            ON asignaciones (profesor_id, seccion_id, materia_id,
              COALESCE(subgrupo,''), COALESCE(periodo,'I Período'), anio);
        END IF;
      END $$
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_asignaciones_anio ON asignaciones(anio)`);

    // El estado de matrícula también debe pertenecer a un año concreto.
    await client.query(`ALTER TABLE matricula ADD COLUMN IF NOT EXISTS completada BOOLEAN DEFAULT false`);
    await client.query(`ALTER TABLE matricula ADD COLUMN IF NOT EXISTS estado TEXT DEFAULT 'pendiente'`);
    // Convocatoria: una matrícula puede quedar en espera hasta febrero. Si
    // aprueba conserva el nivel solicitado; si reprueba vuelve al nivel que
    // cursaba, pero se le elige una sección nueva de ese nivel.
    await client.query(`ALTER TABLE matricula ADD COLUMN IF NOT EXISTS convocatoria BOOLEAN DEFAULT false`);
    await client.query(`ALTER TABLE matricula ADD COLUMN IF NOT EXISTS convocatoria_estado TEXT DEFAULT NULL`);
    await client.query(`ALTER TABLE matricula ADD COLUMN IF NOT EXISTS nivel_solicitado INTEGER DEFAULT NULL`);
    await client.query(`ALTER TABLE matricula ADD COLUMN IF NOT EXISTS nivel_origen INTEGER DEFAULT NULL`);
    await client.query(`ALTER TABLE matricula ADD COLUMN IF NOT EXISTS convocatoria_resuelta_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL`);
    await client.query(`ALTER TABLE matricula ADD COLUMN IF NOT EXISTS convocatoria_resuelta_at TIMESTAMP DEFAULT NULL`);
    // Quien no completa matrícula antes del cambio de curso queda en espera
    // anual; no se retira ni se pierde de los listados institucionales.
    await client.query(`ALTER TABLE matricula ADD COLUMN IF NOT EXISTS seccion_origen_nombre TEXT DEFAULT ''`);
    await client.query(`ALTER TABLE matricula ADD COLUMN IF NOT EXISTS pendiente_desde TIMESTAMP DEFAULT NULL`);
    await client.query(`ALTER TABLE matricula ADD COLUMN IF NOT EXISTS matricula_tardia_at TIMESTAMP DEFAULT NULL`);
    await client.query(`ALTER TABLE matricula ADD COLUMN IF NOT EXISTS matricula_tardia_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL`);
    // Identifica a la persona repitente dentro de la reserva anual. El cupo
    // general sigue siendo 26, pero cada sección admite como máximo 6.
    await client.query(`ALTER TABLE matricula ADD COLUMN IF NOT EXISTS repitente BOOLEAN NOT NULL DEFAULT false`);
    await client.query(`CREATE TABLE IF NOT EXISTS idioma_tecnologia_transicion (
      estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
      anio INTEGER NOT NULL,
      condicion TEXT NOT NULL CHECK(condicion IN ('regular','voca','convo','aplazado')),
      actualizado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY(estudiante_id,anio)
    )`);
    await client.query(`ALTER TABLE idioma_tecnologia_transicion ADD COLUMN IF NOT EXISTS numero_boleta VARCHAR(40)`);
    await client.query(`ALTER TABLE matricula ADD COLUMN IF NOT EXISTS destino_borrador JSONB`);
    await client.query(`ALTER TABLE matricula ADD COLUMN IF NOT EXISTS firmante_autorizado JSONB`);
    await client.query(`ALTER TABLE matricula ADD COLUMN IF NOT EXISTS pago BOOLEAN NOT NULL DEFAULT false`);
    await client.query(`ALTER TABLE matricula ADD COLUMN IF NOT EXISTS reingreso_archivo BOOLEAN NOT NULL DEFAULT false`);
    await client.query(`CREATE TABLE IF NOT EXISTS solicitudes_reingreso_matricula (
      id BIGSERIAL PRIMARY KEY,
      estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id),
      anio INTEGER NOT NULL,
      retiro_en TIMESTAMP,
      solicitada_por INTEGER NOT NULL REFERENCES usuarios(id),
      motivo TEXT NOT NULL,
      estado TEXT NOT NULL DEFAULT 'pendiente' CHECK(estado IN ('pendiente','aprobada','rechazada')),
      solicitada_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      decidida_por INTEGER REFERENCES usuarios(id),
      decidida_en TIMESTAMPTZ,
      nota TEXT
    )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_reingreso_matricula
      ON solicitudes_reingreso_matricula(anio,estudiante_id,solicitada_por,id DESC)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_matricula_pendiente_anio
      ON matricula(anio, estado) WHERE estado='pendiente_matricula'`);
    // Normalizar reservas ya existentes: la letra se deriva siempre de la
    // tecnología, para que matrículas antiguas también cuenten en el 13/13.
    await client.query(`UPDATE matricula SET subgrupo=CASE
      WHEN tecnologia='Inglés Conversacional' AND UPPER(COALESCE(subgrupo,'')) NOT IN ('A','B') THEN 'A'
      WHEN tecnologia IN ('Diseño Publicitario','Matem/AMPROSA') THEN 'B'
      ELSE subgrupo END
      WHERE tecnologia IN ('Inglés Conversacional','Diseño Publicitario','Matem/AMPROSA')`);
    await client.query(`UPDATE matricula m SET idioma=e.idioma,tecnologia=e.tecnologia,
      subgrupo=CASE WHEN e.tecnologia='Inglés Conversacional' AND UPPER(COALESCE(m.subgrupo,e.subgrupo,'')) NOT IN ('A','B') THEN 'A'
        WHEN e.tecnologia IN ('Diseño Publicitario','Matem/AMPROSA') THEN 'B' ELSE m.subgrupo END
      FROM estudiantes e
      WHERE m.estudiante_id=e.id AND e.idioma IS NOT NULL AND e.tecnologia IS NOT NULL
        AND m.anio>(SELECT COALESCE(MAX(anio),2026) FROM anios_lectivos WHERE estado='activo')
        AND COALESCE(m.estado,'')<>'eliminada'`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_matricula_convocatoria_pendiente
      ON matricula(anio, convocatoria_estado) WHERE convocatoria=true`);
    await client.query(`ALTER TABLE intercambios_periodo ADD COLUMN IF NOT EXISTS anio INTEGER`);
    await client.query(`UPDATE intercambios_periodo SET anio=2026 WHERE anio IS NULL`);

    // ── HISTORIAL DE ESTUDIANTES ──────────────────────────────────────────
    // Registra todos los movimientos importantes que afectan a un estudiante:
    // cambios de sección, de cédula, de datos personales, bajas, reactivaciones,
    // archivado, etc. Sirve como auditoría y para responder preguntas del tipo
    // "¿quién cambió esto y cuándo?".
    //
    // tipo: el tipo de evento (cambio_seccion, cambio_cedula, edicion, baja, reactivacion, archivado, cambio_subgrupo, cambio_becado)
    // valor_anterior / valor_nuevo: descripción legible de antes y después (texto, no JSON)
    // justificacion: motivo que dio el usuario que hizo el cambio (opcional)
    // usuario_id: quién hizo el cambio (NULL si fue migración o sistema)
    await client.query(`
      CREATE TABLE IF NOT EXISTS historial_estudiante (
        id              SERIAL PRIMARY KEY,
        estudiante_id   INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        tipo            TEXT NOT NULL,
        valor_anterior  TEXT,
        valor_nuevo     TEXT,
        justificacion   TEXT,
        usuario_id      INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        fecha           TIMESTAMP DEFAULT NOW()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_hist_est ON historial_estudiante(estudiante_id, fecha DESC)`);

    // Recuperar la sección de expedientes ya archivados a partir del historial
    // anterior, cuando todavía no existía la columna seccion_archivo.
    await client.query(`
      UPDATE estudiantes e
      SET seccion_archivo = (
        SELECT NULLIF(
          REGEXP_REPLACE(he.valor_anterior, '^Activo en\\s*', '', 'i'),
          'sin sección'
        )
        FROM historial_estudiante he
        WHERE he.estudiante_id = e.id
          AND he.tipo = 'archivado'
          AND he.valor_anterior ILIKE 'Activo en %'
        ORDER BY he.fecha DESC
        LIMIT 1
      )
      WHERE e.archivado = true
        AND NULLIF(TRIM(e.seccion_archivo), '') IS NULL
        AND EXISTS (
          SELECT 1 FROM historial_estudiante he
          WHERE he.estudiante_id = e.id
            AND he.tipo = 'archivado'
            AND he.valor_anterior ILIKE 'Activo en %'
        )
    `);

    // Migración inicial: importar movimientos antiguos.
    // Si un estudiante tiene una justificación de cambio de sección guardada en
    // la columna justificacion_cambio_seccion (esquema viejo), crear una entrada
    // histórica. Solo se hace una vez (controlado por sistema_flags).
    try {
      const ya = await client.query("SELECT 1 FROM sistema_flags WHERE codigo='HIST_MIGRACION_INICIAL'");
      if (!ya.rows.length) {
        // Verificar si la columna existe (puede no existir en instalaciones nuevas)
        const colExiste = await client.query(`
          SELECT 1 FROM information_schema.columns
          WHERE table_name='estudiantes' AND column_name='justificacion_cambio_seccion'
        `);
        if (colExiste.rows.length) {
          await client.query(`
            INSERT INTO historial_estudiante (estudiante_id, tipo, valor_anterior, valor_nuevo, justificacion, fecha)
            SELECT e.id, 'cambio_seccion',
                   '(no registrado)',
                   COALESCE(s.nombre, '(sin sección)'),
                   e.justificacion_cambio_seccion,
                   NOW() - INTERVAL '1 year'  -- fecha aproximada (no la conocemos)
            FROM estudiantes e
            LEFT JOIN secciones s ON s.id = e.seccion_id
            WHERE e.justificacion_cambio_seccion IS NOT NULL
              AND e.justificacion_cambio_seccion <> ''
          `);
        }
        await client.query(
          "INSERT INTO sistema_flags (codigo, valor) VALUES ('HIST_MIGRACION_INICIAL', $1)",
          [`Ejecutada en ${new Date().toISOString()}`]
        );
        console.log("✅ Historial: migración inicial completada");
      }
    } catch (e) {
      console.error("Historial migración inicial:", e.message);
    }

    // ── MÓDULO DE DEBIDOS PROCESOS ────────────────────────────────────────
    // Procedimiento correctivo según REAC art. 144. Cada proceso tiene
    // múltiples pasos (acta apertura, citas, declaraciones, acta sesión,
    // traslado de cargos, resolución final o desestima).
    //
    // Estado del proceso:
    //   - 'en_curso': se están registrando pasos
    //   - 'desestimado': cerrado sin sanción tras paso 8 con decisión desestimar
    //   - 'resuelto': cerrado con resolución final tras pasos 9 y 10
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS debidos_procesos (
          id              SERIAL PRIMARY KEY,
          consecutivo_id  INTEGER REFERENCES consecutivos(id) ON DELETE SET NULL,
          numero          INTEGER NOT NULL,
          anio            INTEGER NOT NULL,
          estudiante_id   INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
          iniciado_por    INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
          guia_a_cargo    INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
          orientador_id   INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
          estado          TEXT NOT NULL DEFAULT 'en_curso',
          decision_sesion TEXT,
          created_at      TIMESTAMP DEFAULT NOW(),
          updated_at      TIMESTAMP DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_dp_est ON debidos_procesos(estudiante_id)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_dp_estado ON debidos_procesos(estado)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_dp_guia ON debidos_procesos(guia_a_cargo)`);

      // Migración aditiva: guía sustituto. Cuando está presente, reemplaza al
      // guía original en todas las validaciones de permisos del proceso.
      // Si se pone NULL, el guía original vuelve a tomar el caso.
      await client.query(`ALTER TABLE debidos_procesos ADD COLUMN IF NOT EXISTS guia_sustituto_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL`);

      // ── OFENDIDO DOCENTE ────────────────────────────────────────────
      // El denunciado siempre es estudiante, pero la víctima/ofendido a
      // veces es un docente del centro (caso menos común). En ese caso
      // hay que adaptar los formularios para no hablar de "representante
      // legal" ni de "sección". Por defecto es estudiante.
      await client.query(`ALTER TABLE debidos_procesos ADD COLUMN IF NOT EXISTS ofendido_tipo TEXT DEFAULT 'estudiante'`);
      // Si el ofendido es docente registrado en el sistema, lo enlazamos.
      // Si es docente externo o no está en el sistema, igual permitimos
      // guardar nombre+cédula sueltos en las columnas snapshot de abajo.
      await client.query(`ALTER TABLE debidos_procesos ADD COLUMN IF NOT EXISTS ofendido_docente_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL`);
      await client.query(`ALTER TABLE debidos_procesos ADD COLUMN IF NOT EXISTS ofendido_docente_nombre TEXT`);
      await client.query(`ALTER TABLE debidos_procesos ADD COLUMN IF NOT EXISTS ofendido_docente_cedula TEXT`);

      // ── ARCHIVAR PROCESO ────────────────────────────────────────────
      // Un proceso CERRADO (resuelto/desestimado) puede ser archivado para
      // sacarlo de la vista activa. Flujo:
      //   1) Profe/admin solicita archivo → estado='pendiente_archivo'
      //   2) Orientador aprueba → estado='archivado'
      //      O rechaza → vuelve al estado anterior
      // El motivo más común: el denunciante cambió de decisión.
      await client.query(`ALTER TABLE debidos_procesos ADD COLUMN IF NOT EXISTS estado_previo_archivo TEXT`);
      await client.query(`ALTER TABLE debidos_procesos ADD COLUMN IF NOT EXISTS archivo_solicitado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL`);
      await client.query(`ALTER TABLE debidos_procesos ADD COLUMN IF NOT EXISTS archivo_solicitado_en TIMESTAMP`);
      await client.query(`ALTER TABLE debidos_procesos ADD COLUMN IF NOT EXISTS archivo_motivo TEXT`);
      await client.query(`ALTER TABLE debidos_procesos ADD COLUMN IF NOT EXISTS archivo_aprobado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL`);
      await client.query(`ALTER TABLE debidos_procesos ADD COLUMN IF NOT EXISTS archivo_aprobado_en TIMESTAMP`);
      await client.query(`ALTER TABLE debidos_procesos ADD COLUMN IF NOT EXISTS archivo_decision_orientador TEXT`);

      // Efectos automáticos de una resolución final. Los vínculos permiten
      // que el cierre sea idempotente: nunca duplica rebajos ni suspensiones.
      await client.query(`ALTER TABLE boletas_conducta ADD COLUMN IF NOT EXISTS debido_proceso_id INTEGER REFERENCES debidos_procesos(id) ON DELETE SET NULL`);
      await client.query(`ALTER TABLE boletas_conducta ADD COLUMN IF NOT EXISTS periodo_conducta TEXT`);
      await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_boleta_debido_proceso ON boletas_conducta(debido_proceso_id) WHERE debido_proceso_id IS NOT NULL`);
      await client.query(`ALTER TABLE medidas_estudiantiles ADD COLUMN IF NOT EXISTS debido_proceso_id INTEGER REFERENCES debidos_procesos(id) ON DELETE SET NULL`);
      await client.query(`ALTER TABLE medidas_estudiantiles ADD COLUMN IF NOT EXISTS periodo_conducta TEXT`);
      await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_suspension_debido_proceso ON medidas_estudiantiles(debido_proceso_id) WHERE debido_proceso_id IS NOT NULL AND tipo='suspension'`);

      console.log("✅ DP: tabla debidos_procesos lista");

      await client.query(`
        CREATE TABLE IF NOT EXISTS dp_pasos (
          id             SERIAL PRIMARY KEY,
          proceso_id     INTEGER NOT NULL REFERENCES debidos_procesos(id) ON DELETE CASCADE,
          tipo           TEXT NOT NULL,
          orden          INTEGER NOT NULL DEFAULT 1,
          completado     BOOLEAN DEFAULT false,
          completado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
          completado_en  TIMESTAMP,
          verificado     BOOLEAN DEFAULT false,
          verificado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
          verificado_en  TIMESTAMP,
          asignado_a     INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
          contenido      JSONB DEFAULT '{}'::jsonb,
          created_at     TIMESTAMP DEFAULT NOW(),
          updated_at     TIMESTAMP DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_dpp_proceso ON dp_pasos(proceso_id, orden)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_dpp_asignado ON dp_pasos(asignado_a) WHERE asignado_a IS NOT NULL`);
      await client.query(`ALTER TABLE dp_pasos ADD COLUMN IF NOT EXISTS observacion TEXT DEFAULT ''`);
      // La sustitución de Orientación pertenece únicamente a la declaración
      // donde ocurrió; no modifica al orientador titular de todo el proceso.
      await client.query(`ALTER TABLE dp_pasos ADD COLUMN IF NOT EXISTS orientador_sustituto_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL`);
      console.log("✅ DP: tabla dp_pasos lista");

      // Reparación histórica: algunas resoluciones ya cerradas guardaron el
      // período dentro del JSON, pero la boleta quedó fechada en el día del
      // cierre. Eso hacía que el rebajo apareciera en el período actual o solo
      // en el cálculo anual. Se corrigen exclusivamente boletas creadas por DP.
      await client.query(`
        WITH periodos_dp AS (
          SELECT dp.id AS proceso_id, dp.anio,
            CASE
              WHEN lower(COALESCE(
                NULLIF((SELECT p.contenido->>'periodo_conducta' FROM dp_pasos p WHERE p.proceso_id=dp.id AND p.tipo='resolucion_final' ORDER BY p.id DESC LIMIT 1), ''),
                NULLIF((SELECT p.contenido->>'semestre' FROM dp_pasos p WHERE p.proceso_id=dp.id AND p.tipo='resolucion_final' ORDER BY p.id DESC LIMIT 1), ''),
                NULLIF((SELECT p.contenido->>'periodo_conducta' FROM dp_pasos p WHERE p.proceso_id=dp.id AND p.tipo='traslado_cargos' ORDER BY p.id DESC LIMIT 1), ''),
                NULLIF((SELECT p.contenido->>'semestre' FROM dp_pasos p WHERE p.proceso_id=dp.id AND p.tipo='traslado_cargos' ORDER BY p.id DESC LIMIT 1), '')
              )) ~ '^(ii|2|segundo)([[:space:]]|$)' THEN 'II Período'
              WHEN lower(COALESCE(
                NULLIF((SELECT p.contenido->>'periodo_conducta' FROM dp_pasos p WHERE p.proceso_id=dp.id AND p.tipo='resolucion_final' ORDER BY p.id DESC LIMIT 1), ''),
                NULLIF((SELECT p.contenido->>'semestre' FROM dp_pasos p WHERE p.proceso_id=dp.id AND p.tipo='resolucion_final' ORDER BY p.id DESC LIMIT 1), ''),
                NULLIF((SELECT p.contenido->>'periodo_conducta' FROM dp_pasos p WHERE p.proceso_id=dp.id AND p.tipo='traslado_cargos' ORDER BY p.id DESC LIMIT 1), ''),
                NULLIF((SELECT p.contenido->>'semestre' FROM dp_pasos p WHERE p.proceso_id=dp.id AND p.tipo='traslado_cargos' ORDER BY p.id DESC LIMIT 1), '')
              )) ~ '^(i|1|primer)([[:space:]]|$)' THEN 'I Período'
              ELSE NULL
            END AS periodo
          FROM debidos_procesos dp
        )
        UPDATE boletas_conducta b
        SET periodo_conducta=pd.periodo,
            fecha=CASE
              WHEN pd.periodo='I Período'
                AND al.periodo_i_inicio IS NOT NULL AND al.periodo_i_fin IS NOT NULL
                AND (b.fecha<al.periodo_i_inicio OR b.fecha>al.periodo_i_fin)
                THEN al.periodo_i_fin
              WHEN pd.periodo='II Período'
                AND al.periodo_ii_inicio IS NOT NULL AND al.periodo_ii_fin IS NOT NULL
                AND (b.fecha<al.periodo_ii_inicio OR b.fecha>al.periodo_ii_fin)
                THEN al.periodo_ii_fin
              ELSE b.fecha
            END
        FROM periodos_dp pd
        LEFT JOIN anios_lectivos al ON al.anio=pd.anio
        WHERE b.debido_proceso_id=pd.proceso_id AND pd.periodo IS NOT NULL AND pd.anio<2027
      `);

      await client.query(`
        UPDATE medidas_estudiantiles m
        SET periodo_conducta=b.periodo_conducta
        FROM boletas_conducta b
        WHERE m.debido_proceso_id=b.debido_proceso_id
          AND m.debido_proceso_id IS NOT NULL
          AND b.periodo_conducta IS NOT NULL
      `);
      await client.query(`ALTER TABLE debidos_procesos ADD COLUMN IF NOT EXISTS finalizado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL`);
      await client.query(`ALTER TABLE debidos_procesos ADD COLUMN IF NOT EXISTS finalizado_en TIMESTAMP`);

      await client.query(`
        CREATE TABLE IF NOT EXISTS dp_testigos (
          id              SERIAL PRIMARY KEY,
          proceso_id      INTEGER NOT NULL REFERENCES debidos_procesos(id) ON DELETE CASCADE,
          estudiante_id   INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
          paso_cita_id    INTEGER REFERENCES dp_pasos(id) ON DELETE SET NULL,
          paso_decl_id    INTEGER REFERENCES dp_pasos(id) ON DELETE SET NULL,
          agregado_en     TIMESTAMP DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_dpt_proceso ON dp_testigos(proceso_id)`);
      console.log("✅ DP: tabla dp_testigos lista");

      // Ofendidos (víctimas) — pueden ser varios estudiantes. Se maneja igual
      // que los testigos: se agregan uno a uno buscando por cédula. El paso
      // cita_ofendido / decl_ofendido se replica N veces (uno por cada ofendido).
      await client.query(`
        CREATE TABLE IF NOT EXISTS dp_ofendidos (
          id              SERIAL PRIMARY KEY,
          proceso_id      INTEGER NOT NULL REFERENCES debidos_procesos(id) ON DELETE CASCADE,
          estudiante_id   INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
          paso_cita_id    INTEGER REFERENCES dp_pasos(id) ON DELETE SET NULL,
          paso_decl_id    INTEGER REFERENCES dp_pasos(id) ON DELETE SET NULL,
          agregado_en     TIMESTAMP DEFAULT NOW(),
          UNIQUE(proceso_id, estudiante_id)
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_dpo_proceso ON dp_ofendidos(proceso_id)`);
      console.log("✅ DP: tabla dp_ofendidos lista");

      await client.query(`
        CREATE TABLE IF NOT EXISTS dp_aprobaciones_orientador (
          id              SERIAL PRIMARY KEY,
          proceso_id      INTEGER NOT NULL REFERENCES debidos_procesos(id) ON DELETE CASCADE,
          paso_id         INTEGER NOT NULL REFERENCES dp_pasos(id) ON DELETE CASCADE,
          orientador_id   INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
          decision        TEXT NOT NULL,
          observacion     TEXT,
          fecha           TIMESTAMP DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_dpao_proceso ON dp_aprobaciones_orientador(proceso_id)`);
      console.log("✅ DP: tabla dp_aprobaciones_orientador lista");

      // ── CONCILIACIÓN ───────────────────────────────────────────────
      // Vía alternativa que requiere solicitud del guía y aprobación del
      // orientador. Se conserva cada solicitud para no perder el historial
      // cuando una sea rechazada y posteriormente se presente otra.
      await client.query(`
        CREATE TABLE IF NOT EXISTS dp_conciliaciones (
          id                     SERIAL PRIMARY KEY,
          proceso_id             INTEGER NOT NULL REFERENCES debidos_procesos(id) ON DELETE CASCADE,
          estudiante_b_id        INTEGER REFERENCES estudiantes(id) ON DELETE SET NULL,
          estado                 TEXT NOT NULL DEFAULT 'pendiente',
          motivo                 TEXT,
          solicitado_por         INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
          solicitado_en          TIMESTAMP DEFAULT NOW(),
          decidido_por           INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
          decidido_en            TIMESTAMP,
          observacion_orientador TEXT,
          cerrado_por            INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
          cerrado_en             TIMESTAMP
        )
      `);
      await client.query(`ALTER TABLE dp_conciliaciones ADD COLUMN IF NOT EXISTS estudiante_b_id INTEGER REFERENCES estudiantes(id) ON DELETE SET NULL`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_dpconc_proceso ON dp_conciliaciones(proceso_id, id DESC)`);
      await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_dpconc_activa ON dp_conciliaciones(proceso_id) WHERE estado IN ('pendiente','aprobada')`);
      console.log("✅ DP: tabla dp_conciliaciones lista");

      await client.query(`
        CREATE TABLE IF NOT EXISTS dp_historial_cambios (
          id              SERIAL PRIMARY KEY,
          paso_id         INTEGER NOT NULL REFERENCES dp_pasos(id) ON DELETE CASCADE,
          proceso_id      INTEGER NOT NULL REFERENCES debidos_procesos(id) ON DELETE CASCADE,
          usuario_id      INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
          accion          TEXT NOT NULL,
          fecha           TIMESTAMP DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_dphc_proceso ON dp_historial_cambios(proceso_id, fecha DESC)`);
      console.log("✅ DP: tabla dp_historial_cambios lista");

      // Desde 2027 una boleta siempre pertenece al período oficial de su
      // fecha efectiva. Aplica también a las boletas automáticas.
      await client.query(`
        CREATE OR REPLACE FUNCTION periodo_boleta_segun_fecha(fecha_boleta DATE)
        RETURNS TEXT LANGUAGE SQL STABLE AS $$
          SELECT CASE
            WHEN fecha_boleta BETWEEN periodo_i_inicio AND periodo_i_fin THEN 'I Período'
            WHEN fecha_boleta BETWEEN periodo_ii_inicio AND periodo_ii_fin THEN 'II Período'
          END
          FROM anios_lectivos
          WHERE anio=EXTRACT(YEAR FROM fecha_boleta)::int
            AND periodo_i_inicio<=periodo_i_fin
            AND periodo_i_fin<periodo_ii_inicio
            AND periodo_ii_inicio<=periodo_ii_fin
        $$;

        CREATE OR REPLACE FUNCTION fijar_periodo_boleta_conducta()
        RETURNS TRIGGER LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.fecha>=DATE '2027-01-01' THEN
            NEW.periodo_conducta:=periodo_boleta_segun_fecha(NEW.fecha);
            IF NEW.periodo_conducta IS NULL THEN
              RAISE EXCEPTION USING ERRCODE='23514', CONSTRAINT='boleta_periodo_lectivo',
                MESSAGE='La fecha de la boleta debe estar dentro del I o II Período oficial del curso lectivo.';
            END IF;
          END IF;
          RETURN NEW;
        END;
        $$;

        DROP TRIGGER IF EXISTS fijar_periodo_boleta ON boletas_conducta;
        CREATE TRIGGER fijar_periodo_boleta BEFORE INSERT OR UPDATE OF fecha,periodo_conducta
          ON boletas_conducta FOR EACH ROW EXECUTE FUNCTION fijar_periodo_boleta_conducta();

        WITH clasificadas AS (
          SELECT id,periodo_boleta_segun_fecha(fecha) AS periodo
          FROM boletas_conducta WHERE fecha>=DATE '2027-01-01'
        )
        UPDATE boletas_conducta b SET periodo_conducta=c.periodo
        FROM clasificadas c WHERE b.id=c.id AND c.periodo IS NOT NULL
          AND b.periodo_conducta IS DISTINCT FROM c.periodo;
      `);

      console.log("✅ Tablas de Debidos Procesos listas");
    } catch (errDP) {
      console.error("❌❌❌ ERROR CREANDO TABLAS DEBIDOS PROCESOS ❌❌❌");
      console.error("   Código:", errDP.code);
      console.error("   Mensaje:", errDP.message);
      console.error("   Detail:", errDP.detail || '(sin detalle)');
      console.error("   Hint:", errDP.hint || '(sin hint)');
      throw errDP; // Forzar que initDB falle ruidosamente para diagnosticar
    }


    // ── MÓDULO DE PROTOCOLOS (Pautas MEP) ─────────────────────────────────
    // Cada protocolo activa una de las 9 Pautas y genera un expediente con
    // los formularios oficiales correspondientes a esa pauta. Los formularios
    // van en orden secuencial pero se pueden marcar como "no aplica" si la
    // situación no lo requiere.
    //
    // Estado:
    //   - 'activo': se están llenando los formularios
    //   - 'cerrado': expediente cerrado tras todos los formularios necesarios
    try {
      // Configuración del centro educativo (solo 1 fila, configurable por admin)
      // Se usa para auto-rellenar los formularios oficiales del MEP.
      await client.query(`
        CREATE TABLE IF NOT EXISTS config_centro (
          id                    SERIAL PRIMARY KEY,
          nombre_centro         TEXT,
          codigo_presupuestario TEXT,
          circuito_escolar      TEXT,
          dre                   TEXT,
          telefono              TEXT,
          correo                TEXT,
          direccion             TEXT,
          director_nombre       TEXT,
          director_cedula       TEXT,
          updated_at            TIMESTAMP DEFAULT NOW(),
          updated_by            INTEGER REFERENCES usuarios(id) ON DELETE SET NULL
        )
      `);
      // Insertar fila inicial con datos por defecto si la tabla está vacía
      const cfg = await client.query("SELECT COUNT(*)::int AS n FROM config_centro");
      if (cfg.rows[0].n === 0) {
        await client.query(`
          INSERT INTO config_centro (nombre_centro, circuito_escolar, dre, direccion)
          VALUES ('Liceo de Calle Fallas', '07', 'Desamparados',
                  'San José, Desamparados, 1 Km al sur del Centro Comercial Multicentro de Desamparados')
        `);
      }
      console.log("✅ Protocolos: tabla config_centro lista");

      // Tabla principal del protocolo
      await client.query(`
        CREATE TABLE IF NOT EXISTS protocolos (
          id              SERIAL PRIMARY KEY,
          consecutivo_id  INTEGER REFERENCES consecutivos(id) ON DELETE SET NULL,
          numero          INTEGER NOT NULL,
          anio            INTEGER NOT NULL,
          pauta           INTEGER NOT NULL,
          iniciado_por    INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
          orientador_id   INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
          estado          TEXT NOT NULL DEFAULT 'activo',
          fecha_cierre    TIMESTAMP,
          created_at      TIMESTAMP DEFAULT NOW(),
          updated_at      TIMESTAMP DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_prot_estado ON protocolos(estado)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_prot_pauta ON protocolos(pauta)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_prot_iniciado ON protocolos(iniciado_por)`);
      console.log("✅ Protocolos: tabla protocolos lista");

      // Formularios del protocolo. Cada protocolo genera N filas (una por
      // formulario de la pauta). Estado: 'pendiente', 'completado', 'no_aplica'.
      // tipo: 'F1', 'F2', 'F3', ..., 'F12'
      await client.query(`
        CREATE TABLE IF NOT EXISTS protocolo_formularios (
          id              SERIAL PRIMARY KEY,
          protocolo_id    INTEGER NOT NULL REFERENCES protocolos(id) ON DELETE CASCADE,
          tipo            TEXT NOT NULL,
          orden           INTEGER NOT NULL DEFAULT 1,
          estado          TEXT NOT NULL DEFAULT 'pendiente',
          contenido       JSONB DEFAULT '{}'::jsonb,
          completado_por  INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
          completado_en   TIMESTAMP,
          created_at      TIMESTAMP DEFAULT NOW(),
          updated_at      TIMESTAMP DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_pf_proto ON protocolo_formularios(protocolo_id, orden)`);
      console.log("✅ Protocolos: tabla protocolo_formularios lista");
      await client.query(`ALTER TABLE protocolos ADD COLUMN IF NOT EXISTS finalizado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL`);
      await client.query(`ALTER TABLE protocolos ADD COLUMN IF NOT EXISTS finalizado_en TIMESTAMP`);

      // Personas vinculadas al protocolo. Pueden ser estudiantes registrados
      // (estudiante_id NOT NULL) o externos (datos cargados a mano).
      // rol: 'afectado', 'ofensor', 'observador', 'externo'
      await client.query(`
        CREATE TABLE IF NOT EXISTS protocolo_personas (
          id              SERIAL PRIMARY KEY,
          protocolo_id    INTEGER NOT NULL REFERENCES protocolos(id) ON DELETE CASCADE,
          estudiante_id   INTEGER REFERENCES estudiantes(id) ON DELETE SET NULL,
          es_externo      BOOLEAN DEFAULT false,
          es_mayor_edad   BOOLEAN DEFAULT false,
          rol             TEXT NOT NULL,
          nombre_completo TEXT,
          cedula          TEXT,
          edad            INTEGER,
          seccion         TEXT,
          fecha_nacimiento DATE,
          telefono        TEXT,
          correo          TEXT,
          direccion       TEXT,
          encargado_nombre TEXT,
          encargado_cedula TEXT,
          encargado_telef  TEXT,
          notas           TEXT,
          created_at      TIMESTAMP DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_pp_proto ON protocolo_personas(protocolo_id)`);
      console.log("✅ Protocolos: tabla protocolo_personas lista");

      console.log("✅ Tablas de Protocolos listas");
    } catch (errPR) {
      console.error("❌❌❌ ERROR CREANDO TABLAS PROTOCOLOS ❌❌❌");
      console.error("   Código:", errPR.code);
      console.error("   Mensaje:", errPR.message);
      console.error("   Detail:", errPR.detail || '(sin detalle)');
      throw errPR;
    }

    // ── MINUTAS ─────────────────────────────────────────────────────────
    // Hoja para Minutas LCF: registro de reuniones internas (consejo de
    // profesores, reuniones de comité, reuniones de orientación, etc).
    // Cualquier persona del personal puede crear una minuta. Lleva
    // consecutivo MIN-NNN-AAAA usando el mismo sistema de consecutivos.
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS minutas (
          id               SERIAL PRIMARY KEY,
          consecutivo_id   INTEGER REFERENCES consecutivos(id) ON DELETE SET NULL,
          numero           INTEGER NOT NULL,
          anio             INTEGER NOT NULL,
          iniciada_por     INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
          tipo_reunion     TEXT NOT NULL DEFAULT 'presencial' CHECK(tipo_reunion IN ('presencial','virtual')),
          plataforma       TEXT DEFAULT '',
          dependencia      TEXT DEFAULT 'Liceo de Calle Fallas',
          lugar            TEXT DEFAULT '',
          fecha_reunion    DATE,
          hora_inicio      TEXT DEFAULT '',
          hora_fin         TEXT DEFAULT '',
          tema             TEXT DEFAULT '',
          elaborada_por    TEXT DEFAULT '',
          temas_tratados   TEXT DEFAULT '',
          acuerdos         TEXT DEFAULT '',
          estado           TEXT NOT NULL DEFAULT 'en_curso' CHECK(estado IN ('en_curso','finalizada')),
          created_at       TIMESTAMP DEFAULT NOW(),
          updated_at       TIMESTAMP DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_minutas_estado ON minutas(estado)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_minutas_anio ON minutas(anio)`);
      // Un documento confidencial de Orientación no hereda la visibilidad
      // ordinaria de la minuta. Su acceso se resuelve dinámicamente mediante
      // la sección ACTUAL de los estudiantes vinculados, de modo que al subir
      // de nivel el expediente pase a la nueva persona orientadora.
      await client.query(`ALTER TABLE minutas ADD COLUMN IF NOT EXISTS es_confidencial BOOLEAN NOT NULL DEFAULT false`);

      await client.query(`
        CREATE TABLE IF NOT EXISTS minuta_estudiantes (
          id              SERIAL PRIMARY KEY,
          minuta_id       INTEGER NOT NULL REFERENCES minutas(id) ON DELETE CASCADE,
          estudiante_id   INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE RESTRICT,
          vinculado_por   INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
          created_at      TIMESTAMP DEFAULT NOW(),
          UNIQUE(minuta_id, estudiante_id)
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_minest_minuta ON minuta_estudiantes(minuta_id)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_minest_estudiante ON minuta_estudiantes(estudiante_id)`);

      // Asistentes a la minuta: presentes y ausentes.
      // - Si es del sistema, usuario_id != null y heredamos nombre/puesto desde usuarios.
      // - Si es externo, usuario_id = null y se llena nombre+puesto manualmente.
      // - Para ausentes: justificacion = 'justificado' | 'injustificado' | NULL (en presentes no aplica).
      // - firma = TRUE solo si firmó en la impresión / al cerrar la minuta.
      await client.query(`
        CREATE TABLE IF NOT EXISTS minuta_asistentes (
          id              SERIAL PRIMARY KEY,
          minuta_id       INTEGER NOT NULL REFERENCES minutas(id) ON DELETE CASCADE,
          usuario_id      INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
          nombre          TEXT NOT NULL,
          puesto          TEXT DEFAULT '',
          tipo            TEXT NOT NULL CHECK(tipo IN ('presente','ausente')),
          justificacion   TEXT,
          orden           INTEGER DEFAULT 0,
          created_at      TIMESTAMP DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_minasis_minuta ON minuta_asistentes(minuta_id)`);

      // Auditoría de accesos de admin/administrativo a minutas ajenas.
      // Se registra:
      //  - accion = 'ver'       → cuando abren el detalle
      //  - accion = 'reabrir'   → cuando reabren una minuta finalizada
      // La reapertura requiere justificación escrita obligatoria.
      await client.query(`
        CREATE TABLE IF NOT EXISTS minuta_accesos_admin (
          id           SERIAL PRIMARY KEY,
          minuta_id    INTEGER NOT NULL REFERENCES minutas(id) ON DELETE CASCADE,
          usuario_id   INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
          accion       TEXT NOT NULL CHECK(accion IN ('ver','reabrir')),
          justificacion TEXT,
          fecha        TIMESTAMP DEFAULT NOW()
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_min_acc_minuta ON minuta_accesos_admin(minuta_id)`);

      console.log("✅ Tablas de Minutas listas");
    } catch (errMin) {
      console.error("❌❌❌ ERROR CREANDO TABLAS MINUTAS ❌❌❌");
      console.error("   Código:", errMin.code);
      console.error("   Mensaje:", errMin.message);
      throw errMin;
    }


    // ── CATÁLOGO REAC: artículos e incisos ────────────────────────────────
    // Sembrado oficial de los artículos del Reglamento de Evaluación de los
    // Aprendizajes que se referencian en los Debidos Procesos.
    //
    // Categorías:
    //   - 'falta'           → Art. 140 (graves), 141 (muy graves), 142 (gravísimas)
    //   - 'accion_correctiva' → Art. 150 (graves), 151 (muy graves), 152 (gravísimas)
    //   - 'rebajo_puntos'   → Art. 166 (escala de puntos según gravedad)
    //
    // Solo se incluyen las gravedades aplicables al Debido Proceso (graves+).
    // Las leves y muy leves no requieren DP así que no se incluyen.
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS reac_catalogo (
          id          SERIAL PRIMARY KEY,
          categoria   TEXT NOT NULL,
          articulo    INTEGER NOT NULL,
          inciso      TEXT NOT NULL,
          gravedad    TEXT,
          puntos      INTEGER,
          descripcion TEXT NOT NULL,
          activo      BOOLEAN DEFAULT true,
          UNIQUE(categoria, articulo, inciso)
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_reac_cat ON reac_catalogo(categoria, articulo)`);

      // Verificar si ya está poblado.
      // ⚠️ MIGRACIÓN REAC 2025 → 2026: los artículos cambiaron de número:
      //   140 (graves)     → 155
      //   141 (muy graves) → 156
      //   142 (gravísimas) → 157
      //   143 (rebajo puntos por gravedad)
      // Detectamos si el catálogo está con los artículos viejos y lo migramos
      // borrando todo lo del REAC viejo y resembrando con el nuevo.
      const existe = await client.query("SELECT COUNT(*)::int AS n FROM reac_catalogo");
      const tieneViejo = await client.query(
        "SELECT COUNT(*)::int AS n FROM reac_catalogo WHERE articulo IN (140,141,142,150,151,152,166)"
      );
      const necesitaSembrar = existe.rows[0].n === 0;
      const necesitaMigrar  = tieneViejo.rows[0].n > 0;
      if (necesitaMigrar) {
        // Borramos TODO el catálogo viejo. Los procesos disciplinarios ya
        // creados guardan su texto en otra tabla, no se ven afectados.
        await client.query("DELETE FROM reac_catalogo WHERE articulo IN (140,141,142,150,151,152,166)");
        console.log("🔄 Catálogo REAC migrado: eliminados artículos del REAC 2025");
      }
      if (necesitaSembrar || necesitaMigrar) {
        // ─── REAC 2026 ────────────────────────────────────────────────────
        // Artículo 143: rebajos por gravedad de falta
        //   - muy leve = 5 pts
        //   - leve     = 10 pts
        //   - grave    = 20 pts
        //   - muy grave= 30 pts
        //   - gravísima= 50 pts
        // Solo incluimos gravedades aplicables al Debido Proceso (graves+)

        // ART. 155 — FALTAS GRAVES (20 puntos)
        const art155 = [
          ['a','Daño contra los bienes del centro educativo relacionados con el ornato, equipo tecnológico, herramientas, mobiliario, infraestructura o cualquier otro activo del centro educativo. Así como daños ocasionados a los bienes del personal o demás miembros de la comunidad educativa, bienes a terceros, así como a los vehículos usados para el transporte de estudiantes, ya sea que esta acción se realice en forma individual o en grupo.'],
          ['b','Sustracción de bienes del centro educativo o bienes personales de los miembros de la comunidad educativa.'],
          ['c','Uso sin consentimiento de las pertenencias de personas integrantes de la comunidad educativa.'],
          ['d','Uso del lenguaje vulgar o soez, así como el trato o los hechos irrespetuosos dichos o cometidos en contra del director o la directora, personal docente, las personas estudiantes, encargados legales de la persona estudiante y otros miembros de la comunidad educativa.'],
          ['e','Colocar letreros, dibujos o gráficos no autorizados en la infraestructura, mobiliario u otros bienes del centro educativo.'],
          ['f','Alterar, falsificar o plagiar pruebas o cualquier otro tipo de trabajo académico con el que se deba cumplir como parte de su proceso educativo, sean estos realizados en beneficio propio o de otros estudiantes.'],
          ['g','Sustraer, reproducir, distribuir o divulgar las pruebas antes de su aplicación.'],
          ['h','Portar, consumir, fumar o vapear cigarrillos, sistemas electrónicos de administración de nicotina (SEAN), sistemas similares sin nicotina (SSSN) y dispositivos electrónicos que utilizan tabaco calentado y tecnologías similares.'],
          ['i','Portar o ingerir bebidas con contenido alcohólico.'],
          ['j','Ingresar al centro educativo en estado de ebriedad o bajo signos de ingesta de bebidas alcohólicas u otras sustancias psicoactivas.'],
          ['k','Uso de dispositivos móviles u otros medios tecnológicos que interfieran en el proceso de aprendizaje en espacios educativos sin autorización de la persona docente.'],
          ['l','Otras faltas que se consideren como graves según la normativa interna del centro educativo y que no se encuentren valoradas como muy leves, leves, muy graves o gravísimas en este reglamento.'],
        ];
        for (const [inc, desc] of art155) {
          await client.query(
            `INSERT INTO reac_catalogo (categoria, articulo, inciso, gravedad, puntos, descripcion) VALUES ('falta', 155, $1, 'grave', 20, $2) ON CONFLICT DO NOTHING`,
            [inc, desc]);
        }

        // ART. 156 — FALTAS MUY GRAVES (30 puntos)
        const art156 = [
          ['a','Incentivar o participar en la escenificación pública de conductas que atenten contra la dignidad, seguridad, integridad de cualquier persona.'],
          ['b','Impedir que otros miembros de la comunidad educativa participen en el normal desarrollo de las actividades regulares del centro educativo, así como incitar a otros a que actúen con idénticos propósitos, entre los que se contempla el cierre del centro educativo.'],
          ['c','Incitación a los compañeros a que participen en acciones que perjudiquen la salud, seguridad individual o colectiva.'],
          ['d','Portar armas, explosivos, objetos o sustancias peligrosas que pongan en peligro la integridad y seguridad de algún miembro de la comunidad educativa. Además, el uso inadecuado de materiales diseñados para fines didácticos con otros propósitos diferentes que constituyan un riesgo.'],
          ['e','Cualquier tipo de acción discriminatoria asociadas a género, edad, raza u origen étnico o nacional, condición socioeconómica o cualquier otra que viole la dignidad humana, incluidas aquellas realizadas mediante mecanismos o dispositivos tecnológicos.'],
          ['f','Realizar, grabar, distribuir o ser cómplice en actos de violencia en todas sus manifestaciones incluido: el bullying o acoso, violencia psicológica y violencia material entre estudiantes dentro del centro educativo. Estas conductas incluyen, pero no se limitan a la utilización de dispositivos electrónicos para registrar y difundir actos de agresión presencial o cibernética.'],
          ['g','Sustracción, alteración o falsificación de documentos oficiales.'],
          ['h','Otras faltas que se consideren como muy graves según la normativa interna del centro educativo y que no se encuentren valoradas como graves en este reglamento.'],
        ];
        for (const [inc, desc] of art156) {
          await client.query(
            `INSERT INTO reac_catalogo (categoria, articulo, inciso, gravedad, puntos, descripcion) VALUES ('falta', 156, $1, 'muy_grave', 30, $2) ON CONFLICT DO NOTHING`,
            [inc, desc]);
        }

        // ART. 157 — FALTAS GRAVÍSIMAS (50 puntos)
        const art157 = [
          ['a','Agresión física contra cualquier miembro de la comunidad educativa, entiéndase, el o la directora, el personal, de las personas estudiantes o las personas encargadas legales de las personas estudiantes.'],
          ['b','Tenencia, difusión, distribución o comercio de imágenes o videos con contenidos de índole sexual, acoso, violencias en línea, acciones de contenido sexual, material de naturaleza acosadora, física o haciendo uso de herramientas tecnológicas como la Inteligencia Artificial que atente o viole la dignidad, seguridad e integridad humana.'],
          ['c','Ingestión reiterada de bebidas alcohólicas.'],
          ['d','Consumir o portar sustancias psicoactivas dentro del centro educativo, en actividades convocadas oficialmente o en cualquier otra de las circunstancias descritas en el artículo 148 de este reglamento.'],
          ['e','Distribuir, inducir o facilitar el uso de cualquier tipo de sustancias psicoactivas dentro del centro educativo, en actividades oficialmente convocadas o en cualesquiera de las circunstancias señaladas en el artículo 148 de este reglamento.'],
          ['f','Infringir daño en cualquiera de las diferentes manifestaciones de violencia incluido el bullying, acoso, por medio de comportamientos o conductas repetidas y abusivas con la intención de agredir a una o varias personas estudiantes de manera presencial o utilizando las tecnologías de la Información y la Comunicación (TIC) (Ciberbullying).'],
          ['g','Otras faltas que se consideren como gravísimas según la normativa interna del centro educativo.'],
        ];
        for (const [inc, desc] of art157) {
          await client.query(
            `INSERT INTO reac_catalogo (categoria, articulo, inciso, gravedad, puntos, descripcion) VALUES ('falta', 157, $1, 'gravisima', 50, $2) ON CONFLICT DO NOTHING`,
            [inc, desc]);
        }

        // ACCIONES CORRECTIVAS POR FALTAS GRAVES (art. 155)
        // El REAC 2026 establece las acciones directamente en el mismo
        // artículo de la falta. Las agrupamos como categoría aparte para
        // que aparezcan en el select correspondiente.
        const accGraves = [
          ['a','Traslado de la persona estudiante a otra sección, en aquellos ciclos, ofertas o modalidades que así lo permitan.'],
          ['b','Reparación de la ofensa verbal o moral a las personas, grupos internos o externos al centro educativo, mediante la oportuna retractación pública y las disculpas que correspondan, sin perjuicio de su integridad moral o física.'],
          ['c','Reparación o reposición del material o equipo que hubiera dañado.'],
          ['d','Inasistencia al centro educativo por un período de quince días naturales (aplicable a faltas incisos g, h, i, j del artículo 155).'],
        ];
        for (const [inc, desc] of accGraves) {
          await client.query(
            `INSERT INTO reac_catalogo (categoria, articulo, inciso, gravedad, descripcion) VALUES ('accion_correctiva', 155, $1, 'grave', $2) ON CONFLICT DO NOTHING`,
            [inc, desc]);
        }

        // ACCIONES CORRECTIVAS POR FALTAS MUY GRAVES (art. 156)
        const accMuyGraves = [
          ['a','Inasistencia al centro educativo por un período de veinte días naturales.'],
          ['b','Obligación de reparar, de manera verificable, el daño material, moral o personal causado a las personas, grupos o al centro educativo.'],
          ['c','Realización de acciones con carácter educativo y de interés institucional o comunal, verificables y proporcionales a la falta cometida.'],
        ];
        for (const [inc, desc] of accMuyGraves) {
          await client.query(
            `INSERT INTO reac_catalogo (categoria, articulo, inciso, gravedad, descripcion) VALUES ('accion_correctiva', 156, $1, 'muy_grave', $2) ON CONFLICT DO NOTHING`,
            [inc, desc]);
        }

        // ACCIONES CORRECTIVAS POR FALTAS GRAVÍSIMAS (art. 157)
        const accGravisimas = [
          ['a','Inasistencia al centro educativo por un período de treinta días naturales.'],
          ['b','Obligación de reparar, de manera verificable, el daño material, moral o personal causado a personas, grupos o al centro educativo.'],
          ['c','Realización de acciones con carácter educativo y de interés institucional o comunal, verificables y proporcionales a la falta cometida.'],
        ];
        for (const [inc, desc] of accGravisimas) {
          await client.query(
            `INSERT INTO reac_catalogo (categoria, articulo, inciso, gravedad, descripcion) VALUES ('accion_correctiva', 157, $1, 'gravisima', $2) ON CONFLICT DO NOTHING`,
            [inc, desc]);
        }

        // REBAJO DE PUNTOS DE CONDUCTA — Artículo 143 REAC 2026
        // El artículo 143 establece los rebajos según la gravedad:
        //   - muy leve = 5 puntos    (no aplica DP)
        //   - leve     = 10 puntos   (no aplica DP)
        //   - grave    = 20 puntos
        //   - muy grave= 30 puntos
        //   - gravísima= 50 puntos
        const rebajos = [
          ['a', 'grave',     20, 'Rebajo de veinte (20) puntos de la nota de conducta por falta grave (art. 143 REAC).'],
          ['b', 'muy_grave', 30, 'Rebajo de treinta (30) puntos de la nota de conducta por falta muy grave (art. 143 REAC).'],
          ['c', 'gravisima', 50, 'Rebajo de cincuenta (50) puntos de la nota de conducta por falta gravísima (art. 143 REAC).'],
        ];
        for (const [inc, grav, pts, desc] of rebajos) {
          await client.query(
            `INSERT INTO reac_catalogo (categoria, articulo, inciso, gravedad, puntos, descripcion) VALUES ('rebajo_puntos', 143, $1, $2, $3, $4) ON CONFLICT DO NOTHING`,
            [inc, grav, pts, desc]);
        }

        console.log(necesitaMigrar
          ? "✅ Catálogo REAC 2026 sembrado (migrado desde REAC 2025)"
          : "✅ Catálogo REAC 2026 sembrado");
      } else {
        console.log(`✅ Catálogo REAC 2026 ya estaba poblado (${existe.rows[0].n} incisos)`);
      }
    } catch (errCAT) {
      console.error("⚠️ Error sembrando catálogo REAC:", errCAT.message);
      // No re-lanzo: el sistema sigue funcionando aunque no haya catálogo
    }


    // ── MÓDULO DE INVENTARIO ──────────────────────────────────────────────
    // Sistema de control de inventarios para la Junta Administrativa.
    // - inv_productos: catálogo (código único, stock actual, stock mínimo)
    // - inv_entradas: registros de ingreso (suma al stock)
    // - inv_salidas: encabezado con persona que retira (referencia a usuarios)
    // - inv_salidas_detalle: cada producto retirado en esa salida
    // - inv_config: configuración (nombre de encargado, etc)
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS inv_productos (
          id            SERIAL PRIMARY KEY,
          codigo        TEXT UNIQUE NOT NULL,
          nombre        TEXT NOT NULL,
          descripcion   TEXT DEFAULT '',
          categoria     TEXT DEFAULT 'General',
          unidad        TEXT DEFAULT 'Unidad',
          stock_actual  INTEGER NOT NULL DEFAULT 0,
          stock_minimo  INTEGER NOT NULL DEFAULT 0,
          activo        BOOLEAN DEFAULT true,
          created_at    TIMESTAMP DEFAULT NOW()
        )
      `);
      console.log("✅ Inventario: tabla inv_productos lista");

      await client.query(`
        CREATE TABLE IF NOT EXISTS inv_entradas (
          id            SERIAL PRIMARY KEY,
          producto_id   INTEGER NOT NULL REFERENCES inv_productos(id),
          cantidad      INTEGER NOT NULL CHECK(cantidad > 0),
          proveedor     TEXT DEFAULT '',
          observaciones TEXT DEFAULT '',
          registrado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
          fecha         DATE DEFAULT CURRENT_DATE,
          created_at    TIMESTAMP DEFAULT NOW()
        )
      `);
      console.log("✅ Inventario: tabla inv_entradas lista");

      await client.query(`
        CREATE TABLE IF NOT EXISTS inv_salidas (
          id              SERIAL PRIMARY KEY,
          usuario_retira  INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
          persona_nombre  TEXT NOT NULL,
          persona_cedula  TEXT DEFAULT '',
          departamento    TEXT DEFAULT '',
          motivo          TEXT DEFAULT '',
          fecha           DATE NOT NULL,
          hora            TEXT NOT NULL,
          registrado_por  INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
          created_at      TIMESTAMP DEFAULT NOW()
        )
      `);
      console.log("✅ Inventario: tabla inv_salidas lista");

      await client.query(`
        CREATE TABLE IF NOT EXISTS inv_salidas_detalle (
          id          SERIAL PRIMARY KEY,
          salida_id   INTEGER NOT NULL REFERENCES inv_salidas(id) ON DELETE CASCADE,
          producto_id INTEGER NOT NULL REFERENCES inv_productos(id),
          cantidad    INTEGER NOT NULL CHECK(cantidad > 0)
        )
      `);
      console.log("✅ Inventario: tabla inv_salidas_detalle lista");

      // Migración aditiva: columna serial_id en detalle de salidas (opcional).
      // Cuando una salida lleva un serial específico, queda enlazado para ver
      // en el historial qué serie físicamente se entregó.
      await client.query(`ALTER TABLE inv_salidas_detalle ADD COLUMN IF NOT EXISTS serial_id INTEGER`);

      // ── inv_seriales: registro individual de cada unidad serializada ──
      // Un producto puede tener 0..N seriales. El campo es opcional —
      // productos como "lapiceros" no necesitan, pero "impresoras" sí.
      // estado: 'disponible' (en bodega) / 'entregado' (salió, link a salida).
      await client.query(`
        CREATE TABLE IF NOT EXISTS inv_seriales (
          id           SERIAL PRIMARY KEY,
          producto_id  INTEGER NOT NULL REFERENCES inv_productos(id) ON DELETE CASCADE,
          serial       TEXT NOT NULL,
          notas        TEXT DEFAULT '',
          estado       TEXT NOT NULL DEFAULT 'disponible' CHECK(estado IN ('disponible','entregado')),
          entrada_id   INTEGER REFERENCES inv_entradas(id) ON DELETE SET NULL,
          salida_id    INTEGER REFERENCES inv_salidas(id) ON DELETE SET NULL,
          created_at   TIMESTAMP DEFAULT NOW(),
          UNIQUE(producto_id, serial)
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_inv_seriales_prod ON inv_seriales(producto_id, estado)`);
      console.log("✅ Inventario: tabla inv_seriales lista");

      await client.query(`
        CREATE TABLE IF NOT EXISTS inv_config (
          clave TEXT PRIMARY KEY,
          valor TEXT NOT NULL
        )
      `);
      // Sembrar config inicial si no existe
      await client.query(`
        INSERT INTO inv_config (clave, valor)
        VALUES ('encargado_entradas', 'Encargado de Bodega')
        ON CONFLICT (clave) DO NOTHING
      `);
      console.log("✅ Inventario: tabla inv_config lista");

      console.log("✅ Tablas de Inventario listas");
    } catch (errINV) {
      console.error("❌❌❌ ERROR CREANDO TABLAS INVENTARIO ❌❌❌");
      console.error("   Código:", errINV.code);
      console.error("   Mensaje:", errINV.message);
      throw errINV;
    }


    // Las materias deben existir antes de crear materia_regla_evaluacion.
    // Antes se sembraban al final de initDB: en una instalación nueva el
    // primer arranque intentaba mapear Biología, Física, Química y las demás
    // cuando todavía no existían, y la regla aparecía recién tras reiniciar.
    for (const materia of [...MATERIAS_DEFAULT,'Inglés Conversacional','Diseño Publicitario']) {
      await client.query("INSERT INTO materias (nombre) VALUES ($1) ON CONFLICT DO NOTHING", [materia]);
    }

    // ── MÓDULO DE CALIFICACIONES ──────────────────────────────────────────
    // Catálogo OFICIAL de evaluación según el REAC 2026 (porcentajes fijos).
    // No es editable por el profesor — solo informativo. Los porcentajes los
    // define el MEP. Si el REAC cambia en años futuros, se actualiza acá.
    //
    // Cada regla aplica a un rango de niveles (nivel_min..nivel_max) y a una
    // lista de nombres de materia. El sistema busca la regla por (materia, nivel).
    //
    // IMPORTANTE: se elimina la tabla anterior configuracion_calificacion que
    // permitía configurar % manualmente — el REAC no permite eso. Si tenía
    // datos, se descartan (Fase 1 estaba en pruebas).
    await client.query(`DROP TABLE IF EXISTS configuracion_calificacion CASCADE`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS materia_evaluacion_oficial (
        id                  SERIAL PRIMARY KEY,
        codigo              TEXT UNIQUE NOT NULL,
        descripcion         TEXT NOT NULL,
        nivel_min           INTEGER NOT NULL,
        nivel_max           INTEGER NOT NULL,
        porc_cotidiano      NUMERIC(5,2) NOT NULL DEFAULT 0,
        porc_tareas         NUMERIC(5,2) NOT NULL DEFAULT 0,
        porc_pruebas        NUMERIC(5,2) NOT NULL DEFAULT 0,
        porc_proyectos      NUMERIC(5,2) NOT NULL DEFAULT 0,
        porc_asistencia     NUMERIC(5,2) NOT NULL DEFAULT 0,
        cantidad_pruebas    INTEGER DEFAULT 0,
        cantidad_proyectos  INTEGER DEFAULT 0,
        proyecto_o_prueba   BOOLEAN DEFAULT false,
        notas               TEXT
      )
    `);

    // Tabla puente: qué materias del catálogo `materias` usan cada regla.
    // Esto permite agregar/quitar materias sin modificar la regla.
    await client.query(`
      CREATE TABLE IF NOT EXISTS materia_regla_evaluacion (
        id           SERIAL PRIMARY KEY,
        materia_id   INTEGER NOT NULL REFERENCES materias(id) ON DELETE CASCADE,
        regla_id     INTEGER NOT NULL REFERENCES materia_evaluacion_oficial(id) ON DELETE CASCADE,
        nivel_min    INTEGER NOT NULL,
        nivel_max    INTEGER NOT NULL,
        UNIQUE(materia_id, nivel_min, nivel_max)
      )
    `);

    // Sembrar reglas oficiales REAC 2026 (idempotente: ON CONFLICT DO NOTHING)
    const reglas = [
      // 7°-9°
      { cod:'acad_7_9',     desc:'Académica básica (7°-9°)',         lvl:[7,9],   pc:45, pt:10, pp:40, ppr:0,  pa:5, np:2, npr:0, op:false,
        nota:'2 pruebas obligatorias (20% c/u)' },
      { cod:'religiosa_7_9',desc:'Ética y Valores (7°-9°)',          lvl:[7,9],   pc:70, pt:25, pp:0,  ppr:0,  pa:5, np:0, npr:0, op:false,
        nota:'Sin pruebas ni proyectos' },
      { cod:'practica_7_9', desc:'Práctica (7°-9°)',                  lvl:[7,9],   pc:60, pt:10, pp:0,  ppr:25, pa:5, np:0, npr:1, op:false,
        nota:'1 proyecto (25%)' },
      { cod:'taller_7_9',   desc:'Talleres semestrales (Hogar / Industriales)', lvl:[7,9], pc:45, pt:10, pp:0, ppr:40, pa:5, np:0, npr:1, op:false,
        nota:'1 proyecto (40%) — Nota única semestral' },
      { cod:'civica_7_9',   desc:'Educación Cívica (7°-9°)',          lvl:[7,9],   pc:45, pt:10, pp:0,  ppr:40, pa:5, np:0, npr:1, op:false,
        nota:'1 proyecto (40%)' },
      { cod:'tecno_7_9',    desc:'Formación Tecnológica (7°-9°)',     lvl:[7,9],   pc:45, pt:10, pp:0,  ppr:40, pa:5, np:0, npr:1, op:false,
        nota:'1 proyecto (40%)' },
      { cod:'idioma_7_9',   desc:'Inglés/Francés (7°-9°)',           lvl:[7,9],   pc:45, pt:10, pp:40, ppr:0,  pa:5, np:2, npr:0, op:false,
        nota:'2 pruebas obligatorias (20% c/u)' },
      // 10°-11°
      { cod:'acad_10_11',   desc:'Académica (10°-11°)',               lvl:[10,11], pc:35, pt:10, pp:50, ppr:0,  pa:5, np:2, npr:0, op:false,
        nota:'2 pruebas obligatorias (25% c/u)' },
      { cod:'practica_10_11',desc:'Práctica (10°-11°)',               lvl:[10,11], pc:45, pt:10, pp:0,  ppr:40, pa:5, np:0, npr:1, op:false,
        nota:'1 proyecto (40%)' },
      { cod:'civica_10_11', desc:'Educación Cívica (10°-11°)',        lvl:[10,11], pc:35, pt:10, pp:20, ppr:30, pa:5, np:1, npr:1, op:false,
        nota:'1 prueba (20%) + 1 proyecto (30%)' },
      { cod:'religiosa_10_11',desc:'Ética y Valores (10°-11°)',       lvl:[10,11], pc:70, pt:25, pp:0,  ppr:0,  pa:5, np:0, npr:0, op:false,
        nota:'Sin pruebas ni proyectos' },
      { cod:'paz_10_11',    desc:'Filosofía/Psicología (10°-11°)',    lvl:[10,11], pc:45, pt:10, pp:0,  ppr:40, pa:5, np:0, npr:1, op:false,
        nota:'1 proyecto (40%)' },
      { cod:'tecno_10_11',  desc:'Tecnologías Diversificadas (10°-11°)',lvl:[10,11],pc:35, pt:10, pp:50, ppr:0,  pa:5, np:2, npr:0, op:false,
        nota:'Mínimo 2 pruebas (50% total)' },
      { cod:'musica_7_11',  desc:'Música (7°-11°)',                    lvl:[7,11], pc:45, pt:10, pp:0,  ppr:40, pa:5, np:0, npr:1, op:false,
        nota:'1 proyecto (40%) — misma distribución de 7° a 11°' },
    ];
    for(const r of reglas){
      await client.query(`
        INSERT INTO materia_evaluacion_oficial
          (codigo, descripcion, nivel_min, nivel_max,
           porc_cotidiano, porc_tareas, porc_pruebas, porc_proyectos, porc_asistencia,
           cantidad_pruebas, cantidad_proyectos, proyecto_o_prueba, notas)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
        ON CONFLICT (codigo) DO UPDATE SET
          descripcion=EXCLUDED.descripcion,
          porc_cotidiano=EXCLUDED.porc_cotidiano,
          porc_tareas=EXCLUDED.porc_tareas,
          porc_pruebas=EXCLUDED.porc_pruebas,
          porc_proyectos=EXCLUDED.porc_proyectos,
          porc_asistencia=EXCLUDED.porc_asistencia,
          cantidad_pruebas=EXCLUDED.cantidad_pruebas,
          cantidad_proyectos=EXCLUDED.cantidad_proyectos,
          proyecto_o_prueba=EXCLUDED.proyecto_o_prueba,
          notas=EXCLUDED.notas
      `, [r.cod, r.desc, r.lvl[0], r.lvl[1], r.pc, r.pt, r.pp, r.ppr, r.pa, r.np, r.npr, r.op, r.nota]);
    }

    // Mapeo materia → regla (por nivel)
    // Si una materia se usa en distintos niveles con reglas distintas, se inserta dos veces.
    // Música tiene una sola distribución de 7° a 11°. Se borran rangos viejos
    // antes de insertar el rango único para que una instalación actualizada no
    // conserve dos reglas aplicables al mismo nivel.
    await client.query(`
      DELETE FROM materia_regla_evaluacion mre
      USING materias mat
      WHERE mre.materia_id=mat.id AND mat.nombre='Música'
    `);
    const mapeoMaterias = [
      // 7°-9° académicas
      { materia:'Matemática',          regla:'acad_7_9',     lvl:[7,9] },
      { materia:'Español',             regla:'acad_7_9',     lvl:[7,9] },
      { materia:'Estudios Sociales',   regla:'acad_7_9',     lvl:[7,9] },
      { materia:'Ciencias',            regla:'acad_7_9',     lvl:[7,9] },
      { materia:'Inglés',              regla:'idioma_7_9',   lvl:[7,9] },
      { materia:'Francés',             regla:'idioma_7_9',   lvl:[7,9] },
      // 7°-9° religiosa
      { materia:'Ética y Valores',     regla:'religiosa_7_9',lvl:[7,9] },
      // 7°-9° práctica
      { materia:'Educación Física',    regla:'practica_7_9', lvl:[7,9] },
      { materia:'Educación para el Hogar',regla:'taller_7_9', lvl:[7,9] },
      { materia:'Artes Industriales',  regla:'taller_7_9',   lvl:[7,9] },
      { materia:'Artes Plásticas',     regla:'practica_7_9', lvl:[7,9] },
      { materia:'Música',              regla:'musica_7_11',  lvl:[7,11] },
      // 7°-9° cívica
      { materia:'Cívica',              regla:'civica_7_9',   lvl:[7,9] },
      // 7°-9° tecnológica
      { materia:'Informática Educativa',regla:'tecno_7_9',   lvl:[7,9] },

      // 10°-11° académicas
      { materia:'Matemática',          regla:'acad_10_11',   lvl:[10,11] },
      { materia:'Español',             regla:'acad_10_11',   lvl:[10,11] },
      { materia:'Estudios Sociales',   regla:'acad_10_11',   lvl:[10,11] },
      { materia:'Biología',            regla:'acad_10_11',   lvl:[10,11] },
      { materia:'Física Matemática',   regla:'acad_10_11',   lvl:[10,11] },
      { materia:'Química',             regla:'acad_10_11',   lvl:[10,11] },
      { materia:'Inglés',              regla:'acad_10_11',   lvl:[10,11] },
      { materia:'Francés',             regla:'acad_10_11',   lvl:[10,11] },
      // 10°-11° práctica
      { materia:'Educación Física',    regla:'practica_10_11',lvl:[10,11] },
      { materia:'Artes Plásticas',     regla:'practica_10_11',lvl:[10,11] },
      // 10°-11° cívica
      { materia:'Cívica',              regla:'civica_10_11', lvl:[10,11] },
      // 10°-11° religiosa
      { materia:'Ética y Valores',     regla:'religiosa_10_11',lvl:[10,11] },
      // 10°-11° filosofía/psicología
      { materia:'Educación para la Paz',regla:'paz_10_11',   lvl:[10,11] },
      // 10°-11° tecnologías
      { materia:'Inglés Conversacional',regla:'tecno_10_11', lvl:[10,11] },
      { materia:'Diseño Publicitario', regla:'tecno_10_11',  lvl:[10,11] },
      // Filosofía y Psicología si existen como materias separadas
      { materia:'Filosofía',           regla:'paz_10_11',    lvl:[10,11] },
      { materia:'Psicología',          regla:'paz_10_11',    lvl:[10,11] },
    ];

    for(const m of mapeoMaterias){
      try{
        await client.query(`
          INSERT INTO materia_regla_evaluacion (materia_id, regla_id, nivel_min, nivel_max)
          SELECT mat.id, reg.id, $3, $4
          FROM materias mat
          CROSS JOIN materia_evaluacion_oficial reg
          WHERE mat.nombre = $1 AND reg.codigo = $2
          ON CONFLICT (materia_id, nivel_min, nivel_max) DO UPDATE SET regla_id = EXCLUDED.regla_id
        `, [m.materia, m.regla, m.lvl[0], m.lvl[1]]);
      }catch(e){
        console.log(`Mapeo ${m.materia} → ${m.regla}:`, e.message);
      }
    }

    // Guía es el espacio desde el que se acompaña la Conducta, no una segunda
    // materia calificable. Su nota es la nota de Conducta que se calcula desde
    // las boletas y el TES. Orientación no lleva calificación. Limpiar cualquier
    // mapeo heredado evita que instalaciones antiguas intenten crear promedios
    // REAC independientes o dupliquen Conducta en Convocatoria.
    await client.query(`
      DELETE FROM materia_regla_evaluacion mre
      USING materias mat
      WHERE mre.materia_id=mat.id
        AND mat.nombre IN ('Guía','Orientación')
    `);

    // ── MÓDULO DE CALIFICACIONES (Fase 2) ─────────────────────────────────
    // Evaluaciones concretas: cada examen, tarea, cotidiano o proyecto que
    // el profesor registra para una asignación específica.
    await client.query(`
      CREATE TABLE IF NOT EXISTS evaluaciones (
        id            SERIAL PRIMARY KEY,
        profesor_id   INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        seccion_id    INTEGER NOT NULL REFERENCES secciones(id) ON DELETE CASCADE,
        materia_id    INTEGER NOT NULL REFERENCES materias(id) ON DELETE CASCADE,
        subgrupo      TEXT DEFAULT NULL,
        periodo       TEXT NOT NULL CHECK(periodo IN ('I Período','II Período')),
        tipo          TEXT NOT NULL CHECK(tipo IN ('examen','tarea','cotidiano','proyecto')),
        nombre        TEXT NOT NULL,
        descripcion   TEXT,
        fecha         DATE NOT NULL,
        puntaje_total NUMERIC(7,2),
        created_at    TIMESTAMP DEFAULT NOW(),
        updated_at    TIMESTAMP DEFAULT NOW()
      )
    `);
    await client.query(`ALTER TABLE evaluaciones ADD COLUMN IF NOT EXISTS anio INTEGER`);
    await client.query(`UPDATE evaluaciones ev SET anio=COALESCE(
      (SELECT al.anio FROM anios_lectivos al
       WHERE ev.fecha BETWEEN al.periodo_i_inicio AND al.periodo_i_fin
          OR ev.fecha BETWEEN al.periodo_ii_inicio AND al.periodo_ii_fin
       ORDER BY (al.anio=EXTRACT(YEAR FROM ev.fecha)::int) DESC, al.anio DESC LIMIT 1),
      EXTRACT(YEAR FROM ev.fecha)::int) WHERE ev.anio IS NULL`);
    await client.query(`ALTER TABLE evaluaciones ALTER COLUMN anio SET NOT NULL`);

    // Para tareas: fecha cuando el profe asignó la tarea. La columna `fecha`
    // se interpreta como fecha de entrega. Para los demás tipos, fecha_asignacion
    // queda en NULL.
    await client.query(`ALTER TABLE evaluaciones ADD COLUMN IF NOT EXISTS fecha_asignacion DATE DEFAULT NULL`);

    // Para tipo 'examen': porcentaje fijo que vale esa prueba específica.
    // Ej: si la materia tiene 40% en pruebas y son 2 exámenes, cada profe
    // define cuánto vale cada uno (típicamente 20+20, pero puede ser 25+15).
    // NULL para tipos que no son examen.
    await client.query(`ALTER TABLE evaluaciones ADD COLUMN IF NOT EXISTS valor_porcentual NUMERIC(5,2) DEFAULT NULL`);

    // Backfill: para exámenes que quedaron con valor_porcentual=NULL (creados
    // antes de que se agregara este campo), asignar automáticamente uno
    // basado en el peso de pruebas del REAC de la materia, dividido entre
    // los exámenes existentes del mismo profe/asignación/período. Esto
    // evita que el cálculo de promedios caiga en "modo legacy" y dé notas
    // inconsistentes cuando hay exámenes sin nota registrada. Se corre solo
    // una vez por examen (si ya tiene valor guardado, no se toca).
    try {
      await client.query(`
        WITH grupos AS (
          SELECT
            ev.profesor_id, ev.seccion_id, ev.materia_id,
            COALESCE(ev.subgrupo,'') AS sg, ev.periodo, ev.anio,
            s.nivel,
            COUNT(*) FILTER (WHERE ev.tipo='examen') AS cant_ex
          FROM evaluaciones ev
          JOIN secciones s ON s.id = ev.seccion_id
          WHERE ev.tipo='examen'
          GROUP BY ev.profesor_id, ev.seccion_id, ev.materia_id,
                   COALESCE(ev.subgrupo,''), ev.periodo, ev.anio, s.nivel
        ),
        pesos AS (
          SELECT g.*, reg.porc_pruebas
          FROM grupos g
          JOIN materia_regla_evaluacion mre
            ON mre.materia_id = g.materia_id
            AND g.nivel BETWEEN mre.nivel_min AND mre.nivel_max
          JOIN materia_evaluacion_oficial reg ON reg.id = mre.regla_id
          WHERE reg.porc_pruebas > 0 AND g.cant_ex > 0
        )
        UPDATE evaluaciones ev
        SET valor_porcentual = ROUND((p.porc_pruebas / p.cant_ex)::numeric, 2)
        FROM pesos p
        WHERE ev.tipo = 'examen'
          AND ev.valor_porcentual IS NULL
          AND ev.profesor_id = p.profesor_id
          AND ev.seccion_id  = p.seccion_id
          AND ev.materia_id  = p.materia_id
          AND COALESCE(ev.subgrupo,'') = p.sg
          AND ev.periodo = p.periodo AND ev.anio=p.anio
      `);
    } catch(e) {
      console.warn("Backfill valor_porcentual:", e.message);
    }

    // Índice para listar rápido por asignación
    await client.query(`CREATE INDEX IF NOT EXISTS idx_eval_asig_anio ON evaluaciones(profesor_id, seccion_id, materia_id, periodo, anio)`);

    // Indicadores: solo para tarea/cotidiano/proyecto. Cada uno aporta puntos al total.
    await client.query(`
      CREATE TABLE IF NOT EXISTS indicadores (
        id              SERIAL PRIMARY KEY,
        evaluacion_id   INTEGER NOT NULL REFERENCES evaluaciones(id) ON DELETE CASCADE,
        orden           INTEGER NOT NULL DEFAULT 1,
        descripcion     TEXT NOT NULL,
        puntaje_maximo  INTEGER NOT NULL DEFAULT 3 CHECK(puntaje_maximo > 0)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_indicador_eval ON indicadores(evaluacion_id, orden)`);

    // Notas para EXAMENES (directo: puntos obtenidos del total)
    await client.query(`
      CREATE TABLE IF NOT EXISTS notas_examen (
        evaluacion_id    INTEGER NOT NULL REFERENCES evaluaciones(id) ON DELETE CASCADE,
        estudiante_id    INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        puntos_obtenidos NUMERIC(7,2),
        updated_at       TIMESTAMP DEFAULT NOW(),
        PRIMARY KEY (evaluacion_id, estudiante_id)
      )
    `);

    // Notas por INDICADOR (para tarea/cotidiano/proyecto)
    await client.query(`
      CREATE TABLE IF NOT EXISTS notas_indicador (
        evaluacion_id   INTEGER NOT NULL REFERENCES evaluaciones(id) ON DELETE CASCADE,
        indicador_id    INTEGER NOT NULL REFERENCES indicadores(id) ON DELETE CASCADE,
        estudiante_id   INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        puntaje         INTEGER,
        updated_at      TIMESTAMP DEFAULT NOW(),
        PRIMARY KEY (evaluacion_id, indicador_id, estudiante_id)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_notas_ind_est ON notas_indicador(estudiante_id, evaluacion_id)`);

    await client.query("ALTER TABLE evaluaciones ADD COLUMN IF NOT EXISTS aviso_familias_en TIMESTAMPTZ");
    await client.query(`
      CREATE TABLE IF NOT EXISTS evaluaciones_notas_publicadas (
        evaluacion_id INTEGER NOT NULL REFERENCES evaluaciones(id) ON DELETE CASCADE,
        estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        nota JSONB NOT NULL,
        publicada_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (evaluacion_id, estudiante_id)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_notas_publicadas_est
      ON evaluaciones_notas_publicadas(estudiante_id,evaluacion_id)`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS evaluaciones_observaciones_publicadas (
        evaluacion_id INTEGER NOT NULL REFERENCES evaluaciones(id) ON DELETE CASCADE,
        estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        contenido JSONB NOT NULL,
        publicada_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (evaluacion_id, estudiante_id)
      );
      CREATE INDEX IF NOT EXISTS idx_obs_publicadas_est
        ON evaluaciones_observaciones_publicadas(estudiante_id,evaluacion_id);
    `);
    // Las observaciones que ya eran visibles conservan su texto y fecha de publicación.
    await client.query(`
      WITH migradas AS (
        INSERT INTO evaluaciones_observaciones_publicadas(evaluacion_id,estudiante_id,contenido,publicada_en)
        SELECT evaluacion_id,estudiante_id,jsonb_build_object(
          'nombre',nota->>'nombre','fecha',nota->>'fecha','tipo',nota->>'tipo',
          'periodo',nota->>'periodo','observacion',nota->>'observacion'),publicada_en
        FROM evaluaciones_notas_publicadas WHERE nota->>'observacion' ~ '[^[:space:]]'
        ON CONFLICT (evaluacion_id,estudiante_id) DO NOTHING
      )
      UPDATE evaluaciones_notas_publicadas SET nota=nota-'observacion' WHERE nota ? 'observacion'
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS evaluacion_observaciones (
        evaluacion_id   INTEGER NOT NULL REFERENCES evaluaciones(id) ON DELETE CASCADE,
        estudiante_id   INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        observacion     TEXT NOT NULL DEFAULT '',
        registrado_por  INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        updated_at      TIMESTAMP DEFAULT NOW(),
        PRIMARY KEY(evaluacion_id,estudiante_id)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_eval_obs_estudiante
      ON evaluacion_observaciones(estudiante_id,evaluacion_id)`);

    // ── MÓDULO DE CALIFICACIONES (Fase 3) ─────────────────────────────────
    // Tabla para registrar cuándo un profesor cierra el período de una de sus
    // asignaciones. Si existe el registro con reabierto_en NULL, el período
    // está cerrado (notas read-only). Si reabierto_en está lleno, vuelve a
    // estar abierto. Historial completo de cierres y reaperturas.
    await client.query(`
      CREATE TABLE IF NOT EXISTS periodos_cerrados (
        id            SERIAL PRIMARY KEY,
        profesor_id   INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        seccion_id    INTEGER NOT NULL REFERENCES secciones(id) ON DELETE CASCADE,
        materia_id    INTEGER NOT NULL REFERENCES materias(id) ON DELETE CASCADE,
        subgrupo      TEXT DEFAULT NULL,
        periodo       TEXT NOT NULL CHECK(periodo IN ('I Período','II Período')),
        cerrado_en    TIMESTAMP NOT NULL DEFAULT NOW(),
        cerrado_por   INTEGER REFERENCES usuarios(id),
        reabierto_en  TIMESTAMP DEFAULT NULL,
        reabierto_por INTEGER REFERENCES usuarios(id),
        motivo_reapertura TEXT DEFAULT NULL
      )
    `);
    await client.query(`ALTER TABLE periodos_cerrados ADD COLUMN IF NOT EXISTS anio INTEGER`);
    await client.query(`UPDATE periodos_cerrados pc SET anio=COALESCE(
      (SELECT ca.anio_origen FROM cierres_anio ca
       WHERE pc.cerrado_en<ca.aplicado_at
         AND ca.anio_origen BETWEEN EXTRACT(YEAR FROM pc.cerrado_en)::int-1 AND EXTRACT(YEAR FROM pc.cerrado_en)::int
       ORDER BY ca.aplicado_at LIMIT 1),
      EXTRACT(YEAR FROM pc.cerrado_en)::int) WHERE pc.anio IS NULL`);
    await client.query(`ALTER TABLE periodos_cerrados ALTER COLUMN anio SET NOT NULL`);

    // Índice parcial: solo períodos actualmente cerrados (consulta más común)
    await client.query(`CREATE INDEX IF NOT EXISTS idx_periodo_cerrado_anio ON periodos_cerrados(profesor_id, seccion_id, materia_id, subgrupo, periodo, anio) WHERE reabierto_en IS NULL`);

    // Actualizar CHECK de infracciones
    await client.query(`ALTER TABLE infracciones DROP CONSTRAINT IF EXISTS infracciones_tipo_check`);
    await client.query(`ALTER TABLE infracciones ADD CONSTRAINT infracciones_tipo_check CHECK(tipo IN ('muy_leve','leve','grave','muy_grave','gravisima'))`);

    // Nuevas infracciones
    const infMuyGrave = await client.query("SELECT COUNT(*) AS c FROM infracciones WHERE tipo='muy_grave'");
    if (parseInt(infMuyGrave.rows[0].c) === 0) {
      const nuevas = [
        { tipo:'muy_grave', puntos:35, desc:'Daño contra los bienes del centro educativo relacionados con el ornato, equipo tecnológico, herramientas, mobiliario, infraestructura o cualquier otro activo.' },
        { tipo:'muy_grave', puntos:35, desc:'Sustracción de bienes del centro educativo o bienes personales de los miembros de la comunidad educativa.' },
        { tipo:'muy_grave', puntos:35, desc:'Uso sin consentimiento de las pertenencias de personas integrantes de la comunidad educativa.' },
        { tipo:'muy_grave', puntos:35, desc:'Uso del lenguaje vulgar o soez, así como trato irrespetuoso hacia el director, personal docente, estudiantes, encargados legales u otros miembros de la comunidad educativa.' },
        { tipo:'muy_grave', puntos:35, desc:'Colocar letreros, dibujos o gráficos no autorizados en la infraestructura, mobiliario u otros bienes del centro educativo.' },
        { tipo:'muy_grave', puntos:35, desc:'Alterar, falsificar o plagiar pruebas o cualquier otro tipo de trabajo académico.' },
        { tipo:'muy_grave', puntos:35, desc:'Sustraer, reproducir, distribuir o divulgar las pruebas antes de su aplicación.' },
        { tipo:'muy_grave', puntos:35, desc:'Portar, consumir, fumar o vapear cigarrillos, sistemas electrónicos de administración de nicotina (SEAN) o dispositivos similares.' },
        { tipo:'muy_grave', puntos:35, desc:'Portar o ingerir bebidas con contenido alcohólico.' },
        { tipo:'muy_grave', puntos:35, desc:'Ingresar al centro educativo en estado de ebriedad o bajo signos de ingesta de bebidas alcohólicas u otras sustancias psicoactivas.' },
        { tipo:'muy_grave', puntos:35, desc:'Uso de dispositivos móviles u otros medios tecnológicos que interfieran en el proceso de aprendizaje sin autorización de la persona docente.' },
        { tipo:'gravisima', puntos:50, desc:'Agresión física contra cualquier miembro de la comunidad educativa.' },
        { tipo:'gravisima', puntos:50, desc:'Tenencia, difusión, distribución o comercio de imágenes o videos con contenidos de índole sexual, acoso, violencias en línea o material que atente contra la dignidad e integridad humana.' },
        { tipo:'gravisima', puntos:50, desc:'Ingestión reiterada de bebidas alcohólicas.' },
        { tipo:'gravisima', puntos:50, desc:'Consumir o portar sustancias psicoactivas dentro del centro educativo o en actividades convocadas oficialmente.' },
        { tipo:'gravisima', puntos:50, desc:'Distribuir, inducir o facilitar el uso de cualquier tipo de sustancias psicoactivas dentro del centro educativo o en actividades convocadas.' },
        { tipo:'gravisima', puntos:50, desc:'Infringir daño en cualquiera de las manifestaciones de violencia, incluyendo bullying y acoso, de manera presencial o mediante tecnologías de la información y comunicación.' },
      ];
      for (const inf of nuevas) {
        await client.query("INSERT INTO infracciones (tipo, puntos, descripcion) VALUES ($1,$2,$3)", [inf.tipo, inf.puntos, inf.desc]);
      }
      console.log("✅ Nuevas infracciones cargadas");
    }
    // ── CORREGIR INFRACCIONES MUY GRAVES (Art. 156 REAC) ──────────────────
    // Las muy_grave estaban mal — eran copias de las graves. Se reemplazan con Art. 156
    try {
      // No eliminar — actualizar descripción de las que tienen referencias (FK)
      // Solo insertar las que faltan según Art. 156
      await client.query("UPDATE infracciones SET descripcion='Falta muy grave (Art. 156 REAC)' WHERE tipo='muy_grave' AND descripcion NOT LIKE '%Art. 156%' AND id IN (SELECT infraccion_id FROM boletas_conducta)");
      // Eliminar solo las que NO tienen referencias en boletas
      await client.query("DELETE FROM infracciones WHERE tipo='muy_grave' AND id NOT IN (SELECT DISTINCT infraccion_id FROM boletas_conducta WHERE infraccion_id IS NOT NULL)");
      const muyGraves = [
        "Incentivar o participar en la escenificación pública de conductas que atenten contra la dignidad, seguridad e integridad de cualquier persona.",
        "Impedir que otros miembros de la comunidad educativa participen en el normal desarrollo de las actividades regulares del centro educativo, así como incitar a otros a actuar con idénticos propósitos, entre los que se contempla el cierre del centro educativo.",
        "Incitación a los compañeros a que participen en acciones que perjudiquen la salud, seguridad individual o colectiva.",
        "Portar armas, explosivos, objetos o sustancias peligrosas que pongan en peligro la integridad y seguridad de algún miembro de la comunidad educativa. Así como el uso inadecuado de materiales diseñados para fines didácticos con otros propósitos que constituyan un riesgo.",
        "Cualquier tipo de acción discriminatoria asociada a género, edad, raza u origen étnico o nacional, condición socioeconómica o cualquier otra que viole la dignidad humana, incluidas aquellas realizadas mediante mecanismos o dispositivos tecnológicos.",
        "Realizar, grabar, distribuir o ser cómplice en actos de violencia en todas sus manifestaciones: bullying, acoso, violencia psicológica y violencia material entre estudiantes dentro del centro educativo, incluyendo el uso de dispositivos electrónicos para registrar y difundir actos de agresión presencial o cibernética.",
        "Sustracción, alteración o falsificación de documentos oficiales.",
        "Otras faltas que se consideren como muy graves según la normativa interna del centro educativo."
      ];
      for(const desc of muyGraves){
        await client.query("INSERT INTO infracciones (tipo, puntos, descripcion) VALUES ($1,$2,$3)", ['muy_grave', 35, desc]);
      }
      console.log("✅ Infracciones muy_grave corregidas (Art. 156 REAC)");
    } catch(e) { console.log("muy_grave migration:", e.message); }

    // ── AGREGAR FALTA MUY LEVE FALTANTE (Art. 153d) ───────────────────────
    try {
      const d = await client.query("SELECT COUNT(*) AS c FROM infracciones WHERE tipo='muy_leve'");
      if(parseInt(d.rows[0].c) < 4) {
        await client.query("INSERT INTO infracciones (tipo, puntos, descripcion) VALUES ($1,$2,$3)",
          ['muy_leve', 5, 'Otras faltas que se consideren como muy leves según la normativa interna del centro educativo.']);
      }
    } catch(e) {}

    // ── HORARIOS POR SECCIÓN (grilla 12 lecciones × 5 días, por año) ─────
    // El horario es ANUAL (campo anio permite archivar y arrancar limpio en 2027).
    // Cada celda referencia una asignación existente (profe+materia) o queda libre.
    await client.query(`
      CREATE TABLE IF NOT EXISTS horarios (
        id            SERIAL PRIMARY KEY,
        anio          INTEGER NOT NULL,
        seccion_id    INTEGER REFERENCES secciones(id) ON DELETE CASCADE,
        dia           INTEGER NOT NULL CHECK(dia BETWEEN 1 AND 5),
        leccion       INTEGER NOT NULL CHECK(leccion BETWEEN 1 AND 12),
        asignacion_id INTEGER REFERENCES asignaciones(id) ON DELETE SET NULL,
        materia_texto TEXT DEFAULT NULL,
        aula          TEXT DEFAULT NULL
      )
    `);
    // El UNIQUE viejo restringía a una única asignación por celda. Se elimina
    // para permitir combinaciones tipo Hogar+Industriales en la misma hora.
    // Permitir múltiples asignaciones en la misma celda (Hogar+Industriales, etc.)
    // Se quita CUALQUIER constraint UNIQUE/EXCLUSION que impida tener más de una
    // fila por (anio, seccion_id, dia, leccion). Se hace por dos vías:
    // 1) nombre autogenerado típico de Postgres
    // 2) búsqueda por definición en pg_constraint
    // 3) por si acaso, drop de índices UNIQUE que apunten al mismo grupo de columnas
    await client.query(`DO $$
      DECLARE r RECORD;
      BEGIN
        -- Drop de constraints UNIQUE / EXCLUDE en la tabla horarios
        FOR r IN
          SELECT conname FROM pg_constraint
          WHERE conrelid = 'horarios'::regclass
            AND contype IN ('u','x')
        LOOP
          EXECUTE format('ALTER TABLE horarios DROP CONSTRAINT %I', r.conname);
        END LOOP;
        -- Drop de índices UNIQUE que no sean el de la clave primaria
        FOR r IN
          SELECT indexname FROM pg_indexes
          WHERE tablename = 'horarios'
            AND indexdef ILIKE '%UNIQUE%'
            AND indexname <> 'horarios_pkey'
        LOOP
          EXECUTE format('DROP INDEX IF EXISTS %I', r.indexname);
        END LOOP;
      END $$`);
    await client.query(`UPDATE horarios SET aula='Gimnasio'
      WHERE LOWER(BTRIM(COALESCE(aula,''))) IN ('gimnasio a','gimnasio b','gimnasio')`);
    // Migración aditiva por si la tabla ya existía sin la columna
    await client.query(`ALTER TABLE horarios ADD COLUMN IF NOT EXISTS aula TEXT DEFAULT NULL`);
    // Las primeras versiones admitían únicamente números de aula. Se amplía a
    // texto para espacios como Gimnasio, Biblioteca y laboratorios, conservando
    // intactos los valores existentes (13 pasa a ser "13").
    await client.query(`DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema=current_schema() AND table_name='horarios'
            AND column_name='aula' AND data_type <> 'text'
        ) THEN
          ALTER TABLE horarios ALTER COLUMN aula TYPE TEXT USING aula::text;
        END IF;
      END $$`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_horarios_aula_anio
      ON horarios(anio,aula,dia,leccion)`);

    // ── BLOQUES ADICIONALES DEL HORARIO DOCENTE ────────────────────────
    // No pertenecen a una sección ni generan asistencia. Se combinan con
    // las clases al mostrar el horario personal del funcionario.
    await client.query(`
      CREATE TABLE IF NOT EXISTS horario_bloques_docente (
        id            SERIAL PRIMARY KEY,
        profesor_id   INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        anio          INTEGER NOT NULL,
        dia           INTEGER NOT NULL CHECK(dia BETWEEN 1 AND 5),
        leccion       INTEGER NOT NULL CHECK(leccion BETWEEN 1 AND 12),
        tipo          TEXT NOT NULL CHECK(tipo IN ('club','coordinacion','cta','coordinacion_adicional')),
        detalle       TEXT DEFAULT '',
        lugar         TEXT DEFAULT '',
        creado_por    INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        created_at    TIMESTAMP DEFAULT NOW(),
        updated_at    TIMESTAMP DEFAULT NOW(),
        UNIQUE(profesor_id,anio,dia,leccion)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_horario_bloques_docente_anio
      ON horario_bloques_docente(profesor_id,anio,dia,leccion)`);
    await client.query(`UPDATE horario_bloques_docente SET lugar='Gimnasio'
      WHERE LOWER(BTRIM(COALESCE(lugar,''))) IN ('gimnasio a','gimnasio b','gimnasio')`);
    // Amplía los tipos sin modificar los bloques ya guardados. El valor
    // histórico "coordinacion" se muestra ahora como C. Departamento.
    await client.query(`ALTER TABLE horario_bloques_docente
      DROP CONSTRAINT IF EXISTS horario_bloques_docente_tipo_check`);
    await client.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint
        WHERE conrelid='horario_bloques_docente'::regclass
          AND conname='horario_bloques_docente_tipo_check') THEN
        ALTER TABLE horario_bloques_docente ADD CONSTRAINT horario_bloques_docente_tipo_check
          CHECK(tipo IN ('club','coordinacion','cta','coordinacion_adicional'));
      END IF;
    END $$`);

    // Auditoría recuperable del vaciado completo de horarios por año. No se
    // guardan las filas eliminadas, pero sí quién lo hizo, cuándo y el alcance.
    await client.query(`
      CREATE TABLE IF NOT EXISTS horario_borrados_auditoria (
        id                 BIGSERIAL PRIMARY KEY,
        anio               INTEGER NOT NULL,
        horarios_borrados  INTEGER NOT NULL DEFAULT 0,
        bloques_borrados   INTEGER NOT NULL DEFAULT 0,
        borrado_por        INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        borrado_at         TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_horario_borrados_auditoria_anio
      ON horario_borrados_auditoria(anio,borrado_at DESC)`);

    // ── PERMISOS DE SALIDA (auxiliares) ──────────────────────────────────
    // Consecutivo interno por año (numero + anio). Individual o por sección.
    // Un solo uso POR ESTUDIANTE para la fecha indicada (tabla de usos).
    await client.query(`
      CREATE TABLE IF NOT EXISTS permisos_salida (
        id             SERIAL PRIMARY KEY,
        numero         INTEGER NOT NULL,
        anio           INTEGER NOT NULL,
        tipo           TEXT NOT NULL CHECK(tipo IN ('individual','seccion')),
        estudiante_id  INTEGER REFERENCES estudiantes(id) ON DELETE CASCADE,
        seccion_id     INTEGER REFERENCES secciones(id) ON DELETE CASCADE,
        fecha          DATE NOT NULL,
        hora_salida    TEXT DEFAULT NULL,
        autoriza_nombre     TEXT NOT NULL,
        autoriza_cedula     TEXT DEFAULT NULL,
        autoriza_parentesco TEXT DEFAULT NULL,
        motivo         TEXT NOT NULL,
        creado_por     INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        anulado        BOOLEAN DEFAULT false,
        created_at     TIMESTAMP DEFAULT NOW(),
        UNIQUE(anio, numero)
      )
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS permisos_salida_usos (
        id             SERIAL PRIMARY KEY,
        permiso_id     INTEGER REFERENCES permisos_salida(id) ON DELETE CASCADE,
        estudiante_id  INTEGER REFERENCES estudiantes(id) ON DELETE CASCADE,
        fecha          DATE NOT NULL,
        hora           TEXT NOT NULL,
        registrado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        UNIQUE(permiso_id, estudiante_id)
      )
    `);
    await client.query(`ALTER TABLE permisos_salida ADD COLUMN IF NOT EXISTS subgrupo TEXT DEFAULT 'todos'`);

    // ── PORTERÍA (rol seguridad): registro de entradas/salidas ───────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS porteria_registros (
        id             SERIAL PRIMARY KEY,
        estudiante_id  INTEGER REFERENCES estudiantes(id) ON DELETE CASCADE,
        fecha          DATE NOT NULL,
        hora           TEXT NOT NULL,
        tipo           TEXT NOT NULL CHECK(tipo IN ('entrada','salida')),
        resultado      TEXT NOT NULL CHECK(resultado IN ('permitido','denegado')),
        detalle        TEXT DEFAULT NULL,
        permiso_id     INTEGER REFERENCES permisos_salida(id) ON DELETE SET NULL,
        registrado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        created_at     TIMESTAMP DEFAULT NOW()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_porteria_fecha ON porteria_registros(fecha)`);

    // ── HORARIOS ESPECIALES POR SECCIÓN ────────────────────────────────
    // Se programan con anticipación y sustituyen únicamente la hora de
    // entrada y/o salida de la jornada general en la fecha indicada.
    await client.query(`
      CREATE TABLE IF NOT EXISTS horarios_especiales (
        id             SERIAL PRIMARY KEY,
        fecha          DATE NOT NULL,
        seccion_id     INTEGER NOT NULL REFERENCES secciones(id) ON DELETE CASCADE,
        hora_entrada   TEXT DEFAULT NULL,
        hora_salida    TEXT DEFAULT NULL,
        motivo         TEXT NOT NULL,
        activo         BOOLEAN DEFAULT true,
        creado_por     INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        anulado_por    INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        created_at     TIMESTAMP DEFAULT NOW(),
        updated_at     TIMESTAMP DEFAULT NOW(),
        UNIQUE(fecha,seccion_id)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_horarios_especiales_fecha
      ON horarios_especiales(fecha,seccion_id) WHERE activo=true`);
    await client.query(`ALTER TABLE horarios_especiales
      ADD COLUMN IF NOT EXISTS sin_horario BOOLEAN DEFAULT false`);

    // Ausencias que deben verse en el horario diario de LCF Familias.
    await client.query(`
      CREATE TABLE IF NOT EXISTS docente_ausencias (
        id             SERIAL PRIMARY KEY,
        fecha          DATE NOT NULL,
        profesor_id    INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        leccion_desde  INTEGER NOT NULL DEFAULT 1 CHECK(leccion_desde BETWEEN 1 AND 12),
        leccion_hasta  INTEGER NOT NULL DEFAULT 12 CHECK(leccion_hasta BETWEEN 1 AND 12),
        motivo         TEXT DEFAULT '',
        activo         BOOLEAN DEFAULT true,
        creado_por     INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        anulado_por    INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        created_at     TIMESTAMP DEFAULT NOW(),
        updated_at     TIMESTAMP DEFAULT NOW(),
        CHECK(leccion_hasta >= leccion_desde)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_docente_ausencias_fecha
      ON docente_ausencias(fecha,profesor_id) WHERE activo=true`);

    // Una identificación desconocida no tiene estudiante_id, por eso queda
    // en una bitácora separada para que el intento nunca se pierda.
    await client.query(`
      CREATE TABLE IF NOT EXISTS porteria_intentos_desconocidos (
        id             SERIAL PRIMARY KEY,
        identificacion TEXT NOT NULL,
        fecha          DATE NOT NULL,
        hora           TEXT NOT NULL,
        detalle        TEXT DEFAULT NULL,
        registrado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        created_at     TIMESTAMP DEFAULT NOW()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_porteria_desconocidos_fecha
      ON porteria_intentos_desconocidos(fecha)`);

    // ── PORTAL DE PADRES ─────────────────────────────────────────────────
    // Acceso con la cédula del encargado. Contraseña inicial = cédula
    // (cambio obligatorio). sid_activo fuerza UNA sola sesión a la vez.
    await client.query(`
      CREATE TABLE IF NOT EXISTS padres_acceso (
        id            SERIAL PRIMARY KEY,
        cedula        TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        primer_login  BOOLEAN DEFAULT true,
        activo        BOOLEAN DEFAULT true,
        servicio_habilitado BOOLEAN DEFAULT false,
        servicio_habilitado_at TIMESTAMP DEFAULT NULL,
        servicio_habilitado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        sid_activo    TEXT DEFAULT NULL,
        created_at    TIMESTAMP DEFAULT NOW()
      )
    `);
    await client.query(`ALTER TABLE padres_acceso ADD COLUMN IF NOT EXISTS servicio_habilitado BOOLEAN DEFAULT false`);
    await client.query(`ALTER TABLE padres_acceso ADD COLUMN IF NOT EXISTS servicio_habilitado_at TIMESTAMP DEFAULT NULL`);
    await client.query(`ALTER TABLE padres_acceso ADD COLUMN IF NOT EXISTS servicio_habilitado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL`);
    await client.query(`ALTER TABLE padres_acceso ADD COLUMN IF NOT EXISTS servicio_deshabilitado_at TIMESTAMP DEFAULT NULL`);
    await client.query(`ALTER TABLE padres_acceso ADD COLUMN IF NOT EXISTS servicio_deshabilitado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS recuperacion_password_dispositivo (
        tipo TEXT NOT NULL CHECK (tipo IN ('personal','familia')),
        cuenta_id INTEGER NOT NULL,
        portal TEXT NOT NULL CHECK (portal IN ('personal','familia')),
        suscripcion_id INTEGER NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        huella_cuenta TEXT NOT NULL,
        solicitado_en TIMESTAMPTZ NOT NULL,
        vence_en TIMESTAMPTZ NOT NULL,
        PRIMARY KEY (tipo, cuenta_id)
      )
    `);

    // Cada teléfono/navegador autorizado por una familia conserva su propia
    // suscripción Web Push. El endpoint es único: si el dispositivo cambia de
    // cuenta, queda asociado únicamente al último encargado que lo activó.
    await client.query(`
      CREATE TABLE IF NOT EXISTS push_suscripciones (
        id               SERIAL PRIMARY KEY,
        padre_acceso_id  INTEGER NOT NULL REFERENCES padres_acceso(id) ON DELETE CASCADE,
        endpoint         TEXT UNIQUE NOT NULL,
        p256dh           TEXT NOT NULL,
        auth             TEXT NOT NULL,
        user_agent       TEXT DEFAULT '',
        created_at       TIMESTAMP DEFAULT NOW(),
        updated_at       TIMESTAMP DEFAULT NOW(),
        last_success_at  TIMESTAMP DEFAULT NULL
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_push_suscripciones_padre
      ON push_suscripciones(padre_acceso_id)`);

    // Dispositivos del personal. Usa el mismo servicio Web Push, pero cada
    // suscripción queda ligada al usuario institucional autenticado.
    await client.query(`
      CREATE TABLE IF NOT EXISTS push_suscripciones_personal (
        id                   SERIAL PRIMARY KEY,
        usuario_id           INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        endpoint             TEXT UNIQUE NOT NULL,
        p256dh               TEXT NOT NULL,
        auth                 TEXT NOT NULL,
        user_agent           TEXT DEFAULT '',
        last_notification_id INTEGER NOT NULL DEFAULT 0,
        created_at           TIMESTAMP DEFAULT NOW(),
        updated_at           TIMESTAMP DEFAULT NOW(),
        last_success_at      TIMESTAMP DEFAULT NULL
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_push_personal_usuario
      ON push_suscripciones_personal(usuario_id)`);

    // Funciones institucionales asignadas desde Admin → Asignaciones.
    // Son permisos adicionales; no sustituyen el rol base de la persona.
    await client.query(`
      CREATE TABLE IF NOT EXISTS funciones_institucionales (
        id          SERIAL PRIMARY KEY,
        usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        tipo        TEXT NOT NULL CHECK(tipo IN ('coordinador','comite_apoyo','lcf_familias','comite_tecnico_asesor','comite_evaluacion')),
        asignado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        created_at  TIMESTAMP DEFAULT NOW(),
        UNIQUE(usuario_id,tipo)
      )
    `);
    // Amplía instalaciones existentes sin perder las asignaciones ya guardadas.
    // La condición evita recrear el constraint en cada arranque del servidor.
    await client.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1
          FROM pg_constraint
          WHERE conrelid='funciones_institucionales'::regclass
            AND conname='funciones_institucionales_tipo_check'
            AND pg_get_constraintdef(oid) ILIKE '%lcf_familias%'
        ) THEN
          ALTER TABLE funciones_institucionales
            DROP CONSTRAINT IF EXISTS funciones_institucionales_tipo_check;
          ALTER TABLE funciones_institucionales
            ADD CONSTRAINT funciones_institucionales_tipo_check
            CHECK(tipo IN ('coordinador','comite_apoyo','lcf_familias','comite_tecnico_asesor','comite_evaluacion'));
        END IF;
      END $$
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_funciones_institucionales_tipo
      ON funciones_institucionales(tipo,usuario_id)`);
    await client.query(`ALTER TABLE funciones_institucionales DROP CONSTRAINT IF EXISTS funciones_institucionales_tipo_check`);
    await client.query(`ALTER TABLE funciones_institucionales ADD CONSTRAINT funciones_institucionales_tipo_check CHECK(tipo IN ('coordinador','comite_apoyo','lcf_familias','comite_tecnico_asesor','comite_evaluacion'))`);

    // ── GESTIÓN ESTUDIANTIL Y EPI ──────────────────────────────────
    // Las constancias conservan una instantánea para que una reimpresión
    // nunca cambie el consecutivo ni los datos que fueron certificados.
    await client.query(`CREATE TABLE IF NOT EXISTS constancias_estudiantiles (
      id BIGSERIAL PRIMARY KEY,
      tipo TEXT NOT NULL CHECK(tipo IN ('regular','retiro')),
      anio INTEGER NOT NULL,
      numero INTEGER NOT NULL,
      estudiante_id INTEGER REFERENCES estudiantes(id) ON DELETE SET NULL,
      estudiante_nombre TEXT NOT NULL,
      estudiante_cedula TEXT NOT NULL DEFAULT '',
      seccion_nombre TEXT NOT NULL DEFAULT '',
      fecha_documento DATE NOT NULL DEFAULT CURRENT_DATE,
      fecha_retiro DATE,
      motivo TEXT NOT NULL DEFAULT '',
      emitida_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      datos JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      UNIQUE(tipo,anio,numero)
    )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_constancias_tipo_anio
      ON constancias_estudiantiles(tipo,anio,numero DESC)`);

    await client.query(`CREATE TABLE IF NOT EXISTS traslados_ingreso (
      id BIGSERIAL PRIMARY KEY,
      estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
      anio INTEGER NOT NULL,
      fecha_ingreso DATE NOT NULL,
      centro_procedencia TEXT NOT NULL,
      periodo_ingreso TEXT NOT NULL DEFAULT 'II Período' CHECK(periodo_ingreso='II Período'),
      observaciones TEXT NOT NULL DEFAULT '',
      registrado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
      UNIQUE(estudiante_id,anio)
    )`);
    await client.query(`CREATE TABLE IF NOT EXISTS notas_traslado (
      id BIGSERIAL PRIMARY KEY,
      traslado_id BIGINT NOT NULL REFERENCES traslados_ingreso(id) ON DELETE CASCADE,
      estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
      materia_id INTEGER NOT NULL REFERENCES materias(id) ON DELETE RESTRICT,
      anio INTEGER NOT NULL,
      periodo TEXT NOT NULL DEFAULT 'I Período' CHECK(periodo='I Período'),
      nota NUMERIC(5,2) NOT NULL CHECK(nota>=0 AND nota<=100),
      registrada_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      activa BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
      UNIQUE(estudiante_id,materia_id,anio,periodo)
    )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_notas_traslado_calculo
      ON notas_traslado(estudiante_id,materia_id,anio,periodo) WHERE activa=true`);
    await client.query(`CREATE TABLE IF NOT EXISTS notas_traslado_auditoria (
      id BIGSERIAL PRIMARY KEY,
      nota_traslado_id BIGINT REFERENCES notas_traslado(id) ON DELETE SET NULL,
      estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
      materia_id INTEGER NOT NULL REFERENCES materias(id) ON DELETE RESTRICT,
      anio INTEGER NOT NULL,
      nota_anterior NUMERIC(5,2),
      nota_nueva NUMERIC(5,2),
      accion TEXT NOT NULL CHECK(accion IN ('creada','actualizada','desactivada')),
      usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`);

    await client.query(`CREATE TABLE IF NOT EXISTS encargados_temporales (
      id BIGSERIAL PRIMARY KEY,
      estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
      cedula TEXT NOT NULL DEFAULT '', nombre TEXT NOT NULL,
      primer_apellido TEXT NOT NULL, segundo_apellido TEXT NOT NULL DEFAULT '',
      parentesco TEXT NOT NULL DEFAULT '', telefono TEXT NOT NULL DEFAULT '',
      celular TEXT NOT NULL DEFAULT '', telefono_trabajo TEXT NOT NULL DEFAULT '',
      lugar_trabajo TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
      direccion TEXT NOT NULL DEFAULT '', nacionalidad TEXT NOT NULL DEFAULT '', profesion TEXT NOT NULL DEFAULT '',
      motivo TEXT NOT NULL, fecha_inicio DATE NOT NULL, fecha_fin DATE,
      permanente BOOLEAN NOT NULL DEFAULT false,
      entidad_autoriza TEXT NOT NULL, numero_resolucion TEXT NOT NULL,
      estado TEXT NOT NULL DEFAULT 'vigente' CHECK(estado IN ('vigente','finalizado','sustituido')),
      registrado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      finalizado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      encargado_permanente_id INTEGER REFERENCES encargados(id) ON DELETE SET NULL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(), updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`);
    await client.query(`ALTER TABLE encargados_temporales ADD COLUMN IF NOT EXISTS nacionalidad TEXT NOT NULL DEFAULT ''`);
    await client.query(`ALTER TABLE encargados_temporales ADD COLUMN IF NOT EXISTS profesion TEXT NOT NULL DEFAULT ''`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_enc_temporal_estudiante
      ON encargados_temporales(estudiante_id,estado)`);

    await client.query(`CREATE TABLE IF NOT EXISTS epi_miembros (
      id SERIAL PRIMARY KEY,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      nivel INTEGER NOT NULL CHECK(nivel BETWEEN 7 AND 11),
      asignado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      activo BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      UNIQUE(usuario_id), UNIQUE(nivel)
    )`);
    await client.query(`CREATE TABLE IF NOT EXISTS alerta_temprana_seguimientos_epi (
      id BIGSERIAL PRIMARY KEY,
      alerta_id INTEGER NOT NULL,
      tipo TEXT NOT NULL DEFAULT 'recomendacion' CHECK(tipo IN ('recomendacion','seguimiento')),
      contenido TEXT NOT NULL,
      registrado_por INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_seguimiento_epi_alerta
      ON alerta_temprana_seguimientos_epi(alerta_id,created_at)`);

    // ── EXPEDIENTES DE CONDUCTA / TRABAJO EDUCATIVO SUSTITUTIVO ─────
    // El consecutivo es propio del módulo y se asigna transaccionalmente por
    // año. Los pasos almacenan una instantánea JSON para conservar exactamente
    // lo firmado e impreso aunque después cambien datos del estudiante.
    await client.query(`CREATE TABLE IF NOT EXISTS expedientes_conducta_tes (
      id SERIAL PRIMARY KEY,
      numero INTEGER NOT NULL,
      anio INTEGER NOT NULL,
      estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE RESTRICT,
      seccion_id INTEGER NOT NULL REFERENCES secciones(id) ON DELETE RESTRICT,
      guia_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      estado TEXT NOT NULL DEFAULT 'en_curso',
      estado_revision TEXT,
      proyecto TEXT,
      nota_anual NUMERIC(5,2),
      resultado_tes TEXT,
      calificacion_tes NUMERIC(5,2),
      nota_final_conducta NUMERIC(5,2),
      motivo_cierre TEXT DEFAULT '',
      cerrado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      cerrado_en TIMESTAMP,
      reabierto_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      reabierto_en TIMESTAMP,
      motivo_reapertura TEXT DEFAULT '',
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW(),
      UNIQUE(anio,numero), UNIQUE(anio,estudiante_id)
    )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_exp_conducta_guia ON expedientes_conducta_tes(guia_id,anio)`);
    await client.query(`CREATE TABLE IF NOT EXISTS expedientes_conducta_pasos (
      id SERIAL PRIMARY KEY,
      expediente_id INTEGER NOT NULL REFERENCES expedientes_conducta_tes(id) ON DELETE CASCADE,
      paso INTEGER NOT NULL CHECK(paso BETWEEN 1 AND 7),
      contenido JSONB NOT NULL DEFAULT '{}'::jsonb,
      completado BOOLEAN NOT NULL DEFAULT false,
      completado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      completado_en TIMESTAMP,
      created_at TIMESTAMP DEFAULT NOW(),updated_at TIMESTAMP DEFAULT NOW(),
      UNIQUE(expediente_id,paso)
    )`);
    await client.query(`CREATE TABLE IF NOT EXISTS expedientes_conducta_aprobaciones (
      id SERIAL PRIMARY KEY,
      expediente_id INTEGER NOT NULL REFERENCES expedientes_conducta_tes(id) ON DELETE CASCADE,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
      aprobado_en TIMESTAMP DEFAULT NOW(),
      UNIQUE(expediente_id,usuario_id)
    )`);
    await client.query(`CREATE TABLE IF NOT EXISTS expedientes_conducta_aprobaciones_historial (
      id BIGSERIAL PRIMARY KEY,
      expediente_id INTEGER NOT NULL REFERENCES expedientes_conducta_tes(id) ON DELETE CASCADE,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
      accion TEXT NOT NULL CHECK(accion IN ('aprobada','revertida')),
      ejecutado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      motivo TEXT DEFAULT '',
      created_at TIMESTAMP DEFAULT NOW()
    )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_ect_aprob_hist_expediente
      ON expedientes_conducta_aprobaciones_historial(expediente_id,created_at)`);
    // Cuando una corrección o apelación eleva la nota, el expediente que aún
    // está en curso deja de corresponder. Se libera su consecutivo, pero esta
    // tabla conserva la fotografía completa para trazabilidad institucional.
    await client.query(`CREATE TABLE IF NOT EXISTS expedientes_conducta_cancelados (
      id BIGSERIAL PRIMARY KEY,
      expediente_id_original INTEGER NOT NULL UNIQUE,
      numero INTEGER NOT NULL,
      anio INTEGER NOT NULL,
      estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE RESTRICT,
      seccion_id INTEGER REFERENCES secciones(id) ON DELETE SET NULL,
      guia_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      nota_anual_previa NUMERIC(5,2),
      nota_anual_actual NUMERIC(5,2) NOT NULL,
      minimo NUMERIC(5,2) NOT NULL,
      estado_original TEXT NOT NULL,
      expediente_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
      pasos_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
      aprobaciones_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
      motivo TEXT NOT NULL,
      cancelado_at TIMESTAMP DEFAULT NOW()
    )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_exp_conducta_cancelados_estudiante
      ON expedientes_conducta_cancelados(estudiante_id,anio)`);

    // Comité Técnico Asesor: calendarios de pruebas y cuidos docentes.
    await client.query(`CREATE TABLE IF NOT EXISTS calendarios_pruebas (
      id SERIAL PRIMARY KEY,titulo TEXT NOT NULL,fecha_inicio DATE NOT NULL,fecha_fin DATE NOT NULL,
      estado TEXT NOT NULL DEFAULT 'borrador' CHECK(estado IN ('borrador','publicado')),
      creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,publicado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      publicado_en TIMESTAMP,created_at TIMESTAMP DEFAULT NOW(),updated_at TIMESTAMP DEFAULT NOW())`);
    await client.query(`CREATE TABLE IF NOT EXISTS calendario_pruebas_eventos (
      id SERIAL PRIMARY KEY,calendario_id INTEGER NOT NULL REFERENCES calendarios_pruebas(id) ON DELETE CASCADE,
      fecha DATE NOT NULL,hora_inicio TIME NOT NULL,hora_fin TIME NOT NULL,materia TEXT NOT NULL,
      seccion_id INTEGER NOT NULL REFERENCES secciones(id) ON DELETE CASCADE,observacion TEXT DEFAULT '')`);
    await client.query(`CREATE TABLE IF NOT EXISTS calendario_pruebas_cuidos (
      id SERIAL PRIMARY KEY,evento_id INTEGER NOT NULL REFERENCES calendario_pruebas_eventos(id) ON DELETE CASCADE,
      profesor_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,UNIQUE(evento_id,profesor_id))`);
    await client.query(`CREATE TABLE IF NOT EXISTS calendario_pruebas_cuidos_adecuacion (
      id SERIAL PRIMARY KEY,calendario_id INTEGER NOT NULL REFERENCES calendarios_pruebas(id) ON DELETE CASCADE,
      fecha DATE NOT NULL,hora_inicio TIME NOT NULL,hora_fin TIME NOT NULL,
      profesor_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      UNIQUE(calendario_id,fecha,hora_inicio))`);

    // Biblioteca: catálogo administrable y préstamos auditables.
    await client.query(`CREATE TABLE IF NOT EXISTS biblioteca_items (
      id SERIAL PRIMARY KEY,codigo TEXT UNIQUE,nombre TEXT NOT NULL,categoria TEXT NOT NULL,
      stock_total INTEGER NOT NULL DEFAULT 1 CHECK(stock_total>=0),activo BOOLEAN DEFAULT true,
      creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,created_at TIMESTAMP DEFAULT NOW())`);
    await client.query(`ALTER TABLE biblioteca_items ADD COLUMN IF NOT EXISTS desactivado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL`);
    await client.query(`ALTER TABLE biblioteca_items ADD COLUMN IF NOT EXISTS desactivado_en TIMESTAMP`);
    await client.query(`CREATE TABLE IF NOT EXISTS biblioteca_prestamos (
      id SERIAL PRIMARY KEY,item_id INTEGER NOT NULL REFERENCES biblioteca_items(id),estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id),
      cantidad INTEGER NOT NULL DEFAULT 1 CHECK(cantidad>0),prestado_en TIMESTAMP DEFAULT NOW(),vence_el DATE,
      devuelto_en TIMESTAMP,estado TEXT NOT NULL DEFAULT 'prestado' CHECK(estado IN ('prestado','devuelto')),
      observacion TEXT DEFAULT '',creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,devuelto_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL)`);

    // Registro único y vigente de adecuaciones por estudiante.
    await client.query(`
      CREATE TABLE IF NOT EXISTS adecuaciones_estudiante (
        estudiante_id       INTEGER PRIMARY KEY REFERENCES estudiantes(id) ON DELETE CASCADE,
        no_significativa     BOOLEAN NOT NULL DEFAULT false,
        significativa        BOOLEAN NOT NULL DEFAULT false,
        acceso               BOOLEAN NOT NULL DEFAULT false,
        observacion          TEXT DEFAULT '',
        actualizado_por      INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        updated_at           TIMESTAMP DEFAULT NOW()
      )
    `);
    // Conserva las adecuaciones que ya se digitaban durante matrícula.
    await client.query(`
      INSERT INTO adecuaciones_estudiante(estudiante_id,no_significativa,significativa)
      SELECT id,
        LOWER(COALESCE(adecuacion,'')) IN ('no_significativa','no significativa'),
        LOWER(COALESCE(adecuacion,'')) IN ('significativa','significativa curricular')
      FROM estudiantes
      WHERE LOWER(COALESCE(adecuacion,'')) NOT IN ('','ninguna','no')
      ON CONFLICT(estudiante_id) DO NOTHING
    `);

    // Solicitudes docentes; la aprobación deja trazabilidad y actualiza el
    // registro vigente de la persona estudiante.
    await client.query(`
      CREATE TABLE IF NOT EXISTS solicitudes_adecuacion_docente (
        id              SERIAL PRIMARY KEY,
        estudiante_id   INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        profesor_id     INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        tipo            TEXT NOT NULL CHECK(tipo IN ('no_significativa','significativa','acceso')),
        motivo          TEXT NOT NULL,
        estado          TEXT NOT NULL DEFAULT 'pendiente' CHECK(estado IN ('pendiente','aprobada','rechazada')),
        respuesta       TEXT DEFAULT '',
        resuelta_por    INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        resuelta_at     TIMESTAMP DEFAULT NULL,
        created_at      TIMESTAMP DEFAULT NOW(),
        updated_at      TIMESTAMP DEFAULT NOW()
      )
    `);
    await client.query(`ALTER TABLE solicitudes_adecuacion_docente ADD COLUMN IF NOT EXISTS origen TEXT DEFAULT 'docente'`);
    await client.query(`ALTER TABLE solicitudes_adecuacion_docente ADD COLUMN IF NOT EXISTS solicitud_matricula_id INTEGER DEFAULT NULL`);
    await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS solicitudes_adecuacion_matricula_uq
      ON solicitudes_adecuacion_docente(solicitud_matricula_id)
      WHERE solicitud_matricula_id IS NOT NULL`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_solicitudes_adecuacion_estado
      ON solicitudes_adecuacion_docente(estado,created_at DESC)`);

    // ── ALERTA TEMPRANA MEP ────────────────────────────────────────────────
    // La alerta pertenece al docente/asignación que la abre. El historial de
    // seguimientos nunca se sobrescribe: cada cambio queda como una fila nueva.
    await client.query(`
      CREATE TABLE IF NOT EXISTS alertas_tempranas (
        id                   SERIAL PRIMARY KEY,
        anio                 INTEGER NOT NULL,
        estudiante_id        INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE RESTRICT,
        profesor_id          INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
        asignacion_id        INTEGER REFERENCES asignaciones(id) ON DELETE SET NULL,
        materia_id           INTEGER REFERENCES materias(id) ON DELETE SET NULL,
        seccion_id           INTEGER REFERENCES secciones(id) ON DELETE SET NULL,
        estado               TEXT NOT NULL DEFAULT 'activada'
                             CHECK(estado IN ('activada','en_proceso','en_espera','cerrada','eliminada')),
        riesgo_ausentismo    BOOLEAN NOT NULL DEFAULT false,
        categorias           JSONB NOT NULL DEFAULT '[]'::jsonb,
        observacion_inicial  TEXT DEFAULT '',
        fecha_activacion     DATE NOT NULL DEFAULT CURRENT_DATE,
        fecha_cierre         DATE,
        created_at           TIMESTAMP DEFAULT NOW(),
        updated_at           TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS alerta_temprana_seguimientos (
        id             SERIAL PRIMARY KEY,
        alerta_id      INTEGER NOT NULL REFERENCES alertas_tempranas(id) ON DELETE CASCADE,
        estado         TEXT NOT NULL CHECK(estado IN ('activada','en_proceso','en_espera','cerrada','eliminada')),
        observaciones  TEXT NOT NULL,
        registrado_por INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
        fecha          DATE NOT NULL DEFAULT CURRENT_DATE,
        created_at     TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS alerta_temprana_acciones (
        id                    SERIAL PRIMARY KEY,
        alerta_id             INTEGER NOT NULL REFERENCES alertas_tempranas(id) ON DELETE CASCADE,
        accion                TEXT NOT NULL,
        fecha_inicio          DATE,
        fecha_final           DATE,
        responsable           TEXT DEFAULT '',
        observaciones         TEXT DEFAULT '',
        institucion_referida  TEXT DEFAULT '',
        registrado_por       INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
        created_at            TIMESTAMP DEFAULT NOW(),
        updated_at            TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS registro_llamadas (
        id                     SERIAL PRIMARY KEY,
        anio                   INTEGER NOT NULL,
        estudiante_id          INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE RESTRICT,
        profesor_id            INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
        asignacion_id          INTEGER REFERENCES asignaciones(id) ON DELETE SET NULL,
        materia_id             INTEGER REFERENCES materias(id) ON DELETE SET NULL,
        alerta_id              INTEGER REFERENCES alertas_tempranas(id) ON DELETE SET NULL,
        fecha                  DATE NOT NULL DEFAULT CURRENT_DATE,
        hora_inicio            TIME NOT NULL,
        hora_fin               TIME,
        medio                  TEXT NOT NULL CHECK(medio IN ('telefono','videollamada','audio','otro')),
        medio_otro             TEXT DEFAULT '',
        numero_marcado         TEXT DEFAULT '',
        resultado              TEXT NOT NULL CHECK(resultado IN ('efectiva','no_contesta','equivocado','fuera_servicio','buzon','devolver_llamada','otro')),
        resultado_otro         TEXT DEFAULT '',
        atendio_nombre         TEXT DEFAULT '',
        parentesco             TEXT DEFAULT '',
        parentesco_otro        TEXT DEFAULT '',
        motivos                JSONB NOT NULL DEFAULT '[]'::jsonb,
        motivo_otro            TEXT DEFAULT '',
        descripcion_situacion  TEXT DEFAULT '',
        respuesta_encargado    TEXT DEFAULT '',
        compromisos_encargado  TEXT DEFAULT '',
        compromisos_docente    TEXT DEFAULT '',
        fecha_seguimiento      DATE,
        observaciones          TEXT DEFAULT '',
        created_at             TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS alerta_temprana_contactos (
        id                 SERIAL PRIMARY KEY,
        alerta_id          INTEGER NOT NULL REFERENCES alertas_tempranas(id) ON DELETE CASCADE,
        llamada_id         INTEGER UNIQUE REFERENCES registro_llamadas(id) ON DELETE CASCADE,
        fecha              DATE NOT NULL DEFAULT CURRENT_DATE,
        via_contacto       TEXT NOT NULL,
        persona_contactada TEXT DEFAULT '',
        comentarios        TEXT DEFAULT '',
        registrado_por     INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
        created_at         TIMESTAMP DEFAULT NOW()
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_at_estudiante ON alertas_tempranas(estudiante_id,anio,estado)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_at_profesor ON alertas_tempranas(profesor_id,anio,updated_at DESC)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_at_seguimientos ON alerta_temprana_seguimientos(alerta_id,created_at DESC)`);
    await client.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='seguimiento_epi_alerta_fk') THEN
        ALTER TABLE alerta_temprana_seguimientos_epi ADD CONSTRAINT seguimiento_epi_alerta_fk
          FOREIGN KEY(alerta_id) REFERENCES alertas_tempranas(id) ON DELETE CASCADE;
      END IF;
    END $$`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_llamadas_estudiante ON registro_llamadas(estudiante_id,fecha DESC,hora_inicio DESC)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_llamadas_profesor ON registro_llamadas(profesor_id,fecha DESC)`);
    // Las cartas de ausentismo forman parte del historial de contactos de la
    // Alerta Temprana. La columna se agrega también a instalaciones existentes.
    await client.query(`ALTER TABLE alerta_temprana_contactos
      ADD COLUMN IF NOT EXISTS carta_ausentismo_id INTEGER REFERENCES cartas_ausentismo(id) ON DELETE SET NULL`);
    // Cada llamada o carta pertenece a una sola alerta, determinada por
    // estudiante, año, profesor y materia. La limpieza protege instalaciones
    // que alcanzaran a ejecutar una versión provisional con duplicados.
    await client.query(`DELETE FROM alerta_temprana_contactos a USING alerta_temprana_contactos b
      WHERE a.id>b.id AND a.llamada_id IS NOT NULL AND a.llamada_id=b.llamada_id`);
    await client.query(`DELETE FROM alerta_temprana_contactos a USING alerta_temprana_contactos b
      WHERE a.id>b.id AND a.carta_ausentismo_id IS NOT NULL
        AND a.carta_ausentismo_id=b.carta_ausentismo_id`);
    await client.query(`DROP INDEX IF EXISTS uq_at_contacto_alerta_llamada`);
    await client.query(`DROP INDEX IF EXISTS uq_at_contacto_alerta_carta`);
    await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_at_contacto_llamada
      ON alerta_temprana_contactos(llamada_id) WHERE llamada_id IS NOT NULL`);
    await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_at_contacto_carta_ausentismo
      ON alerta_temprana_contactos(carta_ausentismo_id)
      WHERE carta_ausentismo_id IS NOT NULL`);
    await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS alerta_temprana_activa_por_asignacion
      ON alertas_tempranas(anio,estudiante_id,profesor_id,COALESCE(materia_id,0))
      WHERE estado NOT IN ('cerrada','eliminada')`);

    // ── CARACTERIZACIÓN DE LA POBLACIÓN ────────────────────────────────
    // Matriz anual vinculada al estudiante. El código corresponde al orden
    // de la segunda columna del catálogo oficial suministrado por Orientación.
    // Se conserva una auditoría incluso cuando una casilla se desmarca.
    await client.query(`
      CREATE TABLE IF NOT EXISTS caracterizaciones_poblacion (
        anio             INTEGER NOT NULL,
        estudiante_id    INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE RESTRICT,
        codigo           INTEGER NOT NULL CHECK(codigo BETWEEN 1 AND 87),
        activo           BOOLEAN NOT NULL DEFAULT true,
        actualizado_por  INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        created_at       TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at       TIMESTAMP NOT NULL DEFAULT NOW(),
        PRIMARY KEY(anio,estudiante_id,codigo)
      );
      CREATE TABLE IF NOT EXISTS caracterizaciones_poblacion_auditoria (
        id               BIGSERIAL PRIMARY KEY,
        anio             INTEGER NOT NULL,
        estudiante_id    INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE RESTRICT,
        codigo           INTEGER NOT NULL CHECK(codigo BETWEEN 1 AND 87),
        activo           BOOLEAN NOT NULL,
        registrado_por   INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        created_at       TIMESTAMP NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_caracterizacion_estudiante
        ON caracterizaciones_poblacion(estudiante_id,anio,codigo) WHERE activo=true;
      CREATE INDEX IF NOT EXISTS idx_caracterizacion_auditoria
        ON caracterizaciones_poblacion_auditoria(estudiante_id,anio,created_at DESC);
    `);

    // Permite que la campana abra directamente la pantalla y el registro.
    await client.query(`ALTER TABLE notificaciones ADD COLUMN IF NOT EXISTS destino TEXT DEFAULT NULL`);

    // ── CITAS ENCARGADOS ↔ DOCENTES ─────────────────────────────────────
    // Cada docente publica bloques semanales disponibles. El portal genera
    // las horas posibles dentro de esos bloques y evita reservar dos citas
    // para el mismo docente a la misma hora.
    await client.query(`
      CREATE TABLE IF NOT EXISTS citas_disponibilidad (
        id            SERIAL PRIMARY KEY,
        profesor_id   INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        anio          INTEGER NOT NULL REFERENCES anios_lectivos(anio) ON DELETE CASCADE,
        dia_semana    INTEGER NOT NULL CHECK(dia_semana BETWEEN 1 AND 5),
        hora_inicio   TIME NOT NULL,
        hora_fin      TIME NOT NULL,
        duracion_min  INTEGER NOT NULL DEFAULT 20 CHECK(duracion_min BETWEEN 10 AND 120),
        activa        BOOLEAN NOT NULL DEFAULT true,
        created_at    TIMESTAMP DEFAULT NOW(),
        updated_at    TIMESTAMP DEFAULT NOW(),
        CHECK(hora_fin > hora_inicio),
        UNIQUE(profesor_id, anio, dia_semana, hora_inicio)
      );

      CREATE TABLE IF NOT EXISTS citas (
        id                    SERIAL PRIMARY KEY,
        anio                  INTEGER NOT NULL REFERENCES anios_lectivos(anio) ON DELETE RESTRICT,
        estudiante_id         INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        profesor_id           INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        asignacion_id         INTEGER REFERENCES asignaciones(id) ON DELETE SET NULL,
        encargado_cedula      TEXT NOT NULL,
        solicitada_por        TEXT NOT NULL CHECK(solicitada_por IN ('encargado','profesor')),
        fecha                 DATE NOT NULL,
        hora                  TIME NOT NULL,
        duracion_min          INTEGER NOT NULL DEFAULT 20 CHECK(duracion_min BETWEEN 10 AND 120),
        motivo                TEXT NOT NULL,
        estado                TEXT NOT NULL DEFAULT 'pendiente'
                              CHECK(estado IN ('pendiente','confirmada','rechazada','cancelada')),
        pendiente_de          TEXT CHECK(pendiente_de IN ('encargado','profesor')),
        es_contrapropuesta    BOOLEAN NOT NULL DEFAULT false,
        respuesta_mensaje     TEXT DEFAULT '',
        creada_por_usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        created_at            TIMESTAMP DEFAULT NOW(),
        updated_at            TIMESTAMP DEFAULT NOW()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_citas_profesor_fecha
      ON citas(profesor_id, fecha, hora)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_citas_encargado
      ON citas(encargado_cedula, fecha)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_citas_estudiante
      ON citas(estudiante_id, fecha)`);
    await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS citas_profesor_hora_activa_uq
      ON citas(profesor_id, fecha, hora)
      WHERE estado IN ('pendiente','confirmada')`);

    // ── AGENDA INSTITUCIONAL ────────────────────────────────────────────
    // Reuniones entre funcionarios. Los horarios académicos son únicamente
    // una referencia; solo los bloqueos explícitos y, para Orientación, el
    // horario de oficina, determinan disponibilidad real.
    await client.query(`
      CREATE TABLE IF NOT EXISTS agenda_eventos (
        id              SERIAL PRIMARY KEY,
        anio            INTEGER NOT NULL REFERENCES anios_lectivos(anio) ON DELETE RESTRICT,
        titulo          TEXT NOT NULL,
        tipo            TEXT NOT NULL DEFAULT 'reunion'
                        CHECK(tipo IN ('reunion','orientacion','debido_proceso','pauta','atencion_familia','institucional','otro')),
        fecha           DATE NOT NULL,
        hora_inicio     TIME NOT NULL,
        hora_fin        TIME NOT NULL,
        lugar           TEXT DEFAULT '',
        descripcion     TEXT DEFAULT '',
        creador_id      INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
        estudiante_id   INTEGER REFERENCES estudiantes(id) ON DELETE SET NULL,
        institucional   BOOLEAN NOT NULL DEFAULT false,
        estado          TEXT NOT NULL DEFAULT 'activo' CHECK(estado IN ('activo','cancelado')),
        created_at      TIMESTAMP DEFAULT NOW(),
        updated_at      TIMESTAMP DEFAULT NOW(),
        CHECK(hora_fin > hora_inicio)
      );
      CREATE TABLE IF NOT EXISTS agenda_participantes (
        id              SERIAL PRIMARY KEY,
        evento_id       INTEGER NOT NULL REFERENCES agenda_eventos(id) ON DELETE CASCADE,
        usuario_id      INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        requerido       BOOLEAN NOT NULL DEFAULT true,
        estado          TEXT NOT NULL DEFAULT 'pendiente'
                        CHECK(estado IN ('pendiente','aceptado','rechazado','propuesto')),
        respuesta       TEXT DEFAULT '',
        propuesta_fecha DATE,
        propuesta_inicio TIME,
        propuesta_fin   TIME,
        responded_at    TIMESTAMP,
        UNIQUE(evento_id,usuario_id)
      );
      CREATE TABLE IF NOT EXISTS agenda_horarios_oficina (
        id              SERIAL PRIMARY KEY,
        usuario_id      INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        anio            INTEGER NOT NULL REFERENCES anios_lectivos(anio) ON DELETE CASCADE,
        dia_semana      INTEGER NOT NULL CHECK(dia_semana BETWEEN 1 AND 5),
        hora_inicio     TIME NOT NULL,
        hora_fin        TIME NOT NULL,
        activo          BOOLEAN NOT NULL DEFAULT true,
        CHECK(hora_fin > hora_inicio),
        UNIQUE(usuario_id,anio,dia_semana)
      );
      CREATE TABLE IF NOT EXISTS agenda_bloqueos (
        id              SERIAL PRIMARY KEY,
        usuario_id      INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        anio            INTEGER NOT NULL REFERENCES anios_lectivos(anio) ON DELETE CASCADE,
        fecha           DATE,
        dia_semana      INTEGER CHECK(dia_semana BETWEEN 1 AND 7),
        hora_inicio     TIME NOT NULL,
        hora_fin        TIME NOT NULL,
        motivo          TEXT NOT NULL,
        activo          BOOLEAN NOT NULL DEFAULT true,
        creado_por      INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        created_at      TIMESTAMP DEFAULT NOW(),
        CHECK(fecha IS NOT NULL OR dia_semana IS NOT NULL),
        CHECK(hora_fin > hora_inicio)
      )
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS citas_participantes (
        id            SERIAL PRIMARY KEY,
        cita_id       INTEGER NOT NULL REFERENCES citas(id) ON DELETE CASCADE,
        usuario_id    INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        estado        TEXT NOT NULL DEFAULT 'pendiente'
                      CHECK(estado IN ('pendiente','aceptado','rechazado')),
        respuesta     TEXT DEFAULT '',
        responded_at  TIMESTAMP,
        created_at    TIMESTAMP DEFAULT NOW(),
        UNIQUE(cita_id,usuario_id)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_agenda_eventos_fecha ON agenda_eventos(fecha,hora_inicio)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_agenda_participante ON agenda_participantes(usuario_id,estado)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_agenda_bloqueo_usuario ON agenda_bloqueos(usuario_id,anio)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_citas_participante_usuario ON citas_participantes(usuario_id,estado)`);

    // ── ANUNCIOS (secretarias/admin/administrativos → padres) ────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS anuncios (
        id         SERIAL PRIMARY KEY,
        titulo     TEXT NOT NULL,
        cuerpo     TEXT NOT NULL,
        para_todos BOOLEAN DEFAULT true,
        secciones  INTEGER[] DEFAULT ARRAY[]::INTEGER[],
        creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        activo     BOOLEAN DEFAULT true,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    // Los anuncios automáticos conservan un vínculo con el registro que los
    // originó. Así una edición del horario especial actualiza el mismo aviso
    // y no llena el portal familiar de duplicados.
    await client.query(`ALTER TABLE anuncios ADD COLUMN IF NOT EXISTS tipo_origen TEXT DEFAULT NULL`);
    await client.query(`ALTER TABLE anuncios ADD COLUMN IF NOT EXISTS referencia_id INTEGER DEFAULT NULL`);
    await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS anuncios_origen_uq
      ON anuncios(tipo_origen,referencia_id) WHERE tipo_origen IS NOT NULL AND referencia_id IS NOT NULL`);

    // Avisos privados de una persona estudiante. A diferencia de anuncios,
    // nunca se comparten con toda la sección: únicamente los consulta el
    // encargado principal asociado al estudiante.
    await client.query(`
      CREATE TABLE IF NOT EXISTS avisos_familia (
        id             BIGSERIAL PRIMARY KEY,
        estudiante_id  INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE RESTRICT,
        tipo           TEXT NOT NULL,
        titulo         TEXT NOT NULL,
        cuerpo         TEXT NOT NULL,
        url            TEXT DEFAULT '/?app=familias&abrir=avisos',
        clave          TEXT UNIQUE,
        created_at     TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_avisos_familia_estudiante
      ON avisos_familia(estudiante_id,created_at DESC)`);
    await client.query("ALTER TABLE avisos_familia ADD COLUMN IF NOT EXISTS anio INTEGER");

    await client.query(`
      CREATE TABLE IF NOT EXISTS conversaciones_familia (
        id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
        anio INTEGER NOT NULL REFERENCES anios_lectivos(anio) ON DELETE RESTRICT,
        estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        docente_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
        encargado_id INTEGER NOT NULL REFERENCES padres_acceso(id) ON DELETE RESTRICT,
        UNIQUE(anio,estudiante_id,docente_id,encargado_id)
      );
      CREATE TABLE IF NOT EXISTS mensajes_familia (
        id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
        conversacion_id INTEGER NOT NULL REFERENCES conversaciones_familia(id) ON DELETE CASCADE,
        remitente TEXT NOT NULL CHECK(remitente IN ('docente','familia')),
        envio_id UUID NOT NULL,
        texto TEXT NOT NULL CHECK(char_length(texto) BETWEEN 1 AND 2000),
        creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        leido_en TIMESTAMPTZ,
        UNIQUE(conversacion_id,remitente,envio_id)
      );
      CREATE INDEX IF NOT EXISTS idx_mensajes_familia_historial ON mensajes_familia(conversacion_id,id DESC);
    `);

    // ── EXTRAMUROS ─────────────────────────────────────────────────────
    // Una actividad puede incluir muchos responsables y estudiantes. Cada
    // estudiante recibe un consecutivo anual propio que se conserva en sus
    // tres anexos y nunca se reutiliza, incluso si el registro se anula.
    await client.query(`
      CREATE TABLE IF NOT EXISTS extramuros (
        id                       SERIAL PRIMARY KEY,
        anio                     INTEGER NOT NULL,
        nombre_actividad         TEXT NOT NULL,
        objeto_actividad         TEXT NOT NULL,
        mediacion_pedagogica     TEXT NOT NULL,
        lugar_actividad          TEXT NOT NULL,
        fecha_actividad          DATE NOT NULL,
        hora_salida              TIME NOT NULL,
        hora_regreso             TIME NOT NULL,
        observaciones            TEXT DEFAULT '',
        descripcion_exoneracion  TEXT NOT NULL,
        encargado_acompanante_nombre   TEXT DEFAULT '',
        encargado_acompanante_telefono TEXT DEFAULT '',
        creado_por               INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
        estado                   TEXT NOT NULL DEFAULT 'activo' CHECK(estado IN ('activo','anulado')),
        motivo_anulacion         TEXT DEFAULT '',
        anulado_por              INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        anulado_at               TIMESTAMP,
        created_at               TIMESTAMP DEFAULT NOW(),
        updated_at               TIMESTAMP DEFAULT NOW(),
        CHECK(hora_regreso > hora_salida)
      );

      CREATE TABLE IF NOT EXISTS extramuros_responsables (
        extramuro_id INTEGER NOT NULL REFERENCES extramuros(id) ON DELETE CASCADE,
        usuario_id   INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
        orden        INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(extramuro_id, usuario_id)
      );

      CREATE TABLE IF NOT EXISTS extramuros_estudiantes (
        id            SERIAL PRIMARY KEY,
        extramuro_id  INTEGER NOT NULL REFERENCES extramuros(id) ON DELETE CASCADE,
        estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE RESTRICT,
        anio          INTEGER NOT NULL,
        consecutivo   INTEGER NOT NULL CHECK(consecutivo > 0),
        orden         INTEGER NOT NULL DEFAULT 0,
        activo        BOOLEAN NOT NULL DEFAULT true,
        created_at    TIMESTAMP DEFAULT NOW(),
        UNIQUE(extramuro_id, estudiante_id),
        UNIQUE(anio, consecutivo)
      )
    `);
    // Compatibilidad con bases ya desplegadas: CREATE TABLE IF NOT EXISTS no
    // agrega columnas nuevas a la tabla existente.
    await client.query(`ALTER TABLE extramuros
      ADD COLUMN IF NOT EXISTS encargado_acompanante_nombre TEXT DEFAULT ''`);
    await client.query(`ALTER TABLE extramuros
      ADD COLUMN IF NOT EXISTS encargado_acompanante_telefono TEXT DEFAULT ''`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_extramuros_anio
      ON extramuros(anio, estado, fecha_actividad DESC)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_extramuros_responsable
      ON extramuros_responsables(usuario_id, extramuro_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_extramuros_estudiante
      ON extramuros_estudiantes(estudiante_id, anio, consecutivo)`);

    // Nuevas materias
    await client.query("INSERT INTO materias (nombre) VALUES ('Inglés Conversacional') ON CONFLICT DO NOTHING");
    await client.query("INSERT INTO materias (nombre) VALUES ('Diseño Publicitario') ON CONFLICT DO NOTHING");

    // No se crean administradores con credenciales conocidas. Las instalaciones
    // existentes conservan sus usuarios; el administrador debe crear y verificar
    // una cuenta nominal antes de desactivar cualquier cuenta heredada.

    // Secciones
    const secciones = [
      ...[1,2,3,4,5,6,7,8].map(i=>({nombre:`7-${i}`,nivel:7})),
      ...[1,2,3,4,5,6,7].map(i=>({nombre:`8-${i}`,nivel:8})),
      ...[1,2,3,4,5,6,7].map(i=>({nombre:`9-${i}`,nivel:9})),
      ...[1,2,3,4,5].map(i=>({nombre:`10-${i}`,nivel:10})),
      ...[1,2,3,4,5].map(i=>({nombre:`11-${i}`,nivel:11})),
    ];
    for (const s of secciones) {
      await client.query("INSERT INTO secciones (nombre,nivel) VALUES ($1,$2) ON CONFLICT DO NOTHING", [s.nombre,s.nivel]);
    }

    // Materias
    for (const m of MATERIAS_DEFAULT) {
      await client.query("INSERT INTO materias (nombre) VALUES ($1) ON CONFLICT DO NOTHING", [m]);
    }

    // ── MIGRACIÓN: garantizar infracciones requeridas para boletas automáticas ─
    // El sistema busca "Fuga de las lecciones" (leve 10pt) y "Ausencias injustificadas"
    // (leve 10pt) para auto-generar boletas. En una BD que ya tenía otra estructura,
    // el seed inicial completo no corre (porque ya hay registros), y estas dos pueden
    // faltar — entonces las auto-boletas fallan silenciosamente. Esta migración las
    // inserta si no existen.
    const infFuga = await client.query(
      "SELECT id FROM infracciones WHERE descripcion ILIKE '%Fuga de las lecciones%' LIMIT 1"
    );
    if (!infFuga.rows.length) {
      await client.query(
        "INSERT INTO infracciones (tipo, puntos, descripcion) VALUES ('leve', 10, $1)",
        ['Fuga de las lecciones y de actividades curriculares o cocurriculares programadas por el centro educativo.']
      );
      console.log("✅ Infracción 'Fuga de lecciones' añadida (requerida para auto-boletas)");
    }
    const infAusInj = await client.query(
      "SELECT id FROM infracciones WHERE descripcion ILIKE '%Ausencias injustificadas%' LIMIT 1"
    );
    if (!infAusInj.rows.length) {
      await client.query(
        "INSERT INTO infracciones (tipo, puntos, descripcion) VALUES ('leve', 10, $1)",
        ['Ausencias injustificadas a actividades debidamente convocadas.']
      );
      console.log("✅ Infracción 'Ausencias injustificadas' añadida (requerida para auto-boletas)");
    }

    // Infracciones pre-cargadas
    const infCount = await client.query("SELECT COUNT(*) AS c FROM infracciones");
    if (parseInt(infCount.rows[0].c) === 0) {
      const infracciones = [
        // MUY LEVES - 5 puntos
        { tipo:'muy_leve', puntos:5, desc:'Uso incorrecto del uniforme.' },
        { tipo:'muy_leve', puntos:5, desc:'Uso de accesorios personales no autorizados según las disposiciones establecidas por el centro educativo.' },
        { tipo:'muy_leve', puntos:5, desc:'Incumplimiento de las normas de presentación personal establecidas por el centro educativo.' },
        // LEVES - 10 puntos
        { tipo:'leve', puntos:10, desc:'Uso del cuaderno de comunicaciones para acciones diferentes al objetivo para el cual fue establecido.' },
        { tipo:'leve', puntos:10, desc:'No informar a los encargados legales sobre la existencia de comunicaciones remitidas al hogar.' },
        { tipo:'leve', puntos:10, desc:'Interrupciones al proceso de aprendizaje en espacios educativos.' },
        { tipo:'leve', puntos:10, desc:'Fuga de las lecciones y de actividades curriculares o cocurriculares programadas por el centro educativo.' },
        { tipo:'leve', puntos:10, desc:'Ausencias injustificadas a actividades debidamente convocadas.' },
        // GRAVES - 20 puntos
        { tipo:'grave', puntos:20, desc:'Daño contra los bienes del centro educativo (ornato, equipo tecnológico, herramientas, mobiliario, infraestructura u otros activos).' },
        { tipo:'grave', puntos:20, desc:'Sustracción de bienes del centro educativo o bienes personales de los miembros de la comunidad educativa.' },
        { tipo:'grave', puntos:20, desc:'Uso sin consentimiento de las pertenencias de personas integrantes de la comunidad educativa.' },
        { tipo:'grave', puntos:20, desc:'Uso del lenguaje vulgar o soez, así como trato irrespetuoso hacia el director, personal docente, estudiantes, encargados legales u otros miembros de la comunidad educativa.' },
        { tipo:'grave', puntos:20, desc:'Colocar letreros, dibujos o gráficos no autorizados en la infraestructura, mobiliario u otros bienes del centro educativo.' },
        { tipo:'grave', puntos:20, desc:'Alterar, falsificar o plagiar pruebas o cualquier otro tipo de trabajo académico.' },
        { tipo:'grave', puntos:20, desc:'Sustraer, reproducir, distribuir o divulgar las pruebas antes de su aplicación.' },
        { tipo:'grave', puntos:20, desc:'Portar, consumir, fumar o vapear cigarrillos, sistemas electrónicos de administración de nicotina (SEAN) o dispositivos similares.' },
        { tipo:'grave', puntos:20, desc:'Portar o ingerir bebidas con contenido alcohólico.' },
        { tipo:'grave', puntos:20, desc:'Ingresar al centro educativo en estado de ebriedad o bajo signos de ingesta de bebidas alcohólicas u otras sustancias psicoactivas.' },
        { tipo:'grave', puntos:20, desc:'Uso de dispositivos móviles u otros medios tecnológicos que interfieran en el proceso de aprendizaje sin autorización de la persona docente.' },
        // MUY GRAVES - 35 puntos
        { tipo:'muy_grave', puntos:35, desc:'Daño contra los bienes del centro educativo relacionados con el ornato, equipo tecnológico, herramientas, mobiliario, infraestructura o cualquier otro activo.' },
        { tipo:'muy_grave', puntos:35, desc:'Sustracción de bienes del centro educativo o bienes personales de los miembros de la comunidad educativa.' },
        { tipo:'muy_grave', puntos:35, desc:'Uso sin consentimiento de las pertenencias de personas integrantes de la comunidad educativa.' },
        { tipo:'muy_grave', puntos:35, desc:'Uso del lenguaje vulgar o soez, así como trato irrespetuoso hacia el director, personal docente, estudiantes, encargados legales u otros miembros de la comunidad educativa.' },
        { tipo:'muy_grave', puntos:35, desc:'Colocar letreros, dibujos o gráficos no autorizados en la infraestructura, mobiliario u otros bienes del centro educativo.' },
        { tipo:'muy_grave', puntos:35, desc:'Alterar, falsificar o plagiar pruebas o cualquier otro tipo de trabajo académico.' },
        { tipo:'muy_grave', puntos:35, desc:'Sustraer, reproducir, distribuir o divulgar las pruebas antes de su aplicación.' },
        { tipo:'muy_grave', puntos:35, desc:'Portar, consumir, fumar o vapear cigarrillos, sistemas electrónicos de administración de nicotina (SEAN) o dispositivos similares.' },
        { tipo:'muy_grave', puntos:35, desc:'Portar o ingerir bebidas con contenido alcohólico.' },
        { tipo:'muy_grave', puntos:35, desc:'Ingresar al centro educativo en estado de ebriedad o bajo signos de ingesta de bebidas alcohólicas u otras sustancias psicoactivas.' },
        { tipo:'muy_grave', puntos:35, desc:'Uso de dispositivos móviles u otros medios tecnológicos que interfieran en el proceso de aprendizaje sin autorización de la persona docente.' },
        // GRAVÍSIMAS - 50 puntos
        { tipo:'gravisima', puntos:50, desc:'Agresión física contra cualquier miembro de la comunidad educativa.' },
        { tipo:'gravisima', puntos:50, desc:'Tenencia, difusión, distribución o comercio de imágenes o videos con contenidos de índole sexual, acoso, violencias en línea o material que atente contra la dignidad e integridad humana.' },
        { tipo:'gravisima', puntos:50, desc:'Ingestión reiterada de bebidas alcohólicas.' },
        { tipo:'gravisima', puntos:50, desc:'Consumir o portar sustancias psicoactivas dentro del centro educativo o en actividades convocadas oficialmente.' },
        { tipo:'gravisima', puntos:50, desc:'Distribuir, inducir o facilitar el uso de cualquier tipo de sustancias psicoactivas dentro del centro educativo o en actividades convocadas.' },
        { tipo:'gravisima', puntos:50, desc:'Infringir daño en cualquiera de las manifestaciones de violencia, incluyendo bullying y acoso, de manera presencial o mediante tecnologías de la información y comunicación.' },
      ];
      for (const inf of infracciones) {
        await client.query("INSERT INTO infracciones (tipo, puntos, descripcion) VALUES ($1,$2,$3)", [inf.tipo, inf.puntos, inf.desc]);
      }
      console.log("✅ Infracciones de conducta cargadas");
    }

    // ── ÍNDICES para mejorar rendimiento de queries ───────────────────
    const dbIndexes = [
      "CREATE INDEX IF NOT EXISTS idx_est_seccion ON estudiantes(seccion_id) WHERE activo=true",
      "CREATE INDEX IF NOT EXISTS idx_est_cedula ON estudiantes(cedula)",
      "CREATE INDEX IF NOT EXISTS idx_asist_estudiante ON asistencia(estudiante_id)",
      "CREATE INDEX IF NOT EXISTS idx_asist_estado ON asistencia(estado)",
      "CREATE INDEX IF NOT EXISTS idx_sesiones_asig ON sesiones_asistencia(asignacion_id)",
      "CREATE INDEX IF NOT EXISTS idx_sesiones_fecha ON sesiones_asistencia(fecha)",
      "CREATE INDEX IF NOT EXISTS idx_asig_profesor ON asignaciones(profesor_id)",
      "CREATE INDEX IF NOT EXISTS idx_asig_seccion ON asignaciones(seccion_id)",
      "CREATE INDEX IF NOT EXISTS idx_informes_dest ON informes(destinatario_id)",
      "CREATE INDEX IF NOT EXISTS idx_consec_tipo ON consecutivos(tipo)",
      "CREATE INDEX IF NOT EXISTS idx_premat_cedula ON prematricula(cedula)",
    ];
    for (const sql of dbIndexes) {
      try { await client.query(sql); } catch(e) {}
    }

    // ── CÉDULAS DE ESTUDIANTES SIN GUIONES ────────────────────────────
    // Los lectores de código de barras entregan el número continuo. Se limpia
    // una sola vez todo el padrón y el trigger evita que importaciones o altas
    // futuras vuelvan a almacenar guiones. Las relaciones académicas usan el
    // estudiante_id, por lo que este cambio de formato no altera historiales.
    // Si dos registros distintos quedaran con la misma cédula al normalizar,
    // no se toca ese par: se informa para revisión sin bloquear el despliegue.
    const cedulasAntes=await client.query(`SELECT COUNT(*)::int AS total FROM estudiantes WHERE cedula LIKE '%-%'`);
    const cedulasActualizadas=await client.query(`
      UPDATE estudiantes e
      SET cedula=BTRIM(REPLACE(e.cedula,'-',''))
      WHERE e.cedula LIKE '%-%'
        AND BTRIM(REPLACE(e.cedula,'-',''))<>''
        AND NOT EXISTS (
          SELECT 1 FROM estudiantes otro
          WHERE otro.id<>e.id
            AND UPPER(BTRIM(REPLACE(otro.cedula,'-','')))=UPPER(BTRIM(REPLACE(e.cedula,'-','')))
        )
      RETURNING id
    `);
    const cedulasConflicto=await client.query(`
      SELECT COUNT(*)::int AS total FROM estudiantes e
      WHERE e.cedula LIKE '%-%' AND EXISTS (
        SELECT 1 FROM estudiantes otro
        WHERE otro.id<>e.id
          AND UPPER(BTRIM(REPLACE(otro.cedula,'-','')))=UPPER(BTRIM(REPLACE(e.cedula,'-','')))
      )
    `);
    await client.query(`
      CREATE OR REPLACE FUNCTION normalizar_cedula_estudiante_fn()
      RETURNS trigger AS $$
      BEGIN
        NEW.cedula := BTRIM(REPLACE(NEW.cedula,'-',''));
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql
    `);
    await client.query(`DROP TRIGGER IF EXISTS trg_normalizar_cedula_estudiante ON estudiantes`);
    await client.query(`
      CREATE TRIGGER trg_normalizar_cedula_estudiante
      BEFORE INSERT OR UPDATE OF cedula ON estudiantes
      FOR EACH ROW EXECUTE FUNCTION normalizar_cedula_estudiante_fn()
    `);
    if(cedulasAntes.rows[0].total){
      console.log(`✅ Cédulas estudiantiles normalizadas: ${cedulasActualizadas.rowCount} de ${cedulasAntes.rows[0].total}`);
    }
    if(cedulasConflicto.rows[0].total){
      console.warn(`⚠️ Cédulas con guiones no modificadas por posible duplicado: ${cedulasConflicto.rows[0].total}`);
    }

    // ── EXPEDIENTE INTEGRAL DEL ESTUDIANTE ───────────────────────────
    // No duplica ni modifica los documentos fuente. Únicamente conserva la
    // trazabilidad de cada compilación solicitada para una entidad externa.
    await client.query(`
      CREATE TABLE IF NOT EXISTS expediente_integral_generaciones (
        id                    BIGSERIAL PRIMARY KEY,
        estudiante_id         INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE RESTRICT,
        generado_por          INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        entidad_solicitante   TEXT NOT NULL,
        motivo                TEXT NOT NULL,
        incluye_confidenciales BOOLEAN NOT NULL DEFAULT false,
        curso_lectivo         INTEGER,
        generado_at           TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_exp_integral_estudiante
      ON expediente_integral_generaciones(estudiante_id,generado_at DESC)`);

    // ── CONVOCATORIAS / PRUEBAS DE AMPLIACIÓN ───────────────────────
    // El expediente consolida la condición completa del estudiante. El detalle
    // conserva una fila por materia (o por semestre para Hogar/Industriales),
    // incluso después del cierre anual, para que el control no dependa de las
    // evaluaciones crudas que se depuran al aplicar la matrícula del año nuevo.
    await client.query(`
      CREATE TABLE IF NOT EXISTS convocatoria_expedientes (
        id                    BIGSERIAL PRIMARY KEY,
        estudiante_id         INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE RESTRICT,
        anio                  INTEGER NOT NULL,
        nivel                 INTEGER NOT NULL,
        seccion_id            INTEGER REFERENCES secciones(id) ON DELETE SET NULL,
        total_aplazadas       INTEGER NOT NULL DEFAULT 0,
        limite_institucional  INTEGER NOT NULL DEFAULT 7,
        conducta_incluida     BOOLEAN NOT NULL DEFAULT false,
        modo_informativo      BOOLEAN NOT NULL DEFAULT true,
        condicion             TEXT NOT NULL DEFAULT 'sincronizado'
          CHECK(condicion IN ('sincronizado','con_derecho','bloqueado_limite','bloqueado_ausentismo','pendiente','aprobado','repite')),
        sincronizado_por      INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        sincronizado_at       TIMESTAMP NOT NULL DEFAULT NOW(),
        cerrado_at            TIMESTAMP,
        UNIQUE(estudiante_id,anio)
      )
    `);
    await client.query(`ALTER TABLE convocatoria_expedientes DROP CONSTRAINT IF EXISTS convocatoria_expedientes_condicion_check`);
    await client.query(`ALTER TABLE convocatoria_expedientes ADD CONSTRAINT convocatoria_expedientes_condicion_check
      CHECK(condicion IN ('sincronizado','con_derecho','bloqueado_limite','bloqueado_ausentismo','pendiente','aprobado','repite'))`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_conv_exp_anio_estado
      ON convocatoria_expedientes(anio,condicion,seccion_id)`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS convocatoria_materias (
        id                    BIGSERIAL PRIMARY KEY,
        expediente_id         BIGINT NOT NULL REFERENCES convocatoria_expedientes(id) ON DELETE CASCADE,
        materia_id            INTEGER REFERENCES materias(id) ON DELETE SET NULL,
        materia_nombre        TEXT NOT NULL,
        periodo_origen        TEXT NOT NULL DEFAULT 'Anual',
        asignacion_id         INTEGER REFERENCES asignaciones(id) ON DELETE SET NULL,
        profesor_id           INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        nota_origen           NUMERIC(6,2),
        nota_minima           NUMERIC(6,2) NOT NULL,
        estado                TEXT NOT NULL DEFAULT 'primera_pendiente'
          CHECK(estado IN ('bloqueada','primera_pendiente','segunda_pendiente','estrategia_pendiente','tes_pendiente','aprobada','reprobada')),
        primera_nota          NUMERIC(6,2),
        primera_fecha         DATE,
        primera_registrada_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        primera_registrada_at TIMESTAMP,
        segunda_nota          NUMERIC(6,2),
        segunda_fecha         DATE,
        segunda_registrada_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        segunda_registrada_at TIMESTAMP,
        cumple_pruebas_tareas BOOLEAN,
        cumple_asistencia     BOOLEAN,
        cumple_proyectos      BOOLEAN,
        presento_ambas        BOOLEAN,
        estrategia_nota       NUMERIC(6,2),
        estrategia_fecha      DATE,
        estrategia_registrada_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        estrategia_registrada_at TIMESTAMP,
        nota_final            NUMERIC(6,2),
        observaciones         TEXT NOT NULL DEFAULT '',
        updated_at            TIMESTAMP NOT NULL DEFAULT NOW(),
        UNIQUE(expediente_id,materia_nombre,periodo_origen)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_conv_mat_profesor
      ON convocatoria_materias(profesor_id,estado)`);
    // Compatibilidad si la tabla fue creada durante una instalación de prueba.
    await client.query(`ALTER TABLE convocatoria_materias DROP CONSTRAINT IF EXISTS convocatoria_materias_estado_check`);
    await client.query(`ALTER TABLE convocatoria_materias ADD CONSTRAINT convocatoria_materias_estado_check
      CHECK(estado IN ('bloqueada','primera_pendiente','segunda_pendiente','estrategia_pendiente','tes_pendiente','aprobada','reprobada'))`);
    // Regla institucional definitiva: Conducta se gestiona mediante TES y no
    // cuenta dentro del máximo de materias académicas (7 en 7.º-9.º y 8 en
    // 10.º-11.º). Se corrigen también expedientes calculados con reglas viejas,
    // sin esperar a que alguien presione Recalcular.
    await client.query(`UPDATE convocatoria_expedientes ce SET
        total_aplazadas=(SELECT COUNT(*)::integer FROM convocatoria_materias cm
          WHERE cm.expediente_id=ce.id AND cm.materia_nombre<>'Conducta'),
        limite_institucional=CASE WHEN ce.nivel<=9 THEN 7 ELSE 8 END,
        conducta_incluida=EXISTS(SELECT 1 FROM convocatoria_materias cm
          WHERE cm.expediente_id=ce.id AND cm.materia_nombre='Conducta')`);
    await client.query(`UPDATE convocatoria_expedientes ce SET condicion=CASE
        WHEN EXISTS(SELECT 1 FROM convocatoria_ausentismo ca
          WHERE ca.estudiante_id=ce.estudiante_id AND ca.anio=ce.anio
            AND ca.activa=true AND ca.confirmada_docente=true) THEN 'bloqueado_ausentismo'
        WHEN ce.total_aplazadas>ce.limite_institucional THEN 'bloqueado_limite'
        ELSE 'con_derecho' END
      WHERE ce.condicion IN ('sincronizado','con_derecho','bloqueado_limite','bloqueado_ausentismo')`);

    // Retirar bloqueos heredados que no tienen confirmación expresa del
    // profesor. Se conserva el registro histórico para auditoría, pero deja de
    // afectar Convocatoria y Matrícula hasta que el docente vuelva a marcarlo.
    await client.query(`UPDATE convocatoria_expedientes ce SET condicion=CASE
        WHEN ce.total_aplazadas>ce.limite_institucional THEN 'bloqueado_limite'
        ELSE 'con_derecho' END
      WHERE ce.condicion='bloqueado_ausentismo'
        AND NOT EXISTS(SELECT 1 FROM convocatoria_ausentismo ca
          WHERE ca.estudiante_id=ce.estudiante_id AND ca.anio=ce.anio
            AND ca.activa=true AND ca.confirmada_docente=true)`);
    await client.query(`UPDATE convocatoria_materias cm SET estado='primera_pendiente',updated_at=NOW()
      FROM convocatoria_expedientes ce
      WHERE ce.id=cm.expediente_id AND cm.estado='bloqueada'
        AND ce.condicion NOT IN ('bloqueado_limite','bloqueado_ausentismo')
        AND cm.primera_nota IS NULL AND cm.segunda_nota IS NULL AND cm.estrategia_nota IS NULL`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS convocatoria_eventos (
        id              BIGSERIAL PRIMARY KEY,
        expediente_id   BIGINT NOT NULL REFERENCES convocatoria_expedientes(id) ON DELETE CASCADE,
        materia_id      BIGINT REFERENCES convocatoria_materias(id) ON DELETE SET NULL,
        tipo            TEXT NOT NULL,
        detalle         JSONB NOT NULL DEFAULT '{}'::jsonb,
        usuario_id      INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        created_at      TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_conv_eventos_exp
      ON convocatoria_eventos(expediente_id,created_at DESC)`);

    await client.query(`
      ALTER TABLE consecutivos ADD COLUMN IF NOT EXISTS anio INTEGER;
      UPDATE consecutivos c SET anio=p.anio FROM debidos_procesos p
        WHERE c.id=p.consecutivo_id AND c.anio IS NULL;
      UPDATE consecutivos c SET anio=p.anio FROM protocolos p
        WHERE c.id=p.consecutivo_id AND c.anio IS NULL;
      UPDATE consecutivos c SET anio=m.anio FROM minutas m
        WHERE c.id=m.consecutivo_id AND c.anio IS NULL;
      UPDATE consecutivos SET anio=EXTRACT(YEAR FROM fecha)::int WHERE anio IS NULL;
      ALTER TABLE consecutivos ALTER COLUMN anio SET NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS consecutivos_anio_tipo_numero_activo
        ON consecutivos(anio,tipo,numero) WHERE eliminado=false;
      DROP INDEX IF EXISTS consecutivos_tipo_numero_activo
    `);
    await require("./utils/programas-estudiantiles").prepararProgramasEstudiantiles(client);
    console.log("✅ Base de datos lista");
  } finally {
    client.release();
  }
}

module.exports = { pool, initDB };
