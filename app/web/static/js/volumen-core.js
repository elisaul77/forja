// Forja — de fotos situadas a un volumen (ADR 0054), parte pura. Cada foto dice qué parte del espacio
// puede ocupar el objeto; lo que ninguna descarta es el objeto. Sin DOM; milímetros, Z hacia arriba.

/** Distancia al borde de una máscara (0-255, medio = 128), en píxeles: positiva dentro. */
export function distancias(m, w, h) {
  const INF = 1e9; const dentro = new Float32Array(w * h); const fuera = new Float32Array(w * h); const f = new Float64Array(Math.max(w, h)); const d = new Float64Array(f.length); const v = new Int32Array(f.length); const z = new Float64Array(f.length + 1);
  // El borde pasa entre dos píxeles donde la máscara cruza el medio: se arranca de ahí, con decimales.
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; const a = m[i] - 127.5; let cerca = INF;
    for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y ? i - w : -1, y < h - 1 ? i + w : -1]) { if (j < 0) continue; const b = m[j] - 127.5; if ((a > 0) !== (b > 0)) cerca = Math.min(cerca, Math.abs(a) / (Math.abs(a) + Math.abs(b))); }
    const c = cerca < INF ? cerca * cerca : INF; dentro[i] = a > 0 ? c : 0; fuera[i] = a > 0 ? 0 : c;
  }
  const linea = (g, desde, salto, n) => {
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF; for (let q = 0; q < n; q++) f[q] = g[desde + q * salto];
    for (let q = 1; q < n; q++) { let s; do { const r = v[k]; s = (f[q] + q * q - f[r] - r * r) / (2 * q - 2 * r); } while (s <= z[k] && --k > -1); k++; v[k] = q; z[k] = s; z[k + 1] = INF; }
    k = 0; for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) ** 2 + f[v[k]]; }
    for (let q = 0; q < n; q++) g[desde + q * salto] = d[q];
  };
  // Cada lado se mide hasta el borde visto desde el suyo; los píxeles de enfrente valen cero más su parte.
  for (const g of [dentro, fuera]) { for (let x = 0; x < w; x++) linea(g, x, w, h); for (let y = 0; y < h; y++) linea(g, y * w, 1, w); }
  const s = new Float32Array(w * h); for (let i = 0; i < s.length; i++) s[i] = m[i] > 127.5 ? Math.sqrt(dentro[i]) : -Math.sqrt(fuera[i]);
  return s;
}

/**
 * Talla el volumen. `vistas`: `{ cam, R, t, x0, y0, e, d, w, h }`, donde `d` son las distancias de una máscara
 * recortada de la foto: el píxel (u, v) de la foto cae en ((u - x0)·e, (v - y0)·e). `caja`: [[x, y, z], [x, y, z]].
 * Devuelve el campo (mm, positivo dentro) y su rejilla.
 */
export function tallar(vistas, caja, paso, perdon = 0) {
  const n = [0, 1, 2].map((i) => Math.max(2, Math.ceil((caja[1][i] - caja[0][i]) / paso) + 1)); const [nx, ny, nz] = n; const c = new Float32Array(nx * ny * nz).fill(1e3); const segundo = perdon ? new Float32Array(c.length).fill(1e3) : null;
  for (const { cam: { f, cx, cy, k1 = 0 }, R, t, x0, y0, e, d, w, h } of vistas) {
    for (let k = 0, i = 0; k < nz; k++) for (let j = 0; j < ny; j++) {
      const Y = caja[0][1] + j * paso; const Z = caja[0][2] + k * paso; let x = R[0] * caja[0][0] + R[1] * Y + R[2] * Z + t[0]; let y = R[3] * caja[0][0] + R[4] * Y + R[5] * Z + t[1]; let z = R[6] * caja[0][0] + R[7] * Y + R[8] * Z + t[2]; const [ax, ay, az] = [R[0] * paso, R[3] * paso, R[6] * paso];
      for (let q = 0; q < nx; q++, i++, x += ax, y += ay, z += az) {
        if ((segundo ?? c)[i] < -3 * paso) continue;
        const a = x / z; const b = y / z; const l = 1 + k1 * (a * a + b * b); const u = (cx + f * a * l - x0) * e; const v = (cy + f * b * l - y0) * e; const i0 = Math.floor(u); const j0 = Math.floor(v);
        if (i0 < 0 || j0 < 0 || i0 >= w - 1 || j0 >= h - 1) continue; // fuera de esta foto: no dice nada
        const p = j0 * w + i0; const [r, s] = [u - i0, v - j0]; const m = ((d[p] * (1 - r) + d[p + 1] * r) * (1 - s) + (d[p + w] * (1 - r) + d[p + w + 1] * r) * s) * z / (f * e);
        if (m < c[i]) { if (segundo) segundo[i] = c[i]; c[i] = m; } else if (segundo && m < segundo[i]) segundo[i] = m;
      }
    }
  }
  return { campo: segundo ?? c, n, origen: caja[0], paso };
}

