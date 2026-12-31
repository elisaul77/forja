// Forja — «A tu medida» (ADR 0053), parte pura: de una cabeza en milímetros a piezas que le encajan.
// Cada diseño se describe una vez y sale dos veces: como malla para verlo al momento y como script de
// build123d con PARAMETROS, que hace el sólido de verdad. Sin DOM, red ni three.js.
//
// Ejes de Forja: X hacia la izquierda de la persona, -Y hacia donde mira, Z arriba, en milímetros.

const acotar = (x, a, b) => Math.min(b, Math.max(a, x));
const mezclar = (a, b, t) => a + (b - a) * t;
const r1 = (x) => Math.round(x * 10) / 10;

/** Lleva los vértices del modelo (Y arriba, Z delante) a los ejes de Forja, con el cuello en el suelo. */
export function aForja(v) {
  let suelo = Infinity;
  for (let i = 1; i < v.length; i += 3) suelo = Math.min(suelo, v[i]);
  const s = new Float32Array(v.length);
  for (let i = 0; i < v.length; i += 3) { s[i] = v[i]; s[i + 1] = -v[i + 2]; s[i + 2] = v[i + 1] - suelo; }
  return s;
}

/** Una cabeza lista para medir: sus vértices en ejes de Forja y los sitios con nombre. */
export function preparar(m, verticesModelo) {
  const v = aForja(verticesModelo);
  const en = (i) => [v[i * 3], v[i * 3 + 1], v[i * 3 + 2]];
  const s = Object.fromEntries(Object.entries(m.sitios).map(([k, i]) => [k, en(i)]));
  const cabeza = { m, v, s, _rejillas: new Map() };
  cabeza.medidas = medidas(cabeza);
  return cabeza;
}

function medidas({ m, v, s }) {
  // Ancho de la cabeza por encima de las orejas y entre pómulos, y contorno para una gorra.
  let [ancho, cara] = [0, 0];
  const oreja = (i) => m.zona[i] === 8;
  for (let i = 0; i < m.n; i++) {
    if (oreja(i)) continue;
    const z = v[i * 3 + 2]; const x = Math.abs(v[i * 3]); const y = v[i * 3 + 1];
    if (z > s.oreja[2] && z < s.oreja[2] + 60) ancho = Math.max(ancho, 2 * x);
    if (Math.abs(z - (s.pupilaI[2] - 14)) < 14 && y < s.oreja[1] - 28) cara = Math.max(cara, 2 * x);
  }
  return { pupilas: s.pupilaI[0] - s.pupilaD[0], ancho, cara, alto: s.nasion[2] - s.menton[2], contorno: largo(anillo({ m, v, s }, 0).map(({ p }) => p)) };
}
const largo = (l) => l.reduce((t, p, i) => t + Math.hypot(...p.map((x, k) => x - l[(i + 1) % l.length][k])), 0);

// ------------------------------------------------------------------ la cara como relieve
/** Relieve de la cara vista de frente: cuánto sobresale (-Y) en cada nudo de una rejilla. */
export function relieve(cabeza, paso = 3, zona = null) {
  const guardado = cabeza._rejillas.get(paso);
  if (guardado) return guardado;
  const { m, v, s } = cabeza;
  const mitad = Math.ceil((zona?.x ?? cabeza.medidas.ancho / 2 + 6) / paso);
  const x0 = -mitad * paso; const nx = 2 * mitad + 1;
  const z0 = Math.floor(zona?.z0 ?? s.menton[2] - 22); const nz = Math.ceil(((zona?.z1 ?? s.frente[2] + 44) - z0) / paso) + 1;
  const h = new Float32Array(nx * nz).fill(-1e6);
  const F = m.caras;
  for (let t = 0; t < F.length; t += 3) {
    const [a, b, c] = [F[t] * 3, F[t + 1] * 3, F[t + 2] * 3];
    if (m.zona[F[t]] === 8) continue; // las orejas no son cara
    const [ax, az, bx, bz, cx, cz] = [v[a], v[a + 2], v[b], v[b + 2], v[c], v[c + 2]];
    const d = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    if (Math.abs(d) < 1e-6) continue;
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - x0) / paso)); const i1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - x0) / paso));
    const j0 = Math.max(0, Math.ceil((Math.min(az, bz, cz) - z0) / paso)); const j1 = Math.min(nz - 1, Math.floor((Math.max(az, bz, cz) - z0) / paso));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = x0 + i * paso; const z = z0 + j * paso;
      const w1 = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / d; const w2 = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / d;
      if (w1 < -1e-6 || w2 < -1e-6 || w1 + w2 > 1 + 1e-6) continue;
      h[j * nx + i] = Math.max(h[j * nx + i], -(v[a + 1] + w1 * (v[b + 1] - v[a + 1]) + w2 * (v[c + 1] - v[a + 1])));
    }
  }
  // Fuera de la cabeza el relieve sigue cayendo, y ninguna ladera es tan de canto que no se pueda imprimir.
  const caida = paso * 2.2;
  for (let vuelta = 0; vuelta < 2; vuelta++) {
    const mirar = (i, j) => (i < 0 || j < 0 || i >= nx || j >= nz ? -1e6 : h[j * nx + i]);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) h[j * nx + i] = Math.max(h[j * nx + i], mirar(i - 1, j) - caida, mirar(i, j - 1) - caida);
    for (let j = nz - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) h[j * nx + i] = Math.max(h[j * nx + i], mirar(i + 1, j) - caida, mirar(i, j + 1) - caida);
  }
  const r = { h: zona ? h : alisar(h, nx, nz), nx, nz, x0, z0, paso };
  cabeza._rejillas.set(paso, r);
  return r;
}

/** Quita el grano que solo cuesta triángulos (décimas de mm), cediendo hacia fuera: lo que sobresale, la nariz, no se recorta. */
function alisar(h, nx, nz) {
  const peso = [-2, -1, 0, 1, 2].map((k) => Math.exp(-k * k / (2 * 0.7 ** 2))); const total = peso.reduce((a, b) => a + b);
  const pasar = (de, dx, dz) => de.map((_, n) => { const i = n % nx; const j = (n - i) / nx; let t = 0; for (let k = -2; k <= 2; k++) t += peso[k + 2] * de[acotar(j + k * dz, 0, nz - 1) * nx + acotar(i + k * dx, 0, nx - 1)]; return t / total; });
  const borrar = (de) => pasar(pasar(de, 1, 0), 0, 1);
  const uno = borrar(h);
  return borrar(h.map((y, n) => Math.max(y, uno[n]) + 0.6 * Math.max(0, y - uno[n])));
}

/** El mismo relieve, separado `d` mm en perpendicular a la piel. */
export function alejar(r, d) {
  const { h, nx, nz, paso } = r; const s = new Float32Array(h.length);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const gx = (h[j * nx + Math.min(nx - 1, i + 1)] - h[j * nx + Math.max(0, i - 1)]) / (paso * (Math.min(nx - 1, i + 1) - Math.max(0, i - 1)));
    const gz = (h[Math.min(nz - 1, j + 1) * nx + i] - h[Math.max(0, j - 1) * nx + i]) / (paso * (Math.min(nz - 1, j + 1) - Math.max(0, j - 1)));
    s[j * nx + i] = h[j * nx + i] + d * Math.sqrt(1 + Math.min(gx * gx + gz * gz, 6));
  }
  return { ...r, h: s };
}

/** Cuánto sobresale el relieve en (x, z), con la misma suavidad que tendrá la superficie de verdad. */
export function alturaEn(r, x, z) {
  const u = acotar((x - r.x0) / r.paso, 0, r.nx - 1.001); const w = acotar((z - r.z0) / r.paso, 0, r.nz - 1.001);
  const i = Math.floor(u); const j = Math.floor(w); const [a, b] = [u - i, w - j];
  const peso = (t) => [((-t + 2) * t - 1) * t / 2, ((3 * t - 5) * t * t + 2) / 2, ((-3 * t + 4) * t + 1) * t / 2, (t - 1) * t * t / 2];
  const [A, B] = [peso(a), peso(b)]; let s = 0;
  for (let q = 0; q < 4; q++) { const f = acotar(j + q - 1, 0, r.nz - 1) * r.nx; for (let p = 0; p < 4; p++) s += A[p] * B[q] * r.h[f + acotar(i + p - 1, 0, r.nx - 1)]; }
  return s;
}

// ------------------------------------------------------------------ curvas
/** Curva cerrada y suave por unos puntos (Catmull-Rom), con `n` tramos entre cada dos. */
export function suave(puntos, n = 8) {
  const k = puntos.length; const s = [];
  for (let i = 0; i < k; i++) {
    const [a, b, c, d] = [-1, 0, 1, 2].map((o) => puntos[(i + o + k) % k]);
    for (let j = 0; j < n; j++) { const t = j / n; s.push(b.map((_, e) => 0.5 * (2 * b[e] + (c[e] - a[e]) * t + (2 * a[e] - 5 * b[e] + 4 * c[e] - d[e]) * t * t + (3 * b[e] - a[e] - 3 * c[e] + d[e]) * t ** 3))); }
  }
  return s;
}
const reflejar = (mitad) => [...mitad, ...mitad.filter(([x]) => Math.abs(x) > 0.5).reverse().map(([x, z]) => [-x, z])];
export function area(l) { return l.reduce((t, [x, y], i) => { const [a, b] = l[(i + 1) % l.length]; return t + x * b - a * y; }, 0) / 2; }
export function dentroDe(l, [x, y]) {
  let d = false;
  for (let i = 0, j = l.length - 1; i < l.length; j = i++) if ((l[i][1] > y) !== (l[j][1] > y) && x < (l[j][0] - l[i][0]) * (y - l[i][1]) / (l[j][1] - l[i][1]) + l[i][0]) d = !d;
  return d;
}

// ------------------------------------------------------------------ antifaz y piezas dibujadas
/**
 * Contorno del antifaz: `cubre` 0 = solo los ojos, 1 = la cara entera; `punta` levanta las esquinas.
 * Los lados siguen la silueta de la propia cara, un poco por delante de las orejas.
 */
