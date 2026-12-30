// Poner a prueba una pieza (ADR 0046): elementos finitos contra la teoría de vigas, y rotura.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Pieza, cubicar, indices, mandar, nodosCriticos, nodosDeCaras } from '../../app/web/static/js/fem-core.js';
import { Trozo, agruparCaras, elegirAgarre, elegirSujecion, grieta, redondo, romper, teselar, textoKilos } from '../../app/web/static/js/rotura-core.js';

const CARAS = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
const caja = (w, d, h, x = 0) => {
  const v = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]].map((p) => [x + p[0] * w, p[1] * d, p[2] * h]);
  return new Float32Array(CARAS.flatMap((t) => t.flatMap((i) => v[i])));
};
/** Barra a lo largo de X, sujeta por x = 0. */
function barra(L, b, h, cubos) {
  const rejilla = cubicar(caja(L, b, h), cubos);
  const pieza = new Pieza(rejilla, nodosDeCaras(rejilla, new Float32Array([0, 0, 0, 0, b, 0, 0, b, h, 0, 0, 0, 0, b, h, 0, 0, h])));
  const m = rejilla.n.map((v) => v + 1);
  const nodo = (...p) => { const [x, y, z] = p.map((v, k) => Math.round((v - rejilla.origen[k]) / rejilla.h)); return x + m[0] * (y + m[1] * z); };
  return { pieza, rejilla, nodo };
}
const PLA = { hilo: 50, capas: 27 };

test('una barra en voladizo flecta y se tensa como dice la teoría', () => {
  const [L, b, h] = [100, 10, 10];
  const { pieza, nodo } = barra(L, b, h, 2000);
  const r = pieza.resolver([L, b / 2, h / 2]);
  const { mover, tension } = pieza.campos(r.u);
  const I = b * h ** 3 / 12;
  const flecha = L ** 3 / (3 * I) + L / (5 / 6 * (1 / 2.7) * b * h); // E = 1
  assert.ok(Math.abs(mover[nodo(L, b / 2, h / 2) * 9 + 8] / flecha - 1) < 0.04);
  assert.ok(Math.abs(Math.abs(tension[nodo(L / 2, b / 2, h) * 18 + 12]) / ((L / 2) * (h / 2) / I) - 1) < 0.03);
});

test('una tira esbelta no se vuelve rígida: la diagonal no lleva un muelle a tierra', () => {
  const [L, b, h] = [100, 4, 1.5];
  const { pieza, nodo } = barra(L, b, h, 5000);
  const { mover } = pieza.campos(pieza.resolver([L, b / 2, h / 2]).u);
  assert.ok(Math.abs(mover[nodo(L, b / 2, h / 2) * 9 + 8] / (L ** 3 / (3 * b * h ** 3 / 12)) - 1) < 0.05);
});

test('un trozo que no toca la sujeción se deja fuera en vez de volver loco al sistema', () => {
  const dos = new Float32Array([...caja(20, 10, 10), ...caja(10, 10, 10, 40)]);
  const rejilla = cubicar(dos, 600);
  const pieza = new Pieza(rejilla, nodosDeCaras(rejilla, new Float32Array([0, 0, 0, 0, 10, 0, 0, 10, 10])));
  assert.ok(pieza.total < rejilla.llenos);
  assert.ok(pieza.resolver([20, 5, 5]).error < 1e-4);
});

test('las caras se agrupan como las ve una persona y se elige la que más palanca deja', () => {
  const pos = caja(100, 10, 10);
  const caras = agruparCaras(pos);
  assert.equal(caras.caras.length, 6);
  const s = elegirSujecion(pos, caras);
  assert.equal(Math.abs(s.normal[0]), 1);
  assert.ok(Math.abs(s.palanca - 100) < 1e-3);
  assert.ok(Math.abs(elegirAgarre(pos, s)[0] - (s.normal[0] < 0 ? 100 : 0)) < 1e-3);
  // Un cilindro de 32 lados: dos tapas y una sola pared.
  const c = [];
  for (let i = 0; i < 32; i++) {
    const [a, b] = [i, i + 1].map((k) => [5 * Math.cos(k * Math.PI / 16), 5 * Math.sin(k * Math.PI / 16)]);
    c.push(...a, 0, ...b, 0, ...b, 8, ...a, 0, ...b, 8, ...a, 8, 0, 0, 8, ...a, 8, ...b, 8, 0, 0, 0, ...b, 0, ...a, 0);
  }
  assert.equal(agruparCaras(new Float32Array(c)).caras.length, 3);
});

