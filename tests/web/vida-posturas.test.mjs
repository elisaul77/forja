// Dar vida a un conjunto que declara posturas (ADR 0063): va de una a otra y nada se suelta.
import test from "node:test";
import assert from "node:assert/strict";
import { cajasCerca, preparar, revivir, vecinos } from "../../app/web/static/js/vida-malla.js";
import { Mundo, entender } from "../../app/web/static/js/vida-core.js";
import { Articulado, enlazar } from "../../app/web/static/js/vida-articulado.js";
import { Animado, articularSolo, parejas, revisarPosturas, unionesDe } from "../../app/web/static/js/vida-posturas.js";
import { aro, caja, cilindro } from "./_solidos.mjs";

const piezasDe = (l) => l.map(([grupo, pos], i) => ({ nombre: `${grupo} ${i}`, grupo, ...revivir(preparar(pos, { caras: true })) }));
const cercaDe = (piezas) => (a, b) => (cajasCerca(piezas[a].caja, piezas[b].caja, 0.6) ? vecinos(piezas[b].forma, piezas[a]) : { i: [], d: [] });
const QUIETA = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const MOV = {
  base: "cerrada", raiz: "caja", cuerpos: [["caja"], ["tapa", "pomo"]],
  articulaciones: [{ id: "tapa", tipo: "giro", padre: "caja", hijo: "tapa", origen: [0, 0, 20.3], eje: [0, 1, 0], limites: [-110, 0] }],
  posturas: [{ nombre: "cerrada", valores: { tapa: 0 }, raiz: QUIETA }, { nombre: "abierta", valores: { tapa: -110 }, raiz: QUIETA }], omitidas: [],
};
const montar = () => {
  const piezas = piezasDe([["caja", caja([0, 0, 0], [40, 30, 20])], ["tapa", caja([0, 0, 20.3], [40, 30, 24])], ["pomo", caja([34, 12, 24], [38, 15, 28])], ["pomo", caja([34, 16, 24], [38, 19, 28])]]);
  const cerca = cercaDe(piezas); const d = unionesDe(MOV, piezas.map((p) => p.grupo));
  return { piezas, mundo: new Animado(piezas, enlazar(piezas, d.uniones, cerca, { tronco: d.tronco }), cerca, MOV.posturas) };
};

test("va a la postura y los trozos de una misma pieza viajan con ella", () => {
  const { mundo } = montar(); assert.equal(mundo.cuerpoDe[2], mundo.cuerpoDe[1]); assert.equal(mundo.cuerpoDe[3], mundo.cuerpoDe[1]);
  mundo.irA(1); for (let f = 0; f < 600 && mundo.viaje; f++) mundo.avanzar(1 / 60, 12);
  assert.ok(Math.abs(mundo.q[0] + (110 * Math.PI) / 180) < 1e-6, `se queda en ${mundo.q[0]}`); assert.equal(mundo.postura, 1);
  const eje = mundo.cuerpos[mundo.cuerpoDe[1]].aMundo([0, 15, 20.3]); assert.ok(Math.hypot(eje[0], eje[2] - 20.3) < 1e-6, "sigue en su bisagra");
});

test("solo, las enseña todas sin parar; al cogerla obedece a la mano", () => {
  const { mundo } = montar(); assert.ok(mundo.dura > 1); mundo.solo(true); const vistas = new Set();
  for (let f = 0; f < 1500; f++) { mundo.avanzar(1 / 60, 12); vistas.add(mundo.postura); }
  assert.ok(vistas.has(0) && vistas.has(1)); assert.equal(mundo.comoVa().solo, true);
  mundo.agarrar(1, [38, 15, 22]); assert.equal(mundo.comoVa().solo, false);
});

test("los dos pasos de andar son una pareja", () => {
  assert.deepEqual(parejas(["de_pie", "paso_derecho", "paso_izquierdo"]).map(([a, b]) => [a, b]), [[2, 1]]); assert.deepEqual(parejas(["abierta", "cerrada"]), []);
});

test("cuenta lo que se atraviesa por el camino entre dos posturas", () => {
  const { mundo } = montar(); const g = mundo.repasar(); let r; while (!(r = g.next()).done); assert.deepEqual(r.value.filter((c) => c.hondo > 1), []);
  assert.deepEqual(revisarPosturas(mundo, []), []);
});

test("sin nada declarado, un pasador cautivo ya es una articulación", () => {
  const piezas = piezasDe([["base", aro(3.2, 12, 0, 8)], ["brazo", aro(3.2, 12, 8.3, 16)], ["eje_brazo", cilindro(3, -1, 17)], ["adorno", caja([4, -3, -4], [11, 3, 0])]]);
  const { articulado } = articularSolo(piezas, cercaDe(piezas)); assert.ok(articulado);
  const m = new Articulado(piezas, articulado, cercaDe(piezas)); assert.equal(m.n, 1); assert.equal(m.cuerpoDe[0], m.cuerpoDe[3]); assert.notEqual(m.cuerpoDe[0], m.cuerpoDe[1]);
});

test("si nadie toca nada, las piezas dibujadas unas dentro de otras no salen despedidas", () => {
  const piezas = piezasDe([["a", caja([0, 0, 0], [30, 30, 10])], ["b", caja([10, 10, 7], [20, 20, 20])], ["c", caja([12, 12, 5], [40, 18, 15])]]);
  const mundo = new Mundo(piezas, entender(piezas, cercaDe(piezas))); let prisa = 0; for (let f = 0; f < 240; f++) { mundo.avanzar(1 / 60, 12); for (const c of mundo.cuerpos) prisa = Math.max(prisa, Math.hypot(...c.v)); }
  assert.ok(prisa < 5, `llegan a ${prisa} mm/s`);
});
