// Forja — viajar en el tiempo (ADR 0048), parte pura: en qué punto entre dos versiones se está y qué
// triángulos nacen, se van o siguen. Sin DOM ni three.js: tests/web/tiempo-core.test.mjs.
import { triangulosNuevos } from "./metal-core.js?v=20261208";

/** Versiones como mucho: cada una es una malla entera en memoria. */
export const MAX_VERSIONES = 60;

const elegir = (posiciones, marca, valor) => {
  let n = 0;
  for (let t = 0; t < marca.length; t++) if (marca[t] === valor) n++;
  const salida = new Float32Array(n * 9);
  const de = new Uint32Array(n);
  for (let t = 0, i = 0; t < marca.length; t++) if (marca[t] === valor) { salida.set(posiciones.subarray(t * 9, t * 9 + 9), i * 9); de[i++] = t; }
  return { posiciones: salida, de };
};

/**
 * El paso de una versión a la siguiente: `{ quedan, nacen, mueren }`, cada una `{ posiciones, de }`
 * (`de` = de qué triángulo de su malla viene). Si no se pueden comparar, cambia todo.
 */
export function paso(antes, ahora) {
  const nuevos = triangulosNuevos(antes, ahora)?.marca ?? new Uint8Array(ahora.length / 9).fill(1);
  const idos = triangulosNuevos(ahora, antes)?.marca ?? new Uint8Array(antes.length / 9).fill(1);
  return { quedan: elegir(ahora, nuevos, 0), nacen: elegir(ahora, nuevos, 1), mueren: elegir(antes, idos, 1) };
}

/** Punto continuo de la línea → `{ desde, hasta, k }`: entre qué dos versiones y cuánto se ha andado. */
export function tramo(punto, total) {
  const p = Math.min(total - 1, Math.max(0, punto));
  const hasta = Math.max(Math.min(1, total - 1), Math.ceil(p - 1e-6));
  return { desde: Math.max(0, hasta - 1), hasta, k: total > 1 ? Math.min(1, Math.max(0, p - (hasta - 1))) : 1 };
}

const AUTOMATICOS = [
  [/^deshacer\b/i, "Se deshizo el cambio anterior"], [/^restaurar\b/i, "Se volvió a una versión anterior"],
  [/^aplicar candidato/i, "Se aplicó un cambio pedido con una indicación"], [/^mover articulaciones/i, "Se movieron las articulaciones"],
  [/^definir articulaciones/i, "Se definieron las articulaciones"], [/^actualizar documento \(script\)/i, "Se reescribió el programa de la pieza"],
  [/^(estado inicial|documento creado|importar)/i, "Así empezó"],
];
/** El mensaje del paso, dicho para una persona. */
export function motivo(mensaje) {
  const texto = String(mensaje ?? "").trim();
  const conocido = AUTOMATICOS.find(([forma]) => forma.test(texto));
  if (conocido) return conocido[1];
  return /^actualizar documento/i.test(texto) ? "" : texto.charAt(0).toUpperCase() + texto.slice(1);
}

/** Qué paradas llevan miniatura para que no se pisen: la primera, la última y las que quepan. */
export function conMiniatura(total, caben) {
  if (total <= caben) return Array.from({ length: total }, (_, i) => i);
  const n = Math.max(2, caben);
  return [...new Set(Array.from({ length: n }, (_, i) => Math.round(i * (total - 1) / (n - 1))))];
}

/** Dónde se está al reproducir: cada versión se forja en `forja` s y se deja ver `pausa` s. */
export function puntoEn(segundos, total, forja = 1.5, pausa = 0.9) {
  const ciclo = forja + pausa;
  const n = Math.floor(segundos / ciclo);
  if (n >= total - 1) return total - 1;
  return n + Math.min(1, Math.max(0, (segundos - n * ciclo - pausa) / forja));
}
