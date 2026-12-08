// U8-web: el `aviso` del servidor (operación correcta pero sin efecto) se muestra en cada panel.
import test from 'node:test';
import assert from 'node:assert/strict';
import { instalarDocumento, buscar, memoriaSesion, respuestaJson } from './_dom.mjs';

const paneles = instalarDocumento(['fj-panel-ramas', 'fj-panel-parametros', 'fj-panel-historial', 'fj-panel-ensamble', 'fj-panel-piezas']);
const api = await import('../../app/web/static/js/api.js');
const { ForjaEnsambleControlador, renderizarPanelEnsamble } = await import('../../app/web/static/js/ensamble.js');
const { ForjaHistorial2Controlador } = await import('../../app/web/static/js/historial2.js');
const { ForjaRamasControlador, renderizarPanelRamas } = await import('../../app/web/static/js/ramas.js');
const { ForjaParametrosControlador } = await import('../../app/web/static/js/parametros.js');
const { renderPiecesPanel } = await import('../../app/web/static/js/pieces.js');

const AVISO = 'la pose pedida ya estaba aplicada; no se movió nada';
const tokenYFetch = (router) => {
  globalThis.sessionStorage = memoriaSesion('dummy-clave');
  globalThis.fetch = async (url, op) => respuestaJson(await router(String(url), op));
};

test('textoAviso: solo texto, recortado, o vacío', () => {
  assert.equal(api.textoAviso({ aviso: '  hola ' }), 'hola');
  assert.equal(api.textoAviso({}), '');
  assert.equal(api.textoAviso({ aviso: 3 }), '');
  assert.equal(api.textoAviso(null), '');
});

test('pintarEstado: aviso, error y éxito son excluyentes', () => {
  const n = instalarDocumentoNodo();
  api.pintarEstado(n, 'a', 'aviso');
  assert.equal(n.classList.contains('is-aviso'), true);
  assert.equal(n.classList.contains('is-error'), false);
  api.pintarEstado(n, 'e', 'error');
  assert.equal(n.classList.contains('is-aviso'), false);
  assert.equal(n.classList.contains('is-error'), true);
  api.pintarEstado(n, 'ok');
  assert.equal(n.classList.contains('is-aviso') || n.classList.contains('is-error'), false);
  assert.equal(n.textContent, 'ok');
});
function instalarDocumentoNodo() { return globalThis.document.createElement('p'); }

const ensambleDatos = { piezas: ['a', 'b'], articulaciones: [{ id: 'j1', padre: 'a', hijo: 'b', tipo: 'giro', limites: [-45, 45] }], valores: { j1: 0 } };

test('ensamble: el aviso de la pose se ve en el estado, distinto de éxito y de error', async () => {
  tokenYFetch((url, op) => {
    if (url.endsWith('/ensamble/pose')) return { aviso: AVISO, ok: true };
    return ensambleDatos; // recarga del ensamble
  });
  const ctl = new ForjaEnsambleControlador('d', async () => {});
  ctl.data = ensambleDatos;
  renderizarPanelEnsamble(ctl);
  const panel = paneles.get('fj-panel-ensamble');
  const aplicar = buscar(panel, (n) => n.textContent === 'Aplicar posición');
  aplicar.onclick();
  await new Promise((r) => setTimeout(r, 20));
  const estado = buscar(paneles.get('fj-panel-ensamble'), (n) => n.className.includes('fj-ensamble-status'));
  assert.equal(estado.textContent, AVISO);
  assert.equal(estado.classList.contains('is-aviso'), true);
  assert.equal(estado.classList.contains('is-error'), false);
});

test('ensamble: cancelar la clave es neutro y no envía nada', async (t) => {
  const { documentoQueResponde } = await import('./_dialogo.mjs');
  const docReal = globalThis.document;
  t.after(() => { globalThis.document = docReal; });
  let enviadas = 0;
  globalThis.sessionStorage = memoriaSesion(null);
  documentoQueResponde(() => null);
  globalThis.fetch = async () => { enviadas++; return respuestaJson({}); };
  const ctl = new ForjaEnsambleControlador('d', async () => {});
  const estado = { textContent: '', clases: new Set(), classList: { toggle(c, f) { f ? estado.clases.add(c) : estado.clases.delete(c); } } };
  await ctl.run(() => api.cabecerasConClave(), estado);
  assert.equal(enviadas, 0);
  assert.equal(estado.textContent, 'Operación cancelada: no escribiste la clave');
  assert.equal(estado.clases.has('is-aviso'), true);
  assert.equal(estado.clases.has('is-error'), false);
});

