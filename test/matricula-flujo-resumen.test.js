const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");

const raiz=path.join(__dirname,"..");
const leer=f=>fs.readFileSync(path.join(raiz,f),"utf8");
const frontend=leer("public/index.html");
const matricula=leer("routes/matricula.js");
const alerta=leer("routes/alertaTemprana.js");
const calificaciones=leer("routes/calificaciones.js");
const db=leer("db.js");
const admin=leer("routes/admin.js");

test("matrícula guarda un borrador enlazado y permite regresar entre pasos",()=>{
  assert.match(frontend,/const r=await api\("\/api\/matricula\/guardar","POST",\{\.\.\.matDatosGuardados,anio:matAnio\}\)/);
  assert.match(frontend,/function matIrPaso\(n\)/);
  assert.match(frontend,/onclick="matPaso\(1\)"/);
  assert.match(frontend,/onclick="matPaso\(2\)"/);
  assert.match(frontend,/onclick="matPaso\(3\)"/);
  assert.match(matricula,/Guardar el paso 1 no equivale a/);
});

test("guardar matrícula no confunde un fallo de impresión con un fallo de datos",()=>{
  assert.match(frontend,/Los datos sí quedaron guardados, pero no se pudo generar la ficha/);
  assert.match(frontend,/La solicitud sí quedó guardada, pero no se pudo generar el PDF/);
  assert.match(frontend,/Solicitud de beca guardada/);
  assert.match(frontend,/Solicitud de adecuación guardada/);
  assert.match(frontend,/if\(btn\?\.disabled\) return/);
});

