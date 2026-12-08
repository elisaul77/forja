// Pruebas de interfaz de extremo a extremo (ver scripts/e2e-ui.sh).
// Entorno: E2E_BASE (backend desechable), E2E_CDP_PORT (Chrome), E2E_TMP (dir compartido con Chrome).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { abrirPagina } from "./cdp.mjs";

const BASE = process.env.E2E_BASE;
const CDP = process.env.E2E_CDP_PORT;
const TMP = process.env.E2E_TMP;
const STEP = new URL("../fixtures/tuerca_p5.step", import.meta.url).pathname;
const BTN = `[...document.querySelectorAll('button[aria-label="Explosionar"]')]`;
const ESTADO_BTN = `(() => { const b = ${BTN}[0]; return b ? { hidden: b.hidden } : null; })()`;

function cuboStl() {
  // STL binario de un cubo unidad: 84 + 12 * 50 bytes.
  const v = [[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];
  const t = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]];
  const b = Buffer.alloc(84 + 12 * 50);
  b.writeUInt32LE(12, 80);
  t.forEach((tri, i) => {
    const o = 84 + i * 50;
    tri.forEach((vi, j) => v[vi].forEach((c, k) => b.writeFloatLE(c, o + 12 + j * 12 + k * 4)));
  });
  return b;
}

async function crearDocumento(nombre, bytes) {
  const fd = new FormData();
  fd.append("file", new Blob([bytes]), nombre);
  const r = await fetch(`${BASE}/documentos`, { method: "POST", body: fd });
  const cuerpo = await r.text();
  assert.ok(r.ok, `POST /documentos ${nombre}: ${r.status} ${cuerpo}`);
  return JSON.parse(cuerpo).id;
}

let pagina, idStep, idStl, stlPath, stepPath;
before(async () => {
  assert.ok(BASE && CDP && TMP, "faltan E2E_BASE / E2E_CDP_PORT / E2E_TMP (usa scripts/e2e-ui.sh)");
  idStep = await crearDocumento("tuerca.step", readFileSync(STEP));
  idStl = await crearDocumento("cubo.stl", cuboStl());
  // Chrome (Flatpak) solo lee lo que se le comparte: los archivos a subir van en el directorio temporal.
  stepPath = `${TMP}/tuerca-subida.step`;
  writeFileSync(stepPath, readFileSync(STEP));
  stlPath = `${TMP}/cubo-subida.stl`;
  writeFileSync(stlPath, cuboStl());
  pagina = await abrirPagina(CDP);
});
after(() => pagina?.cerrar());

test("1. ?abrir=<STEP> muestra Explosionar", async () => {
  pagina.reiniciarRegistros();
  await pagina.navegar(`${BASE}/?abrir=${idStep}`);
  await pagina.esperar(ESTADO_BTN, 30000, "boton Explosionar");
  // `formato` viene en el detalle: el boton nace ya visible, sin parpadeo oculto -> visible.
  assert.equal((await pagina.evaluar(ESTADO_BTN)).hidden, false, "Explosionar debe nacer visible para un STEP");
  const listados = pagina.peticiones.filter((p) => /GET .*\/documentos\?.*borradores=true/.test(p));
  assert.deepEqual(listados, [], "no debe pedir el listado completo (RF-R2-6; rojo hasta que R2 aterrice)");
});

test("2. ?abrir=<STL> oculta Explosionar", async () => {
  await pagina.navegar(`${BASE}/?abrir=${idStl}`);
  await pagina.esperar(ESTADO_BTN, 30000, "boton Explosionar (oculto)");
  assert.equal((await pagina.evaluar(ESTADO_BTN)).hidden, true);
});

test("3. subir STEP por el selector muestra Explosionar; subir STL lo oculta", async () => {
  await pagina.navegar(`${BASE}/?abrir=`);
  // Reintenta la subida solo si Chrome aborto la peticion por ruido de red del host.
  const subir = async (ruta, cond, que) => {
    for (let n = 1; ; n++) {
      const antes = pagina.fallosRed.length;
      await pagina.subirArchivo("#fj-input-archivo", ruta);
      try { return await pagina.esperar(cond, 25000, que); } catch (e) {
        const ruido = pagina.fallosRed.slice(antes).some((f) => /NETWORK_CHANGED|ALPN/.test(f.error));
        if (!ruido || n >= 4) {
          e.message += ` | fallosRed=${JSON.stringify(pagina.fallosRed.slice(antes))} peticiones=${JSON.stringify(pagina.peticiones.slice(-6))}`;
          throw e;
        }
      }
    }
  };
  const IDS = `[...document.querySelectorAll('.fj-viewport[data-documento-id]')].map(c => c.dataset.documentoId)`;
  const BTN_DE = (id) => `document.querySelector('.fj-viewport[data-documento-id="${id}"] button[aria-label="Explosionar"]')`;
  await subir(stepPath, `${IDS}.length === 1`, "pestana del STEP subido");
  const [idSubidoStep] = await pagina.evaluar(IDS);
  await pagina.esperar(`!!${BTN_DE(idSubidoStep)}`, 10000, "Explosionar del STEP subido");
  assert.equal(await pagina.evaluar(`${BTN_DE(idSubidoStep)}.hidden`), false, "el STEP subido debe mostrar Explosionar");
  // La app ignora una subida mientras otra sigue en curso (withLoading): espera a que termine.
  await pagina.esperar(`document.getElementById('fj-main').getAttribute('aria-busy') !== 'true'`, 25000, "fin de la importacion del STEP");
  await subir(stlPath, `${IDS}.length === 2`, "pestana del STL subido");
  const idSubidoStl = (await pagina.evaluar(IDS)).find((i) => i !== idSubidoStep);
  await pagina.esperar(`!!${BTN_DE(idSubidoStl)}`, 10000, "Explosionar del STL subido");
  assert.equal(await pagina.evaluar(`${BTN_DE(idSubidoStl)}.hidden`), true, "el STL subido debe ocultar Explosionar");
  assert.equal(await pagina.evaluar(`${BTN_DE(idSubidoStep)}.hidden`), false, "el STEP sigue mostrando Explosionar");
});

