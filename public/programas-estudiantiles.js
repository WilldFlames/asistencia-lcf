const PROG_API = '/api/programas-estudiantiles';
const PROG_CARGOS = {
  presidente:'Presidente', vicepresidente:'Vicepresidente', tesorero:'Tesorero',
  fiscal:'Fiscal', vocal_1:'Vocal 1', vocal_2:'Vocal 2'
};
const progEl = id => document.getElementById(id);
const progEsc = value => htmlSeguro(String(value ?? ''));
let progAcceso = {};
let progServicio = null;
let progFamilia = null;
let progFamiliaToken = 0;

async function configurarProgramasEstudiantiles() {
  progAcceso = await api(PROG_API + '/acceso').catch(() => ({})) || {};
  progEl('prog-mi-directiva').hidden = !progAcceso.guia;
  progEl('nav-directivas').style.display = progAcceso.guia || progAcceso.elecciones || progAcceso.vista_previa_guia ? '' : 'none';
  progEl('nav-servicio-comunal').style.display = progAcceso.coordina || progAcceso.tutor ? '' : 'none';
  if (progAcceso.elecciones || progAcceso.coordina || progAcceso.tutor) progEl('sec-gestion').style.display = '';
}

function progOpciones(items, actual, vacio = '— Seleccioná —') {
  return '<option value="">' + progEsc(vacio) + '</option>' +
    items.map(x => '<option value="' + x.id + '"' + (x.id === Number(actual) ? ' selected' : '') +
      '>' + progEsc(x.nombre) + '</option>').join('');
}

function progMostrarDialogo(titulo) {
  progEl('prog-dialogo-titulo').textContent = titulo;
  progEl('prog-dialogo-contenido').textContent = 'Cargando…';
  progEl('alert-prog-dialogo').className = 'alert';
  if (!progEl('prog-dialogo').open) progEl('prog-dialogo').showModal();
  progEl('prog-dialogo-contenido').parentElement.scrollTop = 0;
}

function progAccion(texto) {
  return '<div class="prog-actions"><button class="btn btn-primary" type="submit">' + texto + '</button></div>';
}

async function progEquipo(programa) {
  const titulo = programa === 'elecciones' ? 'Comité de Elecciones Estudiantiles' : 'Servicio Comunal Estudiantil';
  progMostrarDialogo(titulo + ' · 2027');
  try {
    const datos = await api(PROG_API + '/equipos/' + programa);
    const coordinador = datos.find(e => e.coordinador === true);
    const integrantes = programa === 'servicio' ? datos.filter(e => ['profesor','profesor_guia'].includes(e.rol)) : datos;
    const contenido = progEl('prog-dialogo-contenido');
    contenido.innerHTML = '<form id="prog-equipo-form" class="prog-form"><div class="fg"><label for="prog-coordinador">Coordinador</label>' +
      '<select id="prog-coordinador" required>' + progOpciones(datos,coordinador?.id) + '</select></div>' +
      '<fieldset><legend>' + (programa === 'servicio' ? 'Profesores tutores' : 'Integrantes del comité') + '</legend>' +
      '<div class="prog-lista">' + integrantes.map(e => '<label class="prog-check-row"><input type="checkbox" name="integrante" value="' + e.id +
        '"' + (e.coordinador === false ? ' checked' : '') + '> ' + progEsc(e.nombre) + '</label>').join('') +
      '</div></fieldset>' + progAccion('Guardar equipo') + '</form>';
    const sync = () => {
      const elegido = Number(progEl('prog-coordinador').value);
      for (const campo of contenido.querySelectorAll('input[name=integrante]')) {
        campo.disabled = Number(campo.value) === elegido;
        if (campo.disabled) campo.checked = false;
      }
    };
    progEl('prog-coordinador').onchange = sync;
    sync();
    progEl('prog-equipo-form').onsubmit = async ev => {
      ev.preventDefault();
      const integrantes = [...ev.currentTarget.querySelectorAll('input:checked')].map(c => Number(c.value));
      try {
        await api(PROG_API + '/equipos/' + programa,'PUT',{coordinador:Number(progEl('prog-coordinador').value),integrantes});
        sa('alert-prog-dialogo','Equipo guardado.','success');
      } catch (error) { sa('alert-prog-dialogo',error.message,'danger'); }
    };
  } catch (error) { sa('alert-prog-dialogo',error.message,'danger'); }
}

