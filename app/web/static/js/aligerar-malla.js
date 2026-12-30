// Forja — quitar de una pieza lo que no trabaja (ADR 0050), parte pura: la piel de un campo de
// material (surface nets). Sin DOM ni three.js: tests/web/aligerar-core.test.mjs.

/** Los 12 cantos de un cubo como parejas de esquinas (bit 0 = x, bit 1 = y, bit 2 = z). */
const CANTOS = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];

/**
 * Superficie donde un campo vale 0,5, con memoria reservada una vez para sacarla en cada cuadro.
 * `m` nodos por lado, `origen` del primero y `h` entre ellos.
 */
export class Piel {
  constructor({ m, origen, h }) {
    Object.assign(this, { m, origen, h });
    this.cual = new Int32Array(m[0] * m[1] * m[2]).fill(-1);
    this._reservar(1 << 14);
    this.tri = new Uint32Array(1 << 17);
  }

  _reservar(n) {
    const crecer = (v) => { const w = new Float32Array(n * 3); if (v) w.set(v); return w; };
    this.pos = crecer(this.pos); this.nor = crecer(this.nor); this.cabe = n;
  }

  /** `campo`: un valor por nodo. Devuelve `{ vertices, indices }`; los datos quedan en `pos`, `nor` y `tri`. */
  sacar(campo, nivel = 0.5) {
    const { m: [mx, my, mz], origen: O, h, cual } = this;
    const saltoY = mx; const saltoZ = mx * my;
    let v = 0; let t = 0;
    const F = new Float64Array(8);
    for (let z = 0; z < mz - 1; z++) for (let y = 0; y < my - 1; y++) for (let x = 0, g = y * saltoY + z * saltoZ; x < mx - 1; x++, g++) {
      const f0 = campo[g]; const f1 = campo[g + 1]; const f2 = campo[g + saltoY]; const f3 = campo[g + saltoY + 1];
      const f4 = campo[g + saltoZ]; const f5 = campo[g + saltoZ + 1]; const f6 = campo[g + saltoZ + saltoY]; const f7 = campo[g + saltoZ + saltoY + 1];
      const caso = (f0 > nivel) | (f1 > nivel) << 1 | (f2 > nivel) << 2 | (f3 > nivel) << 3 | (f4 > nivel) << 4 | (f5 > nivel) << 5 | (f6 > nivel) << 6 | (f7 > nivel) << 7;
      if (caso === 0 || caso === 255) { cual[g] = -1; continue; }
      F[0] = f0; F[1] = f1; F[2] = f2; F[3] = f3; F[4] = f4; F[5] = f5; F[6] = f6; F[7] = f7;
      let px = 0; let py = 0; let pz = 0; let c = 0;
      for (let k = 0; k < 12; k++) {
        const a = CANTOS[k][0]; const b = CANTOS[k][1];
        if ((caso >> a & 1) === (caso >> b & 1)) continue;
        const s = (nivel - F[a]) / (F[b] - F[a]);
        const ax = a & 1; const ay = a >> 1 & 1; const az = a >> 2;
        px += ax + s * ((b & 1) - ax); py += ay + s * ((b >> 1 & 1) - ay); pz += az + s * ((b >> 2) - az); c++;
      }
      px /= c; py /= c; pz /= c;
      if (v === this.cabe) this._reservar(this.cabe * 2);
      const o = v * 3;
      this.pos[o] = O[0] + (x + px) * h; this.pos[o + 1] = O[1] + (y + py) * h; this.pos[o + 2] = O[2] + (z + pz) * h;
      // Normal: hacia donde se acaba el material (gradiente del campo dentro del cubo).
      const qx = 1 - px; const qy = 1 - py; const qz = 1 - pz;
      const gx = ((f1 - f0) * qy + (f3 - f2) * py) * qz + ((f5 - f4) * qy + (f7 - f6) * py) * pz;
      const gy = ((f2 - f0) * qx + (f3 - f1) * px) * qz + ((f6 - f4) * qx + (f7 - f5) * px) * pz;
      const gz = ((f4 - f0) * qx + (f5 - f1) * px) * qy + ((f6 - f2) * qx + (f7 - f3) * px) * py;
      const l = -1 / (Math.sqrt(gx * gx + gy * gy + gz * gz) || 1);
      this.nor[o] = gx * l; this.nor[o + 1] = gy * l; this.nor[o + 2] = gz * l;
      cual[g] = v++;
      // Cada canto que cruza la superficie y sale de la esquina 0 cierra un cuadro con sus vecinos.
      if (t + 18 > this.tri.length) { const w = new Uint32Array(this.tri.length * 2); w.set(this.tri); this.tri = w; }
      const dentro = f0 > nivel;
      const cuadro = (a, b, c2, d) => { // en el sentido que mira hacia fuera
        const T = this.tri;
        if (dentro) { T[t] = a; T[t + 1] = b; T[t + 2] = c2; T[t + 3] = a; T[t + 4] = c2; T[t + 5] = d; }
        else { T[t] = a; T[t + 1] = c2; T[t + 2] = b; T[t + 3] = a; T[t + 4] = d; T[t + 5] = c2; }
        t += 6;
      };
      if (dentro !== f1 > nivel && y && z) cuadro(cual[g], cual[g - saltoY], cual[g - saltoY - saltoZ], cual[g - saltoZ]);
      if (dentro !== f2 > nivel && x && z) cuadro(cual[g], cual[g - saltoZ], cual[g - 1 - saltoZ], cual[g - 1]);
      if (dentro !== f4 > nivel && x && y) cuadro(cual[g], cual[g - 1], cual[g - 1 - saltoY], cual[g - saltoY]);
    }
    return { vertices: v, indices: t };
  }

