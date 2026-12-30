// Forja — poner a prueba una pieza (ADR 0046), parte pura: qué cara se sujeta, por dónde se
// parte y cómo cae el trozo. Sin DOM ni three.js: tests/web/fem-core.test.mjs.

const punto = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cruz = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unitario = (a) => { const n = Math.hypot(...a) || 1; return a.map((v) => v / n); };

/** Módulo elástico ORIENTATIVO (MPa) de pieza impresa; las resistencias viven en resistencia-core. */
export const RIGIDEZ = { PLA: 2600, PETG: 1800, ABS: 1900, ASA: 1900, PA: 1400 };

// ---------------- Caras ----------------

function soldar(pos) {
  let lado = 1e-6;
  const min = [Infinity, Infinity, Infinity];
  for (let i = 0; i < pos.length; i++) if (pos[i] < min[i % 3]) min[i % 3] = pos[i];
  for (let i = 0; i < pos.length; i++) lado = Math.max(lado, pos[i] - min[i % 3]);
  const paso = lado * 2e-6;
  const n = pos.length / 3;
  const casillas = 1 << Math.ceil(Math.log2(n * 2 + 2));
  const tabla = new Int32Array(casillas).fill(-1);
  const claves = new Int32Array(n * 3);
  const id = new Int32Array(n);
  let c = 0;
  for (let i = 0; i < n; i++) {
    const x = Math.round((pos[i * 3] - min[0]) / paso); const y = Math.round((pos[i * 3 + 1] - min[1]) / paso); const z = Math.round((pos[i * 3 + 2] - min[2]) / paso);
    let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (casillas - 1);
    while (tabla[h] >= 0 && (claves[tabla[h] * 3] !== x || claves[tabla[h] * 3 + 1] !== y || claves[tabla[h] * 3 + 2] !== z)) h = (h + 1) & (casillas - 1);
    if (tabla[h] < 0) { tabla[h] = c; claves[c * 3] = x; claves[c * 3 + 1] = y; claves[c * 3 + 2] = z; c++; }
    id[i] = tabla[h];
  }
  return { id, total: c };
}

/**
 * Agrupa los triángulos en caras como las que ve una persona: un plano, o un cilindro entero.
 * Un redondeo no arrastra al plano vecino, porque sus tiras son mucho más pequeñas que él.
 * `{ grupo, normales, caras: [{ area, normal, plana }] }`.
 */
