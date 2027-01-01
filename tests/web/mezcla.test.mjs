import assert from "node:assert/strict";
import { test } from "node:test";
import { abrirSobre, cambios, claveDe, conUnidad, esquina, medidasEn, paseo, pesos, receta, rumbo, saber, siguiente, tono } from "../../app/web/static/js/mezcla-core.js";
import { corresponder, cotas, normalesSuaves, recoger } from "../../app/web/static/js/mezcla-malla.js";

const cerca = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} no es ${b}`);
const suma = (w) => w.reduce((a, b) => a + b, 0);

test("el centro es tu pieza y cada esquina la suya", () => {
  for (const n of [3, 4, 5, 6]) {
    const c = pesos({ x: 0, y: 0 }, n); assert.equal(c.centro, 1); assert.equal(suma(c.w), 0);
    for (let i = 0; i < n; i++) { const p = pesos(esquina(i, n), n); cerca(p.w[i], 1); cerca(p.centro, 0); }
  }
});
test("los pesos suman uno, no saltan al cruzar de gajo y fuera del mapa se quedan en el borde", () => {
  for (const n of [3, 4, 6]) {
    let antes = null;
    for (let a = 0; a <= 720; a++) {
      const p = { x: Math.cos(a * Math.PI / 360) * 0.4, y: Math.sin(a * Math.PI / 360) * 0.4 }; const r = pesos(p, n);
      cerca(suma(r.w) + r.centro, 1); cerca(r.x, p.x, 1e-9); cerca(r.y, p.y, 1e-9);
      if (antes) r.w.forEach((c, i) => assert.ok(Math.abs(c - antes[i]) < 0.03)); antes = r.w;
    }
    const f = pesos({ x: 3, y: -2 }, n); cerca(f.centro, 0); cerca(suma(f.w), 1); assert.ok(Math.hypot(f.x, f.y) <= 1 + 1e-9);
  }
});
test("las medidas se mezclan, las cuentas saltan de una en una y nada se sale de sus topes", () => {
  const medidas = { ancho: { min: 10, max: 50, unidad: "mm", rotulo: "Ancho" }, dientes: { entero: true, unidad: "u", rotulo: "Dientes" } };
  const esquinas = [{ valores: { ancho: 50, dientes: 9 } }, { valores: { ancho: 20, dientes: 4 } }];
  assert.deepEqual(medidasEn([0.5, 0], { ancho: 20, dientes: 4 }, esquinas, medidas), { ancho: 35, dientes: 7 });
  assert.deepEqual(medidasEn([1, 0], { ancho: 20, dientes: 4 }, esquinas, medidas), esquinas[0].valores);
  assert.equal(medidasEn([1, 0], { ancho: 20 }, [{ valores: { ancho: 90 } }], medidas).ancho, 50);
  assert.deepEqual(cambios({ ancho: 20, dientes: 4 }, { ancho: 35.5, dientes: 4 }, medidas), [{ rotulo: "Ancho", antes: "20 mm", ahora: "35,5 mm" }]);
  assert.equal(conUnidad(58, "grados"), "58°"); assert.equal(claveDe({ b: 1, a: 2 }), claveDe({ a: 2, b: 1 }));
  assert.equal(receta([0.6, 0], 0.4, [{ titulo: "Ligera" }, { titulo: "Robusta" }], "La principal"), "60 % Ligera, 40 % La principal");
});
test("explorar recorre el mapa, luego busca la frontera de lo imposible y termina", () => {
  const n = 4; const muestras = [{ x: 0, y: 0, ok: true, volumen: 10 }]; let p; let vueltas = 0;
  while ((p = siguiente(muestras, n)) && vueltas++ < 99) muestras.push({ ...p, ok: p.x < 0.3, volumen: 10 + p.x });
  assert.ok(muestras.length > rumbo(n).length + 1 && muestras.length <= 34);
  const borde = muestras.slice(rumbo(n).length + 1); assert.ok(borde.length && borde.every((m) => Math.abs(m.x - 0.3) < 0.4));
  assert.ok(saber({ x: -0.5, y: 0 }, muestras).sale > 0.9); assert.ok(saber({ x: 0.7, y: 0 }, muestras).sale < 0.3);
  assert.equal(siguiente(Array.from({ length: 34 }, () => ({ x: 9, y: 9, ok: true })), n), null);
  for (const t of [-1, 0, 0.5, 1, 2]) assert.ok(tono(t).every((c) => c >= 0 && c <= 255));
});
test("el paseo sale de tu pieza, pasa por todas y vuelve sin saltos", () => {
  for (const n of [3, 5]) {
    let antes = { x: 0, y: 0 }; const visitadas = new Set(); let p; let t = 0;
    while ((p = paseo(t, n))) { assert.ok(Math.hypot(p.x - antes.x, p.y - antes.y) < 0.12, `salto en ${t}`); antes = p; for (let i = 0; i < n; i++) if (Math.hypot(p.x - esquina(i, n).x, p.y - esquina(i, n).y) < 0.02) visitadas.add(i); t += 1 / 30; }
    assert.equal(visitadas.size, n); assert.ok(Math.hypot(antes.x, antes.y) < 0.05);
  }
});
test("el sobre se abre con malla y sin ella", () => {
  const j = new TextEncoder().encode(JSON.stringify({ ok: true, medidas: [1, 2, 3] })); const b = new Uint8Array(8 + j.length + 3); b.set([70, 74, 77, 49]); new DataView(b.buffer).setUint32(4, j.length, true); b.set(j, 8); b.set([7, 8, 9], 8 + j.length);
  assert.deepEqual([...new Uint8Array(abrirSobre(b.buffer).piezas)], [7, 8, 9]); assert.equal(abrirSobre(b.buffer.slice(0, 8 + j.length)).piezas, null);
  assert.throws(() => abrirSobre(new ArrayBuffer(12)));
  const indice = new TextEncoder().encode('[["pala",1,true],["eje",2,false]]'); const cab = new TextEncoder().encode('{"ok":true,"malla":2}'); const c = new Uint8Array(8 + cab.length + 2 + 4 + indice.length + 108); const w = new DataView(c.buffer);
  c.set([70, 74, 77, 49]); w.setUint32(4, cab.length, true); c.set(cab, 8); w.setUint32(10 + cab.length, indice.length, true); c.set(indice, 14 + cab.length); w.setFloat32(14 + cab.length + indice.length + 36, 2.5, true);
  const s = abrirSobre(c.buffer); assert.equal(s.piezas.byteLength, 2); assert.deepEqual(s.sueltas.map((x) => [x.nombre, x.casa, x.pos.length, x.pos[0]]), [["pala", true, 9, 0], ["eje", false, 18, 2.5]]);
});

/** Una caja de triángulos sueltos. `gira`: con otra diagonal y otro orden, como si fuese otra malla. */
function caja(x0, y0, z0, x1, y1, z1, gira = false) {
  const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const q = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]; if (gira) q.reverse();
  return Float32Array.from(q.flatMap(([a, b, c, d]) => (gira ? [b, c, d, b, d, a] : [a, b, c, a, c, d]).flatMap((i) => v[i])));
}
const ele = (alto, gira) => Float32Array.from([...caja(0, 0, 0, 40, 10, 5, gira), ...caja(0, 0, 5, 6, 10, alto, gira)]);
const dentro = (P, k) => { let lo = Infinity; let hi = -Infinity; for (let i = k; i < P.length; i += 3) { lo = Math.min(lo, P[i]); hi = Math.max(hi, P[i]); } return [lo, hi]; };

test("la misma malla con otras medidas casa punto por punto", () => {
  const r = corresponder(ele(30), ele(50)); assert.equal(r.exacta, true); assert.deepEqual([...r.pos], [...ele(50)]);
});
test("con otra malla, cada cota va a la suya: a medio camino la base no engorda", () => {
  const a = ele(30); const b = ele(60, true); const r = corresponder(a, b); assert.equal(r.exacta, false);
  assert.deepEqual(cotas(a, 2), [0, 5, 30]); assert.deepEqual(dentro(r.pos, 2), [0, 60]);
  const medio = a.map((x, i) => (x + r.pos[i]) / 2); assert.deepEqual(cotas(medio, 2), [0, 5, 45]); assert.deepEqual(cotas(medio, 0), [0, 6, 40]);
});
test("lo unido sigue unido, y lo que falta se recoge en su centro", () => {
  const a = ele(30); const r = corresponder(a, ele(60, true)).pos; const sitios = new Map();
  for (let i = 0; i < a.length; i += 3) { const k = `${a[i]},${a[i + 1]},${a[i + 2]}`; const d = `${r[i]},${r[i + 1]},${r[i + 2]}`; assert.equal(sitios.get(k) ?? d, d); sitios.set(k, d); }
  const c = recoger(caja(0, 0, 0, 10, 10, 10)); assert.ok([...c].every((x) => Math.abs(x - 5) < 1.7));
  const n = normalesSuaves(caja(0, 0, 0, 10, 10, 10)); for (let i = 0; i < n.length; i += 3) cerca(Math.max(Math.abs(n[i]), Math.abs(n[i + 1]), Math.abs(n[i + 2])), 1);
});
