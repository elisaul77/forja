// Forja — poner a prueba una pieza (ADR 0046), parte pura: elasticidad lineal por elementos
// finitos en el navegador. Sin DOM ni three.js: tests/web/fem-core.test.mjs.
//
// La malla se convierte en cubos (hexaedros de 8 nodos con modos incompatibles, que doblan
// bien aunque la pared tenga un solo cubo de grueso); el cubo que la superficie corta pesa
// según el material que contiene. El sistema se resuelve con gradiente conjugado y multimalla.
// Como es lineal, basta resolver una fuerza unidad en X, Y y Z sobre el punto agarrado: la
// respuesta a cualquier otra fuerza en ese punto es una suma, y se puede tirar en vivo.
//
// Unidades: mm, N, MPa.
import { Laminador, tramos } from "./impresion-core.js?v=20261208";

export const POISSON = 0.35;
export const KG_A_N = 9.80665;
const RHO_MIN = 0.08;
const ESQUINA = Array.from({ length: 8 }, (_, i) => [i & 1, (i >> 1) & 1, (i >> 2) & 1]);

// ---------------- Elemento ----------------

/** Resuelve A·X = B (n×n, m columnas) en el sitio, con pivote. */
function resolverDenso(A, B, n, m) {
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r * n + c]) > Math.abs(A[p * n + c])) p = r;
    if (p !== c) {
      for (let k = 0; k < n; k++) { const w = A[c * n + k]; A[c * n + k] = A[p * n + k]; A[p * n + k] = w; }
      for (let k = 0; k < m; k++) { const w = B[c * m + k]; B[c * m + k] = B[p * m + k]; B[p * m + k] = w; }
    }
    const d = 1 / A[c * n + c];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = A[r * n + c] * d;
      if (!f) continue;
      for (let k = c; k < n; k++) A[r * n + k] -= f * A[c * n + k];
      for (let k = 0; k < m; k++) B[r * m + k] -= f * B[c * m + k];
    }
  }
  for (let r = 0; r < n; r++) for (let k = 0; k < m; k++) B[r * m + k] /= A[r * n + r];
  return B;
}

/**
 * Cubo de lado 1 y módulo 1: `K` (24×24) y `S` (tensión en las 8 esquinas, 48×24, orden
 * xx yy zz xy yz zx). Para lado h y módulo E: K·E·h y S·E/h.
 */
export function elementoCubo(nu = POISSON) {
  const c = 1 / ((1 + nu) * (1 - 2 * nu));
  const D = new Float64Array(36);
  for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) D[i * 6 + j] = c * (i === j ? 1 - nu : nu); D[(i + 3) * 7] = c * (1 - 2 * nu) / 2; }
  // Deformación (6 filas) de un campo con gradiente g en la componente k.
  const poner = (B, cols, col, g) => {
    const [x, y, z] = g;
    B[0 * cols + col] = x; B[3 * cols + col] = y; B[5 * cols + col] = z;
    B[1 * cols + col + 1] = y; B[3 * cols + col + 1] = x; B[4 * cols + col + 1] = z;
    B[2 * cols + col + 2] = z; B[4 * cols + col + 2] = y; B[5 * cols + col + 2] = x;
  };
  const matrices = (r) => { // r en [-1, 1]³
    const B = new Float64Array(6 * 24);
    const G = new Float64Array(6 * 9);
    ESQUINA.forEach((e, a) => {
      const s = e.map((v) => 2 * v - 1);
      const f = s.map((v, k) => 1 + v * r[k]);
      poner(B, 24, a * 3, [s[0] * f[1] * f[2] / 4, s[1] * f[0] * f[2] / 4, s[2] * f[0] * f[1] / 4]);
    });
    for (let k = 0; k < 3; k++) { const g = [0, 0, 0]; g[k] = -4 * r[k]; poner(G, 9, k * 3, g); }
    return { B, G };
  };
  const producto = (P, p, Q, q, peso, salida) => { // salida += Pᵀ·D·Q·peso
    const DQ = new Float64Array(6 * q);
    for (let i = 0; i < 6; i++) for (let k = 0; k < 6; k++) if (D[i * 6 + k]) for (let j = 0; j < q; j++) DQ[i * q + j] += D[i * 6 + k] * Q[k * q + j];
    for (let i = 0; i < 6; i++) for (let a = 0; a < p; a++) if (P[i * p + a]) for (let j = 0; j < q; j++) salida[a * q + j] += P[i * p + a] * DQ[i * q + j] * peso;
  };
  const K = new Float64Array(576);
  const Kau = new Float64Array(9 * 24);
  const Kaa = new Float64Array(81);
  const g = 1 / Math.sqrt(3);
  for (const e of ESQUINA) {
    const { B, G } = matrices(e.map((v) => (2 * v - 1) * g));
    producto(B, 24, B, 24, 1 / 8, K); producto(G, 9, B, 24, 1 / 8, Kau); producto(G, 9, G, 9, 1 / 8, Kaa);
  }
  const A = resolverDenso(Kaa, Float64Array.from(Kau), 9, 24); // modos internos = -A·u
  for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) for (let k = 0; k < 9; k++) K[i * 24 + j] -= Kau[k * 24 + i] * A[k * 24 + j];
  const S = new Float64Array(48 * 24);
  ESQUINA.forEach((e, a) => {
    const { B, G } = matrices(e.map((v) => 2 * v - 1));
    for (let i = 0; i < 6; i++) for (let j = 0; j < 24; j++) for (let k = 0; k < 9; k++) B[i * 24 + j] -= G[i * 9 + k] * A[k * 24 + j];
    for (let i = 0; i < 6; i++) for (let k = 0; k < 6; k++) for (let j = 0; j < 24; j++) S[(a * 6 + i) * 24 + j] += D[i * 6 + k] * B[k * 24 + j];
  });
  return { K, S };
}

