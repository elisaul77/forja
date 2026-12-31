// Forja — «A tu medida» (ADR 0053), parte pura: de los puntos de una cara vistos por la cámara a una
// cabeza entera en milímetros. El modelo de cabeza es GNM Head (Google, Apache 2.0), recortado y
// comprimido por scripts/cabeza/preparar.py. Sin DOM, red ni three.js: tests/web/cabeza-core.test.mjs.
//
// Ejes del modelo: X hacia la izquierda de la persona, Y arriba, Z hacia delante, en milímetros.
// Ejes de la cámara: X derecha, Y arriba, mira hacia -Z. Las imágenes se dan en píxeles con Y abajo.

/** Diámetro del iris humano: apenas cambia de una persona a otra (11,7 ± 0,45 mm). Da la escala. */
export const IRIS_MM = 11.7;
const IRIS = [[469, 471, 'pupilaD'], [474, 476, 'pupilaI']];

/** Lee `cabeza.bin`: 4 bytes con el largo de la cabecera JSON, la cabecera y las tablas. */
export function leerModelo(buffer) {
  const vista = new DataView(buffer);
  const largo = vista.getUint32(0, true);
  const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, largo)));
  const TIPOS = { f32: Float32Array, u16: Uint16Array, i8: Int8Array, u8: Uint8Array };
  const m = { ...meta };
  for (const [nombre, { tipo, desde, cuantos }] of Object.entries(meta.tablas)) m[nombre] = new TIPOS[tipo](buffer, 4 + largo + desde, cuantos);
  return m;
}

/** Vértices (mm) de la cabeza con esa forma y ese gesto. `escala` la agranda entera. */
export function vertices(m, forma = [], gesto = [], escala = 1, salida = new Float32Array(m.n * 3)) {
  salida.set(m.base);
  const sumar = (tabla, pasos, pesos) => {
    for (let k = 0; k < pesos.length; k++) {
      const w = pesos[k] * pasos[k];
      if (!w) continue;
      const o = k * m.n * 3;
      for (let i = 0; i < salida.length; i++) salida[i] += w * tabla[o + i];
    }
  };
  sumar(m.formas, m.pasoForma, forma);
  sumar(m.gestos, m.pasoGesto, gesto);
  if (escala !== 1) for (let i = 0; i < salida.length; i++) salida[i] *= escala;
  return salida;
}

/**
 * Los puntos del modelo que corresponden a los de la cámara, con sus derivadas, ya combinados.
 * Las `finas` son las de GLR, el detector de Google hecho para este modelo: cada una es un vértice.
 */
function marcas(m, finas = false) {
  const guardadas = finas ? "_finas" : "_marcas";
  if (m[guardadas]) return m[guardadas];
  const { cuales, tri, bar, error } = finas
    ? { cuales: m.finaId, tri: Array.from(m.finaVert).flatMap((v) => [v, v, v]), bar: Array.from(m.finaVert).flatMap(() => [1, 0, 0]), error: m.finaVert }
    : { cuales: m.marcaId, tri: m.marcaTri, bar: m.marcaBar, error: m.marcaError };
  const n = cuales.length;
  const juntar = (tabla, o, paso) => {
    const r = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) {
      let s = 0;
      for (let j = 0; j < 3; j++) s += tabla[o + tri[i * 3 + j] * 3 + c] * bar[i * 3 + j];
      r[i * 3 + c] = s * paso;
    }
    return r;
  };
  const base = juntar(m.base, 0, 1);
  const formas = Array.from({ length: m.kForma }, (_, k) => juntar(m.formas, k * m.n * 3, m.pasoForma[k]));
  const gestos = Array.from({ length: m.kGesto }, (_, k) => juntar(m.gestos, k * m.n * 3, m.pasoGesto[k]));
  const normales = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) { const v = normalDe(m, tri[i * 3]); normales.set(v, i * 3); }
  m[guardadas] = { n, cuales, base, formas, gestos, normales, peso: Float64Array.from(error, (e) => 1 / (e * e)) };
  return m[guardadas];
}
function normalDe(m, v) {
  const s = [0, 0, 0]; const T = m.base; const F = m.caras;
  for (let t = 0; t < F.length; t += 3) {
    if (F[t] !== v && F[t + 1] !== v && F[t + 2] !== v) continue;
    const [a, b, c] = [F[t] * 3, F[t + 1] * 3, F[t + 2] * 3];
    const u = [0, 1, 2].map((k) => T[b + k] - T[a + k]); const w = [0, 1, 2].map((k) => T[c + k] - T[a + k]);
    s[0] += u[1] * w[2] - u[2] * w[1]; s[1] += u[2] * w[0] - u[0] * w[2]; s[2] += u[0] * w[1] - u[1] * w[0];
  }
  const l = Math.hypot(...s) || 1;
  return s.map((x) => x / l);
}

