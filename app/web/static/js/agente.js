// Forja — colaboración con el agente: el visor informa de lo que hay delante
// (presencia) y aplica lo que el agente quiere enseñar (señal). Todo texto que
// llega del servidor se pinta con textContent.
import { presenciaDe, tocaInformar, planDeSenal } from "./agente-core.js?v=20261208";

const CADA_MS = 3000;

/** Deja una indicación ya escrita para el agente (ruta sin token, como las notas).
 * `lugar` (opcional): `{ pieza, punto }`, a lo que se refiere «esto». */
export async function dejarEncargo(documentoId, texto, lugar = null) {
  const cuerpo = { text: texto, ...(lugar?.pieza ? { piece: lugar.pieza, points: lugar.punto ? [lugar.punto] : [] } : {}) };
  const respuesta = await fetch(`/documentos/${encodeURIComponent(documentoId)}/design/intents`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo),
  });
  if (!respuesta.ok) throw new Error(`el servidor respondió ${respuesta.status}`);
}

export function iniciarAgente({ tabs, abrirDocumento, probar = null, esDeOtra = () => false }) {
  let anterior = null;
  let ultimoEnvio = 0;
  let ultimaSenal = null;
  const feedback = document.getElementById("fj-feedback");

  async function informar() {
    if (document.hidden) return;
    const entrada = tabs.tabs.get(tabs.activeId) ?? null;
    const actual = presenciaDe(entrada, entrada && !tabs.panel.hidden ? tabs.panelActivo : null);
    const ahora = Date.now();
    if (!tocaInformar(anterior, actual, ahora, ultimoEnvio)) return;
    anterior = actual;
    ultimoEnvio = ahora;
    try {
      const r = await fetch("/agente/presencia", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(actual) });
      // Por si el aviso en vivo no llegó: Forja dice aquí si hay algo del agente sin enseñar.
      if ((await r.json()).senal) void aplicarSenal({ soloSinVer: true });
    } catch { /* sin red: se reintenta en el siguiente ciclo */ }
  }

  async function aplicarSenal({ soloSinVer = false } = {}) {
    let senal;
    try {
      senal = await (await fetch("/agente/senal", { cache: "no-store" })).json();
    } catch { return; }
    if (soloSinVer && senal.recogida) return;
    const plan = planDeSenal(senal, ultimaSenal, [...tabs.tabs.keys()]);
    if (!plan) return;
    ultimaSenal = senal.n;
    if (esDeOtra(plan.documento)) return; // la conversación de esa pieza ya avisa (ADR 0061)
    if (plan.probar && probar) { await probar({ objeto: plan.objeto, doc: plan.documento, nombre: plan.nombre, sitio: plan.probar, mensaje: plan.mensaje }); return; }
    try {
      if (plan.abrir) await abrirDocumento(plan.documento);
      else if (tabs.activeId !== plan.documento) tabs.activar(plan.documento);
    } catch { return; }
    const entrada = tabs.tabs.get(plan.documento);
    if (!entrada) return;
    if (plan.pieza) entrada.viewer.selectPiece(plan.pieza);
    if (plan.vista) entrada.viewer.ajustarVista(plan.vista);
    if (plan.mensaje && feedback) {
      feedback.hidden = false;
      feedback.classList.remove("is-error", "is-aviso");
      feedback.textContent = plan.mensaje;
    }
    tabs.onEstadoCambio?.();
  }

  setInterval(informar, CADA_MS);
  document.addEventListener("visibilitychange", informar);
  void informar();
  return { aplicarSenal };
}
