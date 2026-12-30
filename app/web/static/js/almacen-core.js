// Forja — el almacén (ADR 0048), parte pura: aligera las mallas para las baldas, decide cómo se
// apoya cada pieza, y ordena y busca documentos. Sin DOM ni three.js: tests/web/almacen-core.test.mjs.

/** Triángulos por pieza en la balda: se ve a unos 200 px, no hace falta más. */
export const TOPE = 36_000;
const REJILLAS = [220, 170, 130, 100, 76, 58];

/** Vértices y normales de un STL binario, con la pieza de cada triángulo. */
export function leerSTL(buffer, piezas = null) {
  const vista = new DataView(buffer);
  const total = Math.min(vista.getUint32(80, true), Math.floor((buffer.byteLength - 84) / 50));
  const posiciones = new Float32Array(total * 9);
  for (let t = 0; t < total; t++) {
    const o = 84 + t * 50 + 12;
    for (let k = 0; k < 9; k++) posiciones[t * 9 + k] = vista.getFloat32(o + k * 4, true);
  }
  const pieza = new Uint16Array(total);
  (piezas ?? []).forEach(({ rangos }, i) => { for (const [primero, n] of rangos) pieza.fill(i, primero, primero + n); });
  return { posiciones, pieza };
}

export function cajaDe(posiciones) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < posiciones.length; i++) {
    const v = posiciones[i];
    if (v < min[i % 3]) min[i % 3] = v;
    if (v > max[i % 3]) max[i % 3] = v;
  }
  return { min, max };
}

/** Tabla de enteros a índices consecutivos (varias veces más rápida que un Map). */
class Tabla {
  constructor(capacidad) {
    let n = 1024;
    while (n < capacidad * 2) n *= 2;
    this.mascara = n - 1;
    this.claves = new Float64Array(n).fill(-1);
    this.valores = new Uint32Array(n);
    this.total = 0;
  }

  indice(clave) {
    let h = Math.imul(clave % 4294967296 | 0, 0x9e3779b1) ^ Math.imul(clave / 4294967296 | 0, 0x85ebca6b);
    h = (h ^ (h >>> 15)) & this.mascara;
    while (this.claves[h] !== -1) {
      if (this.claves[h] === clave) return this.valores[h];
      h = (h + 1) & this.mascara;
    }
    this.claves[h] = clave;
    this.valores[h] = this.total;
    return this.total++;
  }
}

/**
 * Junta los vértices que caen en el mismo cubo de una rejilla y tira los triángulos que se quedan
 * en nada. Los vértices no se comparten entre piezas ni entre caras que miran a lados distintos:
 * así las aristas siguen vivas. Devuelve una malla indexada `{ posiciones, normales, pieza, indices }`.
 */
export function aligerar({ posiciones, pieza }, caja = cajaDe(posiciones), tope = TOPE) {
  const total = posiciones.length / 9;
  const lado = Math.max(...caja.max.map((v, i) => v - caja.min[i]), 1e-6);
  let salida = null;
  for (const n of REJILLAS) {
    salida = agrupar(posiciones, pieza, total, caja, lado / n, n + 2);
    if (salida.indices.length / 3 <= tope) break;
  }
  return salida;
}

