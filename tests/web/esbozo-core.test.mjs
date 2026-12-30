// Esbozar y hoja en blanco (ADR 0052): leer un trazo a mano, medir una cara y levantar un contorno.
import test from 'node:test';
import assert from 'node:assert/strict';
import { caraPlana } from '../../app/web/static/js/cara-core.js';
import { cuerpos, reducir, scriptDe } from '../../app/web/static/js/hoja-core.js';
import { contorno, encajar, entender } from '../../app/web/static/js/trazo-core.js';

let semilla = 7;
const azar = () => { semilla = (semilla * 16807) % 2147483647; return semilla / 2147483647 - 0.5; };
/** El contorno de una forma recorrido con pulso humano, solo su primera `parte`. */
function trazo(puntos, parte = 1, temblor = 0.5) {
  const l = [];
  puntos.forEach((a, i) => {
    const b = puntos[(i + 1) % puntos.length];
    const n = Math.max(2, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5));
    for (let k = 0; k < n; k++) l.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  });
  let [dx, dy] = [0, 0];
  return l.slice(0, Math.round(l.length * parte)).map(([x, y]) => { dx = dx * 0.85 + azar() * temblor; dy = dy * 0.85 + azar() * temblor; return [x + dx, y + dy]; });
}
const cerca = (a, b, tol, que) => assert.ok(Math.abs(a - b) <= tol, `${que}: ${a} y no ${b}`);

/** Caja de `w`×`h`×`g` con la cara de arriba en z = g; solo hacen falta sus triángulos. */
function caja(w, h, g) {
  const [x, y] = [w / 2, h / 2];
  const c = [[-x, -y, 0], [x, -y, 0], [x, y, 0], [-x, y, 0], [-x, -y, g], [x, -y, g], [x, y, g], [-x, y, g]];
  const q = (a, b, d, e) => [c[a], c[b], c[d], c[a], c[d], c[e]].flat();
  return Float32Array.from([...q(4, 5, 6, 7), ...q(0, 3, 2, 1), ...q(0, 1, 5, 4), ...q(1, 2, 6, 5), ...q(2, 3, 7, 6), ...q(3, 0, 4, 7)]);
}

test('media circunferencia basta para saber qué círculo es', () => {
  const { forma } = entender(trazo(contorno({ tipo: 'circulo', c: [5, 3], d: 18 }), 0.55));
  assert.equal(forma.tipo, 'circulo');
  cerca(forma.d, 18, 1.6, 'diámetro'); cerca(forma.c[0], 5, 0.9, 'centro x'); cerca(forma.c[1], 3, 0.9, 'centro y');
});

test('cada forma dibujada entera se reconoce', () => {
  for (const f of [{ tipo: 'rect', c: [0, 0], w: 30, h: 16, ang: 0 }, { tipo: 'ranura', c: [0, 0], l: 34, d: 10, ang: 0 }, { tipo: 'hexagono', c: [2, 1], s: 20, ang: 0 }]) {
    assert.equal(entender(trazo(contorno(f))).forma.tipo, f.tipo, f.tipo);
  }
  assert.equal(entender([[0, 0], [5, 0.1], [10, -0.1], [20, 0.2], [30, 0]]).forma.tipo, 'linea');
});

test('en la hoja en blanco también valen contornos y curvas libres', () => {
  const ele = entender(trazo([[0, 0], [40, 0], [40, 12], [14, 12], [14, 30], [0, 30]]), { libre: true }).forma;
  assert.equal(ele.tipo, 'poligono');
  assert.equal(ele.puntos.length, 6);
  const curva = Array.from({ length: 120 }, (_, i) => { const t = i / 120 * Math.PI * 2; const r = 20 + 6 * Math.cos(3 * t); return [r * Math.cos(t), r * Math.sin(t)]; });
  assert.equal(entender(curva, { libre: true }).forma.tipo, 'curva');
});

test('una cara se mide en la malla y lo dibujado casi en su centro acaba en su centro', () => {
  const cara = caraPlana(caja(80, 50, 6), 0);
  assert.deepEqual(cara.n.map(Math.round), [0, 0, 1]);
  assert.deepEqual([cara.ancho, cara.alto].map(Math.round).sort((a, b) => b - a), [80, 50]);
  const { forma, razones } = encajar({ tipo: 'circulo', c: [0.6, -0.5], d: 10.2 }, cara, { tol: 1.5 });
  cerca(Math.hypot(...forma.c), 0, 1e-6, 'centro');
  assert.ok(razones.join().includes('centro'));
});

test('reducir un contorno en L deja la misma pared en todos los lados', () => {
  const { puntos } = reducir({ tipo: 'poligono', puntos: [[0, 0], [40, 0], [40, 12], [14, 12], [14, 30], [0, 30]] }, 2);
  assert.deepEqual(puntos.map((p) => p.map(Math.round)), [[2, 2], [38, 2], [38, 10], [12, 10], [12, 28], [2, 28]]);
});

test('cada cuerpo sale con un script con sus deslizadores y sin nada escrito por la persona', () => {
  const formas = [{ tipo: 'circulo', c: [0, 0], d: 40 }, { tipo: 'rect', c: [0, 0], w: 80, h: 50, ang: 0 }, { tipo: 'poligono', puntos: [[0, 0], [40, 0], [40, 12], [14, 12], [14, 30], [0, 30]] }];
  for (const f of formas) for (const c of cuerpos(f)) {
    const { codigo } = scriptDe(f, c);
    assert.match(codigo, /^PARAMETROS = \{$/m);
    assert.match(codigo, /^resultado = /m, `${f.tipo} ${c.id}`);
    assert.doesNotMatch(codigo, /NaN|undefined|Infinity/);
  }
  assert.ok(cuerpos({ tipo: 'circulo', c: [0, 0], d: 3 }).every((c) => !c.pared), 'algo muy pequeño no se vacía');
});
