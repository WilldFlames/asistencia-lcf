const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const admin=fs.readFileSync(path.join(__dirname,"../routes/admin.js"),"utf8");
const codigo=admin.match(/router\.put\("\/asignaciones\/:id", onlyAdmin, (async[\s\S]*?\n\})\);/)[1];

test("editar asignaciones devuelve 409 y revierte el período compañero si hay duplicado",async()=>{
  for(const materia of ["Matemática","Educación para el Hogar"]){
    const consultas=[];
    const db={
      async query(sql){
        consultas.push(sql);
        if(sql.startsWith("SELECT"))return {rows:[{materia_nombre:materia,anio:2027,nivel:7,seccion_id:1,materia_id:12,subgrupo:"A"}]};
        if(sql.includes("RETURNING id"))throw Object.assign(new Error("duplicado"),{code:"23505"});
        return {rows:[]};
      },
      release(){consultas.push("RELEASE");}
    };
    const ruta=vm.runInNewContext(`(${codigo})`,{pool:{connect:async()=>db}});
    const res={status(n){this.codigo=n;return this;},json(r){this.body=r;}};
    await ruta({params:{id:1},body:{profesor_id:54,seccion_id:1,materia_id:12}},res);
    assert.equal(res.codigo,409);
    assert.match(res.body.error,/Ya existe una asignación/);
    assert.equal(consultas.filter(sql=>sql.startsWith("UPDATE")).length,materia==="Matemática"?1:2);
    assert.deepEqual(consultas.slice(-2),["ROLLBACK","RELEASE"]);
    assert.ok(!consultas.includes("COMMIT"));
  }
});