export function contornoAntifaz(cabeza, { cubre = 0.25, punta = 0 }) {
  const { s } = cabeza; const [ox, , oz] = s.pupilaI; const r = relieve(cabeza);
  const lado = -s.oreja[1] + 50; const anchos = new Map();
  const lateral = (z) => { const k = Math.round(z / 2); if (!anchos.has(k)) { let x = 12; while (x < 90 && alturaEn(r, x, k * 2) > lado) x += 0.5; anchos.set(k, x); } return anchos.get(k); };
  const arriba = mezclar(22, 40, cubre); const campana = (x, c, a) => Math.exp(-(((x - c) / a) ** 2));
  const techo = (x) => oz + arriba * (0.74 + 0.26 * campana(x, ox, 20)) + punta * Math.max(0, (x - ox * 0.6) / 38) ** 1.6;
  const media = (x) => oz - 13 - 15 * campana(x, ox - 4, 21) - (oz - 13 - (s.nariz[2] - 9)) * campana(x, 0, 14);
  const suelo = (x) => mezclar(media(x), s.menton[2] + 3 + 0.004 * x * x, acotar((cubre - 0.1) / 0.75, 0, 1));
  const f = ([x, z]) => { const a = Math.abs(x); return -unir(12, lateral(z) + punta * 0.35 * Math.max(0, (z - oz) / 24) - a, (techo(a) - z) * 0.9, (z - suelo(a)) * 0.8); };
  return marchar(f, [-96, 96, s.menton[2] - 14, oz + 90], 1.5, 5)[0];
}

function ojos(cabeza, tam = 1) {
  const [ox, , oz] = cabeza.s.pupilaI;
  const uno = Array.from({ length: 12 }, (_, i) => { const a = i / 12 * 2 * Math.PI; const [c, q] = [Math.cos(a), Math.sin(a)]; return [ox + 1 + 18 * tam * c, oz + (q > 0 ? 12 : 10.5) * tam * q + 2.2 * tam * c]; });
  return [uno, uno.map(([x, z]) => [-x, z]).reverse()];
}

/** Pieza que copia el relieve de la cara: contorno y huecos vistos de frente, separación y grueso. */
export function piel(cabeza, { contorno, huecos = [], partes = [{ contorno, huecos }], holgura = 1.2, grosor = 2.4, correa = false, nombre = 'Pieza a tu medida' }) {
  const r = relieve(cabeza); const dentro = alejar(r, holgura); const fuera = alejar(r, holgura + grosor);
  const gomas = correa ? sujeciones(partes[0].contorno, cabeza.s.pupilaI[2] + 6) : [];
  const ranuras = gomas.map(([cx, cz]) => Array.from({ length: 12 }, (_, k) => [cx + 1.7 * Math.cos(k * Math.PI / 6), cz + 5 * Math.sin(k * Math.PI / 6)]));
  const bordes = partes.flatMap((p) => p.contorno);
  const caja = bordes.reduce((c, [x, z]) => [Math.min(c[0], x), Math.max(c[1], x), Math.min(c[2], z), Math.max(c[3], z)], [1e9, -1e9, 1e9, -1e9]);
  const centro = [0, 0, Math.round(caja[2])];
  let fondo = 1e9; for (const [x, z] of bordes) fondo = Math.min(fondo, alturaEn(dentro, x, z));
  centro[1] = -Math.round(fondo);
  return { nombre, tipo: 'piel', centro, partes: partes.length, malla: () => juntar(...partes.map((p) => mallaPiel(p.contorno, [...p.huecos, ...ranuras], dentro, fuera))), codigo: () => scriptPiel({ r, partes, holgura, grosor, gomas, centro, caja, nombre }) };
}

/** Dónde van las dos ranuras para la goma: en los lados, a la altura de los ojos. */
function sujeciones(contorno, z) {
  const c = suave(contorno, 4).filter((p) => Math.abs(p[1] - z) < 4);
  return [Math.max(...c.map((p) => p[0])) - 6.5, Math.min(...c.map((p) => p[0])) + 6.5].map((x) => [x, z]);
}

const lazo = (l) => suave(l, l.length > 40 ? 2 : 8);

/** Malla cerrada entre dos relieves, recortada por un contorno con huecos. */
function mallaPiel(contorno, huecos, dentro, fuera) {
  const orientar = (l, positivo) => (area(l) > 0 === positivo ? l : [...l].reverse());
  const lazos = [orientar(lazo(contorno), true), ...huecos.map((h) => orientar(lazo(h), false))];
  const { puntos, tri } = teselar(lazos, 3.2);
  const pos = []; const P = (i, r) => { const [x, z] = puntos[i]; return [x, -alturaEn(r, x, z), z]; };
  for (const [a, b, c] of tri) { pos.push(...P(a, fuera), ...P(b, fuera), ...P(c, fuera), ...P(a, dentro), ...P(c, dentro), ...P(b, dentro)); }
  let o = 0;
  for (const l of lazos) { for (let i = 0; i < l.length; i++) { const [a, b] = [o + i, o + (i + 1) % l.length]; pos.push(...P(a, dentro), ...P(b, dentro), ...P(b, fuera), ...P(a, dentro), ...P(b, fuera), ...P(a, fuera)); } o += l.length; }
  return new Float32Array(pos);
}

/** Triangula una región con huecos usando los lazos y una rejilla de puntos por dentro. */
export function teselar(lazos, paso) {
  const puntos = lazos.flat(); const borde = puntos.length;
  const cerca = new Map(); const clave = (x, y) => `${Math.floor(x / paso)},${Math.floor(y / paso)}`;
  puntos.forEach((p) => { const k = clave(...p); (cerca.get(k) ?? cerca.set(k, []).get(k)).push(p); });
  const libre = ([x, y]) => { const [i, j] = [Math.floor(x / paso), Math.floor(y / paso)]; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const p of cerca.get(`${i + a},${j + b}`) ?? []) if (Math.hypot(p[0] - x, p[1] - y) < paso * 0.62) return false; return true; };
  const en = (p) => dentroDe(lazos[0], p) && !lazos.slice(1).some((l) => dentroDe(l, p));
  const [x0, x1, y0, y1] = lazos[0].reduce((c, [x, y]) => [Math.min(c[0], x), Math.max(c[1], x), Math.min(c[2], y), Math.max(c[3], y)], [1e9, -1e9, 1e9, -1e9]);
  let fila = 0;
  for (let y = y0; y <= y1; y += paso * 0.866, fila++) for (let x = x0 + (fila % 2) * paso / 2; x <= x1; x += paso) { const p = [x, y]; if (en(p) && libre(p)) puntos.push(p); }
  const tri = delaunay(puntos).filter(([a, b, c]) => {
    if (a >= borde || b >= borde || c >= borde) return en([(puntos[a][0] + puntos[b][0] + puntos[c][0]) / 3, (puntos[a][1] + puntos[b][1] + puntos[c][1]) / 3]);
    return en([(puntos[a][0] + puntos[b][0] + puntos[c][0]) / 3, (puntos[a][1] + puntos[b][1] + puntos[c][1]) / 3]);
  });
  return { puntos, tri };
}

/** Delaunay incremental (Bowyer-Watson) con una rejilla de búsqueda sencilla: basta para unos miles de puntos. */
export function delaunay(p) {
  const n = p.length; let [ax, bx, ay, by] = [1e9, -1e9, 1e9, -1e9];
  for (const [x, y] of p) { ax = Math.min(ax, x); bx = Math.max(bx, x); ay = Math.min(ay, y); by = Math.max(by, y); }
  const D = Math.max(bx - ax, by - ay) * 20 + 1; const [mx, my] = [(ax + bx) / 2, (ay + by) / 2];
  const q = [...p.map(([x, y], i) => [x + Math.sin(i * 12.9) * 1e-5, y + Math.sin(i * 78.2) * 1e-5]), [mx - D, my - D], [mx + D, my - D], [mx, my + D]];
  const circulo = (a, b, c) => {
    const [x1, y1, x2, y2, x3, y3] = [q[a][0], q[a][1], q[b][0], q[b][1], q[c][0], q[c][1]];
    const d = 2 * (x1 * (y2 - y3) + x2 * (y3 - y1) + x3 * (y1 - y2)); const [s1, s2, s3] = [x1 * x1 + y1 * y1, x2 * x2 + y2 * y2, x3 * x3 + y3 * y3];
    const x = (s1 * (y2 - y3) + s2 * (y3 - y1) + s3 * (y1 - y2)) / d; const y = (s1 * (x3 - x2) + s2 * (x1 - x3) + s3 * (x2 - x1)) / d;
    return { v: [a, b, c], x, y, r: (x1 - x) ** 2 + (y1 - y) ** 2 };
  };
  // Barrido por x: un triángulo cuya circunferencia queda a la izquierda ya no cambia.
  const orden = Array.from({ length: n }, (_, i) => i).sort((a, b) => q[a][0] - q[b][0]);
  let abiertos = [circulo(n, n + 1, n + 2)]; const hechos = [];
  for (const i of orden) {
    const [x, y] = q[i]; const lados = new Map(); const quedan = [];
    for (const t of abiertos) {
      const dx = x - t.x;
      if (dx > 0 && dx * dx > t.r) { hechos.push(t.v); continue; }
      if (dx * dx + (y - t.y) ** 2 > t.r) { quedan.push(t); continue; }
      for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) { const [u, w] = [t.v[a], t.v[b]]; const k = u < w ? u * 1e6 + w : w * 1e6 + u; if (lados.has(k)) lados.set(k, null); else lados.set(k, [u, w]); }
    }
    for (const l of lados.values()) if (l) quedan.push(circulo(l[0], l[1], i));
    abiertos = quedan;
  }
  return [...hechos, ...abiertos.map((t) => t.v)].filter((t) => t.every((k) => k < n)).map(([a, b, c]) => ((q[b][0] - q[a][0]) * (q[c][1] - q[a][1]) - (q[c][0] - q[a][0]) * (q[b][1] - q[a][1]) > 0 ? [a, b, c] : [a, c, b]));
}

export function antifaz(cabeza, { cubre = 0.25, punta = 0, ojo = 1, holgura = 1.2, grosor = 2.4 } = {}) {
  return piel(cabeza, { contorno: contornoAntifaz(cabeza, { cubre, punta }), huecos: ojos(cabeza, ojo), holgura, grosor, correa: true, nombre: cubre > 0.6 ? 'Máscara a tu medida' : 'Antifaz a tu medida' });
}

