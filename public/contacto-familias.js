const conversacionesLCF = { docente:null, familia:null };

function mostrarPanelMensajes(familias) {
  const puede = tieneAlgunRol("profesor","profesor_guia");
  const mostrar = puede && familias;
  document.getElementById("mensajes-navegacion").hidden = !puede;
  document.getElementById("mensajes-informes").hidden = mostrar;
  document.getElementById("mensajes-familias-docente").hidden = !mostrar;
  document.getElementById("mensajes-ver-familias").className = mostrar ? "btn btn-primary btn-sm" : "btn btn-outline btn-sm";
  document.getElementById("mensajes-ver-informes").className = mostrar ? "btn btn-outline btn-sm" : "btn btn-primary btn-sm";
  return mostrar;
}

function iniciarPanelMensajes() {
  const solicitado = Number(new URLSearchParams(location.search).get("chat"));
  if (solicitado > 0) abrirMensajesFamilias(solicitado);
  else mostrarPanelMensajes(false);
}

function abrirMensajesFamilias(estudianteId = null) {
  if (mostrarPanelMensajes(true))
    montarConversaciones("docente","/api/mensajes/familias","mensajes-familias-personal",estudianteId);
}

function abrirMensajesDocentes(docenteId = null) {
  if (!ppHijoActual?.id || PP?.padre?.modo_prueba) return;
  montarConversaciones("familia",`/api/padres/hijo/${ppHijoActual.id}/mensajes`,"mensajes-familias-portal",docenteId);
}

function abrirChatDesdeAviso(destino) {
  if (!PP?.padre || PP.padre.modo_prueba) return;
  const id = Number(destino.searchParams.get("hijo"));
  const autorizado = PP.hijos.find(hijo=>hijo.id===id);
  if (autorizado) {
    ppHijoActual = autorizado;
    ppRenderHijosTabs();
    refrescarIndicadorConversaciones();
  }
  ppTab("mensajes");
  if (autorizado) abrirMensajesDocentes(Number(destino.searchParams.get("docente")));
}

function dibujarIndicadorConversaciones(contactos) {
  const indicador = document.getElementById("pp-mensajes-pendientes");
  const pendientes = contactos.reduce((suma,c)=>suma + Number(c.pendientes || 0),0);
  indicador.hidden = !pendientes;
  indicador.textContent = pendientes || "";
  indicador.setAttribute("aria-label",pendientes + " mensajes sin leer");
}

let consultaIndicadorConversaciones = 0;
async function refrescarIndicadorConversaciones() {
  const id = ppHijoActual?.id;
  const solicitud = ++consultaIndicadorConversaciones;
  dibujarIndicadorConversaciones([]);
  if (!id || !PP?.padre || PP.padre.modo_prueba) return;
  try {
    const r = await api(`/api/padres/hijo/${id}/mensajes`);
    if (r && solicitud === consultaIndicadorConversaciones && id === ppHijoActual?.id)
      dibujarIndicadorConversaciones(r.contactos);
  } catch {}
}

