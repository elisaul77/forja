// Forja — repetición del diseño: lógica pura (sin DOM ni three), probada en
// tests/web/repeticion-core.test.mjs.

/**
 * De la lista de pasos de una rama (la más reciente primero, como la sirve
 * `/ramas/{rama}/pasos`) a los fotogramas de la repetición, en orden
 * cronológico: solo los pasos donde cambia la geometría (`revision`). Los
 * pasos intermedios sin cambio de forma se cuentan en `ajustes` del siguiente.
 */
export function fotogramas(pasos) {
  const cronologico = (Array.isArray(pasos) ? pasos : []).filter((p) => p && typeof p.sha_corto === "string").slice().reverse();
  const salida = [];
  let ajustes = 0;
  for (const paso of cronologico) {
    const anterior = salida[salida.length - 1];
    if (anterior && anterior.revision === paso.revision) { ajustes += 1; continue; }
    salida.push({ sha: paso.sha_corto, revision: paso.revision, mensaje: String(paso.mensaje ?? ""), autor: paso.autor ?? null, fecha: paso.fecha ?? null, ajustes });
    ajustes = 0;
  }
  return salida;
}

const lista = (nombres, tope = 3) => {
  const visibles = nombres.slice(0, tope);
  const resto = nombres.length - visibles.length;
  const texto = visibles.length <= 1 ? visibles.join("") : `${visibles.slice(0, -1).join(", ")} y ${visibles[visibles.length - 1]}`;
  return resto > 0 ? `${visibles.join(", ")} y ${resto} más` : texto;
};

const movida = (a, b) => [0, 1, 2].some((i) => Math.abs(a.min[i] - b.min[i]) > 0.05 || Math.abs(a.max[i] - b.max[i]) > 0.05);

/**
 * Qué cambió entre dos estados. Cada pieza es `{ nombre, volumen, min, max }`.
 * Devuelve `{ nuevas, quitadas, crecen, encogen, movidas, texto }` (nombres).
 */
export function describirCambio(antes, despues) {
  const previo = new Map((antes ?? []).map((p) => [p.nombre, p]));
  const actual = new Map((despues ?? []).map((p) => [p.nombre, p]));
  const cambio = { nuevas: [], quitadas: [], crecen: [], encogen: [], movidas: [], texto: "" };
  for (const [nombre, pieza] of actual) {
    const vieja = previo.get(nombre);
    if (!vieja) { cambio.nuevas.push(nombre); continue; }
    const v0 = vieja.volumen, v1 = pieza.volumen;
    const relativo = Number.isFinite(v0) && Number.isFinite(v1) && v0 > 0 ? (v1 - v0) / v0 : 0;
    if (relativo > 0.005) cambio.crecen.push(nombre);
    else if (relativo < -0.005) cambio.encogen.push(nombre);
    else if (movida(vieja, pieza)) cambio.movidas.push(nombre);
  }
  for (const nombre of previo.keys()) if (!actual.has(nombre)) cambio.quitadas.push(nombre);

  const frases = [];
  const plural = (n, uno, varios) => (n === 1 ? uno : varios);
  if (!antes) frases.push(`Nace el diseño con ${actual.size} ${plural(actual.size, "pieza", "piezas")}`);
  else {
    if (cambio.nuevas.length) frases.push(`${plural(cambio.nuevas.length, "Aparece", "Aparecen")} ${lista(cambio.nuevas)}`);
    if (cambio.quitadas.length) frases.push(`${plural(cambio.quitadas.length, "Se quita", "Se quitan")} ${lista(cambio.quitadas)}`);
    if (cambio.crecen.length) frases.push(`${plural(cambio.crecen.length, "Gana", "Ganan")} material ${lista(cambio.crecen)}`);
    if (cambio.encogen.length) frases.push(`${plural(cambio.encogen.length, "Pierde", "Pierden")} material ${lista(cambio.encogen)}`);
    if (cambio.movidas.length) frases.push(`${plural(cambio.movidas.length, "Cambia de forma o de sitio", "Cambian de forma o de sitio")} ${lista(cambio.movidas)}`);
    if (!frases.length) frases.push("Ajuste fino");
  }
  cambio.texto = `${frases.join(". ")}.`;
  return cambio;
}

const GENERICOS = /^(actualizar documento|documento creado|restaurar|importar)/i;

/** El «porqué» escrito en el paso, si dice algo más que el mensaje automático. */
export function porque(mensaje) {
  const texto = String(mensaje ?? "").trim();
  if (!texto || GENERICOS.test(texto)) return "";
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

/** Índice del fotograma que toca en el instante `t` (s) con `duracion` s por paso. */
export function indiceEn(t, duracion, total) {
  if (!(total > 0) || !(duracion > 0) || !Number.isFinite(t)) return 0;
  return Math.min(total - 1, Math.max(0, Math.floor(t / duracion)));
}

/** Parte un subtítulo en líneas de como mucho `ancho` caracteres, sin cortar palabras. */
export function partirLineas(texto, ancho) {
  const lineas = [];
  let actual = "";
  for (const palabra of String(texto ?? "").split(/\s+/).filter(Boolean)) {
    if (actual && (actual.length + 1 + palabra.length) > ancho) { lineas.push(actual); actual = palabra; }
    else actual = actual ? `${actual} ${palabra}` : palabra;
  }
  if (actual) lineas.push(actual);
  return lineas;
}
