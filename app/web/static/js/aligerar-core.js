// Forja — quitar de una pieza lo que no trabaja (ADR 0050), parte pura: optimización topológica
// en el navegador. Sin DOM ni three.js: tests/web/aligerar-core.test.mjs.
//
// Cada cubo de la rejilla de `fem-core.js` lleva una cantidad de material entre 0 y 1. En cada
// vuelta se calcula cómo se dobla la pieza con la fuerza dada, se mira cuánto ayuda cada cubo y
// se reparte el material hacia los que más ayudan (SIMP con criterio de optimalidad). Tres
// filtros en cadena evitan que el resultado sea un encaje que nadie puede imprimir:
//   1. el del grosor: cada cubo es la media de sus vecinos, y nada sale más fino que eso;
//   2. el que decide: empuja las medias tintas hacia lleno o vacío;
//   3. el de los voladizos (Langelaar, 2017), si se pide sin soportes: un cubo solo existe si
//      en la capa de abajo hay algo que lo aguante.
import { Pieza } from "./fem-core.js?v=20261208";

const MINIMO = 1e-3; // rigidez del vacío: con 0 el sistema no tendría solución
const ATADO = 0.12;  // energía que se reserva para que los agujeros no se queden sueltos en el aire
const ENTRE = 2;     // peso de las otras direcciones cuando aguanta «por todos lados»: 1/ENTRE² de energía

/** Vecinos a menos de `radio` cubos, con su peso, para cada elemento. */
function vecindad(rejilla, elementos, radio) {
  const { n, rho } = rejilla;
  const lugar = new Int32Array(rho.length).fill(-1);
  elementos.forEach((e, i) => { lugar[e] = i; });
  const R = Math.floor(radio);
  const saltos = [];
  for (let z = -R; z <= R; z++) for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) { const d = Math.hypot(x, y, z); if (d < radio) saltos.push([x, y, z, radio - d]); }
  const inicio = new Int32Array(elementos.length + 1);
  const quien = new Int32Array(elementos.length * saltos.length);
  const peso = new Float32Array(quien.length);
  let q = 0;
  elementos.forEach((e, i) => {
    const X = e % n[0]; const Y = Math.floor(e / n[0]) % n[1]; const Z = Math.floor(e / (n[0] * n[1]));
    const primero = q;
    let suma = 0;
    for (const [x, y, z, w] of saltos) {
      const a = X + x; const b = Y + y; const c = Z + z;
      if (a < 0 || b < 0 || c < 0 || a >= n[0] || b >= n[1] || c >= n[2]) continue;
      const j = lugar[a + n[0] * (b + n[1] * c)];
      if (j < 0) continue;
      quien[q] = j; peso[q] = w * rho[elementos[j]]; suma += peso[q]; q++;
    }
    for (let k = primero; k < q; k++) peso[k] /= suma;
    inicio[i + 1] = q;
  });
  return { lugar, inicio, quien, peso };
}

/** Orden de capas para el filtro de voladizos: de cada cubo, los cinco de debajo que lo aguantan. */
function apoyos(rejilla, elementos, lugar, eje) {
  const k = eje.findIndex((v) => Math.abs(v) > 0.5);
  const { n } = rejilla;
  const salto = [1, n[0], n[0] * n[1]];
  const abajo = eje[k] > 0 ? -1 : 1;
  const otros = [0, 1, 2].filter((i) => i !== k);
  const orden = Int32Array.from(elementos.keys()).sort((a, b) => {
    const c = (i) => Math.floor(elementos[i] / salto[k]) % n[k];
    return (c(a) - c(b)) * -abajo;
  });
  const de = new Int32Array(elementos.length * 5).fill(-1);
  elementos.forEach((e, i) => {
    const c = [0, 1, 2].map((q) => Math.floor(e / salto[q]) % n[q]);
    if (c[k] + abajo < 0 || c[k] + abajo >= n[k]) return;
    const base = e + abajo * salto[k];
    [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([a, b], q) => {
      const u = c[otros[0]] + a; const v = c[otros[1]] + b;
      if (u < 0 || v < 0 || u >= n[otros[0]] || v >= n[otros[1]]) return;
      de[i * 5 + q] = lugar[base + a * salto[otros[0]] + b * salto[otros[1]]];
    });
  });
  return { orden, de };
}