function agrupar(posiciones, pieza, total, caja, paso, n) {
  const cubos = new Tabla(total);
  const esquinas = new Tabla(total);
  const suma = []; // por cubo: x, y, z, cuenta
  const cubo = [];
  const normal = [];
  const de = [];
  const indices = [];
  const tri = [0, 0, 0];
  for (let t = 0; t < total; t++) {
    const o = t * 9;
    const ux = posiciones[o + 3] - posiciones[o]; const uy = posiciones[o + 4] - posiciones[o + 1]; const uz = posiciones[o + 5] - posiciones[o + 2];
    const vx = posiciones[o + 6] - posiciones[o]; const vy = posiciones[o + 7] - posiciones[o + 1]; const vz = posiciones[o + 8] - posiciones[o + 2];
    const nx = uy * vz - uz * vy; const ny = uz * vx - ux * vz; const nz = ux * vy - uy * vx;
    const ax = Math.abs(nx); const ay = Math.abs(ny); const az = Math.abs(nz);
    if (ax + ay + az === 0) continue;
    const lado = ax >= ay && ax >= az ? (nx > 0 ? 0 : 1) : ay >= az ? (ny > 0 ? 2 : 3) : (nz > 0 ? 4 : 5);
    for (let v = 0; v < 3; v++) {
      const p = o + v * 3;
      const c = cubos.indice(Math.floor((posiciones[p] - caja.min[0]) / paso)
        + n * (Math.floor((posiciones[p + 1] - caja.min[1]) / paso) + n * Math.floor((posiciones[p + 2] - caja.min[2]) / paso)));
      if (c * 4 === suma.length) suma.push(0, 0, 0, 0);
      suma[c * 4] += posiciones[p]; suma[c * 4 + 1] += posiciones[p + 1]; suma[c * 4 + 2] += posiciones[p + 2]; suma[c * 4 + 3]++;
      tri[v] = c;
    }
    if (tri[0] === tri[1] || tri[1] === tri[2] || tri[0] === tri[2]) continue;
    for (let v = 0; v < 3; v++) {
      const e = esquinas.indice((tri[v] * 6 + lado) * 65536 + pieza[t]);
      if (e === cubo.length) { cubo.push(tri[v]); de.push(pieza[t]); normal.push(0, 0, 0); }
      normal[e * 3] += nx; normal[e * 3 + 1] += ny; normal[e * 3 + 2] += nz;
      indices.push(e);
    }
  }
  const salida = {
    posiciones: new Float32Array(cubo.length * 3), normales: new Int8Array(cubo.length * 3),
    pieza: Uint16Array.from(de), indices: Uint32Array.from(indices),
  };
  for (let e = 0; e < cubo.length; e++) {
    const c = cubo[e] * 4;
    const l = Math.hypot(normal[e * 3], normal[e * 3 + 1], normal[e * 3 + 2]) || 1;
    for (let k = 0; k < 3; k++) {
      salida.posiciones[e * 3 + k] = suma[c + k] / suma[c + 3];
      salida.normales[e * 3 + k] = Math.round(normal[e * 3 + k] / l * 127);
    }
  }
  return salida;
}

/**
 * Cómo se apoya una pieza en la balda. Casi todas, de pie como se modelaron; una lámina tumbada
 * se vería de canto, así que se recuesta contra la pared. Devuelve qué eje va arriba y cuál mira
 * al frente, cuánto se gira y se recuesta (radianes) y lo que ocupa a lo ancho y a lo alto.
 */
export function postura(tam) {
  const [x, y, z] = tam;
  const orden = [0, 1, 2].sort((a, b) => tam[a] - tam[b]);
  const lamina = tam[orden[0]] < 0.17 * tam[orden[1]];
  let arriba = 2; let frente = 1; let giro = 0.62; let recostada = 0;
  if (lamina && orden[0] === 2) { frente = 2; arriba = 1; giro = 0.3; recostada = 0.24; }
  else if (lamina) { frente = orden[0]; giro = 0.42; }
  const lateral = 3 - arriba - frente;
  const ancho = tam[lateral] * Math.cos(giro) + tam[frente] * Math.sin(giro);
  const alto = tam[arriba] * Math.cos(recostada) + tam[frente] * Math.sin(recostada);
  return { arriba, frente, lateral, giro, recostada, ancho: Math.max(ancho, 1e-6), alto: Math.max(alto, 1e-6), radio: Math.hypot(x, y, z) / 2 };
}

/** Aleaciones de la Forja, en el orden de los tokens CSS que les dan color. */
export const ALEACIONES = ["acero", "laton", "cobre", "pavonado", "bronce", "cardenillo", "plata"];
const PISTAS = [
  [/blanc|marfil|cristal|vidrio|plata/, "plata"], [/negr|carbon|neumat|goma|caucho|asiento|rueda/, "pavonado"],
  [/copa|hoja|planta|cesped|jardin/, "cardenillo"], [/tronco|madera|tablero|casa|puerta|mesa/, "bronce"],
  [/laton|oro|dorad|corona|engran/, "laton"], [/cobre|cable|bobin/, "cobre"], [/tornill|tuerca|eje|varilla|acero/, "acero"],
];