// ------------------------------------------------------------------ scripts
const num = (x) => String(r1(x));
const par = (nombre, valor, min, max, paso, desc, unidad = 'mm') => `    "${nombre}": {"valor": ${num(valor)}, "min": ${num(min)}, "max": ${num(max)}, "paso": ${num(paso)}, "unidad": "${unidad}", "desc": "${desc}"},`;
const lista = (l, [cx, cz]) => `[${l.map(([x, z]) => `(${num(x - cx)}, ${num(z - cz)})`).join(', ')}]`;

const CABECERA = (que) => `# ${que}: hecho en Forja a la medida de una cabeza (ADR 0053).
# CARA es el relieve de la zona que toca la pieza, en décimas de milímetro.
import numpy as np
from build123d import *
from OCP.BRepBuilderAPI import (BRepBuilderAPI_MakeEdge, BRepBuilderAPI_MakeFace, BRepBuilderAPI_MakeSolid,
                                BRepBuilderAPI_MakeWire, BRepBuilderAPI_Sewing)
from OCP.BRepFill import BRepFill
from OCP.BRepLib import BRepLib
from OCP.collections import Array2_double, HArray1_double, HArray1_gp_Pnt2d
from OCP.Geom2dAPI import Geom2dAPI_Interpolate
from OCP.GeomAPI import GeomAPI_PointsToBSplineSurface
from OCP.gp import gp_Pnt2d
from OCP.TopoDS import TopoDS
`;
// Un sólido roto no se guarda: mallarlo podría dejar a Forja ocupado sin fin.
const COMPROBAR = `if not resultado.is_valid or resultado.volume <= 0:
    raise ValueError("Con estas medidas la pieza no cierra bien: mueve un poco algún mando.")
`;

const CASCARA = `

def recortar(superficie, medida, lazos):
    """El trozo de esa superficie dentro de los lazos (el primero, el borde; los demás, huecos)."""
    cantos, hilos = [], []
    for lazo in lazos:
        # La curva avanza por milímetros de verdad: así no se deforma aunque la superficie mida distinto a lo alto.
        q = np.array(lazo)
        if np.sum(q[:, 0] * np.roll(q[:, 1], -1) - np.roll(q[:, 0], -1) * q[:, 1]) < 0:
            q, lazo = q[::-1], lazo[::-1]  # todos en el mismo sentido: los huecos se dan la vuelta al ponerlos
        tramos = np.hypot(*(np.roll(q, -1, 0) - q).T)
        puntos, avance = HArray1_gp_Pnt2d(1, len(lazo)), HArray1_double(1, len(lazo) + 1)
        for k, t in enumerate(np.concatenate([[0], np.cumsum(tramos)])):
            avance.SetValue(k + 1, float(t))
        for k, (x, z) in enumerate(lazo):
            puntos.SetValue(k + 1, gp_Pnt2d(*medida(x, z)))
        curva = Geom2dAPI_Interpolate(puntos, avance, True, 1e-7)
        curva.Perform()
        # Un borde cerrado de un solo tramo le sienta mal a OpenCascade: va en tramos.
        cortes = np.linspace(0, avance.Value(len(lazo) + 1), 3 if len(lazo) < 20 else max(5, len(lazo) // 30))
        hilo = BRepBuilderAPI_MakeWire()
        for desde, hasta in zip(cortes, cortes[1:]):
            canto = BRepBuilderAPI_MakeEdge(curva.Curve(), superficie, float(desde), float(hasta)).Edge()
            BRepLib.BuildCurves3d_s(canto)
            hilo.Add(canto)
            cantos.append(canto)
        hilos.append(hilo.Wire())
    cara = BRepBuilderAPI_MakeFace(superficie, hilos[0], True)
    for hilo in hilos[1:]:
        cara.Add(TopoDS.Wire(hilo.Reversed()))
    return cara.Face(), cantos


def cascara(por_dentro, por_fuera, lazos):
    """Sólido entre dos superficies, con ese borde y esos huecos."""
    (abajo, a), (arriba, b) = recortar(*por_dentro, lazos), recortar(*por_fuera, lazos)
    return cerrar([abajo, arriba, *(BRepFill.Face_s(p, q) for p, q in zip(a, b))])


def cerrar(caras):
    """Cose unas caras que casan por sus bordes y devuelve el sólido que encierran."""
    cosido = BRepBuilderAPI_Sewing(0.01)
    for cara in caras:
        cosido.Add(cara)
    cosido.Perform()
    solido = BRepBuilderAPI_MakeSolid(TopoDS.Shell(cosido.SewedShape())).Solid()
    BRepLib.OrientClosedSolid_s(solido)
    return Solid(solido)
`;

const RELIEVE = `

def alejar(relieve, cuanto):
    """El mismo relieve, separado en perpendicular a la piel."""
    gz, gx = np.gradient(relieve, PASO)
    return relieve + cuanto * np.sqrt(1 + np.minimum(gx * gx + gz * gz, 6))


def lisa(relieve):
    """Superficie que pasa por el relieve, tumbada: su X y su Y son las de la cara vista de frente.
    Devuelve también cómo pasar de esas medidas a los parámetros de la superficie."""
    filas, columnas = relieve.shape
    alturas = Array2_double(1, columnas, 1, filas)
    for i in range(columnas):
        for j in range(filas):
            alturas.SetValue(i + 1, j + 1, float(relieve[j, i]))
    ajuste = GeomAPI_PointsToBSplineSurface()
    ajuste.Interpolate(alturas, X0, PASO, Z0, PASO)
    superficie = ajuste.Surface()
    u0, u1, v0, v1 = superficie.Bounds()
    a_u = (u1 - u0) / ((columnas - 1) * PASO)
    a_v = (v1 - v0) / ((filas - 1) * PASO)
    return superficie, lambda x, z: (u0 + (x - X0) * a_u, v0 + (z - Z0) * a_v)
`;

/** El trozo del relieve que hace falta, como texto. */
function trozo(r, [x0, x1, z0, z1], [cx, cy, cz], margen = 10) {
  const i0 = Math.max(0, Math.floor((x0 - margen - r.x0) / r.paso)); const i1 = Math.min(r.nx - 1, Math.ceil((x1 + margen - r.x0) / r.paso));
  const j0 = Math.max(0, Math.floor((z0 - margen - r.z0) / r.paso)); const j1 = Math.min(r.nz - 1, Math.ceil((z1 + margen - r.z0) / r.paso));
  const filas = []; let [min, max] = [1e9, -1e9];
  for (let j = j0; j <= j1; j++) { const f = []; for (let i = i0; i <= i1; i++) { const h = r.h[j * r.nx + i] + cy; min = Math.min(min, h); max = Math.max(max, h); f.push(Math.round(h * 10)); } filas.push(`    [${f.join(', ')}],`); }
  return { min, max, texto: `PASO = ${r.paso}\nX0, Z0 = ${num(r.x0 + i0 * r.paso - cx)}, ${num(r.z0 + j0 * r.paso - cz)}\nCARA = np.array([\n${filas.join('\n')}\n]) / 10` };
}

function scriptPiel({ r, partes, holgura, grosor, gomas, centro, caja, nombre }) {
  const varias = partes.length > 1; const huecos = partes.flatMap((p) => p.huecos);
  const t = trozo(r, caja, centro); const c2 = [centro[0], centro[2]];
  // Un borde largo y con recovecos necesita más puntos que un antifaz.
  const fino = (l) => { const tope = partes[0].contorno.length > 130 ? 150 : 60; return l.length > tope ? l.filter((_, i) => i % Math.ceil(l.length / tope) === 0) : l; };
  return `${CABECERA(nombre)}
PARAMETROS = {
${[par('grosor', grosor, 0.8, 6, 0.1, 'Grueso'), par('holgura', holgura, 0, 6, 0.1, 'Aire entre la piel y la pieza'), huecos.length && par('huecos', 100, 60, 140, 5, 'Tamaño de los huecos', '%'), gomas.length && par('correa', 10, 0, 25, 1, 'Ranura para la goma (0: sin ranura)')].filter(Boolean).join('\n')}
}
p = {nombre: PARAMS[nombre] for nombre in PARAMETROS}

${varias ? `# Cada parte: su borde y sus huecos.
PARTES = [
${partes.map((p) => `    (${lista(fino(p.contorno), c2)},\n     [${p.huecos.map((h) => lista(fino(h), c2)).join(',\n      ')}]),`).join('\n')}
]` : `CONTORNO = ${lista(fino(partes[0].contorno), c2)}
HUECOS = [${huecos.map((h) => lista(fino(h), c2)).join(',\n          ')}]`}
${gomas.length ? `GOMA = ${lista(gomas, c2)}\n` : ''}${t.texto}
${CASCARA}${RELIEVE}

def estirar(puntos, escala):
    cx = (min(x for x, _ in puntos) + max(x for x, _ in puntos)) / 2
    cz = (min(z for _, z in puntos) + max(z for _, z in puntos)) / 2
    return [(cx + (x - cx) * escala, cz + (z - cz) * escala) for x, z in puntos]


${varias ? `por_dentro, por_fuera = lisa(alejar(CARA, p["holgura"])), lisa(alejar(CARA, p["holgura"] + p["grosor"]))
resultado = Compound(label="${nombre}", children=[
    Rot(90, 0, 0) * cascara(por_dentro, por_fuera, [borde] + [estirar(hueco, p.get("huecos", 100) / 100) for hueco in huecos])
    for borde, huecos in PARTES])
` : `lazos = [CONTORNO]
${huecos.length ? 'lazos += [estirar(hueco, p["huecos"] / 100) for hueco in HUECOS]\n' : ''}${gomas.length ? `if p["correa"] > 0:
    for x, z in GOMA:
        lazos.append([(x + 1.7 * np.cos(t), z + p["correa"] / 2 * np.sin(t)) for t in np.arange(12) * np.pi / 6])
` : ''}tumbada = cascara(lisa(alejar(CARA, p["holgura"])), lisa(alejar(CARA, p["holgura"] + p["grosor"])), lazos)
resultado = Rot(90, 0, 0) * tumbada
`}${COMPROBAR}`;
}

