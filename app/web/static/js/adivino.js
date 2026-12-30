// Forja — el adivino (ADR 0052): después de cada cambio enseña sobre la pieza el siguiente, como el
// texto en gris de un editor de código. Tab lo hace. Lo que enseña se ha ensayado antes en el
// servidor siempre que cabe en un ensayo; si no sale, se pasa a la siguiente sin decir nada.
import * as THREE from "three";
import { ensayarCambio, esCancelacion } from "./api.js?v=20261208";
import {
  aMedias, conNumeros, gemelas, medidaDe, operacionesDe, proponer, radioDe, rasgo, rasgoDe,
} from "./adivino-core.js?v=20261208";
import { alEspacio, alPlano, buscarCara, caraPlana, carasGrandes, dentro } from "./cara-core.js?v=20261208";
import { costumbres } from "./costumbres.js?v=20261208";
import { Fantasma } from "./fantasma.js?v=20261208";
import { forjar } from "./forjar.js?v=20261208";
import { leerEnsayo } from "./futuros-core.js?v=20261208";
import { geometriaDe } from "./minis.js?v=20261208";
import { ideas } from "./ysi-core.js?v=20261208";
import { Renglon } from "./renglon.js?v=20261208";
import { cssVarColor } from "./viewer.js?v=20261208";

const MAX_ENSAYO = 4;  // operaciones que admite un ensayo
const MINIMO = 0.4;    // por debajo no se propone: una mala idea estorba más que ninguna

export class Adivino {
  constructor({ tabs, entrada, mano, avisar }) {
    Object.assign(this, { tabs, entrada, mano, avisar, viewer: entrada.viewer });
    this.fantasma = new Fantasma(this.viewer, "adivino");
    this.renglon = new Renglon(entrada.contenedor, {
      alAceptar: () => void this.aceptar(),
      alMover: (paso) => this.mover(paso),
      alDescartar: () => this.descartar(),
      admiteNumeros: () => this.propuesta?.clase === "forma" && this.propuesta.rasgos[0].partes.length === 1,
      alTeclear: (texto) => this.teclear(texto),
    });
    this.ctx = null;
    this.propuestas = [];
    this.i = 0;
    this.ocupado = false;
    this.viewer.controls.addEventListener("change", () => this._alGirar());
    // Tocar una de las copias que se proponen es quedarse solo con esa.
    entrada.contenedor.addEventListener("pointerdown", (e) => this._tocar(e), true);
  }

  get propuesta() { return this.propuestas[this.i] ?? null; }
  get visible() { return this.renglon.visible; }
  get apagado() { return Boolean(costumbres.h.apagado); }

  // ---------------- Leer la pieza ----------------

  /** La cara plana bajo un triángulo de la malla del documento. */
  cara(indice) { return caraPlana(this.viewer.mesh.geometry.getAttribute("position").array, indice); }

  _rayo(pieza, desde, hacia) {
    const objeto = this.mano._objeto(pieza);
    const lado = objeto.material.side;
    objeto.material.side = THREE.DoubleSide;
    const golpe = new THREE.Raycaster(new THREE.Vector3(...desde), new THREE.Vector3(...hacia)).intersectObject(objeto, false)[0] ?? null;
    objeto.material.side = lado;
    return golpe && { punto: golpe.point.toArray(), indice: golpe.object.userData.triangleIds?.[golpe.faceIndex] ?? golpe.faceIndex };
  }

  /** Material que hay debajo de la cara junto a ese punto. */
  grueso(cara, pieza, p = [0, 0], radio = 0) {
    const abajo = cara.n.map((x) => -x);
    let mayor = null;
    for (let k = 0; k < 8; k++) {
      const q = [p[0] + Math.cos(k * Math.PI / 4) * (radio + 0.7), p[1] + Math.sin(k * Math.PI / 4) * (radio + 0.7)];
      if (!dentro(cara, q)) continue;
      const golpe = this._rayo(pieza, alEspacio(cara, q, -0.02), abajo);
      if (golpe) mayor = Math.max(mayor ?? 0, -alPlano(cara, golpe.punto)[2]);
    }
    return mayor;
  }