  /** Malla suelta (9 números por triángulo), alisada sin que adelgace (Taubin). */
  malla(campo, { nivel = 0.5, pasadas = 6 } = {}) {
    const { vertices, indices } = this.sacar(campo, nivel);
    const P = Float64Array.from(this.pos.subarray(0, vertices * 3));
    const suma = new Float64Array(vertices * 3); const cuantos = new Uint16Array(vertices);
    for (let p = 0; p < pasadas * 2; p++) {
      suma.fill(0); cuantos.fill(0);
      for (let i = 0; i < indices; i += 3) for (let k = 0; k < 3; k++) {
        const a = this.tri[i + k]; const b = this.tri[i + (k + 1) % 3];
        for (let e = 0; e < 3; e++) { suma[a * 3 + e] += P[b * 3 + e]; suma[b * 3 + e] += P[a * 3 + e]; }
        cuantos[a]++; cuantos[b]++;
      }
      const w = p % 2 ? -0.53 : 0.5;
      for (let i = 0; i < vertices; i++) if (cuantos[i]) for (let e = 0; e < 3; e++) P[i * 3 + e] += w * (suma[i * 3 + e] / cuantos[i] - P[i * 3 + e]);
    }
    const salida = new Float32Array(indices * 3);
    for (let i = 0; i < indices; i++) for (let e = 0; e < 3; e++) salida[i * 3 + e] = P[this.tri[i] * 3 + e];
    return salida;
  }
}

/**
 * Del material de cada cubo a un campo en los nodos de una rejilla `extra` cubos más ancha por
 * cada lado. Fuera de la pieza se copia lo de dentro: quien recorta es la pieza de verdad.
 */
