// Forja — dar vida a algo que tiene posturas (ADR 0063). Lo que el documento sabe de sí mismo (de pie, en
// zancada, hecho un huevo) ya dice dónde está cada articulación; aquí el conjunto va de una postura a otra
// por ellas, con los pies en el suelo, o se descubren sus articulaciones por los pasadores que lleva.
// Sin DOM: lo usan `vida-worker.js` y las pruebas.
import { Articulado, enlazar } from "./vida-articulado.js?v=20261208";
import { cajasCerca, punto } from "./vida-malla.js?v=20261208";
import { contacto, entender } from "./vida-core.js?v=20261208";

const RAD = Math.PI / 180;

// ---------------- De lo que dice el servidor a las uniones ----------------

/**
 * Las uniones de `movimiento` (`GET …/ensamble/movimiento`) entre los trozos que hay en pantalla.
 * `grupos[i]`: el nombre de la pieza a la que pertenece el trozo `i`. Lo que no está a la vista se salta:
 * si falta un eslabón, lo que colgaba de él cuelga del anterior.
 */
export function unionesDe({ cuerpos, articulaciones }, grupos) {
  const cuerpo = new Map(cuerpos.flatMap((c, k) => c.map((n) => [n, k]))); const trozos = cuerpos.map(() => []);
  grupos.forEach((g, i) => { const k = cuerpo.get(g); if (k !== undefined) trozos[k].push(i); });
  const sal = trozos.flatMap((l) => l.slice(1).map((b) => ({ a: l[0], b, tipo: "fijo" })));
  for (const j of articulaciones) {
    const a = trozos[cuerpo.get(j.padre)][0]; const b = trozos[cuerpo.get(j.hijo)][0]; if (a === undefined || b === undefined) continue;
    const k = j.tipo === "giro" ? RAD : 1; sal.push({ a, b, id: j.id, tipo: j.tipo, origen: j.origen, eje: j.eje, limites: j.limites.map((x) => x * k) });
  }
  return { uniones: sal, tronco: trozos.find((l) => l.length)?.[0] ?? 0, entero: trozos.every((l) => l.length) };
}

/** Lo mismo con las articulaciones que definió el documento: todos los trozos de una pieza van con ella. */
export function dichasDe(declaradas, grupos) {
  const de = new Map(); grupos.forEach((g, i) => { if (!de.has(g)) de.set(g, []); de.get(g).push(i); });
  const nombradas = new Set(declaradas.flatMap((d) => [d.padre, d.hijo])); const sal = [];
  for (const d of declaradas) { const a = de.get(d.padre)?.[0]; const b = de.get(d.hijo)?.[0]; if (a !== undefined && b !== undefined) sal.push({ ...d, a, b }); }
  if (!sal.length) return sal;
  for (const n of nombradas) { const l = de.get(n) ?? []; for (const b of l.slice(1)) sal.push({ a: l[0], b, tipo: "fijo" }); }
  return sal;
}

/** Lo que le falta a un punto para estar en una caja. */
const aCaja = (p, g) => Math.hypot(...[0, 1, 2].map((k) => Math.max(0, g[k] - p[k], p[k] - g[k + 3])));

/**
 * Las articulaciones que se ven en los pasadores: una pieza fina que atraviesa dos o más y las deja girar.
 * Devuelve `{ uniones, tronco }` para `enlazar`, o null si aquello es otra cosa: una máquina con motor,
 * engranajes o rótulas, una cadena para coger con la mano, o un mecanismo que se cierra sobre sí mismo.
 */