test('teselar respeta el área y deja las aristas cortas', () => {
  const pos = caja(30, 10, 4);
  const { normales, grupo } = agruparCaras(pos);
  const t = teselar(pos, normales, grupo, 3);
  let area = 0;
  let larga = 0;
  for (let i = 0; i < t.pos.length; i += 9) {
    const [a, b, c] = [0, 3, 6].map((k) => [...t.pos.subarray(i + k, i + k + 3)]);
    const u = b.map((v, k) => v - a[k]); const w = c.map((v, k) => v - a[k]);
    area += Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
    larga = Math.max(larga, Math.hypot(...u), Math.hypot(...w));
  }
  assert.ok(Math.abs(area - 2 * (300 + 120 + 40)) < 0.01);
  assert.ok(larga <= 3.0001);
});

test('rompe junto a la sujeción, con la fuerza de la teoría, y antes si las capas van de través', () => {
  const [L, b, h] = [60, 8, 8];
  const { pieza, rejilla } = barra(L, b, h, 4000);
  const punto = [L, b / 2, h / 2];
  const r = pieza.resolver(punto, { tolerancia: 1e-4 });
  const { tension } = pieza.campos(r.u);
  const vale = nodosCriticos(pieza, punto, r.radio);
  const rotura = (eje) => { const i = indices(tension, [0, 0, 1], eje, PLA, new Float32Array(vale.length)); return { ...mandar(i, vale), i }; };
  const tumbada = rotura([0, 0, 1]);
  const dePie = rotura([1, 0, 0]);
  const teoria = PLA.capas * (b * h * h / 6) / L;
  assert.ok(Math.abs(1 / dePie.valor / teoria - 1) < 0.15, `${1 / dePie.valor} N frente a ${teoria} N`);
  assert.ok(tumbada.valor < dePie.valor * 0.75);
  // Partida por ahí, el trozo suelto es casi toda la barra.
  const m = rejilla.n[0] + 1;
  const p = [rejilla.origen[0] + (dePie.donde % m) * rejilla.h, b / 2, h / 2];
  assert.ok(p[0] < L * 0.12);
  const corte = romper(pieza, punto, p, [1, 0, 0]);
  assert.ok(corte.separa && corte.fraccion > 0.85 && corte.centro[0] > L * 0.45);
});

test('la grieta va entre capas si se tira de ellas, y si no, perpendicular a la tracción', () => {
  assert.deepEqual(grieta([0, 0, 10, 0, 0, 0], [0, 0, 1], PLA), { entreCapas: true, normal: [0, 0, 1] });
  const g = grieta([10, 0, 0, 0, 0, 0], [0, 0, 1], PLA);
  assert.equal(g.entreCapas, false);
  assert.ok(Math.abs(g.normal[0]) > 0.999);
});

test('el trozo cae, rebota y acaba quieto sobre el suelo', () => {
  const puntos = [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => [x * 5, y * 3, z * 2])));
  const t = new Trozo({ centro: [0, 0, 30], giro2: 9, puntos }, 0, 20);
  t.v = [15, 0, 0]; t.w = [1, 2, 0.5];
  for (let i = 0; i < 600 && !t.quieto; i++) t.paso(0.016);
  assert.ok(t.quieto);
  const bajo = Math.min(...puntos.map((p) => t.p[2] + t.girar(p)[2]));
  assert.ok(bajo > -0.6 && bajo < 0.3, `queda a ${bajo} mm`);
});

test('los rótulos usan cifras con sentido', () => {
  assert.equal(textoKilos(0.5 * 9.80665), '500 g');
  assert.equal(textoKilos(2.44 * 9.80665), '2,4 kg');
  assert.equal(textoKilos(88.7 * 9.80665), '89 kg');
  assert.equal(textoKilos(1500 * 9.80665), '1,5 t');
  assert.equal(redondo(37), 30);
  assert.equal(redondo(9.4), 10);
});