// ---------------- Cubos ----------------

/**
 * Llena una rejilla de cubos con la fracción de material de cada uno. Ajusta el lado para
 * acercarse a `objetivo` cubos con material. `{ h, origen, n: [nx, ny, nz], rho }`.
 */
export function cubicar(pos, objetivo = 14000) {
  let min = [Infinity, Infinity, Infinity];
  let max = [-Infinity, -Infinity, -Infinity];
  let volumen = 0;
  for (let i = 0; i < pos.length; i += 9) {
    for (let k = 0; k < 9; k++) { const v = pos[i + k]; const e = k % 3; if (v < min[e]) min[e] = v; if (v > max[e]) max[e] = v; }
    volumen += (pos[i] * (pos[i + 4] * pos[i + 8] - pos[i + 5] * pos[i + 7]) - pos[i + 1] * (pos[i + 3] * pos[i + 8] - pos[i + 5] * pos[i + 6])
      + pos[i + 2] * (pos[i + 3] * pos[i + 7] - pos[i + 4] * pos[i + 6])) / 6;
  }
  const lados = max.map((v, k) => v - min[k]);
  let h = Math.cbrt(Math.max(Math.abs(volumen), 1e-6) / objetivo);
  let rejilla = null;
  for (let intento = 0; intento < 4; intento++) {
    h = Math.max(h, Math.cbrt(lados[0] * lados[1] * lados[2] / 4e5), Math.max(...lados) / 400);
    // Si un lado mide casi un número entero de cubos, se ajusta: la cara queda exacta.
    const corto = Math.min(...lados.filter((l) => l > h * 0.5), Infinity);
    if (Number.isFinite(corto)) h = corto / Math.max(1, Math.round(corto / h));
    rejilla = llenar(pos, min, lados, h);
    if (rejilla.llenos <= objetivo * 1.5) break;
    h *= Math.max(1.06, Math.cbrt(rejilla.llenos / objetivo) ** 1.2);
  }
  return rejilla;
}

function llenar(pos, min, lados, h) {
  const n = lados.map((l) => Math.max(1, Math.ceil(l / h - 0.02)));
  const origen = min.map((v, k) => v - (n[k] * h - lados[k]) / 2);
  const SUB = 3;
  const s = h / SUB;
  const local = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    local[i] = pos[i] - origen[0]; local[i + 1] = pos[i + 1] - origen[1] - s / 2; local[i + 2] = pos[i + 2] - origen[2];
  }
  const laminador = new Laminador(local);
  const rho = new Float32Array(n[0] * n[1] * n[2]);
  for (let kz = 0; kz < n[2] * SUB; kz++) {
    const segs = laminador.cortar((kz + 0.5) * s);
    if (!segs.length) continue;
    const base = Math.floor(kz / SUB) * n[0] * n[1];
    for (const [ky, t] of tramos(segs, 0, s)) {
      const j = Math.floor(ky / SUB);
      if (j < 0 || j >= n[1]) continue;
      for (let q = 0; q < t.length; q += 2) {
        const a = Math.max(0, t[q] / h); const b = Math.min(n[0], t[q + 1] / h);
        for (let i = Math.floor(a); i < b; i++) rho[base + j * n[0] + i] += (Math.min(b, i + 1) - Math.max(a, i)) / (SUB * SUB);
      }
    }
  }
  let llenos = 0;
  for (let e = 0; e < rho.length; e++) { if (rho[e] < RHO_MIN) rho[e] = 0; else { llenos++; if (rho[e] > 1) rho[e] = 1; } }
  return { h, origen, n, rho, llenos };
}

/** Nodos a menos de medio cubo de unos triángulos (`caras`: 9 números cada uno). */
export function nodosDeCaras({ h, origen, n }, caras) {
  const [mx, my, mz] = n.map((v) => v + 1);
  const marca = new Uint8Array(mx * my * mz);
  const cerca = (0.71 * h) ** 2;
  for (let i = 0; i < caras.length; i += 9) {
    const A = [caras[i] - origen[0], caras[i + 1] - origen[1], caras[i + 2] - origen[2]];
    const u = [caras[i + 3] - caras[i], caras[i + 4] - caras[i + 1], caras[i + 5] - caras[i + 2]];
    const v = [caras[i + 6] - caras[i], caras[i + 7] - caras[i + 1], caras[i + 8] - caras[i + 2]];
    const pasos = Math.min(400, Math.max(1, Math.ceil(2 * Math.max(Math.hypot(...u), Math.hypot(...v), Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2])) / h)));
    for (let a = 0; a <= pasos; a++) for (let b = 0; b <= pasos - a; b++) {
      const p = A.map((c, k) => (c + (u[k] * a + v[k] * b) / pasos) / h);
      const c = p.map(Math.round);
      if (c[0] < 0 || c[1] < 0 || c[2] < 0 || c[0] >= mx || c[1] >= my || c[2] >= mz) continue;
      if (((p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2) * h * h <= cerca) marca[c[0] + mx * (c[1] + my * c[2])] = 1;
    }
  }
  return marca;
}