test("4. sin excepciones ni errores HTTP/consola durante 1-3 (ni /ensamble de una malla)", async () => {
  assert.deepEqual(pagina.excepciones, []);
  const ruido = /NETWORK_CHANGED|ALPN/;  // ruido de red del host, ver cdp.mjs
  assert.deepEqual(pagina.erroresConsola.filter((e) => !ruido.test(e) && !/favicon\.ico/.test(e)), []);
  assert.deepEqual(pagina.respuestasError.filter((e) => !/favicon\.ico/.test(e)), []);
});

test("5. accion con token sin clave abre el dialogo propio, nunca uno nativo", async () => {
  await pagina.navegar(`${BASE}/?abrir=`);
  await pagina.evaluar(`sessionStorage.removeItem('fj_token')`);
  // Sin await: la promesa queda pendiente hasta cerrar el dialogo.
  await pagina.evaluar(`(window.__accion = import('/static/js/api.js').then(m => m.eliminarDocumento('no-existe')).catch(e => String(e)), true)`);
  await pagina.esperar(`document.querySelector('dialog.fj-pregunta')?.open === true`, 8000, "dialog.fj-pregunta");
  assert.deepEqual(pagina.dialogosNativos, []);
  await pagina.evaluar(`[...document.querySelectorAll('dialog.fj-pregunta button')].find(b => b.textContent === 'Cancelar').click()`);
  const r = await pagina.evaluar(`window.__accion`);
  assert.match(r, /cancelada/);
  assert.deepEqual(pagina.dialogosNativos, []);
});

test("6. con un STL, una accion que pide B-rep esta deshabilitada y dice por que", async () => {
  await pagina.navegar(`${BASE}/?abrir=${idStl}`);
  const SEL = `button[data-accion="solido-filete"]`;
  await pagina.esperar(`!!document.querySelector('[data-pestana="solido"]')`, 30000, "pestana Solido de la cinta");
  await pagina.evaluar(`document.querySelector('[data-pestana="solido"]').click()`);
  await pagina.esperar(`!!document.querySelector('${SEL}')`, 10000, "accion Filete");
  assert.equal(await pagina.evaluar(`document.querySelector('${SEL}').getAttribute('aria-disabled')`), "true");
  await pagina.evaluar(`document.querySelector('${SEL}').dispatchEvent(new FocusEvent('focus'))`);
  await pagina.esperar(`(document.getElementById('fj-tooltip')?.textContent || '').includes('Solo para sólidos B-rep')`, 5000, "motivo en el tooltip");
});

test("7. un error no capturado se reporta con POST /cliente/errores y recibe 204", async () => {
  await pagina.navegar(`${BASE}/?abrir=`);
  pagina.respuestas.length = 0;
  await pagina.evaluar(`(setTimeout(() => { throw new Error('e2e-error-forzado'); }, 0), true)`);
  await pagina.esperar(`true`, 1000, "pausa");
  const fin = Date.now() + 8000;
  let r;
  while (Date.now() < fin && !(r = pagina.respuestas.find((x) => x.metodo === "POST" && x.url.endsWith("/cliente/errores")))) {
    await new Promise((ok) => setTimeout(ok, 150));
  }
  assert.ok(r, `no salio POST /cliente/errores; respuestas: ${JSON.stringify(pagina.respuestas.slice(-5))}`);
  assert.equal(r.status, 204);
  assert.ok(pagina.excepciones.some((e) => /e2e-error-forzado/.test(e)), "la excepcion forzada debe verse en CDP");
});

test("8. cancelar la clave en una accion de la interfaz no envia la peticion ni da 401", async () => {
  await pagina.navegar(`${BASE}/?abrir=`);
  await pagina.evaluar(`sessionStorage.removeItem('fj_token')`);
  const ABRIR = `[...document.querySelectorAll('#fj-ejemplos-lista button')].find(b => (b.getAttribute('aria-label') || '').startsWith('Abrir ejemplo'))`;
  await pagina.esperar(`!!(${ABRIR})`, 15000, "boton Abrir de un ejemplo");
  pagina.peticiones.length = 0;
  const errores = pagina.respuestasError.length;
  await pagina.evaluar(`(${ABRIR}.click(), true)`);
  await pagina.esperar(`document.querySelector('dialog.fj-pregunta')?.open === true`, 8000, "dialog.fj-pregunta");
  await pagina.evaluar(`[...document.querySelectorAll('dialog.fj-pregunta button')].find(b => b.textContent === 'Cancelar').click()`);
  await pagina.esperar(`/no escribiste la clave/.test(document.getElementById('fj-feedback')?.textContent || '')`, 8000, "mensaje neutro de cancelacion");
  // Neutro: sin clase de error. Sin peticion de escritura (la que llevaria X-Forja-Token) y sin 401.
  assert.equal(await pagina.evaluar(`document.getElementById('fj-feedback').classList.contains('is-error')`), false);
  assert.deepEqual(pagina.peticiones.filter((p) => /^(POST|PUT|DELETE|PATCH) /.test(p)), []);
  assert.deepEqual(pagina.respuestasError.slice(errores), []);
  assert.deepEqual(pagina.dialogosNativos, []);
});