/** Metal de una pieza sin filamento asignado: por lo que dice su nombre o, si no, uno fijo por nombre. */
export function aleacionDe(nombre) {
  const n = String(nombre).toLowerCase();
  const pista = PISTAS.find(([patron]) => patron.test(n));
  if (pista) return pista[1];
  // «vertebra_1» y «vertebra_2» son la misma clase de pieza: la numeración no cuenta.
  let h = 2166136261;
  for (const c of n.replace(/[_\s-]*[a-h]?\d+$/u, "")) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return ALEACIONES[((h ^ (h >>> 13)) >>> 0) % 5];
}

const llano = (s) => String(s).toLocaleLowerCase("es").normalize("NFD").replace(/\p{M}/gu, "").replace(/[_\-.]+/g, " ");

/** ¿Encaja `doc` con lo escrito? Mira el nombre y también las piezas que lleva dentro. */
export function encaja(doc, texto, piezas = []) {
  const palabras = llano(texto).split(/\s+/).filter(Boolean);
  if (!palabras.length) return { si: true, dentro: null };
  const nombre = llano(doc.nombre);
  if (palabras.every((p) => nombre.includes(p))) return { si: true, dentro: null };
  const dentro = piezas.find((n) => palabras.every((p) => llano(n).includes(p) || nombre.includes(p)));
  return { si: Boolean(dentro), dentro: dentro ?? null };
}

export const ORDENES = { reciente: "Lo último", nombre: "Por nombre", tamano: "Por tamaño" };

export function ordenar(documentos, orden, tamanoDe = () => 0) {
  const fecha = (d) => Date.parse(d.papelera ?? d.actualizado) || 0;
  const nombre = (a, b) => String(a.nombre ?? "").localeCompare(String(b.nombre ?? ""), "es", { numeric: true });
  const por = {
    reciente: (a, b) => fecha(b) - fecha(a) || nombre(a, b),
    nombre,
    tamano: (a, b) => tamanoDe(b) - tamanoDe(a) || nombre(a, b),
  }[orden];
  return [...documentos].sort(por);
}

/** «hace 3 días», «ayer», «hace un momento». */
export function haceCuanto(fecha, ahora = Date.now()) {
  const minutos = (ahora - Date.parse(fecha)) / 60000;
  if (!Number.isFinite(minutos)) return "";
  if (minutos < 2) return "hace un momento";
  if (minutos < 60) return `hace ${Math.round(minutos)} min`;
  const horas = minutos / 60;
  if (horas < 24) return `hace ${Math.round(horas)} h`;
  const dias = Math.round(horas / 24);
  if (dias === 1) return "ayer";
  if (dias < 31) return `hace ${dias} días`;
  const meses = Math.round(dias / 30.4);
  if (meses < 12) return meses <= 1 ? "hace un mes" : `hace ${meses} meses`;
  const anos = Math.round(dias / 365);
  return anos <= 1 ? "hace un año" : `hace ${anos} años`;
}

/** Medidas para leer de un vistazo: mm, cm o m según el tamaño. */
export function medidasDe(tam) {
  const mayor = Math.max(...tam);
  const [divisor, unidad, decimales] = mayor >= 1000 ? [1000, "m", 2] : mayor >= 200 ? [10, "cm", 1] : [1, "mm", mayor < 20 ? 1 : 0];
  return `${tam.map((v) => (v / divisor).toLocaleString("es", { maximumFractionDigits: decimales })).join(" × ")} ${unidad}`;
}

/** Nombre sin extensión ni subrayados. */
export const nombreLimpio = (nombre) => String(nombre ?? "").replace(/\.(step|stp|stl)$/i, "").replace(/_+/g, " ").trim() || "Sin nombre";
