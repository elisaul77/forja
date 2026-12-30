// Pruebas de interfaz de extremo a extremo (ver scripts/e2e-ui.sh).
// Entorno: E2E_BASE (backend desechable), E2E_CDP_PORT (Chrome), E2E_TMP (dir compartido con Chrome).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { abrirPagina, RuidoDelEntorno } from "./cdp.mjs";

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
  const IDS = `[...document.querySelectorAll('.fj-viewport[data-documento-id]')].map(c => c.dataset.documentoId)`;
  const FEEDBACK = `document.getElementById('fj-feedback')`;
  // La pestana aparece en el DOM en cuanto empieza a abrirse y se retira si la importacion falla: el
  // exito es "pestana presente Y la importacion terminada (aria-busy=false)". La app ignora una subida
  // mientras otra sigue en curso (withLoading), asi que tambien hay que esperar ese fin.
  // Reintenta solo si el navegador la aborto por ruido del entorno: red del host cambiando
  // (ERR_NETWORK_CHANGED / ALPN) o fetch cancelados por el propio navegador con el host saturado
  // (RuidoDelEntorno). Cualquier otro fallo termina de inmediato con su diagnostico.
  const subir = async (ruta, pestanas, que) => {
    const cond = `(document.getElementById('fj-main').getAttribute('aria-busy') === 'false' && ${IDS}.length === ${pestanas}) ? 'ok'`
      + ` : (${FEEDBACK}.classList.contains('is-error') ? 'error' : false)`;
    for (let n = 1; ; n++) {
      const antes = pagina.fallosRed.length;
      pagina.desde = pagina.marca();
      await pagina.subirArchivo("#fj-input-archivo", ruta);
      let error;
      try {
        if (await pagina.esperar(cond, 25000, que) === "ok") return;
        error = new Error(`la importacion fallo: ${await pagina.evaluar(`${FEEDBACK}.textContent`)} | ${await pagina.diagnostico()}`);
        const abortos = await pagina.abortosDelNavegador();
        if (abortos.length) error = new RuidoDelEntorno(`RUIDO DEL ENTORNO, no de Forja: el navegador cancelo ${abortos.length} fetch de la pagina (net::ERR_ABORTED sin navegacion ni abort de la pagina; el host esta saturado de CPU) | ${error.message}`);
      } catch (e) { error = e; }
      const ruido = error instanceof RuidoDelEntorno || pagina.fallosRed.slice(antes).some((f) => /NETWORK_CHANGED|ALPN/.test(f.error));
      if (!ruido || n >= 4) {
        error.message += ` | intentos=${n} fallosRed=${JSON.stringify(pagina.fallosRed.slice(antes))}`;
        throw error;
      }
    }
  };
  const BTN_DE = (id) => `document.querySelector('.fj-viewport[data-documento-id="${id}"] button[aria-label="Explosionar"]')`;
  await subir(stepPath, 1, "pestana del STEP subido");
  const [idSubidoStep] = await pagina.evaluar(IDS);
  await pagina.esperar(`!!${BTN_DE(idSubidoStep)}`, 10000, "Explosionar del STEP subido");
  assert.equal(await pagina.evaluar(`${BTN_DE(idSubidoStep)}.hidden`), false, "el STEP subido debe mostrar Explosionar");
  await subir(stlPath, 2, "pestana del STL subido");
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
  // El tooltip se calcula con el estado del documento en el momento del foco: si el visor aun no sabe que
  // es una malla, el motivo es otro. Se repite blur/foco sobre el boton vigente hasta que el estado se asiente.
  await pagina.esperar(`(() => {
    const boton = document.querySelector('${SEL}');
    boton.dispatchEvent(new FocusEvent('blur'));
    boton.dispatchEvent(new FocusEvent('focus'));
    return (document.getElementById('fj-tooltip')?.textContent || '').includes('Solo para sólidos B-rep');
  })()`, 10000, "motivo en el tooltip");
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
  const ABRIR = `[...document.querySelectorAll('#fj-ejemplos-lista button')].find(b => (b.getAttribute('aria-label') || '').startsWith('Abrir ejemplo'))`;
  await pagina.esperar(`!!(${ABRIR})`, 15000, "boton Abrir de un ejemplo");
  pagina.peticiones.length = 0;
  const errores = pagina.respuestasError.length;
  await pagina.evaluar(`(${ABRIR}.click(), true)`);
  await pagina.esperar(`document.querySelector('dialog.fj-pregunta')?.open === true`, 8000, "dialog.fj-pregunta");
  await pagina.evaluar(`[...document.querySelectorAll('dialog.fj-pregunta button')].find(b => b.textContent === 'Cancelar').click()`);
  await pagina.esperar(`/no escribiste la clave/.test(document.getElementById('fj-feedback')?.textContent || '')`, 8000, "mensaje neutro de cancelacion");
  // Neutro: sin clase de error. Sin peticion de escritura y sin 401.
  assert.equal(await pagina.evaluar(`document.getElementById('fj-feedback').classList.contains('is-error')`), false);
  assert.deepEqual(pagina.peticiones.filter((p) => /^(POST|PUT|DELETE|PATCH) /.test(p)), []);
  assert.deepEqual(pagina.respuestasError.slice(errores), []);
  assert.deepEqual(pagina.dialogosNativos, []);
});

