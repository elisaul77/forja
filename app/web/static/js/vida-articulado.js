// Forja — dar vida a un conjunto con articulaciones definidas (ADR 0060), parte pura. Sin DOM ni
// three.js: tests/web/vida-articulado.test.mjs.
//
// Cuando el documento dice qué gira y qué se desliza, aquí no se mueven piezas sueltas que luego hay
// que volver a juntar: se mueven las articulaciones. Cada pieza está donde la pone la cadena que la
// sujeta, así que no puede separarse de su eje por muy fuerte que se tire ni por mucho que choque.
//
// Los choques, los topes, los motores y la mano se resuelven juntos sobre las velocidades de las
// articulaciones, con la inercia de todo lo que arrastra cada una.
// Unidades: mm, s, radianes, y masa en mm³.
import { G, Mundo, contacto, entender, oficio } from "./vida-core.js?v=20261208";
import { cruz, punto, unidad } from "./vida-malla.js?v=20261208";

const PISA = 0.35;        // mm que dos piezas comparten en reposo para dejar de mirar si chocan
const ROZA = 0.12;        // por debajo de esto, la articulación resbala a lo largo de la cara y no contra ella
const VUELTA = 2 * Math.PI - 0.05;
const AJENAS = new Set(["motor", "trinquete", "resorte"]);

/** ¿Lo definido en el documento basta para mover el conjunto por sus articulaciones? */
export function articulable(piezas, declaradas) {
  return declaradas.some((d) => d.tipo !== "fijo") && !piezas.some((p) => AJENAS.has(oficio(p.nombre)));
}

/**
 * Une lo que dice el documento con las piezas que no nombra: esas se quedan con la vecina a la que
 * tocan. `declaradas`: `[{ a, b, tipo, origen, eje, limites }]`, `a` sujeta a `b`.
 */
export function enlazar(piezas, declaradas, cerca, { tronco: quiere } = {}) {
  const n = piezas.length; const padre = Int32Array.from({ length: n }, (_, i) => i);
  const raiz = (i) => { while (padre[i] !== i) i = padre[i] = padre[padre[i]]; return i; };
  const uniones = []; const oficios = piezas.map(() => "");
  const poner = (a, b, tipo, d) => {
    if (raiz(a) === raiz(b)) return; padre[raiz(b)] = raiz(a);
    const r = Math.max(2, Math.min(piezas[a].forma.talla, piezas[b].forma.talla) * 0.08);
    uniones.push(tipo === "fijo" ? { a, b, tipo: "fundida", declarada: "fijo", min: 0, toca: 0, sinChoque: true }
      : { a, b, id: d.id, tipo: "libre", declarada: tipo, c: [...d.origen], eje: unidad(d.eje), limites: d.limites ?? [-Infinity, Infinity], r, largo: r * 4, holgura: 0, min: 0, toca: 0, sinChoque: true });
  };
  for (const d of declaradas) poner(d.a, d.b, d.tipo, d);
  const cuenta = new Map(); for (let i = 0; i < n; i++) cuenta.set(raiz(i), (cuenta.get(raiz(i)) ?? 0) + piezas[i].volumen);
  let tronco = declaradas.length ? raiz(declaradas[0].a) : 0; for (const d of declaradas) if (cuenta.get(raiz(d.a)) > cuenta.get(raiz(tronco))) tronco = raiz(d.a);
  if (quiere !== undefined) tronco = quiere;
  if (declaradas.length < n - 1) {
    // Lo que el documento no nombra: primero lo que se toca mucho, y lo que no toca a nadie se queda donde está.
    const fuerza = { fundida: 0, pegada: 1, apretada: 1, libre: 2, rotula: 2, roce: 3 };
    const vistas = entender(piezas, cerca, (a, b) => raiz(a) !== raiz(b)).uniones.filter((u) => u.min < 0.6).sort((x, y) => fuerza[x.tipo] - fuerza[y.tipo] || y.toca - x.toca || x.min - y.min);
    for (const u of vistas) {
      const [a, b] = raiz(u.a) === raiz(tronco) ? [u.a, u.b] : [u.b, u.a];
      if (u.tipo === "libre" && !u.corto) poner(a, b, "giro", { origen: u.c, eje: u.eje }); else poner(a, b, "fijo");
    }
    for (let i = 0; i < n; i++) poner(tronco, i, "fijo");
  }
  return { uniones, oficios, tronco: quiere ?? raiz(tronco) };
}

