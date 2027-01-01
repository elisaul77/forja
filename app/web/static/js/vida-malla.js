// Forja — dar vida a un conjunto (ADR 0051), parte pura: lo que hay que saber de cada pieza para
// que choque de verdad. Sin DOM ni three.js: tests/web/vida-malla.test.mjs.
//
// De la malla salen sus partes sueltas, su peso y su centro, los puntos con los que toca, los
// cilindros (ejes y agujeros) y la distancia con signo a su superficie. Esa distancia se calcula por
// ladrillos y solo donde alguien pregunta: dos piezas grandes que se rozan en un sitio cuestan poco.
//
// Unidades: mm.

const LADRILLO = 8;               // celdas por lado; 9 muestras, para leer sin saltar al vecino
const M = LADRILLO + 1;
export const LEJOS = 1e6;

/** Da a cada vértice el número de su punto: los que caen en el mismo sitio comparten número. */
function indexar(pos, paso) {
  const n = pos.length / 3;
  const tri = new Uint32Array(n);
  const v = [];
  const mascara = (1 << Math.max(8, Math.ceil(Math.log2(n * 1.5)))) - 1;
  const tabla = new Int32Array(mascara + 1).fill(-1);
  const siguiente = [];
  const K = 1 / paso;
  const cx = []; const cy = []; const cz = [];
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3]; const y = pos[i * 3 + 1]; const z = pos[i * 3 + 2];
    const a = Math.round(x * K); const b = Math.round(y * K); const c = Math.round(z * K);
    const h = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & mascara;
    let j = tabla[h];
    while (j >= 0 && (cx[j] !== a || cy[j] !== b || cz[j] !== c)) j = siguiente[j];
    if (j < 0) { j = cx.length; cx.push(a); cy.push(b); cz.push(c); v.push(x, y, z); siguiente.push(tabla[h]); tabla[h] = j; }
    tri[i] = j;
  }
  return { v, tri };
}

/** Suelda vértices iguales: `{ v: Float64Array (xyz), tri: Uint32Array }`, sin triángulos vacíos. */
export function soldar(pos, paso = 1e-3) {
  const { v, tri } = indexar(pos, paso); const n = tri.length;
  let o = 0;
  for (let t = 0; t < n; t += 3) {
    if (tri[t] === tri[t + 1] || tri[t + 1] === tri[t + 2] || tri[t] === tri[t + 2]) continue;
    tri[o] = tri[t]; tri[o + 1] = tri[t + 1]; tri[o + 2] = tri[t + 2]; o += 3;
  }
  return { v: Float64Array.from(v), tri: tri.slice(0, o) };
}

/**
 * Partes sueltas de una malla: listas de triángulos. Un hueco interior va con la parte que lo encierra
 * y las migas (letras, restos) con la que tienen al lado.
 */
export function partes(pos, maximo = 240) {
  const { v, tri } = indexar(pos, 1e-3); const n = tri.length / 3;
  const padre = Int32Array.from({ length: v.length / 3 }, (_, i) => i);
  const raiz = (i) => { while (padre[i] !== i) i = padre[i] = padre[padre[i]]; return i; };
  for (let t = 0; t < n; t++) { const a = raiz(tri[t * 3]); padre[raiz(tri[t * 3 + 1])] = a; padre[raiz(tri[t * 3 + 2])] = a; }
  const grupos = new Map();
  for (let t = 0; t < n; t++) { const r = raiz(tri[t * 3]); let g = grupos.get(r); if (!g) grupos.set(r, g = { t: [], c: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], V: 0 }); g.t.push(t);
    const o = t * 9; for (let k = 0; k < 9; k++) { const x = pos[o + k]; const e = k % 3; if (x < g.c[e]) g.c[e] = x; if (x > g.c[e + 3]) g.c[e + 3] = x; }
    g.V += (pos[o] * (pos[o + 4] * pos[o + 8] - pos[o + 5] * pos[o + 7]) - pos[o + 1] * (pos[o + 3] * pos[o + 8] - pos[o + 5] * pos[o + 6]) + pos[o + 2] * (pos[o + 3] * pos[o + 7] - pos[o + 4] * pos[o + 6])) / 6; }
  const lista = [...grupos.values()].sort((x, y) => Math.abs(y.V) - Math.abs(x.V)); if (lista.length < 2) return lista.map((g) => g.t);
  const signo = Math.sign(lista[0].V) || 1; const buenas = []; const migas = [];
  for (const g of lista) (g.V * signo > 0 && g.t.length >= 12 && buenas.length < maximo && Math.abs(g.V) > Math.abs(lista[0].V) * 1e-5 ? buenas : migas).push(g);
  if (!buenas.length) return [lista.flatMap((g) => g.t)];
  for (const m of migas) {
    const c = [0, 1, 2].map((k) => (m.c[k] + m.c[k + 3]) / 2); let mejor = buenas[0]; let nota = Infinity;
    for (const g of buenas) { let f = 0; let t = 1; for (let k = 0; k < 3; k++) { f += Math.max(g.c[k] - c[k], c[k] - g.c[k + 3], 0) ** 2; t *= g.c[k + 3] - g.c[k]; } const x = f * 1e6 + t; if (x < nota) { nota = x; mejor = g; } }
    (mejor.mas ??= []).push(...m.t);
  }
  return buenas.map((g) => (g.mas ? g.t.concat(g.mas) : g.t));
}

/** Volumen, centro de masas e inercia (en el centro, ejes del mundo, densidad 1) de una malla cerrada. */
export function masas({ v, tri }) {
  let V = 0; const C = [0, 0, 0]; const S = [0, 0, 0, 0, 0, 0]; // xx yy zz xy yz zx
  const o = [v[0], v[1], v[2]];
  for (let t = 0; t < tri.length; t += 3) {
    const p = [0, 1, 2].map((k) => [0, 1, 2].map((e) => v[tri[t + k] * 3 + e] - o[e]));
    const [a, b, c] = p;
    const d = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    V += d / 6;
    const s = [0, 1, 2].map((e) => a[e] + b[e] + c[e]);
    for (let e = 0; e < 3; e++) C[e] += d * s[e] / 24;
    const q = (e, f) => d / 120 * (s[e] * s[f] + a[e] * a[f] + b[e] * b[f] + c[e] * c[f]);
    S[0] += q(0, 0); S[1] += q(1, 1); S[2] += q(2, 2); S[3] += q(0, 1); S[4] += q(1, 2); S[5] += q(2, 0);
  }
  if (V < 0) { V = -V; for (let e = 0; e < 3; e++) C[e] = -C[e]; for (let e = 0; e < 6; e++) S[e] = -S[e]; }
  const caja = cajaDe(v);
  const lados = [0, 1, 2].map((k) => caja[k + 3] - caja[k]);
  // Una cáscara abierta no encierra nada: se trata como una lámina de su caja.
  const minimo = lados[0] * lados[1] * lados[2] * 0.01;
  if (!(V > minimo * 0.01)) {
    const c = [0, 1, 2].map((k) => (caja[k] + caja[k + 3]) / 2);
    const vol = Math.max(minimo, 1e-3);
    return { volumen: vol, centro: c, inercia: caja3(vol, lados) };
  }
  for (let e = 0; e < 3; e++) C[e] /= V;
  const xx = S[0] - V * C[0] * C[0]; const yy = S[1] - V * C[1] * C[1]; const zz = S[2] - V * C[2] * C[2];
  const xy = S[3] - V * C[0] * C[1]; const yz = S[4] - V * C[1] * C[2]; const zx = S[5] - V * C[2] * C[0];
  return { volumen: V, centro: C.map((c, e) => c + o[e]), inercia: [yy + zz, -xy, -zx, -xy, xx + zz, -yz, -zx, -yz, xx + yy] };
}
const caja3 = (m, [a, b, c]) => [m * (b * b + c * c) / 12, 0, 0, 0, m * (a * a + c * c) / 12, 0, 0, 0, m * (a * a + b * b) / 12];