// ---------------- Sistema multimalla ----------------

/** Pesos de los 8 nodos de un cubo grueso en los 8 nodos de cada uno de sus 8 hijos. */
const INTERPOLA = ESQUINA.map((hijo) => ESQUINA.map((nodo) => ESQUINA.map((grueso) => [0, 1, 2].reduce((w, k) => {
  const x = (hijo[k] + nodo[k]) / 2;
  return w * (grueso[k] ? x : 1 - x);
}, 1))));

/** Un nivel: nodos activos con su matriz en bloques 3×3 sobre los 27 vecinos. */
class Nivel {
  constructor(n, activos) {
    this.n = n;
    this.m = n.map((v) => v + 1);
    const total = this.m[0] * this.m[1] * this.m[2];
    this.numero = new Int32Array(total).fill(-1);
    let c = 0;
    for (let i = 0; i < total; i++) if (activos[i]) this.numero[i] = c++;
    this.nodos = c;
    this.rejilla = new Int32Array(c);
    for (let i = 0; i < total; i++) if (this.numero[i] >= 0) this.rejilla[this.numero[i]] = i;
    this.vecinos = new Int32Array(c * 27).fill(-1);
    this.bloques = new Float64Array(c * 243);
    const [mx, my, mz] = this.m;
    for (let a = 0; a < c; a++) {
      const g = this.rejilla[a];
      const x = g % mx; const y = Math.floor(g / mx) % my; const z = Math.floor(g / (mx * my));
      for (let d = 0; d < 27; d++) {
        const X = x + d % 3 - 1; const Y = y + Math.floor(d / 3) % 3 - 1; const Z = z + Math.floor(d / 9) - 1;
        if (X >= 0 && Y >= 0 && Z >= 0 && X < mx && Y < my && Z < mz) this.vecinos[a * 27 + d] = this.numero[X + mx * (Y + my * Z)];
      }
    }
  }

  nodosDe(e) {
    const [nx, ny] = this.n;
    const [mx, my] = this.m;
    const x = e % nx; const y = Math.floor(e / nx) % ny; const z = Math.floor(e / (nx * ny));
    const b = x + mx * (y + my * z);
    return [b, b + 1, b + mx, b + mx + 1, b + mx * my, b + mx * my + 1, b + mx * my + mx, b + mx * my + mx + 1];
  }

  /** Suma la matriz 24×24 de un elemento (desde `o` en `K`), por `peso`. */
  sumar(e, K, o, peso) {
    const g = this.nodosDe(e);
    for (let a = 0; a < 8; a++) {
      const i = this.numero[g[a]];
      if (i < 0) continue;
      for (let b = 0; b < 8; b++) {
        if (this.numero[g[b]] < 0) continue;
        const d = (ESQUINA[b][0] - ESQUINA[a][0] + 1) + 3 * (ESQUINA[b][1] - ESQUINA[a][1] + 1) + 9 * (ESQUINA[b][2] - ESQUINA[a][2] + 1);
        const q = i * 243 + d * 9;
        for (let r = 0; r < 3; r++) for (let s = 0; s < 3; s++) this.bloques[q + r * 3 + s] += peso * K[o + (a * 3 + r) * 24 + b * 3 + s];
      }
    }
  }

  /** Inversas de los bloques de la diagonal y vectores de trabajo. */
  preparar() {
    const { bloques: B, nodos } = this;
    this.inversas ??= new Float64Array(nodos * 9);
    let traza = 0;
    for (let i = 0; i < nodos; i++) { const q = i * 243 + 117; traza = Math.max(traza, B[q] + B[q + 4] + B[q + 8]); }
    for (let i = 0; i < nodos; i++) {
      const q = i * 243 + 117; // 13 · 9: el propio nodo
      // El resguardo va solo en la inversa (precondicionador). En `bloques` sería un muelle a
      // tierra en cada nodo: a una tira esbelta le quitaba el 19 % de la flecha.
      const eps = traza * 1e-10;
      const [a0, b, c, d, e0, f, g, h, k0] = B.subarray(q, q + 9);
      const a = a0 + eps; const e = e0 + eps; const k = k0 + eps;
      const A = e * k - f * h; const P = f * g - d * k; const R = d * h - e * g;
      const det = 1 / (a * A + b * P + c * R);
      this.inversas.set([A * det, (c * h - b * k) * det, (b * f - c * e) * det, P * det, (a * k - c * g) * det, (c * d - a * f) * det,
        R * det, (b * g - a * h) * det, (a * e - b * d) * det], i * 9);
    }
    if (this.x) return;
    this.x = new Float64Array(nodos * 9); this.b = new Float64Array(nodos * 9); this.r = new Float64Array(nodos * 9);
  }

