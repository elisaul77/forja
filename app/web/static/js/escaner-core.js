// Forja — de unas fotos sobre la hoja de medir a la forma del objeto (ADR 0054), sin DOM. Quien llama pone
// `mascara(i, recorte, puntos)`: qué es objeto en la foto `i`, dentro de ese cuadrado, tocando en esos puntos.
import { HOJA, proyectar } from "./marcas-core.js?v=20261208";
import { alisar, cajaDe, consenso, distancias, elMayor, pielMayor, recobrar, sinNudos, aSolas, sombraDe, superficie, tallar, trozos } from "./volumen-core.js?v=20261208";

export const LADO = 512;
// Cuántas fotos pueden negar algo sin que se pierda: al principio muchas, porque a menudo se dejan un trozo de
// otro color (un pico, un asa); cuando ya se les ha preguntado por él, pocas.
const PARTES = [0.45, 0.25, 0.1];
const N = 128; const R0 = HOJA.radio + 14;

/** Cuadrado de la foto donde cae una caja del mundo: `{ x0, y0, lado }`. */
export function recorteDe(caja, cam, pose, margen = 0.12) {
  const a = [1e9, 1e9]; const b = [-1e9, -1e9]; for (let i = 0; i < 8; i++) { const p = proyectar(cam, pose, [0, 1, 2].map((e) => caja[i >> e & 1][e])); for (let e = 0; e < 2; e++) { a[e] = Math.min(a[e], p[e]); b[e] = Math.max(b[e], p[e]); } }
  const lado = Math.max(b[0] - a[0], b[1] - a[1]) * (1 + 2 * margen); return { x0: (a[0] + b[0] - lado) / 2, y0: (a[1] + b[1] - lado) / 2, lado };
}

/** Por dónde tocar la primera vez: lo más hondo de lo que, dentro del círculo, no parece papel. */
export function primerToque(rgba, L, cam, pose, { x0, y0, lado }) {
  const papel = [0, 0, 0]; const l = []; const en = (p) => { const [u, v] = proyectar(cam, pose, p); return [Math.round((u - x0) / lado * L), Math.round((v - y0) / lado * L)]; };
  for (let i = 0; i < 48; i++) { const a = i / 48 * 2 * Math.PI; const [x, y] = en([(HOJA.radio - 2.5) * Math.cos(a), (HOJA.radio - 2.5) * Math.sin(a), 0]); if (x >= 0 && y >= 0 && x < L && y < L) l.push([0, 1, 2].map((e) => rgba[(y * L + x) * 4 + e])); }
  if (l.length < 8) return null; l.sort((a, b) => a[0] + a[1] + a[2] - b[0] - b[1] - b[2]); const q = l.slice(Math.floor(l.length * 0.55), Math.floor(l.length * 0.95)); for (const c of q) c.forEach((x, e) => { papel[e] += x / q.length; });
  const s = new Uint8Array(N * N); const dentro = new Uint8Array(N * N); const k = L / N;
  // Dentro del círculo, visto con algo de altura: el objeto se levanta sobre la hoja.
  for (const z of [4, 14, 26]) for (let i = 0; i < 1600; i++) { const r = (HOJA.radio - 12) * Math.sqrt((i + 0.5) / 1600); const a = i * 2.39996; const [x, y] = en([r * Math.cos(a), r * Math.sin(a), z]).map((c) => Math.floor(c / k)); for (const [ox, oy] of [[0, 0], [1, 0], [0, 1]]) if (x + ox >= 0 && y + oy >= 0 && x + ox < N && y + oy < N) dentro[(y + oy) * N + x + ox] = 1; }
  const lp = papel[0] + papel[1] + papel[2];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    if (!dentro[y * N + x]) continue; const p = (Math.floor((y + 0.5) * k) * L + Math.floor((x + 0.5) * k)) * 4; const c = [rgba[p], rgba[p + 1], rgba[p + 2]]; const t = c[0] + c[1] + c[2];
    const tono = c.reduce((m, v, e) => m + Math.abs(v / (t + 1) - papel[e] / lp), 0); s[y * N + x] = tono > 0.09 || t < lp * 0.42 ? 1 : 0;
  }
  const m = trozos(s, N, 12).sort((a, b) => b.hondo - a.hondo)[0]; return m ? [m.x, m.y] : null;
}

