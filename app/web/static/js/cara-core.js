// Forja — esbozar (ADR 0052), parte pura: la cara plana sobre la que se dibuja. Se lee de la
// malla que ya está en pantalla, así que sirve igual para un sólido y para un STL, y al instante.
// Sin DOM, red ni three.js: tests/web/esbozo-core.test.mjs. Unidades: milímetros.
import { ajusteCirculo } from "./trazo-core.js?v=20261208";

const TAU = Math.PI * 2;
const punto = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cruz = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unidad = (a) => { const l = Math.hypot(...a) || 1; return a.map((c) => c / l); };

/**
 * Cara plana a la que pertenece el triángulo `t0`. `posiciones` son 9 números por triángulo.
 * Devuelve `{ n, u, v, origen, lazos, exterior, ancho, alto, circulos, redonda }` con los lazos en
 * coordenadas del plano (el origen es el centro de la cara), o `null` si no es plana.
 */
export function caraPlana(posiciones, t0) {
  const total = posiciones.length / 9;
  const v3 = (t, k) => [posiciones[t * 9 + k * 3], posiciones[t * 9 + k * 3 + 1], posiciones[t * 9 + k * 3 + 2]];
  const [a, b, c] = [v3(t0, 0), v3(t0, 1), v3(t0, 2)];
  const area = cruz(b.map((x, i) => x - a[i]), c.map((x, i) => x - a[i]));
  if (Math.hypot(...area) < 1e-9) return null;
  const n = unidad(area);
  const d0 = punto(n, a);
  // Vértices iguales dentro de una milésima: la malla repite los de cada triángulo.
  const ids = new Map();
  const vertices = [];
  const idDe = (p) => {
    const clave = `${Math.round(p[0] * 500)},${Math.round(p[1] * 500)},${Math.round(p[2] * 500)}`;
    let i = ids.get(clave);
    if (i === undefined) { i = vertices.length; vertices.push(p); ids.set(clave, i); }
    return i;
  };
  const planos = [];
  const dePlano = new Map(); // lado dirigido -> índice en planos
  let inicio = -1;
  for (let t = 0; t < total; t++) {
    const i = t * 9;
    const [x0, y0, z0] = [posiciones[i], posiciones[i + 1], posiciones[i + 2]];
    if (Math.abs(n[0] * x0 + n[1] * y0 + n[2] * z0 - d0) > 0.01) continue;
    if (Math.abs(n[0] * posiciones[i + 3] + n[1] * posiciones[i + 4] + n[2] * posiciones[i + 5] - d0) > 0.01) continue;
    if (Math.abs(n[0] * posiciones[i + 6] + n[1] * posiciones[i + 7] + n[2] * posiciones[i + 8] - d0) > 0.01) continue;
    const [p, q, r] = [v3(t, 0), v3(t, 1), v3(t, 2)];
    if (punto(cruz(q.map((x, k) => x - p[k]), r.map((x, k) => x - p[k])), n) < 0) continue;
    const tri = [idDe(p), idDe(q), idDe(r)];
    if (tri[0] === tri[1] || tri[1] === tri[2] || tri[0] === tri[2]) continue;
    if (t === t0) inicio = planos.length;
    for (let k = 0; k < 3; k++) dePlano.set(tri[k] * 4194304 + tri[(k + 1) % 3], planos.length);
    planos.push(tri);
  }
  if (inicio < 0) return null;
  // Solo lo que toca al triángulo pulsado: otra cara a la misma altura es otra cara.
  const vistos = new Uint8Array(planos.length);
  const pila = [inicio];
  vistos[inicio] = 1;
  const salientes = new Map();
  while (pila.length) {
    const tri = planos[pila.pop()];
    for (let k = 0; k < 3; k++) {
      const [i, j] = [tri[k], tri[(k + 1) % 3]];
      const vecino = dePlano.get(j * 4194304 + i);
      if (vecino === undefined) { if (!salientes.has(i)) salientes.set(i, []); salientes.get(i).push(j); } else if (!vistos[vecino]) { vistos[vecino] = 1; pila.push(vecino); }
    }
  }
  const lazos3 = [];
  for (const [desde, lista] of salientes) while (lista.length) {
    const lazo = [desde];
    let i = lista.pop();
    while (i !== desde && salientes.get(i)?.length && lazo.length < 1e5) { lazo.push(i); i = salientes.get(i).pop(); }
    if (lazo.length > 2) lazos3.push(lazo.map((k) => vertices[k]));
  }
  if (!lazos3.length) return null;
  return enmarcar(n, lazos3);
}