// ------------------------------------------------------------------ rotaciones y sistemas lineales
/** exp de un vector de giro, en filas. */
export function giro([x, y, z]) {
  const a = Math.hypot(x, y, z);
  if (a < 1e-12) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const [i, j, k] = [x / a, y / a, z / a]; const c = Math.cos(a); const s = Math.sin(a); const t = 1 - c;
  return [t * i * i + c, t * i * j - s * k, t * i * k + s * j, t * i * j + s * k, t * j * j + c, t * j * k - s * i, t * i * k - s * j, t * j * k + s * i, t * k * k + c];
}
const por = (A, B) => { const r = new Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j]; return r; };

/** Resuelve A x = b (simétrica definida positiva, n×n en filas) por Cholesky; varias `b` por columnas. */
export function resolver(A, b, n, columnas = 1) {
  const L = Float64Array.from(A); const x = Float64Array.from(b);
  for (let j = 0; j < n; j++) {
    let d = L[j * n + j];
    for (let k = 0; k < j; k++) d -= L[j * n + k] ** 2;
    d = Math.sqrt(Math.max(d, 1e-12)); L[j * n + j] = d;
    for (let i = j + 1; i < n; i++) { let s = L[i * n + j]; for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k]; L[i * n + j] = s / d; }
  }
  for (let c = 0; c < columnas; c++) {
    for (let i = 0; i < n; i++) { let s = x[i * columnas + c]; for (let k = 0; k < i; k++) s -= L[i * n + k] * x[k * columnas + c]; x[i * columnas + c] = s / L[i * n + i]; }
    for (let i = n - 1; i >= 0; i--) { let s = x[i * columnas + c]; for (let k = i + 1; k < n; k++) s -= L[k * n + i] * x[k * columnas + c]; x[i * columnas + c] = s / L[i * n + i]; }
  }
  return x;
}

// ------------------------------------------------------------------ ajuste
/** Postura inicial a partir de cuatro puntos: ojos, nariz y barbilla bastan para empezar. */
function posturaInicial(mk, puntos, f, ancho, alto) {
  let [sx, sy, sxx, sxu, syv, cu, cv] = [0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < mk.n; i++) { sx += mk.base[i * 3]; sy += mk.base[i * 3 + 1]; cu += puntos[mk.cuales[i]][0]; cv += puntos[mk.cuales[i]][1]; }
  sx /= mk.n; sy /= mk.n; cu /= mk.n; cv /= mk.n;
  for (let i = 0; i < mk.n; i++) { const [x, y] = [mk.base[i * 3] - sx, mk.base[i * 3 + 1] - sy]; const [u, v] = [puntos[mk.cuales[i]][0] - cu, -(puntos[mk.cuales[i]][1] - cv)]; sxx += x * x + y * y; sxu += u * u + v * v; }
  const s = Math.sqrt(sxu / sxx); const z = -f / s;
  // Los puntos traen profundidad relativa: de los ojos, la barbilla y la nariz sale un giro aproximado.
  const P = (k) => { const p = puntos[k]; return [p[0], -p[1], -(p[2] ?? 0)]; };
  const resta = (a, b) => a.map((x, i) => x - b[i]);
  const unidad = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
  const cruz = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const X = unidad(resta(P(263), P(33))); let Y = unidad(resta(P(10), P(152))); const Z = unidad(cruz(X, Y)); Y = cruz(Z, X);
  const R = [X[0], Y[0], Z[0], X[1], Y[1], Z[1], X[2], Y[2], Z[2]];
  const c = [sx, sy, 60];
  const t = [(cu - ancho / 2) / s, -(cv - alto / 2) / s, z];
  for (let i = 0; i < 3; i++) t[i] -= R[i * 3] * c[0] + R[i * 3 + 1] * c[1] + R[i * 3 + 2] * c[2];
  return { R, t };
}

/**
 * Ajusta una cabeza a varias vistas de la misma persona.
 * `vistas`: [{ puntos: [[x, y, z?]…] }] en píxeles de una imagen `ancho`×`alto`.
 * Devuelve { forma, gesto, f, poses: [{R, t}], error } — `error` es la mediana en mm sobre la cara.
 */