test("los conteos de matrícula y cupos descuentan retirados y matrículas eliminadas",()=>{
  const expediente=leer("routes/expediente.js");
  assert.match(matricula,/COALESCE\(m\.estado,''\) <> 'eliminada'/);
  assert.match(matricula,/e\.activo=true AND COALESCE\(e\.archivado,false\)=false/);
  assert.match(matricula,/LEFT JOIN matricula m ON m\.seccion_id = s\.id AND m\.anio = \$1[\s\S]*EXISTS \(SELECT 1 FROM estudiantes e/);
  assert.match(matricula,/router\.get\("\/asignaciones\/:anio"[\s\S]*JOIN estudiantes e ON e\.id=m\.estudiante_id/);
  assert.match(matricula,/UPDATE estudiantes e SET[\s\S]*COALESCE\(m\.estado,''\) <> 'eliminada'/);
  assert.match(expediente,/COALESCE\(m\.estado,''\) <> 'eliminada'/);
});

test("la lista de matrícula evita recargas superpuestas y pagina el padrón",()=>{
  assert.match(frontend,/let matCargaPromesa = null/);
  assert.match(frontend,/token!==matCargaToken \|\| anioSolicitado!==matAnio/);
  assert.match(frontend,/const MAT_POR_PAGINA = 60/);
  assert.match(frontend,/listaCompleta\.slice\(inicio,fin\)/);
  assert.match(frontend,/id="mat-paginacion"/);
  assert.match(frontend,/MAT_CACHE_MS = 60000/);
});

test("guardar matrícula refresca solo el estudiante afectado",()=>{
  assert.match(matricula,/router\.get\("\/estudiante\/:id"/);
  assert.match(frontend,/async function matRefrescarEstudiante/);
  assert.match(frontend,/api\(`\/api\/matricula\/estudiante\/\$\{id\}\?anio=\$\{anio\}`\)/);
  assert.match(frontend,/await matRefrescarEstudiante\(id\)/);
  assert.match(frontend,/await matRefrescarEstudiante\(id,\{eliminado:true\}\)/);
});

test("el panel cuenta solo asignaciones vigentes de personal activo",()=>{
  assert.match(admin,/JOIN usuarios u ON u\.id=a\.profesor_id AND u\.activo=true AND COALESCE\(u\.eliminado,false\)=false/);
  assert.match(admin,/COALESCE\(a\.activa,true\)=true/);
  assert.match(frontend,/Asignaciones vigentes/);
});

test("beca acepta montos completos y autorización completa fecha y funcionario",()=>{
  assert.match(frontend,/type="number" id="beca-ingreso" min="0"/);
  assert.doesNotMatch(frontend,/id="beca-ingreso" readonly/);
  assert.match(frontend,/id="beca-monto-avancemos" maxlength="12"/);
  assert.match(frontend,/const fechaDocumento=fmtF\(fechaHoyCR\(\)\)/);
  assert.match(frontend,/Tramitado por:<\/strong> \$\{funcionario\}/);
  assert.match(frontend,/iPad, etc\.\), debido a que no son solicitados/);
});

test("Idioma y Tecnología conserva las elecciones y aplica la condición al año destino",async()=>{
  const vm=require("node:vm");
  const fuente=matricula.match(/async function condicionIdiomaTec\([\s\S]*?\n\}/)[0];
  const consultar=vm.runInNewContext(`(${fuente})`);
  for(const [condicion,resultado,espera,voca] of [
    ["regular",null,false,false],["voca",null,false,true],["convo",null,true,false],
    ["aplazado",null,true,false],["convo","aprobado",false,false],["convo","reprobado",false,false]
  ]){
    const valor=await consultar(42,2027,{query:async(sql,params)=>{
      assert.match(sql,/t\.anio=\$2/);
      assert.equal(params[1],2027);
      return {rows:[{condicion,convocatoria_estado:resultado}]};
    }});
    assert.equal(valor.enEspera,espera);
    assert.equal(valor.voca,voca);
  }
  assert.match(frontend,/lista\.filter\(e=>\(e\.condicion\|\|"regular"\)==="regular"\)/);
  assert.doesNotMatch(matricula,/if\(transicion\.enEspera\)convocatoria=true/);
  assert.match(matricula,/const convocatoria = req\.body\?\.convocatoria === true/);
  assert.match(matricula,/AND it\.condicion IS DISTINCT FROM 'voca'/);
  const guardar=matricula.slice(matricula.indexOf('async function guardarDatoTransicion'),
    matricula.indexOf('// Guardar idioma/tecnología'));
  assert.doesNotMatch(guardar,/UPDATE estudiantes|UPDATE matricula/);
  assert.match(guardar,/numero_boleta=EXCLUDED\.numero_boleta,actualizado_por=/);
  assert.match(frontend,/Boleta<\/th><th>Número de boleta<\/th><th>Condición/);
  assert.match(frontend,/value="\$\{htmlSeguro\(e\.numero_boleta\)\}"/);
});

test("buscar una cédula archivada muestra el retiro y la última elección sin iniciar matrícula",async()=>{
  const vm=require("node:vm");
  const ruta=matricula.match(/router\.get\("\/cedula\/:cedula", canAccess, ([\s\S]*?)\n\}\);/)[1]+"\n}";
  const consultas=[];
  const historica=matricula.match(/async function eleccionArchivada\([\s\S]*?\n\}/)[0];
  const permiso=matricula.match(/async function permisoReingreso\([\s\S]*?\n\}/)[0];
  const limpiar=matricula.match(/function limpiarCedula\([\s\S]*?\n\}/)[0];
  const buscar=vm.runInNewContext(`${historica}\n${permiso}\n${limpiar}\n(${ruta})`,{unirEleccionAnterior:()=>"",bloqueoPendiente:async()=>null,pool:{query:async(sql,params)=>{
    consultas.push({sql,params});
    return consultas.length===1?{rows:[{id:7,archivado:true,cedula:"001",seccion_archivo:"10-2",idioma:"Francés"}]}
      :consultas.length===2?{rows:[{idioma:"Inglés",tecnologia:"Diseño Publicitario"}]}:{rows:[]};
  }}});
  let ficha;
  const res={set:()=>res,json:respuesta=>{ficha=respuesta;}};
  await buscar({params:{cedula:"001"},query:{anio:"2027"},session:{usuario:{id:9,rol:"admin"}}},res);
  assert.equal(ficha.fuente,"archivo");
  assert.equal(ficha.seccion_archivo,"10-2");
  assert.equal(ficha.idioma,"Francés");
  assert.equal(ficha.tecnologia,"Diseño Publicitario");
  assert.equal(consultas.length,3);
  assert.ok(consultas.every(c=>/^\s*SELECT/.test(c.sql)));
  assert.match(frontend,/if\(data\.fuente==="archivo"\)return/);
});

test("hasta una auxiliar debe obtener aprobación de reingreso para matricular desde Archivo",async()=>{
  const vm=require("node:vm");
  const fuente=matricula.match(/const esAuxiliarReingreso=[^\n]+/)[0];
  const permiso=matricula.match(/async function permisoReingreso\([\s\S]*?\n\}/)[0];
  const consultar=vm.runInNewContext(`${fuente}\n(${permiso})`);
  assert.equal((await consultar(7,2027,{id:9,rol:"auxiliar"},{query:async()=>({rows:[]})})).puede,false);
  for(const estado of [null,"pendiente","rechazada","aprobada"]){
    const r=await consultar(7,2027,{id:10,rol:"admin"},{query:async(sql,params)=>{
      assert.match(sql,/sr\.retiro_en IS NOT DISTINCT FROM e\.fecha_retiro/);
      assert.equal(params.join(","),"7,2027,10");
      return {rows:estado?[{estado}]:[]};
    }});
    assert.equal(r.puede,estado==="aprobada");
  }
});

test("la matrícula serializa el cierre por año y alterna talleres respetando los grupos ocupados",async()=>{
  const vm=require("node:vm");
  const fuente=matricula.match(/async function balancearSubgrupos\([\s\S]*?\n\}/)[0];
  const balancear=vm.runInNewContext(`(${fuente})`);
  const secuencia=[];
  let a=0,b=0;
  const cliente={query:async (sql,params)=>{
    assert.match(sql,/m\.estudiante_id<>\$3/);
    assert.equal(params[1],2027);
    return {rows:[{a,b}]};
  }};
  for(let i=0;i<6;i++){
    const g=await balancear(cliente,false,2,i+1,2027);
    secuencia.push(g);
    if(g==="A")a++;else b++;
  }
  assert.deepEqual(secuencia,["A","B","A","B","A","B"]);
  assert.match(matricula,/async function asignarMatricula[\s\S]*?pg_advisory_xact_lock\(\$1\)[\s\S]*?ocupacionSeccion\(db,a,esActual/);
  assert.match(frontend,/imprimirCartaHorarioMatricula\(matEstId,matAnio,true\)/);
});

test("la beca calcula los ingresos de cada persona incluso cuando alguno es cero",async()=>{
  const vm=require("node:vm");
  const ruta=matricula.match(/router\.post\("\/beca-comedor", canAccess, ([\s\S]*?)\n\}\);/)[1]+"\n}";
  const consultas=[];
  const beca=vm.runInNewContext(`(${ruta})`,{
    obtenerAnioActivo:async()=>2026,
    pool:{connect:async()=>({
      query:async (sql,params)=>{consultas.push({sql,params});return {rows:[{id:7}]};},
      release(){}
    })},
  });
  let resultado;
  await beca({session:{usuario:{id:1}},body:{
    estudiante_id:2,anio:2027,personas_hogar:2,ingreso_mensual:1,
    integrantes:[{nombre:"Persona A",parentesco:"Madre",ingreso:"140000.75"},{nombre:"Persona B",parentesco:"Estudiante",ingreso:"0"}]
  }},{json:r=>{resultado=r;}});
  assert.equal(resultado.ingreso_mensual,140000.75);
  assert.equal(resultado.percapita,70000.375);
  assert.equal(JSON.parse(consultas.find(c=>c.sql.includes("INSERT INTO solicitud_beca_comedor")).params[15]).length,2);
  assert.equal(consultas.at(-1).sql,"COMMIT");
  assert.ok(consultas.some(c=>c.sql.includes("INSERT INTO becas_comedor_anio") && c.params[1]===2027));
  assert.ok(!consultas.some(c=>c.sql.includes("UPDATE estudiantes SET becado")));
});

test("la nueva beca calcula el per cápita a partir del total mensual",async()=>{
  const vm=require("node:vm");
  const ruta=matricula.match(/router\.post\("\/beca-comedor", canAccess, ([\s\S]*?)\n\}\);/)[1]+"\n}";
  const consultas=[];
  const beca=vm.runInNewContext(`(${ruta})`,{
    obtenerAnioActivo:async()=>2026,
    pool:{connect:async()=>({
      query:async (sql,params)=>{consultas.push({sql,params});return {rows:[{id:7}]};},
      release(){}
    })},
  });
  let resultado;
  await beca({session:{usuario:{id:1}},body:{
    estudiante_id:2,anio:2027,personas_hogar:4,ingreso_mensual:"300000.80",
  }},{json:r=>{resultado=r;}});
  assert.equal(resultado.ingreso_mensual,300000.8);
  assert.equal(resultado.percapita,75000.2);
  assert.equal(resultado.resolucion,"aprobado");
  assert.equal(consultas.find(c=>c.sql.includes("INSERT INTO solicitud_beca_comedor")).params[15],"[]");
});