  /** r = b - A·x (tres casos a la vez, `[nodo][componente][caso]`). Sin `b`, r = A·x. */
  aplicar(x, r, b = null) {
    const { vecinos: V, bloques: B, nodos } = this;
    for (let i = 0; i < nodos; i++) {
      let a0 = 0; let a1 = 0; let a2 = 0; let b0 = 0; let b1 = 0; let b2 = 0; let c0 = 0; let c1 = 0; let c2 = 0;
      for (let d = 0, v = i * 27, q = i * 243; d < 27; d++, v++, q += 9) {
        const j = V[v] * 9;
        if (j < 0) continue;
        const k0 = B[q]; const k1 = B[q + 1]; const k2 = B[q + 2]; const k3 = B[q + 3]; const k4 = B[q + 4]; const k5 = B[q + 5]; const k6 = B[q + 6]; const k7 = B[q + 7]; const k8 = B[q + 8];
        const x0 = x[j]; const x1 = x[j + 1]; const x2 = x[j + 2]; const y0 = x[j + 3]; const y1 = x[j + 4]; const y2 = x[j + 5]; const z0 = x[j + 6]; const z1 = x[j + 7]; const z2 = x[j + 8];
        a0 += k0 * x0 + k1 * y0 + k2 * z0; a1 += k0 * x1 + k1 * y1 + k2 * z1; a2 += k0 * x2 + k1 * y2 + k2 * z2;
        b0 += k3 * x0 + k4 * y0 + k5 * z0; b1 += k3 * x1 + k4 * y1 + k5 * z1; b2 += k3 * x2 + k4 * y2 + k5 * z2;
        c0 += k6 * x0 + k7 * y0 + k8 * z0; c1 += k6 * x1 + k7 * y1 + k8 * z1; c2 += k6 * x2 + k7 * y2 + k8 * z2;
      }
      const o = i * 9;
      if (b) {
        r[o] = b[o] - a0; r[o + 1] = b[o + 1] - a1; r[o + 2] = b[o + 2] - a2; r[o + 3] = b[o + 3] - b0; r[o + 4] = b[o + 4] - b1; r[o + 5] = b[o + 5] - b2;
        r[o + 6] = b[o + 6] - c0; r[o + 7] = b[o + 7] - c1; r[o + 8] = b[o + 8] - c2;
      } else { r[o] = a0; r[o + 1] = a1; r[o + 2] = a2; r[o + 3] = b0; r[o + 4] = b1; r[o + 5] = b2; r[o + 6] = c0; r[o + 7] = c1; r[o + 8] = c2; }
    }
  }

  /** Una pasada de Gauss-Seidel por bloques; `sentido` ±1. */
  suavizar(x, b, sentido) {
    const { vecinos: V, bloques: B, inversas: D, nodos } = this;
    const t = new Float64Array(9);
    for (let c = 0, i = sentido > 0 ? 0 : nodos - 1; c < nodos; c++, i += sentido) {
      const o = i * 9;
      let a0 = b[o]; let a1 = b[o + 1]; let a2 = b[o + 2]; let b0 = b[o + 3]; let b1 = b[o + 4]; let b2 = b[o + 5]; let c0 = b[o + 6]; let c1 = b[o + 7]; let c2 = b[o + 8];
      for (let d = 0, v = i * 27, q = i * 243; d < 27; d++, v++, q += 9) {
        const j = V[v] * 9;
        if (j < 0 || d === 13) continue;
        const k0 = B[q]; const k1 = B[q + 1]; const k2 = B[q + 2]; const k3 = B[q + 3]; const k4 = B[q + 4]; const k5 = B[q + 5]; const k6 = B[q + 6]; const k7 = B[q + 7]; const k8 = B[q + 8];
        const x0 = x[j]; const x1 = x[j + 1]; const x2 = x[j + 2]; const y0 = x[j + 3]; const y1 = x[j + 4]; const y2 = x[j + 5]; const z0 = x[j + 6]; const z1 = x[j + 7]; const z2 = x[j + 8];
        a0 -= k0 * x0 + k1 * y0 + k2 * z0; a1 -= k0 * x1 + k1 * y1 + k2 * z1; a2 -= k0 * x2 + k1 * y2 + k2 * z2;
        b0 -= k3 * x0 + k4 * y0 + k5 * z0; b1 -= k3 * x1 + k4 * y1 + k5 * z1; b2 -= k3 * x2 + k4 * y2 + k5 * z2;
        c0 -= k6 * x0 + k7 * y0 + k8 * z0; c1 -= k6 * x1 + k7 * y1 + k8 * z1; c2 -= k6 * x2 + k7 * y2 + k8 * z2;
      }
      t[0] = a0; t[1] = a1; t[2] = a2; t[3] = b0; t[4] = b1; t[5] = b2; t[6] = c0; t[7] = c1; t[8] = c2;
      for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) x[o + r * 3 + k] = D[o + r * 3] * t[k] + D[o + r * 3 + 1] * t[3 + k] + D[o + r * 3 + 2] * t[6 + k];
    }
  }
}

