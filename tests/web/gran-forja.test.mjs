// ADR 0048: lo que no se ve de la Forja como lugar (almacén, viaje en el tiempo, mover con la mano, escala).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as almacen from '../../app/web/static/js/almacen-core.js';
import { conMiniatura, motivo, paso, puntoEn, tramo } from '../../app/web/static/js/tiempo-core.js';
import { anguloEntre, avanceEnEje, circulo, corteConPlano, ejeDe, nombreHumano, vaiven } from '../../app/web/static/js/mover-core.js';
import { ejeEnPose } from '../../app/web/static/js/assembly-motion.js';
import { material, medidas, parecido } from '../../app/web/static/js/escala-core.js';

const cerca = (a, b, e = 1e-6) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < e, `${a} ≠ ${b}`));
const tri = (z) => [0, 0, z, 1, 0, z, 0, 1, z];

/** Rejilla ondulada de n × n cuadros, dos triángulos cada uno. */
function manta(n) {
  const p = [];
  const v = (i, j) => [i, j, Math.sin(i / 9) * 6];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) p.push(...v(i, j), ...v(i + 1, j), ...v(i, j + 1), ...v(i + 1, j), ...v(i + 1, j + 1), ...v(i, j + 1));
  return new Float32Array(p);
}

test('almacén: una malla pesada se aligera sin salirse de su caja; una ligera no se toca', () => {
  const posiciones = manta(200);
  const n = posiciones.length / 9;
  const caja = almacen.cajaDe(posiciones);
  const ligera = almacen.aligerar({ posiciones, pieza: new Uint16Array(n) }, caja, 8000);
  assert.ok(ligera.posiciones.length / 9 < n / 3, `${ligera.posiciones.length / 9} de ${n}`);
  assert.ok(ligera.posiciones.length > 0);
  for (const x of ligera.posiciones) assert.ok(Number.isFinite(x));
});

test('almacén: buscar mira también las piezas de dentro y no distingue tildes ni guiones bajos', () => {
  const doc = { nombre: 'dragon_completo.step' };
  assert.ok(almacen.encaja(doc, 'dragón comp', []).si);
  assert.ok(almacen.encaja(doc, 'vertebra', ['vertebra_1', 'cola']).dentro === 'vertebra_1');
  assert.ok(!almacen.encaja(doc, 'tuerca', ['cola']).si);
  assert.equal(almacen.aleacionDe('una pieza'), almacen.aleacionDe('una pieza'));
  assert.ok(almacen.ALEACIONES.includes(almacen.aleacionDe('lo que sea')));
});

test('almacén: el orden no toca la lista recibida', () => {
  const docs = [{ id: 'a', nombre: 'zeta', actualizado: '2026-01-01' }, { id: 'b', nombre: 'alfa', actualizado: '2026-02-01' }];
  assert.deepEqual(almacen.ordenar(docs, 'reciente').map((d) => d.id), ['b', 'a']);
  assert.deepEqual(almacen.ordenar(docs, 'nombre').map((d) => d.id), ['b', 'a']);
  assert.deepEqual(docs.map((d) => d.id), ['a', 'b']);
});

test('tiempo: el paso separa lo que queda, lo que nace y lo que se va', () => {
  const p = paso(new Float32Array([...tri(0), ...tri(5)]), new Float32Array([...tri(0), ...tri(9), ...tri(12)]));
  assert.deepEqual([p.quedan, p.nacen, p.mueren].map((x) => x.posiciones.length / 9), [1, 2, 1]);
  assert.deepEqual([...p.nacen.de], [1, 2]);
  assert.deepEqual([...p.mueren.posiciones], tri(5));
});

test('tiempo: el punto de la línea dice entre qué versiones se está', () => {
  assert.deepEqual(tramo(0, 4), { desde: 0, hasta: 1, k: 0 });
  assert.deepEqual(tramo(3, 4), { desde: 2, hasta: 3, k: 1 });
  assert.deepEqual(tramo(1.25, 4), { desde: 1, hasta: 2, k: 0.25 });
  assert.deepEqual(tramo(99, 4), tramo(3, 4));
  assert.equal(puntoEn(0, 5), 0);
  assert.equal(puntoEn(1e4, 5), 4);
  for (let t = 0, previo = 0; t < 20; t += 0.1) { const x = puntoEn(t, 5); assert.ok(x >= previo - 1e-9); previo = x; }
  assert.deepEqual(conMiniatura(3, 9), [0, 1, 2]);
  const pocas = conMiniatura(50, 6);
  assert.equal(pocas[0], 0); assert.equal(pocas.at(-1), 49); assert.ok(pocas.length <= 6);
});