function progCamposCargos(prefijo, estudiantes, cargos, lectura = false) {
  return '<div class="prog-cargos">' + Object.entries(PROG_CARGOS).map(([cargo,etiqueta]) =>
    '<div class="fg"><label for="' + prefijo + cargo + '">' + etiqueta + '</label><select id="' + prefijo + cargo +
    '" name="' + cargo + '"' + (lectura ? ' disabled' : '') + '>' +
    progOpciones(estudiantes,cargos[cargo],'— Pendiente —') + '</select></div>').join('') + '</div>';
}

function progCargarDirectivas() {
  const mostrarGuia = progAcceso.guia || progAcceso.vista_previa_guia;
  progEl('prog-panel-guia').hidden = !mostrarGuia;
  progEl('prog-elecciones').hidden = !progAcceso.elecciones;
  if (mostrarGuia) progDirectiva();
  if (progAcceso.elecciones) progCargarElecciones();
}

async function progDirectiva() {
  const panel = progEl('prog-guia');
  const lectura = !progAcceso.guia;
  progEl('prog-titulo-guia').textContent = lectura ? 'Registro de directiva · 2027' : 'Directiva de mi sección · 2027';
  progEl('prog-nota-guia').hidden = !lectura;
  progEl('alert-prog-guia').className = 'alert';
  panel.textContent = 'Cargando…';
  try {
    const {secciones} = await api(PROG_API + '/guia');
    if (!secciones.length) {
      panel.innerHTML = '<p class="prog-empty">No hay secciones disponibles para 2027.</p>';
      return;
    }
    const inicial = secciones.length === 1 ? secciones[0].id : '';
    panel.innerHTML = '<div class="fg" style="max-width:280px"><label for="prog-seccion-guia">Sección</label><select id="prog-seccion-guia">' +
      progOpciones(secciones,inicial) + '</select></div><div class="prog-stack" id="prog-cargos-guia"></div>';
    const selector = progEl('prog-seccion-guia');
    const detalle = progEl('prog-cargos-guia');
    let solicitud = 0;
    const cargar = async () => {
      const seccion = selector.value;
      const token = ++solicitud;
      progEl('alert-prog-guia').className = 'alert';
      if (!seccion) {
        detalle.replaceChildren();
        return;
      }
      detalle.textContent = 'Cargando estudiantes…';
      try {
        const datos = await api(PROG_API + '/guia?seccion=' + encodeURIComponent(seccion));
        if (token !== solicitud || !detalle.isConnected) return;
        if (!datos.estudiantes.length) {
          detalle.innerHTML = '<p class="prog-empty">Todavía no hay estudiantes en esta sección.</p>';
          return;
        }
        detalle.innerHTML = '<form id="prog-directiva-form" class="prog-form">' +
          progCamposCargos('prog-guia-',datos.estudiantes,datos.cargos,lectura) +
          (lectura ? '' : progAccion('Guardar directiva')) + '</form>';
        if (!lectura) progEl('prog-directiva-form').onsubmit = async ev => {
          ev.preventDefault();
          const formulario = ev.currentTarget;
          const boton = formulario.querySelector('button[type=submit]');
          boton.disabled = true;
          try {
            await api(PROG_API + '/guia/' + seccion,'PUT',{cargos:Object.fromEntries(new FormData(formulario))});
            if (token === solicitud && detalle.isConnected) {
              sa('alert-prog-guia','Directiva guardada.','success');
              if (progAcceso.elecciones) progCargarElecciones();
            }
          } catch (error) {
            if (token === solicitud && detalle.isConnected) sa('alert-prog-guia',error.message,'danger');
          } finally { boton.disabled = false; }
        };
      } catch (error) {
        if (token === solicitud && detalle.isConnected) detalle.textContent = error.message;
      }
    };
    selector.onchange = cargar;
    if (inicial) await cargar();
  } catch (error) { panel.textContent = error.message; }
}