test("9. si falla un panel secundario el documento abre igual y ese panel ofrece Reintentar", async () => {
  await pagina.navegar(`${BASE}/?abrir=`);
  await pagina.send("Network.setBlockedURLs", { urls: ["*/documentos/*/materiales"] });
  try {
    await pagina.navegar(`${BASE}/?abrir=${idStep}`);
    // El documento abre (pestana + Explosionar) aunque /materiales no llegue.
    await pagina.esperar(ESTADO_BTN, 30000, "boton Explosionar con /materiales bloqueado");
    assert.equal((await pagina.evaluar(ESTADO_BTN)).hidden, false);
    assert.equal(await pagina.evaluar(`/No se pudo abrir/.test(document.getElementById('fj-feedback').textContent)`), false);
    await pagina.evaluar(`document.querySelector('.fj-panel-lateral__tab[data-panel="piezas"]').click()`);
    // Tras el reintento automatico (una vez) el aviso queda con su boton.
    await pagina.esperar(`(() => { const a = document.querySelector('.fj-panel-fallo'); return !!a && !a.hidden && /No se pudo cargar los materiales/.test(a.textContent) && [...a.querySelectorAll('button')].some(b => b.textContent === 'Reintentar'); })()`, 15000, "aviso de materiales con Reintentar");
    assert.match(await pagina.evaluar(`document.querySelector('.fj-panel-fallo').textContent`), /Forja no responde/);
  } finally {
    await pagina.send("Network.setBlockedURLs", { urls: [] });
  }
  await pagina.evaluar(`[...document.querySelectorAll('.fj-panel-fallo button')].find(b => b.textContent === 'Reintentar').click()`);
  await pagina.esperar(`document.querySelector('.fj-panel-fallo').hidden === true`, 10000, "aviso retirado tras recargar");
  assert.equal(await pagina.evaluar(`${BTN}.length > 0`), true);
});

test("10. un archivo elegido durante otra importacion espera su turno en vez de perderse", async () => {
  await pagina.navegar(`${BASE}/?abrir=`);
  const IDS = `[...document.querySelectorAll('.fj-viewport[data-documento-id]')].map(c => c.dataset.documentoId)`;
  // Alarga la subida para que la segunda eleccion llegue con la primera en curso.
  await pagina.evaluar(`(() => { const f = window.fetch.bind(window); window.fetch = async (u, o) => { if (o && o.method === 'POST' && /\\/documentos$/.test(String(u))) await new Promise(r => setTimeout(r, 1500)); return f(u, o); }; return true; })()`);
  await pagina.subirArchivo("#fj-input-archivo", stepPath);
  await pagina.subirArchivo("#fj-input-archivo", stlPath);
  await pagina.esperar(`/cuando termine la importaci/.test(document.getElementById('fj-feedback').textContent)`, 5000, "aviso de archivo en espera");
  await pagina.esperar(`document.getElementById('fj-main').getAttribute('aria-busy') === 'false' && ${IDS}.length === 2`, 40000, "las dos importaciones terminadas");
  assert.equal(await pagina.evaluar(`document.getElementById('fj-feedback').classList.contains('is-error')`), false);
});