export function agruparCaras(pos) {
  const n = pos.length / 9;
  const { id, total } = soldar(pos);
  const nor = new Float32Array(n * 3);
  const area = new Float32Array(n);
  for (let t = 0; t < n; t++) {
    const o = t * 9;
    const v = cruz([pos[o + 3] - pos[o], pos[o + 4] - pos[o + 1], pos[o + 5] - pos[o + 2]], [pos[o + 6] - pos[o], pos[o + 7] - pos[o + 1], pos[o + 8] - pos[o + 2]]);
    const l = Math.hypot(...v);
    area[t] = l / 2;
    if (l) for (let k = 0; k < 3; k++) nor[t * 3 + k] = v[k] / l;
  }
  const vecinas = [];
  const arista = new Map();
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) {
    const a = id[t * 3 + k]; const b = id[t * 3 + (k + 1) % 3];
    if (a === b) continue;
    const clave = Math.min(a, b) * total + Math.max(a, b);
    const otra = arista.get(clave);
    if (otra === undefined) arista.set(clave, t); else vecinas.push(otra, t);
  }
  const padre = Int32Array.from({ length: n }, (_, i) => i);
  const raiz = (a) => { while (padre[a] !== a) { padre[a] = padre[padre[a]]; a = padre[a]; } return a; };
  const cos = (a, b) => nor[a * 3] * nor[b * 3] + nor[a * 3 + 1] * nor[b * 3 + 1] + nor[a * 3 + 2] * nor[b * 3 + 2];
  const unir = (vale) => { for (let i = 0; i < vecinas.length; i += 2) if (vale(vecinas[i], vecinas[i + 1])) padre[raiz(vecinas[i])] = raiz(vecinas[i + 1]); };
  const sumar = () => { const s = new Float64Array(n); for (let t = 0; t < n; t++) s[raiz(t)] += area[t]; return s; };
  unir((a, b) => !area[a] || !area[b] || cos(a, b) > 0.99995);
  const plano = Int32Array.from({ length: n }, (_, t) => raiz(t));
  const tira = sumar();
  unir((a, b) => { const A = tira[plano[a]]; const B = tira[plano[b]]; return cos(a, b) > 0.91 && A < 6 * B && B < 6 * A; });

  const numero = new Map();
  const grupo = new Int32Array(n);
  const caras = [];
  for (let t = 0; t < n; t++) {
    const r = raiz(t);
    if (!numero.has(r)) { numero.set(r, caras.length); caras.push({ area: 0, normal: [0, 0, 0] }); }
    const g = grupo[t] = numero.get(r);
    caras[g].area += area[t];
    for (let k = 0; k < 3; k++) caras[g].normal[k] += nor[t * 3 + k] * area[t];
  }
  for (const c of caras) { const l = Math.hypot(...c.normal); c.plana = l > 0.999 * c.area; c.normal = c.normal.map((v) => v / (l || 1)); }
  // Normal suave dentro de cada cara, viva en las aristas.
  const suma = new Map();
  const clave = (t, k) => id[t * 3 + k] * caras.length + grupo[t];
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) {
    const c = clave(t, k);
    let s = suma.get(c);
    if (!s) { s = [0, 0, 0]; suma.set(c, s); }
    for (let e = 0; e < 3; e++) s[e] += nor[t * 3 + e] * area[t];
  }
  const normales = new Float32Array(pos.length);
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) normales.set(unitario(suma.get(clave(t, k))), t * 9 + k * 3);
  return { grupo, normales, caras };
}

/** La cara plana, con toda la pieza a un lado, que más palanca deja: por ahí se atornilla. */
export function elegirSujecion(pos, { grupo, caras }) {
  const primero = new Map();
  for (let t = 0; t < grupo.length; t++) if (!primero.has(grupo[t])) primero.set(grupo[t], t * 9);
  const orden = caras.map((c, i) => i).filter((i) => caras[i].plana).sort((a, b) => caras[b].area - caras[a].area).slice(0, 60);
  let mejor = null;
  for (const i of orden) {
    const { normal, area } = caras[i];
    const o = primero.get(i);
    const d = pos[o] * normal[0] + pos[o + 1] * normal[1] + pos[o + 2] * normal[2];
    let lejos = 0;
    let fuera = 0;
    for (let p = 0; p < pos.length; p += 3) {
      const s = pos[p] * normal[0] + pos[p + 1] * normal[1] + pos[p + 2] * normal[2] - d;
      if (s < lejos) lejos = s; else if (s > fuera) fuera = s;
    }
    const nota = -lejos * Math.sqrt(area) * (fuera > -lejos * 0.02 ? 0.25 : 1) * (normal[2] < -0.9 ? 1.1 : 1);
    if (!mejor || nota > mejor.nota) mejor = { cara: i, nota, normal, d, palanca: -lejos };
  }
  return mejor ?? { cara: caras.reduce((m, c, i) => (c.area > caras[m].area ? i : m), 0), normal: [0, 0, -1], d: 0, palanca: 0 };
}