  /** Lo que hay en los círculos de la cara: agujeros (pasantes, con fondo, con cabeza) y postes. */
  hechosEn(cara, pieza) {
    const alto = this.mano.caja(pieza).diagonal;
    const abajo = cara.n.map((x) => -x);
    const altura = (p) => { const g = this._rayo(pieza, alEspacio(cara, p, alto), abajo); return g && { ...g, z: alPlano(cara, g.punto)[2] }; };
    return cara.circulos.slice(0, 40).map(({ c, d }) => {
      const canto = altura([c[0] + d * 0.42, c[1]]);
      const medio = altura(c);
      const forma = { tipo: "circulo", c, d: Math.round(d * 1000) / 1000 };
      if (canto && canto.z > 0.05) return rasgo("poste", forma, "poner", Math.round(canto.z * 100) / 100);
      const hondo = (g) => (g ? Math.round(-g.z * 100) / 100 : null);
      if (hondo(canto) === hondo(medio)) return rasgo("agujero", forma, "quitar", hondo(medio));
      // Escalonado: en el suelo de la boca hay otro agujero más estrecho.
      const dentroDe = canto && this.cara(canto.indice)?.circulos[0];
      if (!dentroDe) return rasgo("agujero", forma, "quitar", hondo(medio));
      return { que: "tornillo", c: [...c], partes: [
        { forma: { tipo: "circulo", c: [0, 0], d: Math.round(dentroDe.d * 1000) / 1000 }, modo: "quitar", hondo: hondo(medio) },
        { forma: { ...forma, c: [0, 0] }, modo: "quitar", hondo: hondo(canto) }] };
    });
  }

  // ---------------- Pensar ----------------

  /**
   * Se acaba de hacer algo sobre una cara (`cara` es la de antes; aquí se busca la de ahora).
   * `rasgos`: lo hecho, si es de los que se repiten; `huellas` y `kind` si fueron aristas.
   */
  async tras({ cara, pieza, rasgos = null, juntos = null, operaciones = [], antes, gastadas = new Set() }) {
    if (this.apagado) return;
    this.mano.vigente(); // la pieza es nueva: lo medido en la de antes se olvida
    this.malla = this.viewer.mesh;
    const malla = this.malla;
    const t = cara ? buscarCara(this.viewer.mesh.geometry.getAttribute("position").array, cara) : -1;
    const nueva = t >= 0 ? this.cara(t) : null;
    let ctx = null;
    const pedir = this.mano._topologia(this.viewer.pieces.has(pieza) ? pieza : null);
    if (nueva) {
      const hechos = this._casar(nueva, pieza, rasgos, juntos);
      const ultimo = hechos.at(-1) ?? null;
      const grueso = this.grueso(nueva, pieza, ultimo?.c, ultimo ? radioDe(ultimo) : 0);
      ctx = { cara: nueva, pieza, grueso, ultimo, hechos, antes, gastadas, topo: null };
      // Repetir no necesita las aristas: se enseña ya. Lo demás llega cuando el servidor las diga.
      if ((ultimo || antes === "nueva") && this.ofrecer(ctx, this._pensar(ctx)) && this.propuesta.clase === "repetir") pedir?.promesa.then((topo) => { if (this.ctx === ctx && topo) this._ampliar(ctx, topo); });
      if (this.ctx === ctx && this.visible) return;
    }
    const topo = await pedir?.promesa;
    if (malla !== this.viewer.mesh || this.ocupado || (this.visible && this.ctx !== ctx) || !topo) return;
    ctx = { ...(ctx ?? { cara: nueva, pieza, ultimo: null, hechos: [], antes, gastadas, grueso: null }), topo };
    const op = operaciones[0];
    const lista = ["fillet", "chamfer"].includes(op?.kind) ? gemelas(operaciones.flatMap((o) => o.huellas ?? []), topo, op.kind, op.valor_mm).filter((p) => !gastadas.has(p.id)) : [];
    this.ofrecer(ctx, [...lista, ...(nueva ? this._pensar(ctx) : [])]);
  }