/**
 * La forma del objeto. `fotos`: `{ cam, R, t }`. Devuelve `{ malla, caja, usadas, tapa }` en mm, o null.
 * `toque(i, recorte)` da el primer punto donde tocar; `avisar(0-1)` cuenta cómo va.
 */
export async function esculpir(fotos, { mascara, toque, alto = 210, avisar = () => {}, alVer = null }) {
  let caja = [[-R0, -R0, -3], [R0, R0, alto]]; const paso = (h) => avisar(h); let vistas = [];
  const vista = (i, rec, m) => ({ i, ...fotos[i], ...rec, e: LADO / rec.lado, m, d: distancias(m, LADO, LADO), w: LADO, h: LADO });
  /** Las marcas que se ven son papel seguro: una silueta que las coge no es la del objeto. */
  const cogePapel = (i, { x0, y0, lado }, m) => { let n = 0; for (const [x, y] of fotos[i].papel ?? []) { const [u, v] = [Math.round((x - x0) / lado * LADO), Math.round((y - y0) / lado * LADO)]; if (u >= 0 && v >= 0 && u < LADO && v < LADO && m[v * LADO + u] > 127) n++; } return n > 1; };
  const area = (m) => { let a = 0; for (const x of m) if (x > 127) a++; return a; };
  for (let i = 0; i < fotos.length; i++) {
    const rec = recorteDe(caja, fotos[i].cam, fotos[i], 0); const p = await toque(i, rec); if (!p) continue;
    // Si coge la hoja entera, se mira más de cerca alrededor de donde se tocó.
    for (const e of [0.75, 0.45, 0.3]) {
      const lado = rec.lado * e; const r = { x0: rec.x0 + p[0] * rec.lado - lado / 2, y0: rec.y0 + p[1] * rec.lado - lado / 2, lado }; const m = await mascara(i, r, [[0.5, 0.5]]); const a = area(m);
      if (a < 200 || a > m.length * 0.6 || cogePapel(i, r, m)) continue; let borde = 0; for (let q = 0; q < LADO; q++) for (const o of [q, (LADO - 1) * LADO + q, q * LADO, q * LADO + LADO - 1]) if (m[o] > 127) borde++; if (borde > LADO * 0.04) continue; vistas.push(vista(i, r, m)); break;
    }
    paso(0.3 * (i + 1) / fotos.length);
  }
  if (vistas.length < 5) return null;
  let c = elMayor(consenso(vistas, caja, 3, PARTES[0])); let b = cajaDe(c, 7); if (!b) return null; alVer?.(alisar(superficie(sinNudos(c)), 3));
  // De cerca, y tocando donde las demás fotos dicen que hay algo y esta no lo ve (un asa, una pata).
  for (let v = 0; v < 2; v++) {
    b[0][2] = -3; caja = b; const nuevas = [];
    for (const [j, a] of vistas.entries()) {
      const rec = v ? { x0: a.x0, y0: a.y0, lado: a.lado } : recorteDe(caja, fotos[a.i].cam, fotos[a.i], 0.06); const marco = { ...a, ...rec, e: LADO / rec.lado }; const s = sombraDe(c, marco, N); let m = a.m;
      if (!v) { const l = trozos(s, N, 20)[0]; if (!l) continue; m = await mascara(a.i, rec, [[l.x, l.y]]);
        // La primera salió de más lejos, pero si esta se pasa, vale más aquella.
        const suya = l.area * (LADO / N) ** 2; if (cogePapel(a.i, rec, m) || area(m) > suya * 2.2) { const r = a.lado > rec.lado * 1.8 ? null : a; if (r) nuevas.push(a); continue; } }
      // Lo que esta foto niega: o es un trozo que se dejó, y se añade, o es fondo de verdad, y entonces tiene razón.
      const en = (q, i) => q[(Math.floor(i / N) * 4 + 2) * LADO + (i % N) * 4 + 2] > 127; const cerca = distancias(Uint8Array.from(s, (x) => x * 255), N, N); const fondo = new Uint8Array(N * N);
      for (let k = 0; k < 5; k++) {
        const falta = Uint8Array.from(s, (x, i) => (x && !fondo[i] && !en(m, i) ? 1 : 0)); const l = trozos(falta, N, 14).find((q) => q.hondo > 1.6); if (!l) break;
        const otra = await mascara(a.i, rec, [[l.x, l.y]]); let [dentro, total, comun, mia] = [0, 0, 0, 0];
        for (let i = 0; i < N * N; i++) { const o = en(otra, i); const y = en(m, i); if (y) mia++; if (o) { total++; if (y) comun++; if (cerca[i] > -2.5) dentro++; } }
        if (total >= 6 && dentro >= total * 0.93) { m = Uint8Array.from(m, (x, i) => Math.max(x, cerca[(Math.floor(i / LADO / 4) * N) + Math.floor(i % LADO / 4)] > -2.5 ? otra[i] : 0)); continue; }
        if (comun > mia * 0.1 || !en(otra, Math.floor(l.y * N) * N + Math.floor(l.x * N))) break;
        for (let i = 0; i < N * N; i++) if (falta[i] && en(otra, i)) fondo[i] = 1;
      }
      nuevas.push({ ...vista(a.i, rec, m), fondo }); paso(0.3 + 0.6 * (v + (j + 1) / vistas.length) / 2);
    }
    vistas = nuevas; if (vistas.length < 5) return null; const grano = Math.max(1.5, Math.max(...[0, 1, 2].map((e) => b[1][e] - b[0][e])) / 60);
    // La caja sale de lo que ven la mayoría, para no cortar lo que unas pocas aún niegan.
    const ancha = cajaDe(elMayor(consenso(vistas, caja, grano, 0.35)), 5); c = elMayor(consenso(vistas, caja, grano, PARTES[v + 1])); sinSombra(c); b = ancha; if (!b) return null; alVer?.(alisar(superficie(sinNudos(elMayor(c))), 3));
  }
  // Una foto que niega ella casi sola un trozo hondo de lo que las demás ven no talla.
  const culpa = aSolas(vistas, c, Math.max(2.5, 0.03 * Math.max(...[0, 1, 2].map((e) => b[1][e] - b[0][e])))); const buenas = vistas.filter((a, i) => { a.niega = culpa[i]; return a.niega < 0.006; });
  const usar = buenas.length >= Math.max(5, vistas.length * 0.35) ? buenas : [...vistas].sort((x, y) => x.niega - y.niega).slice(0, Math.max(5, Math.ceil(vistas.length * 0.4)));
  b[0][2] = -3; const fino = Math.min(1.5, Math.max(0.6, Math.max(...[0, 1, 2].map((e) => b[1][e] - b[0][e])) / 110)); const f = tallar(usar, b, fino, usar.length > 14 ? 1 : 0); recobrar(f, usar); const [nx, ny] = f.n;
  for (let i = 0; i < f.campo.length; i++) f.campo[i] = Math.min(f.campo[i], b[0][2] + Math.floor(i / nx / ny) * fino); // apoya en la hoja
  sinSombra(f);
  const malla = alisar(pielMayor(superficie(sinNudos(elMayor(f)))), 5, fino * 0.4); paso(1); return malla.t.length ? { malla, caja: b, usadas: usar.map((a) => a.i), vistas, buenas: usar } : null;
}

