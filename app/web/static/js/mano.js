// Forja — la mano (ADR 0047): lo que hay bajo el cursor en el visor, dicho con palabras y
// medidas, y lo que se ha señalado con un clic. También enseña sobre la pieza de verdad
// cómo quedaría un cambio. No toca el documento.
import * as THREE from "three";
import { cssVarColor } from "./viewer.js?v=20261208";
import { obtenerCaras, obtenerCarasTriangulos, obtenerDisenoDocumento, obtenerTopologia } from "./api.js?v=20261208";
import { aristaBajoCursor, claseDe, describir } from "./futuros-core.js?v=20261208";

const RADIO_ARISTA_PX = 9;
const UP = new THREE.Vector3(0, 1, 0);

export class Mano {
  /** `puede()`: ¿se puede señalar ahora? `alSenalar(sel | null)`: clic en la pieza o fuera. */
  constructor(entrada, { puede, alSenalar }) {
    this.entrada = entrada;
    this.viewer = entrada.viewer;
    this.puede = puede;
    this.alSenalar = alSenalar;
    this.lienzo = this.viewer.renderer.domElement;
    this.grupo = new THREE.Group();
    this.viewer.scene.add(this.grupo);
    this.sel = null;
    this.futuro = null;
    this.cartel = document.createElement("div");
    this.cartel.className = "fj-mano";
    this.cartel.hidden = true;
    entrada.contenedor.append(this.cartel);
    this._olvidar();

    this.lienzo.addEventListener("pointermove", (e) => {
      if (e.buttons || e.pointerType === "touch") return;
      this._raton = [e.clientX, e.clientY];
      this._cuadro ??= requestAnimationFrame(() => { this._cuadro = null; this._mirar(); });
    });
    this.lienzo.addEventListener("pointerleave", () => { this._raton = null; this._soltarCursor(); });
    this.lienzo.addEventListener("pointerdown", (e) => {
      this._baja = e.button === 0 ? [e.clientX, e.clientY] : null;
      this.cartel.hidden = true;
    });
    this.lienzo.addEventListener("pointerup", (e) => {
      const baja = this._baja;
      this._baja = null;
      if (!baja || Math.hypot(e.clientX - baja[0], e.clientY - baja[1]) > (e.pointerType === "touch" ? 10 : 4) || !this.puede()) return;
      void this._pulsar(e.clientX, e.clientY, e.pointerType === "touch" ? 2 : 1);
    });
  }

  _olvidar() {
    this.malla = this.viewer.mesh;
    this._topos = new Map();
    this._caras = null;
    this._diseno = null;
    this.unica = null;
    this._bajo = null;
    this.sel = null;
    this.quitarFuturo();
    this._limpiar();
  }

  /** ¿La malla sigue siendo la que se midió? Si no, se empieza de cero y devuelve false. */
  vigente() {
    if (this.malla === this.viewer.mesh) return true;
    this._olvidar();
    return false;
  }

  diseno() {
    this._diseno ??= obtenerDisenoDocumento(this.entrada.ficha.id).then((d) => { this.unica = d.pieces?.length === 1 ? d.pieces[0].name : null; return d; }).catch((error) => { this._diseno = null; throw error; });
    return this._diseno;
  }

  /** El nombre que entiende el servidor: el visor llama a su manera a una malla suelta. */
  async _pieza(nombre) {
    if (nombre && this.viewer.pieces.size > 1) return nombre;
    const { pieces } = await this.diseno();
    return pieces?.length === 1 ? pieces[0].name : nombre ?? null;
  }

  /** Caras y aristas de la pieza, con el triángulo de cada cara. `null` si no las tiene. */
  _topologia(nombre) {
    if (this.entrada.ficha.formato !== "step" || !nombre) return null;
    const guardada = this._topos.get(nombre);
    if (guardada) return guardada;
    const id = this.entrada.ficha.id;
    this._caras ??= Promise.all([obtenerCaras(id), obtenerCarasTriangulos(id)]);
    const caras = this._caras;
    const pedida = { lista: null, fallo: null };
    pedida.promesa = Promise.all([caras, obtenerTopologia(id, nombre)]).then(([[lista, triangulos], topo]) => {
      const porId = new Map(topo.caras.map((c, i) => [c.id, i]));
      const deCara = lista.map((c) => porId.get(c.id) ?? -1);
      pedida.lista = { ...topo, caraDe: (t) => topo.caras[deCara[triangulos[t]]] ?? null, triangulos: (cara) => {
        const i = topo.caras.indexOf(cara);
        const salida = [];
        for (let t = 0; t < triangulos.length; t++) if (deCara[triangulos[t]] === i) salida.push(t);
        return salida;
      } };
      return pedida.lista;
    }).catch((error) => { pedida.fallo = error; return null; });
    this._topos.set(nombre, pedida);
    return pedida;
  }