  /** Los rasgos hechos, puestos en la cara de ahora, con los iguales que ya hubiera. */
  _casar(cara, pieza, rasgos, juntos) {
    if (!rasgos?.length) return [];
    const lista = [...(juntos ?? []), ...rasgos];
    if (juntos) return lista;
    const ultimo = rasgos.at(-1);
    const r = radioDe(ultimo);
    const iguales = this.hechosEn(cara, pieza).filter((h) => h.partes.at(-1).modo === ultimo.partes[0].modo && Math.abs(radioDe(h) - r) < 0.03 && lista.every((x) => Math.hypot(x.c[0] - h.c[0], x.c[1] - h.c[1]) > 0.05));
    return [...iguales, ...lista];
  }

  _pensar(ctx) {
    return proponer({ ...ctx, medida: costumbres.familiares().d.find((d) => d >= 2 && d <= 7), peso: (id) => costumbres.peso(ctx.antes, id) }).filter((p) => p.peso >= MINIMO && !ctx.gastadas.has(p.id)).slice(0, 7);
  }

  _ampliar(ctx, topo) {
    ctx.topo = topo;
    const ya = new Set(this.propuestas.map((p) => p.id));
    this.propuestas.push(...this._pensar(ctx).filter((p) => !ya.has(p.id)));
    this._escribir();
  }

  /** La cara plana más grande que mira hacia arriba (o la mayor, si ninguna lo hace). */
  caraDeArriba() {
    const posiciones = this.viewer.mesh.geometry.getAttribute("position").array;
    const caras = carasGrandes(posiciones, 10, 200000).map(({ t }) => caraPlana(posiciones, t)).filter(Boolean);
    return caras.filter((c) => c.n[2] > 0.99).sort((a, b) => b.ancho * b.alto - a.ancho * a.alto || b.origen[2] - a.origen[2])[0] ?? caras[0] ?? null;
  }

  /** Una pieza recién nacida en la hoja en blanco. */
  async alNacer() {
    const pieza = await this.mano._pieza(null);
    const cara = this.caraDeArriba();
    if (pieza && cara) await this.tras({ cara, pieza, antes: "nueva" });
  }

  /** En qué más podría convertirse la pieza (ysi-core), medida desde su cara de arriba. */
  ideas({ pieza, caja, topo }) {
    const posiciones = this.viewer.mesh.geometry.getAttribute("position").array;
    const rangos = this.viewer.pieces.size > 1 ? this.viewer.pieces.get(pieza)?.rangos : null;
    const suyo = (t) => !rangos || rangos.some(([a, n]) => t >= a && t < a + n);
    const caras = carasGrandes(posiciones, 40, 200000).filter(({ t }) => suyo(t)).map(({ t }) => caraPlana(posiciones, t)).filter(Boolean);
    const area = (c) => c.ancho * c.alto;
    const cara = caras.filter((c) => c.n[2] > 0.99).sort((a, b) => area(b) - area(a))[0] ?? caras.sort((a, b) => area(b) - area(a))[0];
    if (!cara) return [];
    const grueso = this.grueso(cara, pieza, [cara.exterior[0][0] * 0.8, cara.exterior[0][1] * 0.8]) ?? this.grueso(cara, pieza);
    const base = caras.find((c) => c.n.every((x, i) => Math.abs(x + cara.n[i]) < 0.01)) ?? null;
    return ideas({ pieza, cara, base, topo, caja, grueso, medida: costumbres.familiares().d[0] ?? null });
  }

