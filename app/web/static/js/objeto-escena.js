// Forja — lo que se pinta en «Traer algo real» (ADR 0054): la cúpula de sitios desde los que mirar, el
// objeto mientras aparece y lo que se le diseña, sobre la mesa de verdad o dando vueltas.
import * as THREE from "three";
import { materialDe, reflejos } from "./espejo.js?v=20261208";

/** Desde dónde hace falta verlo: `[altura, desde, hasta, cuántos]` en grados. La fila baja es la que da la altura. */
export const FILAS = [[13, 4, 25, 14], [38, 25, 52, 12], [65, 52, 90, 7]];
export const SITIOS = FILAS.flatMap(([a, , , n], f) => Array.from({ length: n }, (_, i) => ({ fila: f, altura: a, vuelta: i * 360 / n, n })));
/** En qué sitio de la cúpula cae una mirada, o -1. */
export function sitioDe({ vuelta, altura }) {
  let o = 0; for (const [, a, b, n] of FILAS) { if (altura >= a && altura < b) return o + Math.round(vuelta / 360 * n) % n; o += n; } return -1;
}

export class Mesa {
  constructor(lienzo) {
    const r = this.renderer = new THREE.WebGLRenderer({ canvas: lienzo, alpha: true, antialias: true, preserveDrawingBuffer: true });
    r.setPixelRatio(1); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; r.toneMapping = THREE.ACESFilmicToneMapping;
    const s = this.escena = new THREE.Scene(); s.environment = reflejos(r, true);
    this.camara = new THREE.PerspectiveCamera(40, 1, 10, 5000); this.camara.up.set(0, 0, 1);
    const sol = this.sol = new THREE.DirectionalLight(0xffffff, 1.9); sol.position.set(160, -140, 420); sol.castShadow = true; sol.shadow.mapSize.set(2048, 2048); sol.shadow.radius = 5; sol.shadow.bias = -0.0015; Object.assign(sol.shadow.camera, { left: -200, right: 200, top: 200, bottom: -200, near: 50, far: 900 }); s.add(sol, new THREE.HemisphereLight(0xffffff, 0x8a7a6c, 0.6));
    this.objeto = new THREE.Group(); this.pieza = new THREE.Group(); this.cupula = new THREE.Group(); s.add(this.objeto, this.pieza, this.cupula);
    const suelo = this.suelo = new THREE.Mesh(new THREE.CircleGeometry(420, 64), new THREE.ShadowMaterial({ opacity: 0.36 })); suelo.receiveShadow = true; s.add(suelo);
    this.giro = { a: -0.9, b: 0.42, r: 260, z: 30, suelto: 0 }; this._cupula();
    let toque = null; lienzo.addEventListener("pointerdown", (e) => { toque = [e.clientX, e.clientY]; lienzo.setPointerCapture(e.pointerId); }); const fin = () => { toque = null; this.giro.suelto = performance.now(); }; lienzo.addEventListener("pointerup", fin); lienzo.addEventListener("pointercancel", fin);
    lienzo.addEventListener("pointermove", (e) => { if (!toque) return; this.giro.a -= (e.clientX - toque[0]) * 0.008; this.giro.b = Math.min(1.45, Math.max(-0.1, this.giro.b + (e.clientY - toque[1]) * 0.006)); toque = [e.clientX, e.clientY]; this.giro.suelto = performance.now() + 1e6; });
  }

