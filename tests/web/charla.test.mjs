// La conversación con el agente (ADR 0055): lo puro.
import test from "node:test";
import assert from "node:assert/strict";
const V = "?v=20261208"; const J = "../../app/web/static/js/";
const { decirEstado, huella, novedades, reloj, resumen, turnos } = await import(`${J}charla-core.js${V}`);
const { corriente } = await import(`${J}corriente.js${V}`);

const persona = (id, texto) => ({ id, de: "persona", texto, estado: "en_ello", t: 0 });
const paso = (id, herramienta, mas = {}) => ({ id, de: "paso", texto: herramienta, herramienta, estado: "hecho", t: 10, fin: 12, ...mas });

test("los pasos seguidos van juntos y la pieza se enseña una vez, con lo último que se dijo", () => {
  const l = turnos([persona("a", "un casco"), paso("b", "cabeza"), paso("c", "ejecutar_script", { documento_id: "d", sobre: "cabeza" }), { id: "e", de: "agente", texto: "Listo", documento_id: "d", sobre: "cabeza", t: 20 },
    persona("f", "más alto"), paso("g", "parametros", { documento_id: "d", fin: 30 })]);
  assert.deepEqual(l.map((u) => [u.tipo, u.documento]), [["persona", null], ["pasos", null], ["agente", "d"], ["persona", null], ["pasos", "d"]]);
  assert.equal(resumen(l[1]), "2 pasos en 2 s"); assert.equal(l[4].version, 30);
});

test("las novedades son lo que cambió con la página abierta, no lo que ya estaba", () => {
  const antes = [persona("a", "x"), paso("b", "ejecutar_script", { estado: "en_marcha", documento_id: "d" })];
  assert.deepEqual(novedades(null, antes), { respuestas: [], versiones: [] });
  const n = novedades(huella(antes), [antes[0], { ...antes[1], estado: "hecho" }, { id: "c", de: "agente", texto: "Listo", t: 1 }]);
  assert.deepEqual([n.versiones.map((e) => e.id), n.respuestas.map((e) => e.id)], [["b"], ["c"]]);
});

test("se dice qué hace, y si no hay nadie también", () => {
  assert.equal(decirEstado({ estado: "trabajando", desde: 1 }, { ahora: 2, paso: "Modela" }).texto, "Modela");
  assert.equal(decirEstado({ estado: "ausente", desde: null }, { ahora: 2, pendientes: true }).tono, "aviso");
  assert.equal(reloj(125), "2:05");
});

function mundo() {
  let t = 0; const relojes = new Map(); let id = 0; const fuentes = []; const oyentes = {};
  class Fuente { constructor(ruta) { this.ruta = ruta; this.readyState = 0; this.al = {}; fuentes.push(this); } addEventListener(n, f) { this.al[n] = f; } close() { this.readyState = 2; } da(n, e = {}) { this.al[n]?.(e); } }
  const doc = { hidden: false, addEventListener: (n, f) => { oyentes[n] = f; }, removeEventListener() {} };
  const deps = { Fuente, doc, ventana: null, ahora: () => t, poner: (f, ms) => (relojes.set(++id, { f, en: t + ms }), id), quitar: (i) => relojes.delete(i), cada: (f, ms) => (relojes.set(++id, { f, en: t + ms, cada: ms }), id), parar: (i) => relojes.delete(i) };
  const pasar = (ms) => { const fin = t + ms; for (;;) { const s = [...relojes].filter(([, r]) => r.en <= fin).sort((a, b) => a[1].en - b[1].en)[0]; if (!s) break; const [i, r] = s; t = r.en; if (r.cada) r.en += r.cada; else relojes.delete(i); r.f(); } t = fin; };
  return { fuentes, deps, doc, oyentes, pasar };
}

test("una conexión que el navegador da por muerta se rehace sola", () => {
  const m = mundo(); const estados = []; const dichos = []; const c = corriente("/eventos", { hola: () => dichos.push("hola") }, { alEstado: (s) => estados.push(s), deps: m.deps });
  m.fuentes[0].readyState = 1; m.fuentes[0].da("open"); m.fuentes[0].readyState = 2; m.fuentes[0].da("error"); assert.equal(c.viva, false);
  m.pasar(600); assert.equal(m.fuentes.length, 2); m.fuentes[1].readyState = 1; m.fuentes[1].da("hola"); m.fuentes[0].da("hola");
  assert.deepEqual([estados, dichos], [[true, false, true], ["hola"]]); c.cerrar(); m.pasar(60000); assert.equal(m.fuentes.length, 2);
});

test("si deja de latir se rehace aunque parezca abierta; a un servidor que no late no se le exige", () => {
  const m = mundo(); corriente("/eventos", {}, { deps: m.deps }); m.fuentes[0].readyState = 1; m.fuentes[0].da("open"); m.pasar(60000); assert.equal(m.fuentes.length, 1);
  m.fuentes[0].da("latido"); m.pasar(35000); assert.equal(m.fuentes.length, 2);
});

test("una pestaña oculta suelta la conexión y la retoma al volver", () => {
  const m = mundo(); corriente("/eventos", {}, { duerme: true, deps: m.deps }); m.fuentes[0].readyState = 1; m.fuentes[0].da("latido");
  m.doc.hidden = true; m.oyentes.visibilitychange(); for (let i = 0; i < 5; i++) { m.pasar(12000); m.fuentes[0].da("latido"); } m.pasar(240000); assert.equal(m.fuentes.length, 1); assert.equal(m.fuentes[0].readyState, 2);
  m.doc.hidden = false; m.oyentes.visibilitychange(); assert.equal(m.fuentes.length, 2);
});
