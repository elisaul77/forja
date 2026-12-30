// Forja — quitar de una pieza lo que no trabaja (ADR 0050), lo que se ve: el material que se
// consume y la piel nueva que asoma. El cálculo va en `aligerar-worker.js`; aquí se pasa de una
// vuelta a la siguiente cuadro a cuadro, para que se vea fundirse y no saltar.
import * as THREE from "three";
import { movimientoReducido } from "./taller.js?v=20261208";
import { Piel } from "./aligerar-malla.js?v=20261208";

const textura = (m, datos, formato) => {
  const t = new THREE.Data3DTexture(datos, ...m);
  t.type = THREE.UnsignedByteType; t.format = formato;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
};

const CAMPO = `
  precision highp sampler3D;
  uniform highp sampler3D uForma, uMolde; uniform vec3 uFormaO, uFormaM; uniform float uFormaH;
  uniform vec3 uEje; uniform float uVeta;
  varying vec3 vSitio;
  vec3 enForma(vec3 p) { return ((p - uFormaO) / uFormaH + 0.5) / uFormaM; }`;

/** La piel nueva solo se ve dentro de la pieza de partida: por fuera manda la suya. */
function inyectar(shader) {
  Object.assign(shader.uniforms, this.userData.comunes);
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", `#include <common>\n varying vec3 vSitio;`)
    .replace("#include <begin_vertex>", `#include <begin_vertex>\n vSitio = position;`);
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", `#include <common>\n ${CAMPO}`)
    .replace("#include <clipping_planes_fragment>", "#include <clipping_planes_fragment>\n if (textureLod(uMolde, enForma(vSitio), 0.0).r < 0.5) discard;")
    .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
      // Las mismas vetas de impresión que la piel de fuera.
      float capas = dot(vSitio, uEje) / uVeta;
      vec3 ejeV = normalize((viewMatrix * vec4(uEje, 0.0)).xyz);
      normal = normalize(normal + ejeV * (fract(capas) - 0.5) * 0.5 * (1.0 - smoothstep(0.3, 0.7, fwidth(capas))) * (1.0 - smoothstep(0.7, 0.98, abs(dot(normal, ejeV)))));`)
    .replace("#include <opaque_fragment>", `
      float brasa = textureLod(uForma, enForma(vSitio), 0.0).g;
      outgoingLight = mix(outgoingLight, vec3(smoothstep(0.03, 0.5, brasa) * 1.5, pow(brasa, 1.7) * 0.85, pow(brasa, 4.5) * 0.5), smoothstep(0.02, 0.4, brasa));
      #include <opaque_fragment>`);
}

/**
 * Una obra en marcha sobre `viva` (la `PiezaViva` del escenario). `alVuelta(estado)` llega con cada
 * paso del cálculo, `alListo(respetados)` al montarla y `alFallar()` si no hay nada que calcular.
 */
export class Obra {
  constructor({ viva, padre, color, taller, radio, alListo, alVuelta, alFallar }) {
    Object.assign(this, { viva, taller, radio, alVuelta, alListo, alFallar });
    this.estado = null;
    this.reloj = 0;
    this.grupo = new THREE.Group();
    padre.add(this.grupo);
    this.color = color;
    // La pieza de partida, de cristal: se ve lo que había.
    this.cristal = new THREE.Mesh(viva.geometria, new THREE.MeshStandardMaterial({ color: 0xb9b2aa, transparent: true, opacity: 0, depthWrite: false, roughness: 0.4, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 }));
    this.cristal.renderOrder = 2;
    this.grupo.add(this.cristal);
    this.worker = new Worker(new URL("./aligerar-worker.js?v=20261208", import.meta.url), { type: "module" });
    this.worker.addEventListener("message", ({ data }) => this[`_${data.tipo}`](data));
    this.worker.addEventListener("error", () => this._fallo());
  }

  empezar(encargo) { this.worker.postMessage({ tipo: "empezar", ...encargo }); }
  pedir(encargo) { this.worker.postMessage({ tipo: "pedir", encargo }); }
  /** Da por buena la forma que hay: promete el molde con el que cortar la pieza. */
  acabar() { return new Promise((ok, mal) => { this._entregar = ok; this._abandonar = mal; this.worker.postMessage({ tipo: "acabar" }); }); }

  _fallo() { this._abandonar?.(new Error("no se pudo calcular")); this.alFallar(); }
  _molde({ malla }) { this._entregar?.(malla); }

  _lista({ campo, molde, respetados }) {
    this.campo = campo;
    const total = molde.length;
    this.antes = new Float32Array(total); this.ahora = new Float32Array(total); this.luego = null;
    this.brasa = new Float32Array(total);
    this.piel = new Piel(campo);
    this.dibujo = new Uint8Array(total * 2);
    const c = this.viva.comunes;
    c.uFormaO.value.set(...campo.origen); c.uFormaM.value.set(...campo.m); c.uFormaH.value = campo.h;
    c.uForma.value.dispose(); c.uForma.value = this.forma = textura(campo.m, this.dibujo, THREE.RGFormat);
    this.comunes = { uForma: c.uForma, uFormaO: c.uFormaO, uFormaM: c.uFormaM, uFormaH: c.uFormaH, uEje: c.uEje, uVeta: c.uVeta, uMolde: { value: textura(campo.m, Uint8Array.from(molde, (v) => Math.min(255, v * 255)), THREE.RedFormat) } };
    const material = new THREE.MeshStandardMaterial({ color: this.color, metalness: 0, roughness: 0.5, side: THREE.DoubleSide });
    material.userData = { comunes: this.comunes }; material.onBeforeCompile = inyectar;
    const sombra = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
    sombra.userData = { comunes: this.comunes };
    sombra.onBeforeCompile = function sombrear(s) {
      Object.assign(s.uniforms, this.userData.comunes);
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\n varying vec3 vSitio;").replace("#include <begin_vertex>", "#include <begin_vertex>\n vSitio = position;");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\n ${CAMPO}`).replace("#include <clipping_planes_fragment>", "#include <clipping_planes_fragment>\n if (textureLod(uMolde, enForma(vSitio), 0.0).r < 0.5) discard;");
    };
    this.malla = new THREE.Mesh(new THREE.BufferGeometry(), material);
    this.malla.customDepthMaterial = sombra;
    this.malla.castShadow = this.malla.receiveShadow = true;
    this.malla.frustumCulled = false;
    this.grupo.add(this.malla);
    this.alListo(respetados);
  }

