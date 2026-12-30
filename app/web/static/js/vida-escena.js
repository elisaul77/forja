// Forja — dar vida a un conjunto (ADR 0051), lo que se ve: las piezas que se mueven, los ejes que se
// han encontrado y la luz que salta donde una empuja a otra.
import * as THREE from "three";

const TONOS = { fija: "#77736f", unida: "#77736f", gira: "#d2a04a", articulada: "#d2a04a", motor: "#f0772b", desliza: "#63a47c", bascula: "#6f9fc6", suelta: "#bdb3a8", resorte: "#c9c4bd" };
export const tonoDe = (papel) => TONOS[papel] ?? TONOS.suelta;

/** Malla de cada parte. Las que vienen de una malla partida comparten sus vértices y solo cambian el índice. */
export function crearPartes(partes, piezas) {
  return partes.map((p, i) => {
    const { geometria: g, color } = piezas[p.pieza];
    let geo = g; let propia = false;
    if (p.tri) {
      const idx = new Uint32Array(p.tri.length * 3); const de = g.index?.array;
      p.tri.forEach((t, k) => { for (let e = 0; e < 3; e++) idx[k * 3 + e] = de ? de[t * 3 + e] : t * 3 + e; });
      geo = new THREE.BufferGeometry(); geo.setAttribute("position", g.getAttribute("position")); geo.setAttribute("normal", g.getAttribute("normal"));
      geo.setIndex(new THREE.BufferAttribute(idx, 1)); propia = true;
      geo.boundingBox = new THREE.Box3(new THREE.Vector3(...p.caja.slice(0, 3)), new THREE.Vector3(...p.caja.slice(3)));
      geo.boundingSphere = geo.boundingBox.getBoundingSphere(new THREE.Sphere());
    }
    const material = new THREE.MeshStandardMaterial({ color: color ?? TONOS.fija, metalness: 0.32, roughness: 0.46, side: THREE.DoubleSide, emissive: 0x000000 });
    const m = new THREE.Mesh(geo, material);
    m.castShadow = m.receiveShadow = true; m.matrixAutoUpdate = false; m.userData = { indice: i, propia, color };
    return m;
  });
}

/** Cristal para la carcasa: solo se le ven los cantos, y deja ver el mecanismo. */
export function crearCristal(color) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uColor: { value: new THREE.Color(color) }, uA: { value: 0 }, uBrillo: { value: new THREE.Color(0) } },
    vertexShader: "varying vec3 vN; varying vec3 vP; void main(){ vec4 p = modelViewMatrix * vec4(position, 1.0); vP = p.xyz; vN = normalMatrix * normal; gl_Position = projectionMatrix * p; }",
    fragmentShader: `varying vec3 vN; varying vec3 vP; uniform vec3 uColor; uniform vec3 uBrillo; uniform float uA; void main(){
      float f = pow(1.0 - abs(dot(normalize(vN), normalize(vP))), 2.4); gl_FragColor = vec4(uColor * (0.7 + 0.8 * f) + uBrillo, mix(1.0, 0.045 + 0.4 * f, uA) + length(uBrillo) * 0.2);
      #include <colorspace_fragment>
    }`,
  });
}

/** Qué piezas quietas esconden a las que se mueven: su caja encierra el centro de alguna. */
export function carcasas(partes, quieta) {
  const dentro = (c, p) => [0, 1, 2].every((k) => p[k] > c[k] && p[k] < c[k + 3]);
  const mueven = partes.filter((_, i) => !quieta(i));
  const vol = (c) => (c[3] - c[0]) * (c[4] - c[1]) * (c[5] - c[2]);
  return partes.flatMap((p, i) => (quieta(i) && mueven.some((m) => dentro(p.caja, m.centro) && vol(p.caja) > 1.5 * vol(m.caja)) ? [i] : []));
}

const q = new THREE.Quaternion(); const v = new THREE.Vector3(); const uno = new THREE.Vector3(1, 1, 1);
/** Pone cada malla donde dice el mundo. */
export function colocar(mallas, poses) {
  mallas.forEach((m, i) => {
    const o = i * 7; v.set(poses[o], poses[o + 1], poses[o + 2]); q.set(poses[o + 3], poses[o + 4], poses[o + 5], poses[o + 6]);
    m.matrix.compose(v, q, uno); m.matrixWorldNeedsUpdate = true;
  });
}