export function porPasadores(piezas, { uniones, oficios }, cerca) {
  if (uniones.some((u) => ["motor", "trinquete", "resorte", "rotula"].includes(u.tipo) || u.engrana || u.rodamiento)) return null;
  const n = piezas.length; const pasos = new Map(); const alEje = (u, p) => { const d = p.map((x, k) => x - u.c[k]); const t = punto(d, u.eje); return Math.hypot(...d.map((x, k) => x - t * u.eje[k])); };
  const pone = (p, otra, u) => { if (!pasos.has(p)) pasos.set(p, []); pasos.get(p).push({ otra, u }); };
  for (const u of uniones) if (u.tipo === "libre" && !u.corto) for (const [p, o] of [[u.a, u.b], [u.b, u.a]]) {
    if (oficios[p] === "eje" || (piezas[p].volumen < piezas[o].volumen * 0.35 && piezas[p].cilindros.some((c) => !c.hueco && Math.abs(c.r + u.holgura - u.r) < u.holgura + 0.05 && alEje(u, c.c) < 0.3))) pone(p, o, u);
  }
  for (const [p, l] of pasos) { const e = l[0].u; const iguales = l.filter(({ u }) => Math.abs(punto(u.eje, e.eje)) > 0.999 && alEje(e, u.c) < 0.3); if (new Set(iguales.map((x) => x.otra)).size < 2) pasos.delete(p); else pasos.set(p, iguales); }
  if (!pasos.size) return null;
  const padre = Int32Array.from({ length: n }, (_, i) => i); const raiz = (i) => { while (padre[i] !== i) i = padre[i] = padre[padre[i]]; return i; };
  const parejas = [...pasos.values()].flatMap((l) => l.flatMap((x, i) => l.slice(i + 1).map((y) => [x.otra, y.otra]))); const fijos = [];
  // Lo que comparte pasador no se suelda, ni por sí mismo ni a través de otras piezas.
  const juntar = (a, b) => { const x = raiz(a); const y = raiz(b); if (x === y) return true; if (pasos.has(a) || pasos.has(b) || parejas.some(([p, q]) => { const r = raiz(p); const s = raiz(q); return (r === x && s === y) || (r === y && s === x); })) return false; padre[y] = x; fijos.push({ a, b, tipo: "fijo" }); return true; };
  // Primero lo más seguro: lo que se mete en otra y solo toca a una. Un brazo pegado al costado no es costado.
  const clava = (u) => Math.max(0, -u.min); const toca = uniones.filter((u) => ["fundida", "apretada", "pegada"].includes(u.tipo));
  const cuantas = Int32Array.from({ length: n }, (_, i) => toca.filter((u) => u.a === i || u.b === i).length);
  toca.sort((x, y) => (y.tipo === "fundida") - (x.tipo === "fundida") || Math.min(cuantas[x.a], cuantas[x.b]) - Math.min(cuantas[y.a], cuantas[y.b]) || clava(y) - clava(x) || y.toca - x.toca).forEach((u) => juntar(u.a, u.b));
  // Lo que se queda suelto (un ojo en su cuenca) va con lo que tiene más cerca.
  const conPasador = new Set(parejas.flat());
  for (;;) {
    const grupos = new Map(); for (let i = 0; i < n; i++) if (!pasos.has(i)) { const r = raiz(i); if (!grupos.has(r)) grupos.set(r, []); grupos.get(r).push(i); }
    const suelto = [...grupos.values()].find((g) => !g.some((i) => conPasador.has(i)) && !g.nada); if (!suelto) break;
    let mejor = null; for (const i of suelto) for (let j = 0; j < n; j++) { if (pasos.has(j) || raiz(j) === raiz(i)) continue; const d = aCaja(piezas[i].centro, piezas[j].caja) || piezas[j].forma.exacta(...piezas[i].centro); // fuera de su caja, el signo no dice nada
      if (d > (mejor?.d ?? Infinity)) continue; const e = d > 0 ? Math.abs(piezas[j].forma.exacta(...piezas[i].centro)) : d; if (!mejor || e < mejor.d) mejor = { d: e, i, j }; }
    if (!mejor || !juntar(mejor.j, mejor.i)) return null;
  }
  // Cada pasador se queda con la más grande de las que une, y las demás giran sobre ella.
  const peso = new Float64Array(n); for (let i = 0; i < n; i++) peso[raiz(i)] += piezas[i].volumen; const giros = []; const puente = Int32Array.from({ length: n }, (_, i) => i); const lado = (i) => { while (puente[i] !== i) i = puente[i] = puente[puente[i]]; return i; };
  for (const [p, l] of pasos) {
    const cuerpos = new Map(l.map((x) => [raiz(x.otra), x])); if (cuerpos.size < 2) { fijos.push({ a: l[0].otra, b: p, tipo: "fijo" }); continue; }
    const [base, ...resto] = [...cuerpos].sort(([x], [y]) => peso[y] - peso[x]); fijos.push({ a: base[1].otra, b: p, tipo: "fijo" });
    for (const [r, x] of resto) { if (lado(r) === lado(base[0])) { if (giros.some((g) => [raiz(g.a), raiz(g.b)].sort().join() === [r, base[0]].sort().join())) continue; return null; } puente[lado(r)] = lado(base[0]); giros.push({ a: base[1].otra, b: x.otra, id: piezas[x.otra].nombre, tipo: "giro", origen: [...x.u.c], eje: [...x.u.eje], limites: [-Math.PI, Math.PI] }); }
  }
  if (!giros.length) return null;
  const mayor = [...Array(n).keys()].reduce((x, y) => (peso[y] > peso[x] ? y : x)); return { uniones: [...fijos, ...giros], tronco: mayor };
}

