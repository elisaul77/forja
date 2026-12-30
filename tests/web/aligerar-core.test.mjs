// Aligerar (ADR 0050): qué material sobra, que nada quede suelto y que la piel cierre.
import test from "node:test";
import assert from "node:assert/strict";
import { Pieza, cubicar, nodosDeCaras } from "../../app/web/static/js/fem-core.js";
import { agruparCaras } from "../../app/web/static/js/rotura-core.js";
import { Aligerado, agujeros } from "../../app/web/static/js/aligerar-core.js";
import { Piel, afinar, campoDe, escribirStl, leerStl } from "../../app/web/static/js/aligerar-malla.js";

const CARAS = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
const caja = (w, d, h) => { const v = [[0, 0, 0], [w, 0, 0], [w, d, 0], [0, d, 0], [0, 0, h], [w, 0, h], [w, d, h], [0, d, h]]; return Float32Array.from(CARAS.flat().flatMap((i) => v[i])); };
const pos = caja(60, 9, 30);
const pared = pos.subarray(10 * 9, 12 * 9); // la cara x = 0
const tirar = (z) => [{ punto: [60, 4.5, z], direccion: [0, 0, -1], radio: 3 }];
const crear = (opciones, cargas = tirar(15)) => { const r = cubicar(pos, 1600); return new Aligerado(r, nodosDeCaras(r, pared), cargas, { fraccion: 0.35, ...opciones }); };
const acabar = (a) => { let k = 0; while (!a.lista && k++ < 120) a.paso(); return a; };
const volumen = (p) => { let v = 0; for (let i = 0; i < p.length; i += 9) v += (p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7]) - p[i + 1] * (p[i + 3] * p[i + 8] - p[i + 5] * p[i + 6]) + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6])) / 6; return v; };
/** Aristas que no comparten justo dos triángulos. */
const abiertas = (p) => {
  const m = new Map(); const id = (i) => `${p[i].toFixed(4)},${p[i + 1].toFixed(4)},${p[i + 2].toFixed(4)}`;
  for (let t = 0; t < p.length; t += 9) for (let k = 0; k < 3; k++) { const a = id(t + k * 3); const b = id(t + ((k + 1) % 3) * 3); m.set(`${a}|${b}`, (m.get(`${a}|${b}`) ?? 0) + 1); }
  let n = 0; for (const [c, v] of m) { const [a, b] = c.split("|"); if (m.get(`${b}|${a}`) !== v) n++; } return n;
};

test("deja el material pedido, mucho más rígido que si se quitara por igual", () => {
  const a = acabar(crear());
  assert.ok(a.lista);
  assert.ok(Math.abs(a.llena - a.meta) < 0.01, `${a.llena} frente a ${a.meta}`);
  assert.ok(a.rigidez > a.llena, `rigidez ${a.rigidez} con ${a.llena} de material`);
  assert.equal(a.tender(), 0, "nada suelto");
  const medias = a.hecho.reduce((s, v) => s + (v > 0.2 && v < 0.8 ? 1 : 0), 0);
  assert.ok(medias < a.N * 0.12, `${medias} cubos a medias de ${a.N}`);
});

test("trabaja igual por arriba que por abajo si se tira del centro", () => {
  const a = acabar(crear());
  const { n } = a.rejilla;
  let dif = 0;
  a.pieza.elementos.forEach((e, i) => { const z = Math.floor(e / (n[0] * n[1])); const j = a.lugar[e + (n[2] - 1 - 2 * z) * n[0] * n[1]]; dif += Math.abs(a.hecho[i] - a.hecho[j]); });
  assert.ok(dif / a.N < 0.06, `${dif / a.N}`);
});

test("en una pieza esbelta la rigidez que se dice es la de verdad, y nunca más que entera", () => {
  const larga = caja(240, 6, 6);
  const r = cubicar(larga, 2000);
  const a = new Aligerado(r, nodosDeCaras(r, larga.subarray(10 * 9, 12 * 9)), [{ punto: [240, 3, 3], direccion: [0, 0, -1], radio: 3 }], { fraccion: 0.5 });
  const cede = (hecho) => {
    const p = new Pieza(r, a.fijos); const pesos = new Float64Array(r.rho.length);
    p.elementos.forEach((e, i) => { pesos[e] = r.rho[e] * (1e-3 + (1 - 1e-3) * hecho[i] ** 3); });
    p.rehacer(pesos);
    const [caso] = a.sistemas[0].casos;
    const { u } = p.resolver({ casos: [caso] }, { tolerancia: 1e-6, maximo: 900 });
    return caso.peso.reduce((t, [i, w]) => t - w * u[i * 9 + 6], 0);
  };
  const entera = cede(a.hecho);
  acabar(a);
  const real = entera / cede(a.hecho);
  assert.ok(Math.abs(a.rigidez / real - 1) < 0.05, `dice ${a.rigidez} y es ${real}`);
  assert.ok(a.rigidez <= 1.001);
});

