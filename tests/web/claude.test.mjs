// El Claude que trae Forja (ADR 0056): lo puro.
import test from "node:test";
import assert from "node:assert/strict";
const V = "?v=20261208"; const J = "../../app/web/static/js/";
const { catalogo, conQue, consumo, enlaceSeguro, nivelValido, queFalta, rotulo } = await import(`${J}claude-core.js${V}`);
const { decirIdea, enManos, huella, novedades, turnos } = await import(`${J}charla-core.js${V}`);

const M = [{ id: "default", nombre: "Por defecto", real: "o9", esfuerzos: ["low"] }, { id: "opus", nombre: "Opus 9", real: "o9", esfuerzos: ["low", "medium", "high", "xhigh", "max"] }, { id: "haiku", nombre: "Haiku 9", real: "h9", esfuerzos: [] }, { id: "viejo", nombre: "Opus 8", real: "o8", esfuerzos: ["low", "high"], otros: true }];

test("los modelos salen una vez y los de antes aparte", () => {
  const c = catalogo(M); assert.deepEqual([c.ahora.map((m) => m.id), c.otros.map((m) => m.id)], [["opus", "haiku"], ["viejo"]]);
  assert.deepEqual(catalogo([M[0]]).ahora.map((m) => m.id), ["default"]);
});

test("el botón dice quién piensa y cuánto, sin prometer un esfuerzo que el modelo no tiene", () => {
  assert.equal(rotulo({ auto: true }, M), "Automático"); assert.equal(rotulo({ auto: false, modelo: "opus", esfuerzo: "max" }, M), "Opus 9, máximo");
  assert.equal(rotulo({ auto: false, modelo: "haiku", esfuerzo: "max" }, M), "Haiku 9"); assert.equal(nivelValido(M[3], "xhigh"), "high"); assert.equal(nivelValido(M[3], "medium"), "low");
  assert.equal(conQue({ modelo: "Opus 9", esfuerzo: "high", s: 72 }), "Opus 9, alto, 1 min 12 s");
});

test("lo que falta se dice con lo que lo arregla", () => {
  const c = { instalado: true, listo: false, conectado: true, version: "1", ahora: 1000, cuenta: { tipo: "prestada", vale: false, caduca: 900 } };
  assert.equal(queFalta({ instalado: false }), null); assert.equal(queFalta({ ...c, listo: true }), null); assert.ok(queFalta({ ...c, conectado: false }).orden);
  assert.equal(queFalta({ ...c, version: null, bajando: 0.4 }).avance, 0.4); assert.match(queFalta(c).titulo, /caducado/); assert.match(queFalta({ ...c, cuenta: { tipo: null } }).titulo, /Falta/); assert.match(queFalta({ ...c, cuenta: { tipo: "prestada", caduca: 9999 } }).titulo, /no reconoce/);
});

test("el consumo avisa cuando queda poco y calla cuando ya se renovó", () => {
  const u = consumo({ cinco_horas: { usado: 0.85, vuelve: 5000 }, semana: { usado: 0.2, vuelve: 10 } }, 1000); assert.equal(u.length, 1); assert.equal(u[0].texto, "85 % usado"); assert.equal(u[0].justo, true);
});

test("solo se abren páginas de Claude", () => {
  assert.ok(enlaceSeguro("https://claude.ai/oauth/authorize?x=1")); for (const malo of ["http://claude.ai/", "https://claude.ai.malo.com/", "javascript:alert(1)", "https://noclaude.ai/", ""]) assert.equal(enlaceSeguro(malo), null);
});

test("cada idea lleva sus pasos y ninguna se abre sola", () => {
  const idea = (id, mas = {}) => ({ id, de: "idea", padre: "p", titulo: id, estado: "en_ello", motor: 1, documento_id: null, sobre: "libre", t: 1, ...mas }); const paso = (id, encargo, mas = {}) => ({ id, de: "paso", encargo, herramienta: "ejecutar_script", texto: "Modela", estado: "hecho", t: 2, fin: 3, documento_id: `d${encargo}`, ...mas });
  const e = [{ id: "p", de: "persona", texto: "un jarrón", estado: "en_ello", motor: 1, ideas: 3, t: 0 }, idea("a"), idea("b"), idea("c"), paso("1", "b"), paso("2", "a", { estado: "en_marcha", documento_id: null })];
  const l = turnos(e); assert.deepEqual(l.map((u) => u.tipo), ["persona", "ideas"]); assert.deepEqual(l[1].ideas.map((i) => i.documento), [null, "db", null]);
  assert.equal(decirIdea(l[1].ideas[0]), "Modela"); assert.equal(decirIdea(l[1].ideas[1]), "Mejorándola"); assert.equal(decirIdea(l[1].ideas[2], { fase: "escribiendo", lineas: 1 }), "Dibujando, 1 línea");
  assert.deepEqual(novedades(huella(e.slice(0, 4)), e).versiones, []); assert.equal(enManos(e).id, "c"); assert.equal(enManos([{ ...e[0], estado: "hecho" }]), null);
});