export function ajustar(m, vistas, { ancho, alto, f = null, vueltas = 14, nForma = m.kForma, nGesto = Math.min(m.kGesto, 12), partida = null, fijarFoco = false, usar = null, fuerza = 12 + 4 * vistas.length, fuerzaFoco = 1, finas = false } = {}) {
  const mk = marcas(m, finas);
  const f0 = f ?? Math.max(ancho, alto) * 0.86;
  let foco = partida?.f ?? f0;
  const forma = partida ? Array.from({ length: nForma }, (_, k) => partida.forma[k] ?? 0) : new Array(nForma).fill(0);
  const gesto = Array.from({ length: nGesto }, (_, k) => partida?.gesto?.[k] ?? 0);
  const poses = vistas.map((v, i) => partida?.poses?.[i] ?? posturaInicial(mk, v.puntos, foco, ancho, alto));
  const G = nForma + nGesto + 1; const cual = usar ?? Array.from({ length: mk.n }, (_, i) => i);
  const P = new Float64Array(mk.n * 3); const J = new Float64Array(2 * (G + 6)); const errores = [];
  let lambda = 1e-3; let previo = Infinity; let guardado = null;
  for (let vuelta = 0; vuelta < vueltas; vuelta++) {
    P.set(mk.base);
    forma.forEach((w, k) => { const b = mk.formas[k]; for (let i = 0; i < P.length; i++) P[i] += w * b[i]; });
    gesto.forEach((w, k) => { const b = mk.gestos[k]; for (let i = 0; i < P.length; i++) P[i] += w * b[i]; });
    const H = new Float64Array(G * G); const g = new Float64Array(G); let coste = 0; errores.length = 0;
    const bloques = [];
    // Al principio solo se mueven las posturas; la forma entra después.
    const libre = vuelta >= 3 || partida;
    for (const [iv, v] of vistas.entries()) {
      const { R, t } = poses[iv]; const h = new Float64Array(36); const q = new Float64Array(6); const C = new Float64Array(6 * G);
      for (const i of cual) {
        const x = P[i * 3]; const y = P[i * 3 + 1]; const z = P[i * 3 + 2];
        const rx = R[0] * x + R[1] * y + R[2] * z; const ry = R[3] * x + R[4] * y + R[5] * z; const rz = R[6] * x + R[7] * y + R[8] * z;
        const X = rx + t[0]; const Y = ry + t[1]; const D = -(rz + t[2]);
        if (D < 1) continue;
        const o = v.puntos[mk.cuales[i]]; const k = foco / D;
        const eu = o[0] - (ancho / 2 + k * X); const ev = o[1] - (alto / 2 - k * Y);
        const mm = Math.hypot(eu, ev) / k;
        // Lo que mira hacia otro lado, la cámara se lo inventa: pesa poco. Y nadie tira demasiado.
        const N = mk.normales; const nx = R[0] * N[i * 3] + R[1] * N[i * 3 + 1] + R[2] * N[i * 3 + 2]; const ny = R[3] * N[i * 3] + R[4] * N[i * 3 + 1] + R[5] * N[i * 3 + 2]; const nz = R[6] * N[i * 3] + R[7] * N[i * 3 + 1] + R[8] * N[i * 3 + 2];
        const cara = -(nx * X + ny * Y - nz * D) / Math.hypot(X, Y, D);
        const visto = cara > 0.25 ? 1 : cara > 0 ? 0.35 : 0.05;
        // GLR dice en cada punto cuánto se fía de sí mismo (en píxeles): se le hace caso.
        const fe = finas ? 1 / Math.max((o[2] / k) ** 2, 0.8) : mk.peso[i];
        const w = fe * visto / (1 + (mm / 4) ** 2) / (k * k) * (v.peso ?? 1);
        coste += w * (eu * eu + ev * ev); if (visto === 1) errores.push(mm);
        // Derivadas de (u, v) respecto a X, Y y rz; con D = -(rz + tz).
        const du = [k, 0, k * X / D]; const dv = [0, -k, -k * Y / D];
        const poner = (col, a, b, c) => { J[col] = du[0] * a + du[2] * c; J[G + 6 + col] = dv[1] * b + dv[2] * c; };
        poner(0, 0, -rz, ry); poner(1, rz, 0, -rx); poner(2, -ry, rx, 0);
        poner(3, 1, 0, 0); poner(4, 0, 1, 0); poner(5, 0, 0, 1);
        const cols = libre ? G : 0;
        for (let c = 0; c < cols - 1; c++) {
          const b = c < nForma ? mk.formas[c] : mk.gestos[c - nForma]; const [bx, by, bz] = [b[i * 3], b[i * 3 + 1], b[i * 3 + 2]];
          poner(6 + c, R[0] * bx + R[1] * by + R[2] * bz, R[3] * bx + R[4] * by + R[5] * bz, R[6] * bx + R[7] * by + R[8] * bz);
        }
        if (cols) { J[6 + G - 1] = k * X; J[G + 6 + 6 + G - 1] = -k * Y; }
        for (const [fila, e] of [[0, eu], [G + 6, ev]]) {
          for (let a = 0; a < 6; a++) { const ja = J[fila + a] * w; q[a] += ja * e; for (let b = 0; b <= a; b++) h[a * 6 + b] += ja * J[fila + b]; for (let c = 0; c < cols; c++) C[a * G + c] += ja * J[fila + 6 + c]; }
          for (let a = 0; a < cols; a++) { const ja = J[fila + 6 + a] * w; if (!ja) continue; g[a] += ja * e; const r = a * G; for (let b = 0; b <= a; b++) H[r + b] += ja * J[fila + 6 + b]; }
        }
      }
      for (let a = 0; a < 6; a++) for (let b = 0; b < a; b++) h[b * 6 + a] = h[a * 6 + b];
      bloques.push({ h, q, C });
    }
    // Lo que se sabe de antemano: las cabezas se parecen, los gestos son leves y el foco, el de un teléfono.
    // El modelo es denso en puntos que se equivocan juntos: por eso lo previo pesa más que 1.
    for (let a = 0; a < G; a++) for (let b = 0; b < a; b++) H[b * G + a] = H[a * G + b];
    for (let c = 0; c < G; c++) {
      const [w, x] = c < nForma ? [fuerza, forma[c]] : c < G - 1 ? [fuerza * 4, gesto[c - nForma]] : [fijarFoco ? 1e9 : fuerzaFoco * fuerza / 0.12 ** 2, Math.log(foco / f0)];
      H[c * G + c] += w; g[c] -= w * x; coste += w * x * x;
    }
    if (coste > previo * 1.0001 && guardado && vuelta > 4) { lambda *= 8; } else { lambda = Math.max(lambda / 4, 1e-6); }
    if (vuelta > 6 && Math.abs(previo - coste) < 1e-5 * coste) break;
    previo = coste; guardado = true;
    for (const b of bloques) {
      for (let a = 0; a < 6; a++) b.h[a * 6 + a] *= 1 + lambda;
      b.hC = resolver(b.h, b.C, 6, G); b.hq = resolver(b.h, b.q, 6);
      if (!libre) continue;
      for (let a = 0; a < G; a++) { for (let c = 0; c < G; c++) { let s = 0; for (let r = 0; r < 6; r++) s += b.C[r * G + a] * b.hC[r * G + c]; H[a * G + c] -= s; } let s = 0; for (let r = 0; r < 6; r++) s += b.C[r * G + a] * b.hq[r]; g[a] -= s; }
    }
    for (let c = 0; c < G; c++) H[c * G + c] *= 1 + lambda;
    const dG = libre ? resolver(H, g, G) : new Float64Array(G);
    poses.forEach((p, i) => {
      const { hq, hC } = bloques[i]; const d = Array.from(hq);
      for (let r = 0; r < 6; r++) for (let c = 0; c < G; c++) d[r] -= hC[r * G + c] * dG[c];
      const l = Math.hypot(d[0], d[1], d[2]); if (l > 0.5) for (let r = 0; r < 3; r++) d[r] *= 0.5 / l;
      poses[i] = { R: por(giro([d[0], d[1], d[2]]), p.R), t: [p.t[0] + d[3], p.t[1] + d[4], Math.min(p.t[2] + d[5], p.t[2] * 0.6)] };
    });
    for (let c = 0; c < nForma; c++) forma[c] += dG[c];
    for (let c = 0; c < nGesto; c++) gesto[c] += dG[nForma + c];
    foco *= Math.exp(Math.max(-0.2, Math.min(0.2, dG[G - 1])));
  }
  errores.sort((a, b) => a - b);
  return { forma, gesto, f: foco, poses, error: errores[errores.length >> 1] ?? Infinity };
}

