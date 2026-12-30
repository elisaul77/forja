// Forja — esbozar (ADR 0052): se dibuja a mano alzada sobre una cara y Forja termina el trazo
// mientras se hace. Al soltar ya es un agujero, un cajeado o un poste, y Tab lo hace de verdad.
// Un toque sin arrastrar repite la última forma donde se toque, colocada donde se quería.
import * as THREE from "three";
import { lecturas, lecturasDeLinea, radioDe } from "./adivino-core.js?v=20261208";
import { costumbres } from "./costumbres.js?v=20261208";
import { alEspacio, alPlano, dentro, margen } from "./cara-core.js?v=20261208";
import { Fantasma } from "./fantasma.js?v=20261208";
import { Renglon } from "./renglon.js?v=20261208";
import { alcance, encajar, entender } from "./trazo-core.js?v=20261208";
import { cifra } from "./futuros-core.js?v=20261208";

const NOMBRES = { circulo: "Círculo", rect: "Rectángulo", ranura: "Ranura", hexagono: "Hexágono", linea: "Recta", poligono: "Contorno", curva: "Curva" };

export const nombreForma = (f) => (f.tipo === "rect" && f.w === f.h ? "Cuadrado" : NOMBRES[f.tipo]);
export const medidaForma = (f) => ({ circulo: () => `Ø ${cifra(f.d)}`, rect: () => `${cifra(f.w)} × ${cifra(f.h)}`, ranura: () => `${cifra(f.l)} × ${cifra(f.d)}`, hexagono: () => `${cifra(f.s)} entre caras` }[f.tipo]?.() ?? "");

export class Esbozo {
  constructor(entrada, { alCambiar }) {
    this.entrada = entrada;
    this.viewer = entrada.viewer;
    this.adivino = entrada.adivino;
    this.mano = entrada.mano;
    this.alCambiar = alCambiar;
    this.activo = false;
    this.ultima = null; // la última forma hecha: es la que se repite con un toque
    this.fantasma = new Fantasma(this.viewer, "esbozo");
    this.renglon = new Renglon(entrada.contenedor, { alAceptar() {}, alMover() {}, alDescartar: () => this.salir() });
    this.caras = new Map();
    this.lienzo = this.viewer.renderer.domElement;
    const oir = (tipo, fn) => entrada.contenedor.addEventListener(tipo, (e) => { if (this.activo && (this.trazo || this.tiron || e.target === this.lienzo)) fn(e); }, true);
    oir("pointerdown", (e) => this._baja(e));
    oir("pointermove", (e) => this._mueve(e));
    oir("pointerup", (e) => this._sube(e));
    oir("pointercancel", () => this._cancelar());
    entrada.contenedor.addEventListener("pointerleave", () => { if (this.activo && !this.trazo) this._sinSello(); });
    this._tecla = (e) => {
      if (e.key !== "Escape" || !this.activo || !entrada.contenedor.offsetParent || this.adivino.visible) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (this.trazo) this._cancelar(); else this.salir();
    };
    window.addEventListener("keydown", this._tecla, true);
    // Sin nada más que proponer se vuelve a invitar a dibujar.
    this.adivino.alAcabar = () => { if (this.activo && !this.trazo) this._invitar(); };
  }

  entrar() {
    if (this.activo) return;
    this.activo = true;
    this.viewer.esbozando = true;
    this.mano.soltar();
    this.viewer.selectPiece(null);
    this.entrada.contenedor.classList.add("fj-viewport--esbozo");
    if (document.activeElement?.tagName === "BUTTON") document.activeElement.blur();
    this.alCambiar(true);
    this.renglon.mostrar({ texto: "Dibuja sobre la pieza", razon: "un círculo, un rectángulo, una recta… Forja lo termina", soloLeer: true });
  }

  salir() {
    if (!this.activo) return;
    this._cancelar();
    this.activo = false;
    this.viewer.esbozando = false;
    this.entrada.contenedor.classList.remove("fj-viewport--esbozo");
    this.lienzo.style.cursor = "";
    this.fantasma.vaciar();
    this.renglon.ocultar();
    this.adivino.quitar();
    this.alCambiar(false);
  }

  _cara(golpe) {
    if (this.malla !== this.viewer.mesh) { this.malla = this.viewer.mesh; this.caras.clear(); this.hechos = new Map(); }
    if (!this.caras.has(golpe.indiceTriangulo)) {
      const cara = this.adivino.cara(golpe.indiceTriangulo);
      // Otro triángulo de la misma cara no se vuelve a medir.
      const igual = cara && [...this.caras.values()].find((c) => c && c.exterior.length === cara.exterior.length && Math.hypot(...c.origen.map((x, i) => x - cara.origen[i])) < 1e-3 && c.n.every((x, i) => Math.abs(x - cara.n[i]) < 1e-4));
      this.caras.set(golpe.indiceTriangulo, igual || cara);
    }
    return this.caras.get(golpe.indiceTriangulo);
  }