  // ---------------------------------------------------------------- la cúpula
  _cupula() {
    const R = 104; const g = (n, f) => { const alto = 2 * R * Math.tan([10, 12, 13][f] * Math.PI / 180) * 0.84; const ancho = 2 * R * Math.cos(FILAS[f][0] * Math.PI / 180) * Math.tan(Math.PI / n) * 0.84; const q = Math.min(ancho, alto) * 0.24; const s = new THREE.Shape(); const [x, y] = [ancho / 2, alto / 2]; s.moveTo(-x + q, -y); s.lineTo(x - q, -y); s.quadraticCurveTo(x, -y, x, -y + q); s.lineTo(x, y - q); s.quadraticCurveTo(x, y, x - q, y); s.lineTo(-x + q, y); s.quadraticCurveTo(-x, y, -x, y - q); s.lineTo(-x, -y + q); s.quadraticCurveTo(-x, -y, -x + q, -y); return s; };
    this.losas = SITIOS.map(({ fila, altura, vuelta, n }) => {
      const forma = g(n, fila); const [a, b] = [vuelta * Math.PI / 180, altura * Math.PI / 180]; const l = new THREE.Group(); l.position.set(R * Math.cos(a) * Math.cos(b), R * Math.sin(a) * Math.cos(b), R * Math.sin(b) + 6); l.up.set(0, 0, 1); l.lookAt(l.position.clone().multiplyScalar(2));
      const cara = new THREE.Mesh(new THREE.ShapeGeometry(forma, 5), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.16, depthWrite: false, toneMapped: false })); const borde = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(forma.getPoints(5)), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, toneMapped: false }));
      l.add(cara, borde); l.userData = { hecha: 0, cara, borde }; this.cupula.add(l); return l;
    });
  }
  reiniciarCupula() { for (const l of this.losas) { l.userData.hecha = 0; l.visible = true; l.scale.setScalar(1); } }
  /** Marca una losa como vista: salta en naranja y se va. */
  romper(i) { this.losas[i].userData.hecha = performance.now(); }
  _pintarCupula(aqui) {
    const t = performance.now();
    this.losas.forEach((l, i) => {
      const { hecha, cara, borde } = l.userData; const q = hecha ? (t - hecha) / 420 : 0; l.visible = q < 1; if (!l.visible) return;
      const mia = i === aqui; cara.material.color.set(hecha || mia ? 0xff7a2f : 0xffffff); borde.material.color.copy(cara.material.color); cara.material.opacity = hecha ? 0.75 * (1 - q) : mia ? 0.42 : 0.1; borde.material.opacity = hecha ? 1 - q : mia ? 1 : 0.55; l.scale.setScalar(1 + (hecha ? q * 0.35 : 0));
    });
  }

  // ---------------------------------------------------------------- lo que hay sobre la mesa
  /** El objeto: malla `{ v, t }` y, si se sabe, el color de cada vértice (0-1, sRGB). */
  ponerObjeto(malla, colores = null) {
    vaciar(this.objeto); if (!malla) return;
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(malla.v, 3)); g.setIndex(new THREE.BufferAttribute(malla.t, 1)); g.computeVertexNormals(); g.computeBoundingBox(); this.caja = g.boundingBox.clone();
    if (colores) { const c = new Float32Array(colores.length); const x = new THREE.Color(); for (let i = 0; i < c.length; i += 3) { x.setRGB(colores[i], colores[i + 1], colores[i + 2], THREE.SRGBColorSpace); c.set([x.r, x.g, x.b], i); } g.setAttribute("color", new THREE.BufferAttribute(c, 3)); }
    const m = this.cuerpo = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: colores ? 0xffffff : 0xd9cfc2, vertexColors: Boolean(colores), roughness: 0.62, metalness: 0 })); m.castShadow = m.receiveShadow = true;
    // Sobre la mesa el de verdad ya se ve: el escaneado solo tapa lo que queda detrás y recoge sombra.
    const tapa = this.tapa = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 40 })); tapa.renderOrder = -2; const sombra = this.sombra = new THREE.Mesh(g, new THREE.ShadowMaterial({ opacity: 0.34 })); sombra.receiveShadow = true; sombra.renderOrder = -1;
    this.objeto.add(m, tapa, sombra); this._encuadrar();
  }
  /** Lo diseñado: `[{ geometria, acabado }]` en los ejes del objeto. */
  ponerPieza(partes) { vaciar(this.pieza); for (const { geometria, acabado } of partes) { geometria.computeBoundingBox(); const m = new THREE.Mesh(geometria, materialDe(acabado)); m.castShadow = m.receiveShadow = true; this.pieza.add(m); } this.nace = performance.now(); this._encuadrar(); }
  _encuadrar() { const c = new THREE.Box3(); if (this.caja) c.union(this.caja); for (const m of this.pieza.children) c.union(m.geometry.boundingBox); if (c.isEmpty()) return; const e = c.getBoundingSphere(new THREE.Sphere()); this.giro.r = Math.max(60, e.radius * 3.4); this.giro.z = e.center.z; this.suelo.position.z = c.min.z - 0.1; }

  // ---------------------------------------------------------------- pintar
  _tamano(w, h) { const d = this.renderer.domElement; if (d.width !== w || d.height !== h) this.renderer.setSize(w, h, false); }
  /** Como lo ve la cámara de verdad. `cupula`: el sitio donde está, o null para no enseñarla. */
  enMesa(pose, f, w, h, cupula = null) {
    this._tamano(w, h); const { escena, camara } = this; camara.fov = 2 * Math.atan(h / 2 / f) * 180 / Math.PI; camara.aspect = w / h; camara.updateProjectionMatrix(); const hay = Boolean(pose);
    this.cupula.visible = hay && cupula !== null; this.objeto.visible = this.pieza.visible = this.suelo.visible = hay && cupula === null; if (this.cuerpo) { this.cuerpo.visible = false; this.tapa.visible = this.sombra.visible = true; }
    if (hay) { const { R, t } = pose; const p = [0, 1, 2].map((j) => -(R[j] * t[0] + R[3 + j] * t[1] + R[6 + j] * t[2])); camara.matrixAutoUpdate = false; camara.matrix.set(R[0], -R[3], -R[6], p[0], R[1], -R[4], -R[7], p[1], R[2], -R[5], -R[8], p[2], 0, 0, 0, 1); camara.matrixWorldNeedsUpdate = true; if (cupula !== null) this._pintarCupula(cupula); }
    this._nacer(); this.renderer.render(escena, camara);
  }
  /** Solo, dando vueltas despacio; se puede girar con el dedo. */
  enVueltas(w, h, arriba = 0.12) {
    this._tamano(w, h); const { camara, giro } = this; const ahora = performance.now(); if (ahora - giro.suelto > 1800) giro.a += Math.min(50, ahora - (this.antes ?? ahora)) * 0.00042; this.antes = ahora; camara.fov = 34; camara.aspect = w / h; const lejos = giro.r * Math.max(1, 0.86 / camara.aspect);
    camara.matrixAutoUpdate = true; camara.position.set(lejos * Math.cos(giro.a) * Math.cos(giro.b), lejos * Math.sin(giro.a) * Math.cos(giro.b), giro.z + lejos * Math.sin(giro.b)); camara.lookAt(0, 0, giro.z); camara.setViewOffset(w, h, 0, h * arriba, w, h);
    this.cupula.visible = false; this.objeto.visible = this.pieza.visible = this.suelo.visible = true; if (this.cuerpo) { this.cuerpo.visible = true; this.tapa.visible = this.sombra.visible = false; } this._nacer(); this.renderer.render(this.escena, camara); camara.clearViewOffset();
  }
  /** Una pieza nueva baja desde arriba hasta su sitio. */
  _nacer() { const q = Math.min(1, (performance.now() - (this.nace ?? -1e9)) / 700); this.pieza.position.z = 46 * (1 - q) ** 3; }
}
function vaciar(g) { for (const m of [...g.children]) { g.remove(m); m.geometry.dispose(); m.material.dispose(); } }