/** Cómo se mueve este conjunto: por sus pasadores si se ven, y si no, por lo que se toca (ADR 0051). */
export function articularSolo(piezas, cerca) {
  const visto = entender(piezas, cerca); const seria = visto.uniones.some((u) => u.tipo === "apretada" || (u.tipo === "pegada" && !u.porque)); const hay = seria ? porPasadores(piezas, visto, cerca) : null;
  return { visto, articulado: hay ? enlazar(piezas, hay.uniones, cerca, { tronco: hay.tronco }) : null };
}

// ---------------- Ir de una postura a otra ----------------

const suave = (t) => { const x = Math.min(1, Math.max(0, t)); return x * x * x * (x * (x * 6 - 15) + 10); };
const cuaternion = (m) => {
  const [a, b, c, , d, e, f, , g, h, i] = m; const t = a + e + i; let q;
  if (t > 0) { const s = Math.sqrt(t + 1) * 2; q = [(h - f) / s, (c - g) / s, (d - b) / s, s / 4]; }
  else if (a > e && a > i) { const s = Math.sqrt(1 + a - e - i) * 2; q = [s / 4, (b + d) / s, (c + g) / s, (h - f) / s]; }
  else if (e > i) { const s = Math.sqrt(1 + e - a - i) * 2; q = [(b + d) / s, s / 4, (f + h) / s, (c - g) / s]; }
  else { const s = Math.sqrt(1 + i - a - e) * 2; q = [(c + g) / s, (f + h) / s, s / 4, (d - b) / s]; }
  const l = Math.hypot(...q); return q.map((x) => x / l);
};

/** Curva que pasa por `v[i]` en `t[i]` sin pasarse de ninguno: una articulación nunca sale de sus posturas. */
function trazo(t, v) {
  const n = t.length; const d = []; for (let i = 0; i < n - 1; i++) d.push((v[i + 1] - v[i]) / Math.max(1e-9, t[i + 1] - t[i]));
  const m = v.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])));
  return (x) => {
    if (x <= 0) return v[0]; if (x >= 1) return v[n - 1]; let i = 0; while (i < n - 2 && x > t[i + 1]) i++;
    const h = t[i + 1] - t[i]; const s = (x - t[i]) / h; const s2 = s * s; const s3 = s2 * s;
    return v[i] * (2 * s3 - 3 * s2 + 1) + h * m[i] * (s3 - 2 * s2 + s) + v[i + 1] * (3 * s2 - 2 * s3) + h * m[i + 1] * (s3 - s2);
  };
}

const LADO = [[/izquierd[ao]|\bizq\b|left/i, /derech[ao]|\bder\b|right/i]];
/** Posturas que son los dos lados de lo mismo («paso izquierdo», «paso derecho»): `[[i, j, tronco]]`. */
export function parejas(nombres) {
  const sal = []; const limpio = nombres.map((n) => n.replaceAll("_", " "));
  for (const [izq, der] of LADO) limpio.forEach((n, i) => { if (!izq.test(n)) return; const t = n.replace(izq, "").trim(); const j = limpio.findIndex((m) => der.test(m) && m.replace(der, "").trim() === t); if (j >= 0) sal.push([i, j, t]); });
  return sal;
}

