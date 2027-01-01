// Forja — mezclar versiones (ADR 0062): a dónde va cada punto de tu pieza en otra versión suya.
// Sin DOM ni three.js. Las mallas son triángulos sueltos (9 números cada uno), como las da Forja.
import { Forma } from "./vida-malla.js?v=20261208";

/** Vértices sin repetir y, para cada esquina de triángulo, cuál es el suyo. */
export function unir(pos, paso = 1e-3) {
  const de = new Uint32Array(pos.length / 3); const v = []; const vistos = new Map();
  for (let i = 0; i < de.length; i++) {
    const k = `${Math.round(pos[i * 3] / paso)},${Math.round(pos[i * 3 + 1] / paso)},${Math.round(pos[i * 3 + 2] / paso)}`;
    let n = vistos.get(k); if (n === undefined) { n = v.length / 3; vistos.set(k, n); v.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); }
    de[i] = n;
  }
  return { v: Float64Array.from(v), de };
}
function cara(P, t, n) {
  const a = t * 9; const ux = P[a + 3] - P[a]; const uy = P[a + 4] - P[a + 1]; const uz = P[a + 5] - P[a + 2]; const wx = P[a + 6] - P[a]; const wy = P[a + 7] - P[a + 1]; const wz = P[a + 8] - P[a + 2];
  n[0] = uy * wz - uz * wy; n[1] = uz * wx - ux * wz; n[2] = ux * wy - uy * wx; const l = Math.hypot(n[0], n[1], n[2]); if (l) { n[0] /= l; n[1] /= l; n[2] /= l; } return l / 2;
}

/**
 * El mismo guion con otras medidas suele dar los mismos triángulos en el mismo orden: entonces cada
 * punto sabe exactamente a dónde va. Se comprueba que miren igual y que lo que estaba unido siga unido.
 */
export function mismaMalla(A, B, de) {
  if (A.length !== B.length) return false;
  const na = [0, 0, 0]; const nb = [0, 0, 0]; let mal = 0; let todo = 0;
  for (let t = 0; t < A.length / 9; t++) { const s = cara(A, t, na); cara(B, t, nb); todo += s; if (na[0] * nb[0] + na[1] * nb[1] + na[2] * nb[2] < 0.7) mal += s; }
  if (mal > todo * 0.06) return false;
  const primero = new Map(); let sueltos = 0; let talla = 0; for (let i = 0; i < B.length; i++) talla = Math.max(talla, Math.abs(B[i]));
  for (let i = 0; i < de.length; i++) {
    const p = primero.get(de[i]); if (p === undefined) { primero.set(de[i], i); continue; }
    if (Math.hypot(B[p * 3] - B[i * 3], B[p * 3 + 1] - B[i * 3 + 1], B[p * 3 + 2] - B[i * 3 + 2]) > talla * 1e-4 + 1e-3) sueltos++;
  }
  return sueltos < de.length * 0.01;
}

/** Las cotas de una pieza en un eje: dónde tiene caras planas que lo miran, y sus extremos. */
export function cotas(P, k) {
  const n = [0, 0, 0]; const suma = new Map(); let todo = 0; let lo = Infinity; let hi = -Infinity;
  for (let i = k; i < P.length; i += 3) { lo = Math.min(lo, P[i]); hi = Math.max(hi, P[i]); }
  for (let t = 0; t < P.length / 9; t++) { const s = cara(P, t, n); todo += s; if (Math.abs(n[k]) > 0.9999) { const c = Math.round(P[t * 9 + k] * 50) / 50; suma.set(c, (suma.get(c) ?? 0) + s); } }
  const l = [...suma].filter(([c, s]) => s > todo * 0.002 && c > lo + 0.05 && c < hi - 0.05).map(([c]) => c).sort((a, b) => a - b);
  return [lo, ...l.filter((c, i) => !i || c - l[i - 1] > 0.05), hi];
}
/** Estira un eje llevando cada cota a la suya; si no casan una a una, solo los extremos. */
function estirar(a, b) {
  const [x, y] = a.length === b.length ? [a, b] : [[a[0], a.at(-1)], [b[0], b.at(-1)]];
  return (c) => { let i = 0; while (i < x.length - 2 && c > x[i + 1]) i++; const l = x[i + 1] - x[i]; return l > 1e-9 ? y[i] + (c - x[i]) * (y[i + 1] - y[i]) / l : (y[i] + y[i + 1]) / 2; };
}

/** La normal de cada vértice. */
function normalesDe(v, de) {
  const n = new Float64Array(v.length); const c = [0, 0, 0]; const P = new Float64Array(9);
  for (let t = 0; t < de.length; t += 3) { for (let k = 0; k < 9; k++) P[k] = v[de[t + (k / 3 | 0)] * 3 + k % 3]; const s = cara(P, 0, c); for (let e = 0; e < 3; e++) for (let k = 0; k < 3; k++) n[de[t + e] * 3 + k] += c[k] * s; }
  for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; for (let k = 0; k < 3; k++) n[i + k] /= l; }
  return n;
}
/** Reparte una corrección entre puntos vecinos de una misma superficie: sin abolladuras ni cantos comidos. */
function planchar(d, lados, vueltas) {
  let x = d; const m = d.length / 3; const cuantos = new Uint32Array(m); for (const a of lados) cuantos[a]++;
  for (let w = 0; w < vueltas; w++) {
    const s = new Float64Array(x.length);
    for (let i = 0; i < lados.length; i += 2) { const a = lados[i] * 3; const b = lados[i + 1] * 3; for (let k = 0; k < 3; k++) { s[a + k] += x[b + k]; s[b + k] += x[a + k]; } }
    const y = new Float64Array(x.length); for (let i = 0; i < m; i++) for (let k = 0; k < 3; k++) y[i * 3 + k] = cuantos[i] ? 0.5 * x[i * 3 + k] + 0.5 * s[i * 3 + k] / cuantos[i] : x[i * 3 + k]; x = y;
  }
  return x;
}
/**
 * La forma de destino, repartida por hacia dónde mira: en una pared fina, lo de dentro solo busca lo de
 * dentro. Seis lados que se solapan; si uno está vacío, vale toda.
 */