async function progCargarElecciones() {
  const panel = progEl('prog-elecciones');
  panel.textContent = 'Cargando…';
  try {
    const d = await api(PROG_API + '/elecciones');
    const candidatos = d.directivas.map(x => ({...x.cargos.presidente,nombre:x.seccion + ' · ' + x.cargos.presidente.nombre}));
    const tabla = d.directivas.length ? '<div class="table-wrap"><table><thead><tr><th>Sección</th>' +
      Object.values(PROG_CARGOS).map(x => '<th>' + x + '</th>').join('') + '</tr></thead><tbody>' +
      d.directivas.map(x => '<tr><td>' + progEsc(x.seccion) + '</td>' +
        Object.keys(PROG_CARGOS).map(c => '<td>' + progEsc(x.cargos[c].nombre) + '</td>').join('') + '</tr>').join('') +
      '</tbody></table></div>' : '<p class="prog-empty">Todavía no hay directivas completas.</p>';
    const habilitarTribunal = candidatos.length || Object.keys(d.tribunal).length;
    panel.innerHTML = '<section class="card prog-card"><h2>Directivas completas · 2027</h2>' + tabla + '</section>' +
      '<section class="card prog-card"><h2>Tribunal Electoral Estudiantil</h2>' +
      '<div id="alert-prog-elecciones" class="alert" role="status"></div>' +
      (habilitarTribunal ? '<form id="prog-tribunal-form" class="prog-form">' +
        progCamposCargos('prog-tribunal-',candidatos,d.tribunal) + progAccion('Guardar tribunal') + '</form>' :
        '<p class="prog-nota">Podés conformar el tribunal cuando haya presidentes de directivas completas.</p>') + '</section>';
    if (!habilitarTribunal) return;
    progEl('prog-tribunal-form').onsubmit = async ev => {
      ev.preventDefault();
      try {
        await api(PROG_API + '/elecciones/tribunal','PUT',{cargos:Object.fromEntries(new FormData(ev.currentTarget))});
        sa('alert-prog-elecciones','Tribunal guardado.','success');
      } catch (error) { sa('alert-prog-elecciones',error.message,'danger'); }
    };
  } catch (error) { panel.textContent = error.message; }
}

function progHoras(minutos) {
  const horas = Math.floor(minutos / 60);
  const resto = minutos % 60;
  return horas + ' h' + (resto ? ' ' + resto + ' min' : '');
}

function progRegistros(registros) {
  return registros.length ? '<ul class="prog-historial">' + registros.map(h => '<li>' + progEsc(fmtF(h.fecha)) +
    ' · ' + progHoras(h.minutos) + '</li>').join('') + '</ul>' : '<p>Sin horas registradas.</p>';
}

