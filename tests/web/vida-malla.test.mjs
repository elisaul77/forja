// Dar vida (ADR 0051): partir mallas, medir distancias y encontrar agujeros, ejes y bolas.
import test from "node:test";
import assert from "node:assert/strict";
import { ejesComunes, partes, preparar, revivir, vecinos } from "../../app/web/static/js/vida-malla.js";
import { aro, caja, cilindro, juntar, torno } from "./_solidos.mjs";

const cerca = (a, b, m = 0.03) => assert.ok(Math.abs(a - b) <= m, `${a} frente a ${b}`);

test("una malla con dos piezas sueltas se parte en dos, y el hueco de una caja va con ella", () => {
  const a = caja([0, 0, 0], [10, 10, 10]); const b = caja([20, 0, 0], [30, 10, 10]);
  assert.equal(partes(juntar(a, b)).length, 2);
  const dentro = caja([2, 2, 2], [8, 8, 8]); // al revés: es un hueco
  for (let i = 0; i < dentro.length; i += 9) for (let k = 0; k < 3; k++) [dentro[i + 3 + k], dentro[i + 6 + k]] = [dentro[i + 6 + k], dentro[i + 3 + k]];
  const [una, ...otras] = partes(juntar(a, dentro));
  assert.equal(una.length, 24); assert.equal(otras.length, 0);
});

test("volumen, centro y distancia con signo", () => {
  const p = revivir(preparar(caja([0, 0, 0], [20, 10, 6])));
  cerca(p.volumen, 1200, 0.5); [10, 5, 3].forEach((v, k) => cerca(p.centro[k], v));
  cerca(p.forma.distancia(10, 5, 6.3), 0.3, 0.03); cerca(p.forma.distancia(10, 5, 5.7), -0.3, 0.03);
  cerca(p.forma.exacta(23, 14, 3, 20), 5, 0.01);
});

test("ve el agujero de un aro y el eje que entra en él, con su holgura", () => {
  const a = preparar(aro(3.1, 8, 0, 6)); const e = preparar(cilindro(3, -10, 12));
  const hueco = a.cilindros.find((c) => c.hueco); cerca(hueco.r, 3.1); cerca(Math.abs(hueco.eje[2]), 1, 1e-3);
  const [comun] = ejesComunes(a.cilindros, e.cilindros);
  cerca(comun.holgura, 0.1); cerca(comun.largo, 6, 0.1); assert.ok(!comun.corto);
});

test("una esfera es una bola y un cilindro no", () => {
  const media = Array.from({ length: 25 }, (_, i) => { const a = -Math.PI / 2 + i / 24 * Math.PI; return [Math.max(0, 5 * Math.cos(a)), 5 * Math.sin(a)]; });
  const b = preparar(torno(media, { en: [1, 2, 3] })); assert.ok(b.bolas.length >= 1); cerca(b.bolas[0].r, 5, 0.06); [1, 2, 3].forEach((v, k) => cerca(b.bolas[0].c[k], v, 0.06));
  assert.equal(preparar(cilindro(5, 0, 20)).bolas.length, 0);
});

test("los vecinos son solo los puntos que están cerca", () => {
  const a = revivir(preparar(caja([0, 0, 0], [10, 10, 10]))); const b = revivir(preparar(caja([10.2, 0, 0], [30, 10, 10])));
  const v = vecinos(a.forma, b); assert.ok(v.i.length > 0);
  cerca(Math.min(...v.d), 0.2, 0.02); v.i.forEach((k) => assert.ok(b.puntos[k * 3] < 10.7));
});