/**
 * Triángulos de los agujeros redondos (`caras` de `agruparCaras`): una cara que da la vuelta
 * entera mirando hacia dentro. Por ahí entra un tornillo o un eje, así que no se tocan.
 */
export function agujeros(pos, { grupo, caras }, tope) {
  const datos = caras.map(() => ({ c: [0, 0, 0], a: 0, r: 0, dentro: 0 }));
  const recorrer = (fn) => {
    for (let t = 0; t < grupo.length; t++) {
      const d = datos[grupo[t]];
      if (caras[grupo[t]].plana) continue;
      const o = t * 9;
      const u = [pos[o + 3] - pos[o], pos[o + 4] - pos[o + 1], pos[o + 5] - pos[o + 2]]; const v = [pos[o + 6] - pos[o], pos[o + 7] - pos[o + 1], pos[o + 8] - pos[o + 2]];
      const n = [(u[1] * v[2] - u[2] * v[1]) / 2, (u[2] * v[0] - u[0] * v[2]) / 2, (u[0] * v[1] - u[1] * v[0]) / 2];
      fn(d, n, Math.hypot(...n), [0, 1, 2].map((k) => (pos[o + k] + pos[o + 3 + k] + pos[o + 6 + k]) / 3));
    }
  };
  recorrer((d, n, a, p) => { d.a += a; for (let k = 0; k < 3; k++) d.c[k] += p[k] * a; });
  recorrer((d, n, a, p) => { const s = [0, 1, 2].reduce((t, k) => t + n[k] * (p[k] - d.c[k] / d.a), 0); d.dentro += s; d.r += Math.abs(s); });
  const salida = [];
  const neta = caras.map(() => [0, 0, 0]);
  for (let t = 0; t < grupo.length; t++) {
    const o = t * 9; const s = neta[grupo[t]];
    s[0] += ((pos[o + 4] - pos[o + 1]) * (pos[o + 8] - pos[o + 2]) - (pos[o + 5] - pos[o + 2]) * (pos[o + 7] - pos[o + 1])) / 2;
    s[1] += ((pos[o + 5] - pos[o + 2]) * (pos[o + 6] - pos[o]) - (pos[o + 3] - pos[o]) * (pos[o + 8] - pos[o + 2])) / 2;
    s[2] += ((pos[o + 3] - pos[o]) * (pos[o + 7] - pos[o + 1]) - (pos[o + 4] - pos[o + 1]) * (pos[o + 6] - pos[o])) / 2;
  }
  const es = datos.map((d, g) => !caras[g].plana && d.a > 0 && Math.hypot(...neta[g]) < 0.05 * d.a && d.dentro < -0.95 * d.r && d.r / d.a < tope);
  for (let t = 0; t < grupo.length; t++) if (es[grupo[t]]) for (let k = 0; k < 9; k++) salida.push(pos[t * 9 + k]);
  return salida;
}

export class Aligerado {
  /**
   * `rejilla` y `fijos` como en `Pieza`. `cargas`: `[{ punto, direccion, radio }]`.
   * `quieto[e]` = 1 en los cubos que no se tocan (además de los de la sujeción y los de la mano).
   * `fraccion`: qué parte se deja de lo que se puede quitar. `capas`: dirección de impresión para salir sin soportes, o null. `minimo`: grosor en mm.
   */
  constructor(rejilla, fijos, cargas, { fraccion = 0.4, minimo = 0, capas = null, rodeado = false, quieto = null } = {}) {
    this.rejilla = rejilla;
    this.pieza = new Pieza(rejilla, fijos);
    const { elementos } = this.pieza;
    const N = this.N = elementos.length;
    this.rho = Float32Array.from(elementos, (e) => rejilla.rho[e]);
    this.volumenTotal = this.rho.reduce((s, v) => s + v, 0);
    this.fraccion = fraccion;
    this.rodeado = rodeado;
    this.radio = Math.max(1.5, minimo / rejilla.h);
    Object.assign(this, vecindad(rejilla, elementos, this.radio));
    this.x = new Float64Array(N).fill(1);       // lo que se decide
    this.media = new Float64Array(N).fill(1);   // tras el filtro del grosor
    this.claro = new Float64Array(N).fill(1);   // tras decidir
    this.hecho = new Float64Array(N).fill(1);   // tras los voladizos: lo que hay
    this.apoyo = new Float64Array(N).fill(1);
    this.pesos = new Float32Array(rejilla.rho.length);
    this.vuelta = 0;
    this.objetivo = 1;
    this.beta = 1;
    this.fijo = new Uint8Array(N);
    this.fijos = fijos;
    this.pedir({ capas, cargas, quieto });
    this.x.fill(1); this.objetivo = 1; this.beta = 1;
  }