const QUIETA = 0.85;        // lo que se queda en cada postura cuando va sola
const COLA = 0.16;          // lo que tarda de más en arrancar la punta de una cadena

export class Animado extends Articulado {
  /** `posturas`: `[{ nombre, valores: { id: grados o mm }, raiz: [12] }]`, desde la que hay en pantalla. */
  constructor(piezas, visto, cerca, posturas) {
    super(piezas, visto, cerca);
    this.reposo = { x: Float64Array.from(this.ancla.origen.x), q: Float64Array.from(this.ancla.origen.q) }; const c = this.ancla.c;
    this.posturas = posturas.map((p) => {
      const m = p.raiz; const q = Float64Array.from(this.juntas, (j, k) => Math.min(this.limites[k][1], Math.max(this.limites[k][0], (p.valores[j.u.id] ?? 0) * (j.u.declarada === "giro" ? RAD : 1))));
      return { nombre: p.nombre, q, x: [0, 1, 2].map((i) => m[i * 4] * c[0] + m[i * 4 + 1] * c[1] + m[i * 4 + 2] * c[2] + m[i * 4 + 3]), giro: cuaternion(m), alto: 0 };
    });
    // Cada postura, apoyada como la dejó su autor: en el suelo o por encima de él si está saltando.
    for (const p of this.posturas) { this._ponerRaiz(p.x, p.giro); this.q.set(p.q); this._colocar(); const h = this._bajo(true) - this.alza - this.zSuelo; p.alto = h > this.talla * 0.02 ? h : 0; }
    this.parejas = parejas(posturas.map((p) => p.nombre)); this.nivel = this.juntas.map((_, k) => (this.cadena.find((t) => t.k === k)?.a.nivel ?? 1) - 1); this.hondo = Math.max(1, ...this.nivel);
    this.viaje = null;      // { pasa, curvas, giro, alto, t, dura, a }
    this.funcion = null;    // { pasos: [[postura, espera]], k, espera }
    this.postura = this.posturas.findIndex((p) => p.q.every((x) => Math.abs(x) < 1e-6)); if (this.posturas.length) this.ponerEn(Math.max(0, this.postura));
  }

  _ponerRaiz(x, q) { const o = this.ancla.origen; o.x.set(x); o.q.set(q); }
  /** Coloca todo con el punto más bajo a `alto` del suelo. */
  _plantar(alto) {
    const o = this.ancla.origen; o.x[2] += this.talla * 4; this._colocar(); const d = this.zSuelo + alto - this._bajo(true);
    o.x[2] += d; for (const c of this.cuerpos) c.x[2] += d; this.alza = 0;
  }
  ponerEn(i) { const p = this.posturas[i]; this.viaje = null; this.postura = i; this.q.set(p.q); this.vq.fill(0); this._ponerRaiz(p.x, p.giro); this._plantar(p.alto); }

  /** Lo lejos que quedan dos juegos de articulaciones, sumando cuánto gira o avanza cada una. */
  _lejos(a, b) { let s = 0; for (let k = 0; k < this.n; k++) s += Math.abs(a[k] - b[k]) / (this.juntas[k].u.declarada === "giro" ? 1 : this.talla * 0.25); return s; }
  /** Las posturas que pillan de camino de `de` a la `i`: el huevo se cierra pasando por «a medio cerrar». */
  camino(de, i, usadas = new Set([i])) {
    const a = this.posturas[i].q; const d = this._lejos(de, a); let mejor = null;
    this.posturas.forEach((p, k) => { if (usadas.has(k) || this.parejas.some((x) => x[0] === k || x[1] === k)) return; // un paso no pilla de camino a ningún sitio
       const [x, y] = [this._lejos(de, p.q), this._lejos(p.q, a)]; if (x < d * 0.1 || y < d * 0.1 || x + y > d * 1.1) return; if (!mejor || Math.abs(x - y) < mejor.nota) mejor = { k, nota: Math.abs(x - y) }; });
    if (!mejor) return [i]; usadas.add(mejor.k); return [...this.camino(de, mejor.k, usadas), ...this.camino(this.posturas[mejor.k].q, i, usadas)];
  }