  _bajo(e) {
    if (this.adivino.ocupado || this.viewer.taller.tareas.has("vuelo")) return null;
    const golpe = this.viewer.raycastearMalla(e.clientX, e.clientY);
    const cara = golpe && this._cara(golpe);
    // Una cara muy de canto no se puede dibujar: el trazo se iría lejos con cada píxel.
    if (!cara) return null;
    const haciaOjo = this.viewer.camera.position.clone().sub(new THREE.Vector3(...golpe.punto)).normalize();
    if (this.viewer.camera.isOrthographicCamera) haciaOjo.set(...this.viewer.direccionHaciaCamara());
    if (haciaOjo.dot(new THREE.Vector3(...cara.n)) < 0.14) return null;
    return { cara, pieza: golpe.pieceName, punto: alPlano(cara, golpe.punto).slice(0, 2) };
  }

  _hechos(cara, pieza) {
    if (!this.hechos.has(cara)) this.hechos.set(cara, this.adivino.hechosEn(cara, pieza));
    return this.hechos.get(cara);
  }

  _encajar(forma, cara, pieza) {
    const tol = Math.max(this.fantasma.px(cara.origen) * 9, Math.min(cara.ancho, cara.alto) * 0.025);
    const hechas = this._hechos(cara, pieza).map((h) => ({ ...h.partes[0].forma, c: h.c }));
    return encajar(forma, cara, { tol, hechas, familiares: costumbres.familiares() });
  }

  // ---------------- La mano ----------------

  _baja(e) {
    if (e.button !== 0 || this.adivino.ocupado) return;
    const p = this.adivino.propuesta;
    if (p?.clase === "forma" && !p.fallo) {
      const { cara } = this.adivino.ctx;
      const q = this.adivino.enPlano(cara, e.clientX, e.clientY);
      const r = p.rasgos[0];
      const sobre = this._sobreBulto(e) || (q && Math.hypot(q[0] - r.c[0], q[1] - r.c[1]) < Math.max(radioDe(r), this.fantasma.px(alEspacio(cara, r.c)) * 14));
      if (sobre && r.partes.length === 1) { this._tirar(e, r, cara); return; }
    }
    const bajo = this._bajo(e);
    if (!bajo) return; // fuera de la pieza se gira la vista, como siempre
    e.stopImmediatePropagation();
    e.preventDefault();
    this.lienzo.setPointerCapture(e.pointerId);
    this.trazo = { ...bajo, puntos: [bajo.punto], x: e.clientX, y: e.clientY, largo: 0, id: e.pointerId };
    this.trazo.grueso = this.adivino.grueso(bajo.cara, bajo.pieza, bajo.punto) ?? 10;
    this._sinSello();
  }

  _mueve(e) {
    if (this.tiron) { e.stopImmediatePropagation(); this._alTirar(e); return; }
    if (!this.trazo) { if (!e.buttons) this._sellar(e); return; }
    e.stopImmediatePropagation();
    const t = this.trazo;
    for (const ev of e.getCoalescedEvents?.() ?? [e]) {
      const paso = Math.hypot(ev.clientX - t.x, ev.clientY - t.y);
      if (paso < 1.5) continue;
      const q = this.adivino.enPlano(t.cara, ev.clientX, ev.clientY);
      if (!q) continue;
      t.puntos.push(q); t.largo += paso; t.x = ev.clientX; t.y = ev.clientY;
    }
    this._cuadro ??= requestAnimationFrame(() => { this._cuadro = null; if (this.trazo) this._leer(); });
  }

  /** Mientras se dibuja: lo que parece, ya terminado, bajo la tinta. */
  _leer() {
    const t = this.trazo;
    if (t.largo > 8 && this.adivino.visible) this.adivino.quitar();
    t.lectura = t.largo > 26 ? entender(t.puntos) : null;
    if (t.lectura?.forma.tipo === "linea") t.lectura.encajada = null;
    else if (t.lectura) t.lectura.encajada = this._encajar(t.lectura.forma, t.cara, t.pieza);
    const buena = t.lectura?.encajada;
    const p = buena && this._lecturas(buena.forma, t)[0];
    this.fantasma.mostrar({ cara: t.cara, rasgos: p ? p.rasgos : [], guias: buena?.guias ?? [], trazo: t.puntos, pasante: t.grueso, firme: true, entrar: false });
    const f = buena?.forma ?? t.lectura?.forma;
    this.renglon.mostrar({ texto: f ? nombreForma(f) : "…", medida: f ? medidaForma(f) : "", razon: buena?.razones.join(", ") ?? "", soloLeer: true, lugar: p ? this.fantasma.enPantalla() : null });
  }

