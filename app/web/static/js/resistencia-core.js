// Forja — resistencia pensada para FDM: cálculo puro (sin DOM ni three),
// probado en tests/web/resistencia-core.test.mjs.
//
// Modelo (deliberadamente simple, NO es un análisis por elementos finitos):
// la pieza se trata como una viga entre el punto donde está sujeta (A) y el
// punto donde se aplica la fuerza (P). Se corta la malla con planos
// perpendiculares a la línea A->P; de cada sección se obtienen área,
// centroide e inercias (teorema de Green sobre los segmentos de corte) y la
// tensión normal máxima por flexión + axil. Esa tensión actúa a lo largo de
// A->P; según la orientación de impresión, una parte tira de las capas para
// separarlas (lo débil en FDM) y otra va a lo largo del hilo (lo fuerte).
//
// Unidades: mm, N, MPa (N/mm²). Vectores como [x, y, z].

const resta = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const punto = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cruz = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norma = (a) => Math.hypot(a[0], a[1], a[2]);
const unitario = (a) => { const n = norma(a); return n > 0 ? [a[0] / n, a[1] / n, a[2] / n] : [0, 0, 0]; };
const mas = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];

/** Base ortonormal (e1, e2) del plano perpendicular a `u`, con e1 × e2 = u. */
export function basePlano(u) {
  const referencia = Math.abs(u[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const e1 = unitario(cruz(u, referencia));
  return { e1, e2: cruz(u, e1) };
}

/** Volumen encerrado por la malla (suma de tetraedros con signo). */
export function volumenDeMalla(pos) {
  let v = 0;
  for (let i = 0; i < pos.length; i += 9) {
    v += pos[i] * (pos[i + 4] * pos[i + 8] - pos[i + 5] * pos[i + 7])
       - pos[i + 1] * (pos[i + 3] * pos[i + 8] - pos[i + 5] * pos[i + 6])
       + pos[i + 2] * (pos[i + 3] * pos[i + 7] - pos[i + 4] * pos[i + 6]);
  }
  return v / 6;
}

/**
 * Sección de la malla (`pos`: 9 números por triángulo, normal hacia fuera por
 * el orden de los vértices) con el plano que pasa por `origen` y es
 * perpendicular a `u`. Devuelve `null` si el plano no corta material.
 * `{ area, centroide, I11, I22, I12, e1, e2, bordes }`: inercias respecto al
 * centroide (I11 = ∫y2², I22 = ∫y1², I12 = ∫y1·y2); `bordes` es un
 * Float32Array con los segmentos 2D (x1, y1, x2, y2) relativos al centroide.
 */
export function seccion(pos, origen, u) {
  const { e1, e2 } = basePlano(u);
  const crudos = [];
  const d = [0, 0, 0];
  for (let i = 0; i < pos.length; i += 9) {
    for (let k = 0; k < 3; k++) {
      const v = (pos[i + 3 * k] - origen[0]) * u[0] + (pos[i + 3 * k + 1] - origen[1]) * u[1] + (pos[i + 3 * k + 2] - origen[2]) * u[2];
      d[k] = v === 0 ? 1e-9 : v; // un vértice justo en el plano cuenta como «delante»
    }
    if ((d[0] > 0) === (d[1] > 0) && (d[1] > 0) === (d[2] > 0)) continue;
    const corte = [];
    for (let k = 0; k < 3; k++) {
      const j = (k + 1) % 3;
      if ((d[k] > 0) === (d[j] > 0)) continue;
      const t = d[k] / (d[k] - d[j]);
      const x = pos[i + 3 * k] + (pos[i + 3 * j] - pos[i + 3 * k]) * t - origen[0];
      const y = pos[i + 3 * k + 1] + (pos[i + 3 * j + 1] - pos[i + 3 * k + 1]) * t - origen[1];
      const z = pos[i + 3 * k + 2] + (pos[i + 3 * j + 2] - pos[i + 3 * k + 2]) * t - origen[2];
      corte.push(x * e1[0] + y * e1[1] + z * e1[2], x * e2[0] + y * e2[1] + z * e2[2]);
    }
    if (corte.length !== 4) continue;
    // Normal del triángulo proyectada al plano: marca el lado de fuera.
    const a = [pos[i + 3] - pos[i], pos[i + 4] - pos[i + 1], pos[i + 5] - pos[i + 2]];
    const b = [pos[i + 6] - pos[i], pos[i + 7] - pos[i + 1], pos[i + 8] - pos[i + 2]];
    const n = cruz(a, b);
    const n1 = punto(n, e1), n2 = punto(n, e2);
    let [x1, y1, x2, y2] = corte;
    // Recorrido antihorario (material a la izquierda): lo de fuera queda a la derecha.
    if ((y2 - y1) * n1 - (x2 - x1) * n2 < 0) [x1, y1, x2, y2] = [x2, y2, x1, y1];
    crudos.push(x1, y1, x2, y2);
  }
  if (!crudos.length) return null;
  let A = 0, sx = 0, sy = 0, ixx = 0, iyy = 0, ixy = 0;
  for (let i = 0; i < crudos.length; i += 4) {
    const x1 = crudos[i], y1 = crudos[i + 1], x2 = crudos[i + 2], y2 = crudos[i + 3];
    const a = x1 * y2 - x2 * y1;
    A += a;
    sx += (x1 + x2) * a;
    sy += (y1 + y2) * a;
    ixx += (y1 * y1 + y1 * y2 + y2 * y2) * a;
    iyy += (x1 * x1 + x1 * x2 + x2 * x2) * a;
    ixy += (x1 * y2 + 2 * x1 * y1 + 2 * x2 * y2 + x2 * y1) * a;
  }
  A /= 2;
  if (!(A > 1e-9)) return null;
  const cx = sx / (6 * A), cy = sy / (6 * A);
  const bordes = new Float32Array(crudos.length);
  for (let i = 0; i < crudos.length; i += 2) { bordes[i] = crudos[i] - cx; bordes[i + 1] = crudos[i + 1] - cy; }
  return {
    area: A,
    centroide: mas(mas(origen, e1, cx), e2, cy),
    I11: ixx / 12 - A * cy * cy,
    I22: iyy / 12 - A * cx * cx,
    I12: ixy / 24 - A * cx * cy,
    e1, e2, bordes,
  };
}

/**
 * Tensión normal máxima de tracción y de compresión (MPa) en una sección
 * sometida a un axil `N` (N, tracción positiva) y a un momento `M` (N·mm,
 * vector 3D) respecto a su centroide. Flexión esviada, sin torsión ni cortante.
 */
export function tensionEnSeccion(s, N, M) {
  const M1 = punto(M, s.e1), M2 = punto(M, s.e2);
  const D = s.I11 * s.I22 - s.I12 * s.I12;
  const axil = N / s.area;
  if (!(D > 1e-12)) return { traccion: Math.max(0, axil), compresion: Math.min(0, axil), axil, donde: [0, 0] };
  const a = -(M2 * s.I11 + M1 * s.I12) / D;
  const b = (M1 * s.I22 + M2 * s.I12) / D;
  let maxima = -Infinity, minima = Infinity, donde = [0, 0];
  for (let i = 0; i < s.bordes.length; i += 2) {
    const sigma = axil + a * s.bordes[i] + b * s.bordes[i + 1];
    if (sigma > maxima) { maxima = sigma; donde = [s.bordes[i], s.bordes[i + 1]]; }
    if (sigma < minima) minima = sigma;
  }
  return { traccion: Math.max(0, maxima), compresion: Math.min(0, minima), axil, donde };
}

/**
 * Recorre la viga de A (sujeción) a P (carga) con la fuerza `F` (N, vector).
 * Devuelve `{ u, largo, estaciones: [{ x, area, sigma, compresion, seccion, puntoCritico }], critica }`
 * donde `x` es la distancia desde A (mm) y `sigma` la tracción máxima (MPa).
 * `null` si A y P coinciden o no se pudo cortar ninguna sección.
 */
export function analizarViga(pos, A, P, F, cortes = 48) {
  const eje = resta(P, A);
  const largo = norma(eje);
  if (!(largo > 1e-6)) return null;
  const u = unitario(eje);
  const N = punto(F, u);
  const estaciones = [];
  for (let k = 0; k < cortes; k++) {
    const x = largo * (0.02 + 0.96 * (k / (cortes - 1)));
    const s = seccion(pos, mas(A, u, x), u);
    if (!s) continue;
    const M = cruz(resta(P, s.centroide), F);
    const t = tensionEnSeccion(s, N, M);
    estaciones.push({
      x, area: s.area, sigma: t.traccion, compresion: t.compresion, seccion: s,
      puntoCritico: mas(mas(s.centroide, s.e1, t.donde[0]), s.e2, t.donde[1]),
    });
  }
  if (!estaciones.length) return null;
  // Los puntos se marcan sobre la superficie, así que los primeros y últimos
  // cortes suelen rozar solo una esquina: una astilla de área ridícula con
  // una tensión absurda. Se descartan por los extremos (nunca por dentro: un
  // cuello fino a mitad de pieza es justo lo que hay que encontrar).
  const areas = estaciones.map((e) => e.area).sort((a, b) => a - b);
  const minimo = 0.6 * areas[Math.floor(areas.length / 2)];
  while (estaciones.length > 1 && estaciones[0].area < minimo) estaciones.shift();
  while (estaciones.length > 1 && estaciones[estaciones.length - 1].area < minimo) estaciones.pop();
  const critica = estaciones.reduce((peor, e) => (e.sigma > peor.sigma ? e : peor), estaciones[0]);
  return { u, largo, estaciones, critica };
}

/**
 * Resistencias típicas ORIENTATIVAS (MPa) de pieza impresa: `hilo` a lo largo
 * de las líneas depositadas y `capas` entre capas (lo que cede primero). Son
 * valores de referencia de ensayos publicados; cambian con la temperatura,
 * la velocidad y el filamento concreto.
 */
export const MATERIALES = {
  PLA: { hilo: 50, capas: 27 },
  PETG: { hilo: 45, capas: 29 },
  ABS: { hilo: 35, capas: 18 },
  ASA: { hilo: 40, capas: 20 },
  PA: { hilo: 60, capas: 36 },
};

export const ORIENTACIONES = [
  { id: "z", eje: [0, 0, 1], nombre: "Como está modelada (Z hacia arriba)" },
  { id: "x", eje: [1, 0, 0], nombre: "Tumbada: el eje X hacia arriba" },
  { id: "y", eje: [0, 1, 0], nombre: "Tumbada: el eje Y hacia arriba" },
];

/**
 * Para una tracción `sigma` (MPa) que actúa a lo largo de `u`, cuánto aguanta
 * cada orientación de impresión. La parte que separa capas es σ·cos²θ y la
 * que va con el hilo σ·sin²θ, con θ el ángulo entre `u` y el eje de apilado.
 * `factor` > 1 aguanta; ordenado de mejor a peor.
 */
export function orientaciones(sigma, u, material) {
  const m = MATERIALES[material] ?? MATERIALES.PLA;
  return ORIENTACIONES.map((o) => {
    const c2 = punto(u, o.eje) ** 2;
    const entreCapas = sigma * c2;
    const conElHilo = sigma * (1 - c2);
    const factor = sigma > 1e-9 ? Math.min(m.capas / Math.max(entreCapas, 1e-9), m.hilo / Math.max(conElHilo, 1e-9)) : Infinity;
    return { ...o, entreCapas, conElHilo, factor, cedeEntreCapas: m.capas / Math.max(entreCapas, 1e-9) < m.hilo / Math.max(conElHilo, 1e-9) };
  }).sort((a, b) => b.factor - a.factor);
}

/** Dirección de fuerza por nombre («-z», «+x», …) o `null`. */
export function direccionPorNombre(nombre) {
  const m = /^([+-])([xyz])$/.exec(String(nombre ?? "").toLowerCase());
  if (!m) return null;
  const v = [0, 0, 0];
  v["xyz".indexOf(m[2])] = m[1] === "+" ? 1 : -1;
  return v;
}

export const KG_A_N = 9.80665;
