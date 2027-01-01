import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DE_MIRAR, ESBELTA, MODOS, PETALOS, VISTAS, alturas, anguloDe, apartados, bajoElDedo, dondeQueda, encuadreLibre, posicionDe } from "../../app/web/static/js/en-mano-core.js";
import { ACCIONES } from "../../app/web/static/js/toolbar-actions.js";

const RADIO = 150;

test("cada pétalo está bajo el dedo justo donde se dibuja", () => {
  for (const [sitio, petalos] of Object.entries(PETALOS)) petalos.forEach((_, i) => {
    const { x, y } = posicionDe(i, petalos.length, RADIO);
    assert.equal(bajoElDedo(x, y, petalos.length, RADIO), i, `${sitio} ${i}`);
    assert.equal(bajoElDedo(x * 0.6, y * 0.6, petalos.length, RADIO), i, `${sitio} ${i}, a medio camino`);
  });
});

test("los pétalos caben en un teléfono estrecho y no se pisan", () => {
  const n = PETALOS.banco.length; const p = Array.from({ length: n }, (_, i) => posicionDe(i, n, 130));
  for (const { x, y } of p) { assert.ok(Math.abs(x) <= 180 - 44, `x ${x}`); assert.ok(y < 0, `y ${y}`); }
  for (let i = 1; i < n; i++) assert.ok(Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y) > 56, `${i}`);
  assert.ok(anguloDe(0, n) > anguloDe(n - 1, n), "de izquierda a derecha");
});

test("quieto sobre el botón o por debajo no elige; más allá de la rueda, todas las herramientas", () => {
  assert.equal(bajoElDedo(0, 0, 7, RADIO), null);
  assert.equal(bajoElDedo(10, -20, 7, RADIO), null);
  assert.equal(bajoElDedo(0, 80, 7, RADIO), null);
  assert.equal(bajoElDedo(0, -(RADIO * ESBELTA + 60), 7, RADIO), "todas");
  assert.equal(bajoElDedo(RADIO + 120, -5, 7, RADIO), null);
});

test("la bandeja se queda donde la suelta la mano, y con un tirón se va", () => {
  const t = alturas(700, 0.5);
  assert.deepEqual(t, { media: 350, alta: 656 });
  assert.equal(dondeQueda(360, 0, t), "media");
  assert.equal(dondeQueda(600, 0, t), "alta");
  assert.equal(dondeQueda(150, 0, t), null);
  assert.equal(dondeQueda(360, -1, t), "alta");
  assert.equal(dondeQueda(640, 1, t), "media");
  assert.equal(dondeQueda(340, 1, t), null);
});

test("la pieza queda en el centro de lo que no está tapado, sin deformarse", () => {
  assert.equal(encuadreLibre(390, 780), null);
  assert.equal(encuadreLibre(0, 0, { abajo: 100 }), null);
  for (const [W, H, t] of [[390, 780, { arriba: 60, abajo: 440 }], [390, 780, { abajo: 62 }], [844, 390, { derecha: 460 }]]) {
    const v = encuadreLibre(W, H, t);
    // El centro de la escena (W/2, H/2) visto en la pantalla.
    const x = (W / 2 - v.x) / v.w * W; const y = (H / 2 - v.y) / v.h * H;
    assert.ok(Math.abs(x - ((t.izquierda ?? 0) + W - (t.derecha ?? 0)) / 2) < 0.01, `x ${x}`);
    assert.ok(Math.abs(y - ((t.arriba ?? 0) + H - (t.abajo ?? 0)) / 2) < 0.01, `y ${y}`);
    assert.ok(Math.abs(v.w / W - v.h / H) < 1e-9, "misma escala a lo ancho y a lo alto");
  }
});

test("todo lo que enseña el teléfono existe, y nada de la cinta se pierde por el camino", () => {
  const ids = new Set(ACCIONES.map((a) => a.id));
  const deRueda = Object.values(PETALOS).flat().map((p) => p.id);
  const deVer = [...VISTAS, ...MODOS, ...DE_MIRAR].map(([id]) => id);
  for (const id of [...deRueda.filter((i) => i !== "acceso"), ...deVer]) assert.ok(ids.has(id), id);
  const todas = apartados(ACCIONES).flatMap((g) => g.acciones.map((a) => a.id));
  assert.equal(new Set(todas).size, todas.length, "ninguna sale dos veces");
  const alcance = new Set([...todas, ...deRueda, ...deVer]);
  // Lo que no tiene sentido con el dedo, o está en la cabecera o en la barra de abajo.
  const fuera = ACCIONES.filter((a) => a.estado !== "proximamente" && !alcance.has(a.id)).map((a) => a.id).sort();
  assert.deepEqual(fuera, FUERA);
});
const FUERA = ["imp-abrir-orca", "inspec-cancelar", "inspec-seleccionar", "vista-documentos", "vista-enfoque"];

test("los campos no hacen que el navegador amplíe la página", () => {
  const css = readFileSync(new URL("../../app/web/static/css/forja-en-mano.css", import.meta.url), "utf8");
  assert.match(css, /font-size: (16px|max\(16px)/);
  const html = readFileSync(new URL("../../app/web/index.html", import.meta.url), "utf8");
  assert.match(html, /viewport-fit=cover/);
});
