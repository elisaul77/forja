// Forja — el cubo de vistas (ADR 0048): dice desde dónde se mira y sirve para mirar desde otro lado.
// Cada cara es un botón; cerca de un borde o de una esquina, la vista es la de ese borde o esquina.
// Arrastrarlo gira la cámara. Es HTML con transformaciones 3D: se lee con teclado y lector de pantalla.
import * as THREE from "three";

const LADO = 46;
/** Por cara: nombre, ayuda y sus ejes en el mundo (derecha, abajo, normal). Z arriba. */
export const CARAS = [
  ["Frente", "Frontal", [1, 0, 0], [0, 0, -1], [0, -1, 0]],
  ["Atrás", "Posterior", [-1, 0, 0], [0, 0, -1], [0, 1, 0]],
  ["Der.", "Derecha", [0, 1, 0], [0, 0, -1], [1, 0, 0]],
  ["Izq.", "Izquierda", [0, -1, 0], [0, 0, -1], [-1, 0, 0]],
  ["Arriba", "Superior", [1, 0, 0], [0, -1, 0], [0, 0, 1]],
  ["Abajo", "Inferior", [1, 0, 0], [0, 1, 0], [0, 0, -1]],
];

/** Dirección de vista al pulsar en (u, v) de una cara, de -1 a 1 desde su centro. */
export function direccionEn(derecha, abajo, normal, u, v) {
  const lado = (x) => (Math.abs(x) > 0.56 ? Math.sign(x) : 0);
  return normal.map((n, i) => n + derecha[i] * lado(u) + abajo[i] * lado(v));
}

export function montarCubo(contenedor, viewer) {
  const caja = document.createElement("div");
  caja.className = "fj-cubo";
  caja.setAttribute("role", "group");
  caja.setAttribute("aria-label", "Cubo de vistas");
  const cuerpo = document.createElement("div");
  cuerpo.className = "fj-cubo__cuerpo";
  caja.append(cuerpo);
  let arrastre = null;

  for (const [rotulo, nombre, r, d, n] of CARAS) {
    const cara = document.createElement("button");
    cara.type = "button";
    cara.className = "fj-cubo__cara";
    cara.textContent = rotulo;
    cara.setAttribute("aria-label", `Vista ${nombre.toLowerCase()}`);
    const t = n.map((x) => x * LADO / 2);
    cara.style.transform = `translate(-50%, -50%) matrix3d(${[...r, 0, ...d, 0, ...n, 0, ...t, 1].join(",")})`;
    cara.addEventListener("click", (ev) => {
      if (arrastre?.movido) return;
      const conTeclado = ev.detail === 0;
      const u = conTeclado ? 0 : ev.offsetX / LADO * 2 - 1;
      const v = conTeclado ? 0 : ev.offsetY / LADO * 2 - 1;
      viewer.volarA(direccionEn(r, d, n, u, v));
    });
    cuerpo.append(cara);
  }

  const casa = document.createElement("button");
  casa.type = "button";
  casa.className = "fj-btn fj-cubo__casa";
  casa.textContent = "Isométrica";
  casa.addEventListener("click", () => viewer.volarA([1, -1, 0.75]));
  caja.append(casa);

  cuerpo.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0) return;
    arrastre = { x: ev.clientX, y: ev.clientY, movido: false };
    viewer.taller.parar("vuelo");
  });
  const mover = (ev) => {
    if (!arrastre || !(ev.buttons & 1)) return;
    const dx = ev.clientX - arrastre.x; const dy = ev.clientY - arrastre.y;
    if (!arrastre.movido && Math.hypot(dx, dy) < 4) return;
    arrastre.movido = true;
    arrastre.x = ev.clientX; arrastre.y = ev.clientY;
    const { camera, controls } = viewer;
    const v = camera.position.clone().sub(controls.target);
    const radio = v.length();
    const phi = THREE.MathUtils.clamp(Math.acos(THREE.MathUtils.clamp(v.z / radio, -1, 1)) - dy * 0.016, 0.001, Math.PI - 0.001);
    const theta = Math.atan2(v.y, v.x) - dx * 0.016;
    camera.position.set(Math.sin(phi) * Math.cos(theta), Math.sin(phi) * Math.sin(theta), Math.cos(phi)).multiplyScalar(radio).add(controls.target);
    controls.update();
  };
  const soltar = () => setTimeout(() => { arrastre = null; });
  window.addEventListener("pointermove", mover);
  window.addEventListener("pointerup", soltar);
  contenedor.append(caja);

  let previa = "";
  const matriz = new THREE.Matrix4();
  return {
    caja,
    /** Al ritmo de cada dibujo del visor. */
    seguir() {
      const e = matriz.copy(viewer.camera.matrixWorld).invert().elements;
      // Pantalla con la Y hacia abajo: se cambia de signo la segunda fila.
      const m = [e[0], -e[1], e[2], 0, e[4], -e[5], e[6], 0, e[8], -e[9], e[10], 0, 0, 0, 0, 1].map((x) => Math.round(x * 1e4) / 1e4).join(",");
      if (m === previa) return;
      previa = m;
      cuerpo.style.transform = `matrix3d(${m})`;
    },
    dispose() { window.removeEventListener("pointermove", mover); window.removeEventListener("pointerup", soltar); },
  };
}