test("solicitud de matrícula llega pendiente al Comité de Apoyo al aplicar el año",()=>{
  assert.match(db,/solicitud_adecuacion ADD COLUMN IF NOT EXISTS anio_destino/);
  assert.match(db,/solicitudes_adecuacion_docente ADD COLUMN IF NOT EXISTS origen/);
  assert.match(matricula,/WHERE sa\.anio_destino=\$1 AND sa\.estado='guardada' AND m\.completada=true/);
  assert.match(matricula,/fi\.tipo='comite_apoyo'/);
  assert.doesNotMatch(matricula,/UPDATE estudiantes SET adecuacion='significativa' WHERE id=\$1/);
});

test("el borrado anual conserva una marca para que la matrícula no reaparezca",()=>{
  assert.match(matricula,/COALESCE\(ma\.estado,''\) <> 'eliminada'/);
  assert.match(matricula,/estado='eliminada'/);
  assert.match(matricula,/estado=CASE WHEN matricula\.estado='eliminada' THEN 'pendiente'/);
});

test("idioma y tecnología solo se seleccionan en décimo y se conservan en undécimo",()=>{
  assert.match(frontend,/parseInt\(nivel\)>=10 \? "" : "none"/);
  assert.match(frontend,/Undécimo conserva la elección de décimo/);
  assert.match(matricula,/const eleccion=nivelDestino>=10/);
  assert.match(matricula,/idiomaSeccionMatricula\(seccion,anio\)!==eleccion\.idioma/);
});