  _lecturas(forma, { cara, grueso }) {
    const lista = lecturas(forma, cara, grueso).map((p) => ({ ...p, peso: p.peso * costumbres.peso("esbozo", p.id) }));
    return lista.sort((a, b) => b.peso - a.peso);
  }

  _sube(e) {
    if (this.tiron) { e.stopImmediatePropagation(); this._soltarTiron(); return; }
    const t = this.trazo;
    if (!t) return;
    e.stopImmediatePropagation();
    cancelAnimationFrame(this._cuadro); this._cuadro = null;
    this.trazo = null;
    this.fantasma.vaciar();
    if (t.largo < 6) { this._toque(t); return; }
    const lectura = entender(t.puntos);
    if (!lectura) { this.renglon.mostrar({ texto: "No lo he entendido", razon: "prueba con un círculo, un rectángulo, una ranura o una recta", soloLeer: true }); return; }
    const propuestas = lectura.forma.tipo === "linea" ? lecturasDeLinea(lectura.forma, t.cara, t.grueso) : this._lecturas(this._encajar(lectura.forma, t.cara, t.pieza).forma, t);
    void this._ofrecer(t, propuestas);
  }

  /** Un toque sin arrastrar: la última forma, aquí. */
  _toque(t) {
    if (!this.ultima) { this.renglon.mostrar({ texto: "Dibuja sin levantar", razon: "aprieta, traza la forma y suelta", soloLeer: true }); return; }
    void this._ofrecer(t, [{ id: "otra", clase: "forma", texto: "Otro igual", razon: "", peso: 1, rasgos: [this._enSitio(t)] }]);
  }

  _enSitio({ cara, pieza, punto }) {
    const { partes } = this.ultima;
    const { forma } = this._encajar({ ...partes[0].forma, c: punto }, cara, pieza);
    return { ...this.ultima, c: forma.c };
  }

  async _ofrecer(t, propuestas) {
    this.renglon.ocultar();
    const pieza = await this.mano._pieza(t.pieza);
    if (!pieza || !this.activo) return;
    this.adivino.alDescartar = () => { if (this.activo) this._invitar(); };
    this.adivino.ofrecer({ cara: t.cara, pieza, grueso: t.grueso, topo: null, ultimo: null, hechos: [], antes: "esbozo", gastadas: new Set() }, propuestas);
  }

  _invitar() { this.renglon.mostrar({ texto: this.ultima ? "Dibuja, o toca para repetir" : "Dibuja sobre la pieza", medida: this.ultima ? medidaForma(this.ultima.partes[0].forma) : "", soloLeer: true, lugar: null }); }

  /** Lo que se acaba de hacer: con un toque se repite. */
  hecho(p) {
    if (p.clase === "forma") { this.ultima = p.rasgos[0]; costumbres.anotar("esbozo", p.id, true); }
  }

  /** La última forma sigue al cursor, ya colocada donde se quedaría. */
  _sellar(e) {
    this._raton = e;
    this._mirando ??= requestAnimationFrame(() => {
      this._mirando = null;
      if (!this.activo || this.trazo || this.tiron) return;
      const libre = !this.adivino.visible && !this.adivino.ocupado;
      const bajo = this._bajo(this._raton);
      const p = this.adivino.propuesta;
      const tirable = p?.clase === "forma" && this._sobreBulto(this._raton);
      this.lienzo.style.cursor = tirable ? "ns-resize" : bajo ? "crosshair" : "";
      if (!libre) return;
      if (!bajo) { this._sinSello(); return; }
      if (!this.ultima) {
        if (this._marcada === bajo.cara) return;
        this._marcada = bajo.cara;
        this.fantasma.mostrar({ cara: bajo.cara, aristas: bajo.cara.lazos.map((l) => [...l, l[0]].map((q) => alEspacio(bajo.cara, q, 0.02))), firme: true, entrar: false });
        return;
      }
      const r = this._enSitio(bajo);
      const cabe = dentro(bajo.cara, r.c) && margen(bajo.cara, r.c) > alcance(r.partes[0].forma) * 0.5;
      this._sello = true;
      const { guias, razones } = this._encajar({ ...r.partes[0].forma, c: bajo.punto }, bajo.cara, bajo.pieza);
      this.fantasma.mostrar({ cara: bajo.cara, rasgos: cabe ? [r] : [], guias, pasante: this.adivino.grueso(bajo.cara, bajo.pieza, r.c, radioDe(r)) ?? 10, firme: true, entrar: false });
      if (cabe) this.renglon.mostrar({ texto: "Toca para ponerlo", medida: medidaForma(r.partes[0].forma), razon: razones.join(", "), soloLeer: true, lugar: this.fantasma.enPantalla() });
    });
  }