async function progCargarServicio() {
  const panel = progEl('prog-servicio');
  const estado = progEl('prog-estado-servicio');
  const acciones = progEl('prog-acciones-servicio');
  panel.textContent = 'Cargando…';
  estado.textContent = '';
  acciones.replaceChildren();
  try {
    progServicio = await api(PROG_API + '/servicio');
    const {permisos,grupos} = progServicio;
    acciones.innerHTML = permisos.coordina && !permisos.iniciado
      ? '<button class="btn btn-primary" onclick="progCrearGrupo()">Nuevo grupo</button>' +
        (permisos.activo && grupos.length ? '<button class="btn btn-success" onclick="progIniciarServicio()">Dar inicio general</button>' : '')
      : '';
    estado.textContent = permisos.iniciado ? 'Inició el ' + fmtF(permisos.iniciado) : 'Grupos en preparación';
    panel.innerHTML = grupos.map(g => '<details class="prog-grupo"><summary><strong>Grupo ' + g.id + '</strong> · ' + progEsc(g.tutor) +
        ' · ' + g.integrantes.length + ' estudiante' + (g.integrantes.length === 1 ? '' : 's') +
        '</summary><div class="prog-stack"><p><strong>Objetivo</strong> · ' + progEsc(g.objetivo) + '</p>' +
        '<div class="prog-toolbar">' +
        (permisos.tutor && g.integrantes.some(e => !e.cerrado) ? '<button class="btn btn-primary btn-sm" onclick="progRegistrarHoras(' + g.id + ')">Registrar horas</button>' : '') +
        (permisos.coordina && !permisos.iniciado ? '<button class="btn btn-outline btn-sm" onclick="progCrearGrupo(' + g.id + ')">Editar grupo</button>' : '') +
        '</div><div class="table-wrap"><table><thead><tr><th>Estudiante</th><th>Sección</th><th>Realizadas</th><th>Restantes</th><th>Registro</th><th>Estado</th></tr></thead><tbody>' +
        g.integrantes.map(e => '<tr><td>' + progEsc(e.nombre) + '</td><td>' + progEsc(e.seccion) + '</td><td>' +
          progHoras(e.minutos) + '</td><td>' + progHoras(Math.max(0,1800-e.minutos)) + '</td><td>' +
          '<details><summary>Ver horas</summary>' + progRegistros(e.registros) + '</details></td><td>' +
          (e.cerrado ? (permisos.tutor ? '<button class="btn btn-outline btn-sm" onclick="progConstancia(' + g.id + ',' + e.id + ')">Constancia</button>' : 'Finalizado') :
            permisos.tutor && e.minutos >= 1800 ? '<button class="btn btn-success btn-sm" onclick="progCerrarServicio(' + g.id + ',' + e.id + ')">Cerrar servicio</button>' : 'En curso') +
          '</td></tr>').join('') + '</tbody></table></div></div></details>').join('') +
      (!grupos.length ? '<p class="prog-empty">Todavía no hay grupos registrados.</p>' : '');
  } catch (error) { panel.textContent = error.message; }
}

