const router = require("express").Router();
const { createHash, randomBytes } = require("node:crypto");
const bcrypt = require("bcryptjs");
const webpush = require("web-push");
const { pool } = require("../db");
const { createRateLimiter } = require("../middleware/security");
const { estaConfigurado } = require("../utils/push-familias");
const { actualizarPassword, errorPasswordNueva } = require("../utils/contrasenas");

const limiteSolicitud = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10, porIdentidad: false });
const limiteConfirmacion = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 12, porIdentidad: false });
const digest = value => createHash("sha256").update(value).digest("hex");
const huella = ({ cuenta, suscripcion }) => digest(JSON.stringify([
  cuenta.cedula, cuenta.password_hash, suscripcion.endpoint, suscripcion.p256dh, suscripcion.auth
]));

async function personal(db, valor, porId = false) {
  const r = await db.query(`SELECT id, cedula, password_hash,
      activo AND NOT COALESCE(eliminado,false) AND primer_login IS FALSE AS disponible
    FROM usuarios WHERE ${porId ? "id" : "cedula"}=$1`, [valor]);
  return r.rows[0] ? { ...r.rows[0], tipo: "personal" } : null;
}

async function familia(db, valor, porId = false) {
  const r = await db.query(`SELECT p.id, p.cedula, p.password_hash, p.primer_login
    FROM padres_acceso p WHERE p.${porId ? "id" : "cedula"}=$1 AND p.activo AND p.servicio_habilitado
      AND EXISTS (SELECT 1 FROM encargados enc JOIN estudiantes e ON e.id=enc.estudiante_id
        WHERE regexp_replace(translate(enc.cedula,'./-' || chr(92),''),'[[:space:]]','','g')=p.cedula
          AND enc.es_principal AND e.activo AND NOT COALESCE(e.archivado,false))`, [valor]);
  return r.rows[0] ? { ...r.rows[0], tipo: "familia", disponible: r.rows[0].primer_login === false } : null;
}

async function vinculoPrincipal(db, portal, cedula, dispositivo) {
  const esFamilia = portal === "familia";
  const funcionario = await personal(db, cedula);
  if (esFamilia && funcionario) return null;
  const cuenta = esFamilia ? await familia(db, cedula) : funcionario;
  if (!cuenta?.disponible) return null;
  const tabla = esFamilia ? "push_suscripciones" : "push_suscripciones_personal";
  const propietario = esFamilia ? "padre_acceso_id" : "usuario_id";
  const filtro = dispositivo.id ? "id=$2" : "endpoint=$2 AND p256dh=$3 AND auth=$4";
  const parametros = dispositivo.id ? [cuenta.id, dispositivo.id] :
    [cuenta.id, dispositivo.endpoint, dispositivo.p256dh, dispositivo.auth];
  const r = await db.query(`SELECT id,endpoint,p256dh,auth FROM ${tabla}
    WHERE ${propietario}=$1 AND ${filtro}`, parametros);
  return r.rows[0] ? { cuenta, suscripcion: r.rows[0] } : null;
}

async function enviarNotificacion(portal, cedula, dispositivo) {
  const vinculo = await vinculoPrincipal(pool, portal, cedula, dispositivo);
  if (!vinculo) return;
  const { cuenta, suscripcion } = vinculo;
  const token = randomBytes(32).toString("base64url");
  const escrito = await pool.query(`INSERT INTO recuperacion_password_dispositivo
      (tipo,cuenta_id,portal,suscripcion_id,token_hash,huella_cuenta,solicitado_en,vence_en)
    VALUES($1,$2,$3,$4,$5,$6,NOW(),NOW()+INTERVAL '10 minutes')
    ON CONFLICT (tipo,cuenta_id) DO UPDATE SET portal=EXCLUDED.portal,suscripcion_id=EXCLUDED.suscripcion_id,
      token_hash=EXCLUDED.token_hash,huella_cuenta=EXCLUDED.huella_cuenta,solicitado_en=EXCLUDED.solicitado_en,
      vence_en=EXCLUDED.vence_en
    WHERE recuperacion_password_dispositivo.solicitado_en <= NOW()-INTERVAL '2 minutes'
    RETURNING cuenta_id`, [cuenta.tipo, cuenta.id, portal, suscripcion.id, digest(token), huella(vinculo)]);
  if (!escrito.rowCount) return;

  const ruta = portal === "familia" ? "/?app=familias" : "/personal?app=personal";
  await webpush.sendNotification({
    endpoint: suscripcion.endpoint,
    keys: { p256dh: suscripcion.p256dh, auth: suscripcion.auth }
  }, JSON.stringify({
    app: portal === "familia" ? "familias" : "personal",
    title: "Recuperación de contraseña",
    body: "Tocá esta notificación para elegir una nueva contraseña. El acceso vence en 10 minutos.",
    tag: "lcf-recuperar-password",
    url: ruta + "#recuperar=" + token
  }), { TTL: 600, urgency: "high", timeout: 10000 });
}