export function cajaDe(v) {
  const c = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < v.length; i += 3) for (let k = 0; k < 3; k++) { const x = v[i + k]; if (x < c[k]) c[k] = x; if (x > c[k + 3]) c[k + 3] = x; }
  return c;
}

/** Aristas de una malla soldada: `{ a, b, t0, t1 }` con los triángulos de cada lado (-1 si no hay). */
export function aristas(tri) {
  const m = tri.length;
  const clave = new Float64Array(m); const orden = new Uint32Array(m);
  for (let i = 0; i < m; i++) {
    const t = i - i % 3; const a = tri[i]; const b = tri[t + (i + 1) % 3];
    clave[i] = Math.min(a, b) * 67108864 + Math.max(a, b); orden[i] = i;
  }
  orden.sort((x, y) => clave[x] - clave[y]);
  const a = []; const b = []; const t0 = []; const t1 = [];
  for (let i = 0; i < m;) {
    let j = i + 1;
    while (j < m && clave[orden[j]] === clave[orden[i]]) j++;
    const e = orden[i]; const t = e - e % 3;
    a.push(tri[e]); b.push(tri[t + (e + 1) % 3]);
    t0.push(t / 3); t1.push(j > i + 1 ? Math.floor(orden[i + 1] / 3) : -1);
    i = j;
  }
  return { a: Uint32Array.from(a), b: Uint32Array.from(b), t0: Int32Array.from(t0), t1: Int32Array.from(t1) };
}

function normales({ v, tri }) {
  const n = new Float64Array(tri.length); const area = new Float64Array(tri.length / 3);
  for (let t = 0; t < tri.length; t += 3) {
    const a = tri[t] * 3; const b = tri[t + 1] * 3; const c = tri[t + 2] * 3;
    const ux = v[b] - v[a]; const uy = v[b + 1] - v[a + 1]; const uz = v[b + 2] - v[a + 2];
    const wx = v[c] - v[a]; const wy = v[c + 1] - v[a + 1]; const wz = v[c + 2] - v[a + 2];
    const x = uy * wz - uz * wy; const y = uz * wx - ux * wz; const z = ux * wy - uy * wx;
    const l = Math.sqrt(x * x + y * y + z * z);
    area[t / 3] = l / 2;
    if (l > 0) { n[t] = x / l; n[t + 1] = y / l; n[t + 2] = z / l; }
  }
  return { n, area };
}

// ---------------- Distancia con signo ----------------

/** La superficie de una pieza: punto más cercano y distancia con signo (negativa dentro). */
export class Forma {
  /** `fino`: lado de celda pedido; se ajusta para que la pieza no pase de unas 360 celdas. */
  constructor(malla, { fino = 0.2 } = {}) {
    this.v = malla.v; this.tri = malla.tri;
    this.caja = cajaDe(malla.v);
    const lados = [0, 1, 2].map((k) => this.caja[k + 3] - this.caja[k]);
    this.talla = Math.hypot(...lados);
    this.h = Math.max(fino, Math.max(...lados) / 360);
    const { n, area } = normales(malla);
    this.n = n; this.area = area;
    this.aristas = aristas(malla.tri);
    this._pseudonormales();
    this._arbol();
    const L = this.h * LADRILLO;
    this.o = [0, 1, 2].map((k) => this.caja[k] - this.h * 3);
    this.m = lados.map((l) => Math.ceil((l + this.h * 6) / L));
    this.indice = new Int32Array(this.m[0] * this.m[1] * this.m[2]); // 0 sin calcular, -1 lejos y fuera
    this.centro = new Float32Array(this.indice.length); // distancia en el centro de cada ladrillo lejano
    this.datos = new Float32Array(M * M * M * 64); this.usados = 1;
    this.g = new Float64Array(3);
    this._r = { d2: 0, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, t: 0 };
  }

  _pseudonormales() {
    const { v, tri, n } = this;
    const pv = new Float64Array(v.length);
    for (let t = 0; t < tri.length; t += 3) for (let k = 0; k < 3; k++) {
      const a = tri[t + k] * 3; const b = tri[t + (k + 1) % 3] * 3; const c = tri[t + (k + 2) % 3] * 3;
      const ux = v[b] - v[a]; const uy = v[b + 1] - v[a + 1]; const uz = v[b + 2] - v[a + 2];
      const wx = v[c] - v[a]; const wy = v[c + 1] - v[a + 1]; const wz = v[c + 2] - v[a + 2];
      const l = Math.sqrt((ux * ux + uy * uy + uz * uz) * (wx * wx + wy * wy + wz * wz));
      const ang = l > 0 ? Math.acos(Math.min(1, Math.max(-1, (ux * wx + uy * wy + uz * wz) / l))) : 0;
      for (let e = 0; e < 3; e++) pv[a + e] += ang * n[t + e];
    }
    this.pv = pv;
    // Normal de cada canto, guardada por triángulo y lado.
    const pe = new Float64Array(tri.length * 3);
    const { a, b, t0, t1 } = this.aristas;
    for (let i = 0; i < a.length; i++) for (const t of [t0[i], t1[i]]) {
      if (t < 0) continue;
      for (let k = 0; k < 3; k++) {
        const p = tri[t * 3 + k]; const q = tri[t * 3 + (k + 1) % 3];
        if ((p === a[i] && q === b[i]) || (p === b[i] && q === a[i])) for (let e = 0; e < 3; e++) pe[(t * 3 + k) * 3 + e] = n[t0[i] * 3 + e] + (t1[i] >= 0 ? n[t1[i] * 3 + e] : 0);
      }
    }
    this.pe = pe;
  }