  /** Al abrir una pieza: si algo parece a medias (tres agujeros de cuatro), se ofrece acabarlo. */
  mirarPieza() {
    if (this.apagado || this.visible || this.ocupado || this.viewer.pieces.size > 1 || !this.viewer.mesh) return;
    this.malla = this.viewer.mesh;
    const posiciones = this.viewer.mesh.geometry.getAttribute("position").array;
    const pieza = this.viewer.pieces.keys().next().value ?? null;
    for (const { t } of carasGrandes(posiciones)) {
      const cara = caraPlana(posiciones, t);
      if (!cara || cara.circulos.length < 2) continue;
      const falta = aMedias(cara, this.hechosEn(cara, pieza));
      if (!falta) continue;
      void this.mano._pieza(pieza).then((nombre) => {
        if (!nombre || this.visible || this.malla !== this.viewer.mesh) return;
        this.ofrecer({ cara, pieza: nombre, topo: null, ultimo: falta.ultimo, hechos: falta.hechos, antes: "abrir", gastadas: new Set(), grueso: this.grueso(cara, pieza, falta.ultimo.c, radioDe(falta.ultimo)) }, [{ ...falta, razon: "parece que falta" }]);
      });
      return;
    }
  }

  // ---------------- Enseñar ----------------

  /** Enseña `propuestas` para ese contexto. Devuelve si había algo que enseñar. */
  ofrecer(ctx, propuestas) {
    this.quitar();
    if (!propuestas.length) return false;
    this.ctx = ctx;
    this.malla = this.viewer.mesh;
    this.propuestas = propuestas;
    this.i = 0;
    this._ensenar();
    return true;
  }

  _ensenar({ entrar = true } = {}) {
    const p = this.propuesta;
    if (!p) { this.quitar(); return; }
    const { cara, grueso } = this.ctx;
    this.fantasma.mostrar({ cara, rasgos: p.rasgos ?? [], aristas: (p.aristas ?? []).map((a) => a.puntos), pasante: grueso ?? 10, entrar });
    this._escribir();
    this._probar();
  }

  _escribir() {
    const p = this.propuesta;
    if (!p) return;
    const medida = p.clase === "forma" ? medidaDe(p.rasgos[0]) : "";
    this.renglon.mostrar({ texto: p.texto, medida, razon: p.razon, i: this.i, n: this.propuestas.length, lugar: this.fantasma.enPantalla() });
  }

  operaciones(p = this.propuesta) {
    if (p.operaciones) return p.operaciones(this.ctx.pieza);
    return operacionesDe(p.rasgos, this.ctx.cara, this.ctx.pieza, this.mano.caja(this.ctx.pieza).diagonal + 2);
  }

  /** Ensaya en el servidor lo que se está enseñando: si no sale, no se ofrece. */
  _probar() {
    this._ensayo?.abort();
    clearTimeout(this._espera);
    const p = this.propuesta;
    if (p.probada) return;
    const control = (this._ensayo = new AbortController());
    this._espera = setTimeout(async () => {
      const ops = this.operaciones(p);
      try {
        const { revision } = await this.mano.diseno();
        const datos = leerEnsayo(await ensayarCambio(this.entrada.ficha.id, revision, ops.slice(0, MAX_ENSAYO), control.signal));
        if (control.signal.aborted || !this.propuestas.includes(p)) return;
        p.probada = true;
        const tope = datos.cabecera.tope;
        if (tope !== null && p.conValor) {
          // No cabe entero: se ofrece lo que sí cabe, si aún se parece a lo pedido.
          if (Math.abs(tope) < p.valor * 0.4) { this._tirar(p); return; }
          this.propuestas[this.propuestas.indexOf(p)] = Object.assign(p.conValor(Math.abs(tope)), { probada: true });
          this._escribir();
          return;
        }
        if (ops.length <= MAX_ENSAYO) p.geometria = geometriaDe(datos, this.mano.colorDe(this.ctx.pieza), new THREE.Color(cssVarColor("--fj-accent", "#e0813c")));
      } catch (error) {
        if (error.name === "AbortError" || control.signal.aborted) return;
        if (error.status === 422) this._tirar(p, error);
      }
    }, 90);
  }