function montarConversaciones(lado, base, contenedorId, contacto) {
  const contenedor = document.getElementById(contenedorId);
  let estado = conversacionesLCF[lado];
  if (!estado || estado.base !== base) {
    contenedor.innerHTML = `<div class="chat-familias">
      <div class="chat-bandeja">
        ${lado==="docente" ? `<label for="chat-seccion-docente">Sección</label>
          <select id="chat-seccion-docente"><option value="">Todas las secciones</option></select>` : ""}
        <label for="chat-buscar-${lado}">${lado==="docente"?"Buscar estudiante":"Buscar docente"}</label>
        <input type="search" id="chat-buscar-${lado}" autocomplete="off">
        <div class="chat-contactos" aria-label="Contactos">Cargando contactos…</div>
      </div>
      <div class="chat-conversacion">
        <div class="chat-vacio chat-instruccion">Elegí un contacto para escribirle.</div>
        <div class="chat-datos" hidden>
          <div class="chat-cabecera">
            <button class="btn btn-outline btn-sm chat-volver" type="button">← Contactos</button>
            <div><strong></strong><div class="chat-estado chat-referencia"></div></div>
            <button class="btn btn-outline btn-sm chat-refrescar" type="button">Actualizar</button>
          </div>
          <div class="chat-historial" aria-label="Conversación" tabindex="0"></div>
          <form class="chat-editor">
            <label for="chat-texto-${lado}">Mensaje</label>
            <textarea id="chat-texto-${lado}" maxlength="2000" rows="2" required></textarea>
            <p class="chat-estado" role="status"></p>
            <button type="submit" class="btn btn-primary">Enviar mensaje</button>
          </form>
        </div>
      </div>
    </div>`;
    const raiz = contenedor.firstElementChild;
    const campo = selector => raiz.querySelector(selector);
    estado = {
      lado,base,raiz,campo,contactos:[],id:null,mensajes:[],anterior:false,siguiente:null,
      revision:0,cargando:false,leyendo:false,recargar:false,envio:null,version:null
    };
    conversacionesLCF[lado] = estado;
    campo("input").oninput = () => dibujarContactos(estado);
    if (lado === "docente") campo("select").onchange = () => dibujarContactos(estado);
    campo(".chat-contactos").onclick = ev => {
      const boton = ev.target.closest("[data-contacto]");
      if (boton) seleccionarContacto(estado,Number(boton.dataset.contacto));
    };
    campo(".chat-refrescar").onclick = () => cargarConversacion(estado);
    campo(".chat-volver").onclick = () => {
      cerrarConversacionChat(estado);
      dibujarContactos(estado);
      campo("input").focus();
    };
    campo(".chat-historial").onclick = ev => {
      if (ev.target.closest("[data-mensajes-anteriores]")) cargarConversacion(estado,true);
    };
    campo("form").onsubmit = ev => { ev.preventDefault(); enviarMensajeContacto(estado); };
  }
  if (contacto > 0) estado.siguiente = contacto;
  cargarContactosChat(estado);
}

function cerrarConversacionChat(estado) {
  estado.revision++;
  estado.id = null;
  estado.envio = null;
  estado.raiz.classList.remove("chat-activo");
  estado.campo(".chat-datos").hidden = true;
  estado.campo(".chat-instruccion").hidden = false;
}

function gruposChat(contacto) {
  return contacto.grupos ?? [contacto.seccion];
}

function actualizarSeccionesChat(estado) {
  const selector = estado.campo("select");
  if (!selector) return;
  const secciones = [...new Set(estado.contactos.flatMap(gruposChat).filter(Boolean))]
    .sort((a,b)=>a.localeCompare(b,"es-CR",{numeric:true}));
  if (selector.options.length === secciones.length + 1 &&
      secciones.every((seccion,i)=>selector.options[i+1].value===seccion)) return;
  const actual = selector.value;
  selector.replaceChildren(new Option("Todas las secciones",""),
    ...secciones.map(seccion=>new Option(seccion,seccion)));
  selector.value = secciones.includes(actual) ? actual : "";
}

function dibujarContactos(estado) {
  const {campo,id,contactos} = estado;
  const filtro = normalizarNombre(campo("input").value);
  const seccion = campo("select")?.value;
  const visibles = contactos.filter(c=>(!seccion || gruposChat(c).includes(seccion)) &&
    normalizarNombre(`${c.nombre} ${c.otro} ${c.seccion} ${c.materias}`).includes(filtro));
  campo(".chat-contactos").innerHTML = visibles.length ? visibles.map(c=>{
    const materias = seccion === c.seccion+" G" ? "Profesor guía" : seccion ? (c.materias_clase ?? c.materias) : c.materias;
    return `<button type="button" class="chat-contacto"
    data-contacto="${Number(c.id)}" aria-pressed="${c.id===id}"${c.contactable===false?" disabled":""}>
    ${c.pendientes ? `<span class="chat-contador" aria-label="${Number(c.pendientes)} sin leer">${Number(c.pendientes)}</span>` : ""}
    <strong>${htmlSeguro(c.nombre)}</strong><small>${htmlSeguro((seccion || c.seccion) + " · " + materias)}</small>
    ${c.motivo ? `<small>${htmlSeguro(c.motivo)}</small>` : ""}
  </button>`;
  }).join("") : `<p class="chat-estado">${seccion ? "No hay estudiantes que coincidan con los filtros." : filtro ? "No hay contactos con esa búsqueda." :
    estado.lado==="docente" ? "No hay estudiantes en tus grupos vigentes." : "No hay docentes asignados para este estudiante."}</p>`;
}