function progCrearGrupo(grupo) {
  progMostrarDialogo(grupo ? 'Editar grupo de Servicio Comunal' : 'Nuevo grupo de Servicio Comunal');
  const existente = progServicio.grupos.find(g => g.id === grupo);
  const estudiantes = [...progServicio.estudiantes,...(existente?.integrantes||[])].sort((a,b) =>
    a.seccion.localeCompare(b.seccion,'es',{numeric:true}) || a.nombre.localeCompare(b.nombre,'es'));
  const secciones = [...new Set(estudiantes.map(e => e.seccion))];
  const seleccion = new Set(existente?.integrantes.map(e => e.id) || []);
  progEl('prog-dialogo-contenido').innerHTML = '<form id="prog-grupo-form" class="prog-form">' +
    '<div class="fg"><label for="prog-tutor">Profesor tutor</label><select id="prog-tutor" required>' +
    progOpciones(progServicio.tutores,existente?.tutor_id) + '</select></div><div class="fg"><label for="prog-objetivo">Objetivo</label>' +
    '<textarea id="prog-objetivo" maxlength="2000" required>' + progEsc(existente?.objetivo || '') + '</textarea></div>' +
    '<div class="prog-stack" style="gap:10px"><div class="prog-filtros">' +
    '<div class="fg"><label for="prog-filtro-seccion">Sección de décimo</label><select id="prog-filtro-seccion">' +
    '<option value="">Todas</option>' + secciones.map(s => '<option>' + progEsc(s) + '</option>').join('') + '</select></div>' +
    '<div class="fg"><label for="prog-buscar-estudiante">Buscar por nombre</label><input id="prog-buscar-estudiante" type="search" autocomplete="off"></div></div>' +
    '<fieldset><legend>Seleccioná de 1 a 6 estudiantes</legend><div id="prog-seleccion-lista" class="prog-lista"></div></fieldset>' +
    '<div class="prog-seleccion"><p id="prog-seleccion-cantidad" role="status"></p><ul id="prog-seleccion-nombres" hidden></ul></div></div>' +
    progAccion('Guardar grupo') + '</form>';
  const formulario = progEl('prog-grupo-form');
  const lista = progEl('prog-seleccion-lista');
  const filtro = progEl('prog-filtro-seccion');
  const buscador = progEl('prog-buscar-estudiante');
  const guardar = formulario.querySelector('button[type=submit]');
  let guardando = false;
  const sinTildes = texto => texto.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
  const actualizarSeleccion = () => {
    for (const campo of lista.querySelectorAll('input')) campo.disabled = seleccion.size === 6 && !campo.checked;
    const nombres = progEl('prog-seleccion-nombres');
    nombres.hidden = !seleccion.size;
    nombres.innerHTML = estudiantes.filter(e => seleccion.has(e.id))
      .map(e => '<li>' + progEsc(e.nombre) + ' · ' + progEsc(e.seccion) + '</li>').join('');
    progEl('prog-seleccion-cantidad').textContent = 'Seleccionados (' + seleccion.size + '/6)';
    guardar.disabled = guardando || !seleccion.size;
  };
  const mostrar = () => {
    const consulta = sinTildes(buscador.value.trim());
    lista.innerHTML = estudiantes.filter(e => (!filtro.value || e.seccion === filtro.value) &&
      sinTildes(e.nombre).includes(consulta)).map(e =>
      '<label class="prog-check-row"><input type="checkbox" value="' + e.id + '"' + (seleccion.has(e.id) ? ' checked' : '') + '>' +
      '<span class="prog-seccion">' + progEsc(e.seccion) + '</span><span>' + progEsc(e.nombre) + '</span></label>'
    ).join('') || '<p class="prog-empty">No hay estudiantes disponibles con esos filtros.</p>';
    lista.scrollTop = 0;
    actualizarSeleccion();
  };
  filtro.onchange = mostrar;
  buscador.oninput = mostrar;
  lista.onchange = ev => {
    const id = Number(ev.target.value);
    if (!ev.target.checked) seleccion.delete(id);
    else if (seleccion.size < 6) seleccion.add(id);
    else ev.target.checked = false;
    actualizarSeleccion();
  };
  mostrar();
  formulario.onsubmit = async ev => {
    ev.preventDefault();
    if (!seleccion.size || guardando) return;
    guardando = true;
    guardar.disabled = true;
    try {
      await api(PROG_API + '/servicio/grupos' + (grupo ? '/' + grupo : ''),grupo ? 'PUT' : 'POST',{
        tutor_id:Number(progEl('prog-tutor').value),objetivo:progEl('prog-objetivo').value,estudiantes:[...seleccion]
      });
      if (formulario.isConnected) progEl('prog-dialogo').close();
      await progCargarServicio();
    } catch (error) {
      if (formulario.isConnected) sa('alert-prog-dialogo',error.message,'danger');
    } finally {
      guardando = false;
      guardar.disabled = !seleccion.size;
    }
  };
}

async function progIniciarServicio() {
  if (!confirm('¿Dar inicio general al Servicio Comunal? El programa se habilitará para los tutores y se avisará a las familias.')) return;
  try {
    await api(PROG_API + '/servicio/iniciar','POST',{});
    await progCargarServicio();
  } catch (error) { sa('alert-prog-servicio',error.message,'danger'); }
}

function progRegistrarHoras(grupo) {
  const g = progServicio.grupos.find(x => x.id === grupo);
  progMostrarDialogo('Registrar horas · Grupo ' + grupo);
  progEl('prog-dialogo-contenido').innerHTML = '<form id="prog-horas-form" class="prog-form"><div class="prog-horas-campos">' +
    '<div class="fg"><label for="prog-fecha">Fecha</label><input id="prog-fecha" type="date" value="' + fechaHoyCR() +
    '" min="2027-01-01" max="' + fechaHoyCR() + '" required></div>' +
    '<div class="fg"><label for="prog-horas">Horas</label><input id="prog-horas" type="number" min="0" max="24" value="0" required></div>' +
    '<div class="fg"><label for="prog-minutos">Minutos adicionales</label><input id="prog-minutos" type="number" min="0" max="59" value="0" required></div></div>' +
    '<fieldset><legend>Estudiantes que participaron</legend><div class="prog-lista">' + g.integrantes.filter(e => !e.cerrado)
      .map(e => '<label class="prog-check-row"><input type="checkbox" name="participante" value="' + e.id + '"> ' + progEsc(e.nombre) + '</label>').join('') +
    '</div></fieldset>' + progAccion('Guardar horas') + '</form>';
  progEl('prog-horas-form').onsubmit = async ev => {
    ev.preventDefault();
    const estudiantes = new FormData(ev.currentTarget).getAll('participante').map(Number);
    const minutos = 60 * Number(progEl('prog-horas').value) + Number(progEl('prog-minutos').value);
    try {
      await api(PROG_API + '/servicio/grupos/' + grupo + '/horas','POST',{fecha:progEl('prog-fecha').value,minutos,estudiantes});
      progEl('prog-dialogo').close();
      await progCargarServicio();
    } catch (error) { sa('alert-prog-dialogo',error.message,'danger'); }
  };
}

