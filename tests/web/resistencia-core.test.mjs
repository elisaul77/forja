import test from "node:test";
import assert from "node:assert/strict";
import {
  analizarViga, basePlano, direccionPorNombre, orientaciones, seccion, tensionEnSeccion, volumenDeMalla,
} from "../../app/web/static/js/resistencia-core.js";

// Caja [0,L]x[-w/2,w/2]x[-h/2,h/2] como 12 triángulos con normal hacia fuera.
function caja(L, w, h) {
  const v = [
    [0, -w / 2, -h / 2], [L, -w / 2, -h / 2], [L, w / 2, -h / 2], [0, w / 2, -h / 2],
    [0, -w / 2, h / 2], [L, -w / 2, h / 2], [L, w / 2, h / 2], [0, w / 2, h / 2],
  ];
  const caras = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return new Float32Array(caras.flatMap((c) => c.flatMap((i) => v[i])));
}
const cerca = (a, b, tol = 1e-3) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b}`);

test("la malla de prueba es estanca y con normales hacia fuera", () => {
  cerca(volumenDeMalla(caja(100, 10, 4)), 4000);
});

test("basePlano da una base ortonormal con e1 × e2 = u", () => {
  for (const u of [[1, 0, 0], [0, 0, 1], [0.6, 0, 0.8]]) {
    const { e1, e2 } = basePlano(u);
    const c = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    u.forEach((x, i) => cerca(c[i], x, 1e-9));
  }
});

test("seccion de una barra rectangular: área, centroide e inercias exactas", () => {
  const s = seccion(caja(100, 10, 4), [37, 0, 0], [1, 0, 0]);
  cerca(s.area, 40);
  cerca(s.centroide[0], 37); cerca(s.centroide[1], 0, 1e-6); cerca(s.centroide[2], 0, 1e-6);
  const inercias = [s.I11, s.I22].sort((a, b) => a - b);
  cerca(inercias[0], 10 * 4 ** 3 / 12);
  cerca(inercias[1], 4 * 10 ** 3 / 12);
  cerca(s.I12, 0, 1e-6);
  assert.equal(seccion(caja(100, 10, 4), [150, 0, 0], [1, 0, 0]), null);
});

test("voladizo: σ = 6·F·L / (w·h²) en el empotramiento, tracción arriba", () => {
  const L = 100, w = 10, h = 4, F = 20;
  const r = analizarViga(caja(L, w, h), [0, 0, 0], [L, 0, 0], [0, 0, -F], 51);
  // La estación más cercana a A está a 0,02·L: brazo de palanca 0,98·L.
  cerca(r.critica.sigma, 6 * F * 0.98 * L / (w * h * h), 2e-3);
  assert.ok(r.critica.x < 3);
  assert.ok(r.critica.puntoCritico[2] > 0, "con la carga hacia abajo, la fibra a tracción es la de arriba");
  cerca(r.critica.compresion, -r.critica.sigma, 2e-3);
  assert.equal(analizarViga(caja(L, w, h), [0, 0, 0], [0, 0, 0], [0, 0, -F]), null);
});

test("tracción pura: σ = F / A en todas las estaciones", () => {
  const r = analizarViga(caja(100, 10, 4), [0, 0, 0], [100, 0, 0], [80, 0, 0], 9);
  for (const e of r.estaciones) cerca(e.sigma, 2);
  const s = seccion(caja(100, 10, 4), [50, 0, 0], [1, 0, 0]);
  cerca(tensionEnSeccion(s, -80, [0, 0, 0]).traccion, 0, 1e-9);
});

test("orientaciones: tirar a lo largo de Z separa capas si se imprime de pie", () => {
  const o = orientaciones(20, [0, 0, 1], "PLA");
  assert.equal(o[o.length - 1].id, "z");
  cerca(o[o.length - 1].factor, 27 / 20);
  assert.equal(o[o.length - 1].cedeEntreCapas, true);
  cerca(o[0].factor, 50 / 20);
  assert.equal(o[0].cedeEntreCapas, false);
  assert.equal(orientaciones(0, [0, 0, 1], "PLA")[0].factor, Infinity);
  assert.equal(orientaciones(20, [0, 0, 1], "no-existe")[0].factor, 50 / 20);
});

test("direccionPorNombre", () => {
  assert.deepEqual(direccionPorNombre("-z"), [0, 0, -1]);
  assert.deepEqual(direccionPorNombre("+X"), [1, 0, 0]);
  assert.equal(direccionPorNombre("arriba"), null);
});

test("los cortes que solo rozan una esquina en los extremos no deciden el resultado", () => {
  const L = 100, w = 10, h = 4, F = 20;
  // Puntos marcados en esquinas opuestas: el eje va en diagonal y los cortes
  // de los extremos son astillas.
  const r = analizarViga(caja(L, w, h), [0, 5, 2], [L, -5, -2], [0, 0, -F], 49);
  const mediana = r.estaciones.map((e) => e.area).sort((a, b) => a - b)[Math.floor(r.estaciones.length / 2)];
  assert.ok(r.estaciones[0].area >= 0.6 * mediana);
  assert.ok(r.estaciones[r.estaciones.length - 1].area >= 0.6 * mediana);
  const teorica = 6 * F * L / (w * h * h);
  assert.ok(r.critica.sigma < teorica * 1.3 && r.critica.sigma > teorica * 0.6, `sigma ${r.critica.sigma} lejos de ${teorica}`);
});
