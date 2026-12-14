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

// ---------- P4 (ADR 0042): pantalla «Acceso a Forja», sobre el backend que P3 dejó configurado ----------
const BASE_FIJA = process.env.E2E_BASE;
const enAcceso = (texto) => `[...document.querySelectorAll('dialog.fj-acceso button')].find(b => b.textContent.trim() === ${JSON.stringify(texto)})`;
const filas = `document.querySelectorAll('dialog.fj-acceso .fj-acceso__fila').length`;
const tituloAcceso = `document.querySelector('dialog.fj-acceso h2')?.textContent`;
const mcp = (valor) => fetch(`${BASE}/mcp`, { method: "POST", body: JSON.stringify(INIT),
  headers: { "Content-Type": "application/json", Accept: ACCEPT, "X-Forja-Token": valor } });
let cookieOtro = null;

test("P4-1. «Acceso» lista este navegador y deja rotar la clave", { skip: omitir }, async () => {
  await pagina.evaluar(`document.getElementById('fj-btn-acceso').click()`);
  await pagina.esperar(`${filas} === 1`, 20000, "lista de navegadores");
  assert.equal(await pagina.evaluar(`document.querySelector('dialog.fj-acceso .fj-acceso__fila .fj-badge')?.textContent`), "Este navegador");
  assert.equal(await pagina.evaluar(`${enAcceso("Rotar la clave…")}.disabled`), false);
  assert.equal(await pagina.evaluar(`${enAcceso("Cerrar las demás sesiones")}.disabled`), true, "con una sola sesión no hay «demás»");
});

test("P4-2. un segundo navegador entra con la clave y aparece en la lista", { skip: omitir }, async () => {
  const r = await fetch(`${BASE}/acceso/sesion`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clave }) });
  assert.equal(r.status, 200);
  cookieOtro = (r.headers.getSetCookie()[0] || "").split(";")[0];
  assert.ok(cookieOtro.includes("="), "el segundo navegador recibe su cookie de sesión");
  await pagina.evaluar(`${enAcceso("Cerrar")}.click()`);
  await pagina.esperar(`document.querySelector('dialog.fj-acceso') === null`, 10000, "cierre del panel");
  await pagina.evaluar(`document.getElementById('fj-btn-acceso').click()`);
  await pagina.esperar(`${filas} === 2`, 20000, "dos navegadores");
  await captura("p4-lista");
});

test("P4-3. cerrar la sesión del otro navegador lo deja fuera y este sigue dentro", { skip: omitir }, async () => {
  await pagina.evaluar(`[...document.querySelectorAll('dialog.fj-acceso .fj-acceso__fila')].find(f => !f.querySelector('.fj-badge')).querySelector('button').click()`);
  await pagina.esperar(`${tituloAcceso} === 'Cerrar sesión'`, 10000, "confirmación del cierre");
  await pagina.evaluar(`${enAcceso("Cerrar sesión")}.click()`);
  await pagina.esperar(`${filas} === 1`, 20000, "una sola sesión");
  const otro = await fetch(`${BASE}/acceso/dispositivos`, { headers: { Cookie: cookieOtro } });
  assert.equal(otro.status, 401, "la sesión cerrada deja de valer al instante");
  const estado = await pagina.evaluar(`fetch('/acceso/estado').then(r => r.json())`);
  assert.equal(estado.sesion, true);
});

