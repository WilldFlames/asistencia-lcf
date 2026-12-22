const test = require('node:test');
const assert = require('node:assert/strict');
const { ANIO,META_MINUTOS,CARGOS,programasActivos,servicioFamilia } = require('../utils/programas-estudiantiles');
const { protegerConsultaHistorica } = require('../utils/consulta-lectiva');

test('programas estudiantiles respeta el curso 2027 y los seis cargos', async () => {
  assert.equal(ANIO,2027);
  assert.equal(META_MINUTOS,1800);
  assert.deepEqual(CARGOS,['presidente','vicepresidente','tesorero','fiscal','vocal_1','vocal_2']);
  const db = {async query(sql,args){
    assert.match(sql,/estado='activo'/);
    assert.deepEqual(args,[2027]);
    return {rowCount:0};
  }};
  assert.equal(await programasActivos(db),false);
});

test('el resumen familiar solo entrega el registro del estudiante con inicio en curso activo', async () => {
  assert.deepEqual(await servicioFamilia({query:async()=>({rows:[]})},17),{disponible:false});
  let llamadas = 0;
  const db = {async query(sql,args){
    llamadas++;
    if(llamadas === 1) {
      assert.deepEqual(args,[2027,17]);
      assert.match(sql,/servicio_comunal_inicio/);
      assert.match(sql,/al.estado='activo'/);
      return {rows:[{grupo_id:3,cerrado_en:null}]};
    }
    assert.deepEqual(args,[3,17]);
    return {rows:[{fecha:'2027-03-10',minutos:900},{fecha:'2027-03-11',minutos:420}]};
  }};
  assert.deepEqual(await servicioFamilia(db,17),{disponible:true,minutos:1320,restantes:480,cerrado:false,
    registros:[{fecha:'2027-03-10',minutos:900},{fecha:'2027-03-11',minutos:420}]});
});

test('Pautas y Minutas conservan lectura y protegen cambios de un curso histórico', async () => {
  for(const tabla of ['protocolos','minutas']){
    let lectivo=2027;
    const db={async query(sql){
      return {rowCount:1,rows:[{anio:sql.includes('anios_lectivos')?lectivo:2026}]};
    }};
    const middleware=protegerConsultaHistorica(db,tabla);
    for(const method of ['GET','PUT','DELETE']){
      let estado=null,continuo=false;
      const res={status(s){estado=s;return this;},json(){}};
      await middleware({method,params:{id:'12'}},res,error=>{assert.ifError(error);continuo=true;});
      assert.equal(continuo,method==='GET');
      assert.equal(estado,method==='GET'?null:403);
    }
    lectivo=2026;
    let continuo=false;
    await middleware({method:'PUT',params:{id:'12'}},{},error=>{assert.ifError(error);continuo=true;});
    assert.equal(continuo,true);
  }
});
