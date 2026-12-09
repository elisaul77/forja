import test from 'node:test';
import assert from 'node:assert/strict';
import { cuerpoCupon, resumenCupon, errorCupon, crearBotonCupon } from '../../app/web/static/js/cupon.js';

test('cuerpo: solo la pieza seleccionada', () => {
  assert.deepEqual(cuerpoCupon(null), {});
  assert.deepEqual(cuerpoCupon(''), {});
  assert.deepEqual(cuerpoCupon('eje'), { pieza: 'eje' });
});

test('resumen y errores en español', () => {
  const r = resumenCupon({ piezas: [{ nombre: 'cupon_eje' }, { nombre: 'cupon_buje' }], zonas: [{}] });
  assert.equal(r, 'Cupón creado (1 zona): cupon_eje, cupon_buje.');
  assert.match(errorCupon(422, 'sin zonas de encaje'), /sin zonas de encaje/);
  assert.equal(errorCupon(401), 'Clave de edición incorrecta.');
});

function docFalso() {
  return {
    createElement() {
      const oyentes = {};
      return { addEventListener: (ev, fn) => { oyentes[ev] = fn; }, click: () => oyentes.click() };
    },
  };
}

test('el botón envía la pieza, abre el documento nuevo y ofrece Orca', async () => {
  const llamadas = [];
  const mensajes = [];
  const abiertos = [];
  const fetchFn = async (url, op) => {
    llamadas.push({ url, op });
    return { ok: true, status: 200, json: async () => ({ id_nuevo: 'n1', nombre: 'Cupón — x.step', piezas: [], zonas: [] }) };
  };
  const b = crearBotonCupon(docFalso(), {
    id: 'abc', obtenerPieza: () => 'eje', obtenerToken: () => 't', origin: 'http://localhost:8710',
    abrirDocumento: async (id) => abiertos.push(id), mostrar: (t, e, enlace) => mensajes.push({ t, e, enlace }), fetchFn,
  });
  assert.equal(b.textContent, 'Cupón de prueba');
  await b.click();
  assert.equal(llamadas[0].url, '/documentos/abc/cupon');
  assert.deepEqual(JSON.parse(llamadas[0].op.body), { pieza: 'eje' });
  assert.equal('X-Forja-Token' in llamadas[0].op.headers, false);
  assert.deepEqual(abiertos, ['n1']);
  const ultimo = mensajes.at(-1);
  assert.equal(ultimo.e, false);
  assert.match(ultimo.enlace.href, /^orcaslicer:\/\/open\?file=http%3A%2F%2Flocalhost%3A8710%2Fdocumentos%2Fn1%2Fdescarga%2FCupon_x\.3mf$/);
});

test('sin token no llama al servidor', async () => {
  let llamado = false;
  const mensajes = [];
  const b = crearBotonCupon(docFalso(), {
    id: 'abc', obtenerToken: () => '', mostrar: (t, e) => mensajes.push(e), fetchFn: async () => { llamado = true; },
  });
  await b.click();
  assert.equal(llamado, false);
  // Cancelar la clave es neutro ("aviso"), no un fallo.
  assert.deepEqual(mensajes, ['aviso']);
});

test('un 401 del cupón olvida la sesión: el siguiente clic vuelve a pedir la clave', async () => {
  const { auth, conSesion } = await import('./_dom.mjs');
  conSesion(true);
  globalThis.fetch = async (url) => {
    if (url === '/acceso/estado') return { ok: true, status: 200, json: async () => ({ estado: 'configurada', sesion: false }) };
    throw new Error(`no debe llamarse ${url}`);
  };
  let preguntas = 0;
  globalThis.document = {
    body: { append() {} },
    createElement(tag) {
      return { tag, value: '', children: [], append(...h) { this.children.push(...h); }, setAttribute() {},
        showModal() { preguntas += 1; queueMicrotask(() => this.oncancel?.({ preventDefault() {} })); },
        close() {}, remove() {}, focus() {} };
    },
  };
  const mensajes = [];
  let envios = 0;
  const b = crearBotonCupon(docFalso(), {
    id: 'abc', obtenerToken: auth.requestSessionToken, mostrar: (t, e) => mensajes.push({ t, e }),
    fetchFn: async () => { envios += 1; return { ok: false, status: 401, json: async () => ({ detail: 'token requerido' }) }; },
  });
  await b.click();
  assert.equal(envios, 1);
  assert.equal(mensajes.at(-1).t, 'Clave de edición incorrecta.');
  await b.click();
  assert.equal(preguntas, 1, 'tras el 401 se vuelve a pedir la clave');
  assert.equal(envios, 1, 'cancelar el diálogo no envía nada');
});