/** Resuelve `A x = b` con `A` simétrica y positiva ya factorizada (Cholesky, triángulo inferior). */
function factorizar(A, n) {
  for (let j = 0; j < n; j++) {
    for (let k = 0; k < j; k++) { const f = A[j * n + k]; if (f) for (let i = j; i < n; i++) A[i * n + j] -= A[i * n + k] * f; }
    const d = Math.sqrt(Math.max(A[j * n + j], 1e-12)); for (let i = j; i < n; i++) A[i * n + j] /= d;
  }
  return A;
}
function despejar(L, n, b) {
  const x = Float64Array.from(b);
  for (let i = 0; i < n; i++) { let s = x[i]; for (let k = 0; k < i; k++) s -= L[i * n + k] * x[k]; x[i] = s / L[i * n + i]; }
  for (let i = n - 1; i >= 0; i--) { let s = x[i]; for (let k = i + 1; k < n; k++) s -= L[k * n + i] * x[k]; x[i] = s / L[i * n + i]; }
  return x;
}
const suave = (t) => { const x = Math.min(1, Math.max(0, t)); return x * x * (3 - 2 * x); };

export class Articulado extends Mundo {
  /** `visto`: lo que devuelve `enlazar`. `cerca(a, b)`: puntos de `a` junto a `b` en reposo. */
  constructor(piezas, visto, cerca) {
    super(piezas, visto, { base: visto.tronco });
    this.articulado = true; this.maquina = true; this.gravedad = 0; this.conSuelo = false; this.cerca = cerca; this.visto = visto;
    this.pisan = [];
    for (const u of this.uniones) this.sinChoque.delete(this._clave(u.a, u.b)); // entre vecinas también hay topes
    for (let a = 0; a < piezas.length; a++) for (let b = a + 1; b < piezas.length; b++) {
      if (this.cuerpoDe[a] === this.cuerpoDe[b]) continue;
      const t = contacto(piezas[a], piezas[b], cerca(a, b), cerca(b, a)); if (!t) continue; const k = this._clave(a, b);
      if (t.min < -PISA) { this.sinChoque.add(k); if (t.pisa >= 8) this.pisan.push({ a, b, min: t.min, donde: t.dondePisa }); } else if (t.min < 0.6) this.tolerancia.set(k, Math.max(0, -t.min));
    }
    this.n = this.juntas.length;
    this.q = new Float64Array(this.n); this.vq = new Float64Array(this.n);
    this.rumbo = null;       // a dónde va cada articulación cuando se despliega sola
    this.plan = null;        // { cuadros, paso, llega, avance }
    this.guia = null;        // { s, de, t } siguiendo el plan
    this.alza = 0;
    this.limites = this.juntas.map((j) => j.u.limites);
    this._ordenar(); this._colocar();
  }

  // ---------------- La cadena ----------------

  /** Recorre la cadena desde lo que está quieto: quién cuelga de quién y por qué articulación. */
  _ordenar() {
    const ancla = this.cuerpos.find((c) => c.fijo); this.ancla = ancla; ancla.camino = []; ancla.nivel = 0; this.cadena = [];
    const visto = new Set([ancla]); const cola = [ancla];
    while (cola.length) {
      const de = cola.shift();
      this.juntas.forEach((j, k) => {
        if (j.A !== de && j.B !== de) return; const a = j.A === de ? j.B : j.A; if (visto.has(a)) return;
        visto.add(a); cola.push(a); a.camino = [...de.camino, k]; a.nivel = de.nivel + 1; this.cadena.push({ k, j, de, a, s: j.B === a ? 1 : -1 });
      });
    }
    ancla.origen ??= { x: Float64Array.from(ancla.x), q: Float64Array.from(ancla.q) };
  }