/** De dónde tirar para enseñarlo: la punta más alejada de la sujeción, en su centro. */
export function elegirAgarre(pos, { normal }) {
  let lejos = Infinity;
  let cerca = -Infinity;
  for (let p = 0; p < pos.length; p += 3) { const s = punto([pos[p], pos[p + 1], pos[p + 2]], normal); lejos = Math.min(lejos, s); cerca = Math.max(cerca, s); }
  const c = [0, 0, 0];
  const punta = [];
  for (let p = 0; p < pos.length; p += 3) {
    const v = [pos[p], pos[p + 1], pos[p + 2]];
    if (punto(v, normal) < lejos + (cerca - lejos) * 0.04) { punta.push(v); for (let k = 0; k < 3; k++) c[k] += v[k]; }
  }
  for (let k = 0; k < 3; k++) c[k] /= punta.length;
  // El punto de la punta más cerca de su centro: de una esquina se tira torcido.
  let mejor = null;
  const probar = (v) => { const d = Math.hypot(v[0] - c[0], v[1] - c[1], v[2] - c[2]); if (!mejor || d < mejor.d) mejor = { d, v }; };
  punta.forEach(probar);
  for (let t = 0; t < pos.length; t += 9) {
    const v = [0, 3, 6].map((k) => [pos[t + k], pos[t + k + 1], pos[t + k + 2]]);
    if (v.some((q) => punto(q, normal) >= lejos + (cerca - lejos) * 0.04)) continue;
    const u = v[1].map((q, k) => q - v[0][k]); const w = v[2].map((q, k) => q - v[0][k]); const p = c.map((q, k) => q - v[0][k]);
    const uu = punto(u, u); const uw = punto(u, w); const ww = punto(w, w); const pu = punto(p, u); const pw = punto(p, w);
    const det = uu * ww - uw * uw;
    if (det <= 0) continue;
    const s = (ww * pu - uw * pw) / det; const r = (uu * pw - uw * pu) / det;
    if (s >= 0 && r >= 0 && s + r <= 1) probar(v[0].map((q, k) => q + s * u[k] + r * w[k]));
    else for (const [i, j] of [[0, 1], [1, 2], [2, 0]]) {
      const e = v[j].map((q, k) => q - v[i][k]);
      const f = Math.min(1, Math.max(0, punto(c.map((q, k) => q - v[i][k]), e) / (punto(e, e) || 1)));
      probar(v[i].map((q, k) => q + f * e[k]));
    }
  }
  return mejor.v;
}

/**
 * Parte los triángulos hasta que ninguna arista pase de `lado`, para que las caras planas se
 * puedan curvar. Solo decide la arista, así que las caras vecinas siguen casando.
 */
export function teselar(pos, normales, grupo, lado) {
  let cabe = 1 << 16;
  let P = new Float32Array(cabe * 9);
  let N = new Float32Array(cabe * 9);
  let G = new Float32Array(cabe * 3);
  let n = 0;
  const pila = [];
  const tope = lado * lado;
  for (let t = 0; t < grupo.length; t++) {
    pila.push([...pos.subarray(t * 9, t * 9 + 9), ...normales.subarray(t * 9, t * 9 + 9)]);
    while (pila.length) {
      const T = pila.pop();
      let peor = -1;
      let largo = tope;
      for (let k = 0; k < 3; k++) {
        const a = k * 3; const b = ((k + 1) % 3) * 3;
        const l = (T[a] - T[b]) ** 2 + (T[a + 1] - T[b + 1]) ** 2 + (T[a + 2] - T[b + 2]) ** 2;
        if (l > largo) { largo = l; peor = k; }
      }
      if (peor < 0) {
        if (n === cabe) {
          cabe *= 2;
          const crecer = (v, c) => { const w = new Float32Array(cabe * c); w.set(v); return w; };
          P = crecer(P, 9); N = crecer(N, 9); G = crecer(G, 3);
        }
        for (let k = 0; k < 9; k++) { P[n * 9 + k] = T[k]; N[n * 9 + k] = T[9 + k]; }
        G[n * 3] = G[n * 3 + 1] = G[n * 3 + 2] = grupo[t];
        n++;
        continue;
      }
      const a = peor * 3; const b = ((peor + 1) % 3) * 3;
      const m = [0, 1, 2].map((k) => (T[a + k] + T[b + k]) / 2);
      const q = unitario([0, 1, 2].map((k) => T[9 + a + k] + T[9 + b + k]));
      const uno = T.slice(); const dos = T.slice();
      for (let k = 0; k < 3; k++) { uno[b + k] = m[k]; uno[9 + b + k] = q[k]; dos[a + k] = m[k]; dos[9 + a + k] = q[k]; }
      pila.push(uno, dos);
    }
  }
  return { pos: P.slice(0, n * 9), normales: N.slice(0, n * 9), grupo: G.slice(0, n * 3) };
}

