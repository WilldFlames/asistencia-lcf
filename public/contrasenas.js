const claveEl = id => document.getElementById(id);
const dialogoClaves = claveEl('auth-claves');
const formClaves = claveEl('auth-claves-form');
const guardarClave = claveEl('auth-claves-enviar');
let modoClave = '';
let tipoCuentaClave = '';
let tokenClave = '';
let aperturaClave = 0;

function visibilidadPassword(boton, visible) {
  claveEl(boton.dataset.clave).type = visible ? 'text' : 'password';
  const etiqueta = visible ? 'Ocultar contraseña' : 'Mostrar contraseña';
  boton.setAttribute('aria-label', etiqueta);
  boton.setAttribute('aria-pressed', String(visible));
  boton.title = etiqueta;
}

function limpiarCamposPassword(contenedor) {
  for (const boton of contenedor.querySelectorAll('[data-clave]')) {
    claveEl(boton.dataset.clave).value = '';
    visibilidadPassword(boton, false);
  }
}

document.addEventListener('click', event => {
  const boton = event.target.closest('button[data-clave]');
  if (boton) visibilidadPassword(boton, boton.getAttribute('aria-pressed') !== 'true');
});

function mensajeClaves(id, texto) {
  const elemento = claveEl(id);
  elemento.textContent = texto;
  elemento.style.display = texto ? 'block' : 'none';
}

function mostrarDialogoClaves(modo, tipo) {
  aperturaClave++;
  modoClave = modo;
  tipoCuentaClave = tipo;
  const solicitar = modo === 'solicitar';
  const cambiar = modo === 'cambiar';
  formClaves.reset();
  limpiarCamposPassword(formClaves);
  claveEl('auth-claves-cuenta').hidden = !solicitar;
  claveEl('auth-claves-nuevas').hidden = solicitar;
  claveEl('auth-claves-actual-campo').hidden = !cambiar;
  claveEl('auth-claves-cedula').required = solicitar;
  claveEl('auth-claves-actual').required = cambiar;
  claveEl('auth-claves-nueva').required = !solicitar;
  claveEl('auth-claves-confirmar').required = !solicitar;
  claveEl('auth-claves-titulo').textContent = solicitar ? 'Recuperar contraseña' : cambiar ? 'Cambiar contraseña' : 'Elegí tu contraseña nueva';
  claveEl('auth-claves-info').textContent = solicitar
    ? 'Ingresá tu cédula desde el dispositivo donde activaste las notificaciones de LCF.' +
      (tipo === 'familia' ? ' Si también sos funcionario, usá Personal LCF.' : '')
    : 'Usá al menos 10 caracteres.';
  guardarClave.textContent = solicitar ? 'Enviar notificación' : 'Guardar contraseña';
  guardarClave.hidden = false;
  guardarClave.disabled = false;
  claveEl('auth-claves-salir').textContent = cambiar ? 'Cancelar' : 'Volver al ingreso';
  mensajeClaves('auth-claves-err', '');
  mensajeClaves('auth-claves-ok', '');
  if (solicitar) claveEl('auth-claves-cedula').value = claveEl('l-ced').value;
  if (!dialogoClaves.open) dialogoClaves.showModal();
  claveEl(solicitar ? 'auth-claves-cedula' : cambiar ? 'auth-claves-actual' : 'auth-claves-nueva').focus();
}

function abrirRecuperacion() {
  mostrarDialogoClaves('solicitar', loginEsPadre ? 'familia' : 'personal');
}

function abrirCambioPassword(tipo) {
  mostrarDialogoClaves('cambiar', tipo);
}

claveEl('auth-claves-salir').onclick = () => dialogoClaves.close();
dialogoClaves.addEventListener('close', () => {
  const volverAlIngreso = modoClave === 'confirmar';
  tokenClave = '';
  modoClave = '';
  formClaves.reset();
  limpiarCamposPassword(formClaves);
  if (volverAlIngreso) window.location.reload();
});

