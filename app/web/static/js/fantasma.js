// Forja — lo que aún no existe (ADR 0052): enseña sobre la pieza un agujero, un bulto o una arista
// que todavía no se ha hecho. Los huecos se ven hundidos de verdad (la boca hace de ventana al
// interior del útil), sin esperar al servidor. No toca la geometría de la pieza.
import * as THREE from "three";
import { alEspacio, areaDe } from "./cara-core.js?v=20261208";
import { contorno } from "./trazo-core.js?v=20261208";
import { movimientoReducido } from "./taller.js?v=20261208";
import { cssVarColor } from "./viewer.js?v=20261208";

const ORDEN = 20; // después de la pieza y de lo resaltado

export class Fantasma {
  constructor(viewer, nombre = "fantasma") {
    this.viewer = viewer;
    this.nombre = nombre;
    this.grupo = new THREE.Group();
    viewer.scene.add(this.grupo);
  }

  /** Milímetros por píxel a la altura de ese punto. */
  px(p) {
    const { camera, renderer } = this.viewer;
    const alto = renderer.domElement.clientHeight || 1;
    if (camera.isOrthographicCamera) return (camera.top - camera.bottom) / camera.zoom / alto;
    return 2 * Math.tan(camera.fov * Math.PI / 360) * camera.position.distanceTo(new THREE.Vector3(...p)) / alto;
  }

  vaciar(pintar = true) {
    this.viewer.taller.parar(this.nombre);
    if (!this.grupo.children.length) return;
    this.grupo.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
    this.grupo.clear();
    this._crecen = this._laten = null;
    if (pintar) this.viewer.render();
  }

  /**
   * `rasgos` sobre `cara` (ver adivino-core), `aristas` (listas de puntos) y `guias` (rectas del
   * plano). `pasante`: lo que mide un taladro sin fondo. `firme`: sin latido, es lo que se dibuja.
   */
  mostrar({ cara, rasgos = [], aristas = [], guias = [], trazo = null, pasante = 10, firme = false, entrar = true }) {
    this.vaciar(false);
    this._crecen = []; this._laten = [];
    const acento = new THREE.Color(cssVarColor("--fj-accent", "#e0813c"));
    if (cara) {
      const base = new THREE.Matrix4().makeBasis(new THREE.Vector3(...cara.u), new THREE.Vector3(...cara.v), new THREE.Vector3(...cara.n)).setPosition(...cara.origen);
      let marca = 0;
      for (const r of rasgos) {
        // De fuera adentro: cada boca se abre en el suelo de la anterior.
        const partes = [...r.partes].sort((a, b) => (a.hondo ?? 1e9) - (b.hondo ?? 1e9));
        let suelo = null;
        for (const p of partes) {
          const g = new THREE.Group();
          g.matrixAutoUpdate = false;
          g.matrix.copy(base).multiply(new THREE.Matrix4().makeTranslation(r.c[0], r.c[1], 0));
          this.grupo.add(g);
          const borde = contorno(p.forma);
          if (p.modo === "quitar") {
            const desde = suelo ?? p.desde ?? 0;
            marca = marca >= 250 ? 1 : marca + 1;
            this._hueco(g, borde, { arriba: -desde, hondo: (p.hondo ?? pasante) - (suelo ?? 0), pasante: p.hondo === null, marca, dentroDe: suelo === null ? null : marca - 1, acento });
            if (partes.length > 1) suelo = p.hondo;
          } else this._bulto(g, borde, p.hondo, acento);
        }
      }
      const z = this.px(cara.origen) * 0.6;
      for (const [a, b] of guias) this._cinta([alEspacio(cara, a, z), alEspacio(cara, b, z)], cssVarColor("--fj-info", "#3f8fd6"), 0.7, 0.75);
      if (trazo?.length > 1) this._cinta(trazo.map((p) => alEspacio(cara, p, z)), cssVarColor("--fj-ink-1", "#fafaf9"), 1, 0.55);
    }
    for (const a of aristas) this._cinta(a, acento, 2.6, 0.95, true);
    this._animar(firme, entrar);
  }

