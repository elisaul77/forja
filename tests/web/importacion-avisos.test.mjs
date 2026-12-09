// Errores de importacion que no se pierden en la cola y acciones que no se ignoran en silencio.
import test from 'node:test';
import assert from 'node:assert/strict';
import { instalarDocumento } from './_dom.mjs';

instalarDocumento([]);
const { textoImportando, textoFinalFallos, decidirOcupado, MENSAJE_OCUPADO } = await import('../../app/web/static/js/cola-archivos.js');

test('el mensaje de la siguiente importacion conserva el fallo de la anterior', () => {
  assert.equal(textoImportando('b.step', []), 'Importando «b.step»…');
  assert.equal(
    textoImportando('b.step', [{ nombre: 'a.step', motivo: 'archivo corrupto' }]),
    '«a.step» no se pudo importar: archivo corrupto. Importando «b.step»…');
});

test('el mensaje final lista todos los archivos fallidos', () => {
  assert.equal(textoFinalFallos([]), null);
  const t = textoFinalFallos([{ nombre: 'a', motivo: 'x' }, { nombre: 'c', motivo: 'y' }]);
  assert.match(t, /«a» no se pudo importar: x\./);
  assert.match(t, /«c» no se pudo importar: y\./);
});

test('decidirOcupado: libre sigue, ocupado avisa, espera si se pide y no pisa un error', () => {
  assert.equal(decidirOcupado({ ocupado: false }), 'seguir');
  assert.equal(decidirOcupado({ ocupado: true }), 'avisar');
  assert.equal(decidirOcupado({ ocupado: true, esperar: true }), 'esperar');
  assert.equal(decidirOcupado({ ocupado: true, hayError: true }), 'ignorar');
  assert.equal(MENSAJE_OCUPADO, 'Espera a que termine la operación en curso.');
});