router.post("/solicitar", limiteSolicitud, (req, res) => {
  const { tipo, cedula, dispositivo } = req.body || {};
  const { endpoint, p256dh, auth } = dispositivo || {};
  const origen = typeof endpoint === "string" && URL.canParse(endpoint) ? new URL(endpoint) : null;
  if (!["personal", "familia"].includes(tipo) || typeof cedula !== "string" || !cedula.trim() || cedula.length > 60 ||
      origen?.protocol !== "https:" || endpoint.length > 4096 || origen.username || origen.password ||
      typeof p256dh !== "string" || !p256dh || p256dh.length > 200 ||
      typeof auth !== "string" || !auth || auth.length > 200) {
    return res.status(400).json({ error: "Ingresá tu cédula desde el dispositivo vinculado a LCF." });
  }
  if (!estaConfigurado())
    return res.status(409).json({ error: "Las notificaciones de recuperación no están disponibles. Contactá al liceo." });
  const identidad = tipo === "familia" ? cedula.replace(/[\s\-./\\]/g,"") : cedula.trim();
  res.status(202).json({ ok: true });
  // La respuesta es igual para dispositivos o cuentas desconocidas.
  enviarNotificacion(tipo, identidad, { endpoint, p256dh, auth })
    .catch(() => console.error("[Recuperación] No se pudo completar una notificación de cambio."));
});

async function revocarSesiones(db, cuenta) {
  await db.query("UPDATE padres_acceso SET sid_activo=NULL WHERE cedula=$1", [cuenta.cedula]);
  const r = await db.query("SELECT to_regclass('session') IS NOT NULL AS existe");
  if (!r.rows[0].existe) return;
  await db.query(`DELETE FROM "session"
    WHERE sess::jsonb #>> '{padre,cedula}'=$1 OR sess::jsonb #>> '{usuario,id}'=$2`,
    [cuenta.cedula, cuenta.tipo === "personal" ? String(cuenta.id) : null]);
}

async function confirmarCambio(tokenHash, nueva) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query(`SELECT * FROM recuperacion_password_dispositivo
      WHERE token_hash=$1 AND vence_en>NOW() FOR UPDATE`, [tokenHash]);
    const solicitud = r.rows[0];
    const inicial = solicitud && await (solicitud.tipo === "personal" ? personal : familia)(client, solicitud.cuenta_id, true);
    const vinculo = inicial && await vinculoPrincipal(client, solicitud.portal, inicial.cedula, { id: solicitud.suscripcion_id });
    const cuenta = vinculo?.cuenta;
    if (!cuenta || cuenta.id !== solicitud.cuenta_id || cuenta.tipo !== solicitud.tipo ||
        huella(vinculo) !== solicitud.huella_cuenta ||
        !await actualizarPassword(client, cuenta, await bcrypt.hash(nueva, 10))) {
      await client.query("ROLLBACK");
      return false;
    }
    await revocarSesiones(client, cuenta);
    await client.query("DELETE FROM recuperacion_password_dispositivo WHERE token_hash=$1", [tokenHash]);
    await client.query("COMMIT");
    return true;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

router.post("/confirmar", limiteConfirmacion, async (req, res, next) => {
  const { token, password_nuevo } = req.body || {};
  const mensaje = "La solicitud venció, ya se usó o dejó de estar vinculada. Pedí una notificación nueva.";
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return res.status(400).json({ error: mensaje });
  const error = errorPasswordNueva(password_nuevo);
  if (error) return res.status(400).json({ error });
  try {
    if (!await confirmarCambio(digest(token), password_nuevo)) return res.status(400).json({ error: mensaje });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
