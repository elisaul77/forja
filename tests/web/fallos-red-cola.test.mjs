// Mensaje humano para fallos de red (un solo helper) y cola de archivos elegidos durante otra importacion.
import test from 'node:test';
import assert from 'node:assert/strict';
import { instalarDocumento } from './_dom.mjs';

instalarDocumento([]);
const api = await import('../../app/web/static/js/api.js');

test('un fallo de red se dice en una frase clara; el detail del servidor se conserva', () => {
  for (const e of [new TypeError('Failed to fetch'), new TypeError('NetworkError when attempting to fetch resource.'), new Error('Load failed')]) {
    assert.equal(api.esFalloDeRed(e), true);
    assert.equal(api.mensajeFallo(e), api.MENSAJE_SIN_CONEXION);
    assert.equal(api.textoFallo('No se pudo guardar', e), api.MENSAJE_SIN_CONEXION);
    assert.deepEqual(api.describirFallo('No se pudo guardar', e), { texto: api.MENSAJE_SIN_CONEXION, tipo: 'error' });
  }
  assert.match(api.MENSAJE_SIN_CONEXION, /^No se pudo conectar con Forja\. Comprueba que esté en marcha y vuelve a intentarlo\.$/);
  const servidor = Object.assign(new Error('La pieza no existe'), { status: 404 });
  assert.equal(api.esFalloDeRed(servidor), false);
  assert.equal(api.textoFallo('No se pudo abrir', servidor), 'No se pudo abrir: La pieza no existe');
  assert.equal(api.describirFallo('No se pudo abrir', servidor).texto, 'No se pudo abrir: La pieza no existe');
  assert.equal(api.mensajeFallo(new Error('detail del servidor')), 'detail del servidor');
});

test('una cancelacion no es un fallo de red', () => {
  const c = new api.OperacionCancelada();
  assert.equal(api.esFalloDeRed(c), false);
  assert.equal(api.describirFallo('x', c).tipo, 'aviso');
});
