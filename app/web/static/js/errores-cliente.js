// E3 (ADR 0031): manda los errores del navegador al log del servidor.
// Script autonomo, sin imports, cargado antes de app.js. Nunca usa api.js ni
// auth.js, nunca toca el almacenamiento del navegador y nunca envia la clave: un error
// durante el dialogo de la clave no puede provocar otro dialogo.
const RUTA = '/cliente/errores';
const MAX_REPORTES = 5;
const TOPE = { mensaje: 300, origen: 200, pila: 1500, pagina: 120, panel: 32 };
const vistos = new Set();
let enviados = 0;

const recorta = (valor, tope) => (valor == null ? undefined : String(valor).slice(0, tope));

// Solo la ruta: sin host, consulta ni fragmento.
function soloRuta(valor) {
  if (!valor) return undefined;
  const texto = String(valor);
  const sinHost = texto.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '');
  return sinHost.split(/[?#]/)[0].slice(0, TOPE.origen);
}

function enviar(reporte) {
  const cuerpo = JSON.stringify(reporte);
  try {
    if (typeof fetch === 'function') {
      const promesa = fetch(RUTA, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: cuerpo,
        keepalive: true,
        credentials: 'omit',
      });
      if (promesa && typeof promesa.catch === 'function') promesa.catch(() => {});
      return;
    }
  } catch (_) { /* se prueba el respaldo */ }
  try {
    if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
      navigator.sendBeacon(RUTA, new Blob([cuerpo], { type: 'text/plain' }));
    }
  } catch (_) { /* un reportero nunca lanza */ }
}

function reportar(campos) {
  try {
    if (enviados >= MAX_REPORTES) return;
    const mensaje = recorta(campos.mensaje, TOPE.mensaje);
    if (!mensaje || mensaje.startsWith('ResizeObserver loop')) return;
    const clave = [campos.tipo, mensaje, campos.origen, campos.linea].join('|');
    if (vistos.has(clave)) return;
    vistos.add(clave);
    enviados += 1;
    const reporte = { tipo: campos.tipo, mensaje };
    if (campos.origen) reporte.origen = soloRuta(campos.origen);
    if (Number.isInteger(campos.linea) && campos.linea >= 0) reporte.linea = campos.linea;
    if (Number.isInteger(campos.columna) && campos.columna >= 0) reporte.columna = campos.columna;
    if (campos.pila) reporte.pila = recorta(campos.pila, TOPE.pila);
    const ruta = typeof location !== 'undefined' ? location.pathname : undefined;
    if (ruta) reporte.pagina = recorta(ruta, TOPE.pagina);
    enviar(reporte);
  } catch (_) { /* un reportero nunca lanza */ }
}

function alError(evento) {
  try {
    if (!evento) return;
    const destino = evento.target;
    if (destino && destino.tagName && destino !== globalThis.window) {
      reportar({
        tipo: 'recurso',
        mensaje: `no cargo <${String(destino.tagName).toLowerCase()}>`,
        origen: soloRuta(destino.src || destino.href),
      });
      return;
    }
    reportar({
      tipo: 'error',
      mensaje: evento.message || (evento.error && evento.error.message),
      origen: soloRuta(evento.filename),
      linea: evento.lineno,
      columna: evento.colno,
      pila: evento.error && evento.error.stack,
    });
  } catch (_) { /* un reportero nunca lanza */ }
}

function alRechazo(evento) {
  try {
    const motivo = evento && evento.reason;
    reportar({
      tipo: 'promesa',
      mensaje: (motivo && motivo.message) || String(motivo),
      pila: motivo && motivo.stack,
    });
  } catch (_) { /* un reportero nunca lanza */ }
}

try {
  window.addEventListener('error', alError, true);
  window.addEventListener('unhandledrejection', alRechazo);
} catch (_) { /* sin window no hay nada que vigilar */ }
