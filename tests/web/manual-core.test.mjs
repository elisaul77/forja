import test from "node:test";
import assert from "node:assert/strict";
import {
  agruparIguales, agruparPasos, direccionDeEntrada, esTornilleria, familiaDeMaterial,
  medidas, ordenDeMontaje, pesoMacizo, textoPaso,
} from "../../app/web/static/js/manual-core.js";

const caja = (nombre, min, max, volumen = 1000) => ({ nombre, min, max, volumen });
const tablero = caja("tablero", [0, 0, 40], [100, 60, 44], 24000);
const patas = [[0, 0], [90, 0], [0, 50], [90, 50]].map(([x, y], i) => caja(`pata_${i + 1}`, [x, y, 0], [x + 10, y + 10, 40], 4000));

test("esTornilleria reconoce ferretería y no confunde piezas impresas", () => {
  for (const n of ["tornillo_m3", "Tuerca M4", "arandela", "pasador_bisagra", "M3x12"]) assert.equal(esTornilleria(n), true, n);
  for (const n of ["tablero", "pata_1", "marco", "cabeza", "mecanismo"]) assert.equal(esTornilleria(n), false, n);
});

test("sin uniones se monta de abajo arriba y las piezas iguales se agrupan", () => {
  const piezas = [tablero, ...patas];
  const pasos = ordenDeMontaje(piezas);
  assert.deepEqual(pasos.map((p) => p.pieza), ["pata_1", "pata_2", "pata_3", "pata_4", "tablero"]);
  assert.equal(pasos[0].sobre, null);
  assert.equal(pasos[4].sobre !== null, true);
  const grupos = agruparPasos(pasos, piezas);
  // Las cuatro patas van en un solo paso (son la base); luego el tablero.
  assert.deepEqual(grupos.map((g) => g.piezas.length), [4, 1]);
  assert.match(textoPaso(grupos[0], 1), /las 4 piezas .* son la base/);
  assert.equal(agruparIguales(piezas).find((g) => g.nombres.includes("pata_1")).nombres.length, 4);
});

test("con uniones manda el árbol padre -> hijo y la tornillería va al final", () => {
  const base = caja("base", [0, 0, 0], [50, 50, 10], 25000);
  const brazo = caja("brazo", [20, 20, 10], [30, 30, 60], 5000);
  const pinza = caja("pinza", [20, 20, 60], [30, 30, 70], 1000);
  const tornillo = caja("tornillo_m3", [0, 0, -5], [3, 3, 0], 30);
  const uniones = [
    { id: "muneca", tipo: "giro", padre: "brazo", hijo: "pinza", limites: [-90, 90] },
    { id: "hombro", tipo: "giro", padre: "base", hijo: "brazo", limites: [0, 120] },
  ];
  const pasos = ordenDeMontaje([tornillo, pinza, brazo, base], uniones);
  assert.deepEqual(pasos.map((p) => p.pieza), ["base", "brazo", "pinza", "tornillo_m3"]);
  assert.equal(pasos[1].union.id, "hombro");
  assert.equal(pasos[2].sobre, "brazo");
  assert.equal(pasos[3].union, null);
});

test("ordenDeMontaje ignora uniones rotas y no pierde piezas", () => {
  const piezas = [tablero, ...patas];
  const pasos = ordenDeMontaje(piezas, [{ padre: "no_existe", hijo: "tablero" }, null, { padre: "tablero", hijo: "tablero" }]);
  assert.equal(pasos.length, piezas.length);
  assert.equal(new Set(pasos.map((p) => p.pieza)).size, piezas.length);
});

test("direccionDeEntrada elige el eje dominante relativo al tamaño de lo montado", () => {
  const montado = { min: [0, 0, 0], max: [100, 60, 40] };
  assert.deepEqual(direccionDeEntrada(tablero, montado), [0, 0, 1]);
  assert.deepEqual(direccionDeEntrada(caja("lateral", [100, 20, 10], [110, 40, 30]), montado), [1, 0, 0]);
  assert.deepEqual(direccionDeEntrada(caja("trasera", [40, -10, 10], [60, 0, 30]), montado), [0, -1, 0]);
  assert.deepEqual(direccionDeEntrada(tablero, null), [0, 0, 1]);
  assert.deepEqual(direccionDeEntrada(caja("igual", [0, 0, 0], [100, 60, 40]), montado), [0, 0, 1]);
});

test("material, peso, medidas y texto del paso", () => {
  assert.equal(familiaDeMaterial("PETG negro"), "PETG");
  assert.equal(familiaDeMaterial(""), "PLA");
  assert.equal(pesoMacizo(10000, "PLA"), 12.4);
  assert.equal(pesoMacizo(null, "PLA"), null);
  assert.equal(medidas(tablero), "100 × 60 × 4 mm");
  assert.match(textoPaso({ piezas: ["base"], sobre: null, union: null }, 1), /Empieza por la pieza base/);
  assert.equal(textoPaso({ piezas: ["brazo"], sobre: "base", union: { tipo: "giro", limites: [0, 120] } }, 2),
    "Coloca la pieza brazo en base. Una vez puesta, gira sobre su eje (de 0 a 120°).");
  assert.match(textoPaso({ piezas: ["pata_2", "pata_3"], sobre: "pata_1", union: null }, 2), /las 2 piezas pata_2 y pata_3/);
  assert.match(textoPaso({ piezas: ["tornillo_m3"], sobre: "base", union: null }, 3), /^Coloca y aprieta/);
});
