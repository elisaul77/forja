import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expresion, muelle, recorte, suavizar } from '../../app/web/static/js/avatar-core.js';

test('la cara del robot dice lo mismo que la persona', () => {
  const quieta = expresion({}); assert.equal(quieta.i.abierto, 1); assert.equal(quieta.boca.abre, 0); assert.equal(quieta.boca.curva, 0);
  const guiño = expresion({ eyeBlinkLeft: 0.8 }); assert.equal(guiño.i.abierto, 0); assert.equal(guiño.d.abierto, 1);
  assert.equal(expresion({ eyeBlinkLeft: 0.12, eyeBlinkRight: 0.2 }).i.abierto, 1, 'el ruido de la cámara no cierra los ojos');
  assert.ok(expresion({ mouthSmileLeft: 0.9, mouthSmileRight: 0.9 }).boca.curva > 0.9); assert.ok(expresion({ mouthFrownLeft: 0.6, mouthFrownRight: 0.6 }).boca.curva < -0.9);
  assert.ok(expresion({ jawOpen: 0.7 }).boca.abre === 1 && expresion({ jawOpen: 0.7, mouthClose: 0.6 }).boca.abre < 0.5);
  assert.ok(expresion({ eyeLookOutLeft: 0.8, eyeLookInRight: 0.8 }).mira[0] > 0.9, 'mira hacia su izquierda');
});
test('suaviza sin pasarse y el muelle de la antena acaba quieto', () => {
  const b = suavizar(expresion({}), expresion({ jawOpen: 1, mouthSmileLeft: 1 }), 0.5); assert.ok(b.boca.abre > 0.7 && b.boca.abre < 1); assert.ok(b.boca.curva > 0 && b.boca.curva < 0.6);
  const m = muelle(); let max = 0; let q; for (let i = 0; i < 300; i++) { q = m(10, 0, 1 / 30); max = Math.max(max, q[0]); }
  assert.ok(max > 11 && max < 20, 'se pasa un poco, como un muelle'); assert.ok(Math.abs(q[0] - 10) < 0.05); assert.ok(Math.abs(m(10, 0, 5)[0]) < 50, 'ni una pausa larga lo rompe');
});
test('recorta por el centro para una historia o para un vídeo', () => {
  assert.deepEqual(recorte(960, 1280, 9, 16), [120, 0, 720, 1280]); assert.deepEqual(recorte(1280, 960, 16, 9), [0, 120, 1280, 720]);
});