  _forma(borde) {
    const l = areaDe(borde) < 0 ? [...borde].reverse() : borde;
    return new THREE.Shape(l.map(([x, y]) => new THREE.Vector2(x, y)));
  }

  /** La boca marca los píxeles por los que se ve dentro; el interior solo se pinta ahí. */
  _hueco(g, borde, { arriba, hondo, pasante, marca, dentroDe, acento }) {
    const forma = this._forma(borde);
    const alza = dentroDe === null ? this.px(g.matrix.elements.slice(12, 15)) * 0.5 : 0;
    const boca = new THREE.Mesh(new THREE.ShapeGeometry(forma), new THREE.MeshBasicMaterial({
      colorWrite: false, depthWrite: false, depthTest: dentroDe === null, stencilWrite: true, stencilRef: dentroDe ?? marca,
      stencilFunc: dentroDe === null ? THREE.AlwaysStencilFunc : THREE.EqualStencilFunc, stencilZPass: dentroDe === null ? THREE.ReplaceStencilOp : THREE.IncrementStencilOp,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, transparent: true,
    }));
    boca.position.z = arriba + alza;
    boca.renderOrder = ORDEN + marca * 0.01;
    const caja = new THREE.ExtrudeGeometry(forma, { depth: hondo, bevelEnabled: false, curveSegments: 1 });
    caja.translate(0, 0, -hondo);
    const dentro = new THREE.Mesh(caja, new THREE.ShaderMaterial({
      side: THREE.BackSide, depthTest: false, depthWrite: false, transparent: true, stencilWrite: true, stencilRef: marca, stencilFunc: THREE.EqualStencilFunc,
      toneMapped: false,
      uniforms: { uColor: { value: acento.clone() }, uFondo: { value: new THREE.Color(cssVarColor("--fj-taller-borde", "#0e0c0b")) }, uHondo: { value: hondo }, uPasante: { value: pasante ? 1 : 0 }, uLatido: { value: 1 } },
      vertexShader: "varying vec3 vN; varying float vZ; void main() { vN = normalMatrix * normal; vZ = position.z; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: `uniform vec3 uColor, uFondo; uniform float uHondo, uPasante, uLatido; varying vec3 vN; varying float vZ;
        void main() {
          float k = clamp(-vZ / uHondo, 0.0, 1.0);
          float luz = 0.45 + 0.55 * abs(normalize(vN).z * 0.55 + normalize(vN).y * 0.6);
          vec3 pared = mix(uColor * luz, uColor * luz * 0.28, k);
          bool suelo = k > 0.999;
          vec3 c = suelo ? mix(uColor * 0.42, uFondo, uPasante) : pared;
          gl_FragColor = vec4(c, 0.82 + 0.18 * uLatido);
          #include <colorspace_fragment>
        }`,
    }));
    dentro.position.z = arriba;
    dentro.renderOrder = ORDEN + marca * 0.01 + 0.005;
    g.add(boca, dentro);
    this._crecen.push(dentro);
    this._laten.push(dentro.material.uniforms.uLatido);
    this._borde(g, borde, arriba + alza, acento);
  }

  _bulto(g, borde, alto, acento) {
    const forma = this._forma(borde);
    const caja = new THREE.ExtrudeGeometry(forma, { depth: Math.max(alto, 0.01), bevelEnabled: false, curveSegments: 1 });
    const m = new THREE.Mesh(caja, new THREE.MeshStandardMaterial({ color: acento, metalness: 0.2, roughness: 0.5, transparent: true, opacity: 0.72, emissive: acento, emissiveIntensity: 0.12 }));
    m.renderOrder = ORDEN;
    g.add(m);
    this._crecen.push(m);
    this._borde(g, borde, alto, acento, m);
    this._borde(g, borde, this.px(g.matrix.elements.slice(12, 15)) * 0.5, acento);
  }

  _borde(g, borde, z, color) {
    const m = this._tira([...borde, borde[0]].map(([x, y]) => new THREE.Vector3(x, y, z)), color, this.px(g.matrix.elements.slice(12, 15)) * 1.3, 1);
    g.add(m);
  }

  _cinta(puntos, color, grosor, opacidad, encima = false) {
    const p = puntos.map((q) => new THREE.Vector3(...q));
    const ancho = this.px(puntos[Math.floor(puntos.length / 2)]) * grosor;
    if (encima) this.grupo.add(this._tira(p, color, ancho, 0.3, false));
    const m = this._tira(p, color, ancho, opacidad);
    this.grupo.add(m);
    if (encima) this._laten.push({ set value(k) { m.material.opacity = 0.55 + 0.45 * k; } });
  }

  /** Línea con grosor (WebGL las pinta de un píxel): un tubo de cinco lados. */
  _tira(p, color, radio, opacidad, tapada = true) {
    const trozos = [];
    for (let i = 1; i < p.length; i++) {
      const l = p[i - 1].distanceTo(p[i]);
      if (l < 1e-6) continue;
      const c = new THREE.CylinderGeometry(radio, radio, l, 5, 1, true).toNonIndexed();
      c.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), p[i].clone().sub(p[i - 1]).divideScalar(l)));
      c.translate(...p[i - 1].clone().add(p[i]).multiplyScalar(0.5).toArray());
      trozos.push(c.getAttribute("position").array);
      c.dispose();
    }
    const todo = new Float32Array(trozos.reduce((s, t) => s + t.length, 0));
    let n = 0;
    for (const t of trozos) { todo.set(t, n); n += t.length; }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(todo, 3));
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: opacidad, toneMapped: false, depthWrite: false, depthTest: tapada }));
    m.renderOrder = ORDEN + 5;
    return m;
  }

  _animar(firme, entrar) {
    const { taller } = this.viewer;
    const quieto = movimientoReducido();
    const crecer = (k) => { for (const m of this._crecen) m.scale.z = Math.max(k, 0.001); };
    if (quieto || (firme && !entrar)) { crecer(1); this.viewer.render(); return; }
    if (entrar) crecer(0.001);
    taller.animar(this.nombre, (t) => {
      const x = Math.min(1, t / 0.32);
      if (entrar) crecer(1 - (1 - x) ** 3);
      if (firme) return x < 1;
      // Unos latidos para llamar la atención y se queda quieto: no gasta mientras se piensa.
      const fin = 5.2;
      const k = t > fin ? 1 : 0.5 + 0.5 * Math.cos(t * 3.6);
      for (const u of this._laten) u.value = k;
      return t < fin;
    });
  }

  /** Caja en pantalla (píxeles del visor) de lo que se enseña. */
  enPantalla() {
    const caja = new THREE.Box3().setFromObject(this.grupo);
    if (caja.isEmpty()) return null;
    const { width, height } = this.viewer.renderer.domElement.getBoundingClientRect();
    const r = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
    const v = new THREE.Vector3();
    for (const x of [caja.min.x, caja.max.x]) for (const y of [caja.min.y, caja.max.y]) for (const z of [caja.min.z, caja.max.z]) {
      v.set(x, y, z).project(this.viewer.camera);
      r.x0 = Math.min(r.x0, (v.x + 1) / 2 * width); r.x1 = Math.max(r.x1, (v.x + 1) / 2 * width);
      r.y0 = Math.min(r.y0, (1 - v.y) / 2 * height); r.y1 = Math.max(r.y1, (1 - v.y) / 2 * height);
    }
    return r;
  }

  dispose() { this.vaciar(false); this.viewer.scene.remove(this.grupo); }
}