  /** Cambia el encargo sin empezar de cero: el material vuelve a repartirse desde donde está. */
  pedir({ fraccion, capas, rodeado, cargas, quieto } = {}) {
    if (fraccion !== undefined) this.fraccion = fraccion;
    if (capas !== undefined) this.pisos = capas ? apoyos(this.rejilla, this.pieza.elementos, this.lugar, capas) : null;
    if (rodeado !== undefined) this.rodeado = rodeado;
    if (cargas) this.cargas = cargas;
    if (quieto !== undefined) this._proteger(quieto);
    if (cargas || quieto !== undefined || rodeado !== undefined) this._repartir();
    if (cargas || quieto !== undefined) {
      const { n, h, origen } = this.rejilla;
      this.pieza.elementos.forEach((e, i) => {
        const c = [e % n[0], Math.floor(e / n[0]) % n[1], Math.floor(e / (n[0] * n[1]))].map((v, k) => origen[k] + (v + 0.5) * h);
        this.fijo[i] = this.intocable[i] || this.cargas.some(({ punto, radio }) => Math.hypot(c[0] - punto[0], c[1] - punto[1], c[2] - punto[2]) < Math.max(radio, 1.3 * h) + h * 0.5) ? 1 : 0;
      });
    }
    // Donde no queda nada no puede volver a crecer nada: se deja un poso por si ahora hace falta.
    if (capas !== undefined || rodeado !== undefined || cargas || quieto !== undefined) { for (let i = 0; i < this.N; i++) this.x[i] = Math.max(this.x[i], 0.3); this.objetivo = Math.max(this.objetivo, this.llenaria()); this.entera = null; }
    this.beta = Math.min(this.beta, 2); this.asentada = 0; this.lista = false;
  }

  /**
   * Las fuerzas que tiene que aguantar, de tres en tres: cada sistema resuelve tres a la vez.
   * «Por todos lados» añade a cada una dos de través, con la mitad de fuerza.
   */
  _repartir() {
    const casos = [];
    for (const { punto, direccion: d, radio } of this.cargas) {
      const peso = this.pieza.carga(punto, radio)?.peso;
      if (!peso) throw new Error("sin apoyo");
      casos.push({ peso, direccion: d, parte: 1 });
      if (!this.rodeado) continue;
      const a = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
      const v = [d[1] * a[2] - d[2] * a[1], d[2] * a[0] - d[0] * a[2], d[0] * a[1] - d[1] * a[0]];
      const l = Math.hypot(...v); const p = v.map((q) => q / l);
      const s = [d[1] * p[2] - d[2] * p[1], d[2] * p[0] - d[0] * p[2], d[0] * p[1] - d[1] * p[0]];
      casos.push({ peso, direccion: p, parte: 1 / ENTRE }, { peso, direccion: s, parte: 1 / ENTRE });
    }
    // Dos tirones en diagonal bastan para que cada agujero quede unido en las tres direcciones.
    if (this.atado) for (const d of [[1, 1, 1], [1, -1, 0.5]]) { const l = Math.hypot(...d); casos.push({ peso: this.atado, direccion: d.map((q) => q / l), atado: true }); }
    this.sistemas = [];
    for (let i = 0; i < casos.length; i += 3) this.sistemas.push({ casos: casos.slice(i, i + 3), u: null });
  }