/** Lo que casi todas las fotos dan por bueno: cada punto lo puede negar, como mucho, esa parte de ellas. */
export function consenso(vistas, caja, paso, parte) {
  const n = [0, 1, 2].map((i) => Math.max(2, Math.ceil((caja[1][i] - caja[0][i]) / paso) + 1)); const [nx, ny, nz] = n; const no = new Uint16Array(nx * ny * nz); const ven = new Uint16Array(no.length);
  for (const { cam: { f, cx, cy, k1 = 0 }, R, t, x0, y0, e, d, w, h } of vistas) for (let k = 0, i = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let q = 0; q < nx; q++, i++) {
    const [X, Y, Z] = [caja[0][0] + q * paso, caja[0][1] + j * paso, caja[0][2] + k * paso]; const z = R[6] * X + R[7] * Y + R[8] * Z + t[2]; const a = (R[0] * X + R[1] * Y + R[2] * Z + t[0]) / z; const b = (R[3] * X + R[4] * Y + R[5] * Z + t[1]) / z; const l = 1 + k1 * (a * a + b * b);
    const u = Math.round((cx + f * a * l - x0) * e); const v = Math.round((cy + f * b * l - y0) * e); if (u < 0 || v < 0 || u >= w || v >= h) continue; ven[i]++; if (d[v * w + u] * z < -0.35 * paso * f * e) no[i]++;
  }
  return { campo: Float32Array.from(no, (x, i) => (ven[i] ? parte - x / ven[i] + 1e-4 : -1)), n, origen: caja[0], paso };
}

