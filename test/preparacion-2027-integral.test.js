const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const root=path.join(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');

test('horarios importa Excel de forma transaccional y conserva secciones no incluidas',()=>{
  const r=read('routes/horarios.js'),h=read('public/index.html');
  assert.match(r,/router\.post\('\/importar',requireRol\('admin'\)/);
  assert.match(r,/DELETE FROM horarios WHERE anio=\$1 AND seccion_id=ANY/);
  assert.match(r,/BEGIN[\s\S]*pg_advisory_xact_lock[\s\S]*COMMIT/);
  assert.match(h,/Plantilla Excel/);
  assert.match(h,/Asignaciones válidas/);
  assert.match(h,/horImportarExcel/);
});

test('el editor de horario expone I y II período sin ocultar la primera asignación',()=>{
  const r=read('routes/horarios.js'),h=read('public/index.html');
  const tramo=r.slice(r.indexOf('router.get("/asignaciones/:seccion_id"'),r.indexOf('// ── VACIAR'));
  assert.doesNotMatch(tramo,/NOT\s*\([\s\S]*a2\.periodo/);
  assert.match(h,/const periodo=esTallerRotativo && a\.periodo/);
  assert.match(h,/\['Educación para el Hogar','Artes Industriales'\]\.includes\(a\.materia_nombre\)/);
});

test('matrícula separa los cupos de nuevos o promovidos y repitentes desde la fecha acordada',()=>{
  const r=read('routes/matricula.js'),db=read('db.js'),h=read('public/index.html');
  const vm=require('node:vm');
  const scope={require:()=>({fechaCR:()=>'2026-12-09'}),module:{exports:{}}};
  vm.runInNewContext(read('utils/cupos-matricula.js'),scope);
  const {cuposSeparadosVigentes,errorCupoSeccion,MAX_CUPO,MAX_REPITENTES,MAX_NO_REPITENTES}=scope.module.exports;
  assert.deepEqual([MAX_CUPO,MAX_NO_REPITENTES,MAX_REPITENTES],[26,20,6]);
  assert.equal(cuposSeparadosVigentes(2027,'2026-12-08'),false);
  assert.equal(cuposSeparadosVigentes(2027,'2026-12-09'),true);
  assert.equal(cuposSeparadosVigentes(2026,'2026-12-09'),false);
  const cupo={separados:true,nombre:'8-1',forzar:true};
  assert.equal(errorCupoSeccion({...cupo,ocupados:20,repitentes:0,esRepitente:false}).no_repitentes_lleno,true);
  assert.equal(errorCupoSeccion({...cupo,ocupados:20,repitentes:0,esRepitente:true}),null);
  assert.equal(errorCupoSeccion({...cupo,ocupados:6,repitentes:6,esRepitente:true}).repitentes_lleno,true);
  assert.equal(errorCupoSeccion({...cupo,ocupados:6,repitentes:6,esRepitente:true,autorizarRepitentes:true}),null);
  assert.equal(errorCupoSeccion({...cupo,ocupados:6,repitentes:6,esRepitente:true,autorizarRepitentes:"true"}).repitentes_lleno,true);
  assert.equal(errorCupoSeccion({...cupo,ocupados:26,repitentes:6,esRepitente:true,autorizarRepitentes:true}).llena,true);
  assert.equal(errorCupoSeccion({...cupo,ocupados:20,repitentes:0,esRepitente:false,autorizarRepitentes:true}).no_repitentes_lleno,true);
  assert.equal(errorCupoSeccion({...cupo,ocupados:20,repitentes:0,esRepitente:false,autorizarNoRepitentes:true}),null);
  assert.equal(errorCupoSeccion({...cupo,ocupados:20,repitentes:0,esRepitente:false,autorizarNoRepitentes:"true"}).no_repitentes_lleno,true);
  assert.equal(errorCupoSeccion({...cupo,ocupados:26,repitentes:6,esRepitente:false,autorizarNoRepitentes:true}).llena,true);
  assert.equal(errorCupoSeccion({...cupo,ocupados:6,repitentes:6,esRepitente:false}),null);
  assert.equal(errorCupoSeccion({...cupo,ocupados:26,repitentes:3,esRepitente:true}).llena,true);
  assert.equal(errorCupoSeccion({...cupo,ocupados:26,repitentes:3,esRepitente:false,mismaSeccion:true,mismaCategoria:true}),null);
  assert.match(r,/no_repitentes_disponibles:libresNoRepitentes/);
  assert.match(r,/max_repitentes: MAX_REPITENTES/);
  assert.match(db,/repitente BOOLEAN NOT NULL DEFAULT false/);
  assert.match(h,/id="mat-repitente"/);
});

test('becas de matrícula alimenta un padrón por curso lectivo',()=>{
  const m=read('routes/matricula.js'),c=read('routes/comedor.js'),db=read('db.js');
  assert.match(db,/CREATE TABLE IF NOT EXISTS becas_comedor_anio/);
  assert.match(m,/INSERT INTO becas_comedor_anio/);
  assert.match(c,/LEFT JOIN becas_comedor_anio/);
  assert.match(c,/anio===activo/);
});

test('EPI permite preparar el comité y habilita las alertas para integrantes del curso activo',()=>{
  const e=read('routes/epi.js');
  assert.match(e,/const INICIO_EPI = 2027/);
  assert.match(e,/const anio = await obtenerAnioActivo\(\)/);
  assert.match(e,/const configurar = usuario\.rol === "admin"/);
  assert.match(e,/const miembroActivo = operativo && nivel!==null/);
  assert.match(e,/if\(!epi\.miembro_activo\)/);
  assert.match(e,/WHERE at\.anio=\$1 AND s\.nivel=\$2/);
  assert.match(e,/WHERE at\.id=\$1 AND at\.anio=\$2 AND at\.estado NOT IN \('cerrada','eliminada'\) FOR UPDATE OF at/);
});

test('configurar año admite un segundo grupo de Inglés Conversacional',()=>{
  const r=read('routes/configAnio.js'),h=read('public/index.html'),m=read('routes/matricula.js');
  assert.match(r,/\["Inglés Conversacional","Diseño Publicitario","Matem\/AMPROSA"\]/);
  assert.match(h,/\['Inglés Conversacional','Inglés Conversacional'\]/);
  assert.match(m,/seccion\.tec_b==='Inglés Conversacional'/);
});

test('administración puede reabrir paso 2 conservando borradores posteriores',()=>{
  const r=read('routes/expedientesConducta.js');
  assert.match(r,/confirmar_posteriores/);
  assert.match(r,/WHERE expediente_id=\$1 AND paso>=2/);
  assert.match(r,/DELETE FROM expedientes_conducta_aprobaciones/);
});

test('las excepciones de cupo requieren confirmación de Administración y quedan en el historial',async()=>{
  const ruta=read('routes/matricula.js'),html=read('public/index.html');
  assert.equal((ruta.match(/=validarCupoMatricula\(req,\{/g)||[]).length,2);
  assert.match(ruta,/'excepcion_cupo_repitentes'/);
  assert.match(ruta,/'excepcion_cupo_no_repitentes'/);
  const fuente=html.match(/async function guardarConExcepcionCupo\(url,datos\)\{[\s\S]*?\n\}/)[0];
  const vm=require('node:vm');
  for(const categoria of ['repitente','no_repitente']){
    const campo=`autorizar_cupo_${categoria}`;
    for(const [rol,confirmado,envios,avisos] of [['admin',true,2,1],['admin',false,1,1],['auxiliar',true,1,0]]){
      const intentos=[];
      let confirmaciones=0;
      const guardar=vm.runInNewContext(`(${fuente})`,{
        ME:{rol},confirm:()=>{confirmaciones++;return confirmado;},
        api:async(url,metodo,body)=>{
          intentos.push({...body});
          if(intentos.length===1) throw Object.assign(new Error('Cupo ocupado'),{[`puede_${campo}`]:true});
          return {ok:true};
        }
      });
      if(envios===2) assert.equal((await guardar('/matricula',{})).ok,true);
      else await assert.rejects(guardar('/matricula',{}),/Cupo ocupado/);
      assert.deepEqual(intentos,envios===2?[{},{[campo]:true}]:[{}]);
      assert.equal(confirmaciones,avisos);
    }
  }
});

test('la excepción para nuevos y promovidos se limita a Administración en décimo y undécimo',()=>{
  const vm=require('node:vm');
  const ruta=read('routes/matricula.js');
  const fuente=ruta.slice(ruta.indexOf('function validarCupoMatricula'),ruta.indexOf('async function registrarExcepcionCupoMatricula'));
  const scope={require:()=>({}),module:{exports:{}}};
  vm.runInNewContext(read('utils/cupos-matricula.js'),scope);
  const validar=vm.runInNewContext(`(${fuente})`,scope.module.exports);
  const caso={cupo:{total:20,repitentes:0},separados:true,repitente:false,nombre:'Sección ficticia'};
  const req=rol=>({session:{usuario:{rol}},body:{autorizar_cupo_no_repitente:true}});
  assert.equal(validar(req('admin'),{...caso,nivel:10}).excepcionNoRepitentes,true);
  assert.equal(validar(req('admin'),{...caso,nivel:11}).excepcionNoRepitentes,true);
  assert.equal(validar(req('admin'),{...caso,nivel:9}).error.puede_autorizar_cupo_no_repitente,false);
  assert.equal(validar(req('auxiliar'),{...caso,nivel:11}).error.puede_autorizar_cupo_no_repitente,false);
  assert.equal(validar(req('admin'),{...caso,nivel:11,cupo:{total:26,repitentes:6}}).error.llena,true);
});