// ---------------- Rotura ----------------

/** Por qué cede un punto con tensión `s` (xx yy zz xy yz zx): entre capas o por el hilo, y la normal de la grieta. */
export function grieta(s, eje, { hilo, capas }) {
  const [xx, yy, zz, xy, yz, zx] = s;
  const t = [xx * eje[0] + xy * eje[1] + zx * eje[2], xy * eje[0] + yy * eje[1] + yz * eje[2], zx * eje[0] + yz * eje[1] + zz * eje[2]];
  const normal = punto(t, eje);
  const corte2 = Math.max(0, punto(t, t) - normal * normal);
  const pegado = Math.sqrt(Math.max(0, normal) ** 2 + corte2 * 1.8) / capas;
  const vm = Math.sqrt(0.5 * ((xx - yy) ** 2 + (yy - zz) ** 2 + (zz - xx) ** 2) + 3 * (xy * xy + yz * yz + zx * zx)) / hilo;
  if (pegado >= vm) return { entreCapas: true, normal: eje.slice() };
  // Dirección principal que más manda (la de mayor módulo), por potencias.
  let v = unitario([1, 0.7, 0.4]);
  for (let i = 0; i < 80; i++) {
    const w = [xx * v[0] + xy * v[1] + zx * v[2], xy * v[0] + yy * v[1] + yz * v[2], zx * v[0] + yz * v[1] + zz * v[2]];
    const u = [xx * w[0] + xy * w[1] + zx * w[2], xy * w[0] + yy * w[1] + yz * w[2], zx * w[0] + yz * w[1] + zz * w[2]];
    if (!Math.hypot(...u)) break;
    v = unitario(u);
  }
  return { entreCapas: false, normal: v };
}

/**
 * Parte los cubos de `pieza` por el plano (`p`, `n`): el trozo suelto es lo que queda unido a
 * la mano (`agarre`) y no a la sujeción. `lado` es una textura por nodos (255 = trozo suelto).
 */
