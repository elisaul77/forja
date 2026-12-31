// Forja — la hoja de medir (ADR 0054), parte pura: una hoja con marcas de tamaño conocido. Al verla, la
// cámara sabe dónde está y cuánto mide todo. Vale igual que se mueva la cámara o que se gire la hoja.
// Sin DOM. La hoja está en X-Y, con el centro en (0, 0) y Z hacia arriba; milímetros.

// ------------------------------------------------------------------ la hoja
export const HOJA = { ancho: 297, alto: 210, marca: 24, radio: 62 };
const N = 4; // cada marca lleva 4×4 cuadros y un borde negro
const contar = (x) => { let n = 0; for (let y = x; y; y &= y - 1) n++; return n; };
/** El mismo código, girado un cuarto de vuelta. */
export function girarCodigo(c) { let s = 0; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (c >> (y * N + x) & 1) s |= 1 << (x * N + (N - 1 - y)); return s; }
const vueltas = (c) => { const l = [c]; for (let i = 0; i < 3; i++) l.push(girarCodigo(l.at(-1))); return l; };
/** Códigos que no se confunden entre sí ni girados: difieren en cuatro cuadros o más. Siempre los mismos. */
export const CODIGOS = (() => {
  const l = []; const usados = [];
  for (let k = 1, x = 40503; l.length < 34 && k < 65536; k++) {
    x = (x * 25173 + 13849) & 65535; const v = vueltas(x); const n = contar(x);
    if (n < 5 || n > 11 || contar(x ^ v[1]) < 4 || contar(x ^ v[2]) < 4 || usados.some((u) => contar(u ^ x) < 4)) continue;
    l.push(x); usados.push(...v);
  }
  return l;
})();
/** Dónde va cada marca: `{ id, x, y }` es su centro. Rodean el hueco donde se pone el objeto. */
export const MARCAS = (() => {
  const l = []; const xs = [-129, -99, -69, 69, 99, 129]; const ys = [-81, -49, -16.5, 16.5, 49, 81];
  // Dos columnas a cada lado, y arriba y abajo las que caben sin entrar en el círculo.
  for (const x of xs) for (const y of ys) if (Math.hypot(Math.max(0, Math.abs(x) - 12), Math.max(0, Math.abs(y) - 12)) > HOJA.radio + 2 && !((Math.abs(x) === 99) && Math.abs(y) !== 81 && Math.abs(y) !== 16.5)) l.push([x, y]);
  for (const y of [-81, 81]) for (const x of [-34.5, 0, 34.5]) l.push([x, y]);
  return l.map(([x, y], id) => ({ id, x, y }));
})();
/** Las cuatro esquinas de una marca en la hoja, en el orden en que se leen: arriba a la izquierda y en el sentido del reloj. */
export function esquinas({ x, y }) { const m = HOJA.marca / 2; return [[x - m, y + m], [x + m, y + m], [x + m, y - m], [x - m, y - m]]; }

/** La hoja como SVG, a tamaño real, con una raya de 100 mm para comprobar la impresora. */
export function svgHoja() {
  const { ancho, alto, marca, radio } = HOJA; const q = marca / (N + 2); const f = (v) => +v.toFixed(3); const p = [];
  for (const m of MARCAS) {
    const [x0, y0] = [m.x - marca / 2 + ancho / 2, alto / 2 - m.y - marca / 2]; p.push(`<rect x="${f(x0)}" y="${f(y0)}" width="${marca}" height="${marca}"/>`);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) if (CODIGOS[m.id] >> (j * N + i) & 1) p.push(`<rect x="${f(x0 + q * (i + 1) - 0.02)}" y="${f(y0 + q * (j + 1) - 0.02)}" width="${f(q + 0.04)}" height="${f(q + 0.04)}" fill="#fff"/>`);
  }
  const [cx, cy] = [ancho / 2, alto / 2];
  return `<svg xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges" width="${ancho}mm" height="${alto}mm" viewBox="0 0 ${ancho} ${alto}"><rect width="${ancho}" height="${alto}" fill="#fff"/><g fill="#000">${p.join("")}</g><circle cx="${cx}" cy="${cy}" r="${radio}" fill="none" stroke="#c9c9c9" stroke-width=".35" stroke-dasharray="2 2"/><path d="M${cx - 50} ${alto - 5.2}h100m0-2v4m-100-4v4" stroke="#8a8a8a" stroke-width=".3" fill="none"/><text x="${cx}" y="${alto - 1.6}" font-family="sans-serif" font-size="2.7" fill="#777" text-anchor="middle">Esta raya mide 100 mm. Imprime al 100 %, sin ajustar a la página.</text></svg>`;
}