  /** Árbol de cajas por la mediana, en arreglos planos. */
  _arbol() {
    const { v, tri } = this; const nt = tri.length / 3;
    const c = new Float32Array(nt * 3);
    for (let t = 0; t < nt; t++) for (let e = 0; e < 3; e++) c[t * 3 + e] = (v[tri[t * 3] * 3 + e] + v[tri[t * 3 + 1] * 3 + e] + v[tri[t * 3 + 2] * 3 + e]) / 3;
    const orden = new Uint32Array(nt); for (let i = 0; i < nt; i++) orden[i] = i;
    const cajas = []; const hijo = []; const cuenta = [];
    const construir = (ini, fin) => {
      const yo = hijo.length;
      hijo.push(0); cuenta.push(0); for (let k = 0; k < 6; k++) cajas.push(0);
      let x0 = Infinity; let y0 = Infinity; let z0 = Infinity; let x1 = -Infinity; let y1 = -Infinity; let z1 = -Infinity;
      for (let i = ini; i < fin; i++) for (let k = 0; k < 3; k++) {
        const p = tri[orden[i] * 3 + k] * 3; const x = v[p]; const y = v[p + 1]; const z = v[p + 2];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
      cajas[yo * 6] = x0; cajas[yo * 6 + 1] = y0; cajas[yo * 6 + 2] = z0; cajas[yo * 6 + 3] = x1; cajas[yo * 6 + 4] = y1; cajas[yo * 6 + 5] = z1;
      if (fin - ini <= 4) { hijo[yo] = ini; cuenta[yo] = fin - ini; return yo; }
      const l = [x1 - x0, y1 - y0, z1 - z0]; const e = l[0] > l[1] ? (l[0] > l[2] ? 0 : 2) : (l[1] > l[2] ? 1 : 2);
      const medio = (ini + fin) >> 1;
      elegir(orden, c, e, ini, fin - 1, medio);
      construir(ini, medio);              // el izquierdo va siempre justo detrás
      hijo[yo] = construir(medio, fin);
      return yo;
    };
    construir(0, nt);
    this.orden = orden; this.cajas = Float64Array.from(cajas); this.hijo = Uint32Array.from(hijo); this.cuenta = Uint8Array.from(cuenta);
    this.pila = new Uint32Array(128); this.pilaD = new Float64Array(128);
  }

  /** Punto de la superficie más cercano a (x,y,z), buscando hasta `max2` (distancia al cuadrado). */
  cercano(x, y, z, max2 = Infinity) {
    const { v, tri, cajas, hijo, cuenta, orden, pila, pilaD, _r: r } = this;
    let mejor = max2; let t = -1; let lado = 0; let qx = 0; let qy = 0; let qz = 0;
    let p = 0; pila[0] = 0; pilaD[0] = 0;
    const dCaja = (i) => {
      const a = i * 6; let s = 0; let d = cajas[a] - x; if (d > 0) s += d * d; else { d = x - cajas[a + 3]; if (d > 0) s += d * d; }
      d = cajas[a + 1] - y; if (d > 0) s += d * d; else { d = y - cajas[a + 4]; if (d > 0) s += d * d; }
      d = cajas[a + 2] - z; if (d > 0) s += d * d; else { d = z - cajas[a + 5]; if (d > 0) s += d * d; }
      return s;
    };
    while (p >= 0) {
      const i = pila[p]; const di = pilaD[p]; p--;
      if (di >= mejor) continue;
      if (cuenta[i]) {
        for (let j = hijo[i], f = j + cuenta[i]; j < f; j++) {
          const q = orden[j] * 3; const A = tri[q] * 3; const B = tri[q + 1] * 3; const C = tri[q + 2] * 3;
          // Punto más cercano de un triángulo (Ericson), con el rasgo: 0 cara, 1-3 canto, 4-6 vértice.
          const ax = v[A]; const ay = v[A + 1]; const az = v[A + 2];
          const abx = v[B] - ax; const aby = v[B + 1] - ay; const abz = v[B + 2] - az;
          const acx = v[C] - ax; const acy = v[C + 1] - ay; const acz = v[C + 2] - az;
          const apx = x - ax; const apy = y - ay; const apz = z - az;
          const d1 = abx * apx + aby * apy + abz * apz; const d2 = acx * apx + acy * apy + acz * apz;
          let cx; let cy; let cz; let f2;
          if (d1 <= 0 && d2 <= 0) { cx = ax; cy = ay; cz = az; f2 = 4; } else {
            const bpx = apx - abx; const bpy = apy - aby; const bpz = apz - abz;
            const d3 = abx * bpx + aby * bpy + abz * bpz; const d4 = acx * bpx + acy * bpy + acz * bpz;
            if (d3 >= 0 && d4 <= d3) { cx = v[B]; cy = v[B + 1]; cz = v[B + 2]; f2 = 5; } else {
              const vc = d1 * d4 - d3 * d2;
              if (vc <= 0 && d1 >= 0 && d3 <= 0) { const s = d1 / (d1 - d3); cx = ax + s * abx; cy = ay + s * aby; cz = az + s * abz; f2 = 1; } else {
                const cpx = apx - acx; const cpy = apy - acy; const cpz = apz - acz;
                const d5 = abx * cpx + aby * cpy + abz * cpz; const d6 = acx * cpx + acy * cpy + acz * cpz;
                if (d6 >= 0 && d5 <= d6) { cx = v[C]; cy = v[C + 1]; cz = v[C + 2]; f2 = 6; } else {
                  const vb = d5 * d2 - d1 * d6;
                  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const s = d2 / (d2 - d6); cx = ax + s * acx; cy = ay + s * acy; cz = az + s * acz; f2 = 3; } else {
                    const va = d3 * d6 - d5 * d4;
                    if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const s = (d4 - d3) / ((d4 - d3) + (d5 - d6)); cx = v[B] + s * (v[C] - v[B]); cy = v[B + 1] + s * (v[C + 1] - v[B + 1]); cz = v[B + 2] + s * (v[C + 2] - v[B + 2]); f2 = 2; } else {
                      const k = 1 / (va + vb + vc); const s = vb * k; const w = vc * k;
                      cx = ax + abx * s + acx * w; cy = ay + aby * s + acy * w; cz = az + abz * s + acz * w; f2 = 0;
                    }
                  }
                }
              }
            }
          }
          const dx = x - cx; const dy = y - cy; const dz = z - cz; const d = dx * dx + dy * dy + dz * dz;
          if (d < mejor) { mejor = d; t = q; lado = f2; qx = cx; qy = cy; qz = cz; }
        }
      } else {
        const a = i + 1; const b = hijo[i]; const da = dCaja(a); const db = dCaja(b);
        if (da < db) { if (db < mejor) { pila[++p] = b; pilaD[p] = db; } if (da < mejor) { pila[++p] = a; pilaD[p] = da; } }
        else { if (da < mejor) { pila[++p] = a; pilaD[p] = da; } if (db < mejor) { pila[++p] = b; pilaD[p] = db; } }
      }
    }
    r.d2 = mejor; r.t = t; r.x = qx; r.y = qy; r.z = qz;
    if (t < 0) return r;
    if (lado === 0) { r.nx = this.n[t]; r.ny = this.n[t + 1]; r.nz = this.n[t + 2]; }
    else if (lado < 4) { const e = (t + lado - 1) * 3; r.nx = this.pe[e]; r.ny = this.pe[e + 1]; r.nz = this.pe[e + 2]; }
    else { const e = tri[t + lado - 4] * 3; r.nx = this.pv[e]; r.ny = this.pv[e + 1]; r.nz = this.pv[e + 2]; }
    return r;
  }

  /** Distancia exacta con signo. */
  exacta(x, y, z, max = Infinity) {
    const r = this.cercano(x, y, z, max * max);
    if (r.t < 0) return max;
    const s = (x - r.x) * r.nx + (y - r.y) * r.ny + (z - r.z) * r.nz;
    return s < 0 ? -Math.sqrt(r.d2) : Math.sqrt(r.d2);
  }

  _ladrillo(bx, by, bz, k) {
    const { h, o } = this; const L = h * LADRILLO;
    const x0 = o[0] + bx * L; const y0 = o[1] + by * L; const z0 = o[2] + bz * L;
    const c = this.exacta(x0 + L / 2, y0 + L / 2, z0 + L / 2);
    if (c > L * 0.8661 + 2 * h) { this.indice[k] = -1; this.centro[k] = c; return -1; }
    const M3 = M * M * M;
    if ((this.usados + 1) * M3 > this.datos.length) { const d = new Float32Array(this.datos.length * 2); d.set(this.datos); this.datos = d; }
    const base = this.usados * M3; const d = this.datos;
    // Primero uno de cada dos nodos; entre ellos solo se vuelve a medir cerca de la superficie, que es donde se choca.
    let previo = Math.abs(c) + L; let fila = previo; let capa = previo;
    for (let z = 0; z < M; z += 2) for (let y = 0; y < M; y += 2) for (let x = 0; x < M; x += 2) {
      if (x === 0) previo = y === 0 ? capa : fila;
      const e = this.exacta(x0 + x * h, y0 + y * h, z0 + z * h, previo + h * 2.002);
      d[base + x + M * (y + M * z)] = e; previo = Math.abs(e);
      if (x === 0) { fila = previo; if (y === 0) capa = previo; }
    }
    const medio = (i, s, x, y, z) => { const e = (d[i - s] + d[i + s]) / 2; d[i] = Math.abs(e) > 2.6 * h ? e : this.exacta(x0 + x * h, y0 + y * h, z0 + z * h, Math.min(Math.abs(d[i - s]), Math.abs(d[i + s])) + h * 1.001); };
    for (let z = 0; z < M; z += 2) for (let y = 0; y < M; y += 2) for (let x = 1; x < M; x += 2) medio(base + x + M * (y + M * z), 1, x, y, z);
    for (let z = 0; z < M; z += 2) for (let y = 1; y < M; y += 2) for (let x = 0; x < M; x++) medio(base + x + M * (y + M * z), M, x, y, z);
    for (let z = 1; z < M; z += 2) for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) medio(base + x + M * (y + M * z), M * M, x, y, z);
    this.indice[k] = this.usados;
    return this.usados++;
  }

  /** Distancia con signo en (x,y,z), leída de los ladrillos; deja el gradiente en `g`. */
  distancia(x, y, z) {
    const { h, o, m } = this;
    const fx = (x - o[0]) / h; const fy = (y - o[1]) / h; const fz = (z - o[2]) / h;
    if (!(fx >= 0 && fy >= 0 && fz >= 0)) return LEJOS;
    const bx = Math.floor(fx / LADRILLO); const by = Math.floor(fy / LADRILLO); const bz = Math.floor(fz / LADRILLO);
    if (bx >= m[0] || by >= m[1] || bz >= m[2]) return LEJOS;
    const k = bx + m[0] * (by + m[1] * bz);
    let q = this.indice[k];
    if (q === 0) q = this._ladrillo(bx, by, bz, k);
    if (q < 0) return LEJOS;
    const ux = fx - bx * LADRILLO; const uy = fy - by * LADRILLO; const uz = fz - bz * LADRILLO;
    const ix = ux | 0; const iy = uy | 0; const iz = uz | 0;
    const sx = ux - ix; const sy = uy - iy; const sz = uz - iz;
    const d = this.datos; const i = q * M * M * M + ix + M * (iy + M * iz);
    const a0 = d[i]; const a1 = d[i + 1]; const a2 = d[i + M]; const a3 = d[i + M + 1];
    const j = i + M * M;
    const b0 = d[j]; const b1 = d[j + 1]; const b2 = d[j + M]; const b3 = d[j + M + 1];
    const c00 = a0 + (a1 - a0) * sx; const c10 = a2 + (a3 - a2) * sx; const c01 = b0 + (b1 - b0) * sx; const c11 = b2 + (b3 - b2) * sx;
    const c0 = c00 + (c10 - c00) * sy; const c1 = c01 + (c11 - c01) * sy;
    const g = this.g;
    g[2] = (c1 - c0) / h;
    g[1] = ((c10 - c00) * (1 - sz) + (c11 - c01) * sz) / h;
    g[0] = (((a1 - a0) * (1 - sy) + (a3 - a2) * sy) * (1 - sz) + ((b1 - b0) * (1 - sy) + (b3 - b2) * sy) * sz) / h;
    return c0 + (c1 - c0) * sz;
  }

  /** Como `distancia`, pero lejos de la superficie devuelve una cota por debajo: sirve para descartar. */
  cota(x, y, z) {
    const { h, o, m } = this; const L = h * LADRILLO; const f = [(x - o[0]) / L, (y - o[1]) / L, (z - o[2]) / L]; let fuera = 0;
    for (let k = 0; k < 3; k++) { const d = Math.max(-f[k], f[k] - m[k], 0) * L; fuera += d * d; }
    if (fuera > 0) return Math.sqrt(fuera) + 2 * h;
    const bx = Math.min(m[0] - 1, Math.floor(f[0])); const by = Math.min(m[1] - 1, Math.floor(f[1])); const bz = Math.min(m[2] - 1, Math.floor(f[2]));
    const k = bx + m[0] * (by + m[1] * bz);
    const q = this.indice[k] || this._ladrillo(bx, by, bz, k);
    if (q > 0) return this.distancia(x, y, z);
    return Math.max(2 * h, this.centro[k] - L * Math.hypot(f[0] - bx - 0.5, f[1] - by - 0.5, f[2] - bz - 0.5));
  }

  /**
   * Puntos con los que la pieza toca a las demás: vértices y cantos, a `paso` mm como mucho.
   * El centro de una cara plana no hace falta: ahí toca el canto de la otra.
   */
  puntos(tope = 5000) {
    const { v, n } = this; const { a, b, t0, t1 } = this.aristas;
    let paso = Math.max(0.35, this.talla / 160);
    for (let vuelta = 0; ; vuelta++) {
      const vistos = new Set(); const sal = [];
      const poner = (x, y, z) => {
        const k = Math.floor(x / paso * 1.6) * 73856093 ^ Math.floor(y / paso * 1.6) * 19349663 ^ Math.floor(z / paso * 1.6) * 83492791;
        if (vistos.has(k)) return; vistos.add(k); sal.push(x, y, z);
      };
      const filo = new Float32Array(a.length); const vivos = [];
      for (let i = 0; i < a.length; i++) {
        const p = t0[i] * 3; const q = t1[i] * 3;
        filo[i] = q < 0 ? 1 : 1 - (n[p] * n[q] + n[p + 1] * n[q + 1] + n[p + 2] * n[q + 2]);
        if (filo[i] > 1.5e-4) vivos.push(i);
      }
      vivos.sort((i, j) => filo[j] - filo[i]); // si sobran, se quedan los cantos más vivos
      for (const i of vivos) for (const w of [a[i], b[i]]) poner(v[w * 3], v[w * 3 + 1], v[w * 3 + 2]);
      for (const i of vivos) {
        const p = a[i] * 3; const q = b[i] * 3;
        const l = Math.hypot(v[p] - v[q], v[p + 1] - v[q + 1], v[p + 2] - v[q + 2]); const c = Math.ceil(l / paso);
        for (let s = 1; s < c; s++) { const f = s / c; poner(v[p] + (v[q] - v[p]) * f, v[p + 1] + (v[q + 1] - v[p + 1]) * f, v[p + 2] + (v[q + 2] - v[p + 2]) * f); }
      }
      if (sal.length <= tope * 3 || vuelta > 12) return Float64Array.from(sal);
      paso *= Math.max(1.15, Math.sqrt(sal.length / 3 / tope));
    }
  }
}