/** Píxel de un punto del modelo con esa postura. */
export function proyectar([x, y, z], { R, t }, f, ancho, alto) {
  const X = R[0] * x + R[1] * y + R[2] * z + t[0]; const Y = R[3] * x + R[4] * y + R[5] * z + t[1]; const D = -(R[6] * x + R[7] * y + R[8] * z + t[2]);
  return [ancho / 2 + f * X / D, alto / 2 - f * Y / D, D];
}

// ------------------------------------------------------------------ una persona concreta, en vivo
/** El mismo modelo con esa forma ya puesta: solo le quedan los gestos. Sirve para seguirla en vivo. */
export function persona(m, forma) {
  const mk = marcas(m); const base = mk.base.slice();
  forma.forEach((w, k) => { const b = mk.formas[k]; for (let i = 0; i < base.length; i++) base[i] += w * b[i]; });
  return { ...m, base: vertices(m, forma), kForma: 0, _marcas: { ...mk, base, formas: [] } };
}

/** Postura y gesto de una persona en un fotograma. `previo` es lo que devolvió el anterior. */
export function posar(quien, puntos, { ancho, alto, f, previo = null }) {
  const r = ajustar(quien, [{ puntos }], { ancho, alto, f, fijarFoco: true, nForma: 0, vueltas: previo ? 4 : 12, fuerza: 14, partida: previo ? { f, forma: [], gesto: previo.gesto, poses: [previo] } : null });
  return { ...r.poses[0], gesto: r.gesto, error: r.error };
}