  /** Echa a andar hacia la postura `i` desde donde esté, sea cual sea. */
  irA(i, { prisa = 1 } = {}) {
    this.mano = this.guia = this.rumbo = null; this.motores.clear(); this.gravedad = 0;
    const o = this.ancla.origen; const ruta = this.camino(this.q, i).map((k) => this.posturas[k]); const aqui = { q: Float64Array.from(this.q), x: [...o.x], giro: [...o.q], alto: Math.max(0, this._bajo(true) - this.zSuelo) };
    const pasa = [aqui, ...ruta]; for (let k = 1; k < pasa.length; k++) if (pasa[k].giro.reduce((s, x, e) => s + x * pasa[k - 1].giro[e], 0) < 0) pasa[k] = { ...pasa[k], giro: pasa[k].giro.map((x) => -x) };
    const largo = [0]; for (let k = 1; k < pasa.length; k++) largo.push(largo[k - 1] + Math.max(1e-4, this._lejos(pasa[k - 1].q, pasa[k].q))); const t = largo.map((x) => x / largo.at(-1));
    let mayor = 0; for (let k = 0; k < this.n; k++) { let s = 0; for (let e = 1; e < pasa.length; e++) s += Math.abs(pasa[e].q[k] - pasa[e - 1].q[k]); mayor = Math.max(mayor, this.juntas[k].u.declarada === "giro" ? s : s / (this.talla * 0.3)); }
    const de = (f) => trazo(t, pasa.map(f));
    this.viaje = { a: i, t: 0, dura: Math.min(3.6, Math.max(0.5, 0.45 + mayor / 2.3)) / prisa, curvas: Array.from({ length: this.n }, (_, k) => de((p) => p.q[k])), x: [0, 1].map((e) => de((p) => p.x[e])), giro: [0, 1, 2, 3].map((e) => de((p) => p.giro[e])), alto: de((p) => p.alto) };
    this.postura = -1;
  }

  /** Todas las posturas, una detrás de otra, hasta que alguien diga basta. Las parejas se alternan: eso es andar. */
  solo(si) {
    if (!si) { this.funcion = null; return; }
    const pasos = []; const hechas = new Set(); const n = this.posturas.length;
    for (let i = 0; i < n; i++) {
      if (hechas.has(i)) continue; const par = this.parejas.find((p) => p[0] === i || p[1] === i);
      if (par) { hechas.add(par[0]); hechas.add(par[1]); const otro = par[0] === i ? par[1] : par[0]; for (let v = 0; v < 3; v++) pasos.push([i, 0], [otro, 0]); continue; }
      hechas.add(i); const [q, r] = [this.posturas[(i + n - 1) % n].q, this.posturas[(i + 1) % n].q]; const depaso = n > 2 && this._lejos(q, this.posturas[i].q) + this._lejos(this.posturas[i].q, r) < this._lejos(q, r) * 1.1;
      pasos.push([i, depaso ? 0 : QUIETA]);
    }
    const ya = pasos.findIndex(([i]) => i === this.postura); this.funcion = { pasos, k: ya < 0 ? pasos.length - 1 : ya, espera: ya < 0 ? 0 : pasos[ya][1], ciclo: false };
  }
  /** Una pareja sin parar: que camine. */
  alternar(p) { const [i, j] = this.parejas[p]; this.funcion = { pasos: [[i, 0], [j, 0]], k: 1, espera: 0, ciclo: p }; }

