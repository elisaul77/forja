// Escanear algo de verdad (ADR 0054): marcas de la hoja, cámara y talla, contra un mundo del que se sabe todo.
import test from "node:test";
import assert from "node:assert/strict";
import { CODIGOS, HOJA, MARCAS, buscarMarcas, calibrar, desdeDonde, esquinas, girarCodigo, proyectar, situar, svgHoja } from "../../app/web/static/js/marcas-core.js";
import { aSTL, pielMayor, volumenDe } from "../../app/web/static/js/volumen-core.js";
import { LADO, esculpir } from "../../app/web/static/js/escaner-core.js";

const rad = Math.PI / 180;
const cruz = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const uni = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
/** Una cámara que mira al centro desde ahí. */
function mira(vuelta, altura, dist, centro = [0, 0, 25]) {
  const ojo = [0, 1, 2].map((i) => centro[i] + dist * [Math.cos(vuelta * rad) * Math.cos(altura * rad), Math.sin(vuelta * rad) * Math.cos(altura * rad), Math.sin(altura * rad)][i]);
  const z = uni(centro.map((c, i) => c - ojo[i])); const x = uni(cruz(z, [0, 0, 1])); const y = cruz(z, x); const R = [...x, ...y, ...z];
  return { R, t: [0, 1, 2].map((k) => -(R[k * 3] * ojo[0] + R[k * 3 + 1] * ojo[1] + R[k * 3 + 2] * ojo[2])), ojo };
}

test("cada marca se distingue de las demás, y de sí misma girada", () => {
  assert.equal(MARCAS.length, 34);
  const todas = CODIGOS.slice(0, 34).flatMap((c) => { const v = [c]; for (let i = 0; i < 3; i++) v.push(girarCodigo(v.at(-1))); return v; });
  assert.equal(new Set(todas).size, todas.length);
  for (const m of MARCAS) for (const [x, y] of esquinas(m)) { assert.ok(Math.hypot(x, y) > HOJA.radio); assert.ok(Math.abs(x) < 148.5 && Math.abs(y) < 105); }
  assert.match(svgHoja(), /297/);
});

test("de fotos de la hoja salen el objetivo y desde dónde se hizo cada una", () => {
  const [w, h] = [960, 540]; const verdad = { f: 760, cx: 0, cy: 0, k1: 0 }; const poses = [[10, 35], [100, 50], [200, 28], [300, 62], [50, 75]].map(([v, a]) => mira(v, a, 420, [0, 0, 0]));
  const bit = (m, x, y) => { const e = HOJA.marca; const u = (x - m.x) / e + 0.5; const v = 0.5 - (y - m.y) / e; if (u < 0 || v < 0 || u >= 1 || v >= 1) return null; const [i, j] = [Math.floor(u * 6), Math.floor(v * 6)]; if (i < 1 || j < 1 || i > 4 || j > 4) return 0; return CODIGOS[m.id] >> ((j - 1) * 4 + i - 1) & 1; };
  const vistas = poses.map(({ R, ojo }) => {
    const g = new Uint8Array(w * h).fill(120);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0; for (const [dx, dy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        const [a, b] = [(x + dx - w / 2) / verdad.f, (y + dy - h / 2) / verdad.f]; const d = [0, 1, 2].map((i) => R[i] * a + R[3 + i] * b + R[6 + i]); const q = -ojo[2] / d[2]; const [X, Y] = [ojo[0] + d[0] * q, ojo[1] + d[1] * q];
        if (Math.abs(X) > 148.5 || Math.abs(Y) > 105) { s += 120; continue; } let v = 1; for (const m of MARCAS) { const k = bit(m, X, Y); if (k !== null) { v = k; break; } } s += v ? 235 : 25;
      } g[y * w + x] = s / 4;
    }
    return buscarMarcas(g, w, h).map(({ id, p }) => ({ id, p: p.map(([x, y]) => [x + 0.5 - w / 2, y + 0.5 - h / 2]) }));
  });
  for (const v of vistas) assert.ok(v.length >= 20, `solo ve ${v.length} marcas`);
  const { cam, poses: halladas } = calibrar(vistas, { f: 900, cx: 0, cy: 0, k1: 0 }); assert.ok(Math.abs(cam.f / verdad.f - 1) < 0.01, `focal ${cam.f}`);
  halladas.forEach((p, i) => { assert.ok(Math.hypot(...p.t.map((x, k) => x - poses[i].t[k])) < 4); });
  // Con la hoja casi tapada también se sitúa.
  const p = situar(vistas[0].slice(0, 6), cam); assert.ok(p && Math.abs(desdeDonde(p).altura - 35) < 1.5);
});

