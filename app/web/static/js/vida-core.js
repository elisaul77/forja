// Forja — dar vida a un conjunto (ADR 0051), parte pura: entender cómo se unen las piezas y moverlas
// con sus choques de verdad. Sin DOM ni three.js: tests/web/vida-core.test.mjs.
//
// Nadie define las articulaciones: salen de la geometría. Un eje dentro de un agujero gira, una bola
// en su cuenco bascula, dos caras que se tocan van juntas hasta que se tira de ellas y lo demás
// (dientes, levas, topes, eslabones) lo decide el choque entre superficies.
//
// El motor es de cuerpos rígidos con posiciones (XPBD, Müller 2020) y muchos pasos pequeños.
// Unidades: mm, s, y masa en mm³ (densidad 1): las fuerzas se piden en veces el peso.
import { GRUPO, LEJOS, cajasCerca, cruz, ejesComunes, punto, rotulas, unidad, vecinos } from "./vida-malla.js?v=20261208";

export const G = 9810;
const TOCA = 0.035;      // mm: por debajo se considera que dos caras se tocan
const PISA = 0.35;       // mm: más que esto no es ajuste, es material compartido
const AJUSTADO = 0.03;   // mm de holgura radial por debajo de la que un eje va apretado

// ---------------- Lo que dicen los nombres ----------------

const OFICIOS = [
  ["rodamiento", /rodam|bearing|balero|(^|[_\s-])(6[0-3]|60[0-9]|62[0-9]|68[0-9]|69[0-9])\d?(zz|rs|2rs)?([_\s-]|$)/i],
  ["trinquete", /rueda.?libre|one.?way|unidirecc|freewheel|hf\d{4}|trinquete/i],
  ["resorte", /resorte|muelle|spring/i],
  ["", /pi[nñ][oó]n|engran|polea|soporte|tornill|\btapa|brida|carcasa/i], // «pinon_motor» no es el motor
  ["motor", /motor|nema|servo|stepper/i],
  ["eje", /(^|[_\s-])(eje|shaft|arbol|husillo|pasador|varilla)([_\s-]|$)/i],
  ["base", /bastidor|chasis|bancada|base|carcasa|carrocer|caja|cuerpo|frame|soporte/i],
];
/** Qué es una pieza según su nombre, o "" si no lo dice. */
export function oficio(nombre) {
  const n = String(nombre ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (/^(eje|shaft)/i.test(n)) return "eje";
  for (const [o, re] of OFICIOS) if (re.test(n)) return o;
  return "";
}

// ---------------- Cómo se unen ----------------

/** Lo cerca que están dos piezas en reposo y dónde se tocan. `da`, `db`: lo que dio `vecinos` en cada sentido. */
export function contacto(a, b, da, db) {
  let min = LEJOS; const toca = []; const pisa = { n: 0, c: [0, 0, 0] };
  for (const [p, { i, d }] of [[a, da], [b, db]]) for (let k = 0; k < i.length; k++) {
    if (d[k] < min) min = d[k];
    const o = i[k] * 3;
    if (d[k] < TOCA) toca.push([p.puntos[o], p.puntos[o + 1], p.puntos[o + 2]]);
    if (d[k] < -PISA) { pisa.n++; for (let e = 0; e < 3; e++) pisa.c[e] += p.puntos[o + e]; }
  }
  if (min === LEJOS) return null;
  const { lados, centro } = extension(toca);
  return { min, toca, ancho: lados[1], centro, pisa: pisa.n, dondePisa: pisa.n ? pisa.c.map((x) => x / pisa.n) : null };
}

/** Desviaciones de una nube de puntos en sus ejes principales, de mayor a menor. */
function extension(p) {
  if (p.length < 3) return { lados: [0, 0, 0], centro: p[0] ?? [0, 0, 0] };
  const c = [0, 1, 2].map((k) => p.reduce((s, q) => s + q[k], 0) / p.length);
  const S = new Float64Array(9);
  for (const q of p) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) S[i * 3 + j] += (q[i] - c[i]) * (q[j] - c[j]) / p.length;
  return { lados: propios(S).map((x) => Math.sqrt(Math.max(0, x))), centro: c };
}
/** Valores propios de una matriz simétrica 3×3, de mayor a menor (Jacobi). */
function propios(S) {
  const A = [...S];
  for (let v = 0; v < 12; v++) for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
    const o = A[p * 3 + q]; if (Math.abs(o) < 1e-14) continue;
    const t = 0.5 * Math.atan2(2 * o, A[q * 4] - A[p * 4]); const c = Math.cos(t); const s = Math.sin(t);
    for (let k = 0; k < 3; k++) { const x = A[k * 3 + p]; const y = A[k * 3 + q]; A[k * 3 + p] = c * x - s * y; A[k * 3 + q] = s * x + c * y; }
    for (let k = 0; k < 3; k++) { const x = A[p * 3 + k]; const y = A[q * 3 + k]; A[p * 3 + k] = c * x - s * y; A[q * 3 + k] = s * x + c * y; }
  }
  return [A[0], A[4], A[8]].sort((x, y) => y - x);
}

/** Ejes que comparten dos piezas, juntando los que van en la misma línea. */
function ejesDe(a, b) {
  const sal = [];
  for (const e of ejesComunes(a.cilindros, b.cilindros)) {
    const ya = sal.find((s) => Math.abs(punto(s.eje, e.eje)) > 0.9995 && fueraDeEje(s, e.c) < 0.15);
    if (!ya) { sal.push({ ...e, min: 0 - e.largo / 2, max: e.largo / 2 }); continue; }
    const d = punto(e.c.map((x, k) => x - ya.c[k]), ya.eje);
    ya.min = Math.min(ya.min, d - e.largo / 2); ya.max = Math.max(ya.max, d + e.largo / 2);
    ya.holgura = Math.min(ya.holgura, e.holgura); ya.r = Math.max(ya.r, e.r); ya.corto &&= e.corto; ya.entra = Math.max(ya.entra, e.entra);
  }
  for (const s of sal) { const m = (s.min + s.max) / 2; s.c = s.c.map((x, k) => x + s.eje[k] * m); s.largo = s.max - s.min; }
  return sal.sort((x, y) => y.largo * y.r - x.largo * x.r);
}
const fueraDeEje = (s, p) => { const d = p.map((x, k) => x - s.c[k]); const t = punto(d, s.eje); return Math.hypot(...d.map((x, k) => x - t * s.eje[k])); };

/** ¿Se estorban al girar `b` un ángulo sobre el eje de la unión? Devuelve lo que se clavan de más. */
function estorbo(a, b, u, angulo, base, avance = 0, muestra = 1500) {
  const [x, y, z] = u.eje; const c = Math.cos(angulo); const s = Math.sin(angulo); const t = 1 - c;
  const R = [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
  let peor = 0;
  for (const [p, q, R2, m] of [[b, a, R, avance], [a, b, [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]], -avance]]) {
    const { puntos } = p; const salto = Math.max(1, Math.floor(puntos.length / 3 / muestra));
    for (let i = 0; i < puntos.length; i += 3 * salto) {
      const dx = puntos[i] - u.c[0]; const dy = puntos[i + 1] - u.c[1]; const dz = puntos[i + 2] - u.c[2];
      const e = dx * x + dy * y + dz * z;
      if (e < -u.largo * 0.5 - u.r * 3 || e > u.largo * 0.5 + u.r * 3) continue;
      const w = [R2[0] * dx + R2[1] * dy + R2[2] * dz + u.c[0] + m * x, R2[3] * dx + R2[4] * dy + R2[5] * dz + u.c[1] + m * y, R2[6] * dx + R2[7] * dy + R2[8] * dz + u.c[2] + m * z];
      const g = q.caja; if (w[0] < g[0] || w[1] < g[1] || w[2] < g[2] || w[0] > g[3] || w[1] > g[4] || w[2] > g[5]) continue;
      const d = q.forma.exacta(w[0], w[1], w[2], 1.5);
      if (d < 1.4 && -d - base > peor) peor = -d - base;
    }
  }
  return peor;
}

/** Cuánto puede deslizar `b` sobre `a` a lo largo del eje, `[menos, más]` en mm, si hay un tope que lo retenga. */
function recorrido(a, b, u) {
  const base = Math.max(0.03, -u.min) + 0.05;
  const giros = [0, 0.25, -0.25].filter((g) => !g || estorbo(a, b, u, g, base, 0, 500) <= 0);
  return [-1, 1].map((lado) => {
    let libre = 0;
    for (const s of [0.25, 0.5, 0.8, 1.2, 1.8, 2.6, 3.6, 5]) { if (giros.every((g) => estorbo(a, b, u, g, base, lado * s, 500) > 0)) return lado * libre; libre = s; }
    return lado * Infinity;
  });
}

/** El eje de una pieza redonda (engranaje, polea, rueda) con agujero en su centro, o null. */
function ejeCentral(p) {
  const L = [0, 1, 2].map((k) => p.caja[k + 3] - p.caja[k]); const m = [0, 1, 2].map((k) => (p.caja[k] + p.caja[k + 3]) / 2);
  for (const c of p.cilindros) {
    if (!c.hueco) continue; const k = [0, 1, 2].find((q) => Math.abs(c.eje[q]) > 0.999); if (k === undefined) continue;
    const [i, j] = [(k + 1) % 3, (k + 2) % 3]; const radio = (L[i] + L[j]) / 4;
    if (Math.abs(L[i] - L[j]) < radio * 0.16 && Math.hypot(c.c[i] - m[i], c.c[j] - m[j]) < radio * 0.08 && c.r < radio * 0.9) return { c: c.c, eje: c.eje, radio };
  }
  return null;
}

/** El eje de una rueda que engrana, metido sin holgura en lo que sujeta el motor: así no gira. Se avisa y se le deja girar. */
function clavados(piezas, uniones) {
  const montados = uniones.filter((u) => u.tipo === "motor" && u.enchufa).map((u) => u.motor); if (!montados.length) return;
  const ruedas = new Set(uniones.filter((u) => u.engrana).flatMap((u) => [u.a, u.b]));
  const ejes = new Set(uniones.filter((u) => u.tipo === "apretada" && ruedas.has(u.a) !== ruedas.has(u.b)).map((u) => (ruedas.has(u.a) ? u.b : u.a)));
  const fijas = new Set(montados); let crece = true;
  while (crece) { crece = false; for (const u of uniones) if (["pegada", "fundida"].includes(u.tipo) && fijas.has(u.a) !== fijas.has(u.b)) { fijas.add(u.a); fijas.add(u.b); crece = true; } }
  for (const u of uniones) if (u.tipo === "apretada") for (const [e, x] of [[u.a, u.b], [u.b, u.a]]) if (ejes.has(e) && fijas.has(x) && !fijas.has(e)) { u.tipo = "libre"; u.clavado = e; u.sinChoque = true; }
}