  _sinSello() {
    this._marcada = null;
    this.fantasma.vaciar();
    if (this._sello) { this._sello = false; this._invitar(); }
  }

  _cancelar() {
    cancelAnimationFrame(this._cuadro); this._cuadro = null;
    this.trazo = null;
    if (this.tiron) this._soltarTiron();
    this.fantasma.vaciar();
    if (this.activo) this._invitar();
  }

  // ---------------- Tirar de la forma: hacia fuera es un bulto, hacia dentro un hueco ----------------

  _sobreBulto(e) {
    const { x, y } = this.viewer._ndc(e.clientX, e.clientY);
    const rayo = new THREE.Raycaster();
    rayo.setFromCamera(new THREE.Vector2(x, y), this.viewer.camera);
    return rayo.intersectObject(this.adivino.fantasma.grupo, true).length > 0;
  }

  _tirar(e, r, cara) {
    e.stopImmediatePropagation();
    e.preventDefault();
    this.lienzo.setPointerCapture(e.pointerId);
    const parte = r.partes[0];
    const grueso = this.adivino.ctx.grueso ?? 10;
    // Cuántos píxeles son un milímetro a lo largo de la normal, y hacia dónde van en pantalla.
    const a = this._enPixeles(alEspacio(cara, r.c)); const b = this._enPixeles(alEspacio(cara, r.c, 10));
    let eje = [(b[0] - a[0]) / 10, (b[1] - a[1]) / 10];
    if (Math.hypot(...eje) < 0.35) eje = [0, -1 / Math.max(this.fantasma.px(alEspacio(cara, r.c)), 1e-6)]; // de frente: arriba es hacia fuera
    this.tiron = { r, eje, x: e.clientX, y: e.clientY, z: parte.modo === "poner" ? parte.hondo : -(parte.hondo ?? grueso), grueso, movido: false };
    this.lienzo.style.cursor = "ns-resize";
  }

  _enPixeles(p) {
    const v = new THREE.Vector3(...p).project(this.viewer.camera);
    return [(v.x + 1) / 2 * this.lienzo.clientWidth, (1 - v.y) / 2 * this.lienzo.clientHeight];
  }

  _alTirar(e) {
    const { r, eje, x, y, z, grueso } = this.tiron;
    const [dx, dy] = [e.clientX - x, e.clientY - y];
    if (Math.hypot(dx, dy) < 4 && !this.tiron.movido) return;
    this.tiron.movido = true;
    const mm = z + (dx * eje[0] + dy * eje[1]) / (eje[0] ** 2 + eje[1] ** 2);
    const paso = Math.abs(mm) < 4 ? 0.2 : Math.abs(mm) < 30 ? 0.5 : 1;
    const hondo = Math.max(paso, Math.round(Math.abs(mm) / paso) * paso);
    const redondo = r.partes[0].forma.tipo === "circulo";
    const pasa = mm < 0 && hondo > grueso - Math.max(0.6, grueso * 0.06);
    const nuevo = { ...r, que: mm > 0 ? (redondo ? "poste" : "bloque") : redondo ? "agujero" : r.partes[0].forma.tipo === "ranura" ? "ranura" : "cajeado",
      partes: [{ ...r.partes[0], modo: mm > 0 ? "poner" : "quitar", hondo: pasa ? null : Number(hondo.toFixed(2)) }] };
    const p = this.adivino.propuesta;
    p.id = mm > 0 ? "levantar" : pasa ? "pasante" : "hundir";
    p.texto = mm > 0 ? (redondo ? "Poste" : "Bloque") : pasa ? "De lado a lado" : redondo ? "Agujero con fondo" : "Cajeado";
    this.adivino.cambiar(nuevo);
  }

  dispose() { this.salir(); window.removeEventListener("keydown", this._tecla, true); this.renglon.dispose(); this.fantasma.dispose(); }

  _soltarTiron() { this.tiron = null; this.lienzo.style.cursor = ""; }
}