  _vuelta({ nodos, ...estado }) {
    const t = performance.now();
    this.dura = Math.min(0.9, Math.max(0.12, (t - (this.previa ?? t - 200)) / 1000)) * 1.05;
    this.previa = t;
    this.estado = estado;
    if (!this.luego) { this.ahora.set(nodos); this.antes.set(nodos); } else this.antes.set(this.ahora);
    this.luego = nodos; this.k = movimientoReducido() ? 1 : 0; this.quieta = false;
    this.alVuelta(estado);
  }

  /** Avanza la fundición. `false` si no hay nada que mover. */
  cuadro(dt) {
    if (!this.luego) return false;
    this.cristal.material.opacity = Math.min(0.075, this.cristal.material.opacity + dt * 0.08);
    this.reloj += dt;
    if (this.quieta) return true;
    this.k = Math.min(1, this.k + dt / this.dura);
    const { antes, ahora, luego, brasa, dibujo, k } = this;
    const enfria = Math.exp(-dt / 0.55);
    let calor = 0; let cx = 0; let cy = 0; let cz = 0;
    const { m, h, origen } = this.campo;
    for (let g = 0; g < ahora.length; g++) {
      const v = antes[g] + (luego[g] - antes[g]) * k;
      const cambia = Math.abs(v - ahora[g]);
      ahora[g] = v;
      let b = brasa[g] * enfria;
      if (cambia > 1e-4 && v > 0.05) b = Math.min(1, b + cambia * 3.2);
      brasa[g] = b < 0.004 ? 0 : b;
      if (b > 0.25) { calor += b; cx += b * (g % m[0]); cy += b * (Math.floor(g / m[0]) % m[1]); cz += b * Math.floor(g / (m[0] * m[1])); }
      dibujo[g * 2] = v * 255; dibujo[g * 2 + 1] = b * 255;
    }
    this.forma.needsUpdate = true;
    this._pielNueva();
    this.viva.comunes.uForjando.value = 1;
    if (calor > 0) {
      this.taller.brasa.position.set(origen[0] + cx / calor * h, origen[1] + cy / calor * h, origen[2] + cz / calor * h);
      if (this.reloj > (this.chispa ?? 0) && this.estado && !this.estado.lista) { this.chispa = this.reloj + 0.9; this._chispear(); }
    }
    this.taller.brasa.intensity = Math.min(1.8, calor / 220);
    if (this.k === 1 && calor === 0 && (this.estado.lista || movimientoReducido())) this.quieta = true;
    return true;
  }

  _pielNueva() {
    const { vertices, indices } = this.piel.sacar(this.ahora);
    const g = this.malla.geometry;
    const { pos, nor, tri } = this.piel;
    if (g.getAttribute("position")?.array !== pos || g.index?.array !== tri) {
      g.dispose();
      for (const [nombre, v] of [["position", pos], ["normal", nor]]) g.setAttribute(nombre, new THREE.BufferAttribute(v, 3).setUsage(THREE.DynamicDrawUsage));
      g.setIndex(new THREE.BufferAttribute(tri, 1).setUsage(THREE.DynamicDrawUsage));
    }
    for (const [a, n] of [[g.getAttribute("position"), vertices * 3], [g.getAttribute("normal"), vertices * 3], [g.index, indices]]) { a.clearUpdateRanges(); a.addUpdateRange(0, n); a.needsUpdate = true; }
    g.setDrawRange(0, indices);
    this.indices = indices;
  }

  _chispear() {
    const { pos, tri } = this.piel;
    const { m, h, origen } = this.campo;
    const elegidos = [];
    for (let i = 0; i < 1500 && elegidos.length < 40 * 9; i++) {
      const t = Math.floor(Math.random() * this.indices / 3) * 3;
      const a = tri[t] * 3;
      const g = [0, 1, 2].map((k) => Math.floor((pos[a + k] - origen[k]) / h));
      if (this.brasa[g[0] + m[0] * (g[1] + m[1] * g[2])] < 0.3) continue;
      for (let k = 0; k < 3; k++) { const v = tri[t + k] * 3; elegidos.push(pos[v], pos[v + 1], pos[v + 2]); }
    }
    if (elegidos.length) this.taller.encender(Float32Array.from(elegidos), Array.from({ length: elegidos.length / 9 }, (_, i) => i), 1.4);
  }

  soltar() {
    this.worker.terminate();
    this.grupo.removeFromParent();
    this.cristal.material.dispose();
    if (this.malla) { this.malla.geometry.dispose(); this.malla.material.dispose(); this.malla.customDepthMaterial.dispose(); this.comunes.uMolde.value.dispose(); }
    this.viva.comunes.uForjando.value = 0;
    this.taller.brasa.intensity = 0;
  }
}