export function partir(pieza, agarre, p, n) {
  const { rejilla: { h, origen, n: [nx, ny, nz], rho }, elementos, fijos, niveles } = pieza;
  const guia = niveles[0];
  const centro = (e) => [origen[0] + (e % nx + 0.5) * h, origen[1] + (Math.floor(e / nx) % ny + 0.5) * h, origen[2] + (Math.floor(e / (nx * ny)) + 0.5) * h];
  const signo = new Int8Array(rho.length);
  let salida = -1;
  let cerca = Infinity;
  for (const e of elementos) {
    const c = centro(e);
    signo[e] = punto([c[0] - p[0], c[1] - p[1], c[2] - p[2]], n) >= 0 ? 1 : -1;
    const d = Math.hypot(c[0] - agarre[0], c[1] - agarre[1], c[2] - agarre[2]);
    if (d < cerca) { cerca = d; salida = e; }
  }
  const vecinos = (e) => {
    const x = e % nx; const y = Math.floor(e / nx) % ny; const z = Math.floor(e / (nx * ny));
    return [x > 0 ? e - 1 : -1, x < nx - 1 ? e + 1 : -1, y > 0 ? e - nx : -1, y < ny - 1 ? e + nx : -1, z > 0 ? e - nx * ny : -1, z < nz - 1 ? e + nx * ny : -1];
  };
  const suelto = new Uint8Array(rho.length);
  let seccion = 0; // cubos que cruza el corte
  const pila = [salida];
  const lista = [];
  suelto[salida] = 1;
  while (pila.length) {
    const e = pila.pop();
    lista.push(e);
    if (guia.nodosDe(e).some((g) => fijos[g])) return { separa: false };
    for (const v of vecinos(e)) {
      if (v < 0 || !signo[v]) continue;
      if (signo[v] !== signo[salida]) seccion++;
      else if (!suelto[v]) { suelto[v] = 1; pila.push(v); }
    }
  }
  if (lista.length === elementos.length) return { separa: false };
  // Etiqueta por nodos, ensanchada al otro lado del plano: el corte fino lo da el plano.
  const [mx, my, mz] = [nx + 1, ny + 1, nz + 1];
  const lado = new Uint8Array(mx * my * mz);
  let capa = lista.slice();
  const visto = suelto.slice();
  for (let vuelta = 0; vuelta < 3; vuelta++) {
    for (const e of capa) for (const g of guia.nodosDe(e)) lado[g] = 255;
    const nueva = [];
    for (const e of capa) for (const v of vecinos(e)) if (v >= 0 && !visto[v] && signo[v] !== signo[salida]) { visto[v] = 1; nueva.push(v); }
    capa = nueva;
  }
  // Los cubos vacíos junto al trozo también son suyos: la superficie pasa por ellos.
  const orla = lado.slice();
  for (let g = 0; g < lado.length; g++) {
    if (orla[g] || pieza.esNodo[g]) continue;
    const x = g % mx; const y = Math.floor(g / mx) % my; const z = Math.floor(g / (mx * my));
    if ((x && orla[g - 1]) || (x < mx - 1 && orla[g + 1]) || (y && orla[g - mx]) || (y < my - 1 && orla[g + mx]) || (z && orla[g - mx * my]) || (z < mz - 1 && orla[g + mx * my])) lado[g] = 255;
  }
  let masa = 0;
  const c = [0, 0, 0];
  for (const e of lista) { const q = centro(e); masa += rho[e]; for (let k = 0; k < 3; k++) c[k] += q[k] * rho[e]; }
  for (let k = 0; k < 3; k++) c[k] /= masa;
  let giro2 = 0; // radio de giro al cuadrado, medio
  const extremos = Array.from({ length: 80 }, (_, i) => { const y = 1 - 2 * (i + 0.5) / 80; const r = Math.sqrt(1 - y * y); const a = i * 2.399963; return { d: [Math.cos(a) * r, y, Math.sin(a) * r], v: -Infinity, q: null }; });
  for (const e of lista) {
    const q = centro(e).map((v, k) => v - c[k]);
    giro2 += rho[e] * punto(q, q) * 2 / 3;
    for (const x of extremos) { const v = punto(q, x.d); if (v > x.v) { x.v = v; x.q = q.map((w, k) => w + Math.sign(x.d[k]) * h * 0.5); } }
  }
  const puntos = [...new Map(extremos.map((x) => [x.q.map((v) => v.toFixed(2)).join(), x.q])).values()];
  return { separa: true, seccion, lado, signo: signo[salida], centro: c, fraccion: masa / elementos.reduce((s, e) => s + rho[e], 0), giro2: giro2 / masa, puntos };
}

/**
 * Parte la pieza por donde cede. La grieta nace en `p` con la normal calculada; si ese plano no
 * llega a separar la mano de la sujeción, se busca el que menos se aparte y menos corte.
 */
export function romper(pieza, agarre, p, normal) {
  const primero = partir(pieza, agarre, p, normal);
  if (primero.separa) return { ...primero, normal };
  let mejor = null;
  for (let i = 0; i < 48; i++) {
    const z = (i + 0.5) / 48; const r = Math.sqrt(1 - z * z); const a = i * 2.399963;
    const n = [Math.cos(a) * r, Math.sin(a) * r, z];
    const corte = partir(pieza, agarre, p, n);
    if (!corte.separa) continue;
    const nota = corte.seccion * (1.6 - Math.abs(punto(n, normal)));
    if (!mejor || nota < mejor.nota) mejor = { ...corte, normal: n, nota };
  }
  return mejor ?? primero;
}