test("11. el aviso de fallo de un panel solo aparece en la pestana a la que pertenece", async () => {
  await pagina.navegar(`${BASE}/?abrir=${idStl}`);
  const IDS = `[...document.querySelectorAll('.fj-viewport[data-documento-id]')].map(c => c.dataset.documentoId)`;
  const AVISO = `(() => { const a = document.querySelector('.fj-panel-fallo'); return !!a && !a.hidden && /No se pudo cargar los materiales/.test(a.textContent); })()`;
  const TAB = (i) => `document.querySelectorAll('#fj-tabs .fj-tab')[${i}].click()`;
  await pagina.esperar(`${IDS}.length === 1 && document.getElementById('fj-main').getAttribute('aria-busy') === 'false'`, 30000, "pestana A abierta");
  await pagina.evaluar(`document.querySelector('.fj-panel-lateral__tab[data-panel="piezas"]').click()`);
  await pagina.send("Network.setBlockedURLs", { urls: ["*/documentos/*/materiales"] });
  try {
    await pagina.evaluar(`document.getElementById('fj-btn-almacen').click()`);
    await pagina.esperar(`[...document.querySelectorAll('.fj-celda__abrir')].some(b => /tuerca/.test(b.getAttribute('aria-label')))`, 15000, "almacen");
    await pagina.evaluar(`[...document.querySelectorAll('.fj-celda__abrir')].find(b => /tuerca/.test(b.getAttribute('aria-label'))).click()`);
    // B se activa al terminar de abrirse; se vuelve a A enseguida, antes o durante el reintento automatico de B (1.5 s).
    await pagina.esperar(`${IDS}.length === 2 && document.getElementById('fj-main').getAttribute('aria-busy') === 'false'`, 30000, "pestana B abierta");
    await pagina.evaluar(TAB(0));
    await pagina.esperar(`document.querySelectorAll('#fj-tabs .fj-tab')[0].classList.contains('is-active')`, 5000, "A activa");
    await new Promise((ok) => setTimeout(ok, 4000));
    assert.equal(await pagina.evaluar(AVISO), false, "A no debe mostrar el fallo de B");
    await pagina.evaluar(TAB(1));
    await pagina.esperar(AVISO, 10000, "fallo de B al volver a B");
    assert.equal(await pagina.evaluar(`[...document.querySelectorAll('.fj-panel-fallo button')].some(b => b.textContent === 'Reintentar')`), true);
    await pagina.evaluar(TAB(0));
    await pagina.esperar(`document.querySelector('.fj-panel-fallo').hidden === true`, 5000, "aviso retirado al volver a A");
  } finally {
    await pagina.send("Network.setBlockedURLs", { urls: [] });
  }
});

test("12. un archivo invalido en la cola deja visible su error durante y despues de la siguiente importacion", async () => {
  await pagina.navegar(`${BASE}/?abrir=`);
  const malo = `${TMP}/roto-e2e.step`;
  writeFileSync(malo, "esto no es un STEP\n");
  await pagina.evaluar(`(() => { const f = window.fetch.bind(window); window.fetch = async (u, o) => { if (o && o.method === 'POST' && /\\/documentos$/.test(String(u))) await new Promise(r => setTimeout(r, 1500)); return f(u, o); }; return true; })()`);
  await pagina.subirArchivo("#fj-input-archivo", malo);
  await pagina.subirArchivo("#fj-input-archivo", stlPath);
  const FB = `document.getElementById('fj-feedback')`;
  await pagina.esperar(`/roto-e2e\\.step» no se pudo importar/.test(${FB}.textContent) && /Importando «cubo-subida\\.stl»/.test(${FB}.textContent) && ${FB}.classList.contains('is-error')`, 20000, "error del primero durante el segundo");
  await pagina.esperar(`document.getElementById('fj-main').getAttribute('aria-busy') === 'false'`, 30000, "cola terminada");
  assert.match(await pagina.evaluar(`${FB}.textContent`), /roto-e2e\.step» no se pudo importar/);
  assert.equal(await pagina.evaluar(`${FB}.classList.contains('is-error') && !${FB}.hidden`), true);
});