  /** Esa no sale: se quita de la lista. Si la había dibujado la persona, se le dice por qué. */
  _tirar(p, error = null) {
    const k = this.propuestas.indexOf(p);
    if (k < 0) return;
    if (p.clase === "forma" || p.clase === "corte") { p.fallo = error?.detalle ?? error?.message ?? "No sale"; if (this.propuesta === p) this.renglon.mostrar({ texto: p.fallo, i: this.i, n: this.propuestas.length }); return; }
    this.propuestas.splice(k, 1);
    if (k < this.i) this.i -= 1;
    if (!this.propuestas.length) this.quitar(); else if (k === this.i) { this.i %= this.propuestas.length; this._ensenar(); } else this._escribir();
  }

  mover(paso) {
    if (this.ocupado || this.propuestas.length < 2) return;
    this.i = (this.i + paso + this.propuestas.length) % this.propuestas.length;
    this._ensenar();
  }

  /** Números tecleados: la medida de lo dibujado. Vacío vuelve a la de antes. */
  teclear(texto) {
    const p = this.propuesta;
    p.original ??= p.rasgos[0];
    const r = texto ? conNumeros(p.original, texto) : p.original;
    if (r) this.cambiar(r);
  }

  /** Cambia el rasgo dibujado (al teclear o al tirar de él). */
  cambiar(r) {
    const p = this.propuesta;
    Object.assign(p, { rasgos: [r], probada: false, geometria: null, fallo: null, tocada: true });
    this._ensenar({ entrar: false });
  }

  descartar() {
    if (this.propuesta && this.propuesta.clase !== "forma") costumbres.anotar(this.ctx.antes, this.propuestas[0].id, false);
    this.quitar();
    this.alDescartar?.();
  }

  quitar() {
    this._ensayo?.abort();
    clearTimeout(this._espera);
    for (const p of this.propuestas) p.geometria?.dispose();
    this.propuestas = [];
    this.ctx = null;
    this.i = 0;
    this.fantasma.vaciar();
    this.renglon.ocultar();
  }

  _alGirar() {
    if (!this.visible || this._cuadro) return;
    this._cuadro = requestAnimationFrame(() => { this._cuadro = null; if (this.visible) this.renglon.situar(this.fantasma.enPantalla()); });
  }

