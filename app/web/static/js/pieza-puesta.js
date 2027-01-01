// Forja — una pieza cualquiera de Forja, puesta sobre una cabeza (ADR 0053 y 0054): sus partes con el
// color y el material que diga su documento. La usan igual el ordenador y el espejo del teléfono.
import * as THREE from "three";
import { cargarPaquete } from "./escena-piezas.js?v=20261208";
import { geometria } from "./espejo.js?v=20261208";
import { colorDe } from "./medida-catalogo.js?v=20261208";
import { colocar, sitioAuto } from "./medida-core.js?v=20261208";

const traidas = new Map();
/** Las partes de un documento. `rev` cambia con cada edición: así se vuelve a pedir solo lo que cambió. */
export async function traerPieza(doc, rev = "", rama = null) {
  const clave = `${doc}·${rev}·${rama ?? ""}`;
  if (!traidas.has(clave)) {
    const ruta = `/documentos/${encodeURIComponent(doc)}`;
    traidas.set(clave, Promise.all([
      cargarPaquete(rama ? `${ruta}/comparar/malla?ref=${encodeURIComponent(rama)}` : `${ruta}/malla?componentes=true`),
      fetch(`${ruta}/materiales`).then((r) => (r.ok ? r.json() : { materiales: {} })).catch(() => ({ materiales: {} })),
    ]).then(([{ piezas }, { materiales }]) => {
      const partes = piezas.map(({ nombre, geometria: g }) => ({ nombre, geometria: geometria(g.getAttribute("position").array), material: materiales?.[nombre] ?? null }));
      const caja = new THREE.Box3(); for (const p of partes) { p.geometria.computeBoundingBox(); caja.union(p.geometria.boundingBox); }
      return { partes, caja };
    }));
    // Se guardan las dos últimas: la de ahora y la de antes, por si se deshace.
    while (traidas.size > 2) traidas.delete(traidas.keys().next().value);
  }
  try { return await traidas.get(clave); } catch (error) { traidas.delete(clave); throw error; }
}

/** Cómo se ve un material por lo que dice su nombre: «PETG negro», «visor transparente», «latón». */
export function acabadoDe(material, base) {
  const c = colorDe(base); if (!material) return c;
  const t = material.material ?? "";
  const metal = /metal|acero|hierro|oro\b|dorad|plata|lat[oó]n|bronce|cromad|cobre/i.test(t) ? 1 : 0;
  const cristal = /transparent|cristal|vidrio|visor/i.test(t);
  return { color: material.color ?? c.color, metal, brillo: metal ? 0.28 : cristal ? 0.08 : /mate|tpu|goma/i.test(t) ? 0.8 : 0.38, opaco: cristal ? 0.45 : 1 };
}

/** Dónde va esta pieza: si se modeló sobre una cabeza, en su sitio; si no, por su nombre y su forma. */
export async function sitioPara(cabeza, doc, rev = "", nombre = "") {
  const [{ caja: { min, max } }, p] = await Promise.all([traerPieza(doc, rev), fetch(`/documentos/${encodeURIComponent(doc)}/parametros`).then((r) => (r.ok ? r.json() : {})).catch(() => ({}))]);
  return { sitio: sitioAuto(cabeza, [min.x, max.x, min.y, max.y, min.z, max.z], nombre, Boolean(p.cabeza)), cabeza: p.cabeza ?? null };
}

/** Las partes ya colocadas: `[{ geometria, acabado }]`, en los ejes de la cabeza. */
export async function vestir(cabeza, { doc, rev, sitio, color }) {
  const { partes, caja: { min, max } } = await traerPieza(doc, rev);
  let todo = null;
  if (sitio === "encima" || sitio === "casco") { todo = new Float32Array(partes.reduce((n, p) => n + p.geometria.getAttribute("position").array.length, 0)); let o = 0; for (const p of partes) { const a = p.geometria.getAttribute("position").array; todo.set(a, o); o += a.length; } }
  const donde = colocar(cabeza, [min.x, max.x, min.y, max.y, min.z, max.z], sitio, todo).map((m) => new THREE.Matrix4().set(...m));
  return donde.flatMap((m) => partes.map((p) => ({ geometria: p.geometria.clone().applyMatrix4(m), acabado: acabadoDe(p.material, color) })));
}
