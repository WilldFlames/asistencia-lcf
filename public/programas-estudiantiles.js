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
let progSeleccion = new Set();

async function configurarProgramasEstudiantiles() {
  progAcceso = await api(PROG_API + '/acceso').catch(() => ({})) || {};
  progEl('prog-mi-directiva').hidden = !progAcceso.guia;
  progEl('nav-directivas').style.display = progAcceso.elecciones ? '' : 'none';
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
}

async function progEquipo(programa) {
  const titulo = programa === 'elecciones' ? 'Comité de Elecciones Estudiantiles' : 'Servicio Comunal Estudiantil';
  progMostrarDialogo(titulo + ' · 2027');
  try {
    const datos = await api(PROG_API + '/equipos/' + programa);
    const coordinador = datos.find(e => e.coordinador === true);
    const integrantes = programa === 'servicio' ? datos.filter(e => ['profesor','profesor_guia'].includes(e.rol)) : datos;
    const contenido = progEl('prog-dialogo-contenido');
    contenido.innerHTML = '<form id="prog-equipo-form"><div class="fg"><label for="prog-coordinador">Coordinador</label>' +
      '<select id="prog-coordinador" required>' + progOpciones(datos,coordinador?.id) + '</select></div>' +
      '<fieldset><legend>' + (programa === 'servicio' ? 'Profesores tutores' : 'Integrantes del comité') + '</legend>' +
      '<div class="prog-lista">' + integrantes.map(e => '<label><input type="checkbox" name="integrante" value="' + e.id +
        '"' + (e.coordinador === false ? ' checked' : '') + '> ' + progEsc(e.nombre) + '</label>').join('') +
      '</div></fieldset><button class="btn btn-primary" type="submit">Guardar equipo</button></form>';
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

function progCamposCargos(prefijo, estudiantes, cargos) {
  return '<div class="form-grid">' + Object.entries(PROG_CARGOS).map(([cargo,etiqueta]) =>
    '<div class="fg"><label for="' + prefijo + cargo + '">' + etiqueta + '</label><select id="' + prefijo + cargo +
    '" name="' + cargo + '">' + progOpciones(estudiantes,cargos[cargo],'— Pendiente —') + '</select></div>').join('') + '</div>';
}

async function progDirectiva(seccion = '') {
  if (!progEl('prog-dialogo').open) progMostrarDialogo('Directiva de sección · 2027');
  try {
    const datos = await api(PROG_API + '/guia' + (seccion ? '?seccion=' + encodeURIComponent(seccion) : ''));
    const contenido = progEl('prog-dialogo-contenido');
    contenido.innerHTML = '<div class="fg"><label for="prog-seccion-guia">Sección</label><select id="prog-seccion-guia">' +
      progOpciones(datos.secciones,seccion) + '</select></div>' + (!seccion ? '' :
      '<form id="prog-directiva-form">' + progCamposCargos('prog-guia-',datos.estudiantes,datos.cargos) +
      '<button class="btn btn-primary" type="submit">Guardar directiva</button></form>');
    progEl('prog-seccion-guia').onchange = ev => progDirectiva(ev.target.value);
    if (seccion) progEl('prog-directiva-form').onsubmit = async ev => {
      ev.preventDefault();
      try {
        await api(PROG_API + '/guia/' + seccion,'PUT',{cargos:Object.fromEntries(new FormData(ev.currentTarget))});
        sa('alert-prog-dialogo','Directiva guardada.','success');
      } catch (error) { sa('alert-prog-dialogo',error.message,'danger'); }
    };
  } catch (error) { sa('alert-prog-dialogo',error.message,'danger'); }
}

async function progCargarElecciones() {
  const panel = progEl('prog-elecciones');
  panel.textContent = 'Cargando…';
  try {
    const d = await api(PROG_API + '/elecciones');
    const candidatos = d.directivas.map(x => ({...x.cargos.presidente,nombre:x.seccion + ' · ' + x.cargos.presidente.nombre}));
    panel.innerHTML = '<div class="table-wrap"><table><thead><tr><th>Sección</th>' +
      Object.values(PROG_CARGOS).map(x => '<th>' + x + '</th>').join('') + '</tr></thead><tbody>' +
      d.directivas.map(x => '<tr><td>' + progEsc(x.seccion) + '</td>' +
        Object.keys(PROG_CARGOS).map(c => '<td>' + progEsc(x.cargos[c].nombre) + '</td>').join('') + '</tr>').join('') +
      '</tbody></table></div>' + (!d.directivas.length ? '<p>Sin directivas completas.</p>' : '') +
      '<h3>Tribunal Electoral Estudiantil</h3><form id="prog-tribunal-form">' +
      progCamposCargos('prog-tribunal-',candidatos,d.tribunal) +
      '<button class="btn btn-primary" type="submit">Guardar tribunal</button></form>';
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
  return registros.length ? '<ul>' + registros.map(h => '<li>' + progEsc(fmtF(h.fecha)) +
    ' · ' + progHoras(h.minutos) + '</li>').join('') + '</ul>' : '<p>Sin horas registradas.</p>';
}

async function progCargarServicio() {
  const panel = progEl('prog-servicio');
  panel.textContent = 'Cargando…';
  try {
    progServicio = await api(PROG_API + '/servicio');
    const {permisos,grupos} = progServicio;
    const acciones = permisos.coordina && !permisos.iniciado
      ? '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-primary" onclick="progCrearGrupo()">Nuevo grupo</button>' +
        (permisos.activo && grupos.length ? '<button class="btn btn-success" onclick="progIniciarServicio()">Dar inicio general</button>' : '') + '</div>'
      : '';
    panel.innerHTML = acciones + (permisos.iniciado ? '<p>Inicio general · ' + progEsc(fmtF(permisos.iniciado)) + '</p>' : '<p>Grupos en preparación.</p>') +
      grupos.map(g => '<details class="prog-grupo"><summary><strong>Grupo ' + g.id + '</strong> · ' + progEsc(g.tutor) +
        ' · ' + g.integrantes.length + ' estudiantes</summary><p><strong>Objetivo</strong> · ' + progEsc(g.objetivo) + '</p>' +
        (permisos.tutor && g.integrantes.some(e => !e.cerrado) ? '<button class="btn btn-primary btn-sm" onclick="progRegistrarHoras(' + g.id + ')">Registrar horas</button>' : '') +
        (permisos.coordina && !permisos.iniciado ? '<button class="btn btn-outline btn-sm" onclick="progCrearGrupo(' + g.id + ')">Editar grupo</button>' : '') +
        '<div class="table-wrap"><table><thead><tr><th>Estudiante</th><th>Sección</th><th>Realizadas</th><th>Restantes</th><th>Registro</th><th>Estado</th></tr></thead><tbody>' +
        g.integrantes.map(e => '<tr><td>' + progEsc(e.nombre) + '</td><td>' + progEsc(e.seccion) + '</td><td>' +
          progHoras(e.minutos) + '</td><td>' + progHoras(Math.max(0,1800-e.minutos)) + '</td><td>' +
          '<details><summary>Ver horas</summary>' + progRegistros(e.registros) + '</details></td><td>' +
          (e.cerrado ? (permisos.tutor ? '<button class="btn btn-outline btn-sm" onclick="progConstancia(' + g.id + ',' + e.id + ')">Constancia</button>' : 'Finalizado') :
            permisos.tutor && e.minutos >= 1800 ? '<button class="btn btn-success btn-sm" onclick="progCerrarServicio(' + g.id + ',' + e.id + ')">Cerrar servicio</button>' : 'En curso') +
          '</td></tr>').join('') + '</tbody></table></div></details>').join('') +
      (!grupos.length ? '<p>Sin grupos registrados.</p>' : '');
  } catch (error) { panel.textContent = error.message; }
}

function progCrearGrupo(grupo) {
  progMostrarDialogo(grupo ? 'Editar grupo de Servicio Comunal' : 'Nuevo grupo de Servicio Comunal');
  const existente = progServicio.grupos.find(g => g.id === grupo);
  const estudiantes = [...progServicio.estudiantes,...(existente?.integrantes||[])];
  const secciones = [...new Set(estudiantes.map(e => e.seccion))].sort();
  progSeleccion = new Set(existente?.integrantes.map(e => e.id) || []);
  progEl('prog-dialogo-contenido').innerHTML = '<form id="prog-grupo-form">' +
    '<div class="fg"><label for="prog-tutor">Profesor tutor</label><select id="prog-tutor" required>' +
    progOpciones(progServicio.tutores,existente?.tutor_id) + '</select></div><div class="fg"><label for="prog-objetivo">Objetivo</label>' +
    '<textarea id="prog-objetivo" maxlength="2000" required>' + progEsc(existente?.objetivo || '') + '</textarea></div>' +
    '<div class="fg"><label for="prog-filtro-seccion">Sección de décimo</label><select id="prog-filtro-seccion">' +
    '<option value="">Todas</option>' + secciones.map(s => '<option>' + progEsc(s) + '</option>').join('') +
    '</select></div><fieldset><legend>Seleccioná entre 1 y 6 estudiantes</legend>' +
    '<div id="prog-seleccion-lista" class="prog-lista"></div></fieldset><p id="prog-seleccion-cantidad"></p>' +
    '<button class="btn btn-primary" type="submit">Guardar grupo</button></form>';
  const mostrar = () => {
    const seccion = progEl('prog-filtro-seccion').value;
    progEl('prog-seleccion-lista').innerHTML = estudiantes.filter(e => !seccion || e.seccion === seccion).map(e =>
      '<label><input type="checkbox" value="' + e.id + '"' + (progSeleccion.has(e.id) ? ' checked' : '') + '> ' +
      progEsc(e.seccion) + ' · ' + progEsc(e.nombre) + '</label>').join('');
    progEl('prog-seleccion-cantidad').textContent = 'Seleccionados (' + progSeleccion.size + '/6) · ' +
      estudiantes.filter(e => progSeleccion.has(e.id)).map(e => e.nombre).join(', ');
  };
  progEl('prog-filtro-seccion').onchange = mostrar;
  progEl('prog-seleccion-lista').onchange = ev => {
    const id = Number(ev.target.value);
    if (!ev.target.checked) progSeleccion.delete(id);
    else if (progSeleccion.size < 6) progSeleccion.add(id);
    else sa('alert-prog-dialogo','El grupo puede tener hasta 6 estudiantes.','warning');
    mostrar();
  };
  mostrar();
  progEl('prog-grupo-form').onsubmit = async ev => {
    ev.preventDefault();
    try {
      await api(PROG_API + '/servicio/grupos' + (grupo ? '/' + grupo : ''),grupo ? 'PUT' : 'POST',{
        tutor_id:Number(progEl('prog-tutor').value),objetivo:progEl('prog-objetivo').value,estudiantes:[...progSeleccion]
      });
      progEl('prog-dialogo').close();
      await progCargarServicio();
    } catch (error) { sa('alert-prog-dialogo',error.message,'danger'); }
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
  progEl('prog-dialogo-contenido').innerHTML = '<form id="prog-horas-form"><div class="form-grid">' +
    '<div class="fg"><label for="prog-fecha">Fecha</label><input id="prog-fecha" type="date" value="' + fechaHoyCR() +
    '" min="2027-01-01" max="' + fechaHoyCR() + '" required></div>' +
    '<div class="fg"><label for="prog-horas">Horas</label><input id="prog-horas" type="number" min="0" max="24" value="0" required></div>' +
    '<div class="fg"><label for="prog-minutos">Minutos adicionales</label><input id="prog-minutos" type="number" min="0" max="59" value="0" required></div></div>' +
    '<fieldset><legend>Estudiantes que participaron</legend><div class="prog-lista">' + g.integrantes.filter(e => !e.cerrado)
      .map(e => '<label><input type="checkbox" name="participante" value="' + e.id + '"> ' + progEsc(e.nombre) + '</label>').join('') +
    '</div></fieldset><button class="btn btn-primary" type="submit">Guardar horas</button></form>';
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