/** Ejes y medidas de una cara a partir de sus lazos en el espacio. */
export function enmarcar(n, lazos3) {
  // Base cualquiera del plano para medir; luego se gira hasta los lados que mandan.
  const e1 = unidad(Math.abs(n[2]) > 0.9 ? cruz([0, 1, 0], n) : cruz([0, 0, 1], n));
  const e2 = cruz(n, e1);
  const planos = lazos3.map((l) => sinAlineados(l.map((p) => [punto(p, e1), punto(p, e2)])));
  const cubos = new Float64Array(90);
  let total = 0;
  for (const l of planos) for (let i = 0; i < l.length; i++) {
    const [p, q] = [l[i], l[(i + 1) % l.length]];
    const largo = Math.hypot(q[0] - p[0], q[1] - p[1]);
    cubos[Math.round(((Math.atan2(q[1] - p[1], q[0] - p[0]) * 360 / TAU) % 90 + 90) % 90) % 90] += largo;
    total += largo;
  }
  const mejor = cubos.indexOf(Math.max(...cubos));
  let giro = 0;
  if (cubos[mejor] > total * 0.12) {
    // El ángulo exacto lo da el lado más largo de ese grupo, no el cubo de un grado.
    let largoMayor = 0;
    for (const l of planos) for (let i = 0; i < l.length; i++) {
      const [p, q] = [l[i], l[(i + 1) % l.length]];
      const largo = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const g = Math.atan2(q[1] - p[1], q[0] - p[0]);
      const resto = ((g * 360 / TAU) % 90 + 90) % 90;
      if (largo > largoMayor && Math.min(Math.abs(resto - mejor), 90 - Math.abs(resto - mejor)) < 1.5) { largoMayor = largo; giro = g; }
    }
    giro -= Math.round(giro / (TAU / 4)) * TAU / 4;
  }
  const [cos, sen] = [Math.cos(giro), Math.sin(giro)];
  const u = e1.map((x, i) => x * cos + e2[i] * sen);
  const v = cruz(n, u);
  const base = lazos3.map((l) => sinAlineados(l.map((p) => [punto(p, u), punto(p, v)])));
  const areas = base.map(areaDe);
  const mayor = areas.reduce((m, x, i) => (Math.abs(x) > Math.abs(areas[m]) ? i : m), 0);
  const [min, max] = limites(base[mayor]);
  const centro = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2];
  const alPlano = punto(lazos3[0][0], n);
  const origen = [0, 1, 2].map((i) => u[i] * centro[0] + v[i] * centro[1] + n[i] * alPlano);
  const lazos = base.map((l) => l.map(([x, y]) => [x - centro[0], y - centro[1]]));
  const exterior = lazos[mayor];
  const circulos = [];
  lazos.forEach((l, i) => { if (i !== mayor) { const k = circuloDe(l); if (k) circulos.push(k); } });
  const borde = circuloDe(exterior);
  return { n, u, v, origen, lazos, exterior, ancho: max[0] - min[0], alto: max[1] - min[1], circulos, redonda: borde ? borde.d : null };
}

function sinAlineados(l) {
  const salida = l.filter((p, i) => {
    const a = l[(i + l.length - 1) % l.length]; const b = l[(i + 1) % l.length];
    const [ux, uy, vx, vy] = [p[0] - a[0], p[1] - a[1], b[0] - p[0], b[1] - p[1]];
    return Math.abs(ux * vy - uy * vx) > 1e-4 * Math.hypot(ux, uy) * Math.hypot(vx, vy) || ux * vx + uy * vy < 0;
  });
  return salida.length > 2 ? salida : l;
}

export const areaDe = (l) => l.reduce((s, p, i) => { const q = l[(i + 1) % l.length]; return s + (p[0] * q[1] - q[0] * p[1]) / 2; }, 0);

export function limites(l) {
  const min = [Infinity, Infinity]; const max = [-Infinity, -Infinity];
  for (const p of l) for (const i of [0, 1]) { min[i] = Math.min(min[i], p[i]); max[i] = Math.max(max[i], p[i]); }
  return [min, max];
}

