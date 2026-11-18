import test from "node:test";
import assert from "node:assert/strict";
import { alturaDeCorte, etiquetaMedidas, filtrarDocumentos, MM_A_M } from "../../app/web/static/js/ar-core.js";

test("la escala 1:1 convierte milímetros a metros", () => {
  assert.equal(120 * MM_A_M, 0.12);
});

test("alturaDeCorte acota la fracción y tolera entradas rotas", () => {
  assert.equal(alturaDeCorte(40, 0.5), 20);
  assert.equal(alturaDeCorte(40, 1.7), 40);
  assert.equal(alturaDeCorte(40, -1), 0);
  assert.equal(alturaDeCorte(40, NaN), 40);
  assert.equal(alturaDeCorte(-5, 0.5), 0);
  assert.equal(alturaDeCorte(NaN, 0.5), 0);
});

test("etiquetaMedidas usa coma decimal y redondea lo grande", () => {
  assert.equal(etiquetaMedidas({ x: 120.4, y: 80, z: 35.52 }), "120 × 80 × 35,5 mm · escala 1:1");
  assert.equal(etiquetaMedidas({ x: 1, y: NaN, z: 2 }), "1 × ? × 2 mm · escala 1:1");
  assert.equal(etiquetaMedidas(null), "? × ? × ? mm · escala 1:1");
});

test("filtrarDocumentos ignora mayúsculas y tildes, y descarta entradas sin id", () => {
  const docs = [
    { id: "a", nombre: "Dragón de Cristal.step" },
    { id: "b", nombre: "soporte_telefono.step" },
    { nombre: "sin id" },
    null,
  ];
  assert.deepEqual(filtrarDocumentos(docs, "dragon").map((d) => d.id), ["a"]);
  assert.deepEqual(filtrarDocumentos(docs, "  ").map((d) => d.id), ["a", "b"]);
  assert.deepEqual(filtrarDocumentos(docs, "TELEFONO").map((d) => d.id), ["b"]);
  assert.deepEqual(filtrarDocumentos("no es lista", "x"), []);
});

test("enlaceEspacio va siempre por HTTPS al puerto del proxy y valida entradas", async () => {
  const { enlaceEspacio } = await import("../../app/web/static/js/ar-core.js");
  assert.equal(enlaceEspacio("192.168.1.73", "abc123"), "https://192.168.1.73:8711/static/ar.html?doc=abc123");
  assert.equal(enlaceEspacio("[::1]", "abc"), "https://[::1]:8711/static/ar.html?doc=abc");
  assert.equal(enlaceEspacio("192.168.1.73", "a b"), null);
  assert.equal(enlaceEspacio("evil.com/x", "abc"), null);
  assert.equal(enlaceEspacio(null, "abc"), null);
});

test("esHostLocal y normalizarHost deciden qué dirección sirve para el QR", async () => {
  const { esHostLocal, normalizarHost } = await import("../../app/web/static/js/ar-core.js");
  for (const h of ["localhost", "127.0.0.1", "127.1.2.3", "[::1]", "", "0.0.0.0"]) assert.equal(esHostLocal(h), true, h);
  for (const h of ["192.168.1.5", "forja.lan", "10.0.0.2"]) assert.equal(esHostLocal(h), false, h);
  assert.equal(normalizarHost("  http://192.168.1.5:8710/?doc=x "), "192.168.1.5");
  assert.equal(normalizarHost("mi-pc.lan"), "mi-pc.lan");
  assert.equal(normalizarHost("localhost"), null);
  assert.equal(normalizarHost("a b"), null);
  assert.equal(normalizarHost(""), null);
});

test("anguloPlano, envolverGrados y etiquetaAltura", async () => {
  const { anguloPlano, envolverGrados, etiquetaAltura } = await import("../../app/web/static/js/ar-core.js");
  assert.equal(anguloPlano({ x: 0, z: 0 }, { x: 1, z: 0 }), 0);
  // Visto desde arriba (Y arriba, -Z al frente), girar hacia -Z es antihorario: +90°.
  assert.ok(Math.abs(anguloPlano({ x: 0, z: 0 }, { x: 0, z: -1 }) - Math.PI / 2) < 1e-12);
  assert.equal(envolverGrados(190), -170);
  assert.equal(envolverGrados(-190), 170);
  assert.equal(envolverGrados(180), -180);
  assert.equal(envolverGrados(45), 45);
  assert.equal(envolverGrados(NaN), 0);
  assert.equal(etiquetaAltura(0), "a ras");
  assert.equal(etiquetaAltura(12.5), "+12,5 cm");
  assert.equal(etiquetaAltura(-3), "−3 cm");
});