// ------------------------------------------------------------------ encontrar las marcas en una foto
/** A gris: `rgba` de `w`×`h`. */
export function aGris(rgba, w, h, salida = new Uint8Array(w * h)) { for (let i = 0, j = 0; i < salida.length; i++, j += 4) salida[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8; return salida; }

/** Oscuro respecto a lo que tiene alrededor: aguanta sombras y luces desiguales. */
function oscuros(g, w, h) {
  const r = Math.max(6, Math.round(Math.max(w, h) / 42)); const S = new Uint32Array((w + 1) * (h + 1)); const s = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) { let t = 0; for (let x = 0; x < w; x++) { t += g[y * w + x]; S[(y + 1) * (w + 1) + x + 1] = S[y * (w + 1) + x + 1] + t; } }
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r); const y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) { const x0 = Math.max(0, x - r); const x1 = Math.min(w, x + r + 1); const m = (S[y1 * (w + 1) + x1] - S[y0 * (w + 1) + x1] - S[y1 * (w + 1) + x0] + S[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0)); s[y * w + x] = g[y * w + x] < m - 7 - m * 0.06 ? 1 : 0; }
  }
  return s;
}

/** Bordes exteriores de las manchas oscuras, como listas de puntos. */
function manchas(b, w, h, minimo) {
  const visto = new Uint8Array(w * h); const l = []; const D = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const es = (x, y) => x >= 0 && y >= 0 && x < w && y < h && b[y * w + x];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x; if (!b[i] || b[i - 1] || visto[i]) continue;
    const borde = []; let [cx, cy, d] = [x, y, 7]; let vueltas_ = 0;
    do {
      borde.push([cx, cy]); visto[cy * w + cx] = 1; let k = 0; let e = (d + 5) % 8;
      for (; k < 8; k++, e = (e + 1) % 8) if (es(cx + D[e][0], cy + D[e][1])) break;
      if (k === 8) break; cx += D[e][0]; cy += D[e][1]; d = e;
    } while ((cx !== x || cy !== y) && ++vueltas_ < 6000);
    if (borde.length >= minimo && vueltas_ < 6000) l.push(borde);
  }
  return l;
}

/** Las cuatro esquinas de un borde si es un cuadrilátero, en el sentido del reloj; si no, null. */
function cuadrilatero(b) {
  const lejos = (f) => { let [m, k] = [-1, 0]; b.forEach((p, i) => { const d = f(p); if (d > m) { m = d; k = i; } }); return [k, m]; };
  const c = [0, 1].map((e) => b.reduce((t, p) => t + p[e], 0) / b.length); const [a] = lejos(([x, y]) => (x - c[0]) ** 2 + (y - c[1]) ** 2); const A = b[a]; const [k, dc] = lejos(([x, y]) => (x - A[0]) ** 2 + (y - A[1]) ** 2); const C = b[k];
  const L = Math.sqrt(dc); if (L < 12) return null; const lado = ([x, y]) => ((C[0] - A[0]) * (y - A[1]) - (C[1] - A[1]) * (x - A[0])) / L;
  const [i1, d1] = lejos((p) => lado(p)); const [i2, d2] = lejos((p) => -lado(p)); if (d1 < L * 0.12 || d2 < L * 0.12) return null;
  const q = [A, b[i2], C, b[i1]]; // en la imagen (Y hacia abajo), el sentido del reloj
  let peor = 0; let n = 0;
  for (const [x, y] of b) { let d = Infinity; for (let i = 0; i < 4; i++) { const [ax, ay] = q[i]; const [ex, ey] = [q[(i + 1) % 4][0] - ax, q[(i + 1) % 4][1] - ay]; const t = Math.min(1, Math.max(0, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1))); d = Math.min(d, Math.hypot(x - ax - ex * t, y - ay - ey * t)); } if (d > 1.6 + L * 0.02) n++; peor = Math.max(peor, d); }
  return n > b.length * 0.08 || peor > 4 + L * 0.06 ? null : q;
}

const leer = (g, w, h, x, y) => { const i = Math.floor(x); const j = Math.floor(y); if (i < 0 || j < 0 || i >= w - 1 || j >= h - 1) return NaN; const [a, b] = [x - i, y - j]; const k = j * w + i; return (g[k] * (1 - a) + g[k + 1] * a) * (1 - b) + (g[k + w] * (1 - a) + g[k + w + 1] * a) * b; };

