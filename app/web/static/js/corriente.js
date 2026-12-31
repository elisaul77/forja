// Forja — una conexión en vivo que no se muere en silencio (ADR 0055). Un EventSource que falla «del todo» no
// vuelve nunca: basta con que cambie la red (en Linux, con que Docker arranque algo). Aquí se rehace sola, y
// si el servidor deja de latir también, aunque el navegador crea que sigue conectada.
const CERRADA = 2;
const ESPERAS = [500, 1000, 2000, 4000, 8000, 15000];
const DORMIR_MS = 60000;
const SIN_LATIDO_MS = 26000; // el servidor late cada 10 s

/**
 * `eventos`: `{ nombre: (evento) => … }`. `alEstado(true|false)` avisa al conectar y al caerse.
 * `duerme`: con la pestaña oculta un rato suelta la conexión y la retoma al volver. Un navegador solo da seis
 * por sitio: con varias pestañas abiertas, las que no se miran dejarían sin red a la que sí.
 * `deps` solo lo usan las pruebas.
 */
export function corriente(ruta, eventos, { alEstado = () => {}, duerme = false, deps = {} } = {}) {
  const { Fuente = globalThis.EventSource, ahora = () => Date.now(), poner = (f, ms) => setTimeout(f, ms), quitar = (id) => clearTimeout(id), cada = (f, ms) => setInterval(f, ms), parar = (id) => clearInterval(id), doc = globalThis.document, ventana = globalThis } = deps;
  let fuente = null; let intento = 0; let reloj = null; let visto = ahora(); let late = false; let cerrada = false; let viva = false; let dormida = false; let sueno = null;

  const senal = () => { visto = ahora(); intento = 0; if (!viva) { viva = true; alEstado(true); } };
  const caida = () => { if (viva) { viva = false; alEstado(false); } };
  function conectar() {
    if (cerrada) return;
    quitar(reloj); reloj = null; fuente?.close(); visto = ahora();
    const f = fuente = new Fuente(ruta);
    const mio = (al) => (e) => { if (f === fuente) al(e); };
    f.addEventListener("open", mio(senal));
    f.addEventListener("latido", mio(() => { late = true; senal(); }));
    for (const [nombre, al] of Object.entries(eventos)) f.addEventListener(nombre, mio((e) => { senal(); al(e); }));
    f.addEventListener("error", mio(() => { caida(); if (f.readyState === CERRADA) volver(); }));
  }
  function volver() {
    if (cerrada || reloj !== null) return;
    reloj = poner(() => { reloj = null; conectar(); }, ESPERAS[Math.min(intento++, ESPERAS.length - 1)]);
  }
  /** ¿Sigue ahí? Si no, se rehace ya. */
  function revisar() {
    if (cerrada || dormida || reloj !== null) return;
    if (fuente.readyState === CERRADA) { caida(); volver(); } else if (late && ahora() - visto > SIN_LATIDO_MS) { caida(); conectar(); }
  }
  const alVolver = () => {
    quitar(sueno); sueno = null;
    if (doc?.hidden) { if (duerme) sueno = poner(() => { dormida = true; quitar(reloj); reloj = null; fuente.close(); }, DORMIR_MS); return; }
    if (dormida || reloj !== null) { dormida = false; conectar(); } else revisar();
  };
  const vigia = cada(revisar, 5000);
  doc?.addEventListener?.("visibilitychange", alVolver); ventana?.addEventListener?.("online", alVolver);
  conectar();
  return {
    get viva() { return viva; },
    cerrar() { cerrada = true; quitar(reloj); quitar(sueno); parar(vigia); doc?.removeEventListener?.("visibilitychange", alVolver); ventana?.removeEventListener?.("online", alVolver); fuente.close(); },
  };
}
