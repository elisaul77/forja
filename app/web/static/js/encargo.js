// Forja — pedirle algo al agente desde un formulario y contar cómo va (ADR 0054). El encargo espera en
// Forja a que el agente lo recoja con `esperar_indicacion`; lo que conteste sale donde se pidió.
import { cabecerasConClave } from "./api.js?v=20261208";

export const ESPERA_DEL_AGENTE = "Esperando a tu agente. Si no está a la escucha, dile en Claude: «quédate a la escucha en Forja».";
/** El último, mientras no acaba: lo que se añada va a su misma conversación (ADR 0061). */
let ultimo = null;
const pausa = (ms) => new Promise((si) => setTimeout(si, ms));

/** Deja el encargo y va contando: `alCambiar({ dice, hecho, documento })`. Devuelve cómo dejar de mirar. */
export async function pedirAlAgente({ texto, sobre, documento = null, pieza = null }, alCambiar) {
  const hilo = ultimo?.sobre === sobre && ultimo.documento === documento ? ultimo.hilo : null;
  const json = { "Content-Type": "application/json" }; const manda = (headers) => fetch("/agente/encargo", { method: "POST", headers, body: JSON.stringify({ texto, sobre, documento_id: documento, pieza_id: pieza, ...(hilo ? { hilo } : {}) }) });
  let r = await manda(json);
  if (r.status === 401) r = await manda(await cabecerasConClave("Vas a usar tu cuenta de Claude desde este navegador", json)); // ADR 0056
  if (!r.ok) throw new Error(`el servidor respondió ${r.status}`);
  const { id, hilo: suyo } = await r.json(); let sigue = true; const este = ultimo = { sobre, documento, hilo: suyo };
  void (async () => {
    let antes = "";
    while (sigue) {
      await pausa(document.hidden ? 6000 : 2000); if (!sigue) return;
      let e; try { const x = await fetch(`/agente/encargo/${id}`, { cache: "no-store" }); if (x.status === 404) return; e = await x.json(); } catch { continue; }
      const dice = e.estado === "hecho" ? e.mensaje : e.paso ?? e.mensaje ?? (e.estado === "pendiente" ? ESPERA_DEL_AGENTE : "Tu agente lo ha recogido y está en ello.");
      if (dice + e.estado !== antes) { antes = dice + e.estado; alCambiar({ dice, hecho: e.estado === "hecho", documento: e.documento_id }); }
      if (e.estado === "hecho") { if (ultimo === este) ultimo = null; return; }
    }
  })();
  return () => { sigue = false; };
}