/** Factor de Cholesky denso del nivel más grueso. */
function factorizar(nivel) {
  const n = nivel.nodos * 3;
  const L = new Float64Array(n * n);
  for (let i = 0; i < nivel.nodos; i++) for (let d = 0; d < 27; d++) {
    const j = nivel.vecinos[i * 27 + d];
    if (j >= 0) for (let r = 0; r < 3; r++) for (let s = 0; s < 3; s++) L[(i * 3 + r) * n + j * 3 + s] = nivel.bloques[i * 243 + d * 9 + r * 3 + s];
  }
  let tope = 0;
  for (let i = 0; i < n; i++) tope = Math.max(tope, L[i * n + i]);
  for (let i = 0; i < n; i++) L[i * n + i] += tope * 1e-12;
  for (let j = 0; j < n; j++) {
    for (let i = j; i < n; i++) {
      let s = L[i * n + j];
      for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k];
      L[i * n + j] = i === j ? Math.sqrt(Math.max(s, 1e-30)) : s / L[j * n + j];
    }
  }
  return (x, b) => {
    for (let c = 0; c < 3; c++) {
      const at = (i) => Math.floor(i / 3) * 9 + (i % 3) * 3 + c;
      for (let i = 0; i < n; i++) { let s = b[at(i)]; for (let k = 0; k < i; k++) s -= L[i * n + k] * x[at(k)]; x[at(i)] = s / L[i * n + i]; }
      for (let i = n - 1; i >= 0; i--) { let s = x[at(i)]; for (let k = i + 1; k < n; k++) s -= L[k * n + i] * x[at(k)]; x[at(i)] = s / L[i * n + i]; }
    }
  };
}

const T = new Float64Array(576);
/** Suma en `salida` (desde `o`) la matriz `K` (desde `q`) vista desde los nodos del cubo grueso. */
function engrosar(K, q, W, vivo, salida, o) {
  T.fill(0); // T = K·P
  for (let a = 0; a < 8; a++) { if (!(vivo >> a & 1)) continue; for (let b = 0; b < 8; b++) { if (!(vivo >> b & 1)) continue; for (let B = 0; B < 8; B++) {
    const w = W[b][B];
    if (w) for (let r = 0; r < 3; r++) for (let s = 0; s < 3; s++) T[(a * 3 + r) * 24 + B * 3 + s] += w * K[q + (a * 3 + r) * 24 + b * 3 + s];
  } } }
  for (let a = 0; a < 8; a++) { if (!(vivo >> a & 1)) continue; for (let A = 0; A < 8; A++) {
    const w = W[a][A];
    if (w) for (let r = 0; r < 3; r++) for (let j = 0; j < 24; j++) salida[o + (A * 3 + r) * 24 + j] += w * T[(a * 3 + r) * 24 + j];
  } }
}

export class Pieza {
  /**
   * `rejilla` de `cubicar` y `fijos` de `nodosDeCaras`. Módulo unidad: E entra al combinar.
   * Siempre con 64 bits: con 32, el redondeo de la matriz falsea una pieza esbelta (×2,4 en un brazo).
   */
  constructor(rejilla, fijos) {
    this.rejilla = rejilla;
    this.fijos = fijos;
    this.cubo = elementoCubo();
    const { n, rho } = rejilla;
    const m = n.map((v) => v + 1);
    const guia = new Nivel(n, new Uint8Array(m[0] * m[1] * m[2]));
    // Solo cuenta lo que está unido a la sujeción: un trozo suelto no tiene solución.
    const unido = new Uint8Array(rho.length);
    const pila = [];
    const visitar = (e) => { if (rho[e] && !unido[e]) { unido[e] = 1; pila.push(e); } };
    for (let e = 0; e < rho.length; e++) if (rho[e] && guia.nodosDe(e).some((g) => fijos[g])) visitar(e);
    while (pila.length) {
      const e = pila.pop();
      const x = e % n[0]; const y = Math.floor(e / n[0]) % n[1]; const z = Math.floor(e / (n[0] * n[1]));
      if (x > 0) visitar(e - 1); if (x < n[0] - 1) visitar(e + 1);
      if (y > 0) visitar(e - n[0]); if (y < n[1] - 1) visitar(e + n[0]);
      if (z > 0) visitar(e - n[0] * n[1]); if (z < n[2] - 1) visitar(e + n[0] * n[1]);
    }
    this.elementos = [];
    for (let e = 0; e < rho.length; e++) if (unido[e]) this.elementos.push(e);
    this.total = this.elementos.length;
    if (!this.total) return;
    const activos = new Uint8Array(m[0] * m[1] * m[2]);
    this.esNodo = new Uint8Array(activos.length);
    for (const e of this.elementos) for (const g of guia.nodosDe(e)) { this.esNodo[g] = 1; if (!fijos[g]) activos[g] = 1; }
    const fino = new Nivel(n, activos);
    this.niveles = [fino];
    if (!fino.nodos) return;
    this.escalera = []; // de cada nivel al siguiente: elementos, padre, hijo y nodos vivos
    fino.elementos = Int32Array.from(this.elementos);
    let nivel = fino;
    while (nivel.nodos > 160 && Math.max(...nivel.n) > 1) {
      const ng = nivel.n.map((v) => Math.ceil(v / 2));
      const turno = new Map();
      const { elementos } = nivel;
      const padre = new Int32Array(elementos.length);
      const hijo = new Uint8Array(elementos.length);
      const vivo = new Uint8Array(elementos.length);
      elementos.forEach((e, i) => {
        const x = e % nivel.n[0]; const y = Math.floor(e / nivel.n[0]) % nivel.n[1]; const z = Math.floor(e / (nivel.n[0] * nivel.n[1]));
        const g = (x >> 1) + ng[0] * ((y >> 1) + ng[1] * (z >> 1));
        if (!turno.has(g)) turno.set(g, turno.size);
        padre[i] = turno.get(g); hijo[i] = (x & 1) + 2 * (y & 1) + 4 * (z & 1);
        nivel.nodosDe(e).forEach((q, k) => { if (nivel.numero[q] >= 0) vivo[i] |= 1 << k; });
      });
      const peldano = { elementos, padre, hijo, vivo, matrices: new Float64Array(turno.size * 576) };
      this._subir(this.escalera.length, peldano, rho);
      const { matrices } = peldano;
      const mg = ng.map((v) => v + 1);
      const act = new Uint8Array(mg[0] * mg[1] * mg[2]);
      const molde = new Nivel(ng, act);
      let tope = 0;
      for (let i = 0; i < matrices.length; i += 576) for (let k = 0; k < 24; k++) tope = Math.max(tope, matrices[i + k * 25]);
      for (const [e, i] of turno) molde.nodosDe(e).forEach((g, k) => { if (matrices[i * 576 + k * 75] > tope * 1e-9) act[g] = 1; });
      const grueso = new Nivel(ng, act);
      if (!grueso.nodos) break;
      grueso.elementos = Int32Array.from(turno.keys());
      this.escalera.push(peldano);
      this._enlazar(nivel, grueso);
      this.niveles.push(grueso);
      nivel = grueso;
    }
    this._llenar(rho);
  }

