const { fechaCR } = require("./lectivo");

const MAX_CUPO = 26;
const MAX_REPITENTES = 6;
const MAX_NO_REPITENTES = MAX_CUPO - MAX_REPITENTES;

function cuposSeparadosVigentes(anio, fecha = fechaCR()) {
  return Number(anio) >= 2027 && fecha >= "2026-12-09";
}

function errorCupoSeccion({ocupados, repitentes, esRepitente, mismaSeccion, mismaCategoria, separados,
  forzar, autorizarRepitentes, autorizarNoRepitentes, nombre}) {
  if(ocupados>=MAX_CUPO && (separados ? !mismaSeccion : !forzar))
    return {error:`La sección ${nombre} alcanzó el cupo total de ${MAX_CUPO} estudiantes.`,llena:true};
  if(!separados || !mismaSeccion || !mismaCategoria){
    if(esRepitente && repitentes>=MAX_REPITENTES && !(separados && autorizarRepitentes===true))
      return {error:`La sección ${nombre} alcanzó el cupo de ${MAX_REPITENTES} repitentes.${separados?' Solo Administración puede autorizar una excepción.':''}`,repitentes_lleno:true};
    if(separados && !esRepitente && ocupados-repitentes>=MAX_NO_REPITENTES && autorizarNoRepitentes!==true)
      return {error:`La sección ${nombre} ya alcanzó el cupo de ${MAX_NO_REPITENTES} estudiantes nuevos o promovidos.`,no_repitentes_lleno:true};
  }
  return null;
}

module.exports = {MAX_CUPO,MAX_REPITENTES,MAX_NO_REPITENTES,cuposSeparadosVigentes,errorCupoSeccion};