function porLados(B) {
  const u = unir(B); const n = [0, 0, 0]; const tri = Array.from({ length: 6 }, () => []);
  for (let t = 0; t < u.de.length / 3; t++) { if (!cara(B, t, n)) continue; for (let k = 0; k < 6; k++) if (n[k >> 1] * (k & 1 ? -1 : 1) > 0.25) tri[k].push(u.de[t * 3], u.de[t * 3 + 1], u.de[t * 3 + 2]); }
  const formas = []; const de = (k) => formas[k] ??= new Forma({ v: u.v, tri: k < 6 && tri[k].length ? Uint32Array.from(tri[k]) : u.de }, { fino: 1 });
  return (x, y, z, nx, ny, nz) => { const a = Math.abs(nx); const b = Math.abs(ny); const c = Math.abs(nz); const e = a >= b && a >= c ? 0 : b >= c ? 1 : 2; return de(e * 2 + ([nx, ny, nz][e] < 0 ? 1 : 0)).cercano(x, y, z); };
}

/** Dónde queda cada punto de `A` en la forma de `B`. */
export function corresponder(A, B) {
  const { v, de } = unir(A);
  if (mismaMalla(A, B, de)) return { pos: Float32Array.from(B), exacta: true };
  const ejes = [0, 1, 2].map((k) => estirar(cotas(A, k), cotas(B, k))); const cercano = porLados(B);
  const r = v.map((x, i) => ejes[i % 3](x)); const n = normalesDe(v, de); const lados = [];
  for (let t = 0; t < de.length; t += 3) for (let e = 0; e < 3; e++) { const a = de[t + e] * 3; const b = de[t + (e + 1) % 3] * 3; if (a !== b && n[a] * n[b] + n[a + 1] * n[b + 1] + n[a + 2] * n[b + 2] > 0.8) lados.push(a / 3, b / 3); }
  // Cada pasada se acerca más y plancha menos. Solo hacia dentro o hacia fuera: si resbalase por la superficie,
  // las dos caras de una pared fina se cruzarían al sumar versiones. La última, libre, remata los cantos.
  for (const vueltas of [14, 8, 4, 1]) {
    const mira = normalesDe(r, de); const d = new Float64Array(v.length);
    for (let i = 0; i < r.length; i += 3) { const c = cercano(r[i], r[i + 1], r[i + 2], mira[i], mira[i + 1], mira[i + 2]); let x = c.x - r[i]; let y = c.y - r[i + 1]; let z = c.z - r[i + 2]; if (vueltas > 1) { const q = x * mira[i] + y * mira[i + 1] + z * mira[i + 2]; x = q * mira[i]; y = q * mira[i + 1]; z = q * mira[i + 2]; } d[i] = x; d[i + 1] = y; d[i + 2] = z; }
    planchar(d, lados, vueltas).forEach((x, i) => { r[i] += x; });
  }
  const pos = new Float32Array(A.length); for (let i = 0; i < de.length; i++) for (let k = 0; k < 3; k++) pos[i * 3 + k] = r[de[i] * 3 + k];
  return { pos, exacta: false };
}
/** Una pieza que en la otra versión no está se recoge en su centro. */
export function recoger(A) {
  const c = [0, 0, 0]; for (let i = 0; i < A.length; i++) c[i % 3] += A[i] * 3 / A.length;
  return Float32Array.from(A, (_, i) => c[i % 3]);
}

/** Normales con cantos vivos y curvas suaves. */
export function normalesSuaves(P, limite = 0.72) {
  const n = P.length / 3; const caras = new Float32Array(P.length); const grupos = new Map(); const f = [0, 0, 0];
  for (let t = 0; t < n / 3; t++) { cara(P, t, f); for (let k = 0; k < 9; k++) caras[t * 9 + k] = f[k % 3]; }
  const clave = (i) => (Math.round(P[i * 3] * 50) * 73856093) ^ (Math.round(P[i * 3 + 1] * 50) * 19349663) ^ (Math.round(P[i * 3 + 2] * 50) * 83492791);
  for (let i = 0; i < n; i++) { const k = clave(i); const q = grupos.get(k); if (q) q.push(i); else grupos.set(k, [i]); }
  const N = new Float32Array(P.length);
  for (const q of grupos.values()) for (const i of q) {
    let x = 0; let y = 0; let z = 0; const o = i * 3;
    for (const j of q) { const w = j * 3; if (caras[o] * caras[w] + caras[o + 1] * caras[w + 1] + caras[o + 2] * caras[w + 2] > limite) { x += caras[w]; y += caras[w + 1]; z += caras[w + 2]; } }
    const l = Math.hypot(x, y, z) || 1; N[o] = x / l; N[o + 1] = y / l; N[o + 2] = z / l;
  }
  return N;
}