/** Puntos repartidos por el interior de las caras, en rejilla: dos caras iguales que se encuentran de frente no se tocan por ningún canto. */
function enCaras({ v, tri, n, area, talla }, tope = 1400) {
  for (let paso = Math.max(1, talla / 16); ; paso *= 1.3) {
    const sal = [];
    for (let t = 0; t < tri.length; t += 3) {
      const k = [0, 1, 2].reduce((x, y) => (Math.abs(n[t + y]) > Math.abs(n[t + x]) ? y : x)); if (!(Math.abs(n[t + k]) > 0.1)) continue;
      const [i, j] = [(k + 1) % 3, (k + 2) % 3]; const [A, B, C] = [tri[t] * 3, tri[t + 1] * 3, tri[t + 2] * 3];
      const ax = v[A + i]; const ay = v[A + j]; const bx = v[B + i] - ax; const by = v[B + j] - ay; const cx = v[C + i] - ax; const cy = v[C + j] - ay; const D = bx * cy - by * cx; if (Math.abs(D) < 1e-9) continue;
      let hay = false; const poner = (s, r) => { const q = [0, 0, 0]; for (let e = 0; e < 3; e++) q[e] = v[A + e] + (v[B + e] - v[A + e]) * s + (v[C + e] - v[A + e]) * r; sal.push(...q); hay = true; };
      const x0 = ax + Math.min(0, bx, cx); const x1 = ax + Math.max(0, bx, cx); const y0 = ay + Math.min(0, by, cy); const y1 = ay + Math.max(0, by, cy);
      for (let x = (Math.floor(x0 / paso) + 0.5) * paso; x < x1; x += paso) for (let y = (Math.floor(y0 / paso) + 0.5) * paso; y < y1; y += paso) { const s = ((x - ax) * cy - (y - ay) * cx) / D; const r = (bx * (y - ay) - by * (x - ax)) / D; if (s > 0 && r > 0 && s + r < 1) poner(s, r); }
      if (!hay && area[t / 3] > paso * paso * 0.05) poner(1 / 3, 1 / 3);
    }
    if (sal.length <= tope * 3) return sal;
  }
}

