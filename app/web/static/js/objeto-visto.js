// Forja — el objeto escaneado, al lado de lo que se le está diseñando (ADR 0054). Es solo para mirar: no
// entra en la pieza ni en lo que se exporta.
import * as THREE from "three";
import { traerPieza } from "./pieza-puesta.js?v=20261208";

/** Lo pone en el visor de esa pestaña, o lo deja como está si ya era ese. Con su botón para quitarlo de en medio. */
export async function ensenarObjeto(entrada, objetoId) {
  const { viewer } = entrada; const antes = entrada.objetoVisto;
  if (antes?.id === objetoId) { antes.ver(true); return; }
  const { partes } = await traerPieza(objetoId, "objeto"); antes?.quitar();
  const grupo = new THREE.Group(); const material = new THREE.MeshStandardMaterial({ color: 0x6fa8d6, roughness: 0.4, transparent: true, opacity: 0.42, depthWrite: false });
  for (const p of partes) { const m = new THREE.Mesh(p.geometria.clone(), material); m.renderOrder = 3; grupo.add(m); }
  viewer.scene.add(grupo);
  const boton = document.createElement("button"); boton.type = "button"; boton.className = "fj-btn fj-objeto-visto";
  const ver = (si) => { grupo.visible = si; boton.textContent = si ? "Ocultar el objeto" : "Ver el objeto"; boton.setAttribute("aria-pressed", String(si)); viewer.render(); };
  boton.addEventListener("click", () => ver(!grupo.visible)); viewer.renderer.domElement.parentElement.append(boton);
  entrada.objetoVisto = { id: objetoId, ver, quitar() { viewer.scene.remove(grupo); for (const m of grupo.children) m.geometry.dispose(); material.dispose(); boton.remove(); entrada.objetoVisto = null; viewer.render(); } };
  ver(true);
  // Que quepan los dos.
  const caja = new THREE.Box3().setFromObject(grupo); for (const m of viewer.pieces?.size ? [...viewer.pieces.values()].map((p) => p.mesh) : [viewer.mesh]) if (m) caja.expandByObject(m);
  viewer.ajustarVista(undefined, caja.getBoundingSphere(new THREE.Sphere()));
}