test("13. abrir un ejemplo con una subida en curso avisa y no se pierde nada", async () => {
  await pagina.navegar(`${BASE}/?abrir=`);
  await pagina.evaluar(`(() => { const f = window.fetch.bind(window); window.fetch = async (u, o) => { if (o && o.method === 'POST' && /\\/documentos$/.test(String(u))) await new Promise(r => setTimeout(r, 2500)); return f(u, o); }; return true; })()`);
  const ABRIR = `[...document.querySelectorAll('#fj-ejemplos-lista button')].find(b => (b.getAttribute('aria-label') || '').startsWith('Abrir ejemplo'))`;
  await pagina.esperar(`!!(${ABRIR})`, 15000, "boton Abrir de un ejemplo");
  await pagina.subirArchivo("#fj-input-archivo", stlPath);
  await pagina.esperar(`document.getElementById('fj-main').getAttribute('aria-busy') === 'true'`, 5000, "subida en curso");
  await pagina.evaluar(`(${ABRIR}.click(), true)`);
  await pagina.esperar(`/Espera a que termine la operaci/.test(document.getElementById('fj-feedback').textContent) && document.getElementById('fj-feedback').classList.contains('is-aviso')`, 3000, "aviso de operacion en curso");
  await pagina.esperar(`document.getElementById('fj-main').getAttribute('aria-busy') === 'false' && document.querySelectorAll('.fj-viewport[data-documento-id]').length === 1`, 40000, "la subida termino y no se perdio");
});

test("14. la Vitrina abre con la pieza sola, tapa los mandos y al salir deja todo como estaba", async () => {
  await pagina.navegar(`${BASE}/?abrir=${idStep}&depurar=1`);
  await pagina.esperar(`document.getElementById('fj-main').getAttribute('aria-busy') === 'false' && !!document.querySelector('button[aria-label="Vitrina"]')`, 30000, "documento abierto");
  const CAMARA = `JSON.stringify(window.__forjaDepurar.pestanas()[0].camara.map(v => Math.round(v * 100)))`;
  const antes = await pagina.evaluar(CAMARA);
  const errores = pagina.excepciones.length;
  await pagina.evaluar(`(document.querySelector('button[aria-label="Vitrina"]').click(), true)`);
  await pagina.esperar(`!!document.querySelector('.fj-vitrina h2')`, 5000, "Vitrina abierta");
  assert.equal(await pagina.evaluar(`getComputedStyle(document.querySelector('.fj-view-controls')).display`), "none");
  await pagina.esperar(`${CAMARA} !== ${JSON.stringify(antes)}`, 5000, "la camara gira");
  await pagina.evaluar(`(window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })), true)`);
  await pagina.esperar(`!document.querySelector('.fj-vitrina') && !document.querySelector('.fj-app--vitrina')`, 5000, "Vitrina cerrada");
  assert.equal(await pagina.evaluar(CAMARA), antes, "la camara vuelve a su sitio");
  assert.equal(pagina.excepciones.length, errores, JSON.stringify(pagina.excepciones.slice(errores)));
});

test("15. simular la impresion: lamina, deja ir a una capa, y al salir vuelve la vista de antes", async () => {
  await pagina.navegar(`${BASE}/?abrir=${idStep}&depurar=1`);
  await pagina.esperar(`document.getElementById('fj-main').getAttribute('aria-busy') === 'false' && !!document.querySelector('.fj-riel__impresion')`, 30000, "documento abierto");
  const CAMARA = `JSON.stringify(window.__forjaDepurar.pestanas()[0].camara.map(v => Math.round(v * 100)))`;
  const antes = await pagina.evaluar(CAMARA);
  const errores = pagina.excepciones.length;
  await pagina.evaluar(`(document.querySelector('.fj-riel__impresion').click(), true)`);
  await pagina.esperar(`/ g$/.test(document.querySelectorAll('.fj-impresion dd')[3]?.textContent ?? '')`, 15000, "tiempo y material calculados");
  const CAPA = `document.querySelector('.fj-impresion dd').textContent`;
  const total = Number((await pagina.evaluar(CAPA)).split(" de ")[1]);
  assert.ok(total > 1, `capas: ${total}`);
  await pagina.evaluar(`(() => { const b = document.querySelector('.fj-impresion__barra'); b.value = 500; b.dispatchEvent(new Event('input')); return true; })()`);
  const capa = Number((await pagina.evaluar(CAPA)).split(" de ")[0]);
  assert.ok(Math.abs(capa / total - 0.5) < 0.1, `${capa} de ${total}`);
  await pagina.evaluar(`(window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })), true)`);
  await pagina.esperar(`!document.querySelector('.fj-impresion') && !document.querySelector('.fj-app--vitrina')`, 5000, "simulacion cerrada");
  assert.equal(await pagina.evaluar(CAMARA), antes, "la camara vuelve a su sitio");
  assert.equal(pagina.excepciones.length, errores, JSON.stringify(pagina.excepciones.slice(errores)));
});