async function cargarContactosChat(estado) {
  if (estado.cargando) return;
  estado.cargando = true;
  try {
    const r = await api(estado.base);
    if (!r || conversacionesLCF[estado.lado] !== estado) return;
    estado.contactos = r.contactos;
    if (estado.id !== null && !estado.contactos.some(c=>c.id===estado.id && c.contactable!==false))
      cerrarConversacionChat(estado);
    actualizarSeccionesChat(estado);
    dibujarContactos(estado);
    if (estado.lado === "familia" && chatVisible(estado)) {
      consultaIndicadorConversaciones++;
      dibujarIndicadorConversaciones(r.contactos);
    }
    if (estado.siguiente) {
      const id = estado.siguiente;
      estado.siguiente = null;
      if (estado.contactos.some(c=>c.id===id)) seleccionarContacto(estado,id);
    }
  } catch (error) {
    estado.campo(".chat-contactos").textContent = error.message;
  } finally { estado.cargando = false; }
}

function seleccionarContacto(estado,id) {
  if (estado.id === id) { cargarConversacion(estado); return; }
  const contacto = estado.contactos.find(c=>c.id===id);
  if (!contacto || contacto.contactable === false) return;
  const {campo} = estado;
  estado.id = id;
  estado.version = contacto.version;
  estado.revision++;
  estado.mensajes = [];
  estado.anterior = false;
  estado.envio = null;
  estado.recargar = false;
  campo(".chat-datos").hidden = false;
  campo(".chat-instruccion").hidden = true;
  estado.raiz.classList.add("chat-activo");
  campo(".chat-cabecera strong").textContent = contacto.nombre;
  campo(".chat-referencia").textContent = [contacto.otro,contacto.materias].filter(Boolean).join(" · ");
  campo(".chat-historial").textContent = "Cargando conversación…";
  campo("textarea").value = "";
  campo("textarea").disabled = false;
  campo('[type="submit"]').disabled = false;
  campo(".chat-editor .chat-estado").textContent = "";
  dibujarContactos(estado);
  cargarConversacion(estado);
}

async function cargarConversacion(estado,anteriores=false) {
  if (!estado.id || (estado.leyendo && estado.leyendo === estado.revision)) return;
  const {campo,id,revision} = estado;
  let inicial = !estado.mensajes.length;
  const url = `${estado.base}/${id}`;
  const vigente = () => conversacionesLCF[estado.lado] === estado && revision === estado.revision;
  estado.leyendo = revision;
  try {
    const r = await api(anteriores && !inicial ? `${url}?antes=${estado.mensajes[0].id}` : url);
    if (!r || !vigente()) return;
    if (r.contacto.version !== estado.version) {
      estado.version = r.contacto.version;
      estado.mensajes = [];
      estado.anterior = false;
      estado.envio = null;
      campo("textarea").value = "";
      campo(".chat-cabecera strong").textContent = r.contacto.nombre;
      campo(".chat-referencia").textContent = [r.contacto.otro,r.contacto.materias].filter(Boolean).join(" · ");
      if (anteriores) { estado.recargar = true; return; }
      inicial = true;
    }
    const historial = campo(".chat-historial");
    const altura = historial.scrollHeight;
    const posicion = historial.scrollTop;
    const abajo = altura - posicion - historial.clientHeight < 75;
    const mensajes = new Map(estado.mensajes.map(m=>[m.id,m]));
    r.mensajes.forEach(m=>mensajes.set(m.id,m));
    estado.mensajes = [...mensajes.values()].sort((a,b)=>a.id-b.id);
    if (inicial || anteriores) estado.anterior = r.anterior;
    historial.innerHTML = (estado.anterior ? '<button type="button" class="btn btn-outline btn-sm" data-mensajes-anteriores>Ver mensajes anteriores</button>' : "") +
      (estado.mensajes.length ? estado.mensajes.map(m=>`<p class="chat-burbuja ${m.remitente===estado.lado?"propia":""}">
        <span>${htmlSeguro(m.texto)}</span><time>${htmlSeguro(fmtTS(m.creado_en))}</time></p>`).join("") :
        '<p class="chat-estado">Todavía no hay mensajes. Podés iniciar la conversación.</p>');
    if (anteriores) historial.scrollTop = posicion + historial.scrollHeight - altura;
    else if (inicial || abajo) historial.scrollTop = historial.scrollHeight;

    const sinLeer = r.mensajes.filter(m=>m.remitente!==estado.lado&&!m.leido_en).map(m=>m.id);
    if (sinLeer.length && chatVisible(estado)) {
      await api(url+"/leer","PUT",{ids:sinLeer,version:estado.version});
      if (!vigente()) return;
      cargarContactosChat(estado);
      if (estado.lado==="docente") verificarNotif().catch(()=>{});
    }
  } catch (error) {
    if (vigente()) campo(".chat-historial").textContent = error.message;
  } finally {
    if (estado.leyendo === revision) estado.leyendo = false;
    if (vigente() && estado.recargar) {
      estado.recargar = false;
      cargarConversacion(estado);
    }
  }
}

