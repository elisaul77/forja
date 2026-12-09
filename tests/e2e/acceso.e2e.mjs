// Primer arranque (ADR 0041, P3) de extremo a extremo, en un backend desechable SIN clave
// que levanta scripts/e2e-ui.sh (E2E_BASE_SIN_CONFIGURAR) con su código en E2E_CODIGO.
// La clave generada solo vive en una variable de esta prueba: ningún mensaje la imprime.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { abrirPagina } from "./cdp.mjs";

const BASE = process.env.E2E_BASE_SIN_CONFIGURAR;
const CODIGO = process.env.E2E_CODIGO;
const CDP = process.env.E2E_CDP_PORT;
const ACCEPT = "application/json, text/event-stream";
const INIT = { jsonrpc: "2.0", id: 1, method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "0" } } };
const omitir = !(BASE && CODIGO && CDP);

let pagina;
let clave = null;
before(async () => { if (!omitir) pagina = await abrirPagina(CDP); });
after(() => { clave = null; pagina?.cerrar(); });

const boton = (texto) => `[...document.querySelectorAll('.fj-configurar button')].find(b => b.textContent.trim() === ${JSON.stringify(texto)})`;
async function captura(nombre) {
  // E2E_CAPTURAS=<directorio>: guarda capturas de cada paso para revisar el diseño.
  const destino = process.env.E2E_CAPTURAS;
  if (!destino) return;
  const { data } = await pagina.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${destino}/${nombre}.png`, Buffer.from(data, "base64"));
}

test("P3-1. el enlace abre «Configura Forja» y el código sale de la URL", { skip: omitir }, async () => {
  await pagina.navegar(`${BASE}/#configurar=${CODIGO}`);
  await pagina.esperar(`document.querySelector('dialog.fj-configurar[open]') ? true : false`, 20000, "pantalla de configuracion");
  const href = await pagina.evaluar("location.href");
  const sinCodigo = !href.includes(CODIGO) && !href.includes("configurar");
  assert.ok(sinCodigo, "el fragmento #configurar= debe desaparecer de la URL");
  assert.ok(await pagina.evaluar(`document.querySelector('.fj-configurar__recibido') !== null`), "avisa de que el código llegó con el enlace");
  await captura("p3-paso1");
});

test("P3-2. generar la clave la muestra una vez con el comando de registro", { skip: omitir }, async () => {
  await pagina.evaluar(`document.querySelector('.fj-configurar form').requestSubmit()`);
  await pagina.esperar(`document.querySelector('.fj-configurar h2')?.textContent === 'Guarda tu clave'`, 20000, "paso de la clave");
  const oculta = await pagina.evaluar(`document.querySelector('.fj-configurar__secreto').textContent`);
  assert.match(oculta, /^•+$/, "la clave nace oculta");
  await pagina.evaluar(`${boton("Mostrar")}.click()`);
  clave = await pagina.evaluar(`document.querySelector('.fj-configurar__secreto').textContent`);
  const formato = /^[A-Za-z0-9_-]{43}$/.test(clave);
  assert.ok(formato, "la clave generada tiene 43 caracteres url-safe");
  const comando = await pagina.evaluar(`document.querySelector('.fj-configurar__comando').textContent`);
  const comandoBien = comando.startsWith("claude mcp add --transport http forja-http ") && comando.includes(`X-Forja-Token: ${clave}`);
  assert.ok(comandoBien, "el comando de registro lleva la URL MCP y la clave");
  await pagina.evaluar(`${boton("Mostrar")}?.click() ?? ${boton("Ocultar")}.click()`);
  await captura("p3-paso2");
});

test("P3-3. «Ya la guardé»: la clave no queda en el DOM ni en el almacenamiento", { skip: omitir }, async () => {
  await pagina.evaluar(`${boton("Ya la guardé")}.click()`);
  await pagina.esperar(`document.querySelector('dialog.fj-configurar') === null`, 10000, "cierre de la pantalla");
  const enLaPagina = await pagina.evaluar(`(() => {
    const k = ${JSON.stringify(clave)};
    const almacen = [sessionStorage, localStorage].some(s => Object.keys(s).some(n => n.includes(k) || String(s.getItem(n)).includes(k)));
    return document.body.innerText.includes(k) || document.documentElement.outerHTML.includes(k) || almacen || location.href.includes(k);
  })()`);
  assert.equal(enLaPagina, false, "la clave no debe quedar en la página");
  const aviso = await pagina.evaluar(`document.getElementById('fj-feedback').textContent`);
  assert.match(aviso, /Forja configurada/);
});

test("P3-4. al recargar no vuelve la pantalla y el navegador sigue con sesión", { skip: omitir }, async () => {
  await pagina.navegar(`${BASE}/`);
  await pagina.esperar(`document.readyState === 'complete'`, 20000, "carga");
  const estado = await pagina.evaluar(`fetch('/acceso/estado').then(r => r.json())`);
  assert.equal(estado.estado, "configurada");
  assert.equal(estado.sesion, true, "la cookie de sesión sobrevive a la recarga");
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(await pagina.evaluar(`document.querySelector('dialog.fj-configurar') === null`), true);
});

test("P3-5. /mcp acepta la clave nueva y rechaza sin ella; un segundo configurar da 409", { skip: omitir }, async () => {
  const conClave = await fetch(`${BASE}/mcp`, { method: "POST", body: JSON.stringify(INIT),
    headers: { "Content-Type": "application/json", Accept: ACCEPT, "X-Forja-Token": clave } });
  assert.equal(conClave.status, 200);
  await conClave.body?.cancel();
  const sinClave = await fetch(`${BASE}/mcp`, { method: "POST", body: JSON.stringify(INIT),
    headers: { "Content-Type": "application/json", Accept: ACCEPT } });
  assert.equal(sinClave.status, 401);
  const otra = await fetch(`${BASE}/acceso/configurar`, { method: "POST",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ codigo: CODIGO, modo: "generar" }) });
  assert.equal(otra.status, 409);
});