/** Devuelve al volumen ya tallado lo que varias fotos ven y él no llega a tapar, si muy pocas lo niegan. */
export function recobrar(vol, vistas, N = 128) {
  const { campo, n: [nx, ny, nz], origen, paso } = vol; const pide = Math.max(3, Math.ceil(vistas.length * 0.3)); let vueltos = 0;
  // En cada foto, las manchas de silueta sin tapar que tienen algo hondo, con la franja que las une a lo tapado.
  const huecos = vistas.map((a) => {
    const s = sombraDe(vol, a, N); const lejos = distancias(s.map((x) => x * 255), N, N); const g = a.w / N; const libre = Uint8Array.from(s, (x, i) => (!x && a.d[Math.floor((Math.floor(i / N) + 0.5) * g) * a.w + Math.floor((i % N + 0.5) * g)] > 0 ? 1 : 0));
    const h = new Uint8Array(N * N); const cola = []; for (let i = 0; i < h.length; i++) if (libre[i] && lejos[i] < -1.5) { h[i] = 1; cola.push(i); }
    while (cola.length) { const i = cola.pop(); const x = i % N; for (const [dx, o] of [[-1, i - 1], [1, i + 1], [0, i - N], [0, i + N]]) if (x + dx >= 0 && x + dx < N && o >= 0 && o < h.length && libre[o] && !h[o]) { h[o] = 1; cola.push(o); } }
    const cerca = distancias(h.map((x) => x * 255), N, N); return Uint8Array.from(h, (x, i) => (cerca[i] > -3.5 ? 1 : 0));
  });
  for (let k = 0, i = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let q = 0; q < nx; q++, i++) {
    if (campo[i] > 0) continue; const [X, Y, Z] = [origen[0] + q * paso, origen[1] + j * paso, origen[2] + k * paso]; let [si, no, ven, menor] = [0, 0, 0, 1e3];
    for (let g = 0; g < vistas.length; g++) {
      const { cam: { f, cx, cy, k1 = 0 }, R, t, x0, y0, e, d, w, h } = vistas[g]; const z = R[6] * X + R[7] * Y + R[8] * Z + t[2]; const a = (R[0] * X + R[1] * Y + R[2] * Z + t[0]) / z; const b = (R[3] * X + R[4] * Y + R[5] * Z + t[1]) / z; const l = 1 + k1 * (a * a + b * b);
      const u = Math.round((cx + f * a * l - x0) * e); const v = Math.round((cy + f * b * l - y0) * e); if (u < 0 || v < 0 || u >= w || v >= h) continue; ven++; const m = d[v * w + u] * z / (f * e);
      if (m < -0.6 * paso) { if (++no > vistas.length * 0.2) break; } else { menor = Math.min(menor, m); if (huecos[g][Math.floor(v * N / h) * N + Math.floor(u * N / w)]) si++; }
    }
    if (si >= pide && no <= ven * 0.2 && si >= 2 * no) { campo[i] = Math.max(0.3 * paso, menor); vueltos++; }
  }
  return vueltos;
}

/** Qué parte del volumen niega cada foto casi en solitario, y por bastante (`margen`, mm): ahí la que se equivoca es ella. */
export function aSolas(vistas, { campo, n: [nx, ny, nz], origen, paso }, margen) {
  const pocas = Math.max(2, Math.floor(vistas.length * 0.08)); const quien = new Uint8Array(campo.length * pocas); const no = new Uint16Array(campo.length); let lleno = 0; for (const x of campo) if (x > 0) lleno++;
  vistas.forEach(({ cam: { f, cx, cy, k1 = 0 }, R, t, x0, y0, e, d, w, h }, g) => { for (let k = 0, i = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let q = 0; q < nx; q++, i++) {
    if (campo[i] <= 0) continue; const [X, Y, Z] = [origen[0] + q * paso, origen[1] + j * paso, origen[2] + k * paso]; const z = R[6] * X + R[7] * Y + R[8] * Z + t[2]; const a = (R[0] * X + R[1] * Y + R[2] * Z + t[0]) / z; const b = (R[3] * X + R[4] * Y + R[5] * Z + t[1]) / z; const l = 1 + k1 * (a * a + b * b);
    const u = Math.round((cx + f * a * l - x0) * e); const v = Math.round((cy + f * b * l - y0) * e); if (u < 0 || v < 0 || u >= w || v >= h || d[v * w + u] * z >= -margen * f * e) continue; if (no[i] < pocas) quien[i * pocas + no[i]] = g; no[i]++;
  } });
  const culpa = new Float32Array(vistas.length); for (let i = 0; i < no.length; i++) if (no[i] && no[i] <= pocas) for (let k = 0; k < no[i]; k++) culpa[quien[i * pocas + k]] += 1 / (lleno || 1); return culpa;
}

