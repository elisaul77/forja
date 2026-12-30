// Forja — simulación de impresión (ADR 0045), parte pura: cómo se tumba cada pieza, cómo
// se reparten en el plato, qué contorno tiene cada capa y por dónde pasa la boquilla.
// Sin DOM ni three.js: tests/web/impresion-core.test.mjs.
// Mallas: Float32Array con 9 números por triángulo, en mm, Z arriba.

export const PLA_G_MM3 = 0.00124;
const COS45 = Math.SQRT1_2;
/** Trazo de 0,42 mm con boquilla de 0,4: lo habitual en los laminadores. */
export const anchoTrazo = (boquilla) => boquilla * 1.05;

// ---------------- Orientación ----------------

/** Matriz 3×3 (por filas) que lleva el vector unitario `d` a mirar hacia abajo. */
export function haciaAbajo(d) {
  const [x, y, z] = d;
  if (z < -0.999999) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  if (z > 0.999999) return [1, 0, 0, 0, -1, 0, 0, 0, -1];
  // Rodrigues entre d y (0,0,-1): eje v = d × abajo, coseno c = -z.
  const vx = -y; const vy = x; const c = -z; const k = 1 / (1 + c);
  return [c + vx * vx * k, vx * vy * k, vy, vx * vy * k, c + vy * vy * k, -vx, -vy, vx, c];
}

export function girarZ(m, angulo) {
  const c = Math.cos(angulo); const s = Math.sin(angulo);
  return [
    c * m[0] - s * m[3], c * m[1] - s * m[4], c * m[2] - s * m[5],
    s * m[0] + c * m[3], s * m[1] + c * m[4], s * m[2] + c * m[5], m[6], m[7], m[8],
  ];
}

export function transformar(pos, m, mover = [0, 0, 0], destino = new Float32Array(pos.length), desde = 0) {
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i]; const y = pos[i + 1]; const z = pos[i + 2];
    destino[desde + i] = m[0] * x + m[1] * y + m[2] * z + mover[0];
    destino[desde + i + 1] = m[3] * x + m[4] * y + m[5] * z + mover[1];
    destino[desde + i + 2] = m[6] * x + m[7] * y + m[8] * z + mover[2];
  }
  return destino;
}

export function cajaDe(pos) {
  const c = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) {
    const v = pos[i + k];
    if (v < c[k]) c[k] = v;
    if (v > c[k + 3]) c[k + 3] = v;
  }
  return c;
}

/** Normal y área de cada triángulo: `[nx, ny, nz, area]` seguidos. */
function carasDe(pos) {
  const n = Math.floor(pos.length / 9);
  const salida = new Float32Array(n * 4);
  for (let t = 0, i = 0; t < n; t++, i += 9) {
    const ax = pos[i + 3] - pos[i]; const ay = pos[i + 4] - pos[i + 1]; const az = pos[i + 5] - pos[i + 2];
    const bx = pos[i + 6] - pos[i]; const by = pos[i + 7] - pos[i + 1]; const bz = pos[i + 8] - pos[i + 2];
    const x = ay * bz - az * by; const y = az * bx - ax * bz; const z = ax * by - ay * bx;
    const l = Math.hypot(x, y, z);
    if (l > 1e-12) { salida[t * 4] = x / l; salida[t * 4 + 1] = y / l; salida[t * 4 + 2] = z / l; salida[t * 4 + 3] = l / 2; }
  }
  return salida;
}