// ------------------------------------------------------------------ anillo de la cabeza
const CAIDA = 0.13; // la corona se lleva un poco caída hacia atrás

/** Contorno de la cabeza a la altura de la frente, visto desde arriba: { a, r, p } cada pocos grados. */
export function anillo({ m, v, s }, sube = 0, n = 72) {
  const alto = s.frente[2] + sube; const plano = (y) => alto - (y - s.frente[1]) * CAIDA;
  const radios = new Float64Array(n); const c = [0, (s.frente[1] + s.nuca[1]) / 2];
  for (let i = 0; i < m.n; i++) {
    const [x, y, z] = [v[i * 3], v[i * 3 + 1], v[i * 3 + 2]];
    if (m.zona[i] === 8 || Math.abs(z - plano(y)) > 7) continue;
    const k = Math.round(Math.atan2(y - c[1], x) / (2 * Math.PI) * n + n) % n;
    radios[k] = Math.max(radios[k], Math.hypot(x, y - c[1]));
  }
  for (let k = 0; k < n; k++) if (!radios[k]) radios[k] = radios[(k + 1) % n] || radios[(k + n - 1) % n] || 90;
  let lisos = radios;
  for (let vuelta = 0; vuelta < 3; vuelta++) lisos = lisos.map((x, k) => (lisos[(k + n - 1) % n] + 2 * x + lisos[(k + 1) % n]) / 4);
  return Array.from(lisos, (r, k) => { const a = k / n * 2 * Math.PI; const [x, y] = [r * Math.cos(a), c[1] + r * Math.sin(a)]; return { a, r, p: [x, y, plano(y)] }; });
}

/**
 * Corona abierta por detrás: un dibujo plano enrollado alrededor de la cabeza.
 * `puntas` cuántas; `alto` de la más alta; `pelo` el aire que se deja; `pico` baja por la frente.
 */
export function corona(cabeza, { puntas = 9, alto = 42, banda = 11, pelo = 3, grosor = 2.4, pico = 0, vuelo = 5 } = {}) {
  const l = anillo(cabeza, 8); const n = l.length; const cy = (cabeza.s.frente[1] + cabeza.s.nuca[1]) / 2;
  // De la nuca a la nuca pasando por la frente (ángulo -90°), sin cerrar del todo: se ajusta con una goma.
  const N = 48; const abre = 0.09; const pts = [];
  for (let k = 0; k <= N; k++) {
    const a = Math.PI / 2 + abre + (2 * Math.PI - 2 * abre) * k / N; const f = (a / (2 * Math.PI) * n) % n; const i = Math.floor(f); const w = f - i;
    const r = mezclar(l[i].r, l[(i + 1) % n].r, w) + pelo; pts.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  const s = [0]; for (let k = 1; k <= N; k++) s.push(s[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
  const L = s[N]; const medio = L / 2;
  const hueco = L / puntas; const adornos = [];
  const cresta = (u) => 0.62 + 0.38 * Math.cos((u - medio) / medio * Math.PI / 1.15); // más alta delante
  const dibujo = ([u, h]) => {
    const fuera = Math.max(3 - u, u - (L - 3));
    let d = Math.max(Math.abs(h - banda / 2) - banda / 2, fuera);
    for (let k = 0; k < puntas; k++) {
      const c = hueco * (k + 0.5); const H = Math.max(banda + 8, alto * cresta(c)); const t = acotar((h - banda * 0.4) / (H - banda * 0.4), 0, 1);
      const ancho = hueco * 0.46 * (1 - t) ** 1.5 + 1.1;
      d = unir(3, d, Math.max((Math.abs(u - c) - ancho) * 0.75, banda * 0.3 - h, h - H), Math.hypot(u - c, h - H) - 2.6);
    }
    if (pico) d = unir(6, d, Math.max((Math.abs(u - medio) - pico * 0.55 * acotar(1 + (h - 1) / pico, 0, 1) - 1) * 0.8, h - banda * 0.6, -pico - h));
    return Math.max(d, fuera - 0.5);
  };
  for (let k = 0; k < puntas; k++) { const c = hueco * (k + 0.5); const y = banda * 0.5 + 1.5; const R = Math.min(3.4, hueco * 0.16, (banda * 0.5 - 0.2) / 1.35); adornos.push([[c, y - R * 1.35], [c + R * 0.55, y - R * 0.6], [c + R, y], [c + R * 0.55, y + R * 0.6], [c, y + R * 1.35], [c - R * 0.55, y + R * 0.6], [c - R, y], [c - R * 0.55, y - R * 0.6]]); }
  for (const u of [7.5, L - 7.5]) adornos.push(Array.from({ length: 10 }, (_, k) => [u + 1.6 * Math.cos(k * Math.PI / 5), banda / 2 + Math.min(3, banda / 2 - 1.5) * Math.sin(k * Math.PI / 5)]));
  const lazos = [marchar(dibujo, [-6, L + 6, -pico - 6, alto + 8], 1, 2.6)[0], ...adornos];
  const d = { pts, s, L, lazos, grosor, vuelo, alto };
  const base = cabeza.s.frente[2] + 8;
  const poner = ([x, y, z]) => { const Y = y + cy; return [x, Y, base - (Y - cabeza.s.frente[1]) * CAIDA + z]; };
  return { nombre: 'Corona a tu medida', tipo: 'corona', centro: [0, Math.round(cy), Math.round(base)], datos: d, malla: () => mallaCorona(d, poner), codigo: () => scriptCorona(d) };
}

function mallaCorona({ pts, s, lazos, grosor, vuelo, alto }, poner) {
  const n = pts.length - 1;
  const en = (u, h, g) => {
    let i = 0; while (i < n - 1 && s[i + 1] < u) i++;
    const w = (u - s[i]) / (s[i + 1] - s[i]); const P = [-1, 0, 1, 2].map((o) => pts[acotar(i + o, 0, n)]);
    const c = [0, 1].map((e) => 0.5 * (2 * P[1][e] + (P[2][e] - P[0][e]) * w + (2 * P[0][e] - 5 * P[1][e] + 4 * P[2][e] - P[3][e]) * w * w + (3 * P[1][e] - P[0][e] - 3 * P[2][e] + P[3][e]) * w ** 3));
    const r = Math.hypot(...c) || 1; const sale = g + vuelo * h / alto;
    return poner([c[0] * (1 + sale / r), c[1] * (1 + sale / r), h]);
  };
  const l = lazos.map((q, i) => orientar(lazo(q), i === 0)); const { puntos, tri } = teselar(l, 5); const pos = [];
  const P = (i, g) => en(puntos[i][0], puntos[i][1], g);
  for (const [a, b, c] of tri) pos.push(...P(a, grosor), ...P(b, grosor), ...P(c, grosor), ...P(a, 0), ...P(c, 0), ...P(b, 0));
  let o = 0;
  for (const q of l) { for (let i = 0; i < q.length; i++) { const [a, b] = [o + i, o + (i + 1) % q.length]; pos.push(...P(a, 0), ...P(b, 0), ...P(b, grosor), ...P(a, 0), ...P(b, grosor), ...P(a, grosor)); } o += q.length; }
  return new Float32Array(pos);
}

function scriptCorona({ pts, lazos, grosor, vuelo, alto }) {
  const texto = (l) => `[${l.map(([x, y]) => `(${num(x)}, ${num(y)})`).join(', ')}]`;
  return `${CABECERA('Corona a tu medida').replace('# CARA es el relieve de la zona que toca la pieza, en décimas de milímetro.', '# CABEZA es el contorno de la frente visto desde arriba; DIBUJO, la corona desenrollada.')}from OCP.GeomAPI import GeomAPI_Interpolate
from OCP.GeomFill import GeomFill
from OCP.collections import HArray1_gp_Pnt
from OCP.gp import gp_Pnt

PARAMETROS = {
${[par('grosor', grosor, 1.2, 5, 0.1, 'Grueso'), par('holgura', 0, -4, 12, 0.5, 'Aire de más (o de menos) alrededor de la cabeza'), par('vuelo', vuelo, 0, 25, 1, 'Cuánto se abre hacia arriba')].join('\n')}
}
p = {nombre: PARAMS[nombre] for nombre in PARAMETROS}

CABEZA = np.array(${texto(pts)})
DIBUJO = [${lazos.map(texto).join(',\n          ')}]
ALTO = ${num(alto)}
BAJO = ${num(Math.min(...lazos[0].map((q) => q[1])) - 2)}
CIMA = ${num(Math.max(...lazos[0].map((q) => q[1])) + 2)}
RECORRIDO = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(CABEZA, axis=0).T))])
${CASCARA}

def curva(sale, z):
    """El contorno de la cabeza, separado hacia fuera, a esa altura. Su parámetro son milímetros recorridos."""
    radio = np.hypot(*CABEZA.T)[:, None]
    puntos, medidas = HArray1_gp_Pnt(1, len(CABEZA)), HArray1_double(1, len(CABEZA))
    for k, (x, y) in enumerate(CABEZA * (1 + sale / radio)):
        puntos.SetValue(k + 1, gp_Pnt(float(x), float(y), float(z)))
        medidas.SetValue(k + 1, float(RECORRIDO[k]))
    ajuste = GeomAPI_Interpolate(puntos, medidas, False, 1e-7)
    ajuste.Perform()
    return ajuste.Curve()


def pared(sale):
    abre = p["vuelo"] / ALTO
    superficie = GeomFill.Surface_s(curva(sale + abre * CIMA, CIMA), curva(sale + abre * BAJO, BAJO))
    superficie.ExchangeUV()  # primero la altura: así el volumen se mide sin error
    u0, u1, v0, v1 = superficie.Bounds()
    return superficie, lambda x, z: (u1 - (z - BAJO) / (CIMA - BAJO) * (u1 - u0), v0 + x / RECORRIDO[-1] * (v1 - v0))


resultado = cascara(pared(p["holgura"]), pared(p["holgura"] + p["grosor"]), DIBUJO)
${COMPROBAR}`;
}

// ------------------------------------------------------------------ busto
/** La cabeza entera, cerrada y con base plana, para imprimirla. `tamano` en tanto por uno. */
export function busto(cabeza, { tamano = 0.5 } = {}) {
  const { m, v } = cabeza; const malla = () => {
    const F = m.caras; const corte = 6; const s = new Float32Array(F.length * 3 + m.tapas.length * 3); let k = 0;
    // El borde de abajo se aplana: los puntos bajo el corte suben a él.
    const poner = (i) => { s[k++] = v[i * 3] * tamano; s[k++] = v[i * 3 + 1] * tamano; s[k++] = Math.max(v[i * 3 + 2] - corte, 0) * tamano; };
    for (const i of F) poner(i); for (const i of m.tapas) poner(i);
    return s;
  };
  return { nombre: 'Mi cabeza', tipo: 'busto', centro: [0, 0, 0], tamano, malla };
}

// ------------------------------------------------------------------ dibujar con distancias
// Un contorno se describe como «a qué distancia estoy de la forma»: así las uniones salen redondeadas solas.
const unir = (k, ...d) => d.reduce((a, b) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k / 4; });
const palo = ([x, y], [ax, ay], [bx, by], r, r2 = r) => { const [px, py, dx, dy] = [x - ax, y - ay, bx - ax, by - ay]; const t = acotar((px * dx + py * dy) / (dx * dx + dy * dy || 1), 0, 1); return Math.hypot(px - t * dx, py - t * dy) - mezclar(r, r2, t); };

/** Lazos donde `f(x, y)` cambia de signo (cuadrados que marchan), suavizados y con puntos cada `sep` mm. */
export function marchar(f, [x0, x1, y0, y1], paso = 1, sep = 2.4) {
  const nx = Math.ceil((x1 - x0) / paso) + 1; const ny = Math.ceil((y1 - y0) / paso) + 1; const g = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) g[j * nx + i] = f([x0 + i * paso, y0 + j * paso]) || 1e-6;
  const sig = new Map(); const punto = new Map();
  const cruce = (i, j, k, l) => { // clave de la arista de la rejilla y su punto
    const [a, b] = [g[j * nx + i], g[l * nx + k]]; const t = a / (a - b); const c = Math.min(j * nx + i, l * nx + k) * 2 + (j === l ? 0 : 1);
    if (!punto.has(c)) punto.set(c, [x0 + (i + (k - i) * t) * paso, y0 + (j + (l - j) * t) * paso]);
    return c;
  };
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const e = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]]; const d = e.map(([a, b]) => g[b * nx + a] < 0);
    // Cada celda aporta tramos que dejan lo de dentro a la izquierda.
    const entra = []; const sale = [];
    for (let k = 0; k < 4; k++) { const [a, b] = [e[k], e[(k + 1) % 4]]; if (d[k] !== d[(k + 1) % 4]) (d[k] ? sale : entra).push([k, cruce(...a, ...b)]); }
    for (const [k, c] of sale) { const [, m] = entra.reduce((q, x) => ((x[0] - k + 4) % 4 < (q[0] - k + 4) % 4 ? x : q)); sig.set(c, m); }
  }
  const lazos = []; const visto = new Set();
  for (const c of sig.keys()) {
    if (visto.has(c)) continue;
    const l = []; let k = c;
    while (k !== undefined && !visto.has(k)) { visto.add(k); l.push(punto.get(k)); k = sig.get(k); }
    if (l.length > 6) lazos.push(remuestrear(l, sep));
  }
  return lazos.filter((l) => Math.abs(area(l)) > 1).sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
}
function remuestrear(l, sep) {
  let q = l;
  for (let v = 0; v < 2; v++) q = q.map((p, i) => { const a = q[(i + q.length - 1) % q.length]; const b = q[(i + 1) % q.length]; return [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4]; });
  const t = [0]; q.forEach((p, i) => { const b = q[(i + 1) % q.length]; t.push(t[i] + Math.hypot(b[0] - p[0], b[1] - p[1])); });
  const n = Math.max(10, Math.round(t[q.length] / sep)); const s = []; let i = 0;
  for (let k = 0; k < n; k++) { const u = t[q.length] * k / n; while (t[i + 1] < u) i++; const w = (u - t[i]) / (t[i + 1] - t[i] || 1); const [a, b] = [q[i], q[(i + 1) % q.length]]; s.push([mezclar(a[0], b[0], w), mezclar(a[1], b[1], w)]); }
  return s;
}