/** Ajusta cada lado a donde de verdad cambia el gris y cruza los lados: esquinas con décimas de píxel. */
function afinar(g, w, h, q) {
  const rectas = [];
  for (let i = 0; i < 4; i++) {
    const [a, b] = [q[i], q[(i + 1) % 4]]; const L = Math.hypot(b[0] - a[0], b[1] - a[1]); const [ux, uy] = [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; const [nx, ny] = [uy, -ux]; const pts = [];
    const n = Math.min(24, Math.max(6, Math.round(L / 2)));
    for (let k = 0; k < n; k++) {
      const t = 0.12 + 0.76 * k / (n - 1); const [x, y] = [a[0] + ux * L * t, a[1] + uy * L * t]; let [m, s, r] = [0, 0, 0];
      for (let o = -3; o <= 3; o += 0.5) { const v = leer(g, w, h, x + nx * (o + 0.5), y + ny * (o + 0.5)) - leer(g, w, h, x + nx * (o - 0.5), y + ny * (o - 0.5)); if (v > 0) { r += v * v * o; s += v * v; m = Math.max(m, v); } }
      if (m > 8 && s) pts.push([x + nx * r / s, y + ny * r / s, 1]);
    }
    if (pts.length < 5) return null;
    let recta;
    for (let v = 0; v < 3; v++) {
      const W = pts.reduce((t, p) => t + p[2], 0); const [mx, my] = [0, 1].map((e) => pts.reduce((t, p) => t + p[2] * p[e], 0) / W); let [xx, xy, yy] = [0, 0, 0];
      for (const [x, y, p] of pts) { xx += p * (x - mx) ** 2; xy += p * (x - mx) * (y - my); yy += p * (y - my) ** 2; }
      const g_ = 0.5 * Math.atan2(2 * xy, xx - yy); recta = [mx, my, Math.cos(g_), Math.sin(g_)];
      for (const p of pts) p[2] = 1 / (1 + (((p[0] - mx) * recta[3] - (p[1] - my) * recta[2]) / 0.4) ** 2);
    }
    rectas.push(recta);
  }
  const s = [];
  for (let i = 0; i < 4; i++) { const [a, b] = [rectas[(i + 3) % 4], rectas[i]]; const d = a[2] * b[3] - a[3] * b[2]; if (Math.abs(d) < 0.05) return null; const t = ((b[0] - a[0]) * b[3] - (b[1] - a[1]) * b[2]) / d; const p = [a[0] + a[2] * t, a[1] + a[3] * t]; if (Math.hypot(p[0] - q[i][0], p[1] - q[i][1]) > 6) return null; s.push(p); }
  return s;
}

/** Marcas que se ven: `[{ id, p: [[x, y] ×4] }]`, con las esquinas en el mismo orden que `esquinas()`. */
export function buscarMarcas(g, w, h) {
  const l = new Map();
  for (const b of manchas(oscuros(g, w, h), w, h, 44)) {
    const q = cuadrilatero(b); if (!q) continue; const p = afinar(g, w, h, q); if (!p) continue;
    const H = homografia([[0, 0], [1, 0], [1, 1], [0, 1]], p); if (!H) continue;
    const v = []; let [min, max] = [255, 0];
    for (let j = 0; j < N + 2; j++) for (let i = 0; i < N + 2; i++) { let t = 0; for (const [a, c] of [[0.5, 0.5], [0.3, 0.3], [0.7, 0.3], [0.3, 0.7], [0.7, 0.7]]) t += leer(g, w, h, ...por(H, (i + a) / (N + 2), (j + c) / (N + 2))) / 5; v.push(t); min = Math.min(min, t); max = Math.max(max, t); }
    if (!(max - min > 24)) continue; const medio = (min + max) / 2; let c = 0; let mal = 0;
    v.forEach((t, k) => { const [i, j] = [k % (N + 2), Math.floor(k / (N + 2))]; const claro = t > medio; if (!i || !j || i > N || j > N) mal += claro; else if (claro) c |= 1 << ((j - 1) * N + i - 1); });
    if (mal > 1) continue;
    let mejor = null; let x = c; for (let r = 0; r < 4; r++) { for (const { id } of MARCAS) { const d = contar(CODIGOS[id] ^ x); if (d <= 1 && (!mejor || d < mejor.d)) mejor = { id, r, d }; } x = girarCodigo(x); }
    if (!mejor) continue;
    // `x` se giró `r` veces hasta casar: las esquinas se cuentan desde otra.
    const orden = [0, 1, 2, 3].map((i) => p[(i + 4 - mejor.r) % 4]); const antes = l.get(mejor.id); if (!antes || mejor.d < antes.d) l.set(mejor.id, { id: mejor.id, p: orden, d: mejor.d });
  }
  return [...l.values()];
}

// ------------------------------------------------------------------ de las marcas a la cámara
/** Resuelve A·x = b (se rompe `A`). */
export function resolver(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i; for (let j = i + 1; j < n; j++) if (Math.abs(A[j][i]) > Math.abs(A[p][i])) p = j; if (Math.abs(A[p][i]) < 1e-14) return null;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let j = i + 1; j < n; j++) { const f = A[j][i] / A[i][i]; if (f) { for (let k = i; k < n; k++) A[j][k] -= f * A[i][k]; b[j] -= f * b[i]; } }
  }
  for (let i = n - 1; i >= 0; i--) { for (let k = i + 1; k < n; k++) b[i] -= A[i][k] * b[k]; b[i] /= A[i][i]; }
  return b;
}
/** Homografía de `de` a `a` (cuatro puntos o más), con h22 = 1. */
export function homografia(de, a) {
  const norma = (l) => { const c = [0, 1].map((e) => l.reduce((t, p) => t + p[e], 0) / l.length); const s = l.reduce((t, p) => t + Math.hypot(p[0] - c[0], p[1] - c[1]), 0) / l.length / Math.SQRT2 || 1; return [c, s, l.map((p) => [(p[0] - c[0]) / s, (p[1] - c[1]) / s])]; };
  const [c1, s1, P] = norma(de); const [c2, s2, Q] = norma(a); const M = Array.from({ length: 8 }, () => new Float64Array(8)); const b = new Float64Array(8);
  P.forEach(([x, y], i) => { const [u, v] = Q[i]; for (const [f, t] of [[[x, y, 1, 0, 0, 0, -u * x, -u * y], u], [[0, 0, 0, x, y, 1, -v * x, -v * y], v]]) for (let j = 0; j < 8; j++) { b[j] += f[j] * t; for (let k = 0; k < 8; k++) M[j][k] += f[j] * f[k]; } });
  const h = resolver(M, b); if (!h) return null; const H = [...h, 1];
  const mul = (X, Y) => Array.from({ length: 9 }, (_, i) => { const [r, c] = [Math.floor(i / 3), i % 3]; return X[r * 3] * Y[c] + X[r * 3 + 1] * Y[3 + c] + X[r * 3 + 2] * Y[6 + c]; });
  const R = mul(mul([s2, 0, c2[0], 0, s2, c2[1], 0, 0, 1], H), [1 / s1, 0, -c1[0] / s1, 0, 1 / s1, -c1[1] / s1, 0, 0, 1]);
  return R.map((x) => x / R[8]);
}
const por = (H, x, y) => { const w = H[6] * x + H[7] * y + H[8]; return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w]; };

