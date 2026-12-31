// Forja — recados entre el teléfono y el ordenador (ADR 0053): `POST /enlace…` y Server-Sent Events.
const COLA = { "Content-Type": "application/json" };

/** Abre un enlace nuevo. Falla con un mensaje claro si Forja es de antes de «A tu medida». */
export async function crearEnlace() {
  const r = await fetch("/enlace", { method: "POST" });
  if (r.status === 404 || r.status === 405) throw new Error("Este Forja está en marcha desde antes de «A tu medida»: hay que reiniciarlo para enlazar el teléfono.");
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.detail ?? `HTTP ${r.status}`);
  return (await r.json()).id;
}

/** Un lado del enlace. `alRecibir(recado)`; `decir(recado)` manda lo último, sin hacer cola. */
export function escucharEnlace(id, lado, alRecibir, alEstado = () => {}) {
  const base = `/enlace/${encodeURIComponent(id)}/${lado}`;
  const fuente = new EventSource(`${base}/eventos`);
  fuente.onmessage = (e) => { let r; try { r = JSON.parse(e.data); } catch { return; } if (r && typeof r.tipo === "string") alRecibir(r); };
  fuente.onopen = () => alEstado(true);
  fuente.onerror = () => alEstado(false);
  const espera = new Map(); let ocupado = false;
  const mandar = async () => {
    if (ocupado || !espera.size) return;
    ocupado = true;
    const [tipo, recado] = espera.entries().next().value; espera.delete(tipo);
    try { const r = await fetch(base, { method: "POST", headers: COLA, body: JSON.stringify(recado) }); if (r.status === 404) alEstado(false); } catch { /* se pierde uno: vendrá otro */ }
    ocupado = false; mandar();
  };
  return { decir(recado) { espera.set(recado.tipo, recado); mandar(); }, cerrar: () => fuente.close() };
}
