// Dar vida (ADR 0051): entender el conjunto y que se mueva como debe.
import test from "node:test";
import assert from "node:assert/strict";
import { preparar, revivir } from "../../app/web/static/js/vida-malla.js";
import { Mundo, conDeclaradas, entender, oficio, revisar } from "../../app/web/static/js/vida-core.js";
import { aro, caja, cilindro, engranaje, torno } from "./_solidos.mjs";

const montar = (dicc, declaradas = []) => {
  const piezas = Object.entries(dicc).map(([nombre, pos]) => ({ nombre, ...revivir(preparar(pos)) }));
  const i = (n) => piezas.findIndex((p) => p.nombre === n);
  const visto = conDeclaradas(entender(piezas), declaradas.map((d) => ({ ...d, a: i(d.a), b: i(d.b) })), piezas);
  const union = (a, b) => visto.uniones.find((u) => [u.a, u.b].includes(i(a)) && [u.a, u.b].includes(i(b)));
  return { piezas, i, visto, union, mundo: new Mundo(piezas, visto) };
};
/** Cuánto ha girado una pieza alrededor de Z, en radianes. */
const girar = (mundo, quien, cuadros, w = quien.map(() => 0)) => { for (let f = 0; f < cuadros; f++) { mundo.avanzar(1 / 60, 12); const m = mundo.marchas(); quien.forEach((p, k) => { w[k] += m[p * 2] * 2 * Math.PI / 60; }); } return w; };

test("los nombres dicen el oficio, y un piñón de motor no es el motor", () => {
  assert.equal(oficio("rodamiento_608"), "rodamiento"); assert.equal(oficio("Muelle 2"), "resorte"); assert.equal(oficio("NEMA17"), "motor");
  assert.equal(oficio("eje_motor"), "eje"); assert.equal(oficio("pinon_motor_der"), ""); assert.equal(oficio("cosa"), "");
});

test("dos engranajes en sus pernos: el motor de uno mueve al otro en la proporción de los dientes y al revés", () => {
  const d = 36.2;
  const { mundo, i, union } = montar({
    bastidor: caja([-20, -20, -5], [d + 30, 20, 0]), perno_a: cilindro(3, 0, 12), perno_b: cilindro(3, 0, 12, [d, 0, 0]),
    rueda_a: engranaje(12, 2, 3.1, 1, 9), rueda_b: engranaje(24, 2, 3.1, 1, 9, { en: [d, 0], fase: Math.PI / 24 }),
  });
  assert.equal(union("rueda_a", "perno_a").tipo, "libre"); assert.equal(union("perno_a", "bastidor").tipo, "pegada"); assert.ok(mundo.maquina);
  assert.ok(mundo.motor(i("rueda_a"), 3)); girar(mundo, [], 40);
  const [a, b] = girar(mundo, [i("rueda_a"), i("rueda_b")], 90);
  assert.ok(Math.abs(Math.abs(a) - 4.5) < 0.25, `la primera gira ${a}`);
  assert.ok(a * b < 0, "en sentidos opuestos"); assert.ok(Math.abs(Math.abs(b / a) - 0.5) < 0.05, `proporción ${b / a}`);
});

test("un eje que no llega a entrar en su agujero se avisa", () => {
  const { piezas, visto, mundo } = montar({ bastidor: caja([-20, -20, -5], [20, 20, 0]), eje: cilindro(4, 0, 20), polea: aro(4.1, 12, 1, 8), rodamiento_608: aro(4, 11, 20, 27) });
  const a = revisar(piezas, visto.uniones, mundo).find((x) => x.clase === "corto");
  assert.match(a?.texto ?? "", /«eje» llega hasta «rodamiento_608»/);
});

test("una bola en su cuenco es una rótula: al levantarla, lo demás cuelga y no se suelta", () => {
  const arco = (r, de, a, n = 16) => Array.from({ length: n + 1 }, (_, k) => { const g = de + (a - de) * k / n; return [Math.max(0, r * Math.cos(g)), r * Math.sin(g)]; });
  const cuenco = torno([[0, -9], [9, -9], [9, 2.8], ...arco(5.3, 0.55, -Math.PI / 2)]);
  const bola = torno([...arco(5, -Math.PI / 2, 1.2), [1.81, 20], [0, 20]]);
  const { mundo, i, union } = montar({ cuenco, bola });
  assert.equal(union("cuenco", "bola").tipo, "rotula"); assert.equal(mundo.maquina, false);
  mundo.agarrar(i("bola"), [0, 0, 18]);
  for (let f = 0; f < 150; f++) { mundo.llevar([0, 0, 18 + Math.min(40, f)]); mundo.avanzar(1 / 60, 12); }
  const p = mundo.poses(new Float32Array(14)); const [zc, zb] = [p[i("cuenco") * 7 + 2], p[i("bola") * 7 + 2]];
  assert.ok(zb > 35, `la bola sube ${zb}`); assert.ok(Math.abs(zb - zc) < 1.2, `el cuenco va con ella: ${zc} y ${zb}`);
});

test("una articulación del documento manda: gira sobre su eje y para en su límite", () => {
  const { mundo, i } = montar({ bancada: caja([0, 0, 0], [40, 40, 10]), brazo: caja([10, 10, 12], [30, 80, 20]) },
    [{ a: "bancada", b: "brazo", tipo: "giro", origen: [20, 20, 10], eje: [0, 0, 1], limites: [-0.5, 0.5] }]);
  assert.ok(mundo.maquina); assert.equal(mundo.papel(i("bancada")), "fija"); assert.equal(mundo.papel(i("brazo")), "gira");
  mundo.motor(i("brazo"), 2); for (let f = 0; f < 90; f++) mundo.avanzar(1 / 60, 12);
  const q = mundo.poses(new Float32Array(14)).subarray(i("brazo") * 7 + 3); const giro = 2 * Math.atan2(Math.abs(q[2]), Math.abs(q[3]));
  assert.ok(Math.abs(giro - 0.5) < 0.06, `se para en ${giro}`);
});

test("lo pegado va junto hasta que se despega", () => {
  const { mundo, i } = montar({ base: caja([0, 0, 0], [30, 30, 10]), tapa: caja([0, 0, 10], [30, 30, 14]), eje: cilindro(2, 14, 30, [15, 15, 0]) });
  assert.equal(mundo.cuerpoDe[i("tapa")], mundo.cuerpoDe[i("base")]);
  assert.ok(mundo.despegar(i("tapa"))); assert.notEqual(mundo.cuerpoDe[i("tapa")], mundo.cuerpoDe[i("base")]);
});

test("un perno con cabezas a los dos lados no se sale por mucho que se tire", () => {
  const placa = aro(3.4, 9, 0, 5); const perno = torno([[0, -2.5], [5, -2.5], [5, -0.6], [3, -0.6], [3, 5.6], [5, 5.6], [5, 7.5], [0, 7.5]]);
  const { mundo, i, union } = montar({ placa, perno });
  const { tramo } = union("placa", "perno"); assert.ok(tramo.every((x) => Math.abs(x) >= 0.4 && Math.abs(x) <= 0.8), `recorrido ${tramo}`);
  mundo.agarrar(i("perno"), [0, 0, 7]);
  for (let f = 0; f < 120; f++) { mundo.llevar([20 * Math.sin(f / 4), 0, 7 + Math.min(50, f * 3)]); mundo.avanzar(1 / 60, 12); }
  const p = mundo.poses(new Float32Array(14)); const [a, b] = [i("placa") * 7, i("perno") * 7];
  assert.ok(p[b + 2] > 20, "sube"); assert.ok(Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]) < 4, "la placa va con él");
});