  /** La misma pieza y la misma sujeción con otro material: `pesos` por cubo, sobre módulo 1. */
  rehacer(pesos) {
    this.escalera.forEach((peldano, k) => this._subir(k, peldano, pesos));
    this._llenar(pesos);
  }

  _llenar(pesos) {
    this.niveles.forEach((nivel, k) => {
      nivel.bloques.fill(0);
      if (k === 0) for (const e of nivel.elementos) nivel.sumar(e, this.cubo.K, 0, pesos[e]);
      else { const { matrices } = this.escalera[k - 1]; nivel.elementos.forEach((e, i) => nivel.sumar(e, matrices, i * 576, 1)); }
      nivel.preparar();
    });
    const ultimo = this.niveles.at(-1);
    this.directo = ultimo.nodos <= 420 ? factorizar(ultimo) : null;
  }

  /** Matrices de los cubos gruesos: Pᵀ·K·P sumado sobre sus hijos. */
  _subir(k, { elementos, padre, hijo, vivo, matrices }, pesos) {
    matrices.fill(0);
    if (k > 0) {
      const finas = this.escalera[k - 1].matrices;
      for (let i = 0; i < elementos.length; i++) engrosar(finas, i * 576, INTERPOLA[hijo[i]], vivo[i], matrices, padre[i] * 576);
      return;
    }
    // En el nivel fino todos los cubos son el mismo: basta una matriz por postura.
    this.moldes ??= new Map();
    for (let i = 0; i < elementos.length; i++) {
      const clave = hijo[i] * 256 + vivo[i];
      let molde = this.moldes.get(clave);
      if (!molde) { molde = new Float64Array(576); engrosar(this.cubo.K, 0, INTERPOLA[hijo[i]], vivo[i], molde, 0); this.moldes.set(clave, molde); }
      const peso = pesos[elementos[i]];
      for (let j = 0, o = padre[i] * 576; j < 576; j++) matrices[o + j] += peso * molde[j];
    }
  }

  /** Para cada nodo fino, de qué nodos gruesos se interpola. */
  _enlazar(fino, grueso) {
    const [mx, my] = fino.m;
    const [gx, gy] = grueso.m;
    const inicio = new Int32Array(fino.nodos + 1);
    const quien = [];
    const peso = [];
    for (let i = 0; i < fino.nodos; i++) {
      const g = fino.rejilla[i];
      const p = [g % mx, Math.floor(g / mx) % my, Math.floor(g / (mx * my))];
      for (const e of ESQUINA) {
        let w = 1;
        const q = p.map((v, k) => { const par = v % 2 === 0; if (par && e[k]) w = 0; else if (!par) w *= 0.5; return (v >> 1) + (par ? 0 : e[k]); });
        if (!w) continue;
        const j = grueso.numero[q[0] + gx * (q[1] + gy * q[2])];
        if (j >= 0) { quien.push(j); peso.push(w); }
      }
      inicio[i + 1] = quien.length;
    }
    grueso.enlace = { inicio, quien: Int32Array.from(quien), peso: Float64Array.from(peso) };
  }

  _ciclo(k) {
    const nivel = this.niveles[k];
    const { x, b, r } = nivel;
    if (k === this.niveles.length - 1) {
      if (this.directo) { this.directo(x, b); return; }
      x.fill(0);
      for (let i = 0; i < 12; i++) { nivel.suavizar(x, b, 1); nivel.suavizar(x, b, -1); }
      return;
    }
    x.fill(0);
    nivel.suavizar(x, b, 1);
    nivel.aplicar(x, r, b);
    const g = this.niveles[k + 1];
    const { inicio, quien, peso } = g.enlace;
    g.b.fill(0);
    for (let i = 0; i < nivel.nodos; i++) for (let q = inicio[i]; q < inicio[i + 1]; q++) { const j = quien[q] * 9; const w = peso[q]; for (let c = 0; c < 9; c++) g.b[j + c] += w * r[i * 9 + c]; }
    this._ciclo(k + 1);
    for (let i = 0; i < nivel.nodos; i++) for (let q = inicio[i]; q < inicio[i + 1]; q++) { const j = quien[q] * 9; const w = peso[q]; for (let c = 0; c < 9; c++) x[i * 9 + c] += w * g.x[j + c]; }
    nivel.suavizar(x, b, -1);
  }