/**
 * Entiende el conjunto. `piezas`: `[{ nombre, ...preparar(pos) }]`. Devuelve las uniones
 * `{ a, b, tipo, c, eje, r, largo, holgura, … }` con tipo:
 *  - `libre`: eje en agujero, gira y desliza · `motor`: igual, y es el eje de un motor
 *  - `trinquete`: gira solo en un sentido · `rotula`: bola en cuenco · `resorte`
 *  - `apretada` y `pegada`: van juntas hasta que se tira de una · `fundida`: comparten material
 * `cerca(a, b)`: puntos de `a` junto a `b`, si ya se calcularon en otro hilo. `mirar(a, b)`: parejas que interesan.
 */
export function entender(piezas, cerca = (a, b) => vecinos(piezas[b].forma, piezas[a]), mirar = () => true) {
  const n = piezas.length; const uniones = []; const oficios = piezas.map((p) => oficio(p.nombre));
  const cercanas = [];
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
    if (!mirar(a, b) || !cajasCerca(piezas[a].caja, piezas[b].caja, 0.6)) continue;
    const t = contacto(piezas[a], piezas[b], cerca(a, b), cerca(b, a));
    const ejes = ejesDe(piezas[a], piezas[b]);
    const bolas = ejes.length ? [] : rotulas(piezas[a].bolas, piezas[b].bolas);
    if (t || ejes.length || bolas.length) cercanas.push({ a, b, t: t ?? { min: 1, toca: [], ancho: 0, centro: [0, 0, 0], pisa: 0 }, ejes, bolas });
  }
  const es = (u, o) => (oficios[u.a] === o ? u.a : oficios[u.b] === o ? u.b : -1);
  // Un aro apretado por dentro y por fuera entre dos piezas distintas hace de rodamiento, se llame como se llame.
  const aros = new Map();
  for (const u of cercanas) for (const e of u.ejes) if (e.holgura < AJUSTADO) for (const [yo, otro] of [[u.a, u.b], [u.b, u.a]]) {
    const dentro = piezas[yo].cilindros.some((c) => c.hueco && Math.abs(c.r - e.r - e.holgura) < 0.05 && fueraDeEje(e, c.c) < 0.1);
    const m = aros.get(yo) ?? { dentro: new Set(), fuera: new Set(), v: piezas[yo].volumen }; aros.set(yo, m);
    m[dentro ? "dentro" : "fuera"].add(otro);
  }
  const rueda = (i) => oficios[i] === "rodamiento" || (oficios[i] === "" && aros.get(i)?.dentro.size > 0 && aros.get(i).fuera.size > 0 && [...aros.get(i).fuera].every((x) => piezas[x].volumen > piezas[i].volumen * 3));

  for (const u of cercanas) {
    const { a, b, t } = u; const base = { a, b, min: t.min, toca: t.toca.length, sinChoque: false };
    if (es(u, "resorte") >= 0) { uniones.push({ ...base, tipo: "roce", sinChoque: true }); continue; }
    const e = u.ejes[0];
    if (e) {
      const eje = { ...base, c: e.c, eje: e.eje, r: e.r, largo: e.largo, holgura: e.holgura, corto: e.corto, entra: e.entra };
      const aro = rueda(a) ? a : rueda(b) ? b : -1;
      const m = es(u, "motor"); const tr = es(u, "trinquete");
      const yoAdentro = (i) => piezas[i].cilindros.some((c) => c.hueco && Math.abs(c.r - e.r - e.holgura) < 0.05 && fueraDeEje(e, c.c) < 0.1);
      if (u.ejes.length > 1 && !u.ejes.some((x) => x !== e && Math.abs(punto(x.eje, e.eje)) < 0.9995) && u.ejes.some((x) => fueraDeEje(e, x.c) > 0.3 && x.largo > 1)) uniones.push({ ...eje, tipo: "pegada", porque: "varios ejes" });
      else if (tr >= 0 && yoAdentro(tr)) uniones.push({ ...eje, tipo: "trinquete", dentro: tr === a ? b : a, sentido: 1 });
      else if (tr >= 0) uniones.push({ ...eje, tipo: "apretada" });
      else if (m >= 0 && !yoAdentro(m) && e.holgura < 0.15) uniones.push({ ...eje, tipo: "motor", motor: m, enchufa: true });
      else if (e.holgura >= AJUSTADO || e.corto || (aro >= 0 && yoAdentro(aro))) uniones.push({ ...eje, tipo: "libre", rodamiento: aro >= 0 });
      else uniones.push({ ...eje, tipo: "apretada", sinChoque: t.min < -PISA });
      continue;
    }
    if (u.bolas.length) { const s = u.bolas.reduce((x, y) => (y.cubre > x.cubre ? y : x)); uniones.push({ ...base, tipo: "rotula", c: s.c, r: s.r, holgura: Math.max(0, s.holgura), sinChoque: t.min < -PISA }); continue; }
    if (t.min < -PISA) { uniones.push({ ...base, tipo: "fundida", c: t.dondePisa }); continue; }
    const talla = Math.min(piezas[a].forma.talla, piezas[b].forma.talla);
    if (t.min < TOCA && t.ancho > Math.max(0.35, talla * 0.012)) {
      // El eje que sale de un motor toca su cara, y no por eso está soldado a él.
      const m = es(u, "motor"); const otro = m === a ? b : a;
      const giro = m >= 0 && piezas[otro].cilindros.filter((c) => !c.hueco && c.vuelta > 0.8).sort((x, y) => (y.t1 - y.t0) - (x.t1 - x.t0))[0];
      if (giro && (oficios[otro] === "eje" || (giro.t1 - giro.t0 > giro.r * 4 && piezas[otro].volumen < piezas[m].volumen))) uniones.push({ ...base, tipo: "motor", motor: m, c: [...giro.c], eje: giro.eje, r: giro.r, largo: Math.max(giro.r * 4, (giro.t1 - giro.t0) * 0.5), holgura: 0 });
      else uniones.push({ ...base, tipo: "pegada", c: t.centro, ancho: t.ancho });
    } else uniones.push({ ...base, tipo: "roce" });
  }
  // Un eje con cara plana, chaveta o estrías no gira en su agujero aunque quepa.
  for (const u of uniones) if (u.tipo === "libre" || u.tipo === "trinquete") {
    const tope = Math.max(0.05, -u.min) + 0.05 + u.r * 0.02;
    if ([0.12, 0.3].some((g) => estorbo(piezas[u.a], piezas[u.b], u, g, tope) > 0) && [-0.12, -0.3].some((g) => estorbo(piezas[u.a], piezas[u.b], u, g, tope) > 0)) {
      if (u.tipo === "libre" && [0.12, -0.12].every((g) => estorbo(piezas[u.a], piezas[u.b], u, g, tope) > 0)) { u.tipo = "pegada"; u.porque = "encajan"; }
    }
  }
  // Dos ruedas que se tocan por el canto y tienen cada una su eje engranan: no van pegadas.
  for (const u of uniones) if (u.tipo === "pegada" && !u.porque) {
    const x = ejeCentral(piezas[u.a]); const y = ejeCentral(piezas[u.b]);
    if (x && y && Math.abs(punto(x.eje, y.eje)) > 0.999 && fueraDeEje(x, y.c) > Math.max(x.radio, y.radio)) { u.tipo = "roce"; u.engrana = true; }
  }
  // Un motor que trae su eje en el mismo sólido: gira lo que va en la punta fina; donde se apoya su cuerpo, está montado.
  for (const m of new Set(uniones.filter((u) => u.tipo === "motor").map((u) => u.motor))) {
    const suyas = uniones.filter((u) => u.tipo === "motor" && u.motor === m && u.enchufa).sort((x, y) => x.r - y.r);
    suyas.forEach((u, i) => { if (i || piezas[u.a === m ? u.b : u.a].volumen > piezas[m].volumen) { u.tipo = "pegada"; u.porque = "montado"; } });
  }
  clavados(piezas, uniones);
  for (const u of uniones) if (u.tipo === "libre" || u.tipo === "trinquete") u.tramo = recorrido(piezas[u.a], piezas[u.b], u);
  // Dos ruedas libres en la misma máquina trabajan en sentidos opuestos: una por cada giro del motor.
  uniones.filter((u) => u.tipo === "trinquete").forEach((u, i) => { u.sentido = i % 2 ? -1 : 1; });
  resortes(piezas, oficios, uniones);
  return { uniones, oficios };
}

/**
 * Pone por delante las articulaciones que el documento ya tenía: `[{ a, b, tipo, origen, eje, limites }]`
 * con tipo `fijo`, `giro` (límites en radianes desde donde está) o `deslizamiento` (en mm).
 */
export function conDeclaradas({ uniones, oficios }, declaradas, piezas) {
  for (const d of declaradas) {
    const u = uniones.find((x) => x.tipo !== "resorte" && ((x.a === d.a && x.b === d.b) || (x.a === d.b && x.b === d.a))) ?? { min: 1, toca: 0 };
    if (!uniones.includes(u)) uniones.push(u);
    const r = Math.max(2, Math.min(piezas[d.a].forma.talla, piezas[d.b].forma.talla) * 0.08);
    if (d.tipo === "fijo") Object.assign(u, { a: d.a, b: d.b, tipo: "pegada", c: d.origen, sinChoque: false });
    else Object.assign(u, { a: d.a, b: d.b, tipo: "libre", declarada: d.tipo, limites: d.limites, c: d.origen, eje: d.eje, r, largo: r * 4, holgura: 0, corto: false, sinChoque: true });
  }
  // Entre piezas que el documento ya une, lo que Forja suponía sobra: soldaría o torcería lo que está dicho.
  const padre = piezas.map((_, i) => i); const raiz = (i) => (padre[i] === i ? i : raiz(padre[i])); for (const d of declaradas) padre[raiz(d.a)] = raiz(d.b);
  const dichas = new Set(declaradas.map((d) => Math.min(d.a, d.b) * 65536 + Math.max(d.a, d.b)));
  for (const u of uniones) if (["fundida", "pegada", "apretada", "libre", "rotula"].includes(u.tipo) && raiz(u.a) === raiz(u.b) && !dichas.has(Math.min(u.a, u.b) * 65536 + Math.max(u.a, u.b))) { u.sinChoque ||= u.tipo !== "pegada"; u.tipo = "roce"; }
  return { uniones, oficios };
}

// ---------------- Lo que conviene revisar ----------------

