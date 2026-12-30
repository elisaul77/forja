// Simular la impresión (ADR 0045): orientación, reparto en platos, laminado y tiempos.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Laminador, MACIZO, PARED, RELLENO, acumular, cajaDe, capasDeMuestra, costeCapa, cruzarTramos, desplazar, encadenar, guionRapido,
  haciaAbajo, girarZ, medirContorno, numeroCapas, orientar, puntoEn, recorridoCapa, repartir, restarTramos, resumirRecorrido,
  textoDuracion, tramos, transformar,
} from '../../app/web/static/js/impresion-core.js';

const CARAS = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
function caja(x, y, z, w, d, h, { hueco = false } = {}) {
  const v = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]
    .map((p) => [x + p[0] * w, y + p[1] * d, z + p[2] * h]);
  return CARAS.flatMap((t) => (hueco ? [...t].reverse() : t).flatMap((i) => v[i]));
}
const malla = (...cajas) => new Float32Array(cajas.flat());
const cerca = (a, b, e = 1e-3) => assert.ok(Math.abs(a - b) < e, `${a} ≠ ${b}`);
const OPC = { alto: 0.2, ancho: 0.42 };

test('el corte de un cubo es un cuadrado cerrado con el material a la izquierda', () => {
  const [c, ...resto] = encadenar(new Laminador(malla(caja(0, 0, 0, 20, 20, 10))).cortar(5.03));
  assert.equal(resto.length, 0);
  assert.equal(c.cerrado, true);
  const { area, largo } = medirContorno(c);
  cerca(area, 400); cerca(largo, 80);
  cerca(medirContorno(desplazar(c, 1)).area, 18 * 18); // desplazar entra en el material
});

test('un agujero gira al revés y no se rellena', () => {
  const l = new Laminador(malla(caja(0, 0, 0, 20, 20, 10), caja(5, 5, -1, 10, 10, 12, { hueco: true })));
  const segs = l.cortar(5);
  assert.deepEqual(encadenar(segs).map((c) => Math.round(medirContorno(c).area)).sort((a, b) => a - b), [-100, 400]);
  assert.deepEqual(tramos(segs, 0, 1).get(10).map(Math.round), [0, 5, 15, 20]);
});

test('dos sólidos solapados se funden en un solo tramo', () => {
  const l = new Laminador(malla(caja(0, 0, 0, 10, 10, 10), caja(5, 0, 0, 10, 10, 10)));
  assert.deepEqual(tramos(l.cortar(5), 0, 1).get(5).map(Math.round), [0, 15]);
});

test('una malla abierta no inventa relleno', () => {
  assert.equal(tramos([0, 0, 0, 10], 0, 1).size, 0);
});

test('fuera de la pieza no hay corte', () => {
  const l = new Laminador(malla(caja(0, 0, 0, 20, 20, 10)));
  assert.equal(l.cortar(-1).length + l.cortar(10).length + l.cortar(99).length, 0);
  assert.equal(numeroCapas(l, 0.2), 50);
  assert.equal(new Laminador(new Float32Array(0)).cortar(0).length, 0);
});

test('restar y cruzar tramos', () => {
  assert.deepEqual(restarTramos([0, 10], [2, 4, 6, 12]), [0, 2, 4, 6]);
  assert.deepEqual(restarTramos([0, 10], []), [0, 10]);
  assert.deepEqual(cruzarTramos([0, 10, 20, 30], [5, 25]), [5, 10, 20, 25]);
});

test('la primera y la última capa son macizas; en medio, paredes y rejilla', () => {
  const l = new Laminador(malla(caja(0, 0, 0, 30, 30, 10)));
  const mm = (n) => resumirRecorrido(recorridoCapa(l, n, OPC)).mm;
  assert.ok(mm(0)[MACIZO] > 1500 && mm(49)[MACIZO] > 1500);
  assert.equal(mm(0)[RELLENO], 0);
  assert.ok(mm(25)[RELLENO] > 100 && mm(25)[MACIZO] === 0);
  cerca(mm(25)[PARED], 4 * (30 - 0.42) + 4 * (30 - 3 * 0.42), 0.5);
});

test('un escalón se cierra con macizo solo donde encima hay aire', () => {
  const l = new Laminador(malla(caja(0, 0, 0, 40, 40, 5), caja(0, 0, 5, 20, 40, 5)));
  const r = recorridoCapa(l, 23, OPC);
  let izquierda = 0;
  let derecha = 0;
  for (let i = 0; i < r.tipos.length; i++) if (r.tipos[i] === MACIZO) {
    const x = (r.segs[i * 4] + r.segs[i * 4 + 2]) / 2;
    if (x > 20.5) derecha += r.largo[i + 1] - r.largo[i]; else izquierda += r.largo[i + 1] - r.largo[i];
  }
  assert.ok(derecha > 1000, `${derecha}`);
  assert.ok(izquierda < derecha * 0.05, `${izquierda}`);
});