/** Deja en `medio` el elemento que le toca según la coordenada `e` (selección rápida). */
function elegir(orden, c, e, ini, fin, medio) {
  while (fin > ini) {
    const pivote = c[orden[(ini + fin) >> 1] * 3 + e];
    let i = ini; let j = fin;
    while (i <= j) {
      while (c[orden[i] * 3 + e] < pivote) i++;
      while (c[orden[j] * 3 + e] > pivote) j--;
      if (i <= j) { const w = orden[i]; orden[i] = orden[j]; orden[j] = w; i++; j--; }
    }
    if (medio <= j) fin = j; else if (medio >= i) ini = i; else return;
  }
}

// ---------------- Cilindros ----------------

/**
 * Ejes y agujeros redondos de una pieza: `[{ c, eje, r, t0, t1, vuelta, hueco }]`. `c` es un punto
 * del eje, `t0..t1` lo que ocupa a lo largo y `vuelta` la parte de la circunferencia que cubre (0-1).
 * En una malla de CAD los vértices están justo sobre el cilindro: por eso se reconocen sin ajustar.
 */
export function cilindros(forma, { minimo = 0.4 } = {}) {
  const { v, tri, n } = forma; const { a, b, t0, t1 } = forma.aristas; const nt = tri.length / 3;
  const vecinos = new Int32Array(tri.length).fill(-1); const cuantos = new Uint8Array(nt);
  for (let i = 0; i < a.length; i++) if (t1[i] >= 0) for (const [p, q] of [[t0[i], t1[i]], [t1[i], t0[i]]]) if (cuantos[p] < 3) vecinos[p * 3 + cuantos[p]++] = q;
  const usado = new Uint8Array(nt); const hallados = [];
  const N = (t) => [n[t * 3], n[t * 3 + 1], n[t * 3 + 2]];
  for (let i = 0; i < a.length; i++) {
    const p = t0[i]; const q = t1[i];
    if (q < 0 || usado[p] || usado[q]) continue;
    const np = N(p); const nq = N(q);
    const cos = punto(np, nq);
    if (cos > 0.99999 || cos < 0.7) continue; // de casi plano a tramos de 45°
    const A = [v[a[i] * 3], v[a[i] * 3 + 1], v[a[i] * 3 + 2]]; const B = [v[b[i] * 3], v[b[i] * 3 + 1], v[b[i] * 3 + 2]];
    const eje = unidad(cruz(np, nq));
    const canto = unidad([0, 1, 2].map((k) => B[k] - A[k]));
    if (Math.abs(punto(eje, canto)) < 0.9995) continue; // en un cilindro el canto va a lo largo
    // Radio: cuánto gira la normal en lo que avanza la cuerda de cada tramo.
    const ancho = (t) => { let w = 0; for (let k = 0; k < 3; k++) { const c = tri[t * 3 + k] * 3; const d = [v[c] - A[0], v[c + 1] - A[1], v[c + 2] - A[2]]; const s = punto(d, eje); w = Math.max(w, Math.hypot(d[0] - s * eje[0], d[1] - s * eje[1], d[2] - s * eje[2])); } return w; };
    const w1 = ancho(p); const w2 = ancho(q);
    // El centro está sobre la mediatriz de las dos cuerdas.
    const lp = unidad(cruz(eje, np)); const lq = unidad(cruz(eje, nq));
    const tercero = (t, l) => { let s = 0; for (let k = 0; k < 3; k++) { const c = tri[t * 3 + k] * 3; const d = (v[c] - A[0]) * l[0] + (v[c + 1] - A[1]) * l[1] + (v[c + 2] - A[2]) * l[2]; if (Math.abs(d) > Math.abs(s)) s = d; } return s; };
    const sp = tercero(p, lp); const sq = tercero(q, lq);
    if (!w1 || !w2) continue;
    // A + sp/2·lp + x·np = A + sq/2·lq + y·nq  (en el plano perpendicular al eje)
    const D = [0, 1, 2].map((k) => sq / 2 * lq[k] - sp / 2 * lp[k]);
    const det = punto(cruz(np, nq), eje);
    const x = punto(cruz(D, nq), eje) / det;
    let c0 = [0, 1, 2].map((k) => A[k] + sp / 2 * lp[k] + x * np[k]);
    const radial = (P) => { const d = [P[0] - c0[0], P[1] - c0[1], P[2] - c0[2]]; const s = punto(d, eje); return Math.hypot(d[0] - s * eje[0], d[1] - s * eje[1], d[2] - s * eje[2]); };
    let r = radial(A);
    if (!(r > minimo) || r > forma.talla * 2) continue;
    let tol = 0.006 + r * 8e-4;
    const cabe = (t) => {
      if (Math.abs(n[t * 3] * eje[0] + n[t * 3 + 1] * eje[1] + n[t * 3 + 2] * eje[2]) > 0.02) return false;
      for (let k = 0; k < 3; k++) { const w = tri[t * 3 + k] * 3; if (Math.abs(radial([v[w], v[w + 1], v[w + 2]]) - r) > tol) return false; }
      return true;
    };
    if (!cabe(p) || !cabe(q)) continue;
    const crecer = () => { const cola = [p, q]; const s = new Set(cola); while (cola.length) { const t = cola.pop(); for (let k = 0; k < 3; k++) { const o = vecinos[t * 3 + k]; if (o >= 0 && !s.has(o) && !usado[o] && cabe(o)) { s.add(o); cola.push(o); } } } return s; };
    let mio = crecer();
    if (mio.size < 4) continue;
    // Dos cuerdas dan un centro con el ruido de la malla: con todo lo hallado se afina y se vuelve a crecer.
    for (let vuelta = 0; vuelta < 3; vuelta++) {
      const f = circuloDe(mio); if (!f || Math.abs(f.r - r) > 0.2 * r) break;
      c0 = f.c; r = f.r; tol = 0.006 + r * 6e-4;
      const mas = crecer(); const igual = mas.size === mio.size; if (mas.size < mio.size) break; mio = mas; if (igual && vuelta) break;
    }
    for (const t of mio) usado[t] = 1;
    const res = resumir(mio); if (res.sectores.reduce((x2, y) => x2 + y, 0) >= 6) hallados.push(res);

    /** Círculo que mejor pasa por los vértices de esos triángulos, mirando por el eje (mínimos cuadrados). */
    function circuloDe(lista) {
      const u = unidad(Math.abs(eje[2]) < 0.9 ? cruz(eje, [0, 0, 1]) : cruz(eje, [1, 0, 0])); const w = cruz(eje, u);
      const vs = new Set(); for (const t of lista) for (let k = 0; k < 3; k++) vs.add(tri[t * 3 + k]);
      let n0 = 0; let sx = 0; let sy = 0; let xx = 0; let yy = 0; let xy = 0; let xz = 0; let yz = 0; let sz = 0;
      for (const i2 of vs) { const d = [v[i2 * 3] - c0[0], v[i2 * 3 + 1] - c0[1], v[i2 * 3 + 2] - c0[2]]; const X = punto(d, u); const Y = punto(d, w); const Z = X * X + Y * Y; n0++; sx += X; sy += Y; xx += X * X; yy += Y * Y; xy += X * Y; xz += X * Z; yz += Y * Z; sz += Z; }
      const M3 = [[xx, xy, sx], [xy, yy, sy], [sx, sy, n0]]; const b3 = [xz, yz, sz];
      const D3 = punto(M3[0], cruz(M3[1], M3[2])); if (Math.abs(D3) < 1e-9) return null;
      const X3 = cruz(M3[1], M3[2]).map((q2, k) => (q2 * b3[0] + cruz(M3[2], M3[0])[k] * b3[1] + cruz(M3[0], M3[1])[k] * b3[2]) / D3);
      const cx2 = X3[0] / 2; const cy2 = X3[1] / 2;
      return { c: c0.map((x2, k) => x2 + cx2 * u[k] + cy2 * w[k]), r: Math.sqrt(Math.max(0, X3[2] + cx2 * cx2 + cy2 * cy2)) };
    }

    function resumir(lista) {
      const u = unidad(Math.abs(eje[2]) < 0.9 ? cruz(eje, [0, 0, 1]) : cruz(eje, [1, 0, 0])); const w = cruz(eje, u);
      let bajo = Infinity; let alto = -Infinity; const sectores = new Uint8Array(72); let haciaFuera = 0;
      for (const t of lista) {
        let g0 = null; let min = 0; let max = 0; const m = [0, 0, 0];
        for (let k = 0; k < 3; k++) {
          const c = tri[t * 3 + k] * 3; const d = [v[c] - c0[0], v[c + 1] - c0[1], v[c + 2] - c0[2]]; const s = punto(d, eje);
          bajo = Math.min(bajo, s); alto = Math.max(alto, s);
          for (let e = 0; e < 3; e++) m[e] += (d[e] - s * eje[e]) / 3;
          const g = Math.atan2(punto(d, w), punto(d, u));
          if (g0 === null) g0 = g; else { let dif = g - g0; if (dif > Math.PI) dif -= 2 * Math.PI; if (dif < -Math.PI) dif += 2 * Math.PI; min = Math.min(min, dif); max = Math.max(max, dif); }
        }
        for (let g = g0 + min; g < g0 + max; g += Math.PI / 72) sectores[((Math.floor(g / (2 * Math.PI) * 72) % 72) + 72) % 72] = 1;
        haciaFuera += forma.area[t] * punto(N(t), m);
      }
      return { c: c0.map((x2, k) => x2 + eje[k] * (bajo + alto) / 2), eje, r, t0: -(alto - bajo) / 2, t1: (alto - bajo) / 2, sectores, hueco: haciaFuera < 0 };
    }
  }
  return juntar(hallados);
}