formClaves.onsubmit = async event => {
  event.preventDefault();
  if (guardarClave.hidden || guardarClave.disabled) return;
  const modo = modoClave;
  const apertura = aperturaClave;
  const tipo = tipoCuentaClave;
  mensajeClaves('auth-claves-err', '');
  const nueva = claveEl('auth-claves-nueva').value;
  if (modo !== 'solicitar' && (nueva.length < 10 || nueva !== claveEl('auth-claves-confirmar').value)) {
    mensajeClaves('auth-claves-err', nueva.length < 10 ? 'Usá al menos 10 caracteres.' : 'Las contraseñas no coinciden.');
    return;
  }
  guardarClave.disabled = true;
  try {
    if (modo === 'solicitar') {
      const cedula = claveEl('auth-claves-cedula').value;
      const registro = await navigator.serviceWorker?.getRegistration();
      const suscripcion = await registro?.pushManager?.getSubscription();
      if (!dialogoClaves.open || apertura !== aperturaClave) return;
      if (!suscripcion) throw new Error('Este dispositivo no tiene notificaciones activadas. Abrí LCF en el dispositivo que ya vinculaste o contactá al liceo.');
      const { endpoint, keys } = suscripcion.toJSON();
      await api('/api/recuperacion/solicitar', 'POST', {
        tipo, cedula,
        dispositivo: { endpoint, p256dh: keys?.p256dh, auth: keys?.auth }
      });
    } else if (modo === 'confirmar') {
      await api('/api/recuperacion/confirmar', 'POST', { token: tokenClave, password_nuevo: nueva });
    } else {
      const endpoint = tipo === 'familia' ? '/api/padres/cambiar-password' : '/api/auth/cambiar-password';
      await api(endpoint, 'POST', { password_actual: claveEl('auth-claves-actual').value, password_nuevo: nueva });
    }
    if (!dialogoClaves.open || apertura !== aperturaClave) return;
    limpiarCamposPassword(formClaves);
    tokenClave = '';
    claveEl('auth-claves-cuenta').hidden = true;
    claveEl('auth-claves-nuevas').hidden = true;
    claveEl('auth-claves-actual-campo').hidden = true;
    claveEl('auth-claves-info').textContent = '';
    guardarClave.hidden = true;
    claveEl('auth-claves-salir').textContent = modo === 'cambiar' ? 'Cerrar' : 'Volver al ingreso';
    const mensaje = modo === 'solicitar'
      ? 'Si este dispositivo está vinculado a tu cuenta, te llegará una notificación. Tocala dentro de los próximos 10 minutos. Si no tenés acceso al dispositivo vinculado, contactá al liceo.'
      : modo === 'confirmar' ? 'Contraseña actualizada. Ya podés ingresar con la nueva.' : 'Contraseña actualizada.';
    mensajeClaves('auth-claves-ok', mensaje);
    claveEl('auth-claves-salir').focus();
  } catch (error) {
    if (dialogoClaves.open && apertura === aperturaClave) mensajeClaves('auth-claves-err', error.message);
  } finally {
    if (apertura === aperturaClave) guardarClave.disabled = false;
  }
};

function abrirEnlacePassword(destino = new URL(location.href)) {
  const enlaceClave = new URLSearchParams(destino.hash.slice(1));
  if (!enlaceClave.has('recuperar')) return;
  const token = enlaceClave.get('recuperar');
  history.replaceState(history.state, '', destino.pathname + destino.search);
  if (token === tokenClave && dialogoClaves.open) return;
  tokenClave = token;
  mostrarDialogoClaves('confirmar', destino.searchParams.get('app') === 'familias' ? 'familia' : 'personal');
}
window.addEventListener('hashchange', () => abrirEnlacePassword());
navigator.serviceWorker?.addEventListener('message', event => {
  if (event.data?.type !== 'LCF_OPEN_NOTIFICATION') return;
  const destino = new URL(event.data.url || '/', location.origin);
  if (destino.origin !== location.origin || !new URLSearchParams(destino.hash.slice(1)).has('recuperar')) return;
  event.stopImmediatePropagation();
  abrirEnlacePassword(destino);
});
abrirEnlacePassword();