  /** Reparte la fuerza en los nodos a menos de `radio` de `punto`. `{ peso, radio }` o null. */
  carga(punto, radio) {
    const { h, origen } = this.rejilla;
    const f = this.niveles[0];
    const [mx, my] = f.m;
    for (let r = Math.max(radio, 1.3 * h), intento = 0; intento < 6; intento++, r *= 1.5) {
      const peso = [];
      let suma = 0;
      for (let i = 0; i < f.nodos; i++) {
        const g = f.rejilla[i];
        const d = Math.hypot(origen[0] + (g % mx) * h - punto[0], origen[1] + (Math.floor(g / mx) % my) * h - punto[1], origen[2] + Math.floor(g / (mx * my)) * h - punto[2]);
        if (d < r) { const w = 1 - (d / r) ** 2; peso.push([i, w]); suma += w; }
      }
      if (peso.length >= 3) return { peso: peso.map(([i, w]) => [i, w / suma]), radio: r };
    }
    return null;
  }

  /**
   * Responde a 1 N en X, Y y Z sobre `punto`: `{ u, iteraciones, error, radio }`, con `u` en
   * `[nodo][componente][caso]` para E = 1 MPa. `null` si ahí no hay nada que mover.
   */
  resolver(punto, opciones) {
    let paso;
    for (paso of this.pasos(punto, opciones));
    return paso ?? null;
  }

  /**
   * Lo mismo, entregando la solución de cada iteración: se puede enseñar o abandonar. `desde`: por dónde empezar. `punto` puede ser
   * `{ casos: [{ peso, direccion }] }`, hasta tres repartos distintos, en vez de X, Y y Z sobre un punto. */
  * pasos(punto, { radio = 0, tolerancia = 1e-5, maximo = 120, desde = null } = {}) {
    const f = this.niveles?.[0];
    if (!f?.nodos) return;
    const carga = punto.casos ? punto : this.carga(punto, radio);
    if (!carga) return;
    const n = f.nodos * 9;
    const u = new Float64Array(n);
    const r = new Float64Array(n);
    const p = new Float64Array(n);
    const Ap = new Float64Array(n);
    const { h } = this.rejilla;
    if (carga.casos) carga.casos.forEach(({ peso, direccion }, c) => { for (const [i, w] of peso) for (let k = 0; k < 3; k++) r[i * 9 + k * 3 + c] = w * direccion[k] / h; });
    else for (const [i, w] of carga.peso) for (let c = 0; c < 3; c++) r[i * 9 + c * 4] = w / h;
    const punt = (a, b) => { const s = [0, 0, 0]; for (let i = 0; i < n; i += 3) { s[0] += a[i] * b[i]; s[1] += a[i + 1] * b[i + 1]; s[2] += a[i + 2] * b[i + 2]; } return s; };
    const norma0 = punt(r, r);
    if (desde) { u.set(desde); f.aplicar(u, Ap); for (let i = 0; i < n; i++) r[i] -= Ap[i]; }
    let rz = null;
    let error = 1;
    for (let it = 1; it <= maximo && error >= tolerancia; it++) {
      f.b.set(r);
      this._ciclo(0);
      const z = f.x;
      const nuevo = punt(r, z);
      const beta = rz ? nuevo.map((v, c) => (rz[c] ? v / rz[c] : 0)) : [0, 0, 0];
      rz = nuevo;
      for (let i = 0; i < n; i += 3) { p[i] = z[i] + beta[0] * p[i]; p[i + 1] = z[i + 1] + beta[1] * p[i + 1]; p[i + 2] = z[i + 2] + beta[2] * p[i + 2]; }
      f.aplicar(p, Ap);
      const pAp = punt(p, Ap);
      // Si la cuenta se descompone, mejor decirlo que devolver ceros.
      if (nuevo.some((v, c) => !Number.isFinite(v) || (v > 0 && !(pAp[c] > 0)))) { yield { u, iteraciones: it, error: NaN, radio: carga.radio, final: true }; return; }
      const a = rz.map((v, c) => (pAp[c] > 0 ? v / pAp[c] : 0));
      for (let i = 0; i < n; i += 3) for (let c = 0; c < 3; c++) { u[i + c] += a[c] * p[i + c]; r[i + c] -= a[c] * Ap[i + c]; }
      error = Math.sqrt(Math.max(...punt(r, r).map((v, c) => v / (norma0[c] || 1))));
      yield { u, iteraciones: it, error, radio: carga.radio, final: error < tolerancia || it === maximo };
    }
  }

