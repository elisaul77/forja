// Entrar desde el celular con un enlace de un solo uso (ADR 0058): vincular.js y configurar-fragmento.js.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "./_dom.mjs";

const version = /\?v=(\d+)/.exec(readFileSync(new URL("../../app/web/index.html", import.meta.url), "utf8"))[1];
const { enlaceVinculo, recienLlegado, usarVinculo, TEXTOS_VINCULO } = await import(`../../app/web/static/js/vincular.js?v=${version}`);
const { extraerCodigo } = await import(`../../app/web/static/js/configurar-fragmento.js?v=${version}`);
const CODIGO = "a".repeat(32);

test("el enlace lleva al celular por la misma entrada que usa la mesa", () => {
  assert.equal(enlaceVinculo({ protocol: "http:", port: "8710" }, "10.0.0.6", CODIGO), `http://10.0.0.6:8710/#vincular=${CODIGO}`);
  assert.equal(enlaceVinculo({ protocol: "https:", port: "" }, "forja.casa", CODIGO), `https://forja.casa/#vincular=${CODIGO}`);
});

test("el código sale de la barra de direcciones y no se confunde con el de configurar", () => {
  const limpias = [];
  const hist = { state: null, replaceState: (...a) => limpias.push(a[2]) };
  const loc = { hash: `#vincular=${CODIGO}`, pathname: "/", search: "" };
  assert.equal(extraerCodigo(loc, hist), "");
  assert.deepEqual(limpias, []);
  assert.equal(extraerCodigo(loc, hist, "vincular="), CODIGO);
  assert.deepEqual(limpias, ["/"]);
});

test("la mesa reconoce solo al que entró con el código", () => {
  const mesa = { id: "s_1", origen: "clave" };
  const viejo = { id: "s_2", origen: "vinculo" };
  const nuevo = { id: "s_3", origen: "vinculo" };
  assert.equal(recienLlegado([mesa, viejo], [mesa, viejo, { id: "s_4", origen: "clave" }]), null);
  assert.equal(recienLlegado([mesa, viejo], [nuevo, mesa, viejo]), nuevo);
});

test("usar el enlace: entra, o dice por qué no", async () => {
  let pedido;
  const ok = async (url, op) => { pedido = { url, op }; return { ok: true, status: 200, json: async () => ({}) }; };
  assert.equal(await usarVinculo(ok, CODIGO), "");
  assert.equal(pedido.url, "/acceso/vinculo/usar");
  assert.deepEqual(JSON.parse(pedido.op.body), { codigo: CODIGO });
  const gastado = async () => ({ ok: false, status: 403, json: async () => ({ detail: "Ese enlace ya se usó o caducó. Pide uno nuevo." }) });
  assert.match(await usarVinculo(gastado, CODIGO), /ya se usó/);
  assert.equal(await usarVinculo(async () => { throw new Error("red"); }, CODIGO), TEXTOS_VINCULO.sinConexion);
});
