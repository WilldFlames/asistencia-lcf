const RUBROS_NOTAS_FAMILIAS = { examen:"Exámenes", tarea:"Tareas", proyecto:"Proyectos", cotidiano:"Trabajo cotidiano" };
let cambiosNotasFamilias = 0;
let versionNotasGuardadas = 0;
let solicitudNotasFamilias = 0;

function accionesEvaluacionFamilias(evaluacion) {
  const publicadas = Number(evaluacion.cant_publicadas || 0);
  const observaciones = Number(evaluacion.cant_observaciones_publicadas || 0);
  const cotidiano = evaluacion.tipo === "cotidiano";
  const publicar = cotidiano ? (publicadas ? "Actualizar puntos publicados" : "Publicar puntos") :
    (publicadas ? "Actualizar notas publicadas" : "Publicar notas");
  return `<div class="calif-acciones-familia" data-evaluacion-familias="${Number(evaluacion.id)}" data-cotidiano="${cotidiano}">
    <button class="btn btn-outline btn-sm" type="button" data-accion-eval="avisar">Avisar a familias</button>
    <button class="btn btn-primary btn-sm" type="button" data-accion-eval="publicar" data-requiere-guardado>${publicar}</button>
    <button class="btn btn-outline btn-sm" type="button" data-accion-eval="publicar-observaciones" data-requiere-guardado>
      ${observaciones ? "Actualizar solo observaciones" : "Publicar solo observaciones"}</button>
    ${publicadas ? `<button class="btn btn-outline btn-sm" type="button" data-accion-eval="retirar">${cotidiano ? "Retirar puntos" : "Retirar notas"}</button>` : ""}
    ${observaciones ? '<button class="btn btn-outline btn-sm" type="button" data-accion-eval="retirar-observaciones">Retirar observaciones</button>' : ""}
    <p class="calif-estado-familia" role="status">${[
      evaluacion.aviso_familias_en ? "Actividad avisada" : "",
      publicadas ? `${publicadas} ${publicadas===1?"calificación publicada":"calificaciones publicadas"}` : "Calificaciones privadas",
      observaciones ? `${observaciones} ${observaciones===1?"observación publicada":"observaciones publicadas"}` : ""
    ].filter(Boolean).join(" · ")}</p>
    <p data-notas-borrador class="calif-estado-familia" hidden>Guardá los cambios antes de publicar.</p>
  </div>`;
}

function actualizarBotonPublicarNotas() {
  const zona = document.getElementById("calif-acciones-familia");
  const pendiente = cambiosNotasFamilias !== versionNotasGuardadas;
  const aviso = zona.querySelector("[data-notas-borrador]");
  zona.querySelectorAll("[data-requiere-guardado]").forEach(boton=>{
    boton.disabled = pendiente || boton.dataset.enCurso === "true";
  });
  if (aviso) aviso.hidden = !pendiente;
}

function reiniciarNotasFamilias() {
  versionNotasGuardadas = ++cambiosNotasFamilias;
  document.getElementById("calif-acciones-familia").innerHTML = accionesEvaluacionFamilias(evalActual);
  actualizarBotonPublicarNotas();
}

function notasGuardadasFamilias(version,id) {
  if (evalActual?.id !== id || version < versionNotasGuardadas) return;
  versionNotasGuardadas = version;
  actualizarBotonPublicarNotas();
}

document.addEventListener("input", event => {
  if (!event.target.closest("#calif-tbody-notas") ||
      !event.target.matches("input.calif-input-examen,input.calif-input-ind,textarea.calif-observacion-eval")) return;
  cambiosNotasFamilias++;
  actualizarBotonPublicarNotas();
});