  /**
   * Campos en todos los nodos de la rejilla: `mover` [nodo·9] (componente, caso) y `tension`
   * [nodo·18] (6 componentes por caso). La tensión no depende de E; `mover` es para E = 1.
   */
  campos(u) {
    const f = this.niveles[0];
    const { rho, h } = this.rejilla;
    const total = f.numero.length;
    const mover = new Float32Array(total * 9);
    for (let i = 0; i < f.nodos; i++) { const g = f.rejilla[i]; for (let c = 0; c < 9; c++) mover[g * 9 + c] = u[i * 9 + c]; }
    const tension = new Float32Array(total * 18);
    const peso = new Float32Array(total);
    const { S } = this.cubo;
    const ue = new Float64Array(72);
    for (const e of this.elementos) {
      const g = f.nodosDe(e);
      const w = rho[e] * rho[e]; // un cubo casi vacío apenas opina
      for (let a = 0; a < 8; a++) { const q = g[a] * 9; for (let c = 0; c < 9; c++) ue[a * 9 + c] = mover[q + c]; }
      for (let a = 0; a < 8; a++) {
        const q = g[a] * 18;
        peso[g[a]] += w;
        for (let i = 0; i < 6; i++) {
          const fila = (a * 6 + i) * 24;
          let s0 = 0; let s1 = 0; let s2 = 0;
          for (let j = 0; j < 24; j++) { const k = S[fila + j]; s0 += k * ue[j * 3]; s1 += k * ue[j * 3 + 1]; s2 += k * ue[j * 3 + 2]; }
          tension[q + i] += w * s0 / h; tension[q + 6 + i] += w * s1 / h; tension[q + 12 + i] += w * s2 / h;
        }
      }
    }
    for (let g = 0; g < total; g++) if (peso[g]) for (let c = 0; c < 18; c++) tension[g * 18 + c] /= peso[g];
    return { mover, tension };
  }
}

// ---------------- Rotura ----------------

/**
 * Cuánto se acerca a romper cada nodo (1 = rompe). El plástico impreso aguanta `hilo` MPa a lo
 * largo de las líneas y solo `capas` MPa cuando se tira para despegarlas; `eje` es la dirección
 * en que crecen las capas. Compara la tensión de von Mises con el hilo y, entre capas, la
 * tracción y el cortante con su unión.
 */
export function indices(tension, fuerza, eje, { hilo, capas }, salida) {
  const [fx, fy, fz] = fuerza;
  const [a, b, c] = eje;
  const total = tension.length / 18;
  const k1 = 1 / hilo; const k2 = 1 / capas;
  for (let g = 0, q = 0; g < total; g++, q += 18) {
    const xx = tension[q] * fx + tension[q + 6] * fy + tension[q + 12] * fz;
    const yy = tension[q + 1] * fx + tension[q + 7] * fy + tension[q + 13] * fz;
    const zz = tension[q + 2] * fx + tension[q + 8] * fy + tension[q + 14] * fz;
    const xy = tension[q + 3] * fx + tension[q + 9] * fy + tension[q + 15] * fz;
    const yz = tension[q + 4] * fx + tension[q + 10] * fy + tension[q + 16] * fz;
    const zx = tension[q + 5] * fx + tension[q + 11] * fy + tension[q + 17] * fz;
    const vm = Math.sqrt(0.5 * ((xx - yy) ** 2 + (yy - zz) ** 2 + (zz - xx) ** 2) + 3 * (xy * xy + yz * yz + zx * zx));
    const tx = xx * a + xy * b + zx * c; const ty = xy * a + yy * b + yz * c; const tz = zx * a + yz * b + zz * c;
    const normal = tx * a + ty * b + tz * c;
    const corte2 = Math.max(0, tx * tx + ty * ty + tz * tz - normal * normal);
    const pegado = Math.sqrt((normal > 0 ? normal * normal : 0) + corte2 * 1.8) * k2; // el cortante cede hacia 0,75 de la tracción
    salida[g] = Math.max(vm * k1, pegado);
  }
  return salida;
}

/** Nodos que cuentan para romper: ni bajo la mano que tira ni pegados a la mordaza. */
export function nodosCriticos(pieza, punto, radio) {
  const { h, origen, n } = pieza.rejilla;
  const mx = n[0] + 1; const my = n[1] + 1;
  const vale = new Uint8Array(pieza.esNodo.length);
  for (let g = 0; g < vale.length; g++) {
    if (!pieza.esNodo[g] || pieza.fijos[g]) continue;
    const d = Math.hypot(origen[0] + (g % mx) * h - punto[0], origen[1] + (Math.floor(g / mx) % my) * h - punto[1], origen[2] + Math.floor(g / (mx * my)) * h - punto[2]);
    if (d > radio * 1.4) vale[g] = 1;
  }
  return vale;
}

/** El índice que manda: el quinto más alto, para que un nodo suelto no decida. */
export function mandar(indice, vale) {
  const altos = [0, 0, 0, 0, 0];
  let donde = -1;
  for (let g = 0; g < indice.length; g++) {
    if (!vale[g] || !(indice[g] > altos[4])) continue;
    if (indice[g] > altos[0]) donde = g;
    let k = 4;
    while (k > 0 && indice[g] > altos[k - 1]) { altos[k] = altos[k - 1]; k--; }
    altos[k] = indice[g];
  }
  return { valor: altos[4] || altos[0], donde };
}