  /** Pone cada pieza donde la deja el valor de las articulaciones, y el conjunto sobre el suelo. */
  _colocar() {
    const { x, q } = this.ancla.origen; this.ancla.x.set(x); this.ancla.q.set(q); this.ancla.girado();
    for (const { k, j, de, a, s } of this.cadena) {
      const g = this.q[k] * s; const e = j.eje;
      if (j.u.declarada === "deslizamiento") { a.q.set(de.q); de.aMundo([a.c[0] + e[0] * g, a.c[1] + e[1] * g, a.c[2] + e[2] * g], a.x); }
      else {
        const m = Math.sin(g / 2); const [bx, by, bz, bw] = [e[0] * m, e[1] * m, e[2] * m, Math.cos(g / 2)]; const [ax, ay, az, aw] = de.q;
        a.q[0] = aw * bx + ax * bw + ay * bz - az * by; a.q[1] = aw * by - ax * bz + ay * bw + az * bx; a.q[2] = aw * bz + ax * by - ay * bx + az * bw; a.q[3] = aw * bw - ax * bx - ay * by - az * bz;
        const l = 1 / Math.hypot(...a.q); for (let i = 0; i < 4; i++) a.q[i] *= l;
        const d = [a.c[0] - j.c[0], a.c[1] - j.c[1], a.c[2] - j.c[2]]; const w = cruz(e, d); const u = punto(e, d) * (1 - Math.cos(g)); const c = Math.cos(g); const n = Math.sin(g);
        de.aMundo([0, 1, 2].map((i) => j.c[i] + d[i] * c + w[i] * n + e[i] * u), a.x);
      }
      a.girado();
    }
    const sube = Math.max(0, this.zSuelo - this._bajo()); this.alza = sube;
    if (sube > 0) for (const c of this.cuerpos) c.x[2] += sube;
  }

  /** La altura del punto más bajo; si no asoma por debajo del suelo, solo se busca con `todo`. */
  _bajo(todo = false) {
    const orden = []; const m = [0, 0, 0];
    this.piezas.forEach((p, i) => {
      const c = this.cuerpos[this.cuerpoDe[i]]; const g = p.caja; c.aMundo([(g[0] + g[3]) / 2, (g[1] + g[4]) / 2, (g[2] + g[5]) / 2], m);
      orden.push([m[2] - Math.abs(c.R[6]) * (g[3] - g[0]) / 2 - Math.abs(c.R[7]) * (g[4] - g[1]) / 2 - Math.abs(c.R[8]) * (g[5] - g[2]) / 2, i]);
    });
    orden.sort((x, y) => x[0] - y[0]); let bajo = Infinity;
    for (const [z, i] of orden) {
      if (z >= bajo || (!todo && z >= this.zSuelo)) break; const c = this.cuerpos[this.cuerpoDe[i]]; const { puntos } = this.piezas[i]; const [a, b, d] = [c.R[6], c.R[7], c.R[8]]; const o = c.x[2] - a * c.c[0] - b * c.c[1] - d * c.c[2];
      for (let k = 0; k < puntos.length; k += 3) { const h = a * puntos[k] + b * puntos[k + 1] + d * puntos[k + 2] + o; if (h < bajo) bajo = h; }
    }
    return bajo;
  }

  /** Ejes de las articulaciones en el mundo: `eje` y `en`, con el sentido de la cadena. */
  _ejes() { for (const t of this.cadena) { const e = [0, 0, 0]; const R = t.de.R; const g = t.j.eje; for (let r = 0; r < 3; r++) e[r] = (R[r * 3] * g[0] + R[r * 3 + 1] * g[1] + R[r * 3 + 2] * g[2]) * t.s; t.eje = e; t.en = t.de.aMundo(t.j.c); t.recta = t.j.u.declarada === "deslizamiento"; } this.por = []; for (const t of this.cadena) this.por[t.k] = t; }

  /** Lo que se mueve el punto `p` del cuerpo `c` por cada unidad de la articulación `k`. */
  _empuje(k, p) { const t = this.por[k]; if (t.recta) return t.eje; const e = t.eje; const x = p[0] - t.en[0]; const y = p[1] - t.en[1]; const z = p[2] - t.en[2]; return [e[1] * z - e[2] * y, e[2] * x - e[0] * z, e[0] * y - e[1] * x]; }

