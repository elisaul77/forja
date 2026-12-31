import test from 'node:test';
import assert from 'node:assert/strict';
import { presenciaDe, tocaInformar, planDeSenal } from '../../app/web/static/js/agente-core.js';

const entrada = {
  ficha: { id: 'abc123' },
  viewer: { selectedPiece: 'brazo', camera: { position: { x: 100.04, y: -100, z: 80 } }, controls: { target: { x: 0, y: 0, z: 1.26 } } },
};

test('presenciaDe: documento, pieza, panel y cámara redondeada', () => {
  assert.deepEqual(presenciaDe(entrada, 'piezas'), {
    documento_id: 'abc123', pieza: 'brazo', panel: 'piezas',
    camara: { posicion: [100, -100, 80], objetivo: [0, 0, 1.3] },
  });
  assert.deepEqual(presenciaDe(null), { documento_id: null, pieza: null, panel: null, camara: null });
  const sinCamara = presenciaDe({ ficha: { id: 'x' }, viewer: { selectedPiece: null, camera: { position: { x: NaN, y: 0, z: 0 } } } });
  assert.equal(sinCamara.camara, null);
});

test('tocaInformar: al cambiar algo o al vencer el refresco', () => {
  const a = presenciaDe(entrada, null);
  assert.equal(tocaInformar(null, a, 0, 0), true);
  assert.equal(tocaInformar(a, presenciaDe(entrada, null), 5000, 0), false);
  assert.equal(tocaInformar(a, presenciaDe(entrada, 'design'), 5000, 0), true);
  assert.equal(tocaInformar(a, presenciaDe(entrada, null), 30000, 0), true);
});

test('planDeSenal: ignora lo repetido y lo mal formado; el mensaje va firmado', () => {
  const senal = { n: 's1', documento_id: 'abc123', pieza: 'brazo', vista: [0, 0, 1], probar: null, objeto: null, nombre: null, mensaje: '  el choque está aquí ' };
  assert.deepEqual(planDeSenal(senal, null, ['abc123']), {
    documento: 'abc123', abrir: false, pieza: 'brazo', vista: [0, 0, 1], probar: null, objeto: null, nombre: null, mensaje: 'Claude: el choque está aquí',
  });
  assert.equal(planDeSenal(senal, 's1', ['abc123']), null);
  assert.equal(planDeSenal({ n: null }, null, []), null);
  assert.equal(planDeSenal({ n: 's2', documento_id: '../etc' }, null, []), null);
  const otra = planDeSenal({ n: 's3', documento_id: 'zzz', vista: [1, 'x', 0], probar: null, objeto: null, nombre: null, mensaje: '' }, 's1', ['abc123']);
  assert.deepEqual(otra, { documento: 'zzz', abrir: true, pieza: null, vista: null, probar: null, objeto: null, nombre: null, mensaje: null });
});