  /** Segundos que tarda en enseñarlas todas una vez. */
  get dura() {
    if (!this.posturas.length) return 0; const ya = { q: Float64Array.from(this.q), x: [...this.ancla.origen.x], g: [...this.ancla.origen.q], p: this.postura, v: this.viaje, f: this.funcion };
    this.ponerEn(0); this.solo(true); let s = 0; for (const [i, e] of this.funcion.pasos) { s += e; if (i !== this.postura) { this.irA(i); s += this.viaje.dura; this.ponerEn(i); } }
    this.q.set(ya.q); this._ponerRaiz(ya.x, ya.g); this._colocar(); this.postura = ya.p; this.viaje = ya.v; this.funcion = ya.f; return s;
  }
  /** Por dónde va, para los botones. */
  comoVa() { return { en: this.postura, va: this.viaje?.a ?? -1, solo: this.funcion?.ciclo === false, ciclo: typeof this.funcion?.ciclo === "number" ? this.funcion.ciclo : -1 }; }
  /** Deja de ir a ninguna parte y se queda como esté. */
  parar() { this.viaje = this.funcion = null; this.vq.fill(0); }
  avanzar(dt, pasos) {
    if (!this.viaje && this.funcion && dt > 0) { const f = this.funcion; f.espera -= dt; if (f.espera <= 0) { f.k = (f.k + 1) % f.pasos.length; const [i, e] = f.pasos[f.k]; f.espera = e; if (i !== this.postura) this.irA(i, { prisa: this.parejas.some((p) => p[0] === i || p[1] === i) ? 1.25 : 1 }); } }
    if (!this.viaje) { super.avanzar(dt, pasos); return; }
    const v = this.viaje; const antes = Float64Array.from(this.q); v.t += dt; const s = Math.min(1, v.t / v.dura); const cola = this.hondo > 1 ? COLA : 0;
    for (let k = 0; k < this.n; k++) { this.q[k] = v.curvas[k](suave((s - cola * this.nivel[k] / this.hondo) / (1 - cola))); this.vq[k] = dt > 0 ? (this.q[k] - antes[k]) / dt : 0; }
    const e = suave(s / (1 - cola * 0.5)); const o = this.ancla.origen; const g = v.giro.map((f) => f(e)); const l = Math.hypot(...g); o.x[0] = v.x[0](e); o.x[1] = v.x[1](e); o.q.set(g.map((x) => x / l));
    this._plantar(Math.max(0, v.alto(e))); this._ejes(); this._velocidades(); this.lista = []; this.reloj += dt;
    if (s >= 1) { this.postura = v.a; this.viaje = null; this.vq.fill(0); this._velocidades(); }
  }

  agarrar(pieza, p) { this.viaje = this.funcion = null; this.postura = -1; return super.agarrar(pieza, p); }
  motor(pieza, v) { this.viaje = this.funcion = null; this.postura = -1; return super.motor(pieza, v); }

  /** La caja que ocupan todas las posturas, para encuadrarlas. */
  alcance() {
    const ya = { q: Float64Array.from(this.q), x: [...this.ancla.origen.x], g: [...this.ancla.origen.q], p: this.postura }; const caja = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    this.posturas.forEach((_, i) => { this.ponerEn(i); const p = [0, 0, 0]; for (const c of this.cuerpos) for (const t of c.partes) { const { puntos } = this.piezas[t]; const salto = 3 * Math.max(1, Math.floor(puntos.length / 900)); for (let k = 0; k < puntos.length; k += salto) { c.aMundo([puntos[k], puntos[k + 1], puntos[k + 2]], p); for (let e = 0; e < 3; e++) { caja[e] = Math.min(caja[e], p[e]); caja[e + 3] = Math.max(caja[e + 3], p[e]); } } } });
    this.q.set(ya.q); this._ponerRaiz(ya.x, ya.g); this._colocar(); this.postura = ya.p; return caja;
  }