/** Giro de un vector (Rodrigues), por filas. */
export function giroDe([x, y, z]) {
  const t = Math.hypot(x, y, z); if (t < 1e-12) return [1, -z, y, z, 1, -x, -y, x, 1]; const [a, b, c] = [x / t, y / t, z / t]; const [s, k] = [Math.sin(t), Math.cos(t)]; const v = 1 - k;
  return [k + a * a * v, a * b * v - c * s, a * c * v + b * s, a * b * v + c * s, k + b * b * v, b * c * v - a * s, a * c * v - b * s, b * c * v + a * s, k + c * c * v];
}
const mult = (A, B) => Array.from({ length: 9 }, (_, i) => { const [r, c] = [Math.floor(i / 3), i % 3]; return A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c]; });

/** De un punto de la hoja (mm) a la foto (px). Cámara: `{ f, cx, cy, k1 }`; postura: `{ R, t }`, con Z hacia el fondo. */
export function proyectar({ f, cx, cy, k1 = 0 }, { R, t }, [X, Y, Z = 0]) {
  const x = R[0] * X + R[1] * Y + R[2] * Z + t[0]; const y = R[3] * X + R[4] * Y + R[5] * Z + t[1]; const z = R[6] * X + R[7] * Y + R[8] * Z + t[2]; const [a, b] = [x / z, y / z]; const d = 1 + k1 * (a * a + b * b);
  return [cx + f * a * d, cy + f * b * d, z];
}
const puntosDe = (marcas) => marcas.flatMap(({ id, p }) => esquinas(MARCAS[id]).map((q, i) => [q[0], q[1], p[i][0], p[i][1]]));