test("16. poner a prueba: calcula cuanto aguanta, se rompe, se repara, y al salir vuelve la vista", async () => {
  await pagina.navegar(`${BASE}/?abrir=${idStep}&depurar=1`);
  await pagina.esperar(`document.getElementById('fj-main').getAttribute('aria-busy') === 'false' && !!document.querySelector('.fj-riel__prueba')`, 30000, "documento abierto");
  const CAMARA = `JSON.stringify(window.__forjaDepurar.pestanas()[0].camara.map(v => Math.round(v * 100)))`;
  const antes = await pagina.evaluar(CAMARA);
  const errores = pagina.excepciones.length;
  await pagina.evaluar(`(document.querySelector('.fj-riel__prueba').click(), true)`);
  await pagina.esperar(`/(g|t)$/.test(document.querySelectorAll('.fj-prueba dd')[1]?.textContent ?? '')`, 20000, "kilos que la rompen");
  assert.equal(await pagina.evaluar(`[...document.querySelectorAll('.fj-prueba__capas strong')].filter(v => /(g|t)$/.test(v.textContent)).length`), 3);
  await pagina.evaluar(`(document.querySelector('.fj-prueba__romper').click(), true)`);
  await pagina.esperar(`/^(Se rompió|Se despegó|Cede con)/.test(document.querySelector('.fj-prueba .fj-impresion__nota').textContent)`, 30000, "pieza rota");
  await pagina.evaluar(`(() => { const b = document.querySelector('.fj-prueba__romper'); if (b.textContent === 'Reparar') b.click(); return true; })()`);
  await pagina.esperar(`document.querySelector('.fj-prueba__romper').textContent === 'Romper'`, 3000, "pieza reparada");
  await pagina.evaluar(`(window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true)`);
  await pagina.esperar(`!document.querySelector('.fj-prueba') && !document.querySelector('.fj-app--vitrina')`, 5000, "prueba cerrada");
  assert.equal(await pagina.evaluar(CAMARA), antes);
  assert.equal(pagina.excepciones.length, errores, JSON.stringify(pagina.excepciones.slice(errores)));
});