  _proyectar(p) {
    const v = new THREE.Vector3(...p).project(this.viewer.camera);
    const { width, height, left, top } = this._marco;
    return [left + (v.x + 1) / 2 * width, top + (1 - v.y) / 2 * height];
  }

  /** Lo que hay en esa posición de la pantalla: `{ pieza, punto, normal, topo?, cara?, arista? }`. */
  _bajoCursor(x, y, holgura = 1) {
    const golpe = this.viewer.raycastearMalla(x, y);
    if (!golpe) return null;
    const pieza = golpe.pieceName;
    const datos = { pieza, punto: golpe.punto, normal: golpe.normal, indice: golpe.indiceTriangulo };
    const topo = this._topologia(pieza)?.lista;
    const cara = topo?.caraDe(golpe.indiceTriangulo);
    if (!cara) return datos;
    this._marco = this.lienzo.getBoundingClientRect();
    const vecinas = [...cara.contorno, ...cara.huecos];
    const cerca = aristaBajoCursor(x, y, vecinas.map((i) => topo.aristas[i].puntos.map((p) => this._proyectar(p))), RADIO_ARISTA_PX * holgura);
    if (cerca >= 0) return { ...datos, topo, arista: topo.aristas[vecinas[cerca]] };
    return { ...datos, topo, cara };
  }

  _mirar() {
    if (!this._raton || this.futuro) return;
    if (!this.puede()) { this._soltarCursor(); return; }
    this.vigente();
    const [x, y] = this._raton;
    const bajo = this._bajoCursor(x, y);
    const quien = bajo?.arista ?? bajo?.cara ?? null;
    if (quien !== this._bajo) {
      this._bajo = quien;
      this._dibujar();
    }
    if (!quien) { this.cartel.hidden = true; return; }
    const { titulo, detalle } = describir({ ...bajo, caja: null });
    const nombre = document.createElement("strong");
    nombre.textContent = titulo;
    this.cartel.replaceChildren(nombre, ` ${detalle}`);
    const marco = this.entrada.contenedor.getBoundingClientRect();
    this.cartel.style.transform = `translate(${Math.min(x - marco.left + 16, marco.width - 230)}px, ${Math.min(y - marco.top + 20, marco.height - 40)}px)`;
    this.cartel.hidden = false;
  }

  _soltarCursor() {
    this.cartel.hidden = true;
    if (!this._bajo) return;
    this._bajo = null;
    this._dibujar();
  }

  async _pulsar(x, y, holgura) {
    this.vigente();
    const malla = this.malla;
    let bajo = this._bajoCursor(x, y, holgura);
    if (!bajo) { this.soltar(); this.alSenalar(null); return; }
    const pedida = this._topologia(bajo.pieza);
    if (pedida && !pedida.lista && !pedida.fallo) {
      this.alSenalar("mirando");
      await pedida.promesa;
      if (malla !== this.viewer.mesh) return;
      bajo = this._bajoCursor(x, y, holgura) ?? bajo;
    }
    if (pedida?.fallo?.status === 404) { this.alSenalar("sin-servidor"); return; }
    await this._elegir(bajo);
  }

  async _elegir(bajo) {
    const pieza = await this._pieza(bajo.pieza);
    if (!pieza) { this.alSenalar(null); return; }
    const caja = this.caja(bajo.pieza);
    const { pieces } = await this.diseno();
    // El servidor no aplica cambios a una pieza abierta o que se toca a sí misma: se dice antes.
    const sel = { ...bajo, pieza, caja, tocada: pieces?.find((p) => p.name === pieza)?.closed === false };
    if (sel.normal && claseDe(sel) !== "arista") sel.hondo = this._hondo(sel);
    this.sel = sel;
    this._bajo = null;
    this.cartel.hidden = true;
    this._dibujar();
    // La pieza entera deja de brillar: lo que importa es el sitio señalado.
    const material = this.viewer.pieces.get(bajo.pieza)?.mesh.material;
    if (material) material.emissiveIntensity = 0.06;
    this.viewer.render();
    this.alSenalar(sel);
  }