/** `{ c, d }` si el lazo es un círculo (sus vértices están todos a la misma distancia). */
function circuloDe(l) {
  if (l.length < 8) return null;
  const k = ajusteCirculo(l);
  if (!k || l.some((p) => Math.abs(Math.hypot(p[0] - k.c[0], p[1] - k.c[1]) - k.r) > 0.004 * k.r + 0.004)) return null;
  // Un polígono de lados muy desiguales (una esquina redondeada) no da la vuelta entera.
  const tramo = Math.max(...l.map((p, i) => { const q = l[(i + 1) % l.length]; return Math.hypot(q[0] - p[0], q[1] - p[1]); }));
  return tramo < k.r * 0.9 ? { c: k.c, d: 2 * k.r } : null;
}

/** ¿El punto cae sobre material de la cara? */
export function dentro(cara, [x, y]) {
  let si = false;
  for (const l of cara.lazos) for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
    const [p, q] = [l[i], l[j]];
    if ((p[1] > y) !== (q[1] > y) && x < (q[0] - p[0]) * (y - p[1]) / (q[1] - p[1]) + p[0]) si = !si;
  }
  return si;
}

/** Distancia del punto al borde más cercano; negativa si está fuera del material. */
export function margen(cara, p, lazos = cara.lazos) {
  let d = Infinity;
  for (const l of lazos) for (let i = 0; i < l.length; i++) d = Math.min(d, aSegmento(p, l[i], l[(i + 1) % l.length]));
  return dentro(cara, p) ? d : -d;
}

export function aSegmento([x, y], [ax, ay], [bx, by]) {
  const [dx, dy] = [bx - ax, by - ay];
  const k = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(ax + dx * k - x, ay + dy * k - y);
}

/** Del plano de la cara al espacio; `z` es la altura sobre la cara. */
export const alEspacio = (cara, [x, y], z = 0) => [0, 1, 2].map((i) => cara.origen[i] + cara.u[i] * x + cara.v[i] * y + cara.n[i] * z);
export const alPlano = (cara, p) => {
  const d = p.map((c, i) => c - cara.origen[i]);
  return [punto(d, cara.u), punto(d, cara.v), punto(d, cara.n)];
};

/** Un triángulo de cada una de las caras planas más grandes de la malla: `[{ t, area }]`. */
export function carasGrandes(posiciones, cuantas = 6, tope = 60000) {
  const total = posiciones.length / 9;
  if (total > tope) return [];
  const planos = new Map();
  for (let t = 0; t < total; t++) {
    const i = t * 9;
    const a = [posiciones[i + 3] - posiciones[i], posiciones[i + 4] - posiciones[i + 1], posiciones[i + 5] - posiciones[i + 2]];
    const b = [posiciones[i + 6] - posiciones[i], posiciones[i + 7] - posiciones[i + 1], posiciones[i + 8] - posiciones[i + 2]];
    const c = cruz(a, b);
    const area = Math.hypot(...c) / 2;
    if (area < 1e-6) continue;
    const n = c.map((x) => x / 2 / area);
    const clave = `${n.map((x) => Math.round(x * 100)).join()},${Math.round(punto(n, [posiciones[i], posiciones[i + 1], posiciones[i + 2]]) * 10)}`;
    const p = planos.get(clave);
    if (!p) planos.set(clave, { t, area, mayor: area });
    else { p.area += area; if (area > p.mayor) { p.mayor = area; p.t = t; } }
  }
  return [...planos.values()].sort((a, b) => b.area - a.area).slice(0, cuantas);
}

/** La misma cara en una malla nueva: el triángulo coplanario más grande, o -1. */
export function buscarCara(posiciones, cara) {
  const total = posiciones.length / 9;
  const { n } = cara;
  const d = punto(n, cara.origen);
  let mejor = -1; let mayor = 0;
  for (let t = 0; t < total; t++) {
    const i = t * 9;
    if (Math.abs(n[0] * posiciones[i] + n[1] * posiciones[i + 1] + n[2] * posiciones[i + 2] - d) > 0.01) continue;
    const a = [posiciones[i + 3] - posiciones[i], posiciones[i + 4] - posiciones[i + 1], posiciones[i + 5] - posiciones[i + 2]];
    const b = [posiciones[i + 6] - posiciones[i], posiciones[i + 7] - posiciones[i + 1], posiciones[i + 8] - posiciones[i + 2]];
    const c = cruz(a, b);
    const area = Math.hypot(...c);
    if (area > mayor && punto(c, n) > 0.9999 * area) { mayor = area; mejor = t; }
  }
  return mejor;
}