test("registro de llamadas ofrece los teléfonos del sistema y otro número",()=>{
  assert.match(alerta,/encargado_celular/);
  assert.match(alerta,/encargado_telefono_trabajo/);
  assert.match(frontend,/function atPoblarTelefonosLlamada/);
  assert.match(frontend,/Otro número…/);
  assert.match(frontend,/numeroSeleccionado==='__otro__'/);
});

test("cotidianos y tareas generan cuadros individuales derivados de las notas",()=>{
  assert.match(calificaciones,/router\.get\("\/resumen-rubro"/);
  assert.match(calificaciones,/FROM notas_indicador/);
  assert.match(frontend,/Resumen cotidianos/);
  assert.match(frontend,/Resumen tareas/);
  assert.match(frontend,/Este cuadro es de <strong>solo lectura<\/strong>/);
  assert.match(frontend,/function verResumenRubro/);
  assert.match(frontend,/function imprimirResumenRubro/);
  assert.match(frontend,/id="resumen-rubro-vista"/);
  assert.match(frontend,/Primero presioná Ver resumen/);
});

test("matrícula conserva la elección de décimo y limita las secciones de 2027",()=>{
  const vm=require("node:vm");
  const regla=matricula.slice(matricula.indexOf("const SECCIONES_IDIOMA_2027"),matricula.indexOf("async function seccionDestinoMatricula"));
  const grupo=matricula.match(/function subgrupoDeTecnologia\([\s\S]*?\n\}/)[0];
  const {idiomaSeccionMatricula,elegirParaMatricula,validarEleccionSeccion}=vm.runInNewContext(
    grupo+"\n"+regla+"\n({idiomaSeccionMatricula,elegirParaMatricula,validarEleccionSeccion})");
  const secciones=["10-1","10-2","10-3","10-4","10-5","11-1","11-2","11-3","11-4","11-5"]
    .map(nombre=>({nombre,nivel:Number(nombre.slice(0,2)),tec_b:"Diseño Publicitario"}));
  const nombres=idioma=>secciones.filter(s=>idiomaSeccionMatricula(s,2027)===idioma).map(s=>s.nombre);
  assert.deepEqual(nombres("Inglés"),["10-1","10-3","10-4","10-5","11-1","11-3","11-4"]);
  assert.deepEqual(nombres("Francés"),["10-2","11-2"]);
  assert.equal(idiomaSeccionMatricula({...secciones[2],idioma:"Francés"},2026),"Francés");

  const ficha={idioma_heredado:"Francés",tecnologia_heredada:"Diseño Publicitario",est_idioma:"Inglés",est_tecnologia:"Matem/AMPROSA"};
  const datos={idioma:"Inglés",tecnologia:"Matem/AMPROSA"};
  const eleccion=elegirParaMatricula(ficha,11,datos,"Inglés");
  assert.equal(eleccion.idioma,"Francés");
  assert.equal(eleccion.tecnologia,"Diseño Publicitario");
  const frances=secciones.find(s=>s.nombre==="11-2");
  assert.equal(validarEleccionSeccion(frances,2027,eleccion),null);
  assert.equal(validarEleccionSeccion({...frances,tec_b:"Matem/AMPROSA"},2027,eleccion).tec_conflicto,true);
  assert.equal(validarEleccionSeccion(secciones.find(s=>s.nombre==="11-3"),2027,eleccion).idioma_conflicto,true);
  assert.equal(elegirParaMatricula({},11,datos,"Inglés").tecnologia,null);
  const ingreso={nuevo_sin_seccion:true};
  assert.equal(elegirParaMatricula(ingreso,11,datos,"Francés").idioma,"Inglés");
  assert.equal(elegirParaMatricula(ingreso,11,datos,"Francés").tecnologia,"Matem/AMPROSA");
  assert.equal(elegirParaMatricula({...ingreso,est_idioma:"Francés"},11,datos,"Inglés").tecnologia,null);
  assert.equal(elegirParaMatricula({...ficha,...ingreso},11,datos,"Inglés").idioma,"Francés");
  const transicion={...ficha,idioma_paso_11:"Inglés",tecnologia_paso_11:"Inglés Conversacional"};
  assert.equal(elegirParaMatricula(transicion,11,datos,"Francés").idioma,"Inglés");
  assert.equal(elegirParaMatricula(transicion,11,datos,"Francés").tecnologia,"Inglés Conversacional");
  assert.equal(elegirParaMatricula(transicion,10,datos,"Francés").idioma,"Francés");
  assert.equal(elegirParaMatricula(transicion,10,datos,"Francés").tecnologia,"Diseño Publicitario");
});

test("Décimo 2026 aporta el subgrupo y la sección de origen para Undécimo 2027",()=>{
  const vm=require("node:vm");
  const fuente=matricula.slice(matricula.indexOf("const SECCIONES_IDIOMA_2027"),matricula.indexOf("function elegirParaMatricula"));
  const {unirEleccionAnterior,tecnologiaBSeccionMatricula}=vm.runInNewContext(
    fuente+"\n({unirEleccionAnterior,tecnologiaBSeccionMatricula})");
  const sql=unirEleccionAnterior("$2");
  assert.match(sql,/anterior\.anio=2026 AND anterior\.nivel=10/);
  assert.match(sql,/decimo\.seccion='10-3' THEN 'Francés'/);
  assert.match(sql,/IN \('10-1','10-2','10-4','10-5'\) THEN 'Inglés'/);
  assert.match(sql,/WHEN 'A' THEN 'Inglés Conversacional'/);
  assert.match(sql,/WHEN 'B' THEN 'Diseño Publicitario'/);
  assert.match(sql,/decimo\.seccion='10-3' THEN '11-2'/);
  assert.equal(tecnologiaBSeccionMatricula({nivel:11,nombre:"11-2",tec_b:null},2027),"Diseño Publicitario");
  assert.equal(tecnologiaBSeccionMatricula({nivel:11,nombre:"11-3",tec_b:"Matem/AMPROSA"},2027),"Diseño Publicitario");
  assert.equal(tecnologiaBSeccionMatricula({nivel:11,nombre:"11-2",tec_b:null},2026),null);
});

test("quien repite undécimo conserva lo cursado en undécimo y no puede elegir otra combinación",()=>{
  const vm=require("node:vm");
  const servidor=matricula.slice(matricula.indexOf("function elegirParaMatricula"),matricula.indexOf("function validarEleccionSeccion"));
  const pantalla=frontend.slice(frontend.indexOf("function matEleccionRegistrada"),frontend.indexOf("let opcionesAsignarSeccion"));
  const grupo=frontend.match(/function subgrupoDeTec\([\s\S]*?\n\}/)[0];
  const {elegirParaMatricula,matEleccionRegistrada,matSeccionCompatible}=vm.runInNewContext(
    servidor+pantalla+grupo+"\n({elegirParaMatricula,matEleccionRegistrada,matSeccionCompatible})");
  const ficha={repite_undecimo:true,idioma_repite_11:"Francés",tecnologia_repite_11:"Diseño Publicitario",
    idioma_paso_11:"Inglés",tecnologia_paso_11:"Inglés Conversacional"};
  const intento={idioma:"Inglés",tecnologia:"Inglés Conversacional"};
  const esperada={idioma:"Francés",tecnologia:"Diseño Publicitario"};
  assert.deepEqual({...elegirParaMatricula(ficha,11,intento,"Inglés")},esperada);
  const registrada=matEleccionRegistrada(ficha,11);
  assert.deepEqual({...registrada},esperada);
  const compatible=cupo=>matSeccionCompatible(cupo,11,registrada.idioma,registrada.tecnologia);
  assert.equal(compatible({idioma_matricula:"Francés",tec_b:"Diseño Publicitario"}),true);
  assert.equal(compatible({idioma_matricula:"Inglés",tec_b:"Diseño Publicitario"}),false);
  assert.equal(compatible({idioma_matricula:"Francés",tec_b:"Matem/AMPROSA"}),false);
  const incompleta={...ficha,tecnologia_repite_11:null,nuevo_sin_seccion:true};
  assert.equal(elegirParaMatricula(incompleta,11,intento,"Francés").tecnologia,null);
  assert.equal(matEleccionRegistrada(incompleta,11).tecnologia,"");
});

test("para repetir undécimo, la sección de Francés 2026 tiene prioridad sobre el idioma de la ficha",()=>{
  const vm=require("node:vm");
  const fuente=matricula.slice(matricula.indexOf("function unirEleccionAnterior"),matricula.indexOf("function tecnologiaBSeccionMatricula"));
  const sql=vm.runInNewContext(fuente+'\nunirEleccionAnterior("$2")');
  const regla=sql.split("repeticion.es_undecimo AS repite_undecimo,")[1].split("AS idioma_repite_11")[0];
  assert.match(regla,/WHEN procedencia\.anio=2026 THEN CASE WHEN seccion_origen\.nombre='11-3' THEN 'Francés'/);
  const frances=regla.indexOf("THEN 'Francés'");
  assert.ok(frances<regla.indexOf("NULLIF(anterior.idioma,'')"));
  assert.ok(frances<regla.indexOf("NULLIF(e.idioma,'')"));
  assert.match(sql,/idioma_origen\.seccion_id=seccion_origen\.id AND idioma_origen\.anio=procedencia\.anio/);
  assert.match(sql,/WHEN \$2=2027 AND procedencia\.anio=2026 AND seccion_origen\.nombre='11-3' THEN '11-2'/);
});

test("la tecnología de undécimo se recupera del curso de origen si hay una sola asignación compatible",()=>{
  const vm=require("node:vm");
  const fuente=matricula.slice(matricula.indexOf("function unirEleccionAnterior"),matricula.indexOf("function tecnologiaBSeccionMatricula"));
  const sql=vm.runInNewContext(fuente+'\nunirEleccionAnterior("$2")');
  assert.match(sql,/a\.seccion_id=seccion_origen\.id AND a\.anio=procedencia\.anio/);
  assert.match(sql,/asist\.estudiante_id=e\.id AND asist\.estado IN \('P','T'\)/);
  assert.match(sql,/HAVING COUNT\(DISTINCT m\.nombre\)=1\s*\) tecnologia_asignada ON true/);
  assert.match(sql,/\(5,tecnologia_asignada\.nombre\)[\s\S]*?ORDER BY dato\.prioridad LIMIT 1/);
});