/** Giro de la cabeza respecto a la cámara, en grados: a un lado, arriba y ladeada. */
export function angulos(R) {
  const g = 180 / Math.PI;
  return { lado: Math.atan2(R[2], R[8]) * g, arriba: Math.asin(Math.max(-1, Math.min(1, -R[5]))) * g, ladeo: Math.atan2(R[3], R[4]) * g };
}

// ------------------------------------------------------------------ tamaño real
// Una cámara sola no distingue una cabeza grande lejos de una pequeña cerca. Lo resuelven dos cosas
// que se saben: cuánto mide un iris y cuánto varían las cabezas. O una tarjeta, que mide lo que mide.
const SD_IRIS = 0.045; const SD_CABEZA = 0.056;

/** Escala por el iris: { escala, sd }. `vistas` y `poses` son las de `ajustar`. */
export function escalaIris(vistas, { f, poses }, mitad, sitios) {
  const l = [];
  vistas.forEach(({ puntos }, i) => {
    const { R, t } = poses[i]; const a = angulos(R);
    if (Math.abs(a.lado) > 20 || Math.abs(a.arriba) > 20) return;
    for (const [p, q, ojo] of IRIS) {
      if (!puntos[p] || !puntos[q]) return;
      const [x, y, z] = [0, 1, 2].map((k) => mitad[sitios[ojo] * 3 + k]);
      const D = -(R[6] * x + R[7] * y + R[8] * z + t[2]);
      l.push(Math.hypot(puntos[p][0] - puntos[q][0], puntos[p][1] - puntos[q][1]) * D / f / Math.cos(a.lado * Math.PI / 180));
    }
  });
  if (!l.length) return { escala: 1, sd: SD_CABEZA };
  l.sort((a, b) => a - b);
  const w = SD_CABEZA ** 2 / (SD_CABEZA ** 2 + SD_IRIS ** 2);
  return { escala: Math.exp(w * Math.log(Math.max(0.85, Math.min(1.18, IRIS_MM / l[l.length >> 1])))), sd: SD_CABEZA * SD_IRIS / Math.hypot(SD_CABEZA, SD_IRIS) };
}

export const TARJETA_MM = 85.6;
/** Escala con una tarjeta apoyada en la frente: `a` y `b`, píxeles de sus dos lados cortos. */
export function escalaTarjeta(a, b, { R, t }, f, frente) {
  // Se mide en la dirección en que está la tarjeta, a la profundidad de la frente.
  const D = -(R[6] * frente[0] + R[7] * frente[1] + R[8] * (frente[2] + 1) + t[2]);
  const g = Math.atan2(R[2], R[8]);
  const [x, y] = [(b[0] - a[0]) / Math.cos(g), b[1] - a[1]];
  return { escala: TARJETA_MM / (Math.hypot(x, y) * D / f), sd: 0.015 };
}

/** Media de varias posturas parecidas, para que lo que se lleva puesto no tiemble. */
export function suavizarPostura(antes, ahora, k) {
  if (!antes) return ahora;
  const R = antes.R.map((x, i) => x + (ahora.R[i] - x) * k);
  // Vuelve a ser un giro: ortonormaliza las filas.
  const u = R.slice(0, 3); const l = Math.hypot(...u); u.forEach((x, i) => { u[i] = x / l; });
  const v = R.slice(3, 6); const d = u[0] * v[0] + u[1] * v[1] + u[2] * v[2]; v.forEach((x, i) => { v[i] = x - d * u[i]; }); const n = Math.hypot(...v); v.forEach((x, i) => { v[i] = x / n; });
  const w = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  return { ...ahora, R: [...u, ...v, ...w], t: antes.t.map((x, i) => x + (ahora.t[i] - x) * k), gesto: ahora.gesto.map((x, i) => (antes.gesto[i] ?? x) + (x - (antes.gesto[i] ?? x)) * k) };
}
