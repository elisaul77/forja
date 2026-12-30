// Metal vivo y Vitrina (ADR 0044): qué cambió entre dos mallas y cómo se cuenta.
import test from 'node:test';
import assert from 'node:assert/strict';
import { huellas, pasoRejilla, piezasTocadas, superficieNueva, textoCambio, triangulosNuevos } from '../../app/web/static/js/metal-core.js';
import { CICLO, aperturaEn, datosDe, tituloDe } from '../../app/web/static/js/vitrina-core.js';

// Tira de `n` triángulos separados 10 mm en X.
const tira = (n, dz = () => 0) => Float32Array.from(Array.from({ length: n }, (_, i) => [
  i * 10, 0, dz(i), i * 10 + 5, 0, dz(i), i * 10, 5, dz(i)]).flat());

test('la misma malla no tiene triángulos nuevos, aunque cambie el orden', () => {
  const a = tira(50);
  const b = new Float32Array(a.length);
  for (let t = 0; t < 50; t++) b.set(a.subarray(t * 9, t * 9 + 9), (49 - t) * 9);
  assert.equal(triangulosNuevos(a, b).nuevos, 0);
  const girado = Float32Array.from([...a.slice(3, 9), ...a.slice(0, 3)]);
  assert.equal(huellas(girado)[0], huellas(a.slice(0, 9))[0], 'el vértice inicial no importa');
});

test('solo se marcan los triángulos que cambiaron', () => {
  const r = triangulosNuevos(tira(20), tira(20, (i) => (i === 3 || i === 17 ? 0.1 : 0)));
  assert.equal(r.nuevos, 2);
  assert.deepEqual([...r.marca].flatMap((m, i) => (m ? [i] : [])), [3, 17]);
});

test('el ruido de coma flotante no cuenta como cambio', () => {
  assert.equal(triangulosNuevos(tira(20), tira(20, () => 1e-4)).nuevos, 0);
});

test('sin malla anterior no hay comparación', () => {
  assert.equal(triangulosNuevos(null, tira(2)), null);
  assert.equal(triangulosNuevos(new Float32Array(0), tira(2)), null);
});

test('piezas tocadas, de la que más cambió a la que menos', () => {
  const piezas = [{ nombre: 'base', rangos: [[0, 4]] }, { nombre: 'tapa', rangos: [[4, 2], [8, 2]] }, { nombre: 'eje', rangos: [[6, 2]] }];
  assert.deepEqual(piezasTocadas(piezas, Uint8Array.from([1, 0, 0, 0, 1, 1, 0, 0, 1, 0])), ['tapa', 'base']);
});

test('la frase separa lo nuevo, lo cambiado y lo quitado', () => {
  assert.equal(textoCambio({ antes: ['base', 'pin'], ahora: ['base', 'tapa'], tocadas: ['tapa', 'base'], nuevos: 9 }),
    'Nuevo: tapa · Cambió: base · Quitado: pin');
  assert.equal(textoCambio({ antes: ['a', 'b', 'c', 'd'], ahora: ['a', 'b', 'c', 'd'], tocadas: ['a', 'b', 'c', 'd'], nuevos: 4 }), 'Cambió: a, b y 2 más');
  assert.equal(textoCambio({ nuevos: 3 }), 'La geometría cambió', 'documento sin piezas con nombre');
  assert.equal(textoCambio({ antes: ['a'], ahora: ['a'] }), '', 'sin cambios no se dice nada');
});

test('el cuadro de la rejilla es 1, 10, 100… según el tamaño', () => {
  assert.deepEqual([3, 20, 60, 300, 900, NaN].map(pasoRejilla), [1, 1, 10, 10, 100, 1]);
});

test('Vitrina: el ciclo empieza y acaba con las piezas juntas', () => {
  for (const t of [0, 6.9, 15.8, CICLO - 0.01, CICLO]) assert.ok(Math.abs(aperturaEn(t)) < 1e-9, `t=${t}`);
  assert.ok(aperturaEn(11) > 0.5 && aperturaEn(11) <= 1);
});

test('Vitrina: título legible y datos del documento', () => {
  assert.equal(tituloDe('formula_1_concepto_escala_1_10.step'), 'Formula 1 concepto escala 1:10');
  assert.equal(tituloDe('Juego de ajedrez paramétrico.STEP'), 'Juego de ajedrez paramétrico');
  assert.equal(tituloDe('.stl'), 'Sin nombre');
  assert.deepEqual(datosDe({ bbox: [0, 10, -5, 5, 0, 2.5], solidos: 1, volumen: 2500 }), [['Medidas', '10 × 10 × 2,5 mm'], ['Material', '2,5 cm³']]);
});

test('al trocear de nuevo una cara solo cuenta como nueva la superficie que antes no existía', () => {
  const cara = Float32Array.from([0, 0, 0, 10, 0, 0, 0, 10, 0]);
  // La misma cara en otros dos triángulos, y una pared.
  const ahora = Float32Array.from([0, 0, 0, 5, 0, 0, 0, 10, 0, 5, 0, 0, 10, 0, 0, 0, 10, 0, 2, 2, 0, 3, 2, 0, 2, 2, -4]);
  const { marca } = triangulosNuevos(cara, ahora);
  assert.deepEqual([...marca], [1, 1, 1]);
  assert.deepEqual([...superficieNueva(cara, ahora, marca)], [0, 0, 1]);
  // Si todo sigue en los mismos planos se enseña el cambio entero, no nada.
  assert.deepEqual([...superficieNueva(cara, ahora.slice(0, 18), Uint8Array.of(1, 1))], [1, 1]);
});
