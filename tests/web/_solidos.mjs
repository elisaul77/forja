// Sólidos sencillos y cerrados para probar el movimiento (ADR 0051): `Float32Array` de triángulos.
const tri = (sal, a, b, c) => sal.push(...a, ...b, ...c);
/** Revoluciona alrededor de Z un perfil cerrado `[[r, z], …]`, recorrido con el material a la izquierda. */
export function torno(perfil, { n = 64, en = [0, 0, 0] } = {}) {
  const sal = []; const p = ([r, z], k) => { const a = k / n * 2 * Math.PI; return [en[0] + r * Math.cos(a), en[1] + r * Math.sin(a), en[2] + z]; };
  perfil.forEach((x, i) => {
    const y = perfil[(i + 1) % perfil.length]; if (x[0] < 1e-9 && y[0] < 1e-9) return;
    for (let k = 0; k < n; k++) { const [a, b, c, d] = [p(x, k), p(x, k + 1), p(y, k + 1), p(y, k)]; if (x[0] > 1e-9) tri(sal, a, b, c); if (y[0] > 1e-9) tri(sal, a, c, d); }
  });
  return Float32Array.from(sal);
}
export const cilindro = (r, z0, z1, en) => torno([[0, z0], [r, z0], [r, z1], [0, z1]], { en });
export const aro = (dentro, fuera, z0, z1, en) => torno([[dentro, z0], [fuera, z0], [fuera, z1], [dentro, z1]], { en });
export function caja([x0, y0, z0], [x1, y1, z1]) {
  const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]; const sal = [];
  for (const [a, b, c, d] of [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]) { tri(sal, v[a], v[b], v[c]); tri(sal, v[a], v[c], v[d]); }
  return Float32Array.from(sal);
}
/** Engranaje de dientes rectos con agujero. */
export function engranaje(dientes, modulo, agujero, z0, z1, { en = [0, 0], fase = 0 } = {}) {
  const r = dientes * modulo / 2; const paso = 2 * Math.PI / dientes; const borde = [];
  for (let d = 0; d < dientes; d++) for (const [a, h] of [[-0.31, -1.25], [-0.23, 0], [-0.12, 0.9], [0.12, 0.9], [0.23, 0], [0.31, -1.25]]) { const g = (d + a) * paso + fase; borde.push([g, r + h * modulo]); }
  const p = (g, q, z) => [en[0] + q * Math.cos(g), en[1] + q * Math.sin(g), z]; const sal = [];
  borde.forEach(([g, q], i) => {
    const [g2, q2] = borde[(i + 1) % borde.length];
    const [A, B, C, D] = [p(g, q, z0), p(g2, q2, z0), p(g2, q2, z1), p(g, q, z1)]; const [a, b, c, d] = [p(g, agujero, z0), p(g2, agujero, z0), p(g2, agujero, z1), p(g, agujero, z1)];
    for (const [w, x, y, z] of [[A, B, C, D], [b, a, d, c], [D, C, c, d], [B, A, a, b]]) { tri(sal, w, x, y); tri(sal, w, y, z); }
  });
  return Float32Array.from(sal);
}
export const juntar = (...m) => { const s = new Float32Array(m.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of m) { s.set(x, i); i += x.length; } return s; };