/** Distancia a un polígono (negativa dentro). */
function aPoligono(l) {
  return ([x, y]) => {
    let d = Infinity; let dentro = false;
    for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
      const [ax, ay] = l[j]; const [bx, by] = l[i]; const [ex, ey] = [bx - ax, by - ay]; const [wx, wy] = [x - ax, y - ay];
      const t = acotar((wx * ex + wy * ey) / (ex * ex + ey * ey || 1), 0, 1); d = Math.min(d, (wx - ex * t) ** 2 + (wy - ey * t) ** 2);
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) dentro = !dentro;
    }
    return dentro ? -Math.sqrt(d) : Math.sqrt(d);
  };
}

/** Distancia a una línea abierta (cero encima). */
const aLinea = (l) => ([x, y]) => {
  let d = Infinity;
  for (let i = 1; i < l.length; i++) { const [ax, ay] = l[i - 1]; const [ex, ey] = [l[i][0] - ax, l[i][1] - ay]; const t = acotar(((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1), 0, 1); d = Math.min(d, (x - ax - ex * t) ** 2 + (y - ay - ey * t) ** 2); }
  return Math.sqrt(d);
};
/** Quita el temblor de la mano sin mover los extremos. */
const sinTemblor = (l) => { let q = l; for (let v = 0; v < 3; v++) q = q.map((p, i) => (i && i < q.length - 1 ? [0, 1].map((k) => (q[i - 1][k] + 2 * p[k] + q[i + 1][k]) / 4) : p)); return q; };

/**
 * Un trazo de los que forman una pieza a mano: `que` 'zona' (lo que rodea) o 'linea' (a lo largo, con su
 * `ancho`); `quita` en vez de poner; `espejo` lo repite al otro lado. `p`: puntos (x, z) en milímetros.
 * Devuelve a qué distancia queda su borde, o null si es demasiado pequeño para ser algo.
 */
function medirTrazo({ que = 'zona', ancho = 8, espejo = false, p }) {
  let d; let l = p;
  if (que === 'linea') {
    if (!p.length) return null;
    l = sinTemblor(p.length > 1 ? p : [p[0], [p[0][0] + 0.01, p[0][1]]]); const a = aLinea(l); d = (q) => a(q) - ancho / 2;
  } else {
    if (p.length < 6) return null;
    l = remuestrear(p, 3); if (Math.abs(area(l)) < 80) return null;
    d = aPoligono(l);
  }
  const m = que === 'linea' ? ancho / 2 : 0; const caja = l.reduce(([a, b, c, e], [x, z]) => [Math.min(a, x - m), Math.max(b, x + m), Math.min(c, z - m), Math.max(e, z + m)], [1e9, -1e9, 1e9, -1e9]);
  // Lejos del trazo basta con saber que está lejos: así cuarenta trazos cuestan casi lo mismo que uno.
  const rapida = (q) => { const f = Math.max(caja[0] - q[0], q[0] - caja[1], caja[2] - q[1], q[1] - caja[3]); return f > 9 ? f : d(q); };
  const borde = [Math.min(caja[0], espejo ? -caja[1] : 1e9), Math.max(caja[1], espejo ? -caja[0] : -1e9), caja[2], caja[3]];
  return { d: espejo ? (q) => unir(3, rapida(q), rapida([-q[0], q[1]])) : rapida, caja: borde };
}

/**
 * Pieza con lo que se dibujó sobre la cara: los `trazos` se suman y se restan por orden, como con un
 * lápiz y una goma. Donde tapa un ojo, se abre. Devuelve null si no llega a pieza.
 */
export function aMano(cabeza, trazos, { ojosLibres = true, ...resto } = {}) {
  const pasos = trazos.map((t) => ({ ...medirTrazo(t), quita: Boolean(t.quita) })).filter((t) => t.d);
  while (pasos.length && pasos[0].quita) pasos.shift();
  if (!pasos.length) return null;
  const trazado = (p) => pasos.reduce((k, { d, quita }) => (quita ? -unir(2, -k, d(p)) : unir(3, k, d(p))), 1e3);
  const abrir = ojosLibres ? ojos(cabeza).map(aPoligono) : [];
  const r = relieve(cabeza); const fondo = -cabeza.s.oreja[1] + 22;
  // Un ojo que cae dentro lleva su marco de 4 mm, para que el hueco no roce el borde; si cae fuera, solo muerde.
  const dentro = ojosLibres ? ojos(cabeza).filter((o) => trazado(o.reduce(([x, z], q) => [x + q[0] / o.length, z + q[1] / o.length], [0, 0])) < 0) : [];
  const marcos = dentro.map(aPoligono);
  const f = (p) => {
    let k = trazado(p);
    // Por detrás de las sienes la cara vista de frente ya no se ve: hasta ahí llega la pieza.
    k = Math.max(k, (fondo - alturaEn(r, ...p)) * 0.5);
    for (const o of marcos) k = unir(8, k, o(p) - 4);
    for (const o of abrir) k = -unir(2, -k, o(p));
    return k;
  };
  // El marco puede salirse del dibujo: cuenta para saber hasta dónde mirar.
  const todo = dentro.flat(); const cajas = [...pasos.filter((t) => !t.quita).map((t) => t.caja), ...todo.map(([x, z]) => [x, x, z, z])];
  let [x0, x1, z0, z1] = [0, 1, 2, 3].map((i) => (i % 2 ? Math.max : Math.min)(...cajas.map((c) => c[i])));
  if (trazos.some((t) => t.espejo)) { x1 = Math.max(x1, -x0); x0 = -x1; }
  const lazos = marchar(f, [x0 - 6, x1 + 6, z0 - 6, z1 + 6], 1.5, trazos.some((t) => t.que === 'linea') ? 3 : 4.5);
  // Con lo de dentro a la izquierda, un borde da la vuelta al revés que un hueco.
  const bordes = lazos.filter((l) => area(l) >= 40).slice(0, 24); if (!bordes.length || area(bordes[0]) < 80) return null;
  const partes = bordes.map((contorno) => ({ contorno, huecos: [] }));
  // Cada hueco es del borde más pequeño que lo encierra.
  for (const h of lazos.filter((l) => area(l) < -8)) partes.filter(({ contorno }) => h.every((p) => dentroDe(contorno, p))).at(-1)?.huecos.push(h);
  return { ...piel(cabeza, { partes, nombre: 'Pieza a mano', ...resto }), tipo: 'mano' };
}

// ------------------------------------------------------------------ mallas sencillas
const orientar = (l, positivo) => (area(l) > 0 === positivo ? l : [...l].reverse());
/** Lámina recta: lazos en (x, y) levantados de z0 a z1. */
export function lamina(lazos, z0, z1) {
  const l = lazos.map((q, i) => orientar(lazo(q), i === 0)); const { puntos, tri } = teselar(l, 6); const pos = [];
  const P = (i, z) => [puntos[i][0], puntos[i][1], z];
  for (const [a, b, c] of tri) pos.push(...P(a, z1), ...P(b, z1), ...P(c, z1), ...P(a, z0), ...P(c, z0), ...P(b, z0));
  let o = 0;
  for (const q of l) { for (let i = 0; i < q.length; i++) { const [a, b] = [o + i, o + (i + 1) % q.length]; pos.push(...P(a, z0), ...P(b, z0), ...P(b, z1), ...P(a, z0), ...P(b, z1), ...P(a, z1)); } o += q.length; }
  return pos;
}
/** Mueve una lista de coordenadas con una función de punto a punto. */
const mover = (pos, f) => { const s = new Float32Array(pos.length); for (let i = 0; i < pos.length; i += 3) s.set(f([pos[i], pos[i + 1], pos[i + 2]]), i); return s; };
const juntar = (...l) => { const s = new Float32Array(l.reduce((t, a) => t + a.length, 0)); let o = 0; for (const a of l) { s.set(a, o); o += a.length; } return s; };
/** Da la vuelta a los triángulos (tras un espejo). */
const alReves = (pos) => { const s = Float32Array.from(pos); for (let i = 0; i < s.length; i += 9) for (let k = 0; k < 3; k++) { const t = s[i + 3 + k]; s[i + 3 + k] = s[i + 6 + k]; s[i + 6 + k] = t; } return s; };

// ------------------------------------------------------------------ gafas
const INCLINACION = 7 * Math.PI / 180; // la montura cae un poco hacia las mejillas, como todas
const girarX = ([x, y, z], c, s, o) => [x, o[1] + (y - o[1]) * c - (z - o[2]) * s, o[2] + (y - o[1]) * s + (z - o[2]) * c];

/** Todo lo que hay que saber de la cabeza para unas gafas, en ejes donde la montura queda recta. */
function asiento(cabeza) {
  if (cabeza._asiento) return cabeza._asiento;
  const o = cabeza.s.pupilaI; const [c, q] = [Math.cos(-INCLINACION), Math.sin(-INCLINACION)];
  const v = new Float32Array(cabeza.v.length);
  for (let i = 0; i < v.length; i += 3) v.set(girarX([cabeza.v[i], cabeza.v[i + 1], cabeza.v[i + 2]], c, q, o), i);
  const s = Object.fromEntries(Object.entries(cabeza.s).map(([k, p]) => [k, girarX(p, c, q, o)]));
  const recta = { m: cabeza.m, v, s, medidas: cabeza.medidas, _rejillas: new Map() };
  const oz = (s.pupilaI[2] + s.pupilaD[2]) / 2; const cornea = -Math.min(s.pupilaI[1], s.pupilaD[1]) + 3;
  const r = relieve(recta, 2, { x: 34, z0: oz - 46, z1: oz + 34 });
  // Medio ancho de la cabeza a lo largo de la patilla, por detrás de la montura.
  const oreja = [(s.oreja[0] - s.orejaD[0]) / 2, (s.oreja[1] + s.orejaD[1]) / 2, (s.oreja[2] + s.orejaD[2]) / 2];
  const anchos = [];
  for (let d = 0; d <= 1.001; d += 0.1) {
    const y = mezclar(-cornea, oreja[1], d); const z = mezclar(oz + 6, oreja[2], d); let x = 0;
    for (let i = 0; i < v.length; i += 3) if (cabeza.m.zona[i / 3] !== 8 && Math.abs(v[i + 1] - y) < 7 && Math.abs(v[i + 2] - z) < 6) x = Math.max(x, Math.abs(v[i]));
    anchos.push({ d, x });
  }
  cabeza._asiento = { s, r, oz, cornea, oreja, anchos, o };
  return cabeza._asiento;
}

/**
 * Gafas de tres piezas con bisagra: el frente, plano para imprimirlo tumbado, y dos patillas.
 * `cuadradas` 0 = redondas, 1 = rectas; `gato` levanta la esquina; `alto` en tanto por uno del ancho.
 */
export function gafas(cabeza, { cuadradas = 0.45, gato = 0.15, alto = 0.8, aro = 3.6, grosor = 4, holgura = 0.4 } = {}) {
  const A = asiento(cabeza); const { r, oz, oreja } = A; const piel_ = alejar(r, holgura);
  const nivel = (x, z) => alturaEn(piel_, x, z);
  // Hasta dónde se acercan los aros: a 12 mm del ojo, sin tocar cejas ni pómulos.
  let detras = A.cornea + 11;
  for (let x = 16; x <= 34; x += 3) for (let z = oz - 20; z <= oz + 18; z += 4) detras = Math.max(detras, nivel(x, z) + 1.5);
  // La nariz a la altura de la montura: el puente se apoya donde ya no cabe más abajo.
  const borde = (z, n, lado) => { let x = 0; for (let k = 0; k <= 32; k += 0.25) if (nivel(lado * k, z) >= n) x = k; return x; };
  let puente = oz + 16; while (puente > oz - 14 && nivel(0, puente) < detras - 0.6) puente -= 0.5;
  const filas = []; for (let z = puente; z >= oz - 24; z -= 1.5) filas.push([z, borde(z, detras, -1), borde(z, detras, 1)]);
  const nariz = (p) => { const [x, z] = p; if (z > puente) return Math.hypot(x, z - puente); const f = acotar((puente - z) / 1.5, 0, filas.length - 1.001); const i = Math.floor(f); const l = x < 0 ? 1 : 2; return Math.abs(x) - mezclar(filas[i][l], filas[i + 1][l], f - i); };
  const zc = oz - 2; const medio = Math.max(borde(zc - 7, detras, 1), borde(zc - 7, detras, -1));
  const dbl = 2 * acotar(medio + aro * 0.6, 7.5, 12);
  // La bisagra, donde la patilla libra toda la cabeza hasta la oreja.
  const E = 3.4; const largoP = detras + oreja[1]; const xe = oreja[0] + 0.6;
  let xh = 0; for (const { d, x } of A.anchos) if (d < 0.9) xh = Math.max(xh, (x + 0.6 - xe * d) / (1 - d));
  xh = acotar(xh, 56, xe + 3);
  const W = xh + E - 5.5 - aro - dbl / 2; const H = W * alto; const cx = dbl / 2 + W / 2; const exp = mezclar(2, 5, cuadradas);
  const hueco = ([x, z]) => { const u = Math.abs(x) - cx; const t = u / (W / 2); const w = z - zc - gato * 9 * Math.max(0, t) ** 2 * (z > zc ? 1 : 0.35) + 1.2 * Math.max(0, -t); const a = Math.abs(t); const b = Math.abs(w / (H / 2)); const k = (a ** exp + b ** exp) ** (1 / exp); return (k - 1) * Math.min(W, H) / 2 * (0.9 + 0.1 * k); };
  // El cristal deja sitio a la nariz, así el aro la rodea entero.
  const lente = (p) => -unir(6, -hueco(p), (nariz(p) - aro - 0.6) * 0.86);
  const zh = zc + H * 0.2 + gato * 6; const pz = Math.max(puente + 3.2, zc + H * 0.12);
  const frente = (p) => { const q = [Math.abs(p[0]), p[1]]; const f = unir(5, lente(p) - aro, palo(q, [0, pz], [dbl / 2 + 3, pz - 0.6], 2.9), palo(q, [cx + W / 2, zh], [xh + E - 3.3, zh], 3.3)); return Math.max(f, -(nariz(p) - 0.3)); };
  const caja = [-(xh + E + 4), xh + E + 4, zc - H / 2 - aro - 5, zc + H / 2 + aro + 12];
  const lazos = marchar((p) => Math.max(frente(p), -lente(p)), caja, 0.8, 3.2).filter((l) => Math.abs(area(l)) > 60);
  // Plaquetas: siguen los costados de la nariz y bajan hacia la piel, no más de 9 mm.
  const plaquetas = [1, -1].map((lado) => {
    const m = (p) => { const n = nivel(p[0], p[1]); return Math.max(n - (detras - 0.4), detras - 9 - n, lado * -p[0] + 1.5, p[1] - (puente + 0.5), puente - 19 - p[1], -lente(p) - 2.4) * 0.6; };
    return marchar(m, lado > 0 ? [0, 26, puente - 22, puente + 4] : [-26, 0, puente - 22, puente + 4], 0.5, 1.8)[0];
  }).filter((l) => l && Math.abs(area(l)) > 12);
  // Patilla, de perfil: recta hasta la oreja y luego baja por detrás.
  const u = largoP; const zo = oreja[2] + 2.8; const giroP = Math.atan2(xe - xh, u);
  const eje = [[1.2, zh], [u * 0.55, mezclar(zh, zo, 0.62)], [u - 4, zo], [u + 8, zo - 3], [u + 19, zo - 14], [u + 27, zo - 30]];
  const curva = suaveAbierta(eje, 6);
  const patilla = marchar((p) => Math.min(...curva.slice(1).map((b, i) => palo(p, curva[i], b, mezclar(3.1, 2.5, i / curva.length), mezclar(3.1, 2.5, (i + 1) / curva.length)))), [-4, u + 34, zo - 40, Math.max(zh, zo) + 8], 0.8);
  // El arranque es recto: hace de tope contra el frente.
  const recorte = patilla.map((l) => l.map(([x, z]) => [Math.max(x, 0.25), z]));
  const d = { cabeza, A, detras, grosor, lazos, plaquetas, patilla: recorte, xh, xe, zh, E, giroP, aro, puente, zc, holgura, r, piel: piel_, ancho: 2 * (xh + E), lente: [W, H], dbl };
  const centro = [0, Math.round(-detras), Math.round(zc)];
  return { nombre: 'Gafas a tu medida', tipo: 'gafas', centro, datos: d, malla: () => mallaGafas(d), codigo: () => scriptGafas(d, centro) };
}
function suaveAbierta(p, n) {
  const s = [];
  for (let i = 0; i < p.length - 1; i++) { const [a, b, c, d] = [p[Math.max(0, i - 1)], p[i], p[i + 1], p[Math.min(p.length - 1, i + 2)]]; for (let j = 0; j < n; j++) { const t = j / n; s.push([0, 1].map((e) => 0.5 * (2 * b[e] + (c[e] - a[e]) * t + (2 * a[e] - 5 * b[e] + 4 * c[e] - d[e]) * t * t + (3 * b[e] - a[e] - 3 * c[e] + d[e]) * t ** 3))); } }
  return [...s, p.at(-1)];
}

const BISAGRA = { r: 3, eje: 3.5, dentro: 1.4, alto: 9, medio: 3.4, pasador: 1.9 };
const redondo = (x, y, r, n = 20) => Array.from({ length: n }, (_, i) => [x + r * Math.cos(i / n * 2 * Math.PI), y + r * Math.sin(i / n * 2 * Math.PI)]);

/** Malla de las gafas en ejes de Forja, sobre la cabeza. */
function mallaGafas(d) {
  const { detras, grosor, lazos, plaquetas, patilla, xh, zh, E, giroP, A } = d; const partes = [];
  const deFrente = ([x, z, y]) => [x, -(detras + y), z]; // de lámina tumbada a su sitio
  partes.push(mover(lamina(lazos, 0, grosor), deFrente));
  const tope = { ...d.piel, h: d.piel.h.map(() => detras + 0.4) };
  for (const l of plaquetas) partes.push(mallaPiel(l, [], { ...d.piel, h: d.piel.h.map((h) => Math.min(h, detras)) }, tope));
  const { r, eje, dentro, alto, medio } = BISAGRA;
  for (const lado of [1, -1]) {
    const espejo = (pos) => (lado > 0 ? pos : alReves(mover(pos, ([x, y, z]) => [-x, y, z])));
    const bx = xh - dentro; const by = -detras + eje;
    const nudillo = (z0, z1) => mover(lamina([redondo(bx, by, r)], z0, z1), (p) => p);
    const taco = (x0, x1, y0, y1, z0, z1) => lamina([[[x0, y0], [x1, y0], [x1, y1], [x0, y1]].flatMap((p, i, l) => { const q = l[(i + 1) % 4]; return [p, p.map((v, k) => mezclar(v, q[k], 0.02)), p.map((v, k) => mezclar(v, q[k], 0.5)), p.map((v, k) => mezclar(v, q[k], 0.98))]; })], z0, z1);
    for (const s of [1, -1]) { const [a, b] = [zh + s * (medio / 2 + 0.3), zh + s * alto / 2].sort((p, q) => p - q); partes.push(espejo(nudillo(a, b)), espejo(Float32Array.from(taco(bx - r, bx + r, -detras - 0.5, by, a, b)))); }
    const cos = Math.cos(giroP); const sen = Math.sin(giroP);
    partes.push(espejo(mover(lamina(patilla, 0, E), ([u, z, t]) => { const [x, y] = [t, u]; return [xh + x * cos + y * sen, -detras - x * sen + y * cos, z]; })));
    partes.push(espejo(nudillo(zh - medio / 2, zh + medio / 2)), espejo(Float32Array.from(taco(bx, xh + 0.6, by - 1.6, by + r, zh - medio / 2, zh + medio / 2))));
  }
  const [c, q] = [Math.cos(INCLINACION), Math.sin(INCLINACION)];
  return mover(juntar(...partes), (p) => girarX(p, c, q, A.o));
}

function scriptGafas(d, centro) {
  const c2 = [0, centro[2]]; const { detras, xh, zh, E, giroP } = d; const cy = centro[1];
  const caja = d.plaquetas.flat().reduce((c, [x, z]) => [Math.min(c[0], x), Math.max(c[1], x), Math.min(c[2], z), Math.max(c[3], z)], [-10, 10, d.puente - 6, d.puente]);
  const t = trozo(d.r, caja, centro, 6); const filaPatilla = d.patilla[0];
  return `${CABECERA('Gafas a tu medida')}
PARAMETROS = {
${[par('grosor', d.grosor, 2.5, 7, 0.1, 'Grueso del frente'), par('patilla', E, 2.4, 5, 0.1, 'Grueso de las patillas'), par('holgura', d.holgura, 0, 2, 0.1, 'Aire entre las plaquetas y la nariz'), par('ranura', 0.8, 0, 1.4, 0.1, 'Ranura para los cristales (0: sin ranura)'), par('pasador', BISAGRA.pasador, 1.2, 3.2, 0.1, 'Agujero de la bisagra: filamento de 1,75 o tornillo M2')].join('\n')}
}
p = {nombre: PARAMS[nombre] for nombre in PARAMETROS}

# De frente: el borde y los dos huecos de los cristales. De lado: el perfil de la patilla.
FRENTE = ${lista(d.lazos[0], c2)}
CRISTALES = [${d.lazos.slice(1).map((l) => lista(l, c2)).join(',\n             ')}]
PLAQUETAS = [${d.plaquetas.map((l) => lista(l, c2)).join(',\n             ')}]
PATILLA = ${lista(filaPatilla, [0, centro[2]])}
DETRAS = ${num(detras + cy)}   # cara de atrás del frente
BISAGRA_X, BISAGRA_Z = ${num(xh)}, ${num(zh - centro[2])}
ABRE = ${(giroP * 180 / Math.PI).toFixed(2)}      # grados que se abre cada patilla hasta la oreja
${t.texto}
${CASCARA}${RELIEVE}

def tramos(puntos):
    borde = Edge.make_spline([Vector(x, z) for x, z in puntos], periodic=True)
    cortes = np.linspace(0, 1, max(4, len(puntos) // 16) + 1)
    return [borde.trim(float(a), float(b)) for a, b in zip(cortes, cortes[1:])]


def lazo(puntos):
    return Wire(tramos(puntos))


def agrandar(puntos, cuanto):
    """Los mismos puntos, separados hacia fuera."""
    q = np.array(puntos)
    tx, tz = (np.roll(q, -1, 0) - np.roll(q, 1, 0)).T
    largo = np.hypot(tx, tz)
    signo = np.sign(np.sum(q[:, 0] * np.roll(q[:, 1], -1) - q[:, 1] * np.roll(q[:, 0], -1)))
    return q + signo * cuanto * np.stack([tz / largo, -tx / largo], 1)


def lamina(borde, huecos, desde, grueso):
    return Pos(0, 0, desde) * Solid.extrude(Face(lazo(borde), [lazo(h) for h in huecos]), Vector(0, 0, grueso))


def tapa(borde, huecos, z):
    return (Pos(0, 0, z) * Face(lazo(borde), [lazo(h) for h in huecos])).wrapped


def muro(borde, z0, z1):
    return [Face.extrude(Pos(0, 0, z0) * tramo, Vector(0, 0, z1 - z0)).wrapped for tramo in tramos(borde)]


# ---- el frente, tumbado: su Z es hacia fuera
FUERA = DETRAS + p["grosor"]
caras = [tapa(FRENTE, CRISTALES, DETRAS), tapa(FRENTE, CRISTALES, FUERA), *muro(FRENTE, DETRAS, FUERA)]
for cristal in CRISTALES:
    if p["ranura"] <= 0:
        caras += muro(cristal, DETRAS, FUERA)
        continue
    # La ranura del cristal: 1,6 mm de ancho, a mitad de grueso.
    fondo, z0, z1 = agrandar(cristal, p["ranura"]), (DETRAS + FUERA) / 2 - 0.8, (DETRAS + FUERA) / 2 + 0.8
    caras += [*muro(cristal, DETRAS, z0), tapa(fondo, [cristal], z0), *muro(fondo, z0, z1), tapa(fondo, [cristal], z1), *muro(cristal, z1, FUERA)]
frente = cerrar(caras)
piel = lisa(np.minimum(alejar(CARA, p["holgura"]), DETRAS - 0.1))
apoyos = [cascara(piel, lisa(np.full_like(CARA, DETRAS + 0.6)), [plaqueta]) for plaqueta in PLAQUETAS]

# ---- la bisagra: dos nudillos en el frente y uno en la patilla
RADIO, EJE, DENTRO, ALTO, MEDIO = ${BISAGRA.r}, ${BISAGRA.eje}, ${BISAGRA.dentro}, ${BISAGRA.alto}, ${BISAGRA.medio}
bx, by = BISAGRA_X - DENTRO, EJE - DETRAS
agujero = Pos(bx, by, BISAGRA_Z) * Cylinder(p["pasador"] / 2, ALTO + 4)
hueco = Pos(bx, by, BISAGRA_Z) * Cylinder(RADIO + 0.4, MEDIO + 0.6)
macho = Pos(bx, by, BISAGRA_Z) * Cylinder(RADIO, ALTO)
macho += Pos(bx, by - EJE / 2, BISAGRA_Z) * Box(2 * RADIO, EJE + 0.6, ALTO)
macho -= hueco + Pos(bx, by - EJE / 2, BISAGRA_Z) * Box(2 * RADIO + 0.8, EJE, MEDIO + 0.6) + agujero

# ---- la patilla: su perfil está en el plano Y-Z
varilla = Rot(0, 0, 90) * Rot(90, 0, 0) * lamina(PATILLA, [], 0, p["patilla"])
varilla = Pos(BISAGRA_X, -DETRAS, 0) * Rot(0, 0, -ABRE) * varilla
nudillo = Pos(bx, by, BISAGRA_Z) * Cylinder(RADIO, MEDIO)
nudillo += Pos(bx + (DENTRO + 0.8) / 2, by + (RADIO - 1.6) / 2, BISAGRA_Z) * Box(DENTRO + 0.8, RADIO + 1.6, MEDIO)
patilla = varilla + nudillo - agujero
# La patilla no entra donde giran los nudillos del frente, ni toca el frente al cerrarse.
for lado in (1, -1):
    patilla -= Pos(bx, by, BISAGRA_Z + lado * (MEDIO / 2 + 2)) * Cylinder(RADIO + 0.35, 4)
    patilla -= Pos(bx, by - EJE / 2, BISAGRA_Z + lado * (MEDIO / 2 + 2)) * Box(2 * RADIO + 0.7, EJE, 4)
patilla -= Pos(bx, -DETRAS - 5 + 0.2, BISAGRA_Z) * Box(20, 10, 20)

otro_macho, otra = mirror(macho, about=Plane.YZ), mirror(patilla, about=Plane.YZ)
de_pie = Rot(90, 0, 0)
frente = (de_pie * frente).fuse(*[de_pie * apoyo for apoyo in apoyos], *macho.solids(), *otro_macho.solids())
# Con la inclinación con la que se llevan puestas.
puestas = Rot(${(INCLINACION * 180 / Math.PI).toFixed(1)}, 0, 0)
piezas = {"Frente": puestas * frente, "Patilla izquierda": puestas * patilla, "Patilla derecha": puestas * otra}
for nombre, solido in piezas.items():
    solido.label = nombre
resultado = Compound(label="Gafas", children=list(piezas.values()))
${COMPROBAR}`;
}

// ------------------------------------------------------------------ probarse cualquier otra pieza
export const SITIOS = [['puesto', 'Como está'], ['encima', 'Encima'], ['casco', 'A mi tamaño'], ['frente', 'Frente'], ['ojos', 'Ojos'], ['nariz', 'Nariz'], ['orejas', 'Orejas']];
/** A qué altura queda la base de una pieza que se deja caer sobre la cabeza. Nunca más abajo de la frente. */
function apoyar(cabeza, malla, [dx, dy, dz]) {
  const { m, v, s } = cabeza; const P = 2.5; const N = 100; const cy = (s.frente[1] + s.nuca[1]) / 2;
  const techo = new Float32Array(N * N).fill(-Infinity); const suelo = new Float32Array(N * N).fill(Infinity);
  const pintar = (h, mejor, punto, cuantos) => {
    for (let t = 0; t < cuantos; t++) {
      const [a, b, c] = [punto(t, 0), punto(t, 1), punto(t, 2)];
      // Las esquinas cuentan siempre; el interior, si el triángulo cruza algún centro de casilla.
      for (const p of [a, b, c]) { const i = Math.round(p[0]); const j = Math.round(p[1]); if (i >= 0 && j >= 0 && i < N && j < N) h[j * N + i] = mejor(h[j * N + i], p[2]); }
      const d = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]); if (Math.abs(d) < 1e-9) continue;
      const lim = (e) => [Math.max(0, Math.ceil(Math.min(a[e], b[e], c[e]))), Math.min(N - 1, Math.floor(Math.max(a[e], b[e], c[e])))]; const [i0, i1] = lim(0); const [j0, j1] = lim(1);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const w1 = ((i - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (j - a[1])) / d; const w2 = ((b[0] - a[0]) * (j - a[1]) - (i - a[0]) * (b[1] - a[1])) / d;
        if (w1 >= 0 && w2 >= 0 && w1 + w2 <= 1) h[j * N + i] = mejor(h[j * N + i], a[2] + w1 * (b[2] - a[2]) + w2 * (c[2] - a[2]));
      }
    }
  };
  const casilla = (x, y, z) => [x / P + N / 2, (y - cy) / P + N / 2, z];
  const F = m.caras; pintar(techo, Math.max, (t, k) => { const q = F[t * 3 + k] * 3; return casilla(v[q], v[q + 1], v[q + 2]); }, F.length / 3);
  pintar(suelo, Math.min, (t, k) => { const q = t * 9 + k * 3; return casilla(malla[q] + dx, malla[q + 1] + dy, malla[q + 2] + dz); }, malla.length / 9);
  let base = s.frente[2] + 6;
  for (let i = 0; i < techo.length; i++) if (techo[i] > s.frente[2] - 10 && suelo[i] < Infinity) base = Math.max(base, techo[i] - suelo[i]);
  return base;
}