const cifra = (v) => v.toLocaleString("es", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Avisos sobre el conjunto, de más a menos grave: `[{ piezas: [i, j], texto, donde, clase }]`. */
export function revisar(piezas, uniones, mundo) {
  const N = (i) => `«${piezas[i].nombre}»`; const sal = []; const visto = new Set();
  const poner = (peso, clase, lista, donde, texto) => { const k = clase + lista.map((i) => piezas[i].nombre.replace(/[_\s-]?[T]?\d+$/, "")).join(); const ya = sal.find((x) => x.k === k); if (ya) { ya.veces++; return; } if (visto.has(k)) return; visto.add(k); sal.push({ k, peso, clase, piezas: lista, donde, texto, veces: 1 }); };
  for (const u of uniones) {
    if (u.declarada || u.tipo === "resorte") continue;
    const eje = u.eje && (piezas[u.a].cilindros.some((c) => !c.hueco && Math.abs(c.r - u.r) < 0.03 && fueraDeEje(u, c.c) < 0.3) ? u.a : u.b); const otra = eje === u.a ? u.b : u.a;
    if (u.clavado !== undefined) poner(0, "clavado", [u.clavado, u.clavado === u.a ? u.b : u.a], u.c, `${N(u.clavado)} entra sin holgura en ${N(u.clavado === u.a ? u.b : u.a)}, que no se mueve: así no gira. Dale unas décimas`);
    else if (u.corto) poner(0, "corto", [eje, otra], u.c, `${N(eje)} llega hasta ${N(otra)} pero ${u.entra > 0.02 ? `solo entra ${cifra(u.entra)} mm` : "no entra"}: nada lo sujeta por ahí`);
    else if (u.eje && (u.tipo === "trinquete" || u.rodamiento) && u.holgura > 0.12) poner(1, "baila", [eje, otra], u.c, `${N(eje)} baila dentro de ${N(otra)}: sobran ${cifra(u.holgura * 2)} mm de diámetro`);
    else if (u.tipo === "rotula" && u.min < -PISA) poner(1, "pisa", [u.a, u.b], u.c, `${N(u.a)} y ${N(u.b)} se pisan ${cifra(-u.min)} mm: impresas juntas saldrían pegadas`);
    else if (["roce", "libre", "rotula"].includes(u.tipo) && !mundo.maquina && u.min > 0 && u.min < 0.2) poner(3, "justo", [u.a, u.b], u.c, `Entre ${N(u.a)} y ${N(u.b)} hay ${cifra(u.min)} mm: impresas juntas pueden salir pegadas`);
  }
  if (mundo.maquina && mundo.juntas.length) {
    const unidas = new Set(mundo.cuerpos.filter((c) => c.fijo)); let crece = true;
    while (crece) { crece = false; for (const j of mundo.juntas) if (unidas.has(j.A) !== unidas.has(j.B)) { unidas.add(j.A); unidas.add(j.B); crece = true; } }
    for (const c of mundo.cuerpos) if (!unidas.has(c)) { const p = c.partes.reduce((x, y) => (piezas[y].volumen > piezas[x].volumen ? y : x)); poner(2, "suelta", [p], piezas[p].centro, `${N(p)} no está sujeta a nada`); }
  }
  else {
    // En una cadena de piezas articuladas, la que no se une a ninguna se queda en el suelo.
    const unida = new Set(uniones.filter((u) => u.tipo !== "roce" || u.toca).flatMap((u) => [u.a, u.b]));
    if (unida.size > 2 && unida.size > piezas.length * 0.6) piezas.forEach((p, i) => { if (!unida.has(i)) poner(0, "suelta", [i], p.centro, `${N(i)} no se une a ninguna otra: al cogerlo se queda atrás`); });
  }
  for (const s of sal) if (s.veces > 1) s.texto += ` (y ${s.veces - 1 === 1 ? "otra pareja igual" : `otras ${s.veces - 1} parejas iguales`})`;
  return sal.sort((x, y) => x.peso - y.peso).slice(0, 8).map(({ k, peso, veces, ...r }) => r);
}

/** Cada resorte une las dos piezas que tiene en sus puntas. */
function resortes(piezas, oficios, uniones) {
  piezas.forEach((p, i) => {
    if (oficios[i] !== "resorte") return;
    const L = [0, 1, 2].map((k) => p.caja[k + 3] - p.caja[k]);
    // El eje de una espiral es el que deja los otros dos lados iguales.
    const e = [0, 1, 2].map((k) => Math.abs(L[(k + 1) % 3] - L[(k + 2) % 3]) / Math.max(L[(k + 1) % 3], L[(k + 2) % 3])); const k = e.indexOf(Math.min(...e));
    const m = [0, 1, 2].map((q) => (p.caja[q] + p.caja[q + 3]) / 2);
    const puntas = [p.caja[k], p.caja[k + 3]].map((v) => { const q = [...m]; q[k] = v; return q; });
    const quien = puntas.map((q) => {
      let mejor = -1; let d = Math.max(1.5, L[(k + 1) % 3] * 0.6);
      piezas.forEach((o, j) => { if (j === i || oficios[j] === "resorte" || /filament/i.test(o.nombre)) return; const x = Math.abs(o.forma.exacta(...q, d + 1)); if (x < d) { d = x; mejor = j; } });
      return mejor;
    });
    if (quien[0] >= 0 && quien[1] >= 0 && quien[0] !== quien[1]) uniones.push({ a: quien[0], b: quien[1], tipo: "resorte", resorte: i, pa: puntas[0], pb: puntas[1], reposo: L[k], sinChoque: false });
  });
}

// ---------------- Mates de cuerpos rígidos ----------------

const giraA = (R, x, y, z, s) => { s[0] = R[0] * x + R[1] * y + R[2] * z; s[1] = R[3] * x + R[4] * y + R[5] * z; s[2] = R[6] * x + R[7] * y + R[8] * z; };

class Cuerpo {
  constructor(partes) {
    this.partes = partes; this.x = new Float64Array(3); this.x0 = new Float64Array(3); this.c = new Float64Array(3);
    this.q = Float64Array.of(0, 0, 0, 1); this.q0 = Float64Array.of(0, 0, 0, 1);
    this.R = Float64Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1); this.R0 = this.R.slice();
    this.v = new Float64Array(3); this.w = new Float64Array(3); this.I = new Float64Array(9); this.Iw = new Float64Array(9);
    this.im = 0; this.masa = 0; this.radio = 1; this.fijo = false; this.suelo = null;
  }

  /** Reparte la masa de sus piezas. El centro se da en coordenadas de reposo. */
  pesar(piezas) {
    let m = 0; const c = [0, 0, 0];
    for (const i of this.partes) { const p = piezas[i]; m += p.volumen; for (let k = 0; k < 3; k++) c[k] += p.volumen * p.centro[k]; }
    for (let k = 0; k < 3; k++) c[k] /= m;
    const J = new Float64Array(9);
    for (const i of this.partes) {
      const p = piezas[i]; const d = p.centro.map((x, k) => x - c[k]); const d2 = punto(d, d);
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) J[a * 3 + b] += p.inercia[a * 3 + b] + p.volumen * ((a === b ? d2 : 0) - d[a] * d[b]);
    }
    // Una aguja casi no opone inercia a girar sobre sí: se le pone un mínimo para que no vibre.
    const traza = (J[0] + J[4] + J[8]) / 3; for (const k of [0, 4, 8]) J[k] += traza * 0.04;
    this.masa = m; this.c.set(c); this.J = J; this.Iinv = inversa(J); this.radio = 0;
    for (const i of this.partes) { const g = piezas[i].caja; for (let e = 0; e < 8; e++) this.radio = Math.max(this.radio, Math.hypot(g[e & 1 ? 3 : 0] - c[0], g[e & 2 ? 4 : 1] - c[1], g[e & 4 ? 5 : 2] - c[2])); }
    this.im = this.fijo ? 0 : 1 / m;
    return this;
  }

  girado() {
    const [x, y, z, w] = this.q; const R = this.R;
    R[0] = 1 - 2 * (y * y + z * z); R[1] = 2 * (x * y - z * w); R[2] = 2 * (x * z + y * w);
    R[3] = 2 * (x * y + z * w); R[4] = 1 - 2 * (x * x + z * z); R[5] = 2 * (y * z - x * w);
    R[6] = 2 * (x * z - y * w); R[7] = 2 * (y * z + x * w); R[8] = 1 - 2 * (x * x + y * y);
  }

  inercial() {
    if (this.fijo) { this.Iw.fill(0); return; }
    const { R, Iinv: J, Iw } = this;
    for (let a = 0; a < 3; a++) {
      const p = R[a * 3] * J[0] + R[a * 3 + 1] * J[3] + R[a * 3 + 2] * J[6]; const q = R[a * 3] * J[1] + R[a * 3 + 1] * J[4] + R[a * 3 + 2] * J[7]; const r = R[a * 3] * J[2] + R[a * 3 + 1] * J[5] + R[a * 3 + 2] * J[8];
      for (let b = 0; b < 3; b++) Iw[a * 3 + b] = p * R[b * 3] + q * R[b * 3 + 1] + r * R[b * 3 + 2];
    }
  }

  /** Gira el cuerpo un vector pequeño (radianes, mundo). */
  girar(x, y, z) {
    const q = this.q; const [a, b, c, d] = q;
    q[0] = a + 0.5 * (x * d + y * c - z * b); q[1] = b + 0.5 * (y * d + z * a - x * c); q[2] = c + 0.5 * (z * d + x * b - y * a); q[3] = d - 0.5 * (x * a + y * b + z * c);
    const l = 1 / Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]); q[0] *= l; q[1] *= l; q[2] *= l; q[3] *= l;
    this.girado();
  }

  /** Punto en reposo → mundo. */
  aMundo(p, s = [0, 0, 0]) { giraA(this.R, p[0] - this.c[0], p[1] - this.c[1], p[2] - this.c[2], s); s[0] += this.x[0]; s[1] += this.x[1]; s[2] += this.x[2]; return s; }
  aReposo(p, s = [0, 0, 0]) { const R = this.R; const x = p[0] - this.x[0]; const y = p[1] - this.x[1]; const z = p[2] - this.x[2]; s[0] = R[0] * x + R[3] * y + R[6] * z + this.c[0]; s[1] = R[1] * x + R[4] * y + R[7] * z + this.c[1]; s[2] = R[2] * x + R[5] * y + R[8] * z + this.c[2]; return s; }
}

function inversa(m) {
  const [a, b, c, d, e, f, g, h, i] = m; const D = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return Float64Array.of((e * i - f * h) / D, (c * h - b * i) / D, (b * f - c * e) / D, (f * g - d * i) / D, (a * i - c * g) / D, (c * d - a * f) / D, (d * h - e * g) / D, (b * g - a * h) / D, (a * e - b * d) / D);
}

// ---------------- El mundo ----------------

const VACIO = { i: [], d: [] };
const TOPE = 120;        // puntos de contacto por pareja y lado
const JUNTAS = new Set(["apretada", "pegada", "fundida"]);

