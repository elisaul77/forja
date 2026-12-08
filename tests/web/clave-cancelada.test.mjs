// U8-web: cancelar el diálogo de la clave no envía ninguna petición (ni un 401 evitable).
import test from 'node:test';
import assert from 'node:assert/strict';
import { documentoQueResponde } from './_dialogo.mjs';
import { instalarDocumento, memoriaSesion } from './_dom.mjs';

instalarDocumento(['fj-panel-ramas', 'fj-panel-parametros', 'fj-panel-historial']);
const api = await import('../../app/web/static/js/api.js');
const { guardarMateriales } = await import('../../app/web/static/js/materiales.js');
const { aplicarCotas } = await import('../../app/web/static/js/cotas.js');
const ramas = await import('../../app/web/static/js/ramas.js');
const { solicitarEnsamble } = await import('../../app/web/static/js/ensamble.js');
const { postConToken } = await import('../../app/web/static/js/perfil.js');
const { ForjaHistorial2Controlador } = await import('../../app/web/static/js/historial2.js');

let enviadas = 0;
function sinClave() {
  enviadas = 0;
  globalThis.sessionStorage = memoriaSesion(null);
  documentoQueResponde(() => null); // la persona cancela
  globalThis.fetch = async () => { enviadas++; return { ok: true, status: 200, json: async () => ({}) }; };
}

const LLAMADAS = {
  'api.aplicarParametros': () => api.aplicarParametros('d', { a: 1 }),
  'api.restaurarDocumento': () => api.restaurarDocumento('d', 'snap'),
  'api.deshacerDocumento': () => api.deshacerDocumento('d', 'cab'),
  'api.rehacerDocumento': () => api.rehacerDocumento('d', 'cab'),
  'api.prepararCandidatoDiseno': () => api.prepararCandidatoDiseno('d', { operations: [] }),
  'api.eliminarDocumento': () => api.eliminarDocumento('d'),
  'api.conservarDocumento': () => api.conservarDocumento('d'),
  'materiales.guardarMateriales': () => guardarMateriales('d', { a: null }),
  'cotas.aplicarCotas': () => aplicarCotas('d', 'r', { c1: 2 }),
  'ramas.crearRama': () => ramas.crearRama('d', 'x'),
  'ramas.activarRama': () => ramas.activarRama('d', 'x'),
  'ramas.borrarRama': () => ramas.borrarRama('d', 'x'),
  'ramas.fusionarRama': () => ramas.fusionarRama('d', { desde: 'x' }),
  'ramas.crearHito': () => ramas.crearHito('d', 'h', 'sha'),
  'ensamble.pose': () => solicitarEnsamble('/documentos/d/ensamble/pose', 'POST', { valores: {} }),
  'ensamble.quitar': () => solicitarEnsamble('/documentos/d/ensamble', 'DELETE'),
  'perfil.postConToken': () => postConToken('/perfiles/probeta'),
  'historial2.restaurarTodo': () => new ForjaHistorial2Controlador('d', {}).restaurarTodo('abc'),
  'historial2.restaurarPieza': () => new ForjaHistorial2Controlador('d', {}).restaurarPieza('p', 'abc'),
};

for (const [nombre, llamar] of Object.entries(LLAMADAS)) {
  test(`${nombre}: cancelar la clave no envía la petición`, async () => {
    sinClave();
    await assert.rejects(llamar(), (e) => {
      assert.equal(e.cancelado, true);
      assert.equal(api.esCancelacion(e), true);
      assert.equal(e.message, 'Operación cancelada: no escribiste la clave');
      return true;
    });
    assert.equal(enviadas, 0);
  });
}

test('cabecerasConClave devuelve la clave y mezcla las cabeceras extra', async () => {
  globalThis.sessionStorage = memoriaSesion('dummy-clave');
  assert.deepEqual(await api.cabecerasConClave('', { 'Content-Type': 'application/json' }),
    { 'Content-Type': 'application/json', 'X-Forja-Token': 'dummy-clave' });
});

test('esCancelacion no confunde un fallo normal con una cancelación', () => {
  assert.equal(api.esCancelacion(new Error('401')), false);
  assert.equal(api.esCancelacion(null), false);
});

test('describirFallo: una cancelación es MENSAJE_CANCELADO neutro y sin prefijo de fallo (perfil y biblioteca)', () => {
  const c = api.describirFallo('No se movió el documento', new api.OperacionCancelada());
  assert.deepEqual(c, { texto: api.MENSAJE_CANCELADO, tipo: 'aviso' });
  assert.equal(c.texto.includes('No se movió'), false);
  const f = api.describirFallo('No se movió el documento', new Error('500 roto'));
  assert.deepEqual(f, { texto: 'No se movió el documento: 500 roto', tipo: 'error' });
});

test('ensamble: un 401 olvida la clave guardada para volver a pedirla', async () => {
  const almacen = memoriaSesion('clave-mala');
  globalThis.sessionStorage = almacen;
  documentoQueResponde(() => 'clave-mala');
  globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({ detail: 'token requerido' }) });
  await assert.rejects(solicitarEnsamble('/documentos/d/ensamble/pose', 'POST', { valores: {} }), /token requerido/);
  assert.equal(almacen.has('fj_token'), false);
});