document.addEventListener("click", async event => {
  const boton = event.target.closest("[data-accion-eval]");
  if (!boton || boton.disabled) return;
  const grupo = boton.closest("[data-evaluacion-familias]");
  const id = Number(grupo.dataset.evaluacionFamilias);
  const accion = boton.dataset.accionEval;
  const cotidiano = grupo.dataset.cotidiano === "true";
  const enCalificar = !!boton.closest("#calif-acciones-familia");
  if (boton.hasAttribute("data-requiere-guardado") && enCalificar && cambiosNotasFamilias !== versionNotasGuardadas) return;

  const pregunta = {
    avisar:"¿Enviar el aviso de esta actividad a los encargados de la sección o subgrupo?",
    publicar:cotidiano ? "¿Publicar los puntos guardados en LCF Familias?" :
      "¿Publicar las calificaciones guardadas en LCF Familias? Las tareas y proyectos incluyen las observaciones de las personas calificadas.",
    retirar:"¿Retirar las calificaciones publicadas de esta evaluación?",
    "publicar-observaciones":"¿Publicar únicamente las observaciones guardadas para los estudiantes que tienen una?",
    "retirar-observaciones":"¿Retirar las observaciones publicadas de esta evaluación?"
  }[accion];
  if (!pregunta || !window.confirm(pregunta)) return;

  const alerta = enCalificar ? "alert-calif-notas" : "alert-eval";
  boton.dataset.enCurso = "true";
  boton.disabled = true;
  try {
    const resultado = await api(`/api/calificaciones/evaluaciones/${id}/familias/${accion}`,"POST",{});
    if (!resultado) throw new Error("Volvé a iniciar sesión para continuar.");
    if (enCalificar && evalActual?.id === id) {
      if (accion === "avisar" && resultado.avisadas) evalActual.aviso_familias_en = true;
      if (accion !== "avisar") {
        evalActual.cant_publicadas = resultado.publicadas;
        evalActual.cant_observaciones_publicadas = resultado.observaciones;
      }
      document.getElementById("calif-acciones-familia").innerHTML = accionesEvaluacionFamilias(evalActual);
      actualizarBotonPublicarNotas();
    } else if (!enCalificar && document.getElementById("page-evaluaciones").classList.contains("active")) {
      await cargarEvaluaciones();
    }
    const estudiantes = cantidad => `${cantidad} ${cantidad===1?"estudiante":"estudiantes"}`;
    const destinatarios = resultado.destinatarios ?? resultado.publicadas;
    const mensaje = {
      avisar:resultado.avisadas ? `Aviso registrado para ${estudiantes(resultado.avisadas)}.` : "Esta actividad ya estaba avisada a este grupo.",
      publicar:`${cotidiano ? "Puntos publicados" : "Notas publicadas"} para ${estudiantes(destinatarios)}.`,
      retirar:"Se retiraron las calificaciones de LCF Familias.",
      "publicar-observaciones":destinatarios ? `Observaciones publicadas para ${estudiantes(destinatarios)}.` : "No hay observaciones guardadas para publicar.",
      "retirar-observaciones":"Se retiraron las observaciones de LCF Familias."
    }[accion];
    sa(alerta,mensaje,"success");
  } catch (error) {
    sa(alerta,error.message,"danger");
  } finally {
    boton.dataset.enCurso = "false";
    boton.disabled = false;
    if (enCalificar) actualizarBotonPublicarNotas();
  }
});

const ppFormatoNota = new Intl.NumberFormat("es-CR", {maximumFractionDigits:2});

function ppTarjetaNota(evaluacion) {
  const n = valor => ppFormatoNota.format(valor);
  const puntos = evaluacion.puntos == null ? "" :
    `<div><dt>Puntos obtenidos</dt><dd>${n(evaluacion.puntos)} / ${n(evaluacion.total)}</dd></div>`;
  const nota = evaluacion.nota == null ? "" :
    `<div><dt>${evaluacion.tipo === "proyecto" ? "Nota del proyecto" : "Nota"}</dt><dd>${n(evaluacion.nota)} / 100</dd></div>`;
  const porcentaje = evaluacion.porcentaje_obtenido == null ? "" :
    `<div><dt>Porcentaje obtenido</dt><dd>${n(evaluacion.porcentaje_obtenido)}% de ${n(evaluacion.valor_porcentual)}%</dd></div>`;
  const etapas = evaluacion.etapas?.length
    ? `<div class="pp-nota-observacion"><strong>Avances publicados</strong><ul class="pp-nota-etapas">${evaluacion.etapas.map(e =>
      `<li>${htmlSeguro(e.nombre)} · ${n(e.puntos)} / ${n(e.total)} puntos · ${n(e.nota)} / 100</li>`).join("")}</ul></div>` : "";
  return `<article class="pp-nota">
    <h4>${htmlSeguro(evaluacion.nombre)}</h4>
    <p class="pp-help">${htmlSeguro(evaluacion.periodo)} · ${fmtF(evaluacion.fecha)}</p>
    ${puntos || nota || porcentaje ? `<dl>${puntos}${nota}${porcentaje}</dl>` : ""}
    ${etapas}
    ${evaluacion.observacion ? `<p class="pp-nota-observacion"><strong>Observación</strong><br>${htmlSeguro(evaluacion.observacion)}</p>` : ""}
  </article>`;
}

async function ppCargarNotas() {
  const panel = document.getElementById("pp-notas-lista");
  const subtitulo = document.getElementById("pp-notas-anio");
  const id = ppHijoActual?.id;
  const token = ++solicitudNotasFamilias;
  const vigente = () => token === solicitudNotasFamilias && id === ppHijoActual?.id && ppTabActual === "notas";
  panel.textContent = "Cargando notas…";
  subtitulo.textContent = "";
  try {
    const d = await api(`/api/padres/hijo/${id}/notas`);
    if (!d || !vigente()) return;
    subtitulo.textContent = `Curso lectivo ${d.anio}`;
    if (!d.materias.length) {
      panel.innerHTML = '<p class="pp-help">Todavía no hay notas ni observaciones publicadas para este estudiante.</p>';
      return;
    }
    panel.innerHTML = d.materias.map(m => `<details class="pp-notas-materia"${d.materias.length===1?" open":""}>
      <summary>${htmlSeguro(m.nombre)}</summary>
      <div class="pp-notas-rubros">${Object.entries(RUBROS_NOTAS_FAMILIAS).map(([tipo,etiqueta]) => {
        const evaluaciones = m.evaluaciones.filter(e=>e.tipo===tipo);
        return evaluaciones.length ? `<section class="pp-notas-rubro"><h3>${etiqueta}</h3>${evaluaciones.map(ppTarjetaNota).join("")}</section>` : "";
      }).join("")}</div>
    </details>`).join("");
  } catch (error) {
    if (vigente()) panel.textContent = error.message;
  }
}