test("17. la cinta viva: se senala una cara, propone cambios ya calculados, entiende una frase y no toca el documento", async () => {
  await pagina.navegar(`${BASE}/?abrir=${idStep}&depurar=1`);
  await pagina.esperar(`document.getElementById('fj-main').getAttribute('aria-busy') === 'false' && !!document.querySelector('.fj-decir__campo')`, 30000, "documento abierto");
  await new Promise((r) => setTimeout(r, 1500));
  const revision = async () => (await (await fetch(`${BASE}/documentos/${idStep}/design`)).json()).revision;
  const antes = await revision();
  const errores = pagina.excepciones.length;
  const marco = await pagina.evaluar(`(() => { const r = document.querySelector('.fj-viewport canvas').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()`);
  const raton = (type, x, y, buttons = 0) => pagina.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons, clickCount: 1 });
  // Se barre el centro del visor hasta que el cursor dice «Cara plana».
  let sitio = null;
  for (let i = 0; i < 81 && !sitio; i++) {
    const x = marco[0] + marco[2] * (0.36 + (i % 9) * 0.035);
    const y = marco[1] + marco[3] * (0.4 + Math.floor(i / 9) * 0.04);
    await raton("mouseMoved", x, y);
    await new Promise((r) => setTimeout(r, 60));
    if (/^Cara plana/.test(await pagina.evaluar(`document.querySelector('.fj-mano:not([hidden])')?.textContent ?? ''`))) sitio = [x, y];
  }
  if (!sitio && process.env.E2E_FOTO) { await raton("mouseMoved", marco[0] + marco[2] * 0.5, marco[1] + marco[3] * 0.5); writeFileSync(process.env.E2E_FOTO, Buffer.from((await pagina.send("Page.captureScreenshot", { format: "png" })).data, "base64")); }
  assert.ok(sitio, "ninguna cara plana bajo el cursor");
  await raton("mousePressed", ...sitio, 1);
  await raton("mouseReleased", ...sitio);
  await pagina.esperar(`/(mm³|cm³)$/.test(document.querySelector('.fj-futuro[data-futuro] .fj-futuro__cambio')?.textContent ?? '')`, 25000, "primer cambio calculado");
  assert.equal(await pagina.evaluar(`document.querySelector('.fj-viva__pestana').textContent`), "Cara plana");
  await pagina.evaluar(`(() => { const c = document.querySelector('.fj-decir__campo'); c.value = 'poste de 7'; c.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await pagina.esperar(`document.querySelector('.fj-futuro.is-frase')?.dataset.futuro === 'poste' && document.querySelector('.is-frase .fj-futuro__valor').value.includes('7 mm')`, 5000, "la frase va la primera con su valor");
  await pagina.esperar(`/^\\+/.test(document.querySelector('.is-frase .fj-futuro__cambio').textContent)`, 25000, "la frase, calculada");
  await pagina.evaluar(`(() => { const c = document.querySelector('.fj-decir__campo'); c.value = '¿cuánto aguanta?'; c.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await pagina.esperar(`document.querySelector('.is-frase .fj-futuro__nombre')?.textContent === 'Poner a prueba'`, 5000, "la pregunta lleva a la accion que la responde");
  await pagina.evaluar(`(document.querySelector('.fj-viva button').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true)`);
  await pagina.esperar(`document.querySelector('.fj-viva').hidden && !document.querySelector('.fj-app--viva')`, 5000, "tira cerrada");
  assert.equal(await revision(), antes, "ensayar no cambia el documento");
  assert.equal(pagina.excepciones.length, errores, JSON.stringify(pagina.excepciones.slice(errores)));
});

test("18. el almacen: sin ?abrir es la entrada, busca, ensena la pieza y la lleva al banco", async () => {
  const errores = pagina.excepciones.length;
  await pagina.navegar(`${BASE}/`);
  await pagina.esperar(`document.querySelectorAll('.fj-celda__abrir').length >= 2`, 20000, "piezas en las baldas");
  assert.equal(await pagina.evaluar(`document.querySelectorAll('.fj-viewport').length`), 0, "no se abre nada por su cuenta");
  await pagina.evaluar(`(() => { const i = document.querySelector('.fj-almacen__buscar input'); i.value = 'cubo'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await pagina.esperar(`(() => { const c = [...document.querySelectorAll('.fj-celda__abrir')]; return c.length > 0 && c.every(b => /cubo/i.test(b.getAttribute('aria-label'))); })()`, 5000, "solo las que encajan");
  await pagina.evaluar(`document.querySelector('.fj-celda__abrir').click()`);
  await pagina.esperar(`!!document.querySelector('.fj-viewport.is-active') && !document.querySelector('.fj-app--almacen')`, 20000, "pieza en el banco");
  await pagina.evaluar(`document.getElementById('fj-btn-almacen').click()`);
  await pagina.esperar(`!!document.querySelector('.fj-app--almacen')`, 5000, "de vuelta al almacen");
  assert.equal(pagina.excepciones.length, errores, JSON.stringify(pagina.excepciones.slice(errores)));
});

test("19. el banco: cubo de vistas, lomo, comparar tamano y una sola version no viaja", async () => {
  const errores = pagina.excepciones.length;
  await pagina.navegar(`${BASE}/?abrir=${idStep}`);
  await pagina.esperar(`document.getElementById('fj-main').getAttribute('aria-busy') === 'false' && !!document.querySelector('.fj-cubo__cuerpo')?.style.transform`, 30000, "banco listo");
  const giro = `document.querySelector('.fj-cubo__cuerpo').style.transform`;
  const antes = await pagina.evaluar(giro);
  await pagina.evaluar(`document.querySelector('.fj-cubo__cara[aria-label="Vista superior"]').click()`);
  await pagina.esperar(`${giro} !== ${JSON.stringify(antes)}`, 5000, "el cubo sigue a la camara");
  const lomo = `document.querySelector('.fj-lomo [data-panel="piezas"]')`;
  await pagina.evaluar(`${lomo}.click()`);
  await pagina.esperar(`!document.getElementById('fj-panel-lateral').hidden && document.getElementById('fj-panel-titulo').textContent === 'Piezas' && !!document.querySelector('.fj-piece-name')`, 5000, "cuaderno abierto por Piezas");
  await pagina.evaluar(`${lomo}.click()`);
  assert.equal(await pagina.evaluar(`document.getElementById('fj-panel-lateral').hidden`), true, "pulsar la ficha abierta lo cierra");
  await pagina.evaluar(`(() => { const s = document.getElementById('fj-status-comparar'); s.value = 'pila'; s.dispatchEvent(new Event('change')); return true; })()`);
  assert.equal(await pagina.evaluar(`document.getElementById('fj-status-comparar').value`), "pila");
  await pagina.evaluar(`document.querySelector('.fj-riel__tiempo').click()`);
  await pagina.esperar(`/una versión/.test(document.getElementById('fj-feedback').textContent)`, 8000, "aviso de que no hay a donde viajar");
  assert.equal(await pagina.evaluar(`!!document.querySelector('.fj-tiempo')`), false);
  assert.equal(pagina.excepciones.length, errores, JSON.stringify(pagina.excepciones.slice(errores)));
});

test("20. aligerar: quita material, corta la pieza de verdad, la comprueba y la guarda aparte", async () => {
  await pagina.navegar(`${BASE}/?abrir=${idStep}&depurar=1`);
  await pagina.esperar(`document.getElementById('fj-main').getAttribute('aria-busy') === 'false' && !!document.querySelector('.fj-riel__aligerar')`, 30000, "documento abierto");
  const errores = pagina.excepciones.length;
  await pagina.evaluar(`(document.querySelector('.fj-riel__aligerar').click(), true)`);
  await pagina.esperar(`/^Lista/.test(document.querySelector('.fj-prueba .fj-impresion__nota')?.textContent ?? '')`, 90000, "forma decidida");
  const rigidez = await pagina.evaluar(`(() => { const d = [...document.querySelectorAll('.fj-prueba dl > div')].find(v => /Rigidez/.test(v.textContent)); return parseInt(d.querySelector('dd').textContent, 10); })()`);
  assert.ok(rigidez > 0 && rigidez <= 100, `rigidez ${rigidez}`);
  await pagina.evaluar(`(document.querySelector('.fj-prueba__acepta:not([hidden])').click(), true)`);
  await pagina.esperar(`/^Pesa un \\d+ % menos y aguanta/.test(document.querySelector('.fj-prueba .fj-impresion__nota').textContent)`, 30000, "pieza cortada y comprobada");
  await pagina.evaluar(`([...document.querySelectorAll('.fj-prueba .fj-btn')].find(b => b.textContent === 'Guardar como pieza nueva').click(), true)`);
  await pagina.esperar(`!document.querySelector('.fj-prueba') && [...document.querySelectorAll('[role=tab]')].some(t => /aligerada/.test(t.textContent))`, 30000, "documento nuevo abierto");
  assert.equal(pagina.excepciones.length, errores, JSON.stringify(pagina.excepciones.slice(errores)));
});

test("21. dar vida: prepara el conjunto en segundo plano, se coge una pieza y al salir todo sigue igual", async () => {
  await pagina.navegar(`${BASE}/?abrir=${idStep}`);
  await pagina.esperar(`document.getElementById('fj-main').getAttribute('aria-busy') === 'false' && !!document.querySelector('.fj-riel__vida')`, 30000, "documento abierto");
  const errores = pagina.excepciones.length;
  const revision = `document.querySelector('.fj-tab.is-active')?.dataset.revision ?? ''`;
  const antes = await pagina.evaluar(revision);
  await pagina.evaluar(`(document.querySelector('.fj-riel__vida').click(), true)`);
  await pagina.esperar(`!!document.querySelector('.fj-vida__lado:not([hidden])')`, 60000, "conjunto entendido");
  assert.ok(await pagina.evaluar(`Number(document.querySelector('.fj-vida dl dd').textContent) >= 1`), "cuenta las piezas");
  const gravedad = `[...document.querySelectorAll('.fj-vida .fj-btn')].find(b => b.textContent === 'Gravedad')`;
  const estaba = await pagina.evaluar(`${gravedad}.getAttribute('aria-pressed')`);
  await pagina.evaluar(`(${gravedad}.click(), true)`);
  await pagina.esperar(`${gravedad}.getAttribute('aria-pressed') !== ${JSON.stringify(estaba)}`, 5000, "la gravedad cambia");
  await pagina.evaluar(`([...document.querySelectorAll('.fj-vida .fj-btn')].find(b => b.textContent === 'Volver a montar').click(), true)`);
  await pagina.evaluar(`([...document.querySelectorAll('.fj-vida .fj-btn')].find(b => b.textContent === 'Salir').click(), true)`);
  await pagina.esperar(`!document.querySelector('.fj-vida')`, 5000, "de vuelta al banco");
  assert.equal(await pagina.evaluar(revision), antes, "mover no cambia el documento");
  assert.equal(pagina.excepciones.length, errores, JSON.stringify(pagina.excepciones.slice(errores)));
});

test("22. esbozar: un circulo a medio dibujar se completa, no cambia nada hasta aceptarlo, y la hoja en blanco se abre y se cierra", async () => {
  await pagina.navegar(`${BASE}/?abrir=${idStep}`);
  await pagina.esperar(`document.getElementById('fj-main').getAttribute('aria-busy') === 'false' && !!document.querySelector('.fj-riel__esbozo')`, 30000, "documento abierto");
  const errores = pagina.excepciones.length;
  const revision = `document.querySelector('.fj-tab.is-active')?.dataset.revision ?? ''`;
  const antes = await pagina.evaluar(revision);
  await new Promise((r) => setTimeout(r, 2600)); // la pieza termina de forjarse
  await pagina.evaluar(`(document.querySelector('.fj-riel__esbozo').click(), true)`);
  await pagina.esperar(`!!document.querySelector('.fj-viewport--esbozo') && /Dibuja/.test(document.querySelector('.fj-renglon:not([hidden])')?.textContent ?? '')`, 5000, "invita a dibujar");
  const marco = await pagina.evaluar(`(() => { const r = document.querySelector('.fj-viewport.is-active canvas').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()`);
  const raton = (type, x, y, buttons = 0) => pagina.send("Input.dispatchMouseEvent", { type, x, y, button: buttons || type !== "mouseMoved" ? "left" : "none", buttons, clickCount: 1 });
  let leido = false;
  for (let k = 0; k < 20 && !leido; k++) {
    const [cx, cy] = [marco[0] + marco[2] * (0.4 + (k % 5) * 0.05), marco[1] + marco[3] * (0.34 + Math.floor(k / 5) * 0.08)];
    const en = (g) => [cx + 26 * Math.cos(g), cy + 16 * Math.sin(g)];
    await raton("mouseMoved", ...en(0));
    await raton("mousePressed", ...en(0), 1);
    for (let i = 1; i <= 24; i++) { await raton("mouseMoved", ...en(i / 24 * 5), 1); await new Promise((r) => setTimeout(r, 12)); }
    await raton("mouseReleased", ...en(5));
    await new Promise((r) => setTimeout(r, 250));
    leido = await pagina.evaluar(`/Tab/.test(document.querySelector('.fj-renglon:not([hidden])')?.textContent ?? '')`);
  }
  assert.ok(leido, "el trazo no se ha completado en ninguna cara");
  await pagina.evaluar(`(window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })), true)`);
  await pagina.esperar(`/Dibuja/.test(document.querySelector('.fj-renglon:not([hidden])')?.textContent ?? '')`, 5000, "Esc quita la propuesta");
  await pagina.evaluar(`(document.querySelector('.fj-riel__esbozo').click(), true)`);
  await pagina.esperar(`!document.querySelector('.fj-viewport--esbozo')`, 5000, "se deja de esbozar");
  assert.equal(await pagina.evaluar(revision), antes, "dibujar no cambia el documento");
  await pagina.evaluar(`(document.querySelector('.fj-riel__ysi').click(), true)`);
  await pagina.esperar(`document.querySelectorAll('.fj-futuro[data-futuro]').length >= 3 && /(mm³|cm³)$/.test(document.querySelector('.fj-futuro[data-futuro] .fj-futuro__cambio')?.textContent ?? '')`, 30000, "ideas calculadas");
  assert.equal(await pagina.evaluar(revision), antes, "imaginar no cambia el documento");
  await pagina.evaluar(`(document.getElementById('fj-btn-nueva').click(), true)`);
  await pagina.esperar(`!!document.querySelector('.fj-hoja canvas')`, 5000, "hoja en blanco");
  await pagina.evaluar(`(document.querySelector('.fj-hoja__cerrar').click(), true)`);
  await pagina.esperar(`!document.querySelector('.fj-hoja')`, 5000, "hoja cerrada");
  assert.equal(pagina.excepciones.length, errores, JSON.stringify(pagina.excepciones.slice(errores)));
});