/** Junta los trozos de un mismo cilindro partido (medias cañas, ranuras). */
function juntar(lista) {
  const sal = [];
  for (const c of lista) {
    // Todos los ejes con el mismo sentido, para sumar sectores.
    const ref = sal.find((s) => s.hueco === c.hueco && Math.abs(s.r - c.r) < 0.01 + s.r * 1e-3 && Math.abs(punto(s.eje, c.eje)) > 0.99995 && alEje(s, c.c) < 0.01 + s.r * 1e-3 && solapa(s, c));
    if (!ref) { sal.push({ ...c, sectores: c.sectores.slice(), trozos: [c] }); continue; }
    const d = punto(c.c.map((x, k) => x - ref.c[k]), ref.eje); const l = (c.t1 - c.t0) / 2;
    ref.t0 = Math.min(ref.t0, d - l); ref.t1 = Math.max(ref.t1, d + l); ref.trozos.push(c);
  }
  return sal.map((s) => {
    const u = unidad(Math.abs(s.eje[2]) < 0.9 ? cruz(s.eje, [0, 0, 1]) : cruz(s.eje, [1, 0, 0]));
    const todos = new Uint8Array(72);
    for (const t of s.trozos) {
      const u2 = unidad(Math.abs(t.eje[2]) < 0.9 ? cruz(t.eje, [0, 0, 1]) : cruz(t.eje, [1, 0, 0])); const w2 = cruz(t.eje, u2); const w = cruz(s.eje, u);
      for (let k = 0; k < 72; k++) if (t.sectores[k]) { const g = (k + 0.5) * Math.PI / 36; const d = [0, 1, 2].map((e) => u2[e] * Math.cos(g) + w2[e] * Math.sin(g)); todos[((Math.floor(Math.atan2(punto(d, w), punto(d, u)) / (2 * Math.PI) * 72) % 72) + 72) % 72] = 1; }
    }
    return { c: s.c, eje: s.eje, r: s.r, t0: s.t0, t1: s.t1, hueco: s.hueco, vuelta: todos.reduce((x, y) => x + y, 0) / 72 };
  });
}
const alEje = (s, p) => { const d = p.map((x, k) => x - s.c[k]); const t = punto(d, s.eje); return Math.hypot(d[0] - t * s.eje[0], d[1] - t * s.eje[1], d[2] - t * s.eje[2]); };
const solapa = (s, c) => { const d = punto(c.c.map((x, k) => x - s.c[k]), s.eje); const l = (c.t1 - c.t0) / 2; return d - l < s.t1 + s.r * 0.5 && d + l > s.t0 - s.r * 0.5; };

