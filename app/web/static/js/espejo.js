// Forja — el espejo de «A tu medida» (ADR 0053): la pieza, puesta sobre la cara de la cámara. La cabeza
// medida no se ve: tapa lo que queda detrás (las patillas, el aro) y recoge la sombra de la pieza.
import * as THREE from "three";
import { vertices } from "./cabeza-core.js?v=20261208";

/** Un cuarto con ventanas para que el metal tenga algo que reflejar. */
export function reflejos(renderer, zArriba = false) {
  const s = new THREE.Scene(); s.background = new THREE.Color(0x6a6a6e);
  const luz = (x, y, z, w, h, v) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(v, v, v), side: THREE.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m); };
  luz(0, 9, 3, 9, 5, 9); luz(-9, 3, 5, 4, 7, 5); luz(9, 2, 4, 3, 6, 3); luz(0, 1, 11, 7, 5, 2.2); luz(0, -9, 0, 14, 14, 0.25);
  if (zArriba) s.rotation.x = Math.PI / 2;
  const p = new THREE.PMREMGenerator(renderer); const t = p.fromScene(s, 0.03).texture; p.dispose();
  return t;
}

/** El material de una parte. */
export function materialDe({ color, metal, brillo, opaco = 1 }, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, metalness: metal, roughness: brillo, side: THREE.DoubleSide, transparent: opaco < 1, opacity: opaco, depthWrite: opaco === 1, ...extra });
}

export class Espejo {
  constructor(lienzo) {
    const r = this.renderer = new THREE.WebGLRenderer({ canvas: lienzo, alpha: true, antialias: true, preserveDrawingBuffer: true });
    r.setPixelRatio(1); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; r.toneMapping = THREE.ACESFilmicToneMapping;
    this.escena = new THREE.Scene(); this.escena.environment = reflejos(r);
    this.camara = new THREE.PerspectiveCamera(50, 1, 20, 6000);
    this.sol = new THREE.DirectionalLight(0xffffff, 1.6); this.sol.castShadow = true; this.sol.shadow.mapSize.set(1024, 1024); this.sol.shadow.radius = 5; this.sol.shadow.bias = -0.002;
    Object.assign(this.sol.shadow.camera, { left: -170, right: 170, top: 170, bottom: -170, near: 100, far: 1100 });
    this.cielo = new THREE.HemisphereLight(0xffffff, 0x8a7a6c, 0.5);
    this.persona = new THREE.Group(); this.persona.matrixAutoUpdate = false;
    this.persona.add(this.sol, this.sol.target); this.sol.position.set(-120, 640, 560); this.sol.target.position.set(0, 290, 60);
    this.escena.add(this.persona, this.cielo);
    this.puesto = new THREE.Group(); this.puesto.matrixAutoUpdate = false; this.persona.add(this.puesto);
  }