/** Un muñeco: un cuerpo, y un pico fino que sobresale. */
const cuerpo = ([x, y, z]) => 26 - Math.hypot(x, y, z - 26); const pico = ([x, y, z]) => 5 - Math.hypot(Math.max(0, x - 38, -x), y, z - 30);
const muneco = (p) => Math.max(cuerpo(p), pico(p));
function silueta(forma, cam, pose, { x0, y0, lado }) {
  const m = new Uint8Array(LADO * LADO); const c = 4; const { R, ojo } = pose;
  for (let j = 0; j < LADO; j += c) for (let i = 0; i < LADO; i += c) {
    const a = (x0 + (i + c / 2) * lado / LADO - cam.cx) / cam.f; const b = (y0 + (j + c / 2) * lado / LADO - cam.cy) / cam.f; const d = uni([0, 1, 2].map((k) => R[k] * a + R[3 + k] * b + R[6 + k])); const w = [ojo[0] - 8, ojo[1], ojo[2] - 26]; const pr = d[0] * w[0] + d[1] * w[1] + d[2] * w[2]; if (Math.hypot(...w) ** 2 - pr * pr > 38 ** 2) continue; let s = 250; let si = false;
    while (s < 560) { const q = forma(ojo.map((o, k) => o + d[k] * s)); if (q > -0.05) { si = true; break; } s += Math.max(0.3, -q); }
    if (si) for (let y = 0; y < c; y++) m.fill(255, (j + y) * LADO + i, (j + y) * LADO + i + c);
  }
  return m;
}
test("la forma sale a su tamaño aunque algunas fotos no reconozcan un trozo", async () => {
  const cam = { f: 1400, cx: 0, cy: 0, k1: 0 }; const fotos = Array.from({ length: 18 }, (_, i) => ({ cam, w: 1920, h: 1080, ...mira(i * 137.5, [10, 36, 66][i % 3], 400) }));
  const ciegas = new Set([3, 11]); const avisos = [];
  const r = await esculpir(fotos, {
    alto: 120, avisar: (q) => avisos.push(q), toque: async (i, rec) => { const [u, v] = proyectar(cam, fotos[i], [0, 0, 26]); return [(u - rec.x0) / rec.lado, (v - rec.y0) / rec.lado]; },
    // Dos fotos no ven el pico, ni preguntándoles por él: dan solo el cuerpo.
    mascara: async (i, rec) => silueta(ciegas.has(i) ? cuerpo : muneco, cam, fotos[i], rec),
  });
  const caja = [0, 1, 2].map((e) => { const l = r.malla.v.filter((_, i) => i % 3 === e); return [l.reduce((a, b) => Math.min(a, b)), l.reduce((a, b) => Math.max(a, b))]; });
  assert.ok(Math.abs(caja[0][1] - 43) < 1.8, `el pico llega a ${caja[0][1]}`); assert.ok(Math.abs(caja[0][0] + 26) < 1.2, String(caja[0])); assert.ok(Math.abs(caja[2][1] - 52) < 1.5, String(caja[2]));
  const v = volumenDe(r.malla); const real = 4 / 3 * Math.PI * 26 ** 3; assert.ok(v > real * 0.97 && v < real * 1.13, `volumen ${(v / real).toFixed(3)}`);
  assert.ok(avisos.at(-1) === 1 && avisos.every((q) => q >= 0 && q <= 1));
});

test("la malla que viaja a Forja es de una pieza y un STL correcto", () => {
  const tetra = (o, s) => ({ v: [o, 0, 0, o + s, 0, 0, o, s, 0, o, 0, s], t: [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3] }); const [a, b] = [tetra(0, 10), tetra(50, 1)];
  const junta = { v: Float32Array.from([...a.v, ...b.v]), t: Uint32Array.from([...a.t, ...b.t.slice(0, 9).map((i) => i + 4)]) };
  const p = pielMayor(junta); assert.equal(p.v.length, 12); assert.equal(p.t.length, 12); assert.ok(Math.abs(volumenDe(p) - 1000 / 6) < 0.01);
  const stl = aSTL(p); const d = new DataView(stl.buffer ?? stl, stl.byteOffset ?? 0); assert.equal(d.byteLength, 84 + 4 * 50); assert.equal(d.getUint32(80, true), 4);
});
