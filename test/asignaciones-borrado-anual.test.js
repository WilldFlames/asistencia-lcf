const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const admin=fs.readFileSync(path.join(__dirname,"../routes/admin.js"),"utf8");

test("el borrado anual solo toca el próximo curso confirmado si está libre de vínculos",async()=>{
  const codigo=admin.match(/router\.delete\("\/asignaciones\/anio\/:anio",onlyAdmin,(async[\s\S]*?\n\})\);/)[1];
  for(const caso of [
    {activo:2027,total:4,estado:409},
    {activo:2026,total:4,celdas:2,estado:409},
    {activo:2026,total:5,estado:409},
    {activo:2026,total:4,estado:200}
  ]){
    const consultas=[];
    const db={query:async(sql,params)=>{consultas.push({sql,params});return {rowCount:4};},release(){}};
    const ruta=vm.runInNewContext(`(${codigo})`,{
      pool:{connect:async()=>db},obtenerAnioActivo:async()=>caso.activo,
      resumenBorradoAsignaciones:async()=>({total:caso.total,celdas_vinculadas:caso.celdas||0})
    });
    const res={codigo:200,status(n){this.codigo=n;return this;},json(r){this.body=r;}};
    await ruta({params:{anio:"2027"},body:{confirmar_anio:2027,confirmar_total:4}},res);
    assert.equal(res.codigo,caso.estado);
    const borrados=consultas.filter(x=>x.sql.startsWith("DELETE"));
    assert.equal(borrados.length,caso.estado===200?1:0);
    if(caso.estado===200){
      assert.equal(borrados[0].sql,"DELETE FROM asignaciones WHERE anio=$1");
      assert.equal(borrados[0].params[0],2027);
    }
  }
});