async function progCerrarServicio(grupo, estudiante) {
  if (!confirm('¿Cerrar el Servicio Comunal de este estudiante y habilitar su constancia?')) return;
  try {
    await api(PROG_API + '/servicio/grupos/' + grupo + '/cerrar/' + estudiante,'POST',{});
    await progCargarServicio();
  } catch (error) { sa('alert-prog-servicio',error.message,'danger'); }
}

async function progConstancia(grupo, estudiante) {
  try {
    const d = await api(PROG_API + '/servicio/grupos/' + grupo + '/constancia/' + estudiante);
    const contenido = '<h3>Liceo de Calle Fallas</h3><p>Se hace constar que <strong>' + progEsc(d.estudiante) +
      '</strong>, identificación ' + progEsc(d.cedula) + ', sección ' + progEsc(d.seccion) + ', completó el Servicio Comunal Estudiantil del curso lectivo ' +
      d.anio + ' con ' + progHoras(d.minutos) + ' registradas.</p><p><strong>Objetivo</strong> · ' +
      progEsc(d.objetivo) + '</p><p>Fecha de finalización · ' + progEsc(fmtF(d.cerrado_en)) +
      '</p><p style="margin-top:36px">_______________________________<br>' + progEsc(d.tutor) + '<br>Profesor tutor</p>';
    await imprimirPDFMEP('Constancia de finalización de Servicio Comunal Estudiantil',contenido,'constancia_servicio_comunal_' + d.anio + '_' + estudiante + '.pdf');
  } catch (error) { sa('alert-prog-servicio',error.message,'danger'); }
}

async function progVerificarFamilia() {
  const token = ++progFamiliaToken;
  const estudiante = ppHijoActual?.id;
  const tab = progEl('pp-tab-servicio-comunal');
  tab.hidden = true;
  progFamilia = null;
  if (!estudiante || ANIO_LECTIVO_ACTIVO !== 2027) {
    if (estudiante && ppTabActual === 'servicio-comunal') ppTab('inicio');
    return;
  }
  try {
    const d = await api('/api/padres/hijo/' + estudiante + '/servicio-comunal');
    if (token !== progFamiliaToken || ppHijoActual?.id !== estudiante) return;
    if (!d?.disponible) {
      if (ppTabActual === 'servicio-comunal') ppTab('inicio');
      return;
    }
    progFamilia = d;
    tab.hidden = false;
    if (ppTabActual === 'servicio-comunal') progVerServicioFamilia();
  } catch (_) {
    if (token === progFamiliaToken && ppTabActual === 'servicio-comunal') ppTab('inicio');
  }
}

function progVerServicioFamilia() {
  const d = progFamilia;
  const panel = progEl('pp-cont-servicio-comunal');
  if (!d) {
    panel.textContent = 'Cargando…';
    return;
  }
  panel.innerHTML = '<h3>Servicio Comunal Estudiantil</h3><p><strong>Horas restantes</strong> · ' + progHoras(d.restantes) +
    ' de 30 h</p><p>' + (d.cerrado ? 'Servicio finalizado' : 'Horas realizadas · ' + progHoras(d.minutos)) +
    '</p><h4>Registro de horas</h4>' + progRegistros(d.registros);
}