/** Suma a la junta `j` el recorrido de una unión, visto como avance de `j.B` sobre `j.A` por `j.eje`. */
function acotar(j, u, cuerpoDeA) {
  j.tramo ??= [-Infinity, Infinity]; if (!u.tramo || !j.eje) return;
  const s = Math.sign(punto(j.eje, u.eje)) * (cuerpoDeA === j.A ? 1 : -1); const t = s > 0 ? u.tramo : [-u.tramo[1], -u.tramo[0]];
  j.tramo = [Math.max(j.tramo[0], t[0]), Math.min(j.tramo[1], t[1])];
}

export class Mundo {
  /**
   * `piezas` y lo que devuelve `entender`. `base`: índice de la pieza que se queda quieta, -1 si
   * ninguna, o sin dar para que lo decida.
   */
  constructor(piezas, { uniones, oficios }, { base } = {}) {
    this.piezas = piezas; this.oficios = oficios;
    this.uniones = uniones.map((u) => ({ ...u, activa: true }));
    this.talla = 1; const caja = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const p of piezas) for (let k = 0; k < 3; k++) { caja[k] = Math.min(caja[k], p.caja[k]); caja[k + 3] = Math.max(caja[k + 3], p.caja[k + 3]); }
    this.caja = caja; this.talla = Math.hypot(caja[3] - caja[0], caja[4] - caja[1], caja[5] - caja[2]);
    this.zSuelo = caja[2]; this.conSuelo = true;
    this.gravedad = 0; this.roce = 0.25; this.reloj = 0;
    this.cuerpoDe = new Int32Array(piezas.length); this.mano = null; this.golpes = []; this.motores = new Map();
    this.pares = new Map(); this.sinChoque = new Set(); this.tolerancia = new Map();
    for (const u of this.uniones) {
      const k = this._clave(u.a, u.b);
      if (u.tipo === "resorte") continue;
      if (u.sinChoque) this.sinChoque.add(k);
      if (u.min < 1) this.tolerancia.set(k, Math.min(PISA + 0.05, Math.max(0, -u.min)));
    }
    piezas.forEach((_, i) => { if (oficios[i] === "resorte") for (let j = 0; j < piezas.length; j++) this.sinChoque.add(this._clave(i, j)); });
    this._agrupar();
    this._repartir(base);
    this._t = [new Float64Array(3), new Float64Array(3), new Float64Array(3), new Float64Array(3)];
  }

  _clave(a, b) { return a < b ? a * 65536 + b : b * 65536 + a; }

  /** Qué piezas van en bloque: las fundidas siempre; las demás, si no sueldan los dos lados de un eje. */
  _agrupar(desde = null) {
    const n = this.piezas.length; const padre = Int32Array.from({ length: n }, (_, i) => i);
    const raiz = (i) => { while (padre[i] !== i) i = padre[i] = padre[padre[i]]; return i; };
    const vivas = this.uniones.filter((u) => u.activa);
    const moviles = vivas.filter((u) => ["libre", "motor", "trinquete", "rotula", "resorte"].includes(u.tipo));
    const juntar = (u) => {
      const a = raiz(u.a); const b = raiz(u.b); if (a === b) return;
      if (u.tipo !== "fundida" && moviles.some((m) => { const x = raiz(m.a); const y = raiz(m.b); return (x === a && y === b) || (x === b && y === a); })) return;
      padre[a] = b;
    };
    const peso = { fundida: 0, apretada: 1, pegada: 2 };
    vivas.filter((u) => JUNTAS.has(u.tipo)).sort((x, y) => peso[x.tipo] - peso[y.tipo] || (y.toca ?? 0) - (x.toca ?? 0)).forEach(juntar);
    this.piezas.forEach((_, i) => { if (this.oficios[i] === "resorte") padre[i] = i; });
    const grupos = new Map();
    for (let i = 0; i < n; i++) { const r = raiz(i); if (!grupos.has(r)) grupos.set(r, []); grupos.get(r).push(i); }
    const viejos = this.cuerpos; const de = this.cuerpoDe.slice();
    this.cuerpos = [...grupos.values()].map((lista) => {
      const c = new Cuerpo(lista);
      const antes = viejos?.[de[lista[0]]];
      if (antes) {
        // La pieza sigue donde estaba: el cuerpo nuevo hereda el movimiento del viejo.
        c.fijo = antes.fijo && lista.includes(antes.ancla ?? -1); if (c.fijo) c.ancla = antes.ancla;
        c.pesar(this.piezas); antes.aMundo(c.c, c.x); c.q.set(antes.q); c.girado();
        const r = [0, 1, 2].map((k) => c.x[k] - antes.x[k]); const g = cruz(antes.w, r);
        for (let k = 0; k < 3; k++) { c.v[k] = antes.v[k] + g[k]; c.w[k] = antes.w[k]; }
      } else { c.pesar(this.piezas); c.x.set(c.c); }
      if (this.oficios[lista[0]] === "resorte") { c.adorno = c.fijo = true; c.im = 0; }
      c.inercial();
      return c;
    });
    this.cuerpos.forEach((c, i) => { for (const p of c.partes) this.cuerpoDe[p] = i; });
    this._preparar();
  }

  /** Decide quién se queda quieto y si hay gravedad. */
  _repartir(base) {
    const vale = (c) => c.masa * (c.partes.some((p) => this.oficios[p] === "base") ? 2 : 1) * (1 + this.juntas.filter((j) => j.A === c || j.B === c).length * 0.3);
    const mayor = this.cuerpos.filter((c) => !c.adorno).reduce((x, y) => (vale(y) > vale(x) ? y : x), this.cuerpos[0]);
    // Una máquina tiene un cuerpo que se queda quieto. Si todo son eslabones sueltos, es un juguete: se coge y cuelga.
    const seria = this.uniones.some((u) => u.declarada || ["motor", "trinquete", "resorte", "apretada"].includes(u.tipo) || u.rodamiento || (u.tipo === "pegada" && !u.porque));
    this.maquina = base === undefined ? seria || this.cuerpos.length === 1 || this.uniones.length === 0 : base >= 0;
    if (base >= 0) this.fijar(base, true);
    else if (this.maquina && base === undefined) this.fijar(mayor.partes.reduce((x, y) => (this.piezas[y].volumen > this.piezas[x].volumen ? y : x)), true);
    this.gravedad = this.maquina ? 0 : 1;
    if (this.maquina && this.juntas.length) this._sujetarSueltas();
  }

  /** En una máquina, la pieza que nada retiene se queda con la vecina más cercana (un eje entre dos paredes). */
  _sujetarSueltas() {
    const unidas = new Set(); const cola = this.cuerpos.filter((c) => c.fijo && !c.adorno);
    for (const c of cola) unidas.add(c);
    while (cola.length) { const c = cola.pop(); for (const j of this.juntas) if (j.u.tipo !== "resorte") for (const [x, y] of [[j.A, j.B], [j.B, j.A]]) if (x === c && !unidas.has(y)) { unidas.add(y); cola.push(y); } }
    let algo = false;
    for (const u of this.uniones.filter((x) => x.tipo === "roce" && !x.sinChoque && x.min < 0.3).sort((x, y) => x.min - y.min)) {
      const A = this.cuerpos[this.cuerpoDe[u.a]]; const B = this.cuerpos[this.cuerpoDe[u.b]];
      if (A === B || unidas.has(A) === unidas.has(B)) continue;
      const suelta = unidas.has(A) ? B : A;
      if (!suelta.partes.some((p) => this.oficios[p] === "eje" || this.piezas[p].cilindros.some((c) => !c.hueco && c.t1 - c.t0 > c.r * 5))) continue;
      u.tipo = "pegada"; u.supuesta = true; unidas.add(suelta); algo = true;
    }
    if (algo) this._agrupar();
  }

  fijar(pieza, si) {
    const c = this.cuerpos[this.cuerpoDe[pieza]]; if (c.adorno) return; c.fijo = si; c.ancla = si ? pieza : undefined;
    c.im = si ? 0 : 1 / c.masa; c.v.fill(0); c.w.fill(0); c.inercial(); this._preparar();
  }
  fija(pieza) { return this.cuerpos[this.cuerpoDe[pieza]].fijo; }

  /** Uniones que trabajan entre cuerpos distintos, listas para resolver. */
  _preparar() {
    this.juntas = []; const vistos = [];
    for (const u of this.uniones) {
      if (!u.activa || !["libre", "motor", "trinquete", "rotula", "resorte", "apretada"].includes(u.tipo)) continue;
      const A = this.cuerpos[this.cuerpoDe[u.a]]; const B = this.cuerpos[this.cuerpoDe[u.b]];
      if (A === B) continue;
      if (u.tipo !== "resorte" && u.eje) {
        // Dos agujeros del mismo bloque sobre el mismo eje son una sola articulación, más larga.
        const ya = vistos.find((j) => ((j.A === A && j.B === B) || (j.A === B && j.B === A)) && j.u.eje && Math.abs(punto(j.u.eje, u.eje)) > 0.9995 && fueraDeEje(j.u, u.c) < 0.2);
        if (ya) {
          const d = punto(u.c.map((x, k) => x - ya.c[k]), ya.eje); const bajo = Math.min(-ya.media, d - u.largo / 2); const alto = Math.max(ya.media, d + u.largo / 2);
          ya.c = ya.c.map((x, k) => x + ya.eje[k] * (bajo + alto) / 2); ya.media = (alto - bajo) / 2; ya.juego = Math.min(ya.juego, Math.max(0, u.holgura)); acotar(ya, u, A);
          if (u.tipo === "motor" || u.tipo === "trinquete") { ya.u = u; if (ya.A !== A) { ya.A = A; ya.B = B; ya.tramo = [-ya.tramo[1], -ya.tramo[0]]; } }
          continue;
        }
      }
      const j = { u, A, B, c: u.c, eje: u.eje, media: (u.largo ?? 0) / 2, juego: Math.max(0, u.holgura ?? 0) };
      if (u.eje) acotar(j, u, A);
      vistos.push(j); this.juntas.push(j);
    }
    for (const j of this.juntas) if (j.eje) {
      const e = Math.max(j.media, j.u.r * 0.9); j.juego2 = j.juego * e / Math.max(j.media, 1e-3); j.brazo = e;
      j.p1 = j.c.map((x, k) => x + j.eje[k] * e); j.p2 = j.c.map((x, k) => x - j.eje[k] * e);
    }
    // Entre piezas unidas por un eje solo cuentan los choques que frenan su giro o su avance.
    this.ejeEntre = new Map();
    for (const j of this.juntas) if (j.eje) { this.ejeEntre.set(j.A, (this.ejeEntre.get(j.A) ?? new Map()).set(j.B, j)); this.ejeEntre.set(j.B, (this.ejeEntre.get(j.B) ?? new Map()).set(j.A, j)); }
    this.bolaEntre = new Map(); for (const j of this.juntas) if (j.u.tipo === "rotula") this.bolaEntre.set(this._clave(j.u.a, j.u.b), j);
    this.pares.clear();
  }

  // ---------------- Mano, motores y soltar ----------------

  /** Agarra una pieza por un punto (mundo). */
  agarrar(pieza, p) { const c = this.cuerpos[this.cuerpoDe[pieza]]; this.mano = { pieza, c, r: c.aReposo(p), hasta: [...p], desde: [...p] }; return { fijo: c.fijo }; }
  llevar(p) { if (this.mano) this.mano.hasta = [...p]; }
  soltar() { this.mano = null; }

  /** Despega una pieza de las que solo la tocan. Devuelve si algo se ha soltado. */
  despegar(pieza) {
    const suyo = this.cuerpos[this.cuerpoDe[pieza]];
    // Lo fundido con ella se va con ella.
    const van = new Set([pieza]); let crece = true;
    while (crece) { crece = false; for (const u of this.uniones) if (u.activa && u.tipo === "fundida" && van.has(u.a) !== van.has(u.b)) { van.add(u.a); van.add(u.b); crece = true; } }
    if (suyo.partes.every((p) => van.has(p))) return false;
    for (const u of this.uniones) if (u.activa && van.has(u.a) !== van.has(u.b)) {
      if (u.tipo === "pegada") { u.activa = false; }
      else if (u.tipo === "apretada") { u.tipo = "libre"; u.forzada = true; }
    }
    if (van.has(suyo.ancla)) { const queda = suyo.partes.filter((p) => !van.has(p)); suyo.ancla = queda.reduce((x, y) => (this.piezas[y].volumen > this.piezas[x].volumen ? y : x)); }
    this._agrupar();
    if (this.mano) { const c = this.cuerpos[this.cuerpoDe[this.mano.pieza]]; this.mano.c = c; }
    return true;
  }

  /** Pone un motor en la unión que hace girar la pieza (rad/s, 0 lo para). Devuelve la unión o null. */
  motor(pieza, velocidad) {
    const j = this.giroDe(pieza); if (!j) return null;
    const mueve = this.cuerpos[this.cuerpoDe[pieza]] === j.A ? 1 : -1;
    if (velocidad === null) this.motores.delete(j.u); else this.motores.set(j.u, { velocidad: velocidad * mueve, atasco: 0 });
    return j.u;
  }
  /** La articulación de giro de una pieza, mejor si es contra algo fijo. */
  giroDe(pieza) {
    const c = this.cuerpos[this.cuerpoDe[pieza]];
    const suyas = this.juntas.filter((j) => j.eje && (j.A === c || j.B === c));
    return suyas.sort((x, y) => (nota(y) - nota(x)))[0] ?? null;
    function nota(j) { const o = j.A === c ? j.B : j.A; return (j.u.tipo === "motor" ? 8 : 0) + (o.fijo ? 4 : 0) + (o.masa > c.masa ? 1 : 0); }
  }

  // ---------------- Un paso ----------------

  /** Avanza `dt` segundos en `pasos` pasitos. */
  avanzar(dt, pasos = 16) {
    this.golpes.length = 0;
    for (const par of this.pares.values()) { par.antes = par.fuerza ? par.donde : null; par.fuerza = 0; }
    this._candidatos(dt);
    const h = dt / pasos; let e = this._energia();
    for (let s = 0; s < pasos; s++) { this._paso(h); e = this._contener(e); }
    this.reloj += dt;
  }

  /** Lo que se mueve un cuerpo: ½mv² + ½ω·Jω. */
  _brio(c) {
    const { R, J, w } = c; const a = R[0] * w[0] + R[3] * w[1] + R[6] * w[2]; const b = R[1] * w[0] + R[4] * w[1] + R[7] * w[2]; const d = R[2] * w[0] + R[5] * w[1] + R[8] * w[2];
    return 0.5 * (c.masa * punto(c.v, c.v) + a * (J[0] * a + J[1] * b + J[2] * d) + b * (J[3] * a + J[4] * b + J[5] * d) + d * (J[6] * a + J[7] * b + J[8] * d));
  }
  /** Lo que llevan encima los cuerpos sueltos: lo que se mueven y lo que les queda por caer. */
  _energia() { let e = 0; const g = G * this.gravedad; for (const c of this.cuerpos) if (!c.fijo) e += this._brio(c) + c.masa * g * (c.x[2] - this.zSuelo); return e; }
  /**
   * Si nadie empuja, nada puede ganar fuerza: lo que salga de más es del cálculo (piezas dibujadas unas
   * dentro de otras que se quieren separar) y se quita antes de que las lance (ADR 0063).
   */
  _contener(antes) {
    const ahora = this._energia(); if (this.mano || this.motores.size || ahora <= antes) return ahora;
    let mueve = 0; for (const c of this.cuerpos) if (!c.fijo) mueve += this._brio(c);
    const k = mueve > 0 ? Math.sqrt(Math.max(0, mueve - (ahora - antes)) / mueve) : 0;
    for (const c of this.cuerpos) if (!c.fijo) for (let i = 0; i < 3; i++) { c.v[i] *= k; c.w[i] *= k; }
    return Math.min(antes, this._energia());
  }

  _paso(h) {
    const freno = Math.exp(-h * (this.gravedad ? 0.6 : 3)); const frenoW = Math.exp(-h * (this.gravedad ? 0.9 : 2.2)); const g = -G * this.gravedad * h;
    const vMax = this.talla * 12;
    for (const c of this.cuerpos) {
      if (c.fijo) continue;
      c.x0.set(c.x); c.q0.set(c.q); c.R0.set(c.R);
      c.v[2] += g;
      for (let k = 0; k < 3; k++) { c.v[k] *= freno; c.w[k] *= frenoW; }
      const v = Math.hypot(c.v[0], c.v[1], c.v[2]); if (v > vMax) for (let k = 0; k < 3; k++) c.v[k] *= vMax / v;
      const w = Math.hypot(c.w[0], c.w[1], c.w[2]); if (w > 60) for (let k = 0; k < 3; k++) c.w[k] *= 60 / w;
      c.x[0] += c.v[0] * h; c.x[1] += c.v[1] * h; c.x[2] += c.v[2] * h;
      c.girar(c.w[0] * h, c.w[1] * h, c.w[2] * h);
      c.inercial();
    }
    if (this.mano) this._mano(h);
    for (const [u, m] of this.motores) this._motor(u, m, h);
    for (const j of this.juntas) this._junta(j, h);
    this._choques(h);
    for (const [u, m] of this.motores) this._motor(u, m, h, true); // lo que los dientes le han quitado, si le queda fuerza
    for (const j of this.juntas) if (j.eje || j.u.tipo === "rotula") this._junta(j, h); // la articulación tiene la última palabra
    for (const c of this.cuerpos) {
      if (c.fijo) continue;
      for (let k = 0; k < 3; k++) c.v[k] = (c.x[k] - c.x0[k]) / h;
      const [ax, ay, az, aw] = c.q; const [bx, by, bz, bw] = c.q0;
      const s = (aw * bw + ax * bx + ay * by + az * bz) < 0 ? -2 / h : 2 / h; // giro = q · q0⁻¹
      c.w[0] = s * (-aw * bx + ax * bw - ay * bz + az * by); c.w[1] = s * (-aw * by + ax * bz + ay * bw - az * bx); c.w[2] = s * (-aw * bz - ax * by + ay * bx + az * bw);
    }
    for (const j of this.juntas) if (j.eje) this._frenoEje(j, h);
    for (const [u, m] of this.motores) this._lectura(u, m, h);
  }

  /** Corrige `c` mm a lo largo de `n` entre los puntos `rA` y `rB` (mundo, desde cada centro). Devuelve el empuje. */
  _empujar(A, B, ax, ay, az, bx, by, bz, nx, ny, nz, c, blando = 0, tope = Infinity) {
    let w = blando;
    const a0 = ay * nz - az * ny; const a1 = az * nx - ax * nz; const a2 = ax * ny - ay * nx; const I = A.Iw;
    const i0 = I[0] * a0 + I[1] * a1 + I[2] * a2; const i1 = I[3] * a0 + I[4] * a1 + I[5] * a2; const i2 = I[6] * a0 + I[7] * a1 + I[8] * a2;
    w += A.im + a0 * i0 + a1 * i1 + a2 * i2;
    let j0 = 0; let j1 = 0; let j2 = 0;
    if (B) {
      const b0 = by * nz - bz * ny; const b1 = bz * nx - bx * nz; const b2 = bx * ny - by * nx; const K = B.Iw;
      j0 = K[0] * b0 + K[1] * b1 + K[2] * b2; j1 = K[3] * b0 + K[4] * b1 + K[5] * b2; j2 = K[6] * b0 + K[7] * b1 + K[8] * b2;
      w += B.im + b0 * j0 + b1 * j1 + b2 * j2;
    }
    if (!(w > 0)) return 0;
    const l = Math.min(tope, Math.max(-tope, c / w));
    if (!A.fijo) { const s = l * A.im; A.x[0] += nx * s; A.x[1] += ny * s; A.x[2] += nz * s; A.girar(i0 * l, i1 * l, i2 * l); }
    if (B && !B.fijo) { const s = l * B.im; B.x[0] -= nx * s; B.x[1] -= ny * s; B.x[2] -= nz * s; B.girar(-j0 * l, -j1 * l, -j2 * l); }
    return l;
  }

  _mano(h) {
    const { c, r, hasta } = this.mano; if (c.fijo) return;
    const p = c.aMundo(r, this._t[0]);
    const d = [hasta[0] - p[0], hasta[1] - p[1], hasta[2] - p[2]]; const l = Math.hypot(...d);
    if (l < 1e-6) return;
    // Tira como un muelle amortiguado, con una fuerza que no revienta lo que está trabado.
    const paso = Math.min(l, l * (1 - Math.exp(-h * 28)));
    const F = (this.fuerzaMano ??= 60 * G * Math.max(this.cuerpos.reduce((s, x) => s + (x.fijo ? 0 : x.masa), 0), 1));
    this.mano.tension = this._empujar(c, null, p[0] - c.x[0], p[1] - c.x[1], p[2] - c.x[2], 0, 0, 0, d[0] / l, d[1] / l, d[2] / l, paso + this._avanceEn(c, p, d, l), 0, F * h * h) / (F * h * h);
  }
  /** Lo que ese punto ya se ha movido en este paso hacia la mano, con signo: frena el vaivén. */
  _avanceEn(c, p, d, l) {
    const r = c.aReposo(p, this._t[1]); const R = c.R0; const x = r[0] - c.c[0]; const y = r[1] - c.c[1]; const z = r[2] - c.c[2];
    const q = [R[0] * x + R[1] * y + R[2] * z + c.x0[0], R[3] * x + R[4] * y + R[5] * z + c.x0[1], R[6] * x + R[7] * y + R[8] * z + c.x0[2]];
    return -((p[0] - q[0]) * d[0] + (p[1] - q[1]) * d[1] + (p[2] - q[2]) * d[2]) / l;
  }

  /** Giro de `c` en este paso alrededor de `e`. */
  _giro(c, e) {
    if (c.fijo) return 0;
    const [ax, ay, az, aw] = c.q; const [bx, by, bz, bw] = c.q0; const s = (aw * bw + ax * bx + ay * by + az * bz) < 0 ? -2 : 2;
    return s * ((-aw * bx + ax * bw - ay * bz + az * by) * e[0] + (-aw * by + ax * bz + ay * bw - az * bx) * e[1] + (-aw * bz - ax * by + ay * bx + az * bw) * e[2]);
  }
  _torcer(A, B, e, c, tope) {
    const f = (I) => [I[0] * e[0] + I[1] * e[1] + I[2] * e[2], I[3] * e[0] + I[4] * e[1] + I[5] * e[2], I[6] * e[0] + I[7] * e[1] + I[8] * e[2]];
    const a = f(A.Iw); const b = f(B.Iw); const w = punto(a, e) + punto(b, e); if (!(w > 0)) return 0;
    const l = Math.min(tope, Math.max(-tope, c / w));
    if (!A.fijo) A.girar(a[0] * l, a[1] * l, a[2] * l);
    if (!B.fijo) B.girar(-b[0] * l, -b[1] * l, -b[2] * l);
    return l;
  }

  _motor(u, m, h, repaso = false) {
    const j = this.juntas.find((x) => x.u === u); if (!j) return;
    const e = this._t[2]; giraA(j.A.R, j.eje[0], j.eje[1], j.eje[2], e);
    const va = this._giro(j.A, e) - this._giro(j.B, e);
    const T = (this.par ??= 2.5 * G * Math.max(this.cuerpos.reduce((s, x) => s + (x.fijo ? 0 : x.masa), 0), 1) * this.talla * 0.25);
    if (!repaso) { m.rampa = Math.min(1, (m.rampa ?? 0) + h * 2.5); m.dado = 0; }
    const quiere = m.velocidad * m.rampa;
    m.dado += Math.abs(this._torcer(j.A, j.B, e, quiere * h - va, Math.max(0, T * h * h - m.dado)));
  }

  /** Lo que de verdad gira el motor al acabar el paso, y cuánto lleva sin poder con ello. */
  _lectura(u, m, h) {
    const j = this.juntas.find((x) => x.u === u); if (!j) return;
    const e = this._t[2]; giraA(j.A.R, j.eje[0], j.eje[1], j.eje[2], e);
    const va = (this._giro(j.A, e) - this._giro(j.B, e)); const quiere = m.velocidad * m.rampa;
    m.real = (m.real ?? 0) + (va / h - (m.real ?? 0)) * Math.min(1, h * 12);
    if (Math.abs(quiere) > 0.05 && m.real / quiere < 0.25 && m.rampa === 1) m.atasco += h; else m.atasco = Math.max(0, m.atasco - h * 3);
  }

  _junta(j, h) {
    const { u, A, B } = j; const [t0, t1, e] = this._t;
    if (u.tipo === "resorte") {
      const p = A.aMundo(u.pa, t0); const q = B.aMundo(u.pb, t1); const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]]; const l = Math.hypot(...d) || 1;
      const quiere = u.reposo * 1.06 - l; // montado va un poco comprimido
      const k = (u.k ??= 14 * G * Math.min(A.fijo ? Infinity : A.masa, B.fijo ? Infinity : B.masa) / u.reposo);
      this._empujar(B, A, q[0] - B.x[0], q[1] - B.x[1], q[2] - B.x[2], p[0] - A.x[0], p[1] - A.x[1], p[2] - A.x[2], d[0] / l, d[1] / l, d[2] / l, quiere, 1 / (k * h * h));
      return;
    }
    if (u.tipo === "rotula") {
      const p = A.aMundo(u.c, t0); const q = B.aMundo(u.c, t1); const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]]; const l = Math.hypot(...d);
      if (l > u.holgura + 1e-7) this._empujar(A, B, p[0] - A.x[0], p[1] - A.x[1], p[2] - A.x[2], q[0] - B.x[0], q[1] - B.x[1], q[2] - B.x[2], d[0] / l, d[1] / l, d[2] / l, l - u.holgura);
      return;
    }
    if (u.tipo === "trinquete") {
      giraA(A.R, j.eje[0], j.eje[1], j.eje[2], e);
      const g = (this._giro(A, e) - this._giro(B, e)) * u.sentido * (this.cuerpos[this.cuerpoDe[u.dentro]] === A ? 1 : -1);
      if (g < 0) this._torcer(A, B, e, -(this._giro(A, e) - this._giro(B, e)), Infinity);
    }
    if (u.declarada) this._declarada(j, e, t0, t1);
    else if (j.tramo[0] > -Infinity || j.tramo[1] < Infinity) {
      // Lo que una cabeza o un reborde retienen no se sale, por fuerte que se tire.
      giraA(A.R, j.eje[0], j.eje[1], j.eje[2], e); const p = A.aMundo(j.c, t0); const q = B.aMundo(j.c, t1);
      const s = (q[0] - p[0]) * e[0] + (q[1] - p[1]) * e[1] + (q[2] - p[2]) * e[2]; const sobra = s < j.tramo[0] ? s - j.tramo[0] : s > j.tramo[1] ? s - j.tramo[1] : 0;
      if (sobra) this._empujar(A, B, p[0] - A.x[0], p[1] - A.x[1], p[2] - A.x[2], q[0] - B.x[0], q[1] - B.x[1], q[2] - B.x[2], e[0], e[1], e[2], sobra);
    }
    for (const P of [j.p1, j.p2]) {
      giraA(A.R, j.eje[0], j.eje[1], j.eje[2], e);
      const p = A.aMundo(P, t0); const q = B.aMundo(P, t1);
      let dx = q[0] - p[0]; let dy = q[1] - p[1]; let dz = q[2] - p[2];
      const s = dx * e[0] + dy * e[1] + dz * e[2]; dx -= s * e[0]; dy -= s * e[1]; dz -= s * e[2];
      const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (l > j.juego2 + 1e-7) this._empujar(A, B, p[0] - A.x[0], p[1] - A.x[1], p[2] - A.x[2], q[0] - B.x[0], q[1] - B.x[1], q[2] - B.x[2], dx / l, dy / l, dz / l, l - j.juego2);
    }
  }

  /** Una articulación que el documento ya traía: respeta su tipo y sus límites. */
  _declarada(j, e, t0, t1) {
    const { u, A, B } = j; const E = j.eje; giraA(A.R, E[0], E[1], E[2], e);
    // Giro de B respecto a A sobre el eje, en el reposo de los dos.
    const [ax, ay, az, aw] = A.q; const [bx, by, bz, bw] = B.q;
    const x = aw * bx - ax * bw - ay * bz + az * by; const y = aw * by + ax * bz - ay * bw - az * bx; const z = aw * bz - ax * by + ay * bx - az * bw; const w = aw * bw + ax * bx + ay * by + az * bz;
    let g = 2 * Math.atan2(x * E[0] + y * E[1] + z * E[2], w); if (g > Math.PI) g -= 2 * Math.PI; if (g < -Math.PI) g += 2 * Math.PI;
    const p = A.aMundo(j.c, t0); const q = B.aMundo(j.c, t1); const s = (q[0] - p[0]) * e[0] + (q[1] - p[1]) * e[1] + (q[2] - p[2]) * e[2];
    const [bajo, alto] = u.limites ?? [-Infinity, Infinity]; const pasa = (v) => (v < bajo ? v - bajo : v > alto ? v - alto : 0);
    const sobraG = u.declarada === "giro" ? (alto - bajo < 6.2 ? pasa(g) : 0) : g; const sobraS = u.declarada === "giro" ? s : pasa(s);
    if (sobraG) this._torcer(A, B, e, sobraG, Infinity);
    if (sobraS) this._empujar(A, B, p[0] - A.x[0], p[1] - A.x[1], p[2] - A.x[2], q[0] - B.x[0], q[1] - B.x[1], q[2] - B.x[2], e[0], e[1], e[2], sobraS);
  }

  /** Roce propio de una articulación: un poco al girar y algo más al deslizar, para que no se salga sola. */
  _frenoEje(j, h) {
    const { A, B, u } = j; const e = this._t[2]; giraA(A.R, j.eje[0], j.eje[1], j.eje[2], e);
    const menor = Math.min(A.fijo ? Infinity : A.masa, B.fijo ? Infinity : B.masa); if (!Number.isFinite(menor)) return;
    const fuerte = u.forzada ? 8 : 1;
    // Girar.
    const dw = (A.w[0] - B.w[0]) * e[0] + (A.w[1] - B.w[1]) * e[1] + (A.w[2] - B.w[2]) * e[2];
    const I = (M) => M.Iw[0] * e[0] * e[0] + M.Iw[4] * e[1] * e[1] + M.Iw[8] * e[2] * e[2] + 2 * (M.Iw[1] * e[0] * e[1] + M.Iw[2] * e[0] * e[2] + M.Iw[5] * e[1] * e[2]);
    const wi = I(A) + I(B);
    if (wi > 0) {
      const tope = (u.rodamiento || u.tipo === "motor" ? 0.02 : 0.12) * fuerte * G * menor * u.r * h;
      const l = Math.min(tope, Math.max(-tope, -dw / wi));
      for (const [M, s] of [[A, l], [B, -l]]) if (!M.fijo) for (let k = 0; k < 3; k++) M.w[k] += s * (M.Iw[k * 3] * e[0] + M.Iw[k * 3 + 1] * e[1] + M.Iw[k * 3 + 2] * e[2]);
    }
    // Deslizar.
    const dv = (A.v[0] - B.v[0]) * e[0] + (A.v[1] - B.v[1]) * e[1] + (A.v[2] - B.v[2]) * e[2];
    const im = A.im + B.im; const tope = (this.gravedad ? 0.4 : 3) * fuerte * G * menor * h; const l = Math.min(tope, Math.max(-tope, -dv / im));
    for (const [M, s] of [[A, l], [B, -l]]) if (!M.fijo) for (let k = 0; k < 3; k++) M.v[k] += s * M.im * e[k];
  }

  // ---------------- Choques ----------------

  /** Qué puntos de qué piezas pueden tocarse en lo que viene. */
  _candidatos(dt) {
    const n = this.piezas.length; const cajas = (this._cajas ??= new Float64Array(n * 6));
    for (let i = 0; i < n; i++) {
      const c = this.cuerpos[this.cuerpoDe[i]]; const g = this.piezas[i].caja; const R = c.R;
      const m = c.aMundo([(g[0] + g[3]) / 2, (g[1] + g[4]) / 2, (g[2] + g[5]) / 2], this._t[0]);
      const a = (g[3] - g[0]) / 2; const b = (g[4] - g[1]) / 2; const d = (g[5] - g[2]) / 2;
      for (let k = 0; k < 3; k++) { const s = Math.abs(R[k * 3]) * a + Math.abs(R[k * 3 + 1]) * b + Math.abs(R[k * 3 + 2]) * d; cajas[i * 6 + k] = m[k] - s; cajas[i * 6 + k + 3] = m[k] + s; }
    }
    this.lista = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const ci = this.cuerpoDe[i]; const cj = this.cuerpoDe[j]; if (ci === cj) continue;
      const A = this.cuerpos[ci]; const B = this.cuerpos[cj]; if (A.fijo && B.fijo) continue;
      const p = i * 6; const q = j * 6; const m0 = 0.35;
      if (cajas[p] > cajas[q + 3] + m0 || cajas[q] > cajas[p + 3] + m0 || cajas[p + 1] > cajas[q + 4] + m0 || cajas[q + 1] > cajas[p + 4] + m0 || cajas[p + 2] > cajas[q + 5] + m0 || cajas[q + 2] > cajas[p + 5] + m0) continue;
      const k = this._clave(i, j); if (this.sinChoque.has(k)) continue;
      let par = this.pares.get(k);
      if (!par) { par = { i, j, tol: (this.tolerancia.get(k) ?? 0) + 0.015, margen: 0, ido: 1e9, va: 0, a: VACIO, b: VACIO }; this.pares.set(k, par); }
      // La búsqueda vale mientras lo que se han movido, más lo que viene, no se coma el margen.
      par.va = 1.3 * this._deprisa(A, B, p, q, m0); const mueve = par.va * dt + 0.02;
      if (par.ido + mueve > par.margen) { const m = Math.min(3, Math.max(0.3, mueve * 3)); this._rebuscar(par, A, B, m); par.margen = m; par.ido = 0; }
      if (par.a.i.length || par.b.i.length) { par.A = A; par.B = B; par.junta = this.ejeEntre.get(A)?.get(B) ?? null; par.bola = this.bolaEntre.get(k) ?? null; this.lista.push(par); }
    }
    if (this.conSuelo) for (const c of this.cuerpos) if (!c.fijo) {
      let bajo = Infinity; for (const p of c.partes) bajo = Math.min(bajo, cajas[p * 6 + 2]);
      c.suelo = bajo < this.zSuelo + 2 + Math.abs(c.v[2]) * dt * 2 + Math.hypot(...c.w) * c.radio * dt * 2 ? this._bajos(c) : null;
    }
  }

  /** Los puntos más bajos de un cuerpo, repartidos: con ellos se apoya en el suelo. */
  _bajos(c) {
    const sal = []; const R = c.R; const margen = 2 + (Math.abs(c.v[2]) + Math.hypot(...c.w) * c.radio) * 0.034;
    for (const p of c.partes) { if (this.oficios[p] === "resorte") continue; const { puntos } = this.piezas[p];
      for (let i = 0; i < puntos.length; i += 3) if (R[6] * (puntos[i] - c.c[0]) + R[7] * (puntos[i + 1] - c.c[1]) + R[8] * (puntos[i + 2] - c.c[2]) + c.x[2] < this.zSuelo + margen) sal.push(puntos[i], puntos[i + 1], puntos[i + 2]); }
    if (sal.length <= 600) return sal;
    const salto = Math.ceil(sal.length / 600); const r = []; for (let i = 0; i < sal.length; i += 3 * salto) r.push(sal[i], sal[i + 1], sal[i + 2]);
    return r;
  }

  /** Lo más deprisa que se mueve una respecto a la otra en la zona donde se cruzan (es lineal: basta mirar las esquinas). */
  _deprisa(A, B, p, q, m) {
    const g = this._cajas; let v = 0;
    const x0 = Math.max(g[p], g[q]) - m; const x1 = Math.min(g[p + 3], g[q + 3]) + m; const y0 = Math.max(g[p + 1], g[q + 1]) - m; const y1 = Math.min(g[p + 4], g[q + 4]) + m; const z0 = Math.max(g[p + 2], g[q + 2]) - m; const z1 = Math.min(g[p + 5], g[q + 5]) + m;
    for (let i = 0; i < 8; i++) {
      const x = i & 1 ? x1 : x0; const y = i & 2 ? y1 : y0; const z = i & 4 ? z1 : z0; let a = 0; let b = 0; let c = 0;
      for (const [M, s] of [[A, 1], [B, -1]]) if (!M.fijo) { const rx = x - M.x[0]; const ry = y - M.x[1]; const rz = z - M.x[2]; const w = M.w; a += s * (M.v[0] + w[1] * rz - w[2] * ry); b += s * (M.v[1] + w[2] * rx - w[0] * rz); c += s * (M.v[2] + w[0] * ry - w[1] * rx); }
      v = Math.max(v, a * a + b * b + c * c);
    }
    return Math.sqrt(v) + (this.gravedad ? 12 : 4);
  }

  _rebuscar(par, A, B, margen) {
    const junta = this.ejeEntre.get(A)?.get(B) ?? null;
    par.a = this._cerca(this.piezas[par.i], A, this.piezas[par.j], B, margen + par.tol, junta);
    par.b = this._cerca(this.piezas[par.j], B, this.piezas[par.i], A, margen + par.tol, junta);
  }
  _cerca(p, P, q, Q, margen, junta) {
    const { puntos, racimos } = p; const f = q.forma; const n = puntos.length / 3; const g = q.caja;
    // De reposo de P a reposo de Q, de una vez.
    const R = new Float64Array(9); const a = P.R; const b = Q.R;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) R[i * 3 + j] = b[i] * a[j] + b[i + 3] * a[j + 3] + b[i + 6] * a[j + 6];
    const o = Q.aReposo(P.aMundo([0, 0, 0]));
    const cap = [];
    // El eje de la articulación, visto en el reposo de Q.
    const E = junta && [junta.p1, junta.p2].map((x) => Q.aReposo(junta.A.aMundo(x))); const eje = E && unidad(E[0].map((x, k) => x - E[1][k]));
    for (let k = 0; k < racimos.length / 4; k++) {
      const x = racimos[k * 4]; const y = racimos[k * 4 + 1]; const z = racimos[k * 4 + 2]; const r = racimos[k * 4 + 3] + margen;
      const u = R[0] * x + R[1] * y + R[2] * z + o[0]; const v = R[3] * x + R[4] * y + R[5] * z + o[1]; const w = R[6] * x + R[7] * y + R[8] * z + o[2];
      if (u < g[0] - r || v < g[1] - r || w < g[2] - r || u > g[3] + r || v > g[4] + r || w > g[5] + r) continue;
      if (f.cota(u, v, w) > r) continue;
      for (let i = k * GRUPO, fin = Math.min(n, i + GRUPO); i < fin; i++) {
        const X = puntos[i * 3]; const Y = puntos[i * 3 + 1]; const Z = puntos[i * 3 + 2];
        const px = R[0] * X + R[1] * Y + R[2] * Z + o[0]; const py = R[3] * X + R[4] * Y + R[5] * Z + o[1]; const pz = R[6] * X + R[7] * Y + R[8] * Z + o[2];
        const d = f.cota(px, py, pz);
        if (d >= margen) continue;
        if (eje && d < f.h * 2) { // lo que solo roza la superficie redonda del eje ya lo lleva la articulación
          const c = f.g; const l = Math.sqrt(c[0] * c[0] + c[1] * c[1] + c[2] * c[2]) || 1; const n = [c[0] / l, c[1] / l, c[2] / l];
          if (Math.abs(punto(n, eje)) < 0.3) { const v = [px - E[0][0], py - E[0][1], pz - E[0][2]]; const a = punto(v, eje); for (let e = 0; e < 3; e++) v[e] -= a * eje[e]; if (Math.abs(punto(cruz(v, n), eje)) < Math.hypot(...v) * 0.1 + 0.015) continue; }
        }
        cap.push([d, i]);
      }
    }
    let sal = cap;
    if (cap.length > TOPE) { // los más cercanos y una muestra repartida del resto
      sal = new Set(cap.slice().sort((x, y) => x[0] - y[0]).slice(0, TOPE / 2)); const salto = cap.length / (TOPE / 2);
      for (let i = 0; i < TOPE / 2; i++) sal.add(cap[Math.floor(i * salto)]);
    }
    sal = [...sal].sort((x, y) => x[0] - y[0]); // de cerca a lejos: en cada pasito se mira solo lo que ha podido llegar
    return { i: Uint32Array.from(sal, (c) => c[1]), d: Float32Array.from(sal, (c) => c[0]) };
  }

  _choques(h) {
    const recupera = (this.gravedad ? 60 : 25) * h;
    for (const par of this.lista) {
      par.ido += par.va * h; const ido = par.ido + par.tol + 0.02;
      if (par.a.i.length && par.a.d[0] < ido) this._lado(par, par.i, par.A, par.j, par.B, par.a, h, recupera, ido);
      if (par.b.i.length && par.b.d[0] < ido) this._lado(par, par.j, par.B, par.i, par.A, par.b, h, recupera, ido);
    }
    if (this.conSuelo) for (const c of this.cuerpos) if (c.suelo && !c.fijo) {
      const s = c.suelo;
      for (let i = 0; i < s.length; i += 3) {
        const x = s[i] - c.c[0]; const y = s[i + 1] - c.c[1]; const z = s[i + 2] - c.c[2]; const R = c.R;
        const rz = R[6] * x + R[7] * y + R[8] * z; const f = rz + c.x[2] - this.zSuelo;
        if (f >= 0) continue;
        const rx = R[0] * x + R[1] * y + R[2] * z; const ry = R[3] * x + R[4] * y + R[5] * z; const Q = c.R0;
        const pz = Q[6] * x + Q[7] * y + Q[8] * z + c.x0[2]; const baja = Math.max(0, pz - rz - c.x[2]);
        const l = this._empujar(c, null, rx, ry, rz, 0, 0, 0, 0, 0, 1, Math.min(-f, baja + recupera));
        this._rozar(c, null, rx, ry, rz, 0, 0, 0, x, y, z, 0, 0, 0, 0, 0, 1, l, this.roce * 1.6);
      }
    }
  }

  _lado(par, i, A, j, B, { i: lista, d: lejos }, h, recupera, ido) {
    const { puntos } = this.piezas[i]; const f = this.piezas[j].forma; const g = f.g; const { tol, junta, bola } = par;
    const K = bola && bola.A.aMundo(bola.u.c, [0, 0, 0]);
    let mas = 0; let donde = null;
    for (let k = 0; k < lista.length && lejos[k] < ido; k++) {
      const o = lista[k] * 3; const x = puntos[o] - A.c[0]; const y = puntos[o + 1] - A.c[1]; const z = puntos[o + 2] - A.c[2]; const R = A.R; const S = B.R;
      const rx = R[0] * x + R[1] * y + R[2] * z; const ry = R[3] * x + R[4] * y + R[5] * z; const rz = R[6] * x + R[7] * y + R[8] * z;
      const px = rx + A.x[0]; const py = ry + A.x[1]; const pz = rz + A.x[2];
      const sx = px - B.x[0]; const sy = py - B.x[1]; const sz = pz - B.x[2];
      const lx = S[0] * sx + S[3] * sy + S[6] * sz; const ly = S[1] * sx + S[4] * sy + S[7] * sz; const lz = S[2] * sx + S[5] * sy + S[8] * sz;
      const d = f.distancia(lx + B.c[0], ly + B.c[1], lz + B.c[2]) + tol;
      if (d >= 0) continue;
      const m = Math.sqrt(g[0] * g[0] + g[1] * g[1] + g[2] * g[2]); if (m < 0.3) continue;
      const gx = g[0] / m; const gy = g[1] / m; const gz = g[2] / m;
      const nx = S[0] * gx + S[1] * gy + S[2] * gz; const ny = S[3] * gx + S[4] * gy + S[5] * gz; const nz = S[6] * gx + S[7] * gy + S[8] * gz;
      if (junta) {
        // La superficie redonda del propio eje ya la resuelve la articulación.
        const J = junta.A; const E = junta.eje; const T = J.R;
        const ex = T[0] * E[0] + T[1] * E[1] + T[2] * E[2]; const ey = T[3] * E[0] + T[4] * E[1] + T[5] * E[2]; const ez = T[6] * E[0] + T[7] * E[1] + T[8] * E[2];
        if (Math.abs(nx * ex + ny * ey + nz * ez) < 0.35) {
          const C = J.aMundo(junta.c, this._t[3]); const qx = px - C[0]; const qy = py - C[1]; const qz = pz - C[2]; const a = qx * ex + qy * ey + qz * ez;
          const vx = qx - a * ex; const vy = qy - a * ey; const vz = qz - a * ez; const l = Math.sqrt(vx * vx + vy * vy + vz * vz);
          const palanca = Math.abs((vy * nz - vz * ny) * ex + (vz * nx - vx * nz) * ey + (vx * ny - vy * nx) * ez);
          if (palanca < l * 0.12 + 0.02) continue;
        }
      }
      if (K) { // la bola en su cuenco la resuelve la rótula; el cuello contra el borde, el choque
        const qx = px - K[0]; const qy = py - K[1]; const qz = pz - K[2];
        const l = Math.sqrt(qx * qx + qy * qy + qz * qz);
        if (l < bola.u.r + bola.u.holgura + 0.12 && Math.hypot(qy * nz - qz * ny, qz * nx - qx * nz, qx * ny - qy * nx) < l * 0.15 + 0.03) continue;
      }
      // Lo que se acercan en este paso se deshace entero; lo que ya estaba clavado, poco a poco.
      const P = A.R0; const Q = B.R0;
      let ax = 0; let ay = 0; let az = 0;
      if (!A.fijo) { ax = px - (P[0] * x + P[1] * y + P[2] * z + A.x0[0]); ay = py - (P[3] * x + P[4] * y + P[5] * z + A.x0[1]); az = pz - (P[6] * x + P[7] * y + P[8] * z + A.x0[2]); }
      if (!B.fijo) { ax -= px - (Q[0] * lx + Q[1] * ly + Q[2] * lz + B.x0[0]); ay -= py - (Q[3] * lx + Q[4] * ly + Q[5] * lz + B.x0[1]); az -= pz - (Q[6] * lx + Q[7] * ly + Q[8] * lz + B.x0[2]); }
      const entra = Math.max(0, -(ax * nx + ay * ny + az * nz));
      const l = this._empujar(A, B, rx, ry, rz, sx, sy, sz, nx, ny, nz, Math.min(-d, entra + recupera));
      if (l > mas) { mas = l; donde = [px, py, pz]; }
      if (this.roce) this._rozar(A, B, rx, ry, rz, sx, sy, sz, x, y, z, lx, ly, lz, nx, ny, nz, l, this.roce);
    }
    if (donde) { const fuerza = mas / (h * h); if (!(par.fuerza > fuerza)) { par.fuerza = fuerza; par.donde = donde; } par.cuando = this.reloj; }
  }

  /** Roce de Coulomb: deshace lo que resbala, hasta donde da el empuje. */
  _rozar(A, B, rx, ry, rz, sx, sy, sz, x, y, z, lx, ly, lz, nx, ny, nz, l, mu) {
    if (!(l > 0)) return;
    const R = A.R; const P = A.R0; let dx = 0; let dy = 0; let dz = 0;
    if (!A.fijo) { dx = (R[0] - P[0]) * x + (R[1] - P[1]) * y + (R[2] - P[2]) * z + A.x[0] - A.x0[0]; dy = (R[3] - P[3]) * x + (R[4] - P[4]) * y + (R[5] - P[5]) * z + A.x[1] - A.x0[1]; dz = (R[6] - P[6]) * x + (R[7] - P[7]) * y + (R[8] - P[8]) * z + A.x[2] - A.x0[2]; }
    if (B && !B.fijo) { const S = B.R; const Q = B.R0; dx -= (S[0] - Q[0]) * lx + (S[1] - Q[1]) * ly + (S[2] - Q[2]) * lz + B.x[0] - B.x0[0]; dy -= (S[3] - Q[3]) * lx + (S[4] - Q[4]) * ly + (S[5] - Q[5]) * lz + B.x[1] - B.x0[1]; dz -= (S[6] - Q[6]) * lx + (S[7] - Q[7]) * ly + (S[8] - Q[8]) * lz + B.x[2] - B.x0[2]; }
    const s = dx * nx + dy * ny + dz * nz; dx -= s * nx; dy -= s * ny; dz -= s * nz;
    const t = Math.sqrt(dx * dx + dy * dy + dz * dz); if (t < 1e-9) return;
    this._empujar(A, B, rx, ry, rz, sx, sy, sz, -dx / t, -dy / t, -dz / t, t, 0, mu * l);
  }

  // ---------------- Para el que mira ----------------

  /** Dónde se están empujando dos piezas ahora: `[{ donde, fuerza (0-1), nuevo, talla }]`, de más a menos. */
  contactos(tope = 16) {
    const sal = [];
    for (const par of this.lista ?? []) {
      if (!par.fuerza) continue;
      const m = Math.min(par.A.fijo ? Infinity : par.A.masa, par.B.fijo ? Infinity : par.B.masa);
      const fuerza = 1 - Math.exp(-par.fuerza / (30 * G * m));
      const mueve = par.va / 1.3 - (this.gravedad ? 12 : 4) * 1; // lo que resbalan o ruedan en esa zona
      if (mueve < this.talla * 0.004) continue;
      const salto = par.antes ? Math.hypot(...par.donde.map((x, k) => x - par.antes[k])) : Infinity;
      sal.push({ donde: par.donde, fuerza, nuevo: salto > 0.6, mueve, talla: Math.min(this.piezas[par.i].forma.talla, this.piezas[par.j].forma.talla) });
    }
    return sal.sort((x, y) => y.fuerza - x.fuerza).slice(0, tope);
  }

  /** Vueltas por segundo de cada pieza sobre su eje (con signo) y lo deprisa que se mueve, en tallas por segundo. */
  marchas(suaviza = 1, sal = new Float32Array(this.piezas.length * 2)) {
    const ejes = new Map(); for (const j of this.juntas) if (j.eje) for (const c of [j.A, j.B]) if (!c.fijo && (!ejes.has(c) || (j.A.fijo || j.B.fijo))) ejes.set(c, j);
    for (let i = 0; i < this.piezas.length; i++) {
      const c = this.cuerpos[this.cuerpoDe[i]]; if (c.fijo) { sal[i * 2] = sal[i * 2 + 1] = 0; continue; }
      const j = ejes.get(c); let w = 0;
      if (j) { const e = this._t[2]; giraA(c.R, j.eje[0], j.eje[1], j.eje[2], e); const s = e[0] + e[1] * 1.1 + e[2] * 1.2 < 0 ? -1 : 1; w = s * punto(c.w, e) / (2 * Math.PI); }
      if (c.leida !== this.reloj) { c.marcha = (c.marcha ?? w) + (w - (c.marcha ?? w)) * suaviza; c.leida = this.reloj; }
      sal[i * 2] = c.marcha; sal[i * 2 + 1] = Math.hypot(...c.v) / this.talla;
    }
    return sal;
  }

  /** Lo que puede hacer una pieza, en pocas palabras. */
  papel(i) {
    const c = this.cuerpos[this.cuerpoDe[i]];
    if (c.adorno) return "resorte";
    const suyas = this.juntas.filter((j) => j.A === c || j.B === c);
    if (c.fijo) return c.ancla === i || !this.uniones.some((u) => u.activa && (u.a === i || u.b === i) && ["pegada", "apretada"].includes(u.tipo)) ? "fija" : "unida";
    const eje = suyas.filter((j) => j.eje);
    if (eje.some((j) => j.u.declarada === "deslizamiento")) return "desliza";
    if (eje.length) return eje.some((j) => j.A.fijo || j.B.fijo) || eje.length === 1 ? "gira" : "articulada";
    if (suyas.some((j) => j.u.tipo === "rotula")) return "bascula";
    return c.partes.length > 1 && this.maquina ? "unida" : "suelta";
  }

  /** Extremos de cada resorte montado: `[{ pieza, p, q }]`. */
  resortes() {
    return this.juntas.filter((j) => j.u.tipo === "resorte").map((j) => ({ pieza: j.u.resorte, p: j.A.aMundo(j.u.pa), q: j.B.aMundo(j.u.pb) }));
  }

  /** Posición de cada cuerpo: 7 números (traslación del reposo y cuaternión). */
  poses(sal = new Float32Array(this.piezas.length * 7)) {
    for (let i = 0; i < this.piezas.length; i++) {
      const c = this.cuerpos[this.cuerpoDe[i]]; const o = c.aMundo([0, 0, 0], this._t[0]);
      sal[i * 7] = o[0]; sal[i * 7 + 1] = o[1]; sal[i * 7 + 2] = o[2]; sal.set(c.q, i * 7 + 3);
    }
    return sal;
  }

  /** Energía de lo que se mueve, relativa al peso de todo: por debajo de poco, está quieto. */
  inquieto() {
    let e = 0; let m = 0;
    for (const c of this.cuerpos) if (!c.fijo) { m += c.masa; e += c.masa * (punto(c.v, c.v) + punto(c.w, c.w) * c.radio * c.radio * 0.2); }
    return m ? Math.sqrt(e / m) / this.talla : 0;
  }
}
