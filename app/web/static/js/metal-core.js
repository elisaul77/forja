// Forja — metal vivo (ADR 0044), parte pura: qué triángulos y qué piezas son nuevos
// entre dos mallas, y cómo contarlo. Sin DOM ni three.js: tests/web/metal-core.test.mjs.

/** Por encima de esto no se compara: el aviso visual no justifica la espera. */
export const MAX_TRIANGULOS = 1_500_000;
/** Redondeo de las coordenadas (1/200 mm): absorbe el ruido del STL en coma flotante. */
const REJILLA = 200;

/** Huella de 32 bits por triángulo. No depende del orden de sus tres vértices. */
export function huellas(posiciones) {
  const total = Math.floor(posiciones.length / 9);
  const salida = new Uint32Array(total);
  for (let t = 0, i = 0; t < total; t++) {
    let suma = 0;
    for (let v = 0; v < 3; v++, i += 3) {
      let h = Math.imul(Math.round(posiciones[i] * REJILLA), 73856093)
        ^ Math.imul(Math.round(posiciones[i + 1] * REJILLA), 19349663)
        ^ Math.imul(Math.round(posiciones[i + 2] * REJILLA), 83492791);
      h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
      h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
      suma = (suma + (h ^ (h >>> 15))) | 0;
    }
    salida[t] = suma >>> 0;
  }
  return salida;
}

function contiene(ordenadas, valor) {
  let a = 0;
  let b = ordenadas.length - 1;
  while (a <= b) {
    const m = (a + b) >> 1;
    if (ordenadas[m] === valor) return true;
    if (ordenadas[m] < valor) a = m + 1; else b = m - 1;
  }
  return false;
}

/**
 * Triángulos de `ahora` que no estaban en `antes`: `{ marca: Uint8Array, nuevos, total }`.
 * `null` si no se puede comparar (sin malla anterior o demasiado grande).
 */
export function triangulosNuevos(antes, ahora) {
  if (!antes?.length || !ahora?.length) return null;
  if (Math.max(antes.length, ahora.length) / 9 > MAX_TRIANGULOS) return null;
  const previas = huellas(antes).sort();
  const actuales = huellas(ahora);
  const marca = new Uint8Array(actuales.length);
  let nuevos = 0;
  for (let t = 0; t < actuales.length; t++) {
    if (!contiene(previas, actuales[t])) { marca[t] = 1; nuevos++; }
  }
  return { marca, nuevos, total: actuales.length };
}

/** Piezas `{nombre, rangos}` con algún triángulo nuevo, de la que más cambió a la que menos. */
export function piezasTocadas(piezas, marca) {
  const salida = [];
  for (const { nombre, rangos } of piezas) {
    let nuevos = 0;
    for (const [primero, cuantos] of rangos) {
      for (let t = primero; t < primero + cuantos; t++) nuevos += marca[t];
    }
    if (nuevos) salida.push({ nombre, nuevos });
  }
  return salida.sort((a, b) => b.nuevos - a.nuevos).map((p) => p.nombre);
}

function enumerar(nombres, maximo = 2) {
  const vistos = nombres.slice(0, maximo).join(", ");
  const resto = nombres.length - maximo;
  return resto > 0 ? `${vistos} y ${resto} más` : vistos;
}

/** Frase corta del cambio, o "" si no hay nada que contar. */
export function textoCambio({ antes = [], ahora = [], tocadas = [], nuevos = 0 }) {
  const previas = new Set(antes);
  const vigentes = new Set(ahora);
  const anadidas = tocadas.filter((n) => !previas.has(n));
  const cambiadas = tocadas.filter((n) => previas.has(n));
  const quitadas = antes.filter((n) => !vigentes.has(n));
  const partes = [];
  if (anadidas.length) partes.push(`Nuevo: ${enumerar(anadidas)}`);
  if (cambiadas.length) partes.push(`Cambió: ${enumerar(cambiadas)}`);
  if (quitadas.length) partes.push(`Quitado: ${enumerar(quitadas)}`);
  if (!partes.length && nuevos) partes.push("La geometría cambió");
  return partes.join(" · ");
}

/** Lado del cuadro de la rejilla en mm (1, 10, 100…) para un modelo de radio `radio`. */
export function pasoRejilla(radio) {
  const r = Number.isFinite(radio) && radio > 0 ? radio : 1;
  return Math.max(1, 10 ** Math.floor(Math.log10(r / 4)));
}