test("la fuerza se cambia en marcha y la pieza se rehace para la nueva", () => {
  const a = acabar(crear());
  a.pedir({ cargas: tirar(29) });
  assert.equal(a.lista, false);
  acabar(a);
  assert.ok(Math.abs(a.llena - a.meta) < 0.02);
  const nueva = acabar(crear({}, tirar(29)));
  assert.ok(a.rigidez > nueva.rigidez * 0.8, `${a.rigidez} frente a ${nueva.rigidez} desde cero`);
});

test("para evitar soportes, nada nuevo cuelga del aire", () => {
  const cuelga = (a) => {
    const { n } = a.rejilla; let c = 0;
    a.pieza.elementos.forEach((e, i) => {
      const z = Math.floor(e / (n[0] * n[1])); const x = e % n[0]; const y = Math.floor(e / n[0]) % n[1];
      if (!z || a.fijo[i] || a.hecho[i] < 0.6) return;
      const b = e - n[0] * n[1];
      if (![[x, 0, 0], [x + 1, 0, 1], [x - 1, 0, -1], [0, y + 1, n[0]], [0, y - 1, -n[0]]].some(([u, v, s]) => u >= 0 && u < n[0] && v >= 0 && v < n[1] && a.lugar[b + s] >= 0 && a.hecho[a.lugar[b + s]] > 0.4)) c++;
    });
    return c;
  };
  assert.ok(cuelga(acabar(crear())) > 0, "sin pedirlo, sí cuelga algo");
  assert.equal(cuelga(acabar(crear({ capas: [0, 0, 1] }))), 0);
});

test("lo que se respeta acaba unido a la sujeción aunque no trabaje", () => {
  const r = cubicar(pos, 1600);
  const quieto = new Uint8Array(r.rho.length);
  const [nx, ny, nz] = r.n;
  for (let y = 0; y < ny; y++) quieto[nx - 1 + nx * (y + ny * (nz - 1))] = 1; // una esquina de arriba, lejos de la fuerza
  const a = acabar(new Aligerado(r, nodosDeCaras(r, pared), tirar(2), { fraccion: 0.2, quieto }));
  assert.equal(a.tender(), 0);
});

test("reconoce un agujero redondo y no confunde un eje con él", () => {
  const tubo = (R, dentro) => { const t = []; const k = 32; for (let i = 0; i < k; i++) { const p = (j, z) => [R * Math.cos(j * 2 * Math.PI / k), R * Math.sin(j * 2 * Math.PI / k), z]; const q = [p(i, 0), p(i + 1, 0), p(i + 1, 10), p(i, 0), p(i + 1, 10), p(i, 10)]; if (dentro) [q[1], q[2], q[4], q[5]] = [q[2], q[1], q[5], q[4]]; t.push(...q.flat()); } return Float32Array.from(t); };
  const hueco = tubo(3, true); const eje = tubo(3, false);
  assert.equal(agujeros(hueco, agruparCaras(hueco), 5).length, hueco.length);
  assert.equal(agujeros(eje, agruparCaras(eje), 5).length, 0);
  assert.equal(agujeros(hueco, agruparCaras(hueco), 2).length, 0, "uno grande no es un taladro");
  assert.equal(agujeros(pos, agruparCaras(pos), 50).length, 0);
});

test("la piel de una bola cierra, mira hacia fuera y encierra su volumen", () => {
  const m = [21, 21, 21]; const nodos = new Float32Array(21 ** 3);
  for (let g = 0; g < nodos.length; g++) nodos[g] = Math.min(1, Math.max(0, 0.5 + (7 - Math.hypot(g % 21 - 10, Math.floor(g / 21) % 21 - 10, Math.floor(g / 441) - 10)) / 2));
  const real = 4 / 3 * Math.PI * 343;
  for (const campo of [{ m, h: 1, origen: [0, 0, 0], nodos }, afinar({ m, h: 1, origen: [0, 0, 0], nodos })]) {
    const malla = new Piel(campo).malla(campo.nodos);
    assert.equal(abiertas(malla), 0);
    assert.ok(Math.abs(volumen(malla) / real - 1) < 0.05, `${volumen(malla)} frente a ${real}`);
  }
});

test("el molde de una pieza entera la contiene, y el STL va y vuelve", () => {
  const r = cubicar(pos, 1600);
  const elementos = Int32Array.from(r.rho.keys()).filter((e) => r.rho[e]);
  const campo = campoDe(r, elementos, new Float32Array(elementos.length).fill(1), 3);
  const molde = new Piel(campo).malla(campo.nodos);
  for (let k = 0; k < 3; k++) { const v = molde.filter((_, i) => i % 3 === k); assert.ok(v.reduce((a, b) => Math.min(a, b)) < 0 && v.reduce((a, b) => Math.max(a, b)) > [60, 9, 30][k]); }
  assert.deepEqual(leerStl(escribirStl(pos)), pos);
});