  /** La cabeza de quien mira: `quien` es su `persona()`; `escala`, su tamaño de verdad. */
  ponerCabeza(quien, escala) {
    this.quien = quien;
    let suelo = Infinity; for (let i = 1; i < quien.base.length; i += 3) suelo = Math.min(suelo, quien.base[i]);
    // Las piezas vienen en ejes de Forja (Z arriba, milímetros de verdad); la cabeza, en los del modelo.
    const e = 1 / escala;
    this.puesto.matrix.set(e, 0, 0, 0, 0, 0, e, suelo, 0, -e, 0, 0, 0, 0, 0, 1);
    this.puesto.matrixWorldNeedsUpdate = true;
    if (!this.tapa) {
      const g = this.forma = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(quien.n * 3), 3).setUsage(THREE.DynamicDrawUsage));
      g.setIndex(new THREE.BufferAttribute(quien.caras, 1));
      this.tapa = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 60 }));
      this.tapa.renderOrder = -2; this.tapa.frustumCulled = false;
      const sombra = new THREE.Mesh(g, new THREE.ShadowMaterial({ opacity: 0.42, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 40 }));
      sombra.renderOrder = -1; sombra.receiveShadow = true; sombra.frustumCulled = false;
      this.persona.add(this.tapa, sombra);
    }
  }

  /** Lo que se lleva puesto: `[{ geometria, acabado }]` en ejes de Forja. */
  poner(partes) {
    for (const h of [...this.puesto.children]) { this.puesto.remove(h); h.geometry.dispose(); h.material.dispose(); }
    for (const { geometria: g, acabado } of partes) { const x = new THREE.Mesh(g, materialDe(acabado)); x.castShadow = true; x.frustumCulled = false; this.puesto.add(x); }
  }

  /** Pinta un fotograma con la postura `p` y la luz [r, g, b] que hay en la imagen. */
  pintar(p, f, ancho, alto, luz) {
    const r = this.renderer;
    if (this.camara.aspect !== ancho / alto || r.domElement.width !== ancho) { r.setSize(ancho, alto, false); this.camara.aspect = ancho / alto; }
    this.camara.fov = 2 * Math.atan(alto / 2 / f) * 180 / Math.PI; this.camara.updateProjectionMatrix();
    this.persona.visible = Boolean(p && this.quien);
    if (this.persona.visible) {
      const { R, t } = p;
      this.persona.matrix.set(R[0], R[1], R[2], t[0], R[3], R[4], R[5], t[1], R[6], R[7], R[8], t[2], 0, 0, 0, 1);
      this.persona.matrixWorldNeedsUpdate = true;
      const a = this.forma.getAttribute("position"); vertices(this.quien, [], p.gesto, 1, a.array); a.needsUpdate = true;
      const v = Math.max(...luz, 0.08); const nivel = Math.min(1.5, 0.35 + v * 1.5);
      this.sol.color.setRGB(luz[0] / v, luz[1] / v, luz[2] / v); this.sol.intensity = 1.7 * nivel; this.cielo.intensity = 0.5 * nivel;
      this.escena.environmentIntensity = nivel; r.toneMappingExposure = 0.62 + 0.4 * nivel;
    }
    r.render(this.escena, this.camara);
  }
}

/** Geometría a partir de triángulos sueltos, con cantos vivos y curvas suaves. */
export function geometria(posiciones, limite = 0.72) {
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(posiciones, 3));
  const n = posiciones.length / 3; const caras = new Float32Array(posiciones.length); const grupos = new Map(); const P = posiciones;
  for (let i = 0; i < n; i += 3) {
    const [a, b, c] = [i * 3, i * 3 + 3, i * 3 + 6];
    const [ux, uy, uz, wx, wy, wz] = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2], P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const [x, y, z] = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx]; const l = Math.hypot(x, y, z) || 1;
    for (const o of [a, b, c]) { caras[o] = x / l; caras[o + 1] = y / l; caras[o + 2] = z / l; }
  }
  const clave = (i) => (Math.round(P[i * 3] * 50) * 73856093) ^ (Math.round(P[i * 3 + 1] * 50) * 19349663) ^ (Math.round(P[i * 3 + 2] * 50) * 83492791);
  for (let i = 0; i < n; i++) { const k = clave(i); const q = grupos.get(k); if (q) q.push(i); else grupos.set(k, [i]); }
  const N = new Float32Array(P.length);
  for (const q of grupos.values()) for (const i of q) {
    let [x, y, z] = [0, 0, 0]; const o = i * 3;
    for (const j of q) { const w = j * 3; if (caras[o] * caras[w] + caras[o + 1] * caras[w + 1] + caras[o + 2] * caras[w + 2] > limite) { x += caras[w]; y += caras[w + 1]; z += caras[w + 2]; } }
    const l = Math.hypot(x, y, z) || 1; N[o] = x / l; N[o + 1] = y / l; N[o + 2] = z / l;
  }
  g.setAttribute("normal", new THREE.BufferAttribute(N, 3));
  return g;
}