/** Un resorte se estira y se tuerce entre sus dos puntas. */
export function estirar(malla, caja, { p, q: fin }) {
  const L = [0, 1, 2].map((k) => caja[k + 3] - caja[k]); const m = [0, 1, 2].map((k) => (caja[k] + caja[k + 3]) / 2);
  const dir = new THREE.Vector3(...fin).sub(new THREE.Vector3(...p)); const largo = dir.length() || 1; dir.divideScalar(largo);
  // Su eje es el que mejor se alinea con las puntas en reposo.
  malla.userData.eje ??= [0, 1, 2].reduce((a, k) => (Math.abs(dir.getComponent(k)) > Math.abs(dir.getComponent(a)) ? k : a), 0);
  const k = malla.userData.eje; const e = new THREE.Vector3().setComponent(k, Math.sign(dir.getComponent(k)) || 1);
  const giro = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(e, dir));
  const escala = new THREE.Vector3(1, 1, 1).setComponent(k, largo / L[k]);
  const centro = new THREE.Vector3(...p).addScaledVector(dir, largo / 2);
  malla.matrix.makeTranslation(centro.x, centro.y, centro.z).multiply(giro).scale(escala).multiply(new THREE.Matrix4().makeTranslation(-m[0], -m[1], -m[2]));
  malla.matrixWorldNeedsUpdate = true;
}

/** Los ejes y rótulas encontrados: una línea de luz que atraviesa la pieza y se apaga. */
export class Ejes {
  constructor(color) {
    this.grupo = new THREE.Group(); this.grupo.renderOrder = 20; this.lista = [];
    this.cilindro = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true); this.cilindro.rotateX(Math.PI / 2);
    this.bola = new THREE.SphereGeometry(1, 24, 16); this.color = new THREE.Color(color);
  }
  _material() {
    return new THREE.ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uColor: { value: this.color }, uA: { value: 0 } },
      vertexShader: "varying vec3 vN; varying vec3 vP; varying float vZ; void main(){ vZ = position.z * 2.0; vec4 p = modelViewMatrix * vec4(position, 1.0); vP = p.xyz; vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * p; }",
      fragmentShader: `varying vec3 vN; varying vec3 vP; varying float vZ; uniform vec3 uColor; uniform float uA; void main(){
        float f = pow(1.0 - abs(dot(normalize(vN), normalize(vP))), 1.4) * 0.75 + 0.25; gl_FragColor = vec4(uColor * f * uA * smoothstep(1.0, 0.72, abs(vZ)), 1.0);
        #include <colorspace_fragment>
      }`,
    });
  }
  poner(ejes, rotulas) {
    this.vaciar();
    const cosa = (geo, dato) => { const m = new THREE.Mesh(geo, this._material()); m.renderOrder = 20; m.matrixAutoUpdate = false; this.grupo.add(m); this.lista.push({ m, ...dato }); return m; };
    for (const e of ejes) cosa(this.cilindro, { ...e, base: new THREE.Matrix4().compose(new THREE.Vector3(...e.c), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...e.eje)), new THREE.Vector3(1, 1, 1)) });
    for (const r of rotulas) cosa(this.bola, { ...r, base: new THREE.Matrix4().makeTranslation(...r.c) });
  }
  /** `luz(dato, orden)` da el brillo (0-1) de cada uno; siguen a la pieza `a`. */
  pintar(mallas, talla, luz) {
    this.lista.forEach((d, i) => {
      const a = luz(d, i); d.m.visible = a > 0.004; if (!d.m.visible) return;
      d.m.material.uniforms.uA.value = a;
      const s = d.eje ? new THREE.Vector3(Math.min(d.r * 0.35, talla * 0.006) + talla * 0.0012, 0, 0) : null;
      const e = s ? new THREE.Matrix4().makeScale(s.x, s.x, (d.largo + talla * 0.16) * (0.3 + 0.7 * Math.min(1, a * 1.5))) : new THREE.Matrix4().makeScale(d.r, d.r, d.r);
      d.m.matrix.copy(mallas[d.a].matrix).multiply(d.base).multiply(e); d.m.matrixWorldNeedsUpdate = true;
    });
  }
  vaciar() { for (const d of this.lista) { d.m.removeFromParent(); d.m.material.dispose(); } this.lista = []; }
  dispose() { this.vaciar(); this.cilindro.dispose(); this.bola.dispose(); }
}