test("P4-4. rotar: la clave nueva se ve una vez, la anterior deja de valer y la sesión sigue", { skip: omitir }, async () => {
  await pagina.evaluar(`${enAcceso("Rotar la clave…")}.click()`);
  await pagina.esperar(`${tituloAcceso} === '¿Rotar la clave?'`, 10000, "confirmación de la rotación");
  await captura("p4-confirmar");
  await pagina.evaluar(`${enAcceso("Rotar la clave")}.click()`);
  await pagina.esperar(`${tituloAcceso} === 'Guarda tu clave nueva'`, 20000, "clave nueva");
  assert.match(await pagina.evaluar(`document.querySelector('dialog.fj-acceso .fj-configurar__secreto').textContent`), /^•+$/, "la clave nace oculta");
  await captura("p4-clave-nueva");
  // Dos Esc seguidos: el segundo no se puede cancelar en Chrome; la clave debe seguir en pantalla.
  for (let i = 0; i < 2; i += 1) {
    for (const type of ["keyDown", "keyUp"]) await pagina.send("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await new Promise((r) => setTimeout(r, 300));
  }
  assert.equal(await pagina.evaluar(`document.querySelector('dialog.fj-acceso')?.open === true && ${tituloAcceso} === 'Guarda tu clave nueva'`), true, "Esc no cierra con la clave en pantalla");
  await pagina.evaluar(`${enAcceso("Mostrar")}.click()`);
  const nueva = await pagina.evaluar(`document.querySelector('dialog.fj-acceso .fj-configurar__secreto').textContent`);
  const formato = /^[A-Za-z0-9_-]{43}$/.test(nueva);
  assert.ok(formato, "la clave nueva tiene 43 caracteres url-safe");
  assert.ok(nueva !== clave, "la clave nueva es distinta de la anterior");
  const comandos = await pagina.evaluar(`[...document.querySelectorAll('dialog.fj-acceso .fj-configurar__comando')].map(c => c.textContent)`);
  assert.equal(comandos[0], "claude mcp remove forja-http");
  const registro = comandos[1].startsWith("claude mcp add --transport http forja-http ") && comandos[1].includes(`X-Forja-Token: ${nueva}`);
  assert.ok(registro, "el comando de registro lleva la clave nueva");
  await pagina.evaluar(`${enAcceso("Ocultar")}.click()`);
  const conAnterior = await mcp(clave);
  assert.equal(conAnterior.status, 401, "la clave anterior deja de valer al instante");
  await conAnterior.body?.cancel();
  const conNueva = await mcp(nueva);
  assert.equal(conNueva.status, 200, "la clave nueva conecta el asistente");
  await conNueva.body?.cancel();
  const estado = await pagina.evaluar(`fetch('/acceso/estado').then(r => r.json())`);
  assert.equal(estado.sesion, true, "rotar no cierra la sesión del navegador");
  clave = nueva;
});

test("P4-5. «Ya la guardé»: la clave nueva no queda en la página y el panel sigue", { skip: omitir }, async () => {
  await pagina.evaluar(`${enAcceso("Ya la guardé")}.click()`);
  await pagina.esperar(`${tituloAcceso} === 'Acceso a Forja' && ${filas} === 1`, 20000, "vuelta a la lista");
  const enLaPagina = await pagina.evaluar(`(() => {
    const k = ${JSON.stringify(clave)};
    const almacen = [sessionStorage, localStorage].some(s => Object.keys(s).some(n => n.includes(k) || String(s.getItem(n)).includes(k)));
    return document.body.innerText.includes(k) || document.documentElement.outerHTML.includes(k) || almacen || location.href.includes(k);
  })()`);
  assert.equal(enLaPagina, false, "la clave no debe quedar en la página");
  await pagina.evaluar(`${enAcceso("Cerrar")}.click()`);
  await pagina.esperar(`document.querySelector('dialog.fj-acceso') === null`, 10000, "cierre del panel");
});

test("P4-6. en un navegador sin sesión «Acceso» pide entrar y no muestra la lista", { skip: omitir || !BASE_FIJA }, async () => {
  await pagina.navegar(`${BASE_FIJA}/`);
  await pagina.esperar(`document.getElementById('fj-btn-acceso') !== null && document.readyState === 'complete'`, 20000, "carga");
  await pagina.evaluar(`document.getElementById('fj-btn-acceso').click()`);
  await pagina.esperar(`${enAcceso("Entrar con la clave")} ? true : false`, 20000, "estado sin sesión");
  assert.equal(await pagina.evaluar(filas), 0);
  const rotar = await pagina.evaluar(`fetch('/acceso/clave/rotar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"confirmar":true}' }).then(r => r.status)`);
  assert.equal(rotar, 401, "sin sesión no se rota");
});