test("el resumen cuenta matrículas registradas con sección o convocatoria confirmada",()=>{
  const vm=require("node:vm");
  const funciones=frontend.slice(frontend.indexOf("function matriculaParaResumen"),frontend.indexOf("function filtrarNivel"));
  const resumen={innerHTML:""};
  const completa={matricula_completada:true,matricula_estado:"completa"};
  const matData=[
    {...completa,nivel_matricula:9,nivel_seccion_matricula:10},
    {...completa,nivel_seccion_matricula:11},
    {matricula_completada:false,matricula_estado:"pendiente",matricula_seccion_id:5,nivel_seccion_matricula:11},
    {matricula_completada:false,nivel_seccion_matricula:10},
    {...completa,matricula_estado:"pendiente_matricula",nivel_seccion_matricula:10},
    {...completa,matricula_estado:"eliminada",matricula_seccion_id:5,nivel_seccion_matricula:10},
    {...completa,convocatoria:true,convocatoria_estado:"pendiente",nivel_solicitado:10,nivel_matricula:9},
    {matricula_completada:false,matricula_estado:"convocatoria",convocatoria:true,convocatoria_estado:"pendiente",nivel_solicitado:10},
    {matricula_completada:false,matricula_estado:"pendiente",destino_borrador:{convocatoria:true},nivel_matricula:10},
    {...completa,nivel_seccion_matricula:null}
  ];
  vm.runInNewContext(funciones+"\nrenderResumenNiveles()",{
    matData,document:{getElementById:()=>resumen}
  });
  assert.match(resumen.innerHTML,/filtrarNivel\(10,true\)"[\s\S]*?>3<\/div>\s*<div[^>]*>Décimo<\/div>\s*<div[^>]*>2 en convocatoria/);
  assert.match(resumen.innerHTML,/filtrarNivel\(11,true\)"[\s\S]*?>2<\/div>\s*<div[^>]*>Undécimo/);
  assert.match(resumen.innerHTML,/>6<\/div>\s*<div[^>]*>Total/);
  assert.match(resumen.innerHTML,/1 sin nivel registrado/);
  assert.match(matricula,/WHERE NOT \(matricula\.completada IS TRUE AND matricula\.estado IS NOT DISTINCT FROM 'convocatoria'/);
});
