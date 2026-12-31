// Forja — colaboración con el agente: lógica pura (sin DOM ni red), probada en
// tests/web/agente-core.test.mjs. El visor cuenta qué hay delante (presencia)
// y aplica lo que el agente quiere enseñar (señal).

const redondo = (v) => Math.round(v * 10) / 10;
const terna = (v) => (v && [v.x, v.y, v.z].every(Number.isFinite) ? [redondo(v.x), redondo(v.y), redondo(v.z)] : null);

/** Cuerpo de `POST /agente/presencia` a partir de la pestaña activa (o `null`). */
export function presenciaDe(entrada, panel = null) {
  if (!entrada) return { documento_id: null, pieza: null, panel: null, camara: null };
  const posicion = terna(entrada.viewer?.camera?.position);
  const objetivo = terna(entrada.viewer?.controls?.target);
  return {
    documento_id: entrada.ficha.id,
    pieza: entrada.viewer?.selectedPiece ?? null,
    panel,
    camara: posicion && objetivo ? { posicion, objetivo } : null,
  };
}

/** ¿Hay que volver a informar? Sí si cambió algo o pasó el plazo de refresco. */
export function tocaInformar(anterior, actual, ahoraMs, ultimoEnvioMs, refrescoMs = 30000) {
  if (!anterior) return true;
  if (JSON.stringify(anterior) !== JSON.stringify(actual)) return true;
  return ahoraMs - ultimoEnvioMs >= refrescoMs;
}

/**
 * Qué hacer con una señal del agente. `vista`: última ya aplicada (id `n`).
 * Devuelve `null` si no hay nada nuevo, o `{ abrir, pieza, vista, mensaje }`. Con `probar` (ADR 0054) la
 * pieza no se abre en el banco: se le pone a la cabeza, en ese sitio.
 */
export function planDeSenal(senal, ultimaAplicada, abiertos) {
  if (!senal || typeof senal.n !== "string" || senal.n === ultimaAplicada) return null;
  if (typeof senal.documento_id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(senal.documento_id)) return null;
  const vista = Array.isArray(senal.vista) && senal.vista.length === 3 && senal.vista.every(Number.isFinite) ? senal.vista : null;
  return {
    documento: senal.documento_id,
    abrir: !abiertos.includes(senal.documento_id),
    pieza: typeof senal.pieza === "string" ? senal.pieza : null,
    vista,
    probar: typeof senal.probar === "string" ? senal.probar : null,
    objeto: typeof senal.objeto_id === "string" ? senal.objeto_id : null,
    nombre: typeof senal.nombre === "string" ? senal.nombre.slice(0, 120) : null,
    mensaje: typeof senal.mensaje === "string" && senal.mensaje.trim() ? `Claude: ${senal.mensaje.trim().slice(0, 300)}` : null,
  };
}