async function enviarMensajeContacto(estado) {
  const {campo,id,revision} = estado;
  const input = campo("textarea");
  const boton = campo('[type="submit"]');
  const salida = campo(".chat-editor .chat-estado");
  const texto = input.value.trim();
  if (!id || !texto || boton.disabled) return;
  const vigente = () => conversacionesLCF[estado.lado] === estado && estado.revision === revision;
  if (estado.envio?.texto !== texto) estado.envio = {texto,envio_id:crypto.randomUUID(),version:estado.version};
  input.disabled = boton.disabled = true;
  salida.classList.remove("chat-error");
  salida.textContent = "Enviando…";
  try {
    const r = await api(`${estado.base}/${id}`,"POST",estado.envio);
    if (!r) throw new Error("Ingresá de nuevo para enviar el mensaje.");
    if (!vigente()) return;
    input.value = "";
    estado.envio = null;
    salida.textContent = "Mensaje enviado.";
    if (estado.leyendo === revision) estado.recargar = true;
    else cargarConversacion(estado);
    cargarContactosChat(estado);
  } catch (error) {
    if (vigente()) {
      salida.classList.add("chat-error");
      salida.textContent = error.message;
      if (typeof error.message === "string" && error.message.startsWith("El contacto cambió")) cargarConversacion(estado);
    }
  } finally {
    if (vigente()) {
      input.disabled = boton.disabled = false;
      input.focus();
    }
  }
}

function chatVisible(estado) {
  return estado.lado === "docente"
    ? document.getElementById("page-mensajes").classList.contains("active") && !document.getElementById("mensajes-familias-docente").hidden
    : ppTabActual === "mensajes" && document.getElementById("portal-padres").getClientRects().length > 0 &&
      estado.base === `/api/padres/hijo/${ppHijoActual?.id}/mensajes`;
}

navigator.serviceWorker?.addEventListener("message", event => {
  if (event.data?.type !== "LCF_OPEN_NOTIFICATION") return;
  const destino = new URL(event.data.url || "/",location.origin);
  if (destino.origin !== location.origin || destino.searchParams.get("abrir") !== "mensajes") return;
  if (destino.searchParams.get("app") === "familias" && PP?.padre && !PP.padre.modo_prueba) {
    event.stopImmediatePropagation();
    abrirChatDesdeAviso(destino);
  } else if (destino.searchParams.get("app") === "personal" && ME && destino.searchParams.has("chat")) {
    event.stopImmediatePropagation();
    goTo("mensajes");
    abrirMensajesFamilias(Number(destino.searchParams.get("chat")));
  }
});

setInterval(()=>{
  if (document.hidden) return;
  for (const estado of Object.values(conversacionesLCF)) {
    if (!estado || !chatVisible(estado)) continue;
    cargarContactosChat(estado);
    if (estado.id) cargarConversacion(estado);
  }
},30000);
