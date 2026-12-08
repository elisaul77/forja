import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// errores-cliente.js se instala solo al importarse: se carga una copia nueva
// por prueba (data: URL distinta) con window/fetch falsos.
let n = 0;
async function cargar({ fetchImpl, beacon } = {}) {
  const oyentes = {};
  const llamadas = [];
  globalThis.window = { addEventListener: (t, f, capt) => { oyentes[t] = { f, capt }; } };
  globalThis.location = { pathname: '/', search: '?secreto=1', hash: '#h' };
  globalThis.fetch = fetchImpl || ((url, opc) => { llamadas.push({ url, opc }); return Promise.resolve({}); });
  if (fetchImpl) globalThis.fetch = (url, opc) => { llamadas.push({ url, opc }); return fetchImpl(url, opc); };
  Object.defineProperty(globalThis, 'navigator', { value: beacon ? { sendBeacon: beacon } : {}, configurable: true });
  const fuente = await readFile(new URL('../../app/web/static/js/errores-cliente.js', import.meta.url), 'utf8');
  await import('data:text/javascript;base64,' + Buffer.from(`${fuente}\n// instancia ${++n}`).toString('base64'));
  return { oyentes, llamadas };
}
const err = (mensaje, linea = 1, extra = {}) => ({
  message: mensaje, filename: 'http://h/static/js/a.js?v=3#x', lineno: linea, colno: 2,
  error: { stack: 'Error: ' + mensaje + '\n  at x' }, ...extra,
});

test('instala error (captura) y unhandledrejection', async () => {
  const { oyentes } = await cargar();
  assert.equal(oyentes.error.capt, true);
  assert.ok(oyentes.unhandledrejection);
});

test('payload con solo claves permitidas, sin token ni query, credentials omit', async () => {
  const { oyentes, llamadas } = await cargar();
  oyentes.error.f(err('boom'));
  assert.equal(llamadas.length, 1);
  const { url, opc } = llamadas[0];
  assert.equal(url, '/cliente/errores');
  assert.equal(opc.method, 'POST');
  assert.equal(opc.credentials, 'omit');
  assert.equal(opc.keepalive, true);
  assert.deepEqual(Object.keys(opc.headers), ['Content-Type']);
  const cuerpo = JSON.parse(opc.body);
  const permitidas = new Set(['tipo', 'mensaje', 'origen', 'linea', 'columna', 'pila', 'pagina', 'panel']);
  for (const k of Object.keys(cuerpo)) assert.ok(permitidas.has(k), k);
  assert.equal(cuerpo.tipo, 'error');
  assert.equal(cuerpo.origen, '/static/js/a.js');
  assert.equal(cuerpo.pagina, '/');
  assert.ok(!opc.body.includes('secreto=1'));
});

test('trunca cadenas a los topes del servidor', async () => {
  const { oyentes, llamadas } = await cargar();
  oyentes.error.f({ ...err('m'.repeat(900)), error: { stack: 's'.repeat(5000) } });
  const c = JSON.parse(llamadas[0].opc.body);
  assert.ok(c.mensaje.length <= 300);
  assert.ok(c.pila.length <= 1500);
});

test('como mucho 5 reportes por carga y sin repetir', async () => {
  const { oyentes, llamadas } = await cargar();
  oyentes.error.f(err('igual'));
  oyentes.error.f(err('igual'));
  assert.equal(llamadas.length, 1);
  for (let i = 0; i < 10; i++) oyentes.error.f(err('distinto' + i, i + 10));
  assert.equal(llamadas.length, 5);
});

test('ignora ResizeObserver loop', async () => {
  const { oyentes, llamadas } = await cargar();
  oyentes.error.f(err('ResizeObserver loop completed with undelivered notifications.'));
  assert.equal(llamadas.length, 0);
});

test('recurso fallido y promesa rechazada', async () => {
  const { oyentes, llamadas } = await cargar();
  oyentes.error.f({ target: { tagName: 'SCRIPT', src: 'http://h/static/js/x.js?v=9' } });
  oyentes.unhandledrejection.f({ reason: new Error('rechazo') });
  const [a, b] = llamadas.map((l) => JSON.parse(l.opc.body));
  assert.equal(a.tipo, 'recurso');
  assert.ok(a.origen === '/static/js/x.js' && !a.origen.includes('?'));
  assert.equal(b.tipo, 'promesa');
  assert.match(b.mensaje, /rechazo/);
});

test('nunca lanza si fetch rechaza o lanza', async () => {
  const { oyentes } = await cargar({ fetchImpl: () => Promise.reject(new Error('red')) });
  assert.doesNotThrow(() => oyentes.error.f(err('a')));
  await new Promise((r) => setTimeout(r, 5));
  const { oyentes: o2 } = await cargar({ fetchImpl: () => { throw new Error('sync'); }, beacon: () => { throw new Error('b'); } });
  assert.doesNotThrow(() => o2.error.f(err('b')));
  assert.doesNotThrow(() => o2.error.f(null));
});

test('sin fetch usa sendBeacon', async () => {
  const enviados = [];
  const { oyentes } = await cargar({ beacon: (u, d) => { enviados.push([u, d]); return true; } });
  globalThis.fetch = undefined;
  oyentes.error.f(err('x'));
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0][0], '/cliente/errores');
});
