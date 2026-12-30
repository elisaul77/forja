import test from 'node:test';
import assert from 'node:assert/strict';
import { documentoQueResponde, fetchConAcceso } from './_dialogo.mjs';
import { conSesion } from './_dom.mjs';

test('delete cancellation sends no request; unauthorized clears saved token', async () => {
  const { eliminarDocumento } = await import('../../app/web/static/js/api.js');
  let sent = 0;
  conSesion(false);
  let clave = null;
  documentoQueResponde(() => clave);
  const acceso = fetchConAcceso(async () => { sent++; return {status:401, ok:false, json:async () => ({detail:'no autorizado'})}; }, {clave: 'test-only'});
  globalThis.fetch = acceso;
  await assert.rejects(eliminarDocumento('test'), /cancelada/);
  assert.equal(sent, 0);
  clave = 'test-only';
  await assert.rejects(eliminarDocumento('test'), /401/);
  assert.equal(sent, 1);
  assert.equal(acceso.acceso.sesion, true);
  // el 401 olvidó la sesión: la siguiente acción vuelve a preguntar
  let preguntas = 0;
  documentoQueResponde(() => { preguntas++; return null; });
  acceso.acceso.sesion = false;
  await assert.rejects(eliminarDocumento('test'), /cancelada/);
  assert.equal(preguntas, 1);
});

test('papelera: sin token no se envía nada y un 401 olvida el token guardado', async () => {
  const api = await import('../../app/web/static/js/api.js');
  let sent = 0;
  conSesion(false);
  let clave = null;
  documentoQueResponde(() => clave);
  const acceso = fetchConAcceso(async () => { sent++; return {status:401, ok:false, json:async () => ({detail:'token requerido'})}; }, {clave: 'test-only'});
  globalThis.fetch = acceso;
  await assert.rejects(api.enviarDocumentoAPapelera('test'), /cancelada/);
  await assert.rejects(api.listarPapelera(), /cancelada/);
  assert.equal(sent, 0);
  clave = 'test-only';
  await assert.rejects(api.restaurarDePapelera('test'), /401/);
  assert.equal(sent, 1);
  assert.equal(acceso.acceso.sesion, true);
  // el 401 olvidó la sesión: la siguiente acción vuelve a preguntar
  let preguntas = 0;
  documentoQueResponde(() => { preguntas++; return null; });
  acceso.acceso.sesion = false;
  await assert.rejects(api.restaurarDePapelera('test'), /cancelada/);
  assert.equal(preguntas, 1);
});

test('borradores: la insignia dice cuanto falta para caducar', async () => {
  const { textoCaducidad } = await import('../../app/web/static/js/library.js');
  const ahora = Date.parse('2026-10-24T12:00:00Z');
  assert.equal(textoCaducidad('2026-10-25T12:00:00Z', ahora), 'Borrador · expira en 24 h');
  assert.equal(textoCaducidad('2026-10-24T12:30:00Z', ahora), 'Borrador · caduca en menos de 1 h');
  assert.equal(textoCaducidad('no-es-fecha', ahora), 'Borrador');
});

test('borradores: el listado pide ?borradores=true solo cuando se pide; conservar hace POST con token', async () => {
  const api = await import('../../app/web/static/js/api.js');
  const llamadas = [];
  conSesion(true);
  globalThis.fetch = async (url, opts = {}) => {
    llamadas.push({url, metodo: opts.method ?? 'GET', token: opts.headers?.['X-Forja-Token'] ?? null});
    return {ok: true, status: 200, json: async () => []};
  };
  await api.listarDocumentos();
  await api.listarDocumentos({borradores: true});
  await api.conservarDocumento('abc');
  assert.equal(llamadas[0].url, '/documentos');
  assert.equal(llamadas[1].url, '/documentos?borradores=true');
  assert.deepEqual(llamadas[2], {url: '/documentos/abc/conservar', metodo: 'POST', token: null});
});