/** Apoyo en el plato y voladizo de más de 45° (mm²) si `d` mira hacia abajo. */
function evaluarApoyo(pos, caras, d) {
  let fondo = -Infinity;
  let tope = Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    const h = pos[i] * d[0] + pos[i + 1] * d[1] + pos[i + 2] * d[2];
    if (h > fondo) fondo = h;
    if (h < tope) tope = h;
  }
  let apoyo = 0;
  let voladizo = 0;
  for (let t = 0, i = 0; t < caras.length; t += 4, i += 9) {
    const baja = caras[t] * d[0] + caras[t + 1] * d[1] + caras[t + 2] * d[2];
    if (baja <= COS45 + 0.01) continue;
    const h = (pos[i] + pos[i + 3] + pos[i + 6]) / 3 * d[0] + (pos[i + 1] + pos[i + 4] + pos[i + 7]) / 3 * d[1]
      + (pos[i + 2] + pos[i + 5] + pos[i + 8]) / 3 * d[2];
    if (fondo - h < 0.05) apoyo += caras[t + 3] * baja;
    else voladizo += caras[t + 3] * baja;
  }
  return { apoyo, voladizo, alto: fondo - tope };
}

/**
 * Cómo tumbar una pieza: prueba las seis caras del cubo y las caras planas más grandes.
 * Prefiere poco voladizo y buen apoyo. Si ya se apoya bien hace falta mucha ventaja para
 * girarla: quien la modeló suele haberla dejado en su postura (y una rosca de pie no cuelga).
 * Devuelve `{ abajo, apoyo, voladizo }`.
 */
export function orientar(pos) {
  const caras = carasDe(pos);
  const planas = new Map();
  let total = 0;
  for (let t = 0; t < caras.length; t += 4) {
    const area = caras[t + 3];
    total += area;
    const clave = `${Math.round(caras[t] * 40)},${Math.round(caras[t + 1] * 40)},${Math.round(caras[t + 2] * 40)}`;
    const g = planas.get(clave);
    if (!g) planas.set(clave, [area, caras[t], caras[t + 1], caras[t + 2]]);
    else g[0] += area;
  }
  const candidatas = [[0, 0, -1], [0, 0, 1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0],
    ...[...planas.values()].sort((a, b) => b[0] - a[0]).slice(0, 8).filter((g) => g[0] > total * 0.03).map((g) => g.slice(1))];
  let mejor = null;
  candidatas.forEach((abajo, i) => {
    const e = evaluarApoyo(pos, caras, abajo);
    const coste = e.voladizo - 2.5 * Math.min(e.apoyo, total * 0.25) + (e.apoyo < total * 0.004 ? total * 0.25 : 0)
      + e.alto * Math.sqrt(total) * 0.02;
    if (!mejor || coste < mejor.coste - (mejor.i === 0 && mejor.apoyo > total * 0.015 ? total * 0.25 : 1e-6)) mejor = { ...e, abajo, coste, i };
  });
  return { abajo: mejor.abajo, apoyo: mejor.apoyo, voladizo: mejor.voladizo };
}