test('el recorrido no se sale de la pieza y la boquilla lo sigue entero', () => {
  const r = recorridoCapa(new Laminador(malla(caja(0, 0, 0, 20, 20, 10))), 0, OPC);
  assert.ok(r.segs.every((v) => v > 0.1 && v < 19.9));
  const total = r.largo[r.largo.length - 1];
  assert.equal(puntoEn(r, 0).indice, 0);
  const fin = puntoEn(r, total);
  cerca(fin.x, r.segs[r.segs.length - 2]); cerca(fin.y, r.segs[r.segs.length - 1]);
  assert.equal(puntoEn({ segs: [], largo: [0] }, 0), null);
});

test('haciaAbajo lleva la dirección elegida al plato sin deformar', () => {
  for (const d of [[0, 0, -1], [0, 0, 1], [1, 0, 0], [0, -1, 0], [0.6, 0, 0.8], [0.36, 0.48, -0.8]]) {
    const m = girarZ(haciaAbajo(d), 0.7);
    transformar(new Float32Array(d), m).forEach((v, i) => cerca(v, [0, 0, -1][i], 1e-5));
    cerca(m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]), 1, 1e-9);
  }
});

test('una placa de canto se tumba y una pieza bien puesta se queda', () => {
  assert.equal(Math.abs(orientar(malla(caja(0, 0, 0, 2, 40, 40))).abajo[0]), 1);
  assert.deepEqual(orientar(malla(caja(0, 0, 0, 40, 40, 2))).abajo, [0, 0, -1]);
  const mesa = orientar(malla(caja(0, 0, 10, 40, 40, 3), caja(18, 18, 0, 4, 4, 10))); // tablero arriba
  assert.deepEqual(mesa.abajo, [0, 0, 1]);
});

test('reparto: nada se pisa ni se sale, y lo que no cabe va aparte y avisado', () => {
  const rects = Array.from({ length: 60 }, (_, i) => [10 + (i * 37) % 60, 10 + (i * 53) % 45]);
  rects.push([300, 20], [215, 30]);
  const { lugares, platos } = repartir(rects, 220, 220, 4);
  const puestos = lugares.map((l, i) => ({ ...l, w: rects[i][l.girado ? 1 : 0], h: rects[i][l.girado ? 0 : 1] }));
  assert.deepEqual(puestos.filter((p) => !p.cabe).map((p) => p.w), [300]);
  for (const p of puestos) {
    assert.ok(p.plato < platos);
    if (p.cabe) assert.ok(p.x > -1e-6 && p.y > -1e-6 && p.x + p.w < 220.001 && p.y + p.h < 220.001);
    for (const q of puestos) if (q !== p && q.plato === p.plato) {
      assert.ok(p.x + p.w + 3.99 <= q.x || q.x + q.w + 3.99 <= p.x || p.y + p.h + 3.99 <= q.y || q.y + q.h + 3.99 <= p.y, 'piezas a menos de 4 mm');
    }
  }
});

test('tiempo y material de un cubo de 20 mm son razonables', () => {
  const l = new Laminador(malla(caja(0, 0, 0, 20, 20, 20)));
  const capas = numeroCapas(l, 0.2);
  const tomas = capasDeMuestra(capas).map((n) => [n, costeCapa(resumirRecorrido(recorridoCapa(l, n, { ...OPC, densidad: 0.1 })), OPC)]);
  const { segundos, gramos } = acumular(tomas, capas);
  assert.equal(segundos.length, capas + 1);
  assert.ok(gramos[capas] > 2 && gramos[capas] < 5, `${gramos[capas]} g`);
  assert.ok(segundos[capas] / 60 > 10 && segundos[capas] / 60 < 30, `${segundos[capas] / 60} min`);
  assert.ok(segundos.every((v, i) => !i || v >= segundos[i - 1]));
});

test('el guion rápido cubre todas las capas una sola vez', () => {
  for (const capas of [1, 5, 71, 73, 220, 1250]) {
    const g = guionRapido(capas);
    let n = 0;
    for (const p of g) { assert.equal(p.capa, n); n += p.grupo; }
    assert.equal(n, capas);
    assert.ok(g.length <= 73);
  }
});

test('textos de duración', () => {
  assert.deepEqual([20, 45 * 60, 3 * 3600 + 5 * 60, 7199].map(textoDuracion), ['1 min', '45 min', '3 h 05 min', '2 h 00 min']);
  assert.deepEqual(cajaDe(malla(caja(1, 2, 3, 4, 5, 6))), [1, 2, 3, 5, 7, 9]);
});