/** Postura de partida, de la homografía. */
function posturaDe(H, { f, cx, cy }) {
  const c = [0, 1, 2].map((j) => [(H[j] - cx * H[6 + j]) / f, (H[3 + j] - cy * H[6 + j]) / f, H[6 + j]]); const l = 2 / (Math.hypot(...c[0]) + Math.hypot(...c[1])); const s = c[2][2] > 0 ? l : -l; let [a, b, t] = c.map((v) => v.map((x) => x * s));
  const na = Math.hypot(...a); a = a.map((x) => x / na); const d = a.reduce((q, x, i) => q + x * b[i], 0); b = b.map((x, i) => x - d * a[i]); const nb = Math.hypot(...b); b = b.map((x) => x / nb); const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  return { R: [a[0], b[0], n[0], a[1], b[1], n[1], a[2], b[2], n[2]], t };
}

/** Restos y derivadas de una vista: por la postura (6) y, si se pide, por el foco y la lente (2). */
function ecuaciones(cam, pose, pts, conCamara) {
  const J = []; const r = []; const { R, t } = pose; const { f, cx, cy, k1 = 0 } = cam;
  for (const [X, Y, u, v] of pts) {
    const p = [R[0] * X + R[1] * Y, R[3] * X + R[4] * Y, R[6] * X + R[7] * Y]; const [x, y, z] = [p[0] + t[0], p[1] + t[1], p[2] + t[2]]; const [a, b] = [x / z, y / z]; const q = a * a + b * b; const d = 1 + k1 * q;
    const ex = cx + f * a * d - u; const ey = cy + f * b * d - v; const peso = 1 / Math.sqrt(1 + (ex * ex + ey * ey) / 2.25);
    // d(a, b)/d(x, y, z) y luego la lente
    const [aa, ab, bb] = [f * (d + 2 * k1 * a * a), f * 2 * k1 * a * b, f * (d + 2 * k1 * b * b)]; const col = (dx, dy, dz) => { const [da, db] = [(dx - a * dz) / z, (dy - b * dz) / z]; return [aa * da + ab * db, ab * da + bb * db]; };
    const c = [col(0, -p[2], p[1]), col(p[2], 0, -p[0]), col(-p[1], p[0], 0), col(1, 0, 0), col(0, 1, 0), col(0, 0, 1)]; if (conCamara) c.push([a * d, b * d], [f * a * q, f * b * q]);
    J.push(c.map((g) => g[0] * peso), c.map((g) => g[1] * peso)); r.push(ex * peso, ey * peso);
  }
  return { J, r };
}
const normales = (J, r) => { const n = J[0].length; const A = Array.from({ length: n }, () => new Float64Array(n)); const b = new Float64Array(n); J.forEach((f, i) => { for (let j = 0; j < n; j++) { b[j] -= f[j] * r[i]; for (let k = j; k < n; k++) A[j][k] += f[j] * f[k]; } }); for (let j = 0; j < n; j++) for (let k = 0; k < j; k++) A[j][k] = A[k][j]; return { A, b }; };
const mover = ({ R, t }, d) => ({ R: mult(giroDe(d), R), t: [t[0] + d[3], t[1] + d[4], t[2] + d[5]] });
const errorDe = (cam, pose, pts) => { const l = pts.map(([X, Y, u, v]) => { const [a, b] = proyectar(cam, pose, [X, Y]); return Math.hypot(a - u, b - v); }).sort((a, b) => a - b); return l[l.length >> 1]; };

