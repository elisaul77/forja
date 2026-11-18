import test from "node:test";
import assert from "node:assert/strict";
import { describirCambio, fotogramas, indiceEn, partirLineas, porque } from "../../app/web/static/js/repeticion-core.js";

const p = (nombre, volumen, min = [0, 0, 0], max = [1, 1, 1]) => ({ nombre, volumen, min, max });

test("fotogramas ordena cronológicamente y salta los pasos sin cambio de geometría", () => {
  const pasos = [
    { sha_corto: "d4", revision: "r3", mensaje: "mover articulaciones" },
    { sha_corto: "c3", revision: "r3", mensaje: "actualizar documento (script)" },
    { sha_corto: "b2", revision: "r2", mensaje: "definir articulaciones" },
    { sha_corto: "a1", revision: "r1", mensaje: "documento creado (script)" },
    null,
  ];
  const f = fotogramas(pasos);
  assert.deepEqual(f.map((x) => x.sha), ["a1", "b2", "c3"]);
  assert.deepEqual(f.map((x) => x.ajustes), [0, 0, 0]);
  assert.deepEqual(fotogramas("x"), []);
  const g = fotogramas([{ sha_corto: "c", revision: "r2" }, { sha_corto: "b", revision: "r1" }, { sha_corto: "a", revision: "r1" }]);
  assert.deepEqual(g.map((x) => [x.sha, x.ajustes]), [["a", 0], ["c", 1]]);
});

test("describirCambio cuenta lo que aparece, se quita, crece, encoge y se mueve", () => {
  assert.equal(describirCambio(null, [p("base", 10)]).texto, "Nace el diseño con 1 pieza.");
  const antes = [p("base", 100), p("tapa", 50), p("pin", 5), p("eje", 8)];
  const despues = [p("base", 120), p("tapa", 40), p("eje", 8, [5, 0, 0], [6, 1, 1]), p("ala_izq", 9), p("ala_der", 9)];
  const c = describirCambio(antes, despues);
  assert.deepEqual(c.nuevas, ["ala_izq", "ala_der"]);
  assert.deepEqual(c.quitadas, ["pin"]);
  assert.deepEqual(c.crecen, ["base"]);
  assert.deepEqual(c.encogen, ["tapa"]);
  assert.deepEqual(c.movidas, ["eje"]);
  assert.equal(c.texto, "Aparecen ala_izq y ala_der. Se quita pin. Gana material base. Pierde material tapa. Cambia de forma o de sitio eje.");
  assert.equal(describirCambio(antes, antes).texto, "Ajuste fino.");
  const muchas = describirCambio([], ["a", "b", "c", "d", "e"].map((n) => p(n, 1)));
  assert.equal(muchas.texto, "Aparecen a, b, c y 2 más.");
});

test("porque descarta los mensajes automáticos", () => {
  assert.equal(porque("actualizar documento (script)"), "");
  assert.equal(porque("documento creado (script)"), "");
  assert.equal(porque("definir articulaciones"), "Definir articulaciones");
  assert.equal(porque(null), "");
});

test("indiceEn y partirLineas", () => {
  assert.equal(indiceEn(0, 2, 5), 0);
  assert.equal(indiceEn(3.9, 2, 5), 1);
  assert.equal(indiceEn(99, 2, 5), 4);
  assert.equal(indiceEn(-1, 2, 5), 0);
  assert.equal(indiceEn(1, 0, 5), 0);
  assert.deepEqual(partirLineas("uno dos tres cuatro", 8), ["uno dos", "tres", "cuatro"]);
  assert.deepEqual(partirLineas("", 8), []);
});