  /** Inercia de todo lo que arrastra cada articulación. */
  _inercia() {
    const n = this.n; const M = new Float64Array(n * n);
    for (const c of this.cuerpos) {
      if (!c.camino?.length) continue; const R = c.R; const J = c.J; const I = new Float64Array(9);
      for (let a = 0; a < 3; a++) for (let b = a; b < 3; b++) { let s = 0; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) s += R[a * 3 + i] * J[i * 3 + j] * R[b * 3 + j]; I[a * 3 + b] = I[b * 3 + a] = s; }
      const v = c.camino.map((k) => this._empuje(k, c.x));
      c.camino.forEach((k, a) => c.camino.forEach((l, b) => {
        if (l > k) return; let s = c.masa * punto(v[a], v[b]); const x = this.por[k]; const y = this.por[l];
        if (!x.recta && !y.recta) { const e = x.eje; const f = y.eje; s += e[0] * (I[0] * f[0] + I[1] * f[1] + I[2] * f[2]) + e[1] * (I[3] * f[0] + I[4] * f[1] + I[5] * f[2]) + e[2] * (I[6] * f[0] + I[7] * f[1] + I[8] * f[2]); }
        M[k * n + l] += s; if (k !== l) M[l * n + k] += s;
      }));
    }
    // Una pieza ligera al final de una cadena pesada no tiembla si cada eje opone un poco más.
    for (let k = 0; k < n; k++) M[k * n + k] *= 1.05;
    return M;
  }

  // ---------------- Avanzar ----------------

  avanzar(dt, pasos = 12) {
    this.reloj += dt;
    for (const par of this.pares.values()) { par.antes = par.fuerza ? par.donde : null; par.fuerza = 0; }
    if (this.guia && !this.mano) { this._seguir(dt); return; }
    // Si nada empuja y nada se mueve, no hay nada que calcular.
    if (!this.mano && !this.motores.size && !this.rumbo && !this.gravedad && this.vq.every((v, k) => Math.abs(v) < 1e-4 * Math.min(1e4, this.limites[k][1] - this.limites[k][0]))) { this.vq.fill(0); this.lista = []; for (const c of this.cuerpos) { c.v.fill(0); c.w.fill(0); } return; }
    this._candidatos(dt);
    const n = Math.max(2, Math.round(pasos / 4)); for (let i = 0; i < n; i++) this._pasito(dt / n);
  }

  _pasito(h) {
    const n = this.n; this._ejes(); const M = this._inercia(); const freno = this.gravedad ? 1.2 : 9;
    const b = new Float64Array(n); for (let k = 0; k < n; k++) for (let l = 0; l < n; l++) b[k] += M[k * n + l] * this.vq[l];
    if (this.gravedad) for (const c of this.cuerpos) for (const k of c.camino ?? []) b[k] -= h * c.masa * G * this.gravedad * this._empuje(k, c.x)[2];
    const A = M.slice(); for (let k = 0; k < n; k++) A[k * n + k] *= 1 + h * freno;
    if (this.mano) this._tirar(A, b, h);
    const L = factorizar(A, n); const v = despejar(L, n, b);
    // Topes, motores y choques, todos a la vez.
    const filas = []; const fila = (r, minimo, maximo, tope, par, donde) => { const y = despejar(L, n, r); const w = r.reduce((s, x, i) => s + x * y[i], 0); if (w > 0) filas.push({ r, y, w, minimo, maximo, tope, par, donde, l: 0 }); };
    const uno = (k) => { const r = new Float64Array(n); r[k] = 1; return r; };
    const T = (this.par ??= 2.5 * G * Math.max(this.cuerpos.reduce((s, x) => s + (x.fijo ? 0 : x.masa), 0), 1) * this.talla * 0.25);
    for (const [u, m] of this.motores) { const k = this.juntas.findIndex((j) => j.u === u); if (k >= 0) { const w = this._ritmo(k, m, h); fila(uno(k), w, w, T * h / (this.por[k].recta ? this.talla * 0.25 : 1)); } }
    if (this.rumbo) for (let k = 0; k < n; k++) if (Number.isFinite(this.rumbo[k])) { const w = this._haciaRumbo(k, h); fila(uno(k), w, w, 4 * T * h / (this.por[k].recta ? this.talla * 0.25 : 1)); }
    this._topar(h, fila);
    for (let k = 0; k < n; k++) { const [bajo, alto] = this.limites[k]; const x = this.q[k]; if (Number.isFinite(bajo) || Number.isFinite(alto)) fila(uno(k), (bajo - x) / h, (alto - x) / h, Infinity); }
    for (let pasada = 0; pasada < 24 && filas.length; pasada++) {
      let cambia = 0;
      for (const f of filas) {
        const va = f.r.reduce((s, x, i) => s + x * v[i], 0); const sin = va - f.l * f.w; // como iría sin esta fila
        const quiere = sin < f.minimo ? f.minimo : sin > f.maximo ? f.maximo : sin; const l = Math.max(-f.tope, Math.min(f.tope, (quiere - sin) / f.w)); const d = l - f.l;
        if (d) { f.l = l; for (let i = 0; i < n; i++) v[i] += f.y[i] * d; cambia = Math.max(cambia, Math.abs(d * f.w)); }
      }
      if (cambia < 1e-5) break;
    }
    for (const { par, l, donde } of filas) if (par && l > 0) { const F = l / h; if (F > par.fuerza) { par.fuerza = F; par.donde = donde; } }
    for (let k = 0; k < n; k++) { const x = this.q[k]; const [bajo, alto] = this.limites[k]; this.q[k] = Math.min(alto, Math.max(bajo, x + v[k] * h)); this.vq[k] = (this.q[k] - x) / h; }
    for (const [u, m] of this.motores) this._leer(u, m, h);
    this._colocar(); this._velocidades();
  }

  _velocidades() {
    for (const c of this.cuerpos) {
      c.v.fill(0); c.w.fill(0);
      for (const k of c.camino ?? []) { const d = this._empuje(k, c.x); const t = this.por[k]; for (let i = 0; i < 3; i++) { c.v[i] += d[i] * this.vq[k]; if (!t.recta) c.w[i] += t.eje[i] * this.vq[k]; } }
    }
  }

  /** La mano tira como un muelle amortiguado que ya cuenta con lo que va a ceder. */
  _tirar(A, b, h) {
    const { c, r, hasta } = this.mano; this.mano.tension = 0; if (!c.camino?.length) return; const n = this.n; const p = c.aMundo(r);
    const falta = [0, 1, 2].map((i) => hasta[i] - p[i]); const l = Math.hypot(...falta); const tope = this.talla * 0.25; if (l > tope) for (let i = 0; i < 3; i++) falta[i] *= tope / l;
    const J = c.camino.map((k) => this._empuje(k, p)); const masa = (this.pesoMano ??= Math.max(this.cuerpos.reduce((s, x) => s + (x.fijo ? 0 : x.masa), 0), 1)); const K = masa * 900; const D = masa * 60;
    c.camino.forEach((k, a) => { b[k] += h * K * punto(J[a], falta); c.camino.forEach((m, q) => { A[k * n + m] += (h * h * K + h * D) * punto(J[a], J[q]); }); });
    this.mano.tension = Math.min(1, l / tope);
  }

  /** Puntos que pueden tocarse en este pasito: cada uno solo deja acercarse lo que queda de hueco. */
  _topar(h, fila) {
    for (const par of this.lista) {
      par.ido += par.va * h;
      for (const [i, A, j, B, { i: lista, d: lejos }] of [[par.i, par.A, par.j, par.B, par.a], [par.j, par.B, par.i, par.A, par.b]]) {
        if (!lista.length || lejos[0] > par.ido + par.tol + 0.05) continue;
        const { puntos } = this.piezas[i]; const f = this.piezas[j].forma; const g = f.g; const S = B.R; const cercanos = []; const alcanza = par.va * h * 2 + 0.05;
        for (let k = 0; k < lista.length && lejos[k] < par.ido + par.tol + 0.05; k++) {
          const o = lista[k] * 3; const p = A.aMundo([puntos[o], puntos[o + 1], puntos[o + 2]]); const q = B.aReposo(p);
          const d = f.distancia(q[0], q[1], q[2]) + par.tol; if (d > alcanza) continue;
          const m = Math.sqrt(g[0] * g[0] + g[1] * g[1] + g[2] * g[2]); if (m < 0.3) continue; const [gx, gy, gz] = [g[0] / m, g[1] / m, g[2] / m];
          cercanos.push({ d, p, n: [S[0] * gx + S[1] * gy + S[2] * gz, S[3] * gx + S[4] * gy + S[5] * gz, S[6] * gx + S[7] * gy + S[8] * gz] });
        }
        cercanos.sort((x, y) => x.d - y.d); const elegidos = []; const lejitos = Math.min(this.piezas[i].forma.talla, this.piezas[j].forma.talla) * 0.12;
        for (const c of cercanos) {
          if (elegidos.length >= 6) break; if (elegidos.some((e) => punto(e.n, c.n) > 0.95 && Math.hypot(e.p[0] - c.p[0], e.p[1] - c.p[1], e.p[2] - c.p[2]) < lejitos)) continue;
          const r = this._frente(A, B, c.p, c.n); if (!r) continue; elegidos.push(c);
          // Lo que queda de hueco se puede gastar; lo que ya se pisaba se abre despacio.
          fila(r, c.d >= 0 ? -c.d / h : Math.min(-c.d / h, this.talla * 0.05), Infinity, Infinity, par, c.p);
        }
      }
    }
  }

  /** Cuánto separa cada articulación a `A` de `B` en `p`, a lo largo de `n`. Nada si solo resbalan. */
  _frente(A, B, p, n) {
    const r = new Float64Array(this.n); let algo = false;
    for (const [c, s] of [[A, 1], [B, -1]]) for (const k of c.camino ?? []) {
      if (s > 0 ? B.camino.includes(k) : A.camino.includes(k)) continue; // mueve a los dos a la vez
      const d = this._empuje(k, p); const x = punto(d, n); if (Math.abs(x) < ROZA * Math.hypot(d[0], d[1], d[2])) continue; r[k] += s * x; algo = true;
    }
    return algo ? r : null;
  }

  // ---------------- Motores ----------------

  motor(pieza, velocidad) {
    const t = this.cadena.find((x) => x.a === this.cuerpos[this.cuerpoDe[pieza]]); if (!t) return null;
    if (velocidad === null) this.motores.delete(t.j.u); else { this.guia = this.rumbo = null; this.motores.set(t.j.u, { velocidad, atasco: 0 }); }
    return t.j.u;
  }
  /** Un motor en una articulación con topes va y vuelve; si es recta, su recorrido cuenta como media vuelta. */
  _ritmo(k, m, h) {
    m.rampa = Math.min(1, (m.rampa ?? 0) + h * 2.5); const [bajo, alto] = this.limites[k]; const tramo = alto - bajo; const entero = Number.isFinite(tramo); const x = this.q[k];
    const margen = entero ? tramo * 0.004 : 0; m.ida ??= Math.sign(m.velocidad) || 1; if (entero && x >= alto - margen) m.ida = -1; else if (entero && x <= bajo + margen) m.ida = 1;
    let w = Math.abs(m.velocidad) * m.rampa * m.ida; if (this.por[k].recta) w *= (entero ? tramo : this.talla) / Math.PI;
    // Se frena al llegar al tope y sale despacio.
    if (entero) { const queda = Math.max(0.02, Math.min(1, Math.min(alto - x, x - bajo) / (tramo * 0.12))); w *= 0.15 + 0.85 * queda; }
    m.quiere = w; return w;
  }
  _leer(u, m, h) { const k = this.juntas.findIndex((j) => j.u === u); if (k < 0) return; if (Math.abs(m.quiere) > 1e-6 && this.vq[k] / m.quiere < 0.15 && m.rampa === 1) m.atasco += h; else m.atasco = Math.max(0, m.atasco - h * 3); }

  // ---------------- Desplegarse solo ----------------

  /** A dónde iría cada articulación: a su tope más lejano. Las que dan la vuelta entera no cuentan. */
  destinos() { return this.juntas.map((j, k) => { const [bajo, alto] = this.limites[k]; const t = alto - bajo; if (!Number.isFinite(t) || t < 1e-4 || (j.u.declarada === "giro" && t > VUELTA)) return NaN; return alto >= -bajo ? alto : bajo; }); }

  _haciaRumbo(k, h) {
    const falta = this.rumbo[k] - this.q[k]; const [bajo, alto] = this.limites[k]; const tope = (alto - bajo) / this.prisa; const espera = this.sale?.[k] ?? 0;
    if (this.desde < espera) return 0; const empuje = Math.min(1, (this.desde - espera) / 0.3 + 0.1);
    return Math.sign(falta) * Math.min(tope * empuje, Math.abs(falta) * 5 + tope * 0.03, Math.abs(falta) / h);
  }

  /**
   * Busca cómo se despliega sin que nada se atraviese: todas empujan hacia su tope y la que tropieza
   * espera a que otra le deje sitio. Va a trozos: cada llamada trabaja unos milisegundos y devuelve
   * el plan cuando lo tiene. Si juntas se traban, prueba a salir por turnos.
   */
  *planear(paso = 1 / 30) {
    const metas = this.destinos(); const mueve = metas.map((x, k) => k).filter((k) => Number.isFinite(metas[k])); if (!mueve.length) return null;
    const nivel = []; for (const t of this.cadena) nivel[t.k] = t.a.nivel - 1; const niveles = [...new Set(mueve.map((k) => nivel[k]))].sort((a, b) => a - b); const turno = (k) => niveles.indexOf(nivel[k]);
    let mejor = null;
    for (const espera of niveles.length > 1 ? [0.3, 1.5] : [0]) {
      const m = new Articulado(this.piezas, this.visto, this.cerca); m.rumbo = metas; m.prisa = 1.5; m.desde = 0; m.sale = metas.map((_, k) => (Number.isFinite(metas[k]) ? turno(k) * espera : 0)); m.par = 2.5 * G * this.pesoTotal() * this.talla * 0.25;
      const cuadros = [Float64Array.from(m.q)]; const fin = Math.max(...mueve.map((k) => m.sale[k])); let quieto = 0;
      while (m.desde < 14) {
        const antes = Float64Array.from(m.q); m.avanzar(paso, 8); m.desde += paso; cuadros.push(Float64Array.from(m.q)); yield;
        const anda = mueve.some((k) => Math.abs(m.q[k] - antes[k]) > 2e-4 * (this.limites[k][1] - this.limites[k][0])); quieto = anda ? 0 : quieto + paso;
        if (mueve.every((k) => Math.abs(m.q[k] - metas[k]) < 0.004 * (this.limites[k][1] - this.limites[k][0])) || (m.desde > fin + 0.5 && quieto > 0.5)) break;
      }
      const llega = metas.map((x, k) => (Number.isFinite(x) ? Math.min(1, Math.abs(m.q[k]) / Math.abs(x)) : NaN)); const avance = mueve.reduce((s, k) => s + llega[k], 0) / mueve.length;
      const traba = m.lista.filter((x) => x.fuerza).sort((x, y) => y.fuerza - x.fuerza).slice(0, 6).map((x) => ({ a: x.i, b: x.j, donde: x.donde }));
      if (!mejor || avance > mejor.avance + 0.02) mejor = { cuadros: recortar(cuadros), paso, llega, avance, metas, traba, caja: null };
      if (avance > 0.985) break;
    }
    mejor.caja = this._barrida(mejor); return mejor;
  }
  pesoTotal() { return Math.max(this.cuerpos.reduce((s, x) => s + (x.fijo ? 0 : x.masa), 0), 1); }

  /** La caja que ocupa todo el movimiento, para encuadrarlo. */
  _barrida(plan) {
    const m = new Articulado(this.piezas, this.visto, this.cerca); const caja = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; const salto = Math.max(1, Math.floor(plan.cuadros.length / 12));
    for (let i = 0; i < plan.cuadros.length; i += salto) m._ampliar(caja, plan.cuadros[i]); m._ampliar(caja, plan.cuadros.at(-1)); return caja;
  }
  _ampliar(caja, q) {
    this.q.set(q); this._colocar(); const p = [0, 0, 0];
    this.piezas.forEach((x, i) => { const c = this.cuerpos[this.cuerpoDe[i]]; const g = x.caja; for (let e = 0; e < 8; e++) { c.aMundo([g[e & 1 ? 3 : 0], g[e & 2 ? 4 : 1], g[e & 4 ? 5 : 2]], p); for (let k = 0; k < 3; k++) { caja[k] = Math.min(caja[k], p[k]); caja[k + 3] = Math.max(caja[k + 3], p[k]); } } });
  }

  /** Segundos que tarda en desplegarse a la vista: más despacio que como se calculó, para poder seguirlo. */
  get dura() { return this.plan ? Math.max(2.5, (this.plan.cuadros.length - 1) * this.plan.paso * 1.7) : 0; }
  /** Las articulaciones en el punto `s` (0 recogido, 1 desplegado) del plan. */
  enPlan(s, sal = new Float64Array(this.n)) { const c = this.plan.cuadros; const x = Math.min(1, Math.max(0, s)) * (c.length - 1); const i = Math.min(c.length - 2, Math.floor(x)); const t = x - i; for (let k = 0; k < this.n; k++) sal[k] = c[i][k] + (c[i + 1][k] - c[i][k]) * t; return sal; }
  /** El punto del plan que más se parece a como está ahora. */
  dondeVa() { let mejor = 0; let d = Infinity; this.plan.cuadros.forEach((c, i) => { let s = 0; for (let k = 0; k < this.n; k++) { const t = this.limites[k][1] - this.limites[k][0]; if (Number.isFinite(t) && t > 0) s += ((c[k] - this.q[k]) / t) ** 2; } if (s < d) { d = s; mejor = i; } }); return mejor / (this.plan.cuadros.length - 1); }

  /** Va solo hasta `meta` (0 a 1), o se queda en el punto `en` que marca la barra. */
  desplegar({ meta = null, en = null }) {
    if (!this.plan) return; this.motores.clear(); this.mano = null;
    if (!this.guia) { const s = this.dondeVa(); this.guia = { s, de: Float64Array.from(this.q), t: 0 }; }
    Object.assign(this.guia, { meta, en });
  }

  _seguir(dt) {
    const g = this.guia; const antes = Float64Array.from(this.q);
    if (g.en !== null) g.s += (g.en - g.s) * (1 - Math.exp(-dt * 14));
    else if (g.meta !== null) { const v = dt / this.dura; g.s = g.meta > g.s ? Math.min(g.meta, g.s + v) : Math.max(g.meta, g.s - v); }
    this.enPlan(g.s, this.q); g.t += dt / 0.5; if (g.t < 1) { const k = suave(g.t); for (let i = 0; i < this.n; i++) this.q[i] = g.de[i] + (this.q[i] - g.de[i]) * k; }
    for (let k = 0; k < this.n; k++) this.vq[k] = dt > 0 ? (this.q[k] - antes[k]) / dt : 0;
    this._colocar(); this._ejes(); this._velocidades(); this.lista = [];
    if (g.meta !== null && g.s === g.meta && g.t >= 1) { this.guia = null; this.vq.fill(0); this._velocidades(); }
  }

  // ---------------- Lo que cambia respecto al mundo suelto ----------------

  agarrar(pieza, p) { this.guia = this.rumbo = null; const s = super.agarrar(pieza, p); for (const j of this.motores.keys()) if (this.cuerpos[this.cuerpoDe[pieza]].camino?.some((k) => this.juntas[k].u === j)) this.motores.delete(j); return s; }
  despegar() { return false; }
  /** Cambia la pieza que se queda quieta: lo demás se mueve respecto a ella. */
  fijar(pieza, si) {
    if (!this.cadena) { super.fijar(pieza, si); return; }
    const c = this.cuerpos[this.cuerpoDe[pieza]]; if (!si || c === this.ancla) return;
    this.ancla.fijo = false; this.ancla.ancla = undefined; this.ancla.im = 1 / this.ancla.masa; this.ancla.origen = undefined;
    c.origen = { x: Float64Array.from(c.x), q: Float64Array.from(c.q) }; c.origen.x[2] -= this.alza; c.fijo = true; c.ancla = pieza; c.im = 0;
    this.vq.fill(0); this.guia = null; this._ordenar(); this._colocar();
  }
  papel(i) {
    const c = this.cuerpos[this.cuerpoDe[i]]; if (c.fijo) return "fija"; const t = this.cadena.find((x) => x.a === c); if (!t) return "fija";
    return t.j.u.declarada === "deslizamiento" ? "desliza" : "gira";
  }
  /** Cuánto lleva recorrido, 0 recogido y 1 desplegado. */
  despliegue() { return this.plan ? (this.guia ? this.guia.s : this.dondeVa()) : 0; }
}