test('tiempo: los mensajes automáticos se dicen con palabras; los de una persona, tal cual', () => {
  assert.equal(motivo('deshacer 0ba0f09a6c33'), 'Se deshizo el cambio anterior');
  assert.equal(motivo('actualizar documento'), '');
  assert.equal(motivo('más margen para el cable'), 'Más margen para el cable');
});

test('mover: el eje sale del borde de un agujero, de una arista o de una cara', () => {
  const aro = Array.from({ length: 25 }, (_, i) => [10 + 5 * Math.cos(i * Math.PI / 12), 20, 3 + 5 * Math.sin(i * Math.PI / 12)]);
  const c = circulo(aro);
  cerca(c.centro, [10, 20, 3]); assert.ok(Math.abs(c.radio - 5) < 1e-6);
  const e = ejeDe({ punto: [15, 20, 3], arista: { puntos: aro, huella: { subtipo: 'CIRCLE' } } });
  cerca(e.origen, [10, 20, 3]); cerca(e.eje, [0, 1, 0]);
  assert.match(e.texto, /círculo de 10 mm/);
  cerca(ejeDe({ punto: [0, 0, 0], arista: { puntos: [[1, 1, 5], [1, 1, 0]], huella: { subtipo: 'LINE' } } }).eje, [0, 0, 1]);
  cerca(ejeDe({ punto: [4, 5, 6], normal: [0, 0, -1] }).origen, [4, 5, 6]);
  assert.equal(circulo([[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]]), null);
  assert.equal(ejeDe(null), null);
});

test('mover: arrastrar se convierte en grados o en milímetros', () => {
  assert.ok(Math.abs(anguloEntre([0, 0, 0], [0, 0, 1], [1, 0, 7], [0, 1, 0]) - 90) < 1e-9);
  cerca(corteConPlano([0, 0, 2], [0, 0, 1], [3, 4, 10], [0, 0, -1]), [3, 4, 2]);
  assert.equal(corteConPlano([0, 0, 0], [0, 0, 1], [0, 0, 5], [1, 0, 0.01]), null, 'de canto no hay corte fiable');
  assert.ok(Math.abs(avanceEnEje([0, 0, 0], [1, 0, 0], [7, 0, 10], [0, 0, -1]) - 7) < 1e-9);
  assert.equal(avanceEnEje([0, 0, 0], [1, 0, 0], [0, 0, 0], [1, 0, 0]), null);
  assert.equal(vaiven(0, [-10, 75]), 0); assert.equal(vaiven(9, [-10, 75]), 0);
});

test('mover: el eje de una articulación viaja con las piezas de las que cuelga', () => {
  const base = { id: 'base', tipo: 'giro', padre: 'a', hijo: 'b', origen: [0, 0, 0], eje: [0, 0, 1], limites: [-180, 180] };
  const codo = { id: 'codo', tipo: 'giro', padre: 'b', hijo: 'c', origen: [10, 0, 0], eje: [1, 0, 0], limites: [-90, 90] };
  const e = ejeEnPose({ piezas: ['a', 'b', 'c'], articulaciones: [base, codo] }, codo, { base: 90, codo: 0 });
  cerca(e.origen, [0, 10, 0]); cerca(e.eje, [0, 1, 0]);
});

test('nombres y medidas para personas', () => {
  assert.equal(nombreHumano('holgura_radial'), 'Holgura radial');
  assert.equal(nombreHumano('diametro'), 'Diámetro');
  assert.equal(medidas([0, 97, 0, 94, 0, 54]), '97 × 94 × 54 mm');
  assert.match(medidas([0, 4070, 0, 1730, 0, 1530]), / m$/);
  assert.equal(material(0), null);
  assert.match(material(1000), /^1 cm³, 1,2 g/);
  assert.equal(parecido([0, 48, 0, 14, 0, 14]).id, 'pila');
  assert.equal(parecido([0, 900, 0, 1, 0, 1]).id, 'balon');
});
