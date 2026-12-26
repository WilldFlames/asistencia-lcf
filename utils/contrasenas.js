const bcrypt = require("bcryptjs");

function errorPasswordNueva(password) {
  if (typeof password !== "string" || password.length < 10) {
    return "La nueva contraseña debe tener al menos 10 caracteres.";
  }
  if (Buffer.byteLength(password, "utf8") > 72) {
    return "La contraseña es demasiado larga. Usá hasta 72 bytes (las tildes y los emojis pueden ocupar más).";
  }
  return null;
}

async function actualizarPassword(db, cuenta, hash) {
  const { tipo, id, password_hash, sid_activo } = cuenta;
  const resultado = tipo === "personal"
    ? await db.query(`UPDATE usuarios SET password_hash=$1, primer_login=false
        WHERE id=$2 AND password_hash=$3 AND activo AND NOT COALESCE(eliminado,false)
        RETURNING id`, [hash, id, password_hash])
    : await db.query(`UPDATE padres_acceso SET password_hash=$1, primer_login=false
        WHERE id=$2 AND password_hash=$3 AND activo AND servicio_habilitado
          AND ($4::text IS NULL OR sid_activo=$4) RETURNING id`, [hash, id, password_hash, sid_activo ?? null]);
  return resultado.rowCount > 0;
}

async function cambiarPasswordConActual(db, cuenta, actual, nueva) {
  if (!cuenta || !await bcrypt.compare(actual, cuenta.password_hash)) return null;
  const hash = await bcrypt.hash(nueva, 10);
  return await actualizarPassword(db, cuenta, hash) ? hash : null;
}

module.exports = { actualizarPassword, cambiarPasswordConActual, errorPasswordNueva };