/** Giro en el plato que deja la huella más compacta; 0 si apenas se gana. */
export function giroCompacto(pos) {
  const salto = Math.max(1, Math.floor(pos.length / 3 / 4000)) * 3;
  const huella = (a) => {
    const c = Math.cos(a); const s = Math.sin(a);
    let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
    for (let i = 0; i < pos.length; i += salto) {
      const x = c * pos[i] - s * pos[i + 1]; const y = s * pos[i] + c * pos[i + 1];
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    return (x1 - x0) * (y1 - y0);
  };
  let mejor = 0;
  let area = huella(0) * 0.92;
  for (let g = 5; g < 90; g += 5) {
    const a = g * Math.PI / 180;
    const h = huella(a);
    if (h < area) { area = h; mejor = a; }
  }
  return mejor;
}

// ---------------- Reparto en platos ----------------

/**
 * Reparte rectángulos `[ancho, fondo]` en platos (MaxRects). Cada salida es
 * `{ plato, x, y, girado, cabe }` con la esquina en coordenadas del plato.
 * Lo que no cabe en ninguno va solo, centrado en el suyo.
 */
export function repartir(rects, ancho, fondo, hueco = 4) {
  const platos = [];
  const salida = new Array(rects.length);
  const orden = rects.map((_, i) => i).sort((a, b) => Math.max(...rects[b]) - Math.max(...rects[a]) || rects[b][0] * rects[b][1] - rects[a][0] * rects[a][1]);
  const colocar = (libres, w, h) => {
    let mejor = null;
    for (const [x, y, lw, lh] of libres) {
      for (const [a, b, girado] of [[w, h, false], [h, w, true]]) {
        if (a > lw + 1e-6 || b > lh + 1e-6) continue;
        const nota = Math.min(lw - a, lh - b);
        if (!mejor || nota < mejor.nota - 1e-6) mejor = { x, y, w: a, h: b, girado, nota };
      }
    }
    return mejor;
  };
  const ocupar = (libres, r) => {
    const nuevos = [];
    for (const l of libres) {
      const [x, y, w, h] = l;
      if (r.x >= x + w || r.x + r.w <= x || r.y >= y + h || r.y + r.h <= y) { nuevos.push(l); continue; }
      if (r.x > x) nuevos.push([x, y, r.x - x, h]);
      if (r.x + r.w < x + w) nuevos.push([r.x + r.w, y, x + w - r.x - r.w, h]);
      if (r.y > y) nuevos.push([x, y, w, r.y - y]);
      if (r.y + r.h < y + h) nuevos.push([x, r.y + r.h, w, y + h - r.y - r.h]);
    }
    return nuevos.filter((a, i) => !nuevos.some((b, j) => i !== j && b[0] <= a[0] && b[1] <= a[1]
      && b[0] + b[2] >= a[0] + a[2] && b[1] + b[3] >= a[1] + a[3] && (j < i || a.some((v, k) => v !== b[k]))));
  };
  for (const i of orden) {
    const [w, h] = rects[i];
    if (!((w <= ancho && h <= fondo) || (h <= ancho && w <= fondo))) {
      platos.push({ libres: [], puestos: [] });
      salida[i] = { plato: platos.length - 1, x: (ancho - w) / 2, y: (fondo - h) / 2, girado: false, cabe: false };
      continue;
    }
    let puesto = null;
    let p = 0;
    for (; p < platos.length && !puesto; p++) puesto = colocar(platos[p].libres, w + hueco, h + hueco);
    if (puesto) p--;
    else {
      platos.push({ libres: [[0, 0, ancho + hueco, fondo + hueco]], puestos: [] });
      p = platos.length - 1;
      puesto = colocar(platos[p].libres, w + hueco, h + hueco);
    }
    platos[p].libres = ocupar(platos[p].libres, puesto);
    platos[p].puestos.push([i, puesto]);
    salida[i] = { plato: p, x: puesto.x, y: puesto.y, girado: puesto.girado, cabe: true };
  }
  // Cada plato se centra: se llena desde una esquina.
  for (const { puestos } of platos) {
    if (!puestos.length) continue;
    const dx = (ancho + hueco - Math.max(...puestos.map(([, r]) => r.x + r.w))) / 2;
    const dy = (fondo + hueco - Math.max(...puestos.map(([, r]) => r.y + r.h))) / 2;
    for (const [i] of puestos) { salida[i].x += dx; salida[i].y += dy; }
  }
  return { lugares: salida, platos: platos.length };
}

// ---------------- Laminado ----------------

const CUBETAS = 384;

/** Corta una malla por cualquier altura sin recorrerla entera cada vez. */
export class Laminador {
  constructor(pos) {
    this.pos = pos;
    const n = Math.floor(pos.length / 9);
    let base = Infinity;
    let cima = -Infinity;
    for (let i = 2; i < pos.length; i += 3) { if (pos[i] < base) base = pos[i]; if (pos[i] > cima) cima = pos[i]; }
    this.base = n ? base : 0;
    this.cima = n ? cima : 0;
    this.escala = CUBETAS / Math.max(this.cima - this.base, 1e-6);
    const cubeta = (z) => Math.min(CUBETAS - 1, Math.max(0, Math.floor((z - this.base) * this.escala)));
    const inicio = new Uint32Array(CUBETAS + 1);
    const rangos = new Uint16Array(n * 2);
    for (let t = 0; t < n; t++) {
      const a = pos[t * 9 + 2]; const b = pos[t * 9 + 5]; const c = pos[t * 9 + 8];
      const lo = cubeta(Math.min(a, b, c)); const hi = cubeta(Math.max(a, b, c));
      rangos[t * 2] = lo; rangos[t * 2 + 1] = hi;
      if (a === b && b === c) { rangos[t * 2] = 1; rangos[t * 2 + 1] = 0; continue; } // horizontal: nunca se corta
      for (let k = lo; k <= hi; k++) inicio[k + 1]++;
    }
    for (let k = 0; k < CUBETAS; k++) inicio[k + 1] += inicio[k];
    const lista = new Uint32Array(inicio[CUBETAS]);
    const cursor = inicio.slice();
    for (let t = 0; t < n; t++) for (let k = rangos[t * 2]; k <= rangos[t * 2 + 1]; k++) lista[cursor[k]++] = t;
    this.inicio = inicio;
    this.lista = lista;
    this.cubeta = cubeta;
  }

  /** Segmentos `[x0, y0, x1, y1, …]` del corte, con el material siempre a la izquierda. */
  cortar(z) {
    const { pos, inicio, lista } = this;
    const salida = [];
    if (z < this.base || z >= this.cima) return salida;
    const k = this.cubeta(z);
    const px = [0, 0, 0]; const py = [0, 0, 0];
    for (let q = inicio[k]; q < inicio[k + 1]; q++) {
      const i = lista[q] * 9;
      const s0 = pos[i + 2] >= z; const s1 = pos[i + 5] >= z; const s2 = pos[i + 8] >= z;
      if (s0 === s1 && s1 === s2) continue;
      let c = 0;
      for (let e = 0; e < 3; e++) {
        let a = i + e * 3; let b = i + ((e + 1) % 3) * 3;
        if ((pos[a + 2] >= z) === (pos[b + 2] >= z)) continue;
        // Mismo orden en los dos triángulos que comparten la arista: el punto sale idéntico.
        if (pos[a + 2] > pos[b + 2]) { const w = a; a = b; b = w; }
        const f = (z - pos[a + 2]) / (pos[b + 2] - pos[a + 2]);
        px[c] = pos[a] + (pos[b] - pos[a]) * f; py[c] = pos[a + 1] + (pos[b + 1] - pos[a + 1]) * f; c++;
      }
      if (px[0] === px[1] && py[0] === py[1]) continue;
      const ux = pos[i + 3] - pos[i]; const uy = pos[i + 4] - pos[i + 1]; const uz = pos[i + 5] - pos[i + 2];
      const vx = pos[i + 6] - pos[i]; const vy = pos[i + 7] - pos[i + 1]; const vz = pos[i + 8] - pos[i + 2];
      const nx = uy * vz - uz * vy; const ny = uz * vx - ux * vz;
      // Dirección con el material a la izquierda: Z × normal = (-ny, nx).
      if ((px[1] - px[0]) * -ny + (py[1] - py[0]) * nx >= 0) salida.push(px[0], py[0], px[1], py[1]);
      else salida.push(px[1], py[1], px[0], py[0]);
    }
    return salida;
  }
}

const clavePunto = (x, y) => (Math.round(x * 1000) + 5e7) * 1e8 + Math.round(y * 1000) + 5e7;

/** Une los segmentos en contornos `{ puntos: [x, y, …], cerrado }`. */
export function encadenar(segs) {
  const n = segs.length / 4;
  const salidas = new Map();
  const siguiente = new Int32Array(n).fill(-1); // lista enlazada de segmentos con el mismo origen
  for (let s = n - 1; s >= 0; s--) {
    const c = clavePunto(segs[s * 4], segs[s * 4 + 1]);
    siguiente[s] = salidas.get(c) ?? -1;
    salidas.set(c, s);
  }
  const usado = new Uint8Array(n);
  const contornos = [];
  for (let s = 0; s < n; s++) {
    if (usado[s]) continue;
    const inicio = clavePunto(segs[s * 4], segs[s * 4 + 1]);
    const puntos = [segs[s * 4], segs[s * 4 + 1]];
    let actual = s;
    let cerrado = false;
    for (;;) {
      usado[actual] = 1;
      const x = segs[actual * 4 + 2]; const y = segs[actual * 4 + 3];
      const c = clavePunto(x, y);
      if (c === inicio) { cerrado = true; break; }
      puntos.push(x, y);
      let q = salidas.get(c) ?? -1;
      while (q >= 0 && usado[q]) q = siguiente[q];
      if (q < 0) break;
      actual = q;
    }
    if (puntos.length >= 4) contornos.push({ puntos: simplificar(puntos), cerrado });
  }
  return contornos;
}

/** Quita puntos que no se apartan 0,01 mm de la recta entre sus vecinos. */
function simplificar(p) {
  if (p.length < 8) return p;
  const s = [p[0], p[1]];
  for (let i = 2; i < p.length - 2; i += 2) {
    const ax = s[s.length - 2]; const ay = s[s.length - 1];
    const dx = p[i + 2] - ax; const dy = p[i + 3] - ay;
    const l = Math.hypot(dx, dy);
    if (l < 1e-9 || Math.abs((p[i] - ax) * dy - (p[i + 1] - ay) * dx) / l > 0.01) s.push(p[i], p[i + 1]);
  }
  s.push(p[p.length - 2], p[p.length - 1]);
  return s;
}

/** Contorno desplazado `d` mm hacia el material (izquierda), con ingletes acotados. */
export function desplazar({ puntos: p, cerrado }, d) {
  const n = p.length / 2;
  const salida = new Array(p.length);
  const normal = (i, j) => {
    const dx = p[j * 2] - p[i * 2]; const dy = p[j * 2 + 1] - p[i * 2 + 1];
    const l = Math.hypot(dx, dy) || 1;
    return [-dy / l, dx / l];
  };
  for (let i = 0; i < n; i++) {
    const previo = i > 0 ? i - 1 : cerrado ? n - 1 : 0;
    const sig = i < n - 1 ? i + 1 : cerrado ? 0 : n - 1;
    const a = previo === i ? normal(i, sig) : normal(previo, i);
    const b = sig === i ? a : normal(i, sig);
    let mx = a[0] + b[0]; let my = a[1] + b[1];
    const l2 = mx * mx + my * my;
    if (l2 < 1e-6) { mx = a[0]; my = a[1]; } else { const f = Math.min(2 / l2, 1.4); mx *= f; my *= f; }
    salida[i * 2] = p[i * 2] + mx * d; salida[i * 2 + 1] = p[i * 2 + 1] + my * d;
  }
  return { puntos: salida, cerrado };
}

/** Área con signo y perímetro de un contorno. */
export function medirContorno({ puntos: p }) {
  let area = 0;
  let largo = 0;
  for (let i = 0; i < p.length; i += 2) {
    const j = (i + 2) % p.length;
    area += p[i] * p[j + 1] - p[j] * p[i + 1];
    largo += Math.hypot(p[j] - p[i], p[j + 1] - p[i + 1]);
  }
  return { area: area / 2, largo };
}

/**
 * Tramos con material a lo largo de rectas paralelas (`angulo`, separadas `paso`):
 * Map índice -> [x0, x1, …]. Cuenta vueltas, así que sólidos solapados se funden.
 */
export function tramos(segs, angulo, paso) {
  const c = Math.cos(angulo); const s = Math.sin(angulo);
  const cruces = new Map();
  for (let i = 0; i < segs.length; i += 4) {
    const x0 = c * segs[i] + s * segs[i + 1]; const y0 = -s * segs[i] + c * segs[i + 1];
    const x1 = c * segs[i + 2] + s * segs[i + 3]; const y1 = -s * segs[i + 2] + c * segs[i + 3];
    if (y0 === y1) continue;
    const signo = y1 > y0 ? 1 : -1;
    const lo = Math.min(y0, y1); const hi = Math.max(y0, y1);
    for (let k = Math.ceil(lo / paso); k * paso < hi; k++) {
      const x = x0 + (x1 - x0) * ((k * paso - y0) / (y1 - y0));
      const l = cruces.get(k);
      if (l) l.push([x, signo]); else cruces.set(k, [[x, signo]]);
    }
  }
  const salida = new Map();
  for (const [k, l] of cruces) {
    l.sort((a, b) => a[0] - b[0]);
    const t = [];
    let vueltas = 0;
    for (const [x, signo] of l) {
      const antes = vueltas;
      vueltas += signo;
      if (antes === 0) t.push(x);
      else if (vueltas === 0) { if (x - t[t.length - 1] < 1e-6) t.pop(); else t.push(x); }
    }
    if (vueltas === 0 && t.length) salida.set(k, t); // malla abierta: esa recta no es fiable
  }
  return salida;
}

/** Tramos de `a` que no están en `b`. */
export function restarTramos(a, b) {
  if (!b?.length) return a;
  const salida = [];
  let j = 0;
  for (let i = 0; i < a.length; i += 2) {
    let x = a[i];
    const fin = a[i + 1];
    while (j < b.length && b[j + 1] <= x) j += 2;
    for (let q = j; q < b.length && b[q] < fin && x < fin; q += 2) {
      if (b[q] > x) salida.push(x, b[q]);
      x = Math.max(x, b[q + 1]);
    }
    if (x < fin) salida.push(x, fin);
  }
  return salida;
}

export function cruzarTramos(a, b) {
  const salida = [];
  for (let i = 0, j = 0; i < a.length && j < (b?.length ?? 0);) {
    const x = Math.max(a[i], b[j]); const y = Math.min(a[i + 1], b[j + 1]);
    if (y > x) salida.push(x, y);
    if (a[i + 1] < b[j + 1]) i += 2; else j += 2;
  }
  return salida;
}

export const PARED = 0;
export const RELLENO = 1;
export const MACIZO = 2;
const CAPAS_MACIZAS = 4;

/**
 * Recorrido de la boquilla en la capa `n` (0 = la primera): paredes, relleno en rejilla y
 * macizo donde faltan pocas capas para el aire. `{ segs, tipos, largo: acumulado }`.
 */
export function recorridoCapa(laminador, n, { alto, ancho, densidad = 0.15, paredes = 2 }) {
  const z = laminador.base + (n + 0.5) * alto;
  const segs = laminador.cortar(z);
  const puntos = [];
  const tipos = [];
  if (!segs.length) return { segs: new Float32Array(0), tipos: new Uint8Array(0), largo: new Float32Array(1) };
  const trazo = (x0, y0, x1, y1, tipo) => { puntos.push(x0, y0, x1, y1); tipos.push(tipo); };

  let pendientes = encadenar(segs);
  let x = 0;
  let y = 0;
  while (pendientes.length) {
    // La boquilla va al contorno más cercano; con muchos no compensa buscarlo.
    let k = 0;
    if (pendientes.length < 400) {
      let mejor = Infinity;
      pendientes.forEach((c, i) => { const d = (c.puntos[0] - x) ** 2 + (c.puntos[1] - y) ** 2; if (d < mejor) { mejor = d; k = i; } });
    }
    const contorno = pendientes[k];
    if (pendientes.length < 400) pendientes.splice(k, 1); else { pendientes = pendientes.slice(1); }
    const { area, largo } = medirContorno(contorno);
    for (let w = paredes - 1; w >= 0; w--) {
      if (w && contorno.cerrado && area > 0 && area < largo * ancho * (w + 0.5)) continue; // pared más fina que dos trazos
      const { puntos: p, cerrado } = desplazar(contorno, ancho * (w + 0.5));
      for (let i = 0; i + 3 < p.length; i += 2) trazo(p[i], p[i + 1], p[i + 2], p[i + 3], PARED);
      if (cerrado) trazo(p[p.length - 2], p[p.length - 1], p[0], p[1], PARED);
      x = p[0]; y = p[1];
    }
  }

  const margen = ancho * (paredes - 0.1);
  const barrer = (angulo, paso, tipo, filtro) => {
    const c = Math.cos(angulo); const s = Math.sin(angulo);
    const rectas = tramos(segs, angulo, paso);
    let vuelta = false;
    for (const k of [...rectas.keys()].sort((a, b) => a - b)) {
      let t = rectas.get(k).slice();
      for (let i = 0; i < t.length; i += 2) { t[i] += margen; t[i + 1] -= margen; }
      t = filtro ? filtro(t, k) : t;
      const yy = k * paso;
      const pares = [];
      for (let i = 0; i < t.length; i += 2) if (t[i + 1] - t[i] > ancho) pares.push([t[i], t[i + 1]]);
      if (vuelta) pares.reverse();
      for (const [a, b] of pares) {
        const [p, q] = vuelta ? [b, a] : [a, b];
        trazo(c * p - s * yy, s * p + c * yy, c * q - s * yy, s * q + c * yy, tipo);
      }
      if (pares.length) vuelta = !vuelta;
    }
  };
  const angulo = n % 2 ? -Math.PI / 4 : Math.PI / 4;
  const arriba = laminador.cortar(z + CAPAS_MACIZAS * alto);
  const abajo = n < CAPAS_MACIZAS ? [] : laminador.cortar(z - CAPAS_MACIZAS * alto);
  if (!arriba.length || !abajo.length) barrer(angulo, ancho, MACIZO);
  else {
    const ta = tramos(arriba, angulo, ancho);
    const tb = tramos(abajo, angulo, ancho);
    const dentro = (k) => cruzarTramos(ta.get(k) ?? [], tb.get(k) ?? []);
    barrer(angulo, ancho, MACIZO, (t, k) => restarTramos(t.filter((_, i) => t[i | 1] > t[i & ~1]), dentro(k)));
    const paso = 2 * ancho / densidad;
    barrer(Math.PI / 4, paso, RELLENO);
    barrer(-Math.PI / 4, paso, RELLENO);
  }

  const largo = new Float32Array(tipos.length + 1);
  for (let i = 0; i < tipos.length; i++) {
    largo[i + 1] = largo[i] + Math.hypot(puntos[i * 4 + 2] - puntos[i * 4], puntos[i * 4 + 3] - puntos[i * 4 + 1]);
  }
  return { segs: new Float32Array(puntos), tipos: new Uint8Array(tipos), largo };
}

/** Punto del recorrido tras `s` mm de trazo: `{ x, y, indice }`. */
export function puntoEn({ segs, largo }, s) {
  const n = largo.length - 1;
  if (n < 1) return null;
  let a = 0;
  let b = n - 1;
  while (a < b) { const m = (a + b + 1) >> 1; if (largo[m] <= s) a = m; else b = m - 1; }
  const tramo = largo[a + 1] - largo[a];
  const f = tramo > 0 ? Math.min(1, Math.max(0, (s - largo[a]) / tramo)) : 1;
  return { x: segs[a * 4] + (segs[a * 4 + 2] - segs[a * 4]) * f, y: segs[a * 4 + 1] + (segs[a * 4 + 3] - segs[a * 4 + 1]) * f, indice: a };
}

export const numeroCapas = (laminador, alto) => Math.max(1, Math.round((laminador.cima - laminador.base) / alto));

/** Longitud por tipo de trazo de una capa. */
export function resumirRecorrido({ tipos, largo }) {
  const mm = [0, 0, 0];
  for (let i = 0; i < tipos.length; i++) mm[tipos[i]] += largo[i + 1] - largo[i];
  return { mm, trazos: tipos.length };
}

/** «3 h 05 min», «42 min». */
export function textoDuracion(segundos) {
  const minutos = Math.max(1, Math.round(segundos / 60));
  const h = Math.floor(minutos / 60);
  return h ? `${h} h ${String(minutos % 60).padStart(2, "0")} min` : `${minutos} min`;
}

// ---------------- Tiempo y material ----------------

// Ajustado con 23 trabajos de OrcaSlicer para una Ender-3 V3 SE (capa 0,2, PLA y PETG):
// error medio del 12 %. No cuenta soportes, falda ni calentamiento.
const SEGUNDOS_CAPA = 4.5;
const MM_S_PARED = 40;
const MM_S_RELLENO = 200;
/** El cordón tiene los cantos redondos: ocupa algo menos que su rectángulo. */
const LLENADO = 0.93;

export function costeCapa({ mm }, { alto, ancho }) {
  const total = mm[PARED] + mm[RELLENO] + mm[MACIZO];
  if (!total) return { segundos: 0, gramos: 0 };
  return {
    segundos: SEGUNDOS_CAPA + mm[PARED] / MM_S_PARED + (mm[RELLENO] + mm[MACIZO]) / MM_S_RELLENO,
    gramos: total * alto * ancho * LLENADO * PLA_G_MM3,
  };
}

/** Coste acumulado tras cada capa a partir de unas capas de muestra `[capa, {segundos, gramos}]`. */
export function acumular(muestras, capas) {
  const segundos = new Float64Array(capas + 1);
  const gramos = new Float64Array(capas + 1);
  let m = 0;
  for (let n = 0; n < capas; n++) {
    while (m < muestras.length - 2 && muestras[m + 1][0] <= n) m++;
    const [a, ca] = muestras[m];
    const [b, cb] = muestras[Math.min(m + 1, muestras.length - 1)];
    const f = b > a ? Math.min(1, Math.max(0, (n - a) / (b - a))) : 0;
    segundos[n + 1] = segundos[n] + ca.segundos + (cb.segundos - ca.segundos) * f;
    gramos[n + 1] = gramos[n] + ca.gramos + (cb.gramos - ca.gramos) * f;
  }
  return { segundos, gramos };
}

/** Capas que conviene muestrear: las macizas de los extremos y otras repartidas. */
export function capasDeMuestra(capas, cuantas = 36) {
  const s = new Set([0, CAPAS_MACIZAS - 1, CAPAS_MACIZAS, capas - CAPAS_MACIZAS - 1, capas - CAPAS_MACIZAS, capas - 1]);
  for (let i = 0; i <= cuantas; i++) s.add(Math.round(i * (capas - 1) / cuantas));
  return [...s].filter((n) => n >= 0 && n < capas).sort((a, b) => a - b);
}

/**
 * Guion del modo rápido: grupos de capas con su duración. La primera capa se ve
 * despacio y luego coge ritmo. `[{ capa, grupo, dura }]`.
 */
export function guionRapido(capas, segundos = 24) {
  const grupo = Math.max(1, Math.ceil(capas / 72));
  const pasos = [];
  for (let n = 0; n < capas; n += n ? grupo : 1) pasos.push({ capa: n, grupo: n ? Math.min(grupo, capas - n) : 1, dura: 0 });
  const normal = Math.min(0.8, Math.max(0.3, segundos / pasos.length));
  pasos.forEach((p, i) => { p.dura = normal * ([9, 4.5, 2.5, 1.6][i] ?? 1); });
  return pasos;
}
