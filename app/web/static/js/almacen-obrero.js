// Forja — el obrero del almacén (ADR 0048): en segundo plano baja la malla de un documento, la
// aligera y la guarda en este navegador. La próxima visita no le pide nada al servidor.
import { decodePieceBundle } from "./piece-data.js?v=20261208";
import { aligerar, cajaDe, leerSTL } from "./almacen-core.js?v=20261208";

const VERSION = 1;
let base = null;

function abrirBase() {
  base ??= new Promise((bien, mal) => {
    const p = indexedDB.open("forja-almacen", VERSION);
    p.onupgradeneeded = () => p.result.createObjectStore("mallas");
    p.onsuccess = () => bien(p.result);
    p.onerror = () => mal(p.error);
  }).catch(() => null);
  return base;
}

async function almacen(modo, accion) {
  const db = await abrirBase();
  if (!db) return undefined;
  return new Promise((bien) => {
    const t = db.transaction("mallas", modo);
    const p = accion(t.objectStore("mallas"));
    t.oncomplete = () => bien(p?.result);
    t.onerror = t.onabort = () => bien(undefined); // sin sitio: se vuelve a bajar la próxima vez
  });
}

async function traer({ id, clave, soloGuardada }) {
  const guardada = await almacen("readonly", (s) => s.get(id));
  if (guardada && (soloGuardada || guardada.clave === clave)) return guardada;
  if (soloGuardada) return null;
  const respuesta = await fetch(`/documentos/${encodeURIComponent(id)}/malla?componentes=true`);
  if (!respuesta.ok) throw new Error(`${respuesta.status}`);
  const { stl, manifest } = decodePieceBundle(await respuesta.arrayBuffer());
  const piezas = manifest?.piezas ?? null;
  const cruda = leerSTL(stl, piezas);
  if (!cruda.posiciones.length) throw new Error("vacía");
  const caja = cajaDe(cruda.posiciones);
  const malla = { clave, caja, nombres: piezas?.map((p) => p.nombre) ?? [], triangulos: cruda.posiciones.length / 9, ...aligerar(cruda, caja) };
  await almacen("readwrite", (s) => s.put(malla, id));
  return malla;
}

self.addEventListener("message", async ({ data }) => {
  if (data.conservar) {
    const vigentes = new Set(data.conservar);
    const guardadas = await almacen("readonly", (s) => s.getAllKeys());
    const sobran = (guardadas ?? []).filter((id) => !vigentes.has(id));
    if (sobran.length) await almacen("readwrite", (s) => { for (const id of sobran) s.delete(id); });
    return;
  }
  try {
    const malla = await traer(data);
    self.postMessage({ id: data.id, malla }, malla ? [malla.posiciones.buffer, malla.normales.buffer, malla.pieza.buffer, malla.indices.buffer] : []);
  } catch (error) {
    self.postMessage({ id: data.id, fallo: String(error?.message ?? error) });
  }
});