  /**
   * Repasa los caminos entre posturas seguidas y dice qué se atraviesa: `[{ a, b, hondo, donde, de, a_ }]`.
   * Va a trozos, como `planear`. Lo que ya se pisaba en pantalla no cuenta: eso se avisa aparte.
   */
  *repasar({ cortes = 7, fino = Math.max(0.8, this.talla * 0.004) } = {}) {
    const m = new Animado(this.piezas, this.visto, this.cerca, []); m.posturas = this.posturas; m.parejas = this.parejas; const n = this.piezas.length; const peor = new Map();
    const base = new Map(); for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) if (m.cuerpoDe[a] !== m.cuerpoDe[b] && cajasCerca(this.piezas[a].caja, this.piezas[b].caja, 0)) { const t = contacto(this.piezas[a], this.piezas[b], this.cerca(a, b), this.cerca(b, a)); if (t?.min < 0) base.set(a * 65536 + b, -t.min); }
    const mirar = function* (de, a_) {
      const cajas = this.piezas.map((p, i) => { const c = m.cuerpos[m.cuerpoDe[i]]; const g = p.caja; const s = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; const q = [0, 0, 0]; for (let e = 0; e < 8; e++) { c.aMundo([g[e & 1 ? 3 : 0], g[e & 2 ? 4 : 1], g[e & 4 ? 5 : 2]], q); for (let k = 0; k < 3; k++) { s[k] = Math.min(s[k], q[k]); s[k + 3] = Math.max(s[k + 3], q[k]); } } return s; });
      for (let a = 0; a < n; a++) { if (a % 6 === 5) yield; for (let b = a + 1; b < n; b++) {
        if (m.cuerpoDe[a] === m.cuerpoDe[b] || !cajasCerca(cajas[a], cajas[b], -fino)) continue; let hondo = 0; let donde = null;
        for (const [i, j] of [[a, b], [b, a]]) { const [A, B] = [m.cuerpos[m.cuerpoDe[i]], m.cuerpos[m.cuerpoDe[j]]]; const { puntos } = this.piezas[i]; const { forma, caja: g } = this.piezas[j]; const salto = 3 * Math.max(1, Math.floor(puntos.length / 3 / 220)); const w = [0, 0, 0]; const r = [0, 0, 0]; for (let k = 0; k < puntos.length; k += salto) { A.aMundo([puntos[k], puntos[k + 1], puntos[k + 2]], w); B.aReposo(w, r); if (r[0] < g[0] || r[1] < g[1] || r[2] < g[2] || r[0] > g[3] || r[1] > g[4] || r[2] > g[5]) continue; const d = -forma.distancia(r[0], r[1], r[2]); if (d > hondo && d < 1e5) { hondo = d; donde = [...w]; } } }
        const k = a * 65536 + b; const de_mas = hondo - (base.get(k) ?? 0); if (de_mas > fino && de_mas > (peor.get(k)?.hondo ?? 0)) peor.set(k, { a, b, hondo: de_mas, donde, de, a_ });
      } }
      yield;
    }.bind(this);
    const tramos = new Map(); this.posturas.forEach((p, i) => { const j = (i + 1) % this.posturas.length; let de = i; for (const k of this.camino(p.q, j)) { if (k !== de) tramos.set(Math.min(de, k) * 100 + Math.max(de, k), [de, k]); de = k; } });
    for (let i = 0; i < this.posturas.length; i++) { m.ponerEn(i); yield* mirar(i, i); }
    for (const [de, a_] of tramos.values()) { m.ponerEn(de); m.irA(a_); for (let c = 0; c < cortes && m.viaje; c++) { m.avanzar(m.viaje.dura / (cortes + 1)); yield* mirar(de, a_); } }
    return [...peor.values()].sort((x, y) => y.hondo - x.hondo);
  }
}

const cifra = (v) => v.toLocaleString("es", { maximumFractionDigits: 1 });
/** Lo que se atraviesa al moverse, en palabras y de más a menos. `humano(nombre)`: cómo se dice una postura. */
export function revisarPosturas(mundo, choques, humano = (x) => x) {
  const sin = (n) => n.replace(/ \d+$/, ""); const vistos = new Set(); const sal = [];
  for (const c of choques) {
    const [x, y] = [c.a, c.b].map((i) => mundo.piezas[i]); const k = [mundo.cuerpoDe[c.a], mundo.cuerpoDe[c.b]].sort().join(); if (vistos.has(k)) continue; vistos.add(k);
    const P = (i) => humano(mundo.posturas[i].nombre); const cuando = c.de === c.a_ ? `en la postura «${P(c.de)}»` : `al pasar de «${P(c.de)}» a «${P(c.a_)}»`;
    sal.push({ piezas: [c.a, c.b], donde: null, clase: "atraviesa", postura: c.a_, texto: `«${sin(x.nombre)}» se mete ${cifra(c.hondo)} mm en «${sin(y.nombre)}» ${cuando}` });
  }
  return sal.slice(0, 6);
}