/** Dónde va una pieza si nadie lo ha dicho: `hecha` = se modeló sobre una cabeza, así que ya está en su sitio. */
export function sitioAuto(cabeza, [x0, x1, y0, y1, z0, z1], nombre = '', hecha = false) {
  if (hecha) return 'puesto';
  const { s } = cabeza; const ancho = x1 - x0;
  // Flota a la altura de la cabeza, centrada y rodeándola o ante la cara: está hecha en sus ejes.
  const centrada = Math.abs((x0 + x1) / 2) < 25 && z0 > 90;
  const enSuSitio = centrada && ancho > 20 && ancho < 480 && y0 < s.frente[1] + 40 && z0 < s.frente[2] + 60 && z1 > s.menton[2];
  if (enSuSitio) return 'puesto';
  if (/gafa|lente|anteojo|antifaz|m[aá]scara|mask|visor/i.test(nombre) && ancho > 90 && ancho < 230) return 'ojos';
  if (/pendiente|arete|zarcillo|earring/i.test(nombre) && ancho < 60) return 'orejas';
  if (/casco|yelmo|helmet|cowl|capucha/i.test(nombre)) return ancho > cabeza.medidas.ancho + 4 && ancho < 330 ? 'encima' : 'casco';
  return Math.max(ancho, y1 - y0, z1 - z0) > 320 ? 'casco' : 'encima';
}