/** La sombra en el papel pasa por objeto en todas las fotos, pero es plana: si la suela es mucho mayor que lo que
 * hay justo encima, sobra. */
function sinSombra({ campo, n: [nx, ny, nz], origen, paso }) {
  const capa = (z) => Math.min(nz - 1, Math.round((z - origen[2]) / paso)) * nx * ny; const area = (o) => { let a = 0; for (let i = 0; i < nx * ny; i++) if (campo[o + i] > 0) a++; return a; }; const arriba = capa(3.2); if (area(capa(1)) < area(arriba) * 1.18) return;
  for (let o = 0; o < arriba; o += nx * ny) for (let i = 0; i < nx * ny; i++) campo[o + i] = Math.min(campo[o + i], campo[arriba + i]);
}

/** El color de cada vértice, de las fotos que mejor lo ven: `leer(vista)` da los píxeles de su recorte. */
export async function colorear({ v, t }, vistas, leer) {
  const n = v.length / 3; const nn = new Float32Array(v.length); const suma = new Float32Array(v.length); const peso = new Float32Array(n);
  for (let i = 0; i < t.length; i += 3) { const [a, b, c] = [t[i] * 3, t[i + 1] * 3, t[i + 2] * 3]; const [ux, uy, uz, wx, wy, wz] = [v[b] - v[a], v[b + 1] - v[a + 1], v[b + 2] - v[a + 2], v[c] - v[a], v[c + 1] - v[a + 1], v[c + 2] - v[a + 2]]; const q = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx]; for (const o of [a, b, c]) for (let e = 0; e < 3; e++) nn[o + e] += q[e]; }
  const M = 192;
  for (const s of vistas) {
    const px = await leer(s); const { cam: { f, cx, cy, k1 = 0 }, R, t: T, x0, y0, e } = s; const ojo = [0, 1, 2].map((j) => -(R[j] * T[0] + R[3 + j] * T[1] + R[6 + j] * T[2])); const donde = new Float32Array(n * 3); const cerca = new Float32Array(M * M).fill(1e9); const g = M / LADO;
    for (let i = 0; i < n; i++) { const [X, Y, Z] = [v[i * 3], v[i * 3 + 1], v[i * 3 + 2]]; const z = R[6] * X + R[7] * Y + R[8] * Z + T[2]; const a = (R[0] * X + R[1] * Y + R[2] * Z + T[0]) / z; const b = (R[3] * X + R[4] * Y + R[5] * Z + T[1]) / z; const l = 1 + k1 * (a * a + b * b); const u = (cx + f * a * l - x0) * e; const w = (cy + f * b * l - y0) * e; donde.set([u, w, z], i * 3); const [p, q] = [Math.floor(u * g), Math.floor(w * g)]; if (p >= 0 && q >= 0 && p < M && q < M) cerca[q * M + p] = Math.min(cerca[q * M + p], z); }
    for (let i = 0; i < n; i++) {
      const [u, w, z] = [donde[i * 3], donde[i * 3 + 1], donde[i * 3 + 2]]; if (u < 2 || w < 2 || u > LADO - 3 || w > LADO - 3) continue; const [d0, d1, d2] = [0, 1, 2].map((k) => ojo[k] - v[i * 3 + k]); const [n0, n1, n2] = [nn[i * 3], nn[i * 3 + 1], nn[i * 3 + 2]]; const c = (d0 * n0 + d1 * n1 + d2 * n2) / (Math.hypot(d0, d1, d2) * Math.hypot(n0, n1, n2) || 1);
      if (c < 0.25) continue; let tapado = false; for (let y = -1; y < 2 && !tapado; y++) for (let x = -1; x < 2; x++) { const p = Math.floor(u * g) + x; const q = Math.floor(w * g) + y; if (p >= 0 && q >= 0 && p < M && q < M && cerca[q * M + p] < z - 7) { tapado = true; break; } } if (tapado) continue;
      const k = (Math.round(w) * LADO + Math.round(u)) * 4; const m = c ** 5; for (let q = 0; q < 3; q++) suma[i * 3 + q] += px[k + q] / 255 * m; peso[i] += m;
    }
  }
  // Lo que nadie vio (debajo) toma el color de sus vecinos.
  const color = Float32Array.from(suma, (x, i) => (peso[Math.floor(i / 3)] > 1e-3 ? x / peso[Math.floor(i / 3)] : NaN));
  for (let k = 0, falta = true; falta && k < 60; k++) { falta = false; for (let i = 0; i < t.length; i += 3) { const l = [t[i], t[i + 1], t[i + 2]]; const si = l.find((a) => color[a * 3] === color[a * 3]); if (si === undefined) { falta = true; continue; } for (const a of l) if (color[a * 3] !== color[a * 3]) for (let q = 0; q < 3; q++) color[a * 3 + q] = color[si * 3 + q]; } }
  return color.map((x) => (x === x ? x : 0.7));
}