/** Quita el rato parado del final y suaviza el principio. */
function recortar(c) {
  let fin = c.length - 1; while (fin > 1 && c[fin].every((x, k) => Math.abs(x - c[fin - 1][k]) < 1e-5)) fin--; return c.slice(0, fin + 1);
}

const cifra = (v) => v.toLocaleString("es", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Lo que conviene revisar: lo que se pisa y lo que no llega a abrirse del todo. */
export function revisarArticulado(mundo) {
  const N = (i) => `«${mundo.piezas[i].nombre}»`; const sal = [];
  for (const p of [...mundo.pisan].sort((x, y) => x.min - y.min)) sal.push({ piezas: [p.a, p.b], donde: p.donde, clase: "pisa", texto: `${N(p.a)} y ${N(p.b)} se pisan ${cifra(-p.min)} mm: dales algo de holgura` });
  const { plan } = mundo; if (plan) mundo.juntas.forEach((j, k) => {
    if (!(plan.llega[k] < 0.97)) return; const t = mundo.cadena.find((x) => x.k === k); const c = mundo.cuerpoDe; const hijo = t ? t.a.partes.reduce((x, y) => (mundo.piezas[y].volumen > mundo.piezas[x].volumen ? y : x)) : j.u.b;
    const choque = plan.traba.find((x) => mundo.cuerpos[c[x.a]].camino?.includes(k) || mundo.cuerpos[c[x.b]].camino?.includes(k)); const de = j.u.declarada === "giro" ? [180 / Math.PI, "°"] : [1, " mm"]; const num = (v) => Math.round(Math.abs(v) * de[0]);
    const q = plan.cuadros.at(-1)[k]; sal.push({ piezas: choque ? [choque.a, choque.b] : [hijo], donde: choque?.donde ?? mundo.piezas[hijo].centro, clase: "corta", texto: `${N(hijo)} llega a ${num(q)}${de[1]} de ${num(plan.metas[k])}${choque ? `: ${N(choque.a)} choca con ${N(choque.b)}` : ""}` });
  });
  return sal.slice(0, 8);
}
