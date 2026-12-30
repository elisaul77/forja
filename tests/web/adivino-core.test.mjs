// El adivino, las costumbres y ¿Y si…? (ADR 0052): qué se propone después de qué.
import test from 'node:test';
import assert from 'node:assert/strict';
import { aMedias, conNumeros, operacionesDe, primeros, proponer, rasgo } from '../../app/web/static/js/adivino-core.js';
import * as costumbre from '../../app/web/static/js/costumbres.js';
import { ideas, tanda } from '../../app/web/static/js/ysi-core.js';

const lazo = [[-40, -25], [40, -25], [40, 25], [-40, 25]];
const cara = (circulos = []) => ({ n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], origen: [0, 0, 6], lazos: [lazo], exterior: lazo, ancho: 80, alto: 50, circulos, redonda: null });
const agujero = (x, y, d = 5) => rasgo('agujero', { tipo: 'circulo', c: [x, y], d }, 'quitar', null);

test('tras un agujero en una esquina se proponen los otros tres', () => {
  const [p] = proponer({ ultimo: agujero(-32, -17), cara: cara(), grueso: 6 });
  assert.equal(p.clase, 'repetir');
  assert.deepEqual(p.rasgos.map((r) => r.c.map(Math.round).join()).sort(), ['-32,17', '32,-17', '32,17']);
});

test('una cara con tres de cuatro agujeros está a medias; con cuatro, no', () => {
  const tres = [agujero(-32, -17), agujero(32, -17), agujero(32, 17)];
  const falta = aMedias(cara(tres.map((r) => ({ c: r.c, d: 5 }))), tres);
  assert.deepEqual(falta.rasgos.map((r) => r.c.map(Math.round)), [[-32, 17]]);
  const todos = [...tres, agujero(-32, 17)];
  assert.ok(!aMedias(cara(todos.map((r) => ({ c: r.c, d: 5 }))), todos));
});

test('lo propuesto son operaciones de las que ya entiende el servidor', () => {
  const [op, ...resto] = operacionesDe([agujero(10, 5, 8)], cara(), 'solido_1', 100);
  assert.equal(resto.length, 0);
  assert.deepEqual([op.kind, op.piece, op.primitive, op.size[0]], ['subtract', 'solido_1', 'cylinder', 8]);
  assert.deepEqual(op.center.slice(0, 2), [10, 5]);
});

test('la medida se puede teclear', () => {
  assert.equal(conNumeros(agujero(0, 0, 5), '8').partes[0].forma.d, 8);
  const r = conNumeros(rasgo('cajeado', { tipo: 'rect', c: [0, 0], w: 30, h: 21, ang: 0 }, 'quitar', 8), '20x10');
  assert.deepEqual([r.partes[0].forma.w, r.partes[0].forma.h], [20, 10]);
});

test('una placa recién hecha empieza por cuatro agujeros con la medida de siempre', () => {
  const [p] = primeros(cara(), 6, 4.5);
  assert.equal(p.rasgos.length, 4);
  assert.ok(p.rasgos.every((r) => r.partes[0].forma.d === 4.5));
  assert.equal(primeros(cara(), 40).length, 0, 'un bloque grueso no');
});

test('lo aceptado sube, lo rechazado baja despacio, y las medidas se recuerdan', () => {
  const h = costumbre.vacias();
  costumbre.anotar(h, 'agujero', 'a', true);
  costumbre.anotar(h, 'agujero', 'b', false);
  assert.ok(costumbre.peso(h, 'agujero', 'a') > 1 && costumbre.peso(h, 'agujero', 'b') < 1);
  assert.equal(costumbre.peso(h, 'otro', 'a'), 1);
  const cambio = { id: 'x', manifest_state: 'applied', operations: [{ kind: 'subtract', primitive: 'cylinder', size: [3.4, 3.4, 9] }] };
  costumbre.aprenderDe(h, [cambio, cambio, { ...cambio, id: 'y', manifest_state: 'prepared' }]);
  assert.deepEqual(h.medidas.d, { 3.4: 1 }, 'cada cambio se cuenta una vez, y solo si se aplicó');
});

test('las ideas caben en un ensayo, dan números de verdad y otra tanda enseña otras', () => {
  const c = { ...cara(), lazos: [lazo] };
  const base = { ...c, n: [0, 0, -1], origen: [0, 0, 0] };
  const todas = ideas({ pieza: 'solido_1', cara: c, base, grueso: 20, caja: { min: [-40, -25, -14], tam: [80, 50, 20], diagonal: 96.5 } });
  assert.ok(todas.length > 8, `${todas.length} ideas`);
  for (const f of todas) {
    const ops = f.operaciones(f.valor?.defecto);
    assert.ok(ops.length >= 1 && ops.length <= 4, `${f.id}: ${ops.length}`);
    assert.doesNotMatch(JSON.stringify(ops), /null/, f.id);
    if (f.valor?.min !== undefined) assert.ok(f.valor.defecto >= f.valor.min && f.valor.defecto <= f.valor.max, f.id);
  }
  const [a, b] = [tanda(todas, 0, 8), tanda(todas, 1, 8)];
  assert.equal(new Set(a.map((f) => f.familia)).size, new Set(todas.map((f) => f.familia)).size, 'hay de todas las familias');
  assert.ok(b.some((f) => !a.includes(f)));
});
