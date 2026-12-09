// El `aviso` que llega al panel de Indicaciones solo viene de las peticiones que hace la propia accion.
// Se prueba con la clase real `Workspace` (sin DOM: una instancia vacia con lo minimo que usan act/_pedir/_poll).
import test from 'node:test';
import assert from 'node:assert/strict';
import { instalarDocumento, memoriaSesion, respuestaJson } from './_dom.mjs';

instalarDocumento([]);
const { Workspace } = await import('../../app/web/static/js/design.js');
const AVISO = 'no se movio nada';

function espacio() {
  globalThis.sessionStorage = memoriaSesion('dummy-clave');
  const ws = Object.create(Workspace.prototype);
  Object.assign(ws, {
    busy: false, recolector: null, notice: null, message: null,
    base: '/documentos/d1/design', data: { revision: 1 },
    load: async () => {},
  });
  globalThis.fetch = async () => respuestaJson({ aviso: AVISO, results: [{ result: 1 }] });
  return ws;
}

test('durante act, una consulta de fondo y un sondeo con aviso no llenan el recolector', async () => {
  const ws = espacio();
  let visto;
  ws._paintOutput = () => {};
  ws._resumePolling = () => {};
  ws.outputs = {};
  ws.entry = { ficha: { id: 'd1' } };
  ws.root = { closest: () => null, dataset: { designDocument: 'd1' } };
  await ws.act(async () => {
    await ws._query({ kind: 'x' }, true);
    await ws._poll('j1');
    visto = ws.recolector.texto;
  });
  assert.equal(visto, '');
  assert.equal(ws.notice, null);
});

test('una peticion que cambia algo dentro de act produce el aviso', async () => {
  const ws = espacio();
  await ws.act(async () => { await ws._pedir(ws.base, 'PUT', { design: {} }, { reason: 'x' }); });
  assert.equal(ws.notice.text, AVISO);
  assert.equal(ws.notice.aviso, true);
});

test('fuera de act no se registra nada', async () => {
  const ws = espacio();
  await ws._pedir(ws.base, 'PUT', { design: {} }, { reason: 'x' });
  await ws._query({ kind: 'x' }, true);
  assert.equal(ws.recolector, null);
  assert.equal(ws.notice, null);
});