const LUCES = 48;
/** Destellos donde una pieza empuja a otra: nacen con el contacto y se enfrían. */
export class Destellos {
  constructor(px) {
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(LUCES * 3), 3); this.vida = new THREE.BufferAttribute(new Float32Array(LUCES), 1); this.n = 0;
    g.setAttribute("position", this.pos); g.setAttribute("aVida", this.vida);
    this.puntos = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, uniforms: { uPx: { value: px } },
      vertexShader: "attribute float aVida; varying float vV; uniform float uPx; void main(){ vV = aVida; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = uPx * (5.0 + 15.0 * aVida) * step(0.02, aVida); }",
      fragmentShader: "varying float vV; void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; float a = pow(max(0.0, 1.0 - r), 2.2); vec3 c = mix(vec3(1.0, 0.26, 0.04), vec3(1.0, 0.9, 0.62), clamp(vV * a * 1.7, 0.0, 1.0)); gl_FragColor = vec4(c * a * vV, 1.0); }",
    }));
    this.puntos.frustumCulled = false; this.puntos.renderOrder = 21;
  }
  saltar([x, y, z], fuerza) {
    // Si ya hay uno al lado, se aviva ese.
    for (let i = 0; i < LUCES; i++) if (this.vida.getX(i) > 0.05 && Math.hypot(this.pos.getX(i) - x, this.pos.getY(i) - y, this.pos.getZ(i) - z) < this.junto) { this.vida.setX(i, Math.max(this.vida.getX(i), fuerza)); this.pos.setXYZ(i, x, y, z); return; }
    const i = this.n = (this.n + 1) % LUCES; this.pos.setXYZ(i, x, y, z); this.vida.setX(i, fuerza);
  }
  enfriar(dt) { const k = Math.exp(-dt / 0.16); for (let i = 0; i < LUCES; i++) this.vida.setX(i, this.vida.getX(i) * k); this.pos.needsUpdate = this.vida.needsUpdate = true; }
  dispose() { this.puntos.geometry.dispose(); this.puntos.material.dispose(); }
}

/** El ruido de las piezas al tocarse: un golpecito por contacto, más grave cuanto más grande la pieza. */
export class Ruido {
  constructor() { this.callado = false; this.ultimo = 0; }
  despertar() {
    if (this.ctx || !window.AudioContext) return;
    this.ctx = new AudioContext();
    this.sale = this.ctx.createDynamicsCompressor(); const g = this.ctx.createGain(); g.gain.value = 0.5; this.sale.connect(g).connect(this.ctx.destination);
    const n = Math.floor(this.ctx.sampleRate * 0.05); this.tac = this.ctx.createBuffer(1, n, this.ctx.sampleRate); const d = this.tac.getChannelData(0);
    for (let i = 0; i < n; i++) { const s = i / this.ctx.sampleRate; d[i] = (Math.random() * 2 - 1) * Math.exp(-s * 190); }
  }
  /** `fuerza` 0-1, `talla` en mm. */
  tic(fuerza, talla) {
    if (!this.ctx || this.callado) return;
    const t = this.ctx.currentTime; if (t - this.ultimo < 0.018) return; this.ultimo = t;
    const f = Math.min(5200, Math.max(420, 34_000 / Math.max(6, talla))) * (0.9 + Math.random() * 0.2);
    const s = this.ctx.createBufferSource(); s.buffer = this.tac; const b = this.ctx.createBiquadFilter(); b.type = "bandpass"; b.frequency.value = f; b.Q.value = 4;
    const g = this.ctx.createGain(); g.gain.value = 0.15 + 0.85 * fuerza * fuerza; s.connect(b).connect(g).connect(this.sale); s.start(t);
  }
  clac() {
    if (!this.ctx || this.callado) return; const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator(); const g = this.ctx.createGain(); o.frequency.setValueAtTime(520, t); o.frequency.exponentialRampToValueAtTime(150, t + 0.06);
    g.gain.setValueAtTime(0.35, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.09); o.connect(g).connect(this.sale); o.start(t); o.stop(t + 0.1); this.ultimo = 0; this.tic(1, 14);
  }
  cerrar() { void this.ctx?.close(); }
}
