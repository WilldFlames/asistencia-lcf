const { obtenerAnioActivo } = require("./lectivo");

async function registrarAvisosMovimiento(db, { seccionId, subgrupo, mensaje, tipo,
  anio = null, referenciaId = null, excluirUsuarioId = null }) {
  if(!seccionId) return 0;
  const curso = anio ?? await obtenerAnioActivo(db);
  const resultado = await db.query(`
    WITH destinatarios AS (
      SELECT a.profesor_id AS destinatario_id
      FROM asignaciones a
      WHERE a.seccion_id=$1 AND a.anio=$3 AND COALESCE(a.activa,true)
        AND (
          COALESCE(BTRIM(a.subgrupo),'')=''
          OR COALESCE($2::text,'')=''
          OR UPPER(BTRIM(a.subgrupo))=UPPER($2::text)
        )
      UNION
      SELECT sg.profesor_id AS destinatario_id
      FROM seccion_guia sg
      WHERE sg.seccion_id=$1
    )
    INSERT INTO notificaciones (usuario_id,tipo,mensaje,referencia_id)
    SELECT u.id,$4,$5,$6
    FROM destinatarios d JOIN usuarios u ON u.id=d.destinatario_id
    WHERE u.activo=true AND NOT COALESCE(u.eliminado,false)
      AND u.id IS DISTINCT FROM $7::int
    RETURNING id
  `, [seccionId,subgrupo?.trim()||"",curso,tipo,mensaje,referenciaId,excluirUsuarioId]);
  return resultado.rows.length;
}

module.exports = { registrarAvisosMovimiento };
