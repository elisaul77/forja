// Forja — dos dedos mientras se dibuja (ADR 0057). Con ratón, un botón dibuja y el otro gira; en una
// pantalla, un dedo dibuja y con dos se gira y se acerca. Si el segundo llega a mitad de un trazo, el trazo
// se olvida: era el principio del gesto.
import * as THREE from "three";

/** `zona`: por donde pasan los toques. `mirar(ev)`: el visor mientras se dibuja, o null si no toca intervenir. */
export function dosDedos(zona, mirar) {
  const dedos = new Map(); let gesto = null; const fingidos = new WeakSet();
  const medir = () => { const [a, b] = [...dedos.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) }; };
  const callar = (e) => { e.stopImmediatePropagation(); e.preventDefault(); };
  zona.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "touch" || e.target.tagName !== "CANVAS") return;
    dedos.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (gesto) { callar(e); return; }
    const viewer = dedos.size === 2 ? mirar(e) : null; if (!viewer) return;
    callar(e);
    const primero = [...dedos.keys()][0];
    const fin = new PointerEvent("pointercancel", { pointerId: primero, pointerType: "touch", bubbles: true }); fingidos.add(fin);
    viewer.renderer.domElement.dispatchEvent(fin);
    gesto = { viewer, ...medir() };
  }, true);
  zona.addEventListener("pointermove", (e) => {
    if (!dedos.has(e.pointerId)) return;
    dedos.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!gesto) return;
    callar(e); if (dedos.size < 2) return;
    const m = medir(); mover(gesto.viewer, m.x - gesto.x, m.y - gesto.y, gesto.d / m.d); Object.assign(gesto, m);
  }, true);
  const fin = (e) => {
    if (fingidos.has(e) || !dedos.delete(e.pointerId) || !gesto) return;
    callar(e); if (!dedos.size) gesto = null;
  };
  zona.addEventListener("pointerup", fin, true); zona.addEventListener("pointercancel", fin, true);
}

/** Gira alrededor de lo que se mira (o lo desplaza, si ese modo no deja girar) y acerca `zoom` veces. */
function mover(viewer, dx, dy, zoom) {
  const { camera, controls } = viewer; const alto = viewer.container.clientHeight || 1;
  const v = camera.position.clone().sub(controls.target); const r = v.length();
  if (controls.enableRotate) {
    const theta = Math.atan2(v.y, v.x) - dx * 2 * Math.PI / alto;
    const phi = Math.min(Math.PI - 0.03, Math.max(0.03, Math.acos(v.z / r) - dy * 2 * Math.PI / alto));
    v.set(r * Math.sin(phi) * Math.cos(theta), r * Math.sin(phi) * Math.sin(theta), r * Math.cos(phi));
  } else {
    const px = (camera.isOrthographicCamera ? (camera.top - camera.bottom) / camera.zoom : 2 * r * Math.tan(camera.fov * Math.PI / 360)) / alto;
    const lado = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0).multiplyScalar(-dx * px).add(new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1).multiplyScalar(dy * px));
    controls.target.add(lado);
  }
  if (camera.isOrthographicCamera) { camera.zoom = Math.max(0.01, camera.zoom / zoom); camera.updateProjectionMatrix(); } else v.multiplyScalar(zoom);
  camera.position.copy(controls.target).add(v);
  controls.update(); viewer.render();
}
