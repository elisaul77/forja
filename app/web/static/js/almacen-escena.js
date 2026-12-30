// Forja — la escena del almacén (ADR 0048): una pared con baldas y las piezas de verdad encima.
// Un solo lienzo detrás de la página. En el plano z = 0 una unidad es un píxel, así que cada
// pieza se coloca justo sobre el hueco que le guarda el documento HTML.
import * as THREE from "three";
import { crearEntorno, movimientoReducido } from "./taller.js?v=20261208";
import { cssVarColor } from "./viewer.js?v=20261208";
import { ALEACIONES, aleacionDe, postura } from "./almacen-core.js?v=20261208";

const LEJOS = 2300; // del ojo a la balda, en píxeles
const FONDO = -96;  // la pared
const PICADO = 0.34; // el ojo mira un poco desde arriba: se ven las tapas
const TAU = Math.PI * 2;
const RELOJ = 1 / 60;

/** Acercarse a un valor sin pasarse; `ritmo` por segundo. */
const hacia = (v, meta, ritmo, dt) => v + (meta - v) * (1 - Math.exp(-ritmo * dt));

export class Escaparate {
  constructor(lienzo) {
    this.lienzo = lienzo;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas: lienzo, antialias: true, powerPreference: "high-performance" });
    r.toneMapping = THREE.CustomToneMapping;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.shadowMap.autoUpdate = false;
    this.escena = new THREE.Scene();
    this.entorno = crearEntorno(r);
    this.escena.environment = this.entorno.texture;
    this.camara = new THREE.PerspectiveCamera(30, 1, 10, 6000);

    const color = (token, reserva) => new THREE.Color(cssVarColor(token, reserva));
    this.metales = Object.fromEntries(ALEACIONES.map((a) => [a, color(`--fj-${a}`, "#b9b5b0")]));
    this.metales.acero.multiplyScalar(0.72);
    this.oxido = color("--fj-oxido", "#6b3a24");
    this.brasa = color("--fj-accent", "#f07a2a");
    this.fondo = color("--fj-taller-borde", "#0e0c0b");
    this.escena.background = this.fondo;

    this.pared = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ color: color("--fj-pared", "#2a2420"), roughness: 0.95, metalness: 0, envMapIntensity: 0.25 }));
    this.pared.position.z = FONDO;
    this.pared.receiveShadow = true;
    this.escena.add(this.pared);

    this.sol = new THREE.DirectionalLight(0xfff4e8, 1.7);
    this.sol.castShadow = true;
    this.sol.shadow.mapSize.set(2048, 2048);
    this.sol.shadow.radius = 6;
    this.sol.shadow.bias = -0.0006;
    this.sol.shadow.normalBias = 1.2;
    this.escena.add(this.sol, this.sol.target);
    // La mano lleva un candil: la pieza que miras es la mejor iluminada.
    this.candil = new THREE.PointLight(0xffd9b8, 0, 760, 1);
    this.candil.position.set(0, 0, 210);
    this.escena.add(this.candil);

    this.materialBalda = new THREE.MeshStandardMaterial({ color: color("--fj-balda", "#4a3f37"), roughness: 0.55, metalness: 0.35, envMapIntensity: 0.6 });
    this.tabla = new THREE.BoxGeometry(1, 1, 1);
    this.materialLuz = new THREE.MeshBasicMaterial({ map: this._resplandor(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.baldas = [];
    this.lingote = this._crearLingote();

    this.piezas = new Map();
    this.alto = 1; this.ancho = 1; this.rollo = 0; this.meta = null;
    this.luz = 1; this.luzMeta = 1;
    this.raton = null; this.senalada = null; this.volando = null;
    this._activa = false;
  }

  /** Luz cálida que cae por la pared desde debajo de cada balda. */
  _resplandor() {
    const l = document.createElement("canvas");
    l.width = 256; l.height = 128;
    const c = l.getContext("2d");
    const g = c.createLinearGradient(0, 0, 0, 128);
    const { r, g: v, b } = this.brasa.clone().lerp(new THREE.Color(1, 0.9, 0.78), 0.72);
    const tinte = (a) => `rgba(${Math.round(r * 255)}, ${Math.round(v * 255)}, ${Math.round(b * 255)}, ${a})`;
    g.addColorStop(0, tinte(0.22)); g.addColorStop(0.25, tinte(0.09)); g.addColorStop(1, tinte(0));
    c.fillStyle = g; c.fillRect(0, 0, 256, 128);
    // Se apaga hacia los lados.
    c.globalCompositeOperation = "destination-in";
    const h = c.createLinearGradient(0, 0, 256, 0);
    h.addColorStop(0, "rgba(0,0,0,0)"); h.addColorStop(0.16, "rgba(0,0,0,1)"); h.addColorStop(0.84, "rgba(0,0,0,1)"); h.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = h; c.fillRect(0, 0, 256, 128);
    const t = new THREE.CanvasTexture(l);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  /** Lo que ocupa el sitio mientras llega la pieza: un lingote, listo para forjar. */
  _crearLingote() {
    const g = new THREE.BoxGeometry(1, 0.42, 0.5).toNonIndexed();
    const p = g.getAttribute("position");
    for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) { p.setX(i, p.getX(i) * 0.82); p.setZ(i, p.getZ(i) * 0.72); }
    g.computeVertexNormals();
    return g;
  }

  tiene(id) { return Boolean(this.piezas.get(id)?.malla); }

  _nueva(id) {
    const material = new THREE.MeshStandardMaterial({ color: this.metales.pavonado, metalness: 0.5, roughness: 0.42, emissive: this.brasa, emissiveIntensity: 0 });
    const objeto = new THREE.Mesh(this.lingote, material);
    objeto.castShadow = objeto.receiveShadow = true;
    const eje = new THREE.Group();   // gira y se recuesta sobre su apoyo
    eje.add(objeto);
    this.escena.add(eje);
    const p = {
      id, eje, objeto, malla: null, pos: null,
      x: 0, y: 0, z: 0, escala: 0, giro: 0, gira: 0, calor: 0, sube: 0,
      metaX: 0, metaY: 0, hueco: [100, 100], metaEscala: 0, metaCalor: 0, retraso: 0, presente: false, tibia: 0,
    };
    this.piezas.set(id, p);
    return p;
  }

  /** Llega la malla aligerada del documento: el lingote pasa a ser la pieza. */
  vestir(id, malla, colores = {}, { oxidada = false } = {}) {
    const p = this.piezas.get(id) ?? this._nueva(id);
    const { min, max } = malla.caja;
    const pos = postura(max.map((v, i) => v - min[i]));
    const g = new THREE.BufferGeometry();
    // Ejes de la pieza a los de la balda: X a la derecha, Y arriba, Z hacia quien mira.
    const n = malla.posiciones.length / 3;
    const xyz = new Float32Array(n * 3);
    const nor = new Int8Array(n * 4); // de 4 en 4 bytes: Vulkan no garantiza los de 3
    const centro = min.map((v, i) => (v + max[i]) / 2);
    // El frente de la pieza es su lado -Y (así se ve en la vista Frontal); arriba, +Z.
    const signo = pos.arriba === 2 && pos.frente === 1 ? -1 : 1;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      xyz[o] = malla.posiciones[o + pos.lateral] - centro[pos.lateral];
      xyz[o + 1] = malla.posiciones[o + pos.arriba] - min[pos.arriba];
      xyz[o + 2] = (malla.posiciones[o + pos.frente] - centro[pos.frente]) * signo;
      nor[i * 4] = malla.normales[o + pos.lateral];
      nor[i * 4 + 1] = malla.normales[o + pos.arriba];
      nor[i * 4 + 2] = malla.normales[o + pos.frente] * signo;
    }
    g.setAttribute("position", new THREE.BufferAttribute(xyz, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(nor, 4, true));
    g.setIndex(new THREE.BufferAttribute(malla.indices, 1));
    const rojo = new Uint8Array(n * 4).fill(255);
    const nombres = malla.nombres.length ? malla.nombres : [""];
    const tonos = nombres.map((nombre) => {
      const c = colores[nombre] ? new THREE.Color(colores[nombre]) : this.metales[nombres.length > 1 ? aleacionDe(nombre) : "acero"].clone();
      return oxidada ? c.lerp(this.oxido, 0.86) : c;
    });
    for (let i = 0; i < n; i++) {
      const c = tonos[malla.pieza[i]] ?? tonos[0];
      // La chatarra tiene el óxido a ronchas.
      const roncha = oxidada ? 0.62 + 0.5 * Math.abs(Math.sin(xyz[i * 3] * 0.31 + xyz[i * 3 + 1] * 0.23) * Math.cos(xyz[i * 3 + 2] * 0.27)) : 1;
      rojo[i * 4] = Math.min(255, c.r * 255 * roncha); rojo[i * 4 + 1] = Math.min(255, c.g * 255 * roncha); rojo[i * 4 + 2] = Math.min(255, c.b * 255 * roncha);
    }
    g.setAttribute("color", new THREE.BufferAttribute(rojo, 4, true));
    g.computeBoundingSphere();
    if (p.malla) p.objeto.geometry.dispose();
    p.objeto.geometry = g;
    Object.assign(p.objeto.material, { vertexColors: true, side: THREE.DoubleSide, metalness: oxidada ? 0.15 : 0.62, roughness: oxidada ? 0.9 : 0.34 });
    p.objeto.material.color.set(0xffffff);
    p.objeto.material.needsUpdate = true;
    p.malla = malla;
    p.pos = pos;
    // Recién forjada: llega al rojo y se enfría a la vista.
    if (!movimientoReducido() && !oxidada) p.calor = Math.max(p.calor, 1.15);
    p.escala = this._escalaDe(p) * (movimientoReducido() ? 1 : 0.82);
    this._medir(p);
    this.pedir();
    return pos;
  }

  /** Píxeles por milímetro que hacen caber la pieza en su hueco (o la escala común, si se pide). */
  _escalaDe(p) {
    if (!p.pos) return Math.min(p.hueco[0] * 0.34, 90);
    const cabe = Math.min(p.hueco[0] / p.pos.ancho, p.hueco[1] / p.pos.alto);
    return this.comun ? Math.max(Math.min(cabe, this.comun), 4 / p.pos.alto) : cabe;
  }

  _medir(p) { p.metaEscala = p.presente ? this._escalaDe(p) : 0; }

  /** `comun`: px por mm iguales para todas (a escala real entre ellas), o null. */
  ponerEscala(comun) {
    this.comun = comun;
    for (const p of this.piezas.values()) this._medir(p);
    this.pedir();
  }

  /** Reduce respecto de la escala común: cuántas veces más pequeña se ve una pieza que no cabía. */
  reduccion(id) {
    const p = this.piezas.get(id);
    return p?.pos && this.comun ? this.comun / this._escalaDe(p) : 1;
  }

  /** `huecos`: Map id → { x, y, ancho, alto, tibia } con y en la balda. Los demás se van. */
  colocar(huecos, baldas) {
    const nada = movimientoReducido();
    for (const p of this.piezas.values()) if (!huecos.has(p.id) && p.presente) { p.presente = false; this._medir(p); }
    let i = 0;
    for (const [id, h] of huecos) {
      const p = this.piezas.get(id) ?? this._nueva(id);
      p.metaX = h.x; p.metaY = -h.y; p.hueco = [h.ancho, h.alto]; p.tibia = h.tibia ?? 0;
      if (!p.presente) {
        p.presente = true;
        Object.assign(p, { x: p.metaX, y: p.metaY + (nada ? 0 : 26), escala: 0, giro: nada ? 0 : -0.5, retraso: nada ? 0 : Math.min(i, 14) * 0.035 });
      }
      this._medir(p);
      i++;
    }
    while (this.baldas.length > baldas.length) { const b = this.baldas.pop(); this.escena.remove(b); }
    baldas.forEach((b, k) => {
      let g = this.baldas[k];
      if (!g) {
        g = new THREE.Group();
        const tabla = new THREE.Mesh(this.tabla, this.materialBalda);
        tabla.castShadow = tabla.receiveShadow = true;
        const luz = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.materialLuz);
        g.add(tabla, luz);
        this.escena.add(this.baldas[k] = g);
      }
      const largo = b.hasta - b.desde;
      g.position.set((b.desde + b.hasta) / 2, -b.y, 0);
      g.children[0].scale.set(largo, 9, 156);
      g.children[0].position.set(0, -4.5, FONDO + 78);
      g.children[1].scale.set(largo, 210, 1);
      g.children[1].position.set(0, -9 - 105, FONDO + 1);
    });
    this._rolloSombra = null; // las sombras de lo que ya no está también se van
    this.pedir();
  }

  olvidar(id) {
    const p = this.piezas.get(id);
    if (!p) return;
    this.escena.remove(p.eje);
    if (p.malla) p.objeto.geometry.dispose();
    p.objeto.material.dispose();
    this.piezas.delete(id);
    this.pedir();
  }

  medidas(ancho, alto) {
    if (ancho === this.ancho && alto === this.alto) return;
    this.ancho = Math.max(1, ancho); this.alto = Math.max(1, alto);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(this.ancho, this.alto, false);
    this.pedir();
  }

  desplazar(rollo) { if (rollo !== this.rollo) { this.rollo = rollo; this.pedir(); } }
  alumbrar(x, y) { this.raton = x === null ? null : [x, y]; this.pedir(); }
  senalar(id) { if (this.senalada !== id) { this.senalada = id; this.pedir(); } }
  avivar(id, calor) { const p = this.piezas.get(id); if (p) { p.metaCalor = calor; this.pedir(); } }

  /** La pieza sale de la balda y viene al centro, poniéndose al rojo; el almacén se apaga. */
  volar(id) {
    this.volando = this.piezas.get(id) ?? null;
    this.luzMeta = this.volando ? 0.12 : 1;
    this.pedir();
  }

  posar() {
    if (this.volando) this.volando.metaCalor = 0;
    this.volando = null; this.luzMeta = 1; this.pedir();
  }

  activar(si) {
    this._activa = si;
    if (si) this.pedir();
    else if (this._cuadro) { cancelAnimationFrame(this._cuadro); this._cuadro = null; }
  }

  pedir() {
    if (this._activa) this._cuadro ??= requestAnimationFrame((t) => this._tic(t));
  }

  _tic(ahora) {
    this._cuadro = null;
    const dt = Math.min(0.05, this._antes ? (ahora - this._antes) / 1000 : RELOJ);
    this._antes = ahora;
    this.alCuadro?.(dt); // el desplazamiento va en el mismo cuadro que el dibujo: no se despegan
    const sigue = this._mover(movimientoReducido() ? 10 : dt);
    this._dibujar();
    if (sigue || this.ocupado?.()) this.pedir();
    else this._antes = 0;
  }

  _mover(dt) {
    let sigue = false;
    let sombra = false;
    const vista = [this.rollo - 340, this.rollo + this.alto + 340];
    const quieto = movimientoReducido();
    for (const p of [...this.piezas.values()]) {
      const vuela = p === this.volando;
      const senalada = !vuela && !this.volando && p.id === this.senalada && p.presente;
      if (p.retraso > 0) { p.retraso -= dt; p.eje.visible = false; sigue = true; continue; }
      let mx = p.metaX; let my = p.metaY; let mz = -14; let me = p.metaEscala; let ritmo = 9;
      if (vuela) {
        mx = this.ancho / 2; mz = 420;
        me = Math.min(this.ancho * 0.5 / (p.pos?.ancho ?? 1), this.alto * 0.46 / (p.pos?.alto ?? 1));
        if (!p.pos) me = 190;
        my = -(this.rollo + this.alto / 2) - (p.pos ? p.pos.alto : 0.42) * me / 2;
        ritmo = 5.5;
      }
      const antes = [p.x, p.y, p.z, p.escala, p.giro, p.sube, p.calor];
      p.x = hacia(p.x, mx, ritmo, dt); p.y = hacia(p.y, my, ritmo, dt); p.z = hacia(p.z, mz, ritmo, dt);
      p.escala = hacia(p.escala, me, vuela ? 5.5 : 10, dt);
      p.sube = hacia(p.sube, senalada ? 12 : 0, 11, dt);
      p.gira = quieto ? 0 : hacia(p.gira, senalada ? 1.5 : vuela ? 1.1 : 0, 7, dt);
      p.giro += p.gira * dt;
      if (!senalada && !vuela) { // vuelve a su sitio por el camino corto
        p.giro -= Math.round(p.giro / TAU) * TAU;
        p.giro = hacia(p.giro, 0, 5, dt);
      }
      p.calor = hacia(p.calor, vuela ? 1.25 : Math.max(p.metaCalor, p.tibia), vuela ? 2.2 : 1.7, dt);
      const ahora = [p.x, p.y, p.z, p.escala * 40, p.giro * 60, p.sube, p.calor * 60];
      const movida = ahora.some((v, i) => Math.abs(v - antes[i] * [1, 1, 1, 40, 60, 1, 60][i]) > 0.02);
      p.eje.visible = p.escala > 1e-5 && -p.y > vista[0] && -p.y - 420 < vista[1];
      if (movida || senalada || vuela) { sigue = true; if (p.eje.visible) sombra = true; }
      if (!p.presente && p.escala < p.metaEscala + 1e-3 && !movida) { if (!p.malla) this.olvidar(p.id); continue; }
      if (!p.eje.visible) continue;
      const pos = p.pos;
      p.eje.position.set(p.x, p.y + p.sube, p.z);
      p.eje.rotation.set(-(pos?.recostada ?? 0) * (vuela ? 0 : 1), 0, 0);
      p.objeto.rotation.y = -(pos?.giro ?? 0.4) + p.giro;
      p.objeto.scale.setScalar(Math.max(p.escala, 1e-6));
      p.objeto.position.y = pos ? 0 : p.escala * 0.21;
      const calor = Math.max(0, p.calor);
      const m = p.objeto.material;
      m.emissiveIntensity = calor * (pos ? 0.75 : 0.5);
    }
    this.luz = hacia(this.luz, this.luzMeta, 5, dt);
    if (Math.abs(this.luz - this.luzMeta) > 0.004) sigue = true;
    const candil = this.raton && !this.volando ? 260 : 0;
    this.candil.intensity = hacia(this.candil.intensity, candil, 8, dt);
    if (this.raton) {
      const [x, y] = this.raton;
      const c = this.candil.position;
      const [cx, cy] = [c.x, c.y];
      c.x = hacia(c.x, x, 14, dt); c.y = hacia(c.y, -(this.rollo + y), 14, dt);
      if (Math.hypot(c.x - cx, c.y - cy) > 0.05) sigue = true;
    }
    if (Math.abs(this.candil.intensity - candil) > 0.6) sigue = true;
    if (sombra || this._rolloSombra !== this.rollo) { this.renderer.shadowMap.needsUpdate = true; this._rolloSombra = this.rollo; }
    return sigue;
  }

  _dibujar() {
    const { ancho: W, alto: H, camara } = this;
    const medio = -(this.rollo + H / 2);
    const sube = H * PICADO;
    camara.position.set(W / 2, medio + sube, LEJOS);
    camara.rotation.set(0, 0, 0);
    // Marco descentrado: el ojo está más alto pero el plano de las baldas no se deforma.
    const k = camara.near / LEJOS;
    camara.projectionMatrix.makePerspective(-W / 2 * k, W / 2 * k, (H / 2 - sube) * k, (-H / 2 - sube) * k, camara.near, camara.far);
    camara.projectionMatrixInverse.copy(camara.projectionMatrix).invert();
    this.pared.position.set(W / 2, medio, FONDO);
    this.pared.scale.set(W * 1.4, H * 1.6, 1);
    this.sol.position.set(W / 2 - 520, medio + 900, 1050);
    this.sol.target.position.set(W / 2, medio, 0);
    const s = this.sol.shadow.camera;
    Object.assign(s, { left: -W * 0.62, right: W * 0.62, top: H * 0.8, bottom: -H * 0.8, near: 200, far: 3000 });
    s.updateProjectionMatrix();
    this.sol.intensity = 1.7 * this.luz;
    this.escena.environmentIntensity = this.luz;
    this.materialLuz.opacity = this.luz;
    for (const p of this.piezas.values()) p.objeto.material.envMapIntensity = p === this.volando ? 1 : this.luz;
    this.pared.material.envMapIntensity = 0.25 * this.luz;
    this.materialBalda.envMapIntensity = 0.6 * this.luz;
    this.renderer.render(this.escena, camara);
  }

  dispose() {
    this.activar(false);
    for (const id of [...this.piezas.keys()]) this.olvidar(id);
    this.entorno.dispose();
    this.renderer.dispose();
  }
}