export const punto = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cruz = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unidad = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/**
 * Parejas eje-agujero de dos piezas: `{ c, eje, r, holgura, largo }` si una entra en la otra y el
 * agujero la abraza más de media vuelta.
 */
export function ejesComunes(cilA, cilB) {
  const sal = [];
  for (const [ejes, huecos] of [[cilA, cilB], [cilB, cilA]]) for (const s of ejes) if (!s.hueco && s.vuelta > 0.3) for (const g of huecos) {
    if (!g.hueco || g.vuelta < 0.55) continue;
    const holgura = g.r - s.r;
    if (holgura < -0.06 - s.r * 0.01 || holgura > 0.62 + s.r * 0.03) continue;
    if (Math.abs(punto(s.eje, g.eje)) < 0.9998) continue;
    if (alEje(g, s.c) > 0.05 + Math.max(0, holgura)) continue;
    const d = punto(s.c.map((x, k) => x - g.c[k]), g.eje); const l = (s.t1 - s.t0) / 2;
    const bajo = Math.max(g.t0, d - l); const alto = Math.min(g.t1, d + l);
    const entra = alto - bajo; const minimo = Math.min(0.4, (g.t1 - g.t0) * 0.5);
    // Alineado, de la misma medida y pegado a la boca, pero sin entrar: casi seguro que debía.
    if (entra < minimo && (entra < -0.6 || holgura > 0.12 || Math.min(s.t1 - s.t0, g.t1 - g.t0) < 1)) continue;
    const corto = entra < minimo;
    // Más holgura solo si es una bisagra impresa: redonda del todo y metida de lado a lado.
    if (holgura > 0.35 + s.r * 0.08 && !(s.vuelta > 0.8 && g.vuelta > 0.9 && entra > 0.9 * (g.t1 - g.t0))) continue;
    sal.push({ c: g.c.map((x, k) => x + g.eje[k] * (bajo + alto) / 2), eje: g.eje, r: s.r, holgura, largo: Math.max(entra, 0.5), corto, entra: Math.max(0, entra) });
  }
  return sal;
}

// ---------------- Bolas ----------------

/** Bolas y cuencos: `[{ c, r, hueco, cubre }]`, con `cubre` la parte de la esfera que hay (0-1). */
export function bolas(forma, { minimo = 0.8 } = {}) {
  const { v, tri, n, area } = forma; const { a, b, t0, t1 } = forma.aristas; const nt = tri.length / 3;
  const vecinos = new Int32Array(tri.length).fill(-1); const cuantos = new Uint8Array(nt);
  for (let i = 0; i < a.length; i++) if (t1[i] >= 0) for (const [p, q] of [[t0[i], t1[i]], [t1[i], t0[i]]]) if (cuantos[p] < 3) vecinos[p * 3 + cuantos[p]++] = q;
  const P = (i) => [v[i * 3], v[i * 3 + 1], v[i * 3 + 2]];
  const usado = new Uint8Array(nt); const sal = [];
  const cosV = (p, q) => n[p * 3] * n[q * 3] + n[p * 3 + 1] * n[q * 3 + 1] + n[p * 3 + 2] * n[q * 3 + 2];
  for (let t = 0; t < nt; t++) {
    if (usado[t] || cuantos[t] < 3) continue;
    // Cuatro puntos que no están en un plano: los del triángulo y el de un vecino que ya se ha curvado.
    const vs = [vecinos[t * 3], vecinos[t * 3 + 1], vecinos[t * 3 + 2]];
    if (vs.some((q) => usado[q] || cosV(t, q) < 0.75)) continue;
    const curvos = vs.filter((q) => cosV(t, q) < 0.99995);
    if (curvos.length < 2) continue;
    const mios = [tri[t * 3], tri[t * 3 + 1], tri[t * 3 + 2]];
    const otro = [0, 1, 2].map((k) => tri[curvos[0] * 3 + k]).find((x) => !mios.includes(x));
    if (otro === undefined) continue;
    const e = esferaPor([...mios, otro].map(P));
    if (!e || e.r < minimo || e.r > forma.talla) continue;
    const tol = 0.004 + e.r * 8e-4;
    const cabe = (q) => { for (let k = 0; k < 3; k++) { const w = tri[q * 3 + k] * 3; if (Math.abs(Math.hypot(v[w] - e.c[0], v[w + 1] - e.c[1], v[w + 2] - e.c[2]) - e.r) > tol) return false; } return true; };
    if (!vs.every(cabe)) continue;
    const mio = new Set([t]); const cola = [t];
    while (cola.length) { const q = cola.pop(); for (let k = 0; k < 3; k++) { const o = vecinos[q * 3 + k]; if (o >= 0 && !mio.has(o) && !usado[o] && cabe(o)) { mio.add(o); cola.push(o); } } }
    if (mio.size < 12) continue;
    let s = 0; let fuera = 0;
    for (const q of mio) { usado[q] = 1; s += area[q]; const w = tri[q * 3] * 3; fuera += area[q] * ((v[w] - e.c[0]) * n[q * 3] + (v[w + 1] - e.c[1]) * n[q * 3 + 1] + (v[w + 2] - e.c[2]) * n[q * 3 + 2]); }
    const hueco = fuera < 0;
    const cubre = s / (4 * Math.PI * e.r * e.r);
    const ya = sal.find((x) => x.hueco === hueco && Math.abs(x.r - e.r) < 0.02 + e.r * 2e-3 && Math.hypot(...x.c.map((y, k) => y - e.c[k])) < 0.02 + e.r * 2e-3);
    if (ya) ya.cubre += cubre; else sal.push({ c: e.c, r: e.r, hueco, cubre });
  }
  return sal.filter((x) => x.cubre > 0.06);
}