export function campoDe({ n, h, origen }, elementos, valores, extra = 2) {
  const N = n.map((v) => v + 2 * extra);
  const celda = new Float32Array(N[0] * N[1] * N[2]).fill(-1);
  const S = [1, N[0], N[0] * N[1]];
  let frente = [];
  elementos.forEach((e, i) => {
    const c = (e % n[0]) + extra + S[1] * (Math.floor(e / n[0]) % n[1] + extra) + S[2] * (Math.floor(e / (n[0] * n[1])) + extra);
    celda[c] = valores[i]; frente.push(c);
  });
  for (let vuelta = 0; vuelta < extra; vuelta++) {
    const nuevos = new Map();
    for (const c of frente) for (let k = 0; k < 3; k++) {
      const p = Math.floor(c / S[k]) % N[k];
      for (const [vale, d] of [[p > 0, c - S[k]], [p < N[k] - 1, c + S[k]]]) if (vale && celda[d] < 0) { const s = nuevos.get(d) ?? [0, 0]; s[0] += celda[c]; s[1]++; nuevos.set(d, s); }
    }
    for (const [c, [s, k]] of nuevos) celda[c] = s / k;
    frente = [...nuevos.keys()];
  }
  const m = N.map((v) => v + 1);
  const nodos = new Float32Array(m[0] * m[1] * m[2]);
  for (let z = 1, g; z < N[2]; z++) for (let y = 1; y < N[1]; y++) for (let x = 1; x < N[0]; x++) {
    g = x + m[0] * (y + m[1] * z);
    let s = 0; let k = 0;
    for (let e = 0; e < 8; e++) { const c = celda[x - (e & 1) + S[1] * (y - (e >> 1 & 1)) + S[2] * (z - (e >> 2))]; if (c >= 0) { s += c; k++; } }
    nodos[g] = k ? s / k : 0;
  }
  return { m, h, origen: origen.map((v) => v - extra * h), nodos };
}

/** El mismo campo con el doble de nodos, repartido para que la piel salga lisa. */
export function afinar({ m, h, origen, nodos }) {
  const M = m.map((v) => 2 * v - 1);
  let a = new Float32Array(M[0] * M[1] * M[2]);
  const S = [1, m[0], m[0] * m[1]];
  for (let z = 0, g = 0; z < M[2]; z++) for (let y = 0; y < M[1]; y++) for (let x = 0; x < M[0]; x++, g++) {
    const b = (x >> 1) + S[1] * (y >> 1) + S[2] * (z >> 1);
    let s = 0;
    for (let e = 0; e < 8; e++) s += nodos[b + (e & 1 ? x & 1 : 0) + (e & 2 ? (y & 1) * S[1] : 0) + (e & 4 ? (z & 1) * S[2] : 0)];
    a[g] = s / 8;
  }
  const T = [1, M[0], M[0] * M[1]];
  for (let k = 0; k < 3; k++) { // 1-2-1 en cada dirección
    const b = new Float32Array(a.length);
    for (let g = 0; g < a.length; g++) { const c = Math.floor(g / T[k]) % M[k]; b[g] = (a[g] * 2 + a[c ? g - T[k] : g] + a[c < M[k] - 1 ? g + T[k] : g]) / 4; }
    a = b;
  }
  return { m: M, h: h / 2, origen, nodos: a };
}

/** STL binario de una malla suelta. */
export function escribirStl(pos) {
  const n = pos.length / 9;
  const datos = new DataView(new ArrayBuffer(84 + n * 50));
  datos.setUint32(80, n, true);
  for (let t = 0, o = 84; t < n; t++, o += 50) {
    const p = pos.subarray(t * 9, t * 9 + 9);
    const u = [p[3] - p[0], p[4] - p[1], p[5] - p[2]]; const v = [p[6] - p[0], p[7] - p[1], p[8] - p[2]];
    const c = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...c) || 1;
    for (let k = 0; k < 3; k++) datos.setFloat32(o + k * 4, c[k] / l, true);
    for (let k = 0; k < 9; k++) datos.setFloat32(o + 12 + k * 4, p[k], true);
  }
  return datos.buffer;
}

/** Al revés: `[9 números por triángulo]` de un STL binario. */
export function leerStl(buffer) {
  const datos = new DataView(buffer);
  const n = datos.getUint32(80, true);
  const pos = new Float32Array(n * 9);
  for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) pos[t * 9 + k] = datos.getFloat32(84 + t * 50 + 12 + k * 4, true);
  return pos;
}