  /** Tras un cambio: lo que haya ahora donde se señaló antes. */
  async volverA(sel) {
    this.vigente();
    if (!sel?.normal) return false;
    if (sel.arista) return this._volverAArista(sel);
    const n = new THREE.Vector3(...sel.normal).normalize();
    const u = new THREE.Vector3(...(Math.abs(n.z) < 0.9 ? [0, 0, 1] : [1, 0, 0])).cross(n).normalize();
    const v = n.clone().cross(u);
    const objeto = this._objeto(sel.pieza);
    let golpe = null;
    // Justo ahí puede haber quedado un agujero: se busca la misma cara alrededor.
    for (const lejos of [0, 0.02, 0.05, 0.1, 0.18]) {
      for (let k = 0; k < (lejos ? 8 : 1) && !golpe; k++) {
        const desde = new THREE.Vector3(...sel.punto).addScaledVector(n, sel.caja.diagonal)
          .addScaledVector(u, Math.cos(k * Math.PI / 4) * lejos * sel.caja.diagonal).addScaledVector(v, Math.sin(k * Math.PI / 4) * lejos * sel.caja.diagonal);
        const g = new THREE.Raycaster(desde, n.clone().negate()).intersectObject(objeto, false)[0];
        if (g && g.face.normal.dot(n) > 0.999 && (lejos === 0 || Math.abs(g.distance - sel.caja.diagonal) < 0.05)) golpe = g;
      }
      if (golpe) break;
    }
    if (!golpe) return false;
    const indice = golpe.object.userData.triangleIds?.[golpe.faceIndex] ?? golpe.faceIndex;
    const malla = this.malla;
    const nombre = golpe.object.userData.pieceName ?? null;
    const topo = await this._topologia(nombre)?.promesa;
    if (malla !== this.viewer.mesh) return false;
    await this._elegir({ pieza: nombre, punto: golpe.point.toArray(), normal: golpe.face.normal.toArray(), indice, ...(topo ? { topo, cara: topo.caraDe(indice) } : {}) });
    return true;
  }

  /** Un agujero que cambia de tamaño o una arista redondeada: la más cercana de la misma forma. */
  async _volverAArista(sel) {
    const malla = this.malla;
    const nombre = this.viewer.pieces.has(sel.pieza) ? sel.pieza : null;
    const topo = await this._topologia(nombre)?.promesa;
    if (!topo || malla !== this.viewer.mesh) return false;
    let mejor = null;
    for (const a of topo.aristas) {
      if (a.huella.subtipo !== sel.arista.huella.subtipo) continue;
      const lejos = Math.min(...a.puntos.map((p) => Math.hypot(...p.map((c, i) => c - sel.punto[i]))));
      if (!mejor || lejos < mejor.lejos) mejor = { a, lejos };
    }
    if (!mejor || mejor.lejos > Math.max(3, sel.arista.huella.medida * 0.5)) return false;
    await this._elegir({ pieza: nombre, punto: sel.punto, normal: sel.normal, topo, arista: mejor.a });
    return true;
  }

  /** La malla de la pieza. Un STL llega sin nombre de pieza: es la única que hay. */
  _objeto(pieza) {
    const { pieces, mesh } = this.viewer;
    return (pieces.get(pieza) ?? (pieces.size === 1 ? pieces.values().next().value : null))?.mesh ?? mesh;
  }

  caja(pieza) {
    const { geometry } = this._objeto(pieza);
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox;
    const tam = max.clone().sub(min);
    return { min: min.toArray(), tam: tam.toArray(), diagonal: tam.length() };
  }

  /** Material que hay detrás de la cara: hasta dónde se puede meter. */
  _hondo({ pieza, punto, normal, caja }) {
    const n = new THREE.Vector3(...normal);
    const objeto = this._objeto(pieza);
    const lado = objeto.material.side;
    objeto.material.side = THREE.DoubleSide;
    const e = caja.diagonal * 1e-4;
    const golpe = new THREE.Raycaster(new THREE.Vector3(...punto).addScaledVector(n, -e), n.negate()).intersectObject(objeto, false)[0];
    objeto.material.side = lado;
    return golpe ? golpe.distance + e : null;
  }

  soltar() {
    this.sel = null;
    this._bajo = null;
    this.quitarFuturo();
    this._dibujar();
  }

  // ---------------- Lo que se resalta ----------------

  _limpiar() {
    for (const o of [...this.grupo.children]) { this.grupo.remove(o); o.geometry.dispose(); o.material.dispose(); }
  }

  _dibujar() {
    this._limpiar();
    const acento = cssVarColor("--fj-accent", "#e0813c");
    if (this.sel && !this.futuro) this._resaltar(this.sel, acento, 0.3, 1.5);
    if (this._bajo && this._bajo !== this.sel?.arista && this._bajo !== this.sel?.cara) {
      const topo = [...this._topos.values()].find((t) => t.lista?.aristas.includes(this._bajo) || t.lista?.caras.includes(this._bajo))?.lista;
      if (topo) this._resaltar({ topo, ...(this._bajo.puntos ? { arista: this._bajo } : { cara: this._bajo }) }, cssVarColor("--fj-ink-1", "#fafaf9"), 0.16, 1);
    }
    this.viewer.render();
  }