function esferaPor([p, a, b, c]) {
  const A = [a, b, c].map((q) => q.map((x, k) => 2 * (x - p[k])));
  const y = [a, b, c].map((q) => punto(q, q) - punto(p, p));
  const det = punto(A[0], cruz(A[1], A[2]));
  const escala = Math.hypot(...A[0]) * Math.hypot(...A[1]) * Math.hypot(...A[2]);
  if (Math.abs(det) < escala * 1e-4) return null;
  const x = cruz(A[1], A[2]).map((q, k) => (q * y[0] + cruz(A[2], A[0])[k] * y[1] + cruz(A[0], A[1])[k] * y[2]) / det);
  return { c: x, r: Math.hypot(...x.map((q, k) => q - p[k])) };
}

/** Bola dentro de cuenco: `{ c, r, holgura }` si comparten centro. */
export function rotulas(bolasA, bolasB) {
  const sal = [];
  for (const [x, y] of [[bolasA, bolasB], [bolasB, bolasA]]) for (const s of x) if (!s.hueco && s.cubre > 0.25) for (const g of y) {
    const h = g.r - s.r;
    if (!g.hueco || h < -0.1 || h > 0.8 || Math.hypot(...s.c.map((q, k) => q - g.c[k])) > 0.1 + Math.max(0, h)) continue;
    sal.push({ c: g.c, r: s.r, holgura: h, cubre: g.cubre });
  }
  return sal;
}

// ---------------- Preparar una pieza ----------------

const GRUPO = 24; // puntos por racimo: se descartan de golpe los que están lejos

/** Todo lo que el mundo necesita de una pieza, en arreglos que se pueden mandar entre hilos. `caras`: tocar también con el centro de las caras. */
export function preparar(pos, { caras = false } = {}) {
  const malla = soldar(pos);
  if (malla.tri.length < 12) return null;
  const forma = new Forma(malla);
  let p = forma.puntos(); if (caras) { const q = enCaras(forma); const junto = new Float64Array(p.length + q.length); junto.set(p); junto.set(q, p.length); p = junto; }
  const n = p.length / 3;
  // Los puntos cercanos quedan juntos: orden de Morton sobre la caja.
  const clave = new Float64Array(n); const { caja } = forma;
  const lado = Math.max(caja[3] - caja[0], caja[4] - caja[1], caja[5] - caja[2]) || 1;
  for (let i = 0; i < n; i++) {
    let c = 0;
    const q = [0, 1, 2].map((k) => Math.min(1023, Math.floor((p[i * 3 + k] - caja[k]) / lado * 1023)));
    for (let bit = 9; bit >= 0; bit--) c = c * 8 + ((q[0] >> bit & 1) << 2 | (q[1] >> bit & 1) << 1 | (q[2] >> bit & 1));
    clave[i] = c;
  }
  const orden = Uint32Array.from({ length: n }, (_, i) => i).sort((x, y) => clave[x] - clave[y]);
  const puntos = new Float64Array(n * 3);
  orden.forEach((de, a) => { puntos[a * 3] = p[de * 3]; puntos[a * 3 + 1] = p[de * 3 + 1]; puntos[a * 3 + 2] = p[de * 3 + 2]; });
  const racimos = new Float64Array(Math.ceil(n / GRUPO) * 4);
  for (let g = 0; g * GRUPO < n; g++) {
    const fin = Math.min(n, (g + 1) * GRUPO); const c = cajaDe(puntos.subarray(g * GRUPO * 3, fin * 3));
    const m = [0, 1, 2].map((k) => (c[k] + c[k + 3]) / 2); let r = 0;
    for (let i = g * GRUPO; i < fin; i++) r = Math.max(r, Math.hypot(puntos[i * 3] - m[0], puntos[i * 3 + 1] - m[1], puntos[i * 3 + 2] - m[2]));
    racimos.set([...m, r], g * 4);
  }
  return { ...masas(malla), caja: [...caja], forma: { ...forma }, puntos, racimos, cilindros: cilindros(forma), bolas: bolas(forma) };
}

/** Puntos de otra pieza que quedan a menos de `cerca` de esta forma: `{ i, d }`. De paso deja hechos sus ladrillos. */
export function vecinos(forma, { puntos, racimos }, cerca = 0.6) {
  const { caja: c } = forma; const n = puntos.length / 3; const cual = []; const dist = [];
  for (let g = 0; g < racimos.length / 4; g++) {
    const x = racimos[g * 4]; const y = racimos[g * 4 + 1]; const z = racimos[g * 4 + 2]; const r = racimos[g * 4 + 3] + cerca;
    if (x < c[0] - r || y < c[1] - r || z < c[2] - r || x > c[3] + r || y > c[4] + r || z > c[5] + r) continue;
    if (forma.cota(x, y, z) > r) continue;
    for (let i = g * GRUPO, fin = Math.min(n, i + GRUPO); i < fin; i++) {
      const px = puntos[i * 3]; const py = puntos[i * 3 + 1]; const pz = puntos[i * 3 + 2];
      let d = forma.cota(px, py, pz); if (d >= cerca) continue;
      d = forma.exacta(px, py, pz, cerca * 1.5); if (d < cerca) { cual.push(i); dist.push(d); }
    }
  }
  return { i: Uint32Array.from(cual), d: Float32Array.from(dist) };
}
export const cajasCerca = (a, b, m) => ![0, 1, 2].some((k) => a[k] > b[k + 3] + m || b[k] > a[k + 3] + m);

/** Devuelve sus métodos a una forma que llegó de otro hilo. */
export function revivir(pieza) { pieza.forma = Object.assign(Object.create(Forma.prototype), pieza.forma); return pieza; }
export { GRUPO };
