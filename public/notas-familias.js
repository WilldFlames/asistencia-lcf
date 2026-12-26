const RUBROS_NOTAS_FAMILIAS = { examen:"Exámenes", tarea:"Tareas", proyecto:"Proyectos" };
let cambiosNotasFamilias = 0;
let versionNotasGuardadas = 0;
let solicitudNotasFamilias = 0;

function accionesEvaluacionFamilias(evaluacion) {
  const publicable = Object.hasOwn(RUBROS_NOTAS_FAMILIAS,evaluacion.tipo);
  const publicadas = Number(evaluacion.cant_publicadas || 0);
  return `<div class="calif-acciones-familia" data-evaluacion-familias="${Number(evaluacion.id)}">
    <button class="btn btn-outline btn-sm" type="button" data-accion-eval="avisar">Avisar a familias</button>
    ${publicable ? `<button class="btn btn-primary btn-sm" type="button" data-accion-eval="publicar">${publicadas ? "Actualizar notas publicadas" : "Publicar notas"}</button>
      ${publicadas ? '<button class="btn btn-outline btn-sm" type="button" data-accion-eval="retirar">Retirar notas</button>' : ""}` : ""}
    <p class="calif-estado-familia" role="status">${[
      evaluacion.aviso_familias_en ? "Actividad avisada" : "",
      publicable ? (publicadas ? `${publicadas} ${publicadas===1?"nota publicada":"notas publicadas"}` : "Notas privadas") : ""
    ].filter(Boolean).join(" · ")}</p>
    <p data-notas-borrador class="calif-estado-familia" hidden>Guardá los cambios antes de publicar.</p>
  </div>`;
}

function actualizarBotonPublicarNotas() {
  const zona = document.getElementById("calif-acciones-familia");
  const pendiente = cambiosNotasFamilias !== versionNotasGuardadas;
  const boton = zona.querySelector('[data-accion-eval="publicar"]');
  const aviso = zona.querySelector("[data-notas-borrador]");
  if (boton) boton.disabled = pendiente || boton.dataset.enCurso === "true";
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
  const enCalificar = !!boton.closest("#calif-acciones-familia");
  if (accion === "publicar" && enCalificar && cambiosNotasFamilias !== versionNotasGuardadas) return;

  const pregunta = {
    avisar:"¿Enviar el aviso de esta actividad a los encargados de la sección o subgrupo?",
    publicar:"¿Publicar las notas guardadas en LCF Familias? Las tareas y proyectos incluyen las observaciones que registraste.",
    retirar:"¿Retirar todas las notas publicadas de esta evaluación?"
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
      if (accion !== "avisar") evalActual.cant_publicadas = resultado.publicadas;
      document.getElementById("calif-acciones-familia").innerHTML = accionesEvaluacionFamilias(evalActual);
      actualizarBotonPublicarNotas();
    } else if (!enCalificar && document.getElementById("page-evaluaciones").classList.contains("active")) {
      await cargarEvaluaciones();
    }
    const estudiantes = cantidad => `${cantidad} ${cantidad===1?"estudiante":"estudiantes"}`;
    const mensaje = accion === "avisar"
      ? (resultado.avisadas ? `Aviso registrado para ${estudiantes(resultado.avisadas)}.` : "Esta actividad ya estaba avisada a este grupo.")
      : accion === "publicar" ? `Notas publicadas para ${estudiantes(resultado.publicadas)}.` : "Se retiraron las notas de LCF Familias.";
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
  const puntos = `${n(evaluacion.puntos)} / ${n(evaluacion.total)}`;
  const porcentaje = evaluacion.porcentaje_obtenido === null ? "" :
    `<div><dt>Porcentaje obtenido</dt><dd>${n(evaluacion.porcentaje_obtenido)}% de ${n(evaluacion.valor_porcentual)}%</dd></div>`;
  const etapas = evaluacion.etapas?.length
    ? `<div class="pp-nota-observacion"><strong>Avances publicados</strong><ul class="pp-nota-etapas">${evaluacion.etapas.map(e =>
      `<li>${htmlSeguro(e.nombre)} · ${n(e.puntos)} / ${n(e.total)} puntos · ${n(e.nota)} / 100</li>`).join("")}</ul></div>` : "";
  return `<article class="pp-nota">
    <h4>${htmlSeguro(evaluacion.nombre)}</h4>
    <p class="pp-help">${htmlSeguro(evaluacion.periodo)} · ${fmtF(evaluacion.fecha)}</p>
    <dl><div><dt>Puntos obtenidos</dt><dd>${puntos}</dd></div>
      <div><dt>${evaluacion.tipo === "proyecto" ? "Nota del proyecto" : "Nota"}</dt><dd>${n(evaluacion.nota)} / 100</dd></div>${porcentaje}
    </dl>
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
      panel.innerHTML = '<p class="pp-help">Todavía no hay notas publicadas para este estudiante.</p>';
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