/** Silueta que haría un volumen en una foto, reducida a `N`×`N`: 1 donde lo tapa. */
export function sombraDe({ campo, n: [nx, ny, nz], origen, paso }, { cam: { f, cx, cy, k1 = 0 }, R, t, x0, y0, e, w }, N) {
  const s = new Uint8Array(N * N); const g = e * N / w;
  for (let k = 0, i = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let q = 0; q < nx; q++, i++) {
    if (campo[i] <= 0) continue; const [X, Y, Z] = [origen[0] + q * paso, origen[1] + j * paso, origen[2] + k * paso]; const z = R[6] * X + R[7] * Y + R[8] * Z + t[2]; const a = (R[0] * X + R[1] * Y + R[2] * Z + t[0]) / z; const b = (R[3] * X + R[4] * Y + R[5] * Z + t[1]) / z; const l = 1 + k1 * (a * a + b * b);
    const u = (cx + f * a * l - x0) * g; const v = (cy + f * b * l - y0) * g; const r = paso * f / z * g * 0.55; for (let y = Math.max(0, Math.round(v - r)); y <= Math.min(N - 1, v + r); y++) for (let x = Math.max(0, Math.round(u - r)); x <= Math.min(N - 1, u + r); x++) s[y * N + x] = 1;
  }
  return s;
}

/** Trozos de `s` (N×N, 0-1) con su punto más hondo: `{ x, y, hondo, area }` en 0-1, del mayor al menor. */
export function trozos(s, N, minimo) {
  const d = distancias(Uint8Array.from(s, (x) => x * 255), N, N); const visto = new Uint8Array(N * N); const l = [];
  for (let i = 0; i < s.length; i++) {
    if (!s[i] || visto[i]) continue; const pila = [i]; visto[i] = 1; let area = 0; let [hondo, en] = [-1, i];
    while (pila.length) { const p = pila.pop(); area++; const x = p % N; const y = (p - x) / N; const q = Math.min(d[p], x + 1, y + 1, N - x, N - y); if (q > hondo) { hondo = q; en = p; } for (const [o, va] of [[1, x < N - 1], [-1, x > 0], [N, y < N - 1], [-N, y > 0]]) if (va && s[p + o] && !visto[p + o]) { visto[p + o] = 1; pila.push(p + o); } }
    if (area >= minimo) l.push({ x: (en % N + 0.5) / N, y: (Math.floor(en / N) + 0.5) / N, hondo, area });
  }
  return l.sort((a, b) => b.area - a.area);
}

/** Caja que ocupa lo de dentro, con un margen; null si no hay nada. */
export function cajaDe({ campo, n: [nx, ny, nz], origen, paso }, margen = paso) {
  const a = [1e9, 1e9, 1e9]; const b = [-1e9, -1e9, -1e9]; let hay = false;
  for (let k = 0, i = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let q = 0; q < nx; q++, i++) if (campo[i] > 0) { hay = true; [q, j, k].forEach((x, e) => { a[e] = Math.min(a[e], x); b[e] = Math.max(b[e], x); }); }
  return hay ? [a.map((x, e) => origen[e] + x * paso - margen), b.map((x, e) => origen[e] + x * paso + margen)] : null;
}

/** Solo el trozo más grande: lo suelto es fondo que se coló. */
export function elMayor({ campo, n: [nx, ny, nz], ...r }) {
  const de = new Int32Array(campo.length); const pila = []; let [mejor, cual, id] = [0, 0, 0];
  for (let s = 0; s < campo.length; s++) {
    if (campo[s] <= 0 || de[s]) continue; id++; let c = 0; pila.push(s); de[s] = id;
    while (pila.length) { const i = pila.pop(); c++; const x = i % nx; const y = Math.floor(i / nx) % ny; const z = Math.floor(i / nx / ny); for (const [o, va] of [[1, x < nx - 1], [-1, x > 0], [nx, y < ny - 1], [-nx, y > 0], [nx * ny, z < nz - 1], [-nx * ny, z > 0]]) if (va && campo[i + o] > 0 && !de[i + o]) { de[i + o] = id; pila.push(i + o); } }
    if (c > mejor) { mejor = c; cual = id; }
  }
  const f = Float32Array.from(campo, (x, i) => (x > 0 && de[i] !== cual ? -0.01 : x)); return { campo: f, n: [nx, ny, nz], ...r };
}