/** Ancho y centro de una pieza por donde entraría la cabeza: su parte baja, sin contar cuernos ni alas. */
function boca(malla, [x0, x1, y0, y1, z0, z1]) {
  const [b, t] = [z0 + (z1 - z0) * 0.12, z0 + (z1 - z0) * 0.45]; let [a, c, d, e] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < (malla?.length ?? 0); i += 3) if (malla[i + 2] >= b && malla[i + 2] <= t) { a = Math.min(a, malla[i]); c = Math.max(c, malla[i]); d = Math.min(d, malla[i + 1]); e = Math.max(e, malla[i + 1]); }
  return c - a > 1 && e - d > 1 ? { ancho: c - a, fondo: e - d, x: (a + c) / 2, y: (d + e) / 2 } : { ancho: x1 - x0, fondo: y1 - y0, x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
}

/**
 * Dónde va una pieza cualquiera, por su caja [x0, x1, y0, y1, z0, z1], en cada sitio de la cabeza.
 * Devuelve una o dos matrices 4×4 (por filas). Si está tumbada, se pone de pie mirando al frente.
 * 'puesto' la deja como está: ya se modeló en los ejes de la cabeza.
 * Con `malla` (9 números por triángulo), lo que va encima cae hasta apoyarse: un sombrero encaja, no flota.
 */