/** Dónde está la cámara respecto a la hoja: `{ R, t, error }` (px), o null si no se ven bastantes marcas. */
export function situar(marcas, cam, minimo = 3, tope = 3) {
  // Una marca mal leída torcería todo: manda la mayoría, y las que no cuadran con ella no cuentan.
  let buenas = marcas; if (marcas.length < minimo) return null;
  for (let v = 0; v < 2; v++) {
    const pts = puntosDe(buenas); const H = homografia(pts.map((p) => [p[0], p[1]]), pts.map((p) => [p[2], p[3]])); if (!H) return null;
    let pose = posturaDe(H, cam);
    for (let k = 0; k < 8; k++) { const { J, r } = ecuaciones(cam, pose, pts, false); const { A, b } = normales(J, r); for (let i = 0; i < 6; i++) A[i][i] *= 1.0001; const d = resolver(A, b); if (!d) return null; pose = mover(pose, d); if (Math.hypot(...d) < 1e-6) break; }
    const error = errorDe(cam, pose, pts); if (error < tope && pose.t[2] > 0) return { ...pose, error }; if (v) return null;
    let mejor = [];
    for (const m of marcas) { const h = homografia(esquinas(MARCAS[m.id]), m.p); if (!h) continue; const l = marcas.filter((o) => { const lado = Math.hypot(o.p[0][0] - o.p[2][0], o.p[0][1] - o.p[2][1]); return esquinas(MARCAS[o.id]).every((q, i) => { const w = por(h, ...q); return Math.hypot(w[0] - o.p[i][0], w[1] - o.p[i][1]) < lado * 0.5; }); }); if (l.length > mejor.length) mejor = l; }
    if (mejor.length < minimo) return null; buenas = mejor;
  }
  return null;
}

/** Foco y curvatura de la lente, y todas las posturas a la vez. `vistas`: lista de marcas por foto. */
export function calibrar(vistas, cam, vueltas_ = 14) {
  let c = { ...cam, k1: cam.k1 ?? 0 }; const pts = vistas.map(puntosDe);
  let poses = vistas.map((m) => situar(m, c, 3, 60)); const vale = poses.map(Boolean);
  // Con el foco mal puesto las posturas salen torcidas: primero, un barrido corto.
  const total = (k) => vistas.reduce((s, m, i) => { const p = vale[i] ? situar(m, k, 3, 60) : null; return s + (p ? Math.min(p.error, 20) : 0); }, 0); let mejor = [total(c), c.f];
  for (const e of [0.6, 0.7, 0.8, 0.9, 1.1, 1.25, 1.45, 1.7]) { const t = total({ ...c, f: cam.f * e }); if (t < mejor[0]) mejor = [t, cam.f * e]; }
  c = { ...c, f: mejor[1] }; poses = vistas.map((m, i) => (vale[i] ? situar(m, c, 3, 60) : null));
  for (let v = 0; v < vueltas_; v++) {
    const S = [new Float64Array([1e-9, 0]), new Float64Array([0, c.f * c.f * 0.05])]; const g = new Float64Array([0, -c.k1 * c.f * c.f * 0.05]); const partes = [];
    poses.forEach((p, i) => {
      if (!p) return; const { J, r } = ecuaciones(c, p, pts[i], true); const { A, b } = normales(J, r); const P = A.slice(0, 6).map((f) => Array.from(f.slice(0, 6))); for (let k = 0; k < 6; k++) P[k][k] *= 1.0001;
      const X = [6, 7].map((k) => resolver(P.map((f) => [...f]), A.slice(0, 6).map((f) => f[k]))); const y = resolver(P.map((f) => [...f]), Array.from(b.slice(0, 6))); if (!y || !X[0] || !X[1]) return;
      for (let j = 0; j < 2; j++) { g[j] += b[6 + j]; for (let k = 0; k < 6; k++) g[j] -= A[6 + j][k] * y[k]; for (let l = 0; l < 2; l++) { S[j][l] += A[6 + j][6 + l]; for (let k = 0; k < 6; k++) S[j][l] -= A[6 + j][k] * X[l][k]; } }
      partes.push([i, X, y]);
    });
    const d = resolver(S.map((f) => [...f]), [...g]); if (!d) break;
    c = { ...c, f: Math.max(cam.f * 0.4, Math.min(cam.f * 2.5, c.f + d[0])), k1: Math.max(-0.5, Math.min(0.5, c.k1 + d[1])) };
    for (const [i, X, y] of partes) poses[i] = mover(poses[i], y.map((q, k) => q - X[0][k] * d[0] - X[1][k] * d[1]));
    if (Math.abs(d[0]) < 1e-3 && Math.abs(d[1]) < 1e-6) break;
  }
  return { cam: c, poses: vistas.map((m) => situar(m, c)) };
}

/** Desde dónde mira la cámara: vuelta (0-360) y altura (0-90) en grados, y distancia en mm. */
export function desdeDonde({ R, t }) {
  const c = [0, 1, 2].map((j) => -(R[j] * t[0] + R[3 + j] * t[1] + R[6 + j] * t[2])); const r = Math.hypot(...c);
  return { punto: c, vuelta: (Math.atan2(c[1], c[0]) * 180 / Math.PI + 360) % 360, altura: Math.asin(c[2] / r) * 180 / Math.PI, distancia: r };
}