/** Deshace los cruces en diagonal: sin ellos la superficie es siempre un sólido de verdad, sin aristas dobles. */
export function sinNudos(r) {
  const { campo: c, n: [nx, ny, nz] } = r; const [Y, Z] = [nx, nx * ny]; const llenar = (l) => { let m = l[0]; for (const i of l) if (c[i] > c[m]) m = i; c[m] = 1e-3; };
  for (let v = 0, cambia = true; cambia && v < 30; v++) {
    cambia = false;
    for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
      const i = z * Z + y * Y + x;
      for (const [a, b] of [[1, Y], [1, Z], [Y, Z]]) { const [p, q, r_, s] = [c[i] > 0, c[i + a] > 0, c[i + b] > 0, c[i + a + b] > 0]; if (p === s && q === r_ && p !== q) { llenar(p ? [i + a, i + b] : [i, i + a + b]); cambia = true; } }
      const e = [0, 1, Y, Y + 1, Z, Z + 1, Z + Y, Z + Y + 1].map((o) => i + o); let k = 0; for (const j of e) if (c[j] > 0) k++;
      if (k === 2 || k === 6) for (let j = 0; j < 4; j++) if ((c[e[j]] > 0) === (k === 2) && (c[e[7 - j]] > 0) === (k === 2)) { if (k === 2) { for (const o of [1, 3]) { c[e[j ^ (o === 1 ? 1 : 3)]] = Math.max(c[e[j ^ (o === 1 ? 1 : 3)]], 1e-3); } } else c[e[j]] = 1e-3; cambia = true; break; }
    }
  }
  return r;
}

/** Superficie del campo en cero, cerrada: vértices y triángulos (Surface Nets). Nada baja de `suelo`. */
export function superficie({ campo, n: [nx, ny, nz], origen, paso }) {
  const v = []; const t = []; const id = new Int32Array(campo.length).fill(-1); const [sx, sy, sz] = [1, nx, nx * ny]; const val = (x, y, z) => (x <= 0 || y <= 0 || z <= 0 || x >= nx - 1 || y >= ny - 1 || z >= nz - 1 ? Math.min(-1e-3, campo[z * sz + y * sy + x]) : campo[z * sz + y * sy + x]);
  const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]]; const e = new Float64Array(8);
  for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    let m = 0; for (let k = 0; k < 8; k++) { e[k] = val(x + (k & 1), y + (k >> 1 & 1), z + (k >> 2)); if (e[k] > 0) m |= 1 << k; } if (!m || m === 255) continue;
    let [a, b, c, q] = [0, 0, 0, 0]; for (const [i, j] of E) { if ((e[i] > 0) === (e[j] > 0)) continue; const s = Math.min(0.98, Math.max(0.02, e[i] / (e[i] - e[j]))); a += (i & 1) + s * ((j & 1) - (i & 1)); b += (i >> 1 & 1) + s * ((j >> 1 & 1) - (i >> 1 & 1)); c += (i >> 2) + s * ((j >> 2) - (i >> 2)); q++; }
    id[z * sz + y * sy + x] = v.length / 3; v.push(origen[0] + (x + a / q) * paso, origen[1] + (y + b / q) * paso, origen[2] + (z + c / q) * paso);
  }
  for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    const a = val(x, y, z) > 0; const i = z * sz + y * sy + x; const cara = (otro, p, q) => { const b = otro > 0; if (a === b) return; const [A, B, C, D] = [id[i], id[i - p], id[i - p - q], id[i - q]]; if (Math.min(A, B, C, D) < 0) return; if (a) t.push(A, B, C, A, C, D); else t.push(A, C, B, A, D, C); };
    if (y && z) cara(val(x + 1, y, z), sy, sz); if (x && z) cara(val(x, y + 1, z), sz, sx); if (x && y) cara(val(x, y, z + 1), sx, sy);
  }
  return { v: Float32Array.from(v), t: Uint32Array.from(t) };
}

