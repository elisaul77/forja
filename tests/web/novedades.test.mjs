// Aviso de versión nueva (ADR 0059): cómo se leen las notas y qué se enseña mientras se actualiza.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "./_dom.mjs";

const lee = (r) => readFileSync(new URL(`../../${r}`, import.meta.url), "utf8");
const version = /\?v=(\d+)/.exec(lee("app/web/index.html"))[1];
const { comparar, leerNotas, reunir, resumirCuenta, momento, enMarcha, PASOS } = await import(`../../app/web/static/js/novedades.js?v=${version}`);

test("0.10 es más nueva que 0.9", () => {
  assert.ok(comparar("0.10.0", "0.9.9") > 0 && comparar("1.0.0", "0.99.0") > 0 && comparar("0.3.0", "0.3.0") === 0);
});

test("de las notas salen títulos y textos sin marcas, repartidos", () => {
  const n = leerNotas("### Destacado\n\n- **Una cosa.** Lo que\n  hace `esto`.\n\n### Added\n- Panel nuevo (ADR 0046): dice [más](https://x.y).\n- Suelta\n\n### Otra\n- fuera\n\n### Fixed\n- Ya no falla. Antes sí.\n\nUn párrafo suelto.");
  assert.deepEqual(n.destacado, [{ titulo: "Una cosa", texto: "Lo que hace esto." }]);
  assert.deepEqual(n.nuevo, [{ titulo: "Panel nuevo", texto: "Dice más." }, { titulo: "Suelta", texto: "" }]);
  assert.deepEqual(n.arreglado, [{ titulo: "Ya no falla", texto: "Antes sí." }]);
  for (const raro of [null, undefined, "", "sin nada"]) assert.deepEqual(leerNotas(raro).nuevo, []);
});

test("si se saltaron versiones, lo destacado de todas va junto", () => {
  const r = reunir([{ version: "0.3.2", notas: "### Added\n- x\n### Fixed\n- y" }, { version: "0.3.1", notas: "### Destacado\n- A\n### Fixed\n- z" }]);
  assert.deepEqual(r.arriba.map((p) => p.titulo), ["A"]); assert.equal(resumirCuenta(r.cuenta), "1 novedad y 2 arreglos");
  assert.equal(reunir([{ version: "0.3.2", notas: "### Fixed\n- y" }]).cabe, true);   // no se repite en «todo lo que trae»
});

test("la versión de hoy tiene algo destacado que enseñar", () => {
  const hoy = lee("app/VERSION").trim(); const notas = lee("CHANGELOG.md").split(`## [${hoy}]`)[1]?.split(/^## \[/m)[0];
  const r = reunir([{ version: hoy, notas }]); assert.ok(r.arriba.length > 0); for (const p of r.arriba) assert.ok(p.titulo.length > 3);
});

const de = "0.3.0"; const desde = 1e12; const p = (fase, mas = {}) => ({ version: de, progreso: { fase, a: "0.3.1", paso: fase, motivo: "", hora: desde / 1000 + 3, ...mas } });
const en = (d, mas = {}) => momento({ d, de, desde, ahora: desde + 4000, ...mas });
test("mientras se actualiza: sigue al equipo, aguanta el apagón y reconoce la vuelta", () => {
  assert.deepEqual(en({ version: de, progreso: null }), { que: "sigue", fase: null });
  assert.equal(en(p("construir")).fase, "construir");
  assert.deepEqual(en(null, { vista: "ensayar" }), { que: "sigue", fase: "cambiar" });
  assert.deepEqual(en(null, { vista: "respaldar" }), { que: "sigue", fase: "respaldar" });   // se apaga ya durante la copia
  assert.equal(en({ version: "0.3.1", progreso: null }).que, "lista");
  assert.equal(en(null, { vista: "cambiar", mudaDesde: desde, ahora: desde + 10 * 60000 }).que, "muda");
});
test("mientras se actualiza: el fallo dice dónde, y uno viejo no cuenta", () => {
  assert.deepEqual(en(p("fallo", { paso: "ensayar", motivo: "No arranca." })), { que: "fallo", fase: "ensayar", motivo: "No arranca." });
  assert.deepEqual(en(p("fallo", { hora: desde / 1000 - 600 })), { que: "sigue", fase: null });
  assert.equal(momento({ d: { version: de, progreso: null }, de, desde, ahora: desde + 30000 }).que, "nadie");
  assert.equal(momento({ d: p("bajar"), de, desde, ahora: desde + 30000 }).que, "sigue");
});
test("una actualización empezada en otra parte también se ve, y una abandonada no", () => {
  assert.equal(enMarcha(p("construir"), desde), true); assert.equal(enMarcha(p("lista"), desde), false); assert.equal(enMarcha(p("construir"), desde + 3600e3), false); assert.equal(enMarcha(null), false);
});

test("el guion cuenta los mismos pasos que enseña la página", () => {
  const guion = lee("scripts/actualizar.sh");
  for (const [id] of PASOS) assert.match(guion, new RegExp(`paso ${id} `));
  const fases = /^FASES = \((.+)\)$/m.exec(lee("app/novedades.py"))[1]; for (const [id] of PASOS) assert.ok(fases.includes(`"${id}"`));
  // El pedido solo importa si existe: nada de lo que escribe Forja llega al guion.
  assert.doesNotMatch(guion, /(cat|read|source|\. )[^\n]*\$\{?PEDIDO/); assert.match(guion, /--pedido\) rm -f "\$PEDIDO"/);
});
