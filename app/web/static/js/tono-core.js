// Forja — el color de una cabeza (ADR 0053), parte pura: qué color tiene la persona en cada vértice,
// leído de sus propias fotos. Es un color por punto, no una foto: basta para reconocerse y pesa 36 KB.

/** Normales por vértice de una malla con índices. */
export function normales(v, caras) {
  const n = new Float32Array(v.length);
  for (let t = 0; t < caras.length; t += 3) {
    const [a, b, c] = [caras[t] * 3, caras[t + 1] * 3, caras[t + 2] * 3];
    const [ux, uy, uz, wx, wy, wz] = [v[b] - v[a], v[b + 1] - v[a + 1], v[b + 2] - v[a + 2], v[c] - v[a], v[c + 1] - v[a + 1], v[c + 2] - v[a + 2]];
    const [x, y, z] = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
    for (const i of [a, b, c]) { n[i] += x; n[i + 1] += y; n[i + 2] += z; }
  }
  for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; }
  return n;
}

/** Vecinos de cada vértice, en listas planas: { desde, quien }. */
function vecinos(n, caras) {
  const cuenta = new Uint32Array(n + 1);
  for (const i of caras) cuenta[i + 1] += 2;
  for (let i = 0; i < n; i++) cuenta[i + 1] += cuenta[i];
  const quien = new Uint16Array(cuenta[n]); const pos = cuenta.slice(0, n);
  for (let t = 0; t < caras.length; t += 3) for (let k = 0; k < 3; k++) { const i = caras[t + k]; quien[pos[i]++] = caras[t + (k + 1) % 3]; quien[pos[i]++] = caras[t + (k + 2) % 3]; }
  return { desde: cuenta, quien };
}

/**
 * Color (0–255, tres por vértice) de la cabeza vista en varias fotos `ancho`×`alto`.
 * `vistas[i].foto` son sus píxeles RGBA; `poses[i]`, la postura que dio el ajuste.
 */
export function colorear(m, v, { f, poses }, vistas, { ancho, alto }) {
  const N = normales(v, m.caras); const suma = new Float32Array(m.n * 3); const peso = new Float32Array(m.n);
  vistas.forEach(({ foto }, k) => {
    const { R, t } = poses[k];
    for (let i = 0; i < m.n; i++) {
      const [x, y, z] = [v[i * 3], v[i * 3 + 1], v[i * 3 + 2]];
      const X = R[0] * x + R[1] * y + R[2] * z + t[0]; const Y = R[3] * x + R[4] * y + R[5] * z + t[1]; const Z = R[6] * x + R[7] * y + R[8] * z + t[2];
      const [a, b, c] = [N[i * 3], N[i * 3 + 1], N[i * 3 + 2]];
      const cara = -((R[0] * a + R[1] * b + R[2] * c) * X + (R[3] * a + R[4] * b + R[5] * c) * Y + (R[6] * a + R[7] * b + R[8] * c) * Z) / Math.hypot(X, Y, Z);
      // Lo que se ve de refilón suele ser ya el fondo.
      if (cara < 0.35 || Z > -1) continue;
      const u = Math.round(ancho / 2 - f * X / Z); const w = Math.round(alto / 2 + f * Y / Z);
      if (u < 1 || w < 1 || u >= ancho - 1 || w >= alto - 1) continue;
      const q = cara ** 5; peso[i] += q;
      for (let c2 = 0; c2 < 3; c2++) {
        const o = (w * ancho + u) * 4 + c2;
        suma[i * 3 + c2] += q * (foto[o] * 2 + foto[o - 4] + foto[o + 4] + foto[o - ancho * 4] + foto[o + ancho * 4]) / 6;
      }
    }
  });
  // Lo que ninguna foto vio (la nuca) se rellena desde los bordes, cada vez más liso.
  const color = new Float32Array(m.n * 3); const sabe = new Uint8Array(m.n);
  for (let i = 0; i < m.n; i++) if (peso[i] > 0.02) { sabe[i] = 1; for (let c = 0; c < 3; c++) color[i * 3 + c] = suma[i * 3 + c] / peso[i]; }
  const { desde, quien } = vecinos(m.n, m.caras);
  let faltan = []; for (let i = 0; i < m.n; i++) if (!sabe[i]) faltan.push(i);
  const inventados = faltan;
  while (faltan.length) {
    const nuevos = []; const quedan = [];
    for (const i of faltan) {
      let [r, g, b, k] = [0, 0, 0, 0];
      for (let j = desde[i]; j < desde[i + 1]; j++) { const q = quien[j]; if (sabe[q]) { r += color[q * 3]; g += color[q * 3 + 1]; b += color[q * 3 + 2]; k++; } }
      if (k) nuevos.push([i, r / k, g / k, b / k]); else quedan.push(i);
    }
    if (!nuevos.length) break;
    for (const [i, r, g, b] of nuevos) { sabe[i] = 1; color[i * 3] = r; color[i * 3 + 1] = g; color[i * 3 + 2] = b; }
    faltan = quedan;
  }
  for (let vuelta = 0; vuelta < 120; vuelta++) for (const i of inventados) {
    let [r, g, b] = [0, 0, 0]; const k = desde[i + 1] - desde[i];
    if (!k) continue;
    for (let j = desde[i]; j < desde[i + 1]; j++) { const q = quien[j] * 3; r += color[q]; g += color[q + 1]; b += color[q + 2]; }
    color[i * 3] = r / k; color[i * 3 + 1] = g / k; color[i * 3 + 2] = b / k;
  }
  return Uint8Array.from(color, (x) => Math.max(0, Math.min(255, Math.round(x))));
}

/** Bytes ⇄ texto, para guardar el color y pasarlo por el enlace. */
export const aTexto = (u) => { let s = ""; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
export const deTexto = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
