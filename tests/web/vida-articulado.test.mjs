// Dar vida a un conjunto con articulaciones definidas (ADR 0060): nada se suelta de su eje.
import test from "node:test";
import assert from "node:assert/strict";
import { cajasCerca, preparar, revivir, vecinos } from "../../app/web/static/js/vida-malla.js";
import { conDeclaradas, entender } from "../../app/web/static/js/vida-core.js";
import { Articulado, articulable, enlazar, revisarArticulado } from "../../app/web/static/js/vida-articulado.js";
import { caja, cilindro } from "./_solidos.mjs";

const montar = (dicc, dichas) => {
  const piezas = Object.entries(dicc).map(([nombre, pos]) => ({ nombre, ...revivir(preparar(pos, { caras: true })) })); const i = (n) => piezas.findIndex((p) => p.nombre === n);
  const cerca = (a, b) => (cajasCerca(piezas[a].caja, piezas[b].caja, 0.6) ? vecinos(piezas[b].forma, piezas[a]) : { i: [], d: [] });
  const declaradas = dichas.map((d) => ({ ...d, a: i(d.a), b: i(d.b) })); const visto = enlazar(piezas, declaradas, cerca); const nuevo = () => new Articulado(piezas, visto, cerca);
  return { piezas, i, declaradas, visto, nuevo, mundo: nuevo() };
};
const resolver = (m) => { const g = m.planear(); let r; while (!(r = g.next()).done); m.plan = r.value; return m.plan; };
const separa = (m, a, b, p) => { const x = m.cuerpos[m.cuerpoDe[a]].aMundo(p); const y = m.cuerpos[m.cuerpoDe[b]].aMundo(p); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
const BRAZO = [{ bancada: caja([0, 0, 0], [60, 40, 10]), brazo: caja([10, 10, 10.3], [20, 90, 18]), mano: caja([10, 70, 18.3], [20, 120, 24]) },
  [{ a: "bancada", b: "brazo", tipo: "giro", origen: [15, 15, 10], eje: [0, 0, 1], limites: [-1.2, 1.2] }, { a: "brazo", b: "mano", tipo: "giro", origen: [15, 80, 18], eje: [0, 0, 1], limites: [-1, 1] }]];

test("por fuerte que se tire, ninguna pieza se separa de su eje ni pasa de su tope", () => {
  const { mundo, i } = montar(...BRAZO); let prisa = 0; let lejos = 0;
  mundo.agarrar(i("mano"), [15, 118, 21]);
  for (let f = 0; f < 120; f++) {
    mundo.llevar(f % 40 < 20 ? [900, -400, 300] : [-900, 400, -300]); mundo.avanzar(1 / 60, 12);
    assert.ok(separa(mundo, i("bancada"), i("brazo"), [15, 15, 10]) < 1e-6); assert.ok(separa(mundo, i("brazo"), i("mano"), [15, 80, 18]) < 1e-6);
    mundo.q.forEach((x, k) => assert.ok(x >= mundo.limites[k][0] - 1e-9 && x <= mundo.limites[k][1] + 1e-9)); for (const c of mundo.cuerpos) prisa = Math.max(prisa, Math.hypot(...c.v)); lejos = Math.max(lejos, Math.abs(mundo.q[0]));
  }
  assert.ok(lejos > 0.5, "se ha movido"); assert.ok(prisa < mundo.talla * 40, `va a ${prisa} mm/s`);
  mundo.soltar(); for (let f = 0; f < 60; f++) mundo.avanzar(1 / 60, 12); assert.ok(mundo.inquieto() < 0.01, "al soltarla se queda quieta");
});

test("una pieza no atraviesa a otra: se para al tocarla", () => {
  const { mundo, i } = montar({ carril: caja([0, 0, 0], [100, 20, 5]), carro: caja([5, 5, 5.3], [20, 15, 15]), tope: caja([60, 5, 5], [70, 15, 15]) },
    [{ a: "carril", b: "carro", tipo: "deslizamiento", origen: [10, 10, 5], eje: [1, 0, 0], limites: [0, 90] }, { a: "carril", b: "tope", tipo: "fijo" }]);
  mundo.agarrar(i("carro"), [12, 10, 10]); for (let f = 0; f < 90; f++) { mundo.llevar([300, 10, 10]); mundo.avanzar(1 / 60, 12); }
  assert.ok(Math.abs(mundo.q[0] - 40) < 0.3, `se para a ${mundo.q[0]} mm`);
});

test("encuentra el orden para abrirse: la tapa espera a que el cajón salga", () => {
  // La tapa solo puede bajar cuando el cajón la ha sacado de debajo del techo.
  const { mundo, i, nuevo } = montar({ mueble: caja([0, 0, 0], [60, 40, 20]), techo: caja([0, 0, 44], [60, 40, 48]), pared: caja([0, 0, 20], [4, 40, 44]), cajon: caja([10, 5, 20.3], [58, 35, 26]), tapa: caja([50, 5, 26.3], [56, 35, 43]) },
    [{ a: "mueble", b: "techo", tipo: "fijo" }, { a: "mueble", b: "pared", tipo: "fijo" }, { a: "mueble", b: "cajon", tipo: "deslizamiento", origen: [30, 20, 20], eje: [1, 0, 0], limites: [0, 45] }, { a: "cajon", b: "tapa", tipo: "giro", origen: [56, 20, 26.3], eje: [0, 1, 0], limites: [0, Math.PI / 2] }]);
  const plan = resolver(mundo); assert.ok(plan.avance > 0.985, `se abre al ${plan.avance}`);
  assert.deepEqual(revisarArticulado(mundo), []);
  // Y al seguirlo llega, y al recogerlo vuelve a como estaba.
  const ir = (meta) => { mundo.desplegar({ meta }); for (let f = 0; f < 60 * (mundo.dura + 1); f++) mundo.avanzar(1 / 60, 12); };
  ir(1); assert.ok(Math.abs(mundo.q[0] - 45) < 0.5); assert.ok(mundo.despliegue() > 0.99); ir(0); mundo.q.forEach((x) => assert.ok(Math.abs(x) < 1e-6)); assert.ok(nuevo().juntas.length === 2 && i("tapa") === 4);
});

test("si algo no llega a abrirse, dice hasta dónde y con qué choca", () => {
  const { mundo } = montar({ carril: caja([0, 0, 0], [100, 20, 5]), carro: caja([5, 5, 5.3], [20, 15, 15]), tope: caja([60, 5, 5], [70, 15, 15]) },
    [{ a: "carril", b: "carro", tipo: "deslizamiento", origen: [10, 10, 5], eje: [1, 0, 0], limites: [0, 80] }, { a: "carril", b: "tope", tipo: "fijo" }]);
  const plan = resolver(mundo); assert.ok(Math.abs(plan.avance - 0.5) < 0.02); const [a] = revisarArticulado(mundo);
  assert.match(a.texto, /«carro» llega a 40 mm de 80: .*«tope»/);
});

test("lo que baja del suelo levanta al conjunto: se queda de pie", () => {
  const { mundo } = montar({ cuerpo: caja([0, 0, 0], [30, 30, 20]), pata: caja([36, 5, 2], [75, 25, 8]) }, [{ a: "cuerpo", b: "pata", tipo: "giro", origen: [37, 15, 5], eje: [0, 1, 0], limites: [0, Math.PI / 2] }]);
  resolver(mundo); mundo.desplegar({ meta: 1 }); for (let f = 0; f < 60 * (mundo.dura + 1); f++) mundo.avanzar(1 / 60, 12);
  assert.ok(mundo.alza > 25, `sube ${mundo.alza}`); const c = mundo.cuerpos[mundo.cuerpoDe[1]]; const p = mundo.piezas[1].puntos; let bajo = Infinity; for (let k = 0; k < p.length; k += 3) bajo = Math.min(bajo, c.aMundo([p[k], p[k + 1], p[k + 2]])[2]);
  assert.ok(Math.abs(bajo) < 1e-6, `la punta queda a ${bajo}`);
});

test("la pieza que el documento no nombra va con la que toca", () => {
  const { mundo, i } = montar({ ...BRAZO[0], chapa: caja([10, 40, 18], [20, 60, 20]) }, BRAZO[1]);
  assert.equal(mundo.cuerpoDe[i("chapa")], mundo.cuerpoDe[i("brazo")]); assert.equal(mundo.papel(i("bancada")), "fija"); assert.equal(mundo.papel(i("chapa")), "gira");
});

test("al fijar otra pieza, lo demás se mueve respecto a ella", () => {
  const { mundo, i } = montar(...BRAZO); mundo.fijar(i("mano"), true); assert.equal(mundo.papel(i("mano")), "fija");
  const antes = [...mundo.cuerpos[mundo.cuerpoDe[i("mano")]].x]; mundo.agarrar(i("bancada"), [50, 20, 5]); for (let f = 0; f < 60; f++) { mundo.llevar([120, 120, 5]); mundo.avanzar(1 / 60, 12); }
  assert.deepEqual([...mundo.cuerpos[mundo.cuerpoDe[i("mano")]].x], antes); assert.ok(Math.abs(mundo.q[0]) + Math.abs(mundo.q[1]) > 0.2); assert.ok(separa(mundo, i("bancada"), i("brazo"), [15, 15, 10]) < 1e-6);
});

test("solo se usa si el documento mueve algo y no hay motores ni resortes que resolver por contacto", () => {
  const P = (n) => [{ nombre: "base" }, { nombre: n }]; const giro = [{ a: 0, b: 1, tipo: "giro" }];
  assert.ok(articulable(P("brazo"), giro)); assert.ok(!articulable(P("nema17"), giro)); assert.ok(!articulable(P("muelle"), giro)); assert.ok(!articulable(P("brazo"), [{ a: 0, b: 1, tipo: "fijo" }]));
});

test("lo que Forja supone no suelda dos piezas que el documento ya une por otro camino", () => {
  const dicc = { base: caja([0, 0, 0], [40, 40, 10]), eje: cilindro(3, 10, 30, [20, 20, 0]), brazo: caja([10, 10, 9], [30, 90, 20]) };
  const piezas = Object.entries(dicc).map(([nombre, pos]) => ({ nombre, ...revivir(preparar(pos)) }));
  const d = [{ a: 0, b: 1, tipo: "fijo", origen: [0, 0, 0], eje: [0, 0, 1] }, { a: 1, b: 2, tipo: "giro", origen: [20, 20, 10], eje: [0, 0, 1], limites: [0, 1] }];
  const sueltas = entender(piezas); assert.equal(sueltas.uniones.find((u) => u.a === 0 && u.b === 2).tipo, "fundida");
  assert.equal(conDeclaradas(sueltas, d, piezas).uniones.find((u) => u.a === 0 && u.b === 2).tipo, "roce");
});
