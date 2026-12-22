const { obtenerAnioActivo } = require("./lectivo");

async function anioConsulta(req) {
  const anio = Number(req.query.anio);
  return Number.isInteger(anio) && anio >= 2000 && anio <= 2200 ? anio : obtenerAnioActivo();
}

function protegerConsultaHistorica(db, tabla) {
  const tablas = new Set(["protocolos", "minutas"]);
  if (!tablas.has(tabla)) throw new Error("Tabla de consulta inválida.");
  return async (req,res,next) => {
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
    if (tabla === "protocolos" && req.params.id === "config-centro" && req.method === "PUT") return next();
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) return res.status(400).json({error:"Registro inválido."});
    try {
      const r = await db.query(`SELECT anio FROM ${tabla} WHERE id=$1`, [id]);
      if (!r.rowCount) return res.status(404).json({error:"Registro no encontrado."});
      if (Number(r.rows[0].anio) !== await obtenerAnioActivo(db))
        return res.status(403).json({error:"El curso lectivo de este registro está disponible solo para consulta."});
      next();
    } catch (error) { next(error); }
  };
}

module.exports = { anioConsulta, protegerConsultaHistorica };