test('historial: el aviso del servidor gana al texto local y es informativo', async () => {
  const instalarRestaurar = (cuerpo) => tokenYFetch((url) => (url.includes('/restaurar') ? cuerpo : {}));
  const ctl = new ForjaHistorial2Controlador('d', { alCambiar: async () => {} });
  ctl.cargar = async () => {};
  instalarRestaurar({ resultado: 'sin_cambios', aviso: 'el documento ya estaba en ese paso; no cambió nada' });
  await ctl.restaurarTodo('abc');
  assert.deepEqual(ctl.aviso, { tipo: 'info', texto: 'el documento ya estaba en ese paso; no cambió nada' });
  // Éxito con aviso (p. ej. paso idéntico): no se muestra el «restaurado» contradictorio.
  instalarRestaurar({ resultado: 'ok', aviso: 'ese paso es idéntico al estado actual; no cambió nada' });
  await ctl.restaurarTodo('abc');
  assert.deepEqual(ctl.aviso, { tipo: 'info', texto: 'ese paso es idéntico al estado actual; no cambió nada' });
  // Sin aviso: el texto de éxito de siempre.
  instalarRestaurar({ resultado: 'ok' });
  await ctl.restaurarTodo('abc');
  assert.equal(ctl.aviso.tipo, 'ok');
});

test('ramas: el aviso de cambiar de rama se ve como línea informativa en el panel', async () => {
  const ctl = new ForjaRamasControlador('d', { alCambiar: async () => {}, alComparar: async () => {} });
  tokenYFetch((url) => {
    if (url.endsWith('/activar')) return { aviso: 'ya estabas en esa rama; no cambió nada' };
    if (url.includes('/pasos')) return { pasos: [] };
    return { activa: 'main', ramas: [{ nombre: 'main' }] };
  });
  await ctl.cambiar('main');
  assert.equal(ctl.aviso, 'ya estabas en esa rama; no cambió nada');
  renderizarPanelRamas(ctl);
  const linea = buscar(paneles.get('fj-panel-ramas'), (n) => n.className.includes('fj-h2__aviso--info'));
  assert.equal(linea.textContent, 'ya estabas en esa rama; no cambió nada');
  assert.equal(linea.getAttribute('role'), 'status');
});

test('ramas: fusionar una rama ya incluida muestra el aviso', async () => {
  const ctl = new ForjaRamasControlador('d', { alCambiar: async () => {}, alComparar: async () => {} });
  ctl.datos = { activa: 'main', ramas: [{ nombre: 'main' }] };
  ctl.vista = 'main';
  tokenYFetch(() => ({ resultado: 'ya_incluida', confirmada: false, aviso: 'la rama ya estaba al día; no hubo nada que fusionar' }));
  ctl.fusion = { desde: 'x', piezas: null, estrategia: null, plan: {} };
  await ctl.confirmarFusion();
  assert.equal(ctl.aviso, 'la rama ya estaba al día; no hubo nada que fusionar');
});

test('parámetros: el aviso del servidor se muestra tal cual, en tono neutro', async () => {
  const ctl = new ForjaParametrosControlador('d', async () => 0);
  const estado = instalarDocumentoNodo();
  ctl._estadoEl = estado;
  ctl.valores = { a: 1 };
  tokenYFetch(() => ({ valores: { a: 1 }, ms: 5, aviso: 'los valores ya eran esos: no hay nada que regenerar' }));
  await ctl._enviar();
  assert.equal(estado.textContent, 'los valores ya eran esos: no hay nada que regenerar');
  assert.equal(estado.classList.contains('is-aviso'), true);
  assert.equal(estado.classList.contains('is-error'), false);
});