  _proteger(quieto) {
    const f = this.pieza.niveles[0];
    const { elementos } = this.pieza;
    this.intocable = Uint8Array.from(elementos, (e) => (f.nodosDe(e).some((g) => this.fijos[g]) || quieto?.[e] ? 1 : 0));
    // Algo respetado pero sin unir no sirve de nada: todo ello tira un poco, a la vez y hacia todos lados.
    const sueltos = []; const visto = new Uint8Array(f.nodos);
    if (quieto) elementos.forEach((e) => { if (quieto[e]) for (const g of f.nodosDe(e)) { const i = f.numero[g]; if (i >= 0 && !visto[i]) { visto[i] = 1; sueltos.push(i); } } });
    this.atado = sueltos.length ? sueltos.map((i) => [i, 1 / sueltos.length]) : null;
  }

  /** Lo que hay, como campo suave cuyo nivel 0,5 es la superficie: antes de decidir no hay escalones. */
  get forma() {
    if (!this.pisos) return Float32Array.from(this.media, (v, i) => (this.fijo[i] ? 1 : v));
    const { inicio, quien, peso, hecho } = this;
    return Float32Array.from(hecho, (_, i) => { if (this.fijo[i]) return 1; let s = 0; for (let q = inicio[i]; q < inicio[i + 1]; q++) s += peso[q] * hecho[quien[q]]; return s; });
  }

  /**
   * Une a la sujeción lo que hay que respetar y se ha quedado suelto, por el camino con menos
   * material que añadir. Devuelve cuántos cubos ha tenido que fijar (0 = todo estaba unido).
   */
  tender() {
    const { forma, N, lugar, fijo, rejilla: { n } } = this;
    const { elementos, niveles: [f] } = this.pieza;
    const saltos = [1, n[0], n[0] * n[1]];
    const vecinos = (i) => {
      const e = elementos[i]; const v = [];
      saltos.forEach((s, k) => { const c = Math.floor(e / s) % n[k]; if (c > 0) v.push(lugar[e - s]); if (c < n[k] - 1) v.push(lugar[e + s]); });
      return v.filter((j) => j >= 0);
    };
    // Distancia en material nuevo desde la sujeción: por lo que ya está lleno se pasa gratis.
    const lejos = new Float32Array(N).fill(Infinity); const de = new Int32Array(N).fill(-1);
    let frente = [];
    for (let i = 0; i < N; i++) if (f.nodosDe(elementos[i]).some((g) => this.fijos[g])) { lejos[i] = 0; frente.push(i); }
    while (frente.length) {
      const siguiente = [];
      for (const i of frente) for (const j of vecinos(i)) {
        const d = lejos[i] + (forma[j] > 0.5 ? 0 : 1.2 - forma[j]);
        if (d < lejos[j] - 1e-6) { lejos[j] = d; de[j] = i; siguiente.push(j); }
      }
      frente = siguiente;
    }
    const visto = new Uint8Array(N);
    let puestos = 0;
    for (let i = 0; i < N; i++) {
      if (!fijo[i] || visto[i] || lejos[i] === 0) continue;
      // El islote entero, y su cubo más cercano a tierra firme.
      const isla = [i]; visto[i] = 1;
      let cerca = i;
      for (let k = 0; k < isla.length; k++) { if (lejos[isla[k]] < lejos[cerca]) cerca = isla[k]; for (const j of vecinos(isla[k])) if (!visto[j] && forma[j] > 0.5) { visto[j] = 1; isla.push(j); } }
      for (let j = cerca; j >= 0 && lejos[j] > 0; j = de[j]) for (const q of [j, ...vecinos(j)]) if (!this.intocable[q]) { this.intocable[q] = fijo[q] = 1; puestos++; }
    }
    return puestos;
  }

  llenaria() { this._formar(this.x); return Math.min(1, this.llena); }

  /** Lo que se dobla la pieza sin quitarle nada, para comparar. */
  _medirEntera(opciones) {
    this.hecho.fill(1);
    this._resolver(opciones);
    this.fuerzaAtado = 1;
    this._energia();
    this.entera = this.blandura;
    this.fuerzaAtado = this.blanduraAtado > 0 ? Math.sqrt(ATADO * this.blandura / this.blanduraAtado) : 0;
  }

  /** Cuánto de rígida es respecto a la pieza de partida (1 = igual). */
  get rigidez() { return this.entera / this.blandura; }