  _resaltar({ topo, cara, arista, punto, normal }, color, opacidad, grosor) {
    const basico = (extra) => new THREE.MeshBasicMaterial({ color, transparent: true, toneMapped: false, depthWrite: false, ...extra });
    if (cara) {
      const origen = this.viewer.mesh.geometry.getAttribute("position").array;
      const triangulos = topo.triangulos(cara);
      const posiciones = new Float32Array(triangulos.length * 9);
      triangulos.forEach((t, i) => posiciones.set(origen.subarray(t * 9, t * 9 + 9), i * 9));
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(posiciones, 3));
      this.grupo.add(new THREE.Mesh(g, basico({ opacity: opacidad, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })));
    }
    const lineas = arista ? [arista] : cara ? [...cara.contorno, ...cara.huecos].map((i) => topo.aristas[i]) : [];
    // Lo que tapa la pieza se insinúa; lo que se ve, va entero.
    for (const a of lineas) {
      const ancho = arista ? grosor * 2.2 : grosor;
      this._cinta(a.puntos, basico({ opacity: arista ? 0.35 : 0.12, depthTest: false }), ancho * 0.6);
      this._cinta(a.puntos, basico({ opacity: arista ? 1 : 0.85 }), ancho);
    }
    if (!cara && !arista && punto) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(this._px(punto) * 5, 20, 14), basico({ opacity: 0.95, depthTest: false }));
      m.position.set(...punto).addScaledVector(new THREE.Vector3(...normal), 0);
      this.grupo.add(m);
    }
  }

  /** Milímetros que ocupa un píxel a la altura de ese punto. */
  _px(p) {
    const { camera } = this.viewer;
    const alto = this.lienzo.clientHeight || 1;
    if (camera.isOrthographicCamera) return (camera.top - camera.bottom) / camera.zoom / alto;
    return 2 * Math.tan(camera.fov * Math.PI / 360) * camera.position.distanceTo(new THREE.Vector3(...p)) / alto;
  }

  /** Línea con grosor en pantalla (WebGL las pinta de un píxel): un tubo de seis lados. */
  _cinta(puntos, material, grosor) {
    const radio = this._px(puntos[Math.floor(puntos.length / 2)]) * grosor;
    const tramos = [];
    for (let i = 1; i < puntos.length; i++) {
      const a = new THREE.Vector3(...puntos[i - 1]); const b = new THREE.Vector3(...puntos[i]);
      const l = a.distanceTo(b);
      if (l < 1e-6) continue;
      const g = new THREE.CylinderGeometry(radio, radio, l, 6, 1, true);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, b.clone().sub(a).divideScalar(l)));
      g.translate(...a.add(b).multiplyScalar(0.5).toArray());
      tramos.push(g.toNonIndexed().getAttribute("position").array);
      g.dispose();
    }
    const total = new Float32Array(tramos.reduce((s, t) => s + t.length, 0));
    let n = 0;
    for (const t of tramos) { total.set(t, n); n += t.length; }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(total, 3));
    const m = new THREE.Mesh(g, material);
    m.renderOrder = 5;
    this.grupo.add(m);
  }

  // ---------------- Cómo quedaría ----------------

  /** Enseña `geometria` en el sitio de la pieza. */
  mostrarFuturo(pieza, geometria) {
    this.quitarFuturo(false);
    const real = this._objeto(pieza);
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true, metalness: real.material.metalness, roughness: real.material.roughness, side: THREE.DoubleSide,
    });
    const m = new THREE.Mesh(geometria, material);
    m.castShadow = m.receiveShadow = true;
    this.futuro = { malla: m, real, visible: real.visible };
    real.visible = false;
    this.viewer.scene.add(m);
    this.viewer.taller.sombraSucia();
    this.cartel.hidden = true;
    this._bajo = null;
    this._dibujar();
  }

  quitarFuturo(pintar = true) {
    if (!this.futuro) return;
    const { malla, real, visible } = this.futuro;
    this.futuro = null;
    this.viewer.scene.remove(malla);
    malla.material.dispose(); // la geometría es de la tarjeta
    real.visible = visible;
    this.viewer.taller.sombraSucia();
    if (pintar) this._dibujar();
  }

  colorDe(pieza) { return this._objeto(pieza).material.color; }
}