test('parámetros: cancelar la clave es neutro, no «No se pudo recalcular»', async (t) => {
  const { documentoQueResponde } = await import('./_dialogo.mjs');
  const docReal = globalThis.document;
  t.after(() => { globalThis.document = docReal; });
  const ctl = new ForjaParametrosControlador('d', async () => 0);
  const estado = docReal.createElement('p');
  ctl._estadoEl = estado;
  let enviadas = 0;
  globalThis.sessionStorage = memoriaSesion(null);
  globalThis.fetch = async () => { enviadas++; return respuestaJson({}); };
  documentoQueResponde(() => null);
  await ctl._enviar();
  assert.equal(enviadas, 0);
  assert.equal(estado.textContent, 'Operación cancelada: no escribiste la clave');
  assert.equal(estado.classList.contains('is-error'), false);
  assert.equal(estado.classList.contains('is-aviso'), true);
});

test('materiales: el aviso de guardar aparece una vez en el estado del panel de piezas', async () => {
  instalarDocumento(['fj-panel-piezas']);
  const pieza = { nombre: 'a', bbox: [0, 1, 0, 1, 0, 1], mesh: { visible: true }, fragmentos: 1 };
  const viewer = { pieces: new Map([['a', pieza]]), pieceManifest: { identificadas: true }, pieceSearch: '', selectedPiece: null, isolatedPiece: null };
  const materiales = { materiales: {}, aviso: 'esos materiales ya estaban asignados; no cambió nada' };
  renderPiecesPanel(viewer, 'doc', materiales);
  const estado = globalThis.document.getElementById('fj-panel-piezas');
  const nodo = buscar(estado, (n) => n.getAttribute?.('role') === 'status');
  assert.equal(nodo.textContent, 'esos materiales ya estaban asignados; no cambió nada');
  assert.equal(nodo.classList.contains('is-aviso'), true);
  assert.equal(materiales.aviso, ''); // se consume: el siguiente repintado vuelve a lo normal
  renderPiecesPanel(viewer, 'doc', materiales);
  const otro = buscar(globalThis.document.getElementById('fj-panel-piezas'), (n) => n.getAttribute?.('role') === 'status');
  assert.equal(otro.classList.contains('is-aviso'), false);
});

test('crearRecolectorAviso: solo guarda lo que se le registra, ignora vacíos', () => {
  const c = api.crearRecolectorAviso();
  assert.equal(c.texto, '');
  c.registrar('');
  c.registrar(undefined);
  assert.equal(c.texto, '');
  c.registrar('  sin efecto ');
  assert.equal(c.texto, 'sin efecto');
});

test('design.request: el aviso solo llega a quien lo pide con alAviso (una lectura o consulta de fondo no lo registra)', async () => {
  const { request } = await import('../../app/web/static/js/design.js');
  globalThis.sessionStorage = memoriaSesion('dummy-clave');
  globalThis.fetch = async () => respuestaJson({ aviso: 'ajeno', ok: true });
  const propio = api.crearRecolectorAviso();
  const ajeno = api.crearRecolectorAviso();
  // Una petición que no pasa alAviso (lectura / fondo) no toca a nadie.
  await request('/documentos/d/design');
  assert.equal(propio.texto, '');
  // Solo la petición de la tarea entrega su aviso a su recolector.
  await request('/documentos/d/design', 'PUT', {}, { alAviso: propio.registrar });
  assert.equal(propio.texto, 'ajeno');
  assert.equal(ajeno.texto, '');
});

test('ramas: cada acción del panel borra el aviso anterior', async () => {
  tokenYFetch((url) => (url.includes('/pasos') ? { pasos: [] } : { ramas: [], activa: 'main' }));
  const ctl = new ForjaRamasControlador('d', async () => {}, async () => {});
  ctl.datos = { ramas: [{ nombre: 'main' }], activa: 'main' };
  for (const accion of [() => ctl.verRama('main'), () => ctl.alternarHitos(), () => ctl.cambiar('main')]) {
    ctl.aviso = 'viejo';
    await accion().catch(() => {});
    assert.equal(ctl.aviso, '', 'el aviso viejo no sobrevive a la acción');
  }
});