/** Alisa los escalones sin encoger (Taubin). Los vértices de la base no se levantan. */
export function alisar({ v, t }, veces = 8, base = null) {
  const n = v.length / 3; const aristas = new Set(); for (let i = 0; i < t.length; i += 3) for (let k = 0; k < 3; k++) { const [a, b] = [t[i + k], t[i + (k + 1) % 3]]; aristas.add(Math.min(a, b) * n + Math.max(a, b)); }
  const P = new Uint32Array(aristas.size * 2); let j = 0; for (const x of aristas) { P[j++] = Math.floor(x / n); P[j++] = x % n; } let s = Float32Array.from(v); const g = new Uint16Array(n); for (const x of P) g[x]++;
  for (let k = 0; k < veces * 2; k++) { const d = new Float32Array(s.length); for (let i = 0; i < P.length; i += 2) for (let e = 0; e < 3; e++) { const q = s[P[i + 1] * 3 + e] - s[P[i] * 3 + e]; d[P[i] * 3 + e] += q; d[P[i + 1] * 3 + e] -= q; } const l = k % 2 ? -0.53 : 0.5; for (let i = 0; i < n; i++) for (let e = 0; e < 3; e++) if (!(base !== null && e === 2 && v[i * 3 + 2] < base)) s[i * 3 + e] += l * d[i * 3 + e] / (g[i] || 1); }
  return { v: s, t };
}
/** Volumen que encierra, en mm³. */
export function volumenDe({ v, t }) { let s = 0; for (let i = 0; i < t.length; i += 3) { const [a, b, c] = [t[i] * 3, t[i + 1] * 3, t[i + 2] * 3]; s += v[a] * (v[b + 1] * v[c + 2] - v[b + 2] * v[c + 1]) - v[a + 1] * (v[b] * v[c + 2] - v[b + 2] * v[c]) + v[a + 2] * (v[b] * v[c + 1] - v[b + 1] * v[c]); } return s / 6; }
/** STL binario. */
export function aSTL({ v, t }, nombre = "Forja") {
  const b = new ArrayBuffer(84 + t.length / 3 * 50); const d = new DataView(b); [...nombre.slice(0, 79)].forEach((c, i) => d.setUint8(i, c.charCodeAt(0) & 127)); d.setUint32(80, t.length / 3, true); let o = 84;
  for (let i = 0; i < t.length; i += 3, o += 50) { const p = [0, 1, 2].map((k) => [0, 1, 2].map((e) => v[t[i + k] * 3 + e])); const [u, w] = [1, 2].map((k) => p[k].map((x, e) => x - p[0][e])); const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]; const l = Math.hypot(...n) || 1; [n.map((x) => x / l), ...p].flat().forEach((x, k) => d.setFloat32(o + k * 4, x, true)); }
  return b;
}

/** La malla sin trozos sueltos ni burbujas por dentro: solo su piel mayor. */
export function pielMayor({ v, t }) {
  const de = Int32Array.from({ length: v.length / 3 }, (_, i) => i); const raiz = (i) => { while (de[i] !== i) { de[i] = de[de[i]]; i = de[i]; } return i; };
  for (let i = 0; i < t.length; i += 3) { const a = raiz(t[i]); de[raiz(t[i + 1])] = a; de[raiz(t[i + 2])] = a; }
  const cuantos = new Map(); for (let i = 0; i < t.length; i += 3) { const r = raiz(t[i]); cuantos.set(r, (cuantos.get(r) ?? 0) + 1); } if (cuantos.size < 2) return { v, t };
  const mayor = [...cuantos].sort((x, y) => y[1] - x[1])[0][0]; const nuevo = new Int32Array(de.length).fill(-1); const V = []; const T = [];
  for (let i = 0; i < t.length; i += 3) { if (raiz(t[i]) !== mayor) continue; for (let k = 0; k < 3; k++) { const o = t[i + k]; if (nuevo[o] < 0) { nuevo[o] = V.length / 3; V.push(v[o * 3], v[o * 3 + 1], v[o * 3 + 2]); } T.push(nuevo[o]); } }
  return { v: v.constructor.from(V), t: t.constructor.from(T) };
}
