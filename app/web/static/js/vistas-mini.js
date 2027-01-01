// Forja — las vistas de siempre, con tu pieza (ADR 0057): una miniatura por botón de «Ver» en el teléfono.
import * as THREE from "three";
import { pintarMini } from "./minis.js?v=20261208";

const DESDE = {
  "vista-isometrica": [1, -1, 0.75], "vista-frontal": [0, -1, 0], "vista-posterior": [0, 1, 0], "vista-derecha": [1, 0, 0],
  "vista-izquierda": [-1, 0, 0], "vista-superior": [0, -1e-3, 1], "vista-inferior": [0, -1e-3, -1], "vista-ajustar": null,
};
const TOPE = 450000; // triángulos: por encima, dibujarla ocho veces se notaría

/** Una sola malla con el color de cada pieza, tal y como se ve ahora en el visor. */
function reunir(viewer) {
  const mallas = viewer.pieces.size ? [...viewer.pieces.values()].filter((p) => p.visible).map((p) => p.mesh) : [viewer.mesh];
  const partes = mallas.filter(Boolean).map((m) => ({ g: m.geometry.index ? m.geometry.toNonIndexed() : m.geometry, color: m.material.color }));
  const n = partes.reduce((s, { g }) => s + g.getAttribute("position").count, 0);
  if (!n || n / 3 > TOPE) return null;
  const posicion = new Float32Array(n * 3); const color = new Float32Array(n * 3); let i = 0;
  for (const p of partes) {
    const a = p.g.getAttribute("position").array; posicion.set(a, i);
    for (let k = 0; k < a.length; k += 3) { color[i + k] = p.color.r; color[i + k + 1] = p.color.g; color[i + k + 2] = p.color.b; }
    i += a.length;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(posicion, 3)); g.setAttribute("color", new THREE.BufferAttribute(color, 3));
  g.computeVertexNormals(); g.computeBoundingSphere(); return g;
}

export async function retratar(viewer, rejilla) {
  const g = reunir(viewer); if (!g) return;
  const { center: centro, radius: radio } = g.boundingSphere;
  for (const b of rejilla.children) {
    const de = DESDE[b.dataset.vista]; if (!de) continue;
    await new Promise((ok) => requestAnimationFrame(ok)); // una por cuadro: la bandeja sube sin tirones
    const c = document.createElement("canvas"); c.width = 168; c.height = 112; c.setAttribute("aria-hidden", "true");
    pintarMini(c, g, { direccion: new THREE.Vector3(...de).normalize(), centro, radio: radio * 0.94 });
    b.querySelector("svg")?.replaceWith(c);
  }
  g.dispose();
}