  /** Punto del plano de la cara bajo el cursor. */
  enPlano(cara, x, y) {
    const { x: nx, y: ny } = this.viewer._ndc(x, y);
    const rayo = new THREE.Raycaster();
    rayo.setFromCamera(new THREE.Vector2(nx, ny), this.viewer.camera);
    const p = rayo.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(...cara.n), new THREE.Vector3(...cara.origen)), new THREE.Vector3());
    return p ? alPlano(cara, p.toArray()).slice(0, 2) : null;
  }

  _tocar(e) {
    const p = this.propuesta;
    if (e.button !== 0 || !this.visible || this.ocupado || p?.clase !== "repetir" || e.target !== this.viewer.renderer.domElement) return;
    const q = this.enPlano(this.ctx.cara, e.clientX, e.clientY);
    const tocado = q && p.rasgos.find((r) => Math.hypot(q[0] - r.c[0], q[1] - r.c[1]) < radioDe(r) * 1.15);
    if (!tocado) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    void this.aceptar(p.rasgos.length > 1 ? tocado : null);
  }

  // ---------------- Hacerlo ----------------

  /** Hace lo que se enseña. `solo`: nada más que ese de los que se proponían. */
  async aceptar(solo = null) {
    const p = this.propuesta;
    if (!p || this.ocupado || p.fallo) return;
    if (this.malla !== this.viewer.mesh) { this.quitar(); return; }
    const { ctx } = this;
    const elegida = solo ? { ...p, texto: "Otro igual", rasgos: [solo], geometria: null } : p;
    const operaciones = this.operaciones(elegida);
    this.ocupado = true;
    this._ensayo?.abort();
    const { geometria } = elegida;
    if (geometria) { this.fantasma.vaciar(false); this.mano.mostrarFuturo(ctx.pieza, geometria); } else this.fantasma.mostrar({ cara: ctx.cara, rasgos: elegida.rasgos ?? [], aristas: (elegida.aristas ?? []).map((a) => a.puntos), pasante: ctx.grueso ?? 10, firme: true, entrar: false });
    this.renglon.mostrar({ texto: "Forjando…", ocupado: true, lugar: this.renglon.lugar });
    this.antesDeAplicar?.();
    let hecho = false;
    try {
      await forjar(this.tabs, this.entrada, { operaciones, resumen: elegida.texto, diseno: await this.mano.diseno() });
      hecho = true;
    } catch (error) {
      this.mano.quitarFuturo();
      this.avisar(esCancelacion(error) ? error.message : `No se pudo: ${error.detalle ?? error.message}`, !esCancelacion(error));
    } finally { this.ocupado = false; }
    if (!hecho) { if (this.malla === this.viewer.mesh && this.propuesta === p) this._ensenar({ entrar: false }); else this.quitar(); return; }
    if (p.clase !== "forma" && p.clase !== "corte") costumbres.anotar(ctx.antes, p.id, true);
    this._aprender(elegida);
    this.quitar();
    this.alAplicar?.(elegida, ctx);
    await this._seguir(ctx, elegida, operaciones);
    if (!this.visible) this.alAcabar?.();
  }

  dispose() { this.quitar(); this.renglon.dispose(); this.fantasma.dispose(); }

  _aprender(p) {
    if (p.clase !== "forma") return;
    const { forma } = p.rasgos[0].partes[0];
    if (forma.tipo === "circulo") costumbres.usar("d", forma.d);
    if (forma.tipo === "hexagono") costumbres.usar("s", forma.s);
    if (forma.tipo === "ranura") costumbres.usar("l", forma.d);
  }

  /** Lo que viene después de haber aceptado `p`. */
  async _seguir(ctx, p, operaciones) {
    const gastadas = new Set([...ctx.gastadas, p.id]);
    const base = { cara: ctx.cara, pieza: ctx.pieza, operaciones };
    if (p.id === "primeros") await this.tras({ ...base, rasgos: p.rasgos, antes: "repetir", gastadas });
    else if (p.clase === "forma") await this.tras({ ...base, rasgos: p.rasgos, antes: p.rasgos[0].que });
    else if (p.clase === "repetir") await this.tras({ ...base, rasgos: p.rasgos, juntos: ctx.hechos, antes: "repetir", gastadas });
    else if (p.clase === "rematar") {
      // Cada taladro lleva ahora también su cabeza (o su inserto): así se repite entero.
      const hechos = ctx.hechos.map((h) => ({ ...h, que: p.id === "cabeza" ? "tornillo" : h.que, partes: [...h.partes, ...(p.rasgos.find((r) => r.c[0] === h.c[0] && r.c[1] === h.c[1])?.partes ?? [])] }));
      await this.tras({ ...base, rasgos: hechos, juntos: [], antes: p.id, gastadas });
    } else if (p.clase === "aristas") await this.tras({ ...base, rasgos: ctx.hechos.length ? ctx.hechos : null, juntos: ctx.hechos.length ? [] : null, antes: p.id, gastadas });
  }

  /** Un cambio hecho desde la cinta viva. `cara` y `pieza` son las de antes del cambio. */
  async trasLaCinta({ operaciones, cara, pieza }) {
    const r = cara ? rasgoDe(operaciones, cara) : null;
    if (r) {
      const alto = this.mano.caja(pieza).diagonal;
      for (const p of r.partes) if (p.modo === "quitar" && p.hondo >= alto) p.hondo = null;
      if (r.partes[0].forma.d) costumbres.usar("d", r.partes[0].forma.d);
    }
    await this.tras({ cara, pieza, rasgos: r ? [r] : null, operaciones, antes: r?.que ?? operaciones[0].kind });
  }

  /** La malla cambió por otro camino: lo propuesto era para la pieza de antes. */
  revisar() {
    if (this.ocupado || this.malla === this.viewer.mesh) return;
    this.quitar();
    this.malla = this.viewer.mesh;
    this.alAcabar?.();
  }
}