/** El trozo que cae: sólido rígido con rebote y rozamiento contra el suelo. */
export class Trozo {
  constructor({ centro, giro2, puntos }, suelo, talla) {
    this.p = centro.slice(); this.q = [0, 0, 0, 1];
    this.v = [0, 0, 0]; this.w = [0, 0, 0];
    this.puntos = puntos; this.suelo = suelo; this.k = giro2; // inercia por unidad de masa
    this.g = 2 * talla / 0.4 ** 2; // la caída se lee igual en una pieza de 20 mm que en una de 300
    this.quieto = false;
    this.calma = 0;
  }

  girar(v) {
    const [x, y, z, w] = this.q;
    const t = cruz([x, y, z], v).map((c) => c * 2);
    const u = cruz([x, y, z], t);
    return v.map((c, k) => c + w * t[k] + u[k]);
  }

  empujar(r, J) {
    for (let k = 0; k < 3; k++) this.v[k] += J[k];
    const m = cruz(r, J);
    for (let k = 0; k < 3; k++) this.w[k] += m[k] / this.k;
  }

  paso(dt) {
    if (this.quieto) return;
    const pasos = Math.max(1, Math.ceil(dt / 0.003));
    const s = dt / pasos;
    for (let i = 0; i < pasos; i++) {
      this.v[2] -= this.g * s;
      for (let k = 0; k < 3; k++) this.p[k] += this.v[k] * s;
      const [x, y, z, w] = this.q;
      const [a, b, c] = this.w.map((v) => v * s / 2);
      const q = [x + a * w + b * z - c * y, y + b * w + c * x - a * z, z + c * w + a * y - b * x, w - a * x - b * y - c * z];
      const l = Math.hypot(...q);
      this.q = q.map((v) => v / l);
      let hundido = 0;
      const rs = this.puntos.map((v) => this.girar(v));
      let toca = false;
      for (const r of rs) {
        const prof = this.suelo - (this.p[2] + r[2]);
        if (prof <= 0) continue;
        toca = true;
        hundido = Math.max(hundido, prof);
        const vp = cruz(this.w, r).map((v, k) => v + this.v[k]);
        if (vp[2] >= 0) continue;
        const masaZ = 1 / (1 + (r[0] * r[0] + r[1] * r[1]) / this.k);
        const rebote = vp[2] < -this.g * 0.05 ? 0.28 : 0;
        const jz = -(1 + rebote) * vp[2] * masaZ;
        const t = Math.hypot(vp[0], vp[1]);
        const jt = t > 1e-9 ? Math.min(0.45 * jz, t * masaZ * 0.5) / t : 0;
        this.empujar(r, [-vp[0] * jt, -vp[1] * jt, jz]);
      }
      this.p[2] += hundido * 0.6;
      if (toca) { const f = Math.exp(-s * 6); for (let k = 0; k < 3; k++) { this.w[k] *= f; if (k < 2) this.v[k] *= f; } }
      const energia = punto(this.v, this.v) + this.k * punto(this.w, this.w);
      this.calma = toca && energia < (this.g * 0.02) ** 2 ? this.calma + s : 0;
      if (this.calma > 0.35) { this.quieto = true; return; }
    }
  }
}

/** Número redondo cercano, para rotular la exageración. */
export function redondo(v) {
  const base = 10 ** Math.floor(Math.log10(v));
  return base * [1, 1.5, 2, 3, 5, 7, 10].reduce((m, x) => (Math.abs(x - v / base) < Math.abs(m - v / base) ? x : m));
}

/** `N` newton en kilos (o toneladas), con las cifras que tienen sentido. */
export function textoKilos(N) {
  const kg = N / 9.80665;
  if (!Number.isFinite(kg)) return "…";
  if (kg >= 1000) return `${(kg / 1000).toLocaleString("es", { maximumFractionDigits: 1 })} t`;
  if (kg < 1) return `${Math.round(kg * 1000 / 5) * 5} g`;
  return `${kg.toLocaleString("es", { maximumFractionDigits: kg < 10 ? 1 : 0 })} kg`;
}