  _resolver({ tolerancia = 0.04, maximo = 12 } = {}) {
    const { pesos, pieza, rho, N } = this;
    for (let i = 0; i < N; i++) pesos[pieza.elementos[i]] = rho[i] * (MINIMO + (1 - MINIMO) * this.hecho[i] ** 3);
    pieza.rehacer(pesos);
    this.iteraciones = 0;
    // No hace falta afinar: cada vuelta sigue desde la solución de la anterior. A una pieza
    // esbelta le cuesta más, y se le dejan más vueltas según lo que le costó la primera.
    for (const s of this.sistemas) {
      const r = pieza.resolver(s, { tolerancia, maximo: s.u ? Math.max(maximo, Math.ceil(s.costo / 4)) : 300, desde: s.u });
      if (!r || Number.isNaN(r.error)) throw new Error("sin solución");
      s.costo = s.u ? s.costo : r.iteraciones;
      s.u = r.u; this.iteraciones += r.iteraciones;
    }
  }

  /** Volumen al que se quiere llegar: `fraccion` es de lo que se puede quitar, no de lo que hay que respetar. */
  get meta() { let s = 0; for (let i = 0; i < this.N; i++) s += this.rho[i] * (this.fijo[i] ? 1 : this.fraccion); return s / this.volumenTotal; }

  /** Material que hay ahora, respecto al de la pieza de partida. */
  get llena() { let s = 0; for (let i = 0; i < this.N; i++) s += this.hecho[i] * this.rho[i]; return s / this.volumenTotal; }

  /** De lo que se decide (`x`) a lo que hay (`hecho`). */
  _formar(x) {
    const { N, inicio, quien, peso, media, claro, hecho, apoyo, fijo, beta } = this;
    const t0 = Math.tanh(beta * 0.5); const t1 = 1 / (2 * t0);
    for (let i = 0; i < N; i++) {
      let s = 0;
      for (let q = inicio[i]; q < inicio[i + 1]; q++) s += peso[q] * x[quien[q]];
      media[i] = s;
      claro[i] = fijo[i] ? 1 : (t0 + Math.tanh(beta * (s - 0.5))) * t1;
    }
    if (!this.pisos) { hecho.set(claro); return; }
    const { orden, de } = this.pisos;
    for (const i of orden) {
      let s = 0; let hay = 0;
      for (let q = i * 5; q < i * 5 + 5; q++) if (de[q] >= 0) { s += hecho[de[q]] ** 40; hay++; }
      // Sin nada debajo en la pieza de partida, el voladizo ya era suyo: no se le pide apoyo.
      const a = apoyo[i] = hay ? Math.min(1, s ** (1 / 38)) : 1;
      const d = claro[i] - a;
      hecho[i] = fijo[i] ? 1 : Math.max(0, 0.5 * (claro[i] + a - Math.sqrt(d * d + 1e-4) + 1e-2));
    }
  }