export function colocar(cabeza, caja, sitio, malla = null) {
  if (sitio === 'puesto') return [[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]];
  if (sitio === 'casco') {
    // El casco de una figura, a tu tamaño: se escala por su boca y cae hasta apoyarse.
    const { s, medidas } = cabeza; const b = boca(malla, caja); const fondo = s.nuca[1] - s.frente[1];
    const k = Math.max((medidas.ancho + 24) / b.ancho, (fondo + 24) / b.fondo); const y = (s.frente[1] + s.nuca[1]) / 2; const [dx, dy] = [-b.x * k, y - b.y * k];
    const grande = malla ? Float32Array.from(malla, (x) => x * k) : null; const dz = grande ? apoyar(cabeza, grande, [dx, dy, -caja[4] * k]) - caja[4] * k : s.frente[2] - caja[4] * k;
    return [[k, 0, 0, dx, 0, k, 0, dy, 0, 0, k, dz, 0, 0, 0, 1]];
  }
  const { s, v } = cabeza; const [x0, x1, y0, y1, z0, z1] = caja; const c = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2]; const t = [x1 - x0, y1 - y0, z1 - z0];
  // Unas gafas o una diadema también son más bajas que anchas, pero rodean la cabeza: ya están bien puestas.
  const rodea = t[0] > 120 && t[1] > 100 && t[2] < 75;
  const tumbada = sitio !== 'encima' && !rodea && t[2] < Math.min(t[0], t[1]);
  // De pie: su Z pasa a mirar al frente (-Y) y su Y, hacia arriba.
  const [ancho, fondo, alto] = tumbada ? [t[0], t[2], t[1]] : t;
  const poner = (x, y, z) => (tumbada
    ? [1, 0, 0, x - c[0], 0, 0, -1, y + c[2], 0, 1, 0, z - c[1], 0, 0, 0, 1]
    : [1, 0, 0, x - c[0], 0, 1, 0, y - c[1], 0, 0, 1, z - c[2], 0, 0, 0, 1]);
  if (sitio === 'encima') {
    let cima = -Infinity; for (let i = 2; i < v.length; i += 3) cima = Math.max(cima, v[i]);
    const y = (s.frente[1] + s.nuca[1]) / 2; const base = malla ? apoyar(cabeza, malla, [-c[0], y - c[1], -z0]) : cima - 6;
    return [poner(0, y, base + alto / 2)];
  }
  if (sitio === 'orejas') {
    // El lóbulo: lo más bajo de la oreja que queda hacia delante.
    return [s.oreja, s.orejaD].map((o) => { let l = o; for (let i = 0; i < cabeza.m.n; i++) if (cabeza.m.zona[i] === 8 && v[i * 3] * o[0] > 0 && v[i * 3 + 2] < l[2]) l = [v[i * 3], v[i * 3 + 1], v[i * 3 + 2]]; return poner(l[0] + Math.sign(o[0]) * (2 + Math.min(ancho, 8) / 2), l[1] - 2, l[2] + 5 - alto / 2); });
  }
  const p = { frente: s.frente, ojos: [0, Math.min(s.pupilaI[1], s.pupilaD[1]) - 12, (s.pupilaI[2] + s.pupilaD[2]) / 2], nariz: s.nariz }[sitio] ?? s.frente;
  // Lo que tiene patillas rodea la cabeza: es su frente, y no su espalda, lo que queda ante la cara.
  return [poner(p[0], fondo > 60 ? p[1] - 6 + fondo / 2 : p[1] - fondo / 2 - 0.5, p[2])];
}