  /** Lleva un gradiente respecto a `hecho` hasta `x`. */
  _bajar(g) {
    const { N, inicio, quien, peso, media, claro, hecho, apoyo, fijo, beta } = this;
    if (this.pisos) {
      const { orden, de } = this.pisos;
      for (let o = N - 1; o >= 0; o--) {
        const i = orden[o];
        const l = g[i];
        if (fijo[i]) continue;
        const d = claro[i] - apoyo[i];
        const parte = 0.5 * (1 - d / Math.sqrt(d * d + 1e-4)); // cuánto manda el material frente al apoyo
        g[i] = l * parte;
        if (apoyo[i] < 1 && apoyo[i] > 1e-6) {
          const k = l * (1 - parte) * (40 / 38) * apoyo[i] ** (1 - 38);
          for (let q = i * 5; q < i * 5 + 5; q++) if (de[q] >= 0) g[de[q]] += k * hecho[de[q]] ** 39;
        }
      }
    }
    const t0 = Math.tanh(beta * 0.5);
    const salida = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      if (fijo[i]) continue;
      const c = Math.cosh(beta * (media[i] - 0.5));
      const v = g[i] * beta / (2 * t0 * c * c);
      for (let q = inicio[i]; q < inicio[i + 1]; q++) salida[quien[q]] += peso[q] * v;
    }
    return salida;
  }

  /** Energía que guarda cada cubo con material pleno, sumada para todas las cargas. */
  _energia() {
    const { pieza, N } = this;
    const f = pieza.niveles[0];
    const { K } = pieza.cubo;
    const E = new Float64Array(N);
    const ue = new Float64Array(24);
    this.blandura = 0; this.blanduraAtado = 0;
    for (const { casos, u } of this.sistemas) casos.forEach((caso, c) => {
      const parte = caso.atado ? this.fuerzaAtado : caso.parte;
      let total = 0;
      for (let i = 0; i < N; i++) {
        const g = f.nodosDe(pieza.elementos[i]);
        for (let a = 0; a < 8; a++) { const j = f.numero[g[a]] * 9 + c; for (let k = 0; k < 3; k++) ue[a * 3 + k] = j < 0 ? 0 : u[j + k * 3]; }
        let s = 0;
        for (let r = 0; r < 24; r++) { let t = 0; const o = r * 24; for (let q = 0; q < 24; q++) t += K[o + q] * ue[q]; s += t * ue[r]; }
        s *= parte * parte * this.rho[i];
        E[i] += s;
        total += s * (MINIMO + (1 - MINIMO) * this.hecho[i] ** 3);
      }
      if (caso.atado) this.blanduraAtado += total; else this.blandura += total;
    });
    return E;
  }

  /** Una vuelta. Devuelve cuánto ha cambiado la pieza (0..1). */
  paso(opciones) {
    const { N, x, rho, fijo } = this;
    this.vuelta++;
    if (!this.entera) this._medirEntera(opciones);
    // Primero sobra poco, y cada vez más: el material se va retirando en vez de desaparecer.
    const { meta } = this;
    this.objetivo = this.objetivo > meta ? Math.max(meta, this.objetivo - Math.max(0.02, (this.objetivo - meta) * 0.16)) : Math.min(meta, this.objetivo + 0.06);
    const llegado = this.objetivo === meta;
    this.asentada = llegado ? (this.asentada ?? 0) + 1 : 0;
    if (llegado && this.asentada % 6 === 0) this.beta = Math.min(12, this.beta * 1.7);

    this._formar(x);
    this._resolver(opciones);
    const E = this._energia();
    const dc = new Float64Array(N); const dv = new Float64Array(N);
    for (let i = 0; i < N; i++) { dc[i] = 3 * (1 - MINIMO) * this.hecho[i] ** 2 * E[i]; dv[i] = rho[i]; }
    const gc = this._bajar(dc); const gv = this._bajar(dv);

    const antes = Float64Array.from(this.hecho);
    const nueva = new Float64Array(N);
    const MUEVE = 0.2;
    const pedir = this.objetivo * this.volumenTotal;
    let bajo = 0; let alto = 0;
    for (let i = 0; i < N; i++) if (gv[i] > 0) alto = Math.max(alto, gc[i] / gv[i]);
    alto *= 4; bajo = alto * 1e-12;
    for (let k = 0; k < 44 && alto / bajo > 1.0005; k++) {
      const l = Math.sqrt(alto * bajo);
      for (let i = 0; i < N; i++) {
        const b = gv[i] > 1e-12 ? Math.sqrt(Math.max(0, gc[i]) / (gv[i] * l)) : 1;
        nueva[i] = fijo[i] ? 1 : Math.min(1, x[i] + MUEVE, Math.max(0, x[i] - MUEVE, x[i] * b));
      }
      this._formar(nueva);
      let v = 0;
      for (let i = 0; i < N; i++) v += this.hecho[i] * rho[i];
      if (v > pedir) bajo = l; else alto = l;
    }
    x.set(nueva);
    let cambio = 0; let peso = 0;
    for (let i = 0; i < N; i++) { cambio += Math.abs(this.hecho[i] - antes[i]) * rho[i]; peso += rho[i]; }
    this.lista = llegado && this.beta >= 8 && (cambio / peso < 0.004 || this.asentada > 40);
    // Lo que había que respetar no puede quedarse en el aire: se le tiende un puente y se sigue.
    if ((this.lista || (llegado && this.beta > 2.5 && this.asentada % 6 === 5)) && this.tender()) { this.lista = false; this.asentada = Math.min(this.asentada, 24); }
    return cambio / peso;
  }
}
