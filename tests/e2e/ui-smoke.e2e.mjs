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

let pagina, idStep, idStl, stlPath;
before(async () => {
  assert.ok(BASE && CDP && TMP, "faltan E2E_BASE / E2E_CDP_PORT / E2E_TMP (usa scripts/e2e-ui.sh)");
  idStep = await crearDocumento("tuerca.step", readFileSync(STEP));
  idStl = await crearDocumento("cubo.stl", cuboStl());
  stlPath = `${TMP}/cubo-subida.stl`;
  writeFileSync(stlPath, cuboStl());
  pagina = await abrirPagina(CDP);
});
after(() => pagina?.cerrar());

test("1. ?abrir=<STEP> muestra Explosionar", async () => {
  pagina.reiniciarRegistros();
  await pagina.navegar(`${BASE}/?abrir=${idStep}`);
  await pagina.esperar(ESTADO_BTN, 30000, "boton Explosionar");
  await pagina.esperar(`${BTN}.some(b => !b.hidden)`, 10000, "Explosionar visible (STEP)");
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
  await subir(STEP, `${BTN}.some(b => !b.hidden)`, "Explosionar tras subir STEP");
  const antes = await pagina.evaluar(`${BTN}.length`);
  await subir(stlPath, `${BTN}.length > ${antes} || (${BTN}.length > 0 && ${BTN}.every(b => b.hidden))`, "pestana del STL");
  const estados = await pagina.evaluar(`${BTN}.map(b => b.hidden)`);
  assert.equal(estados.at(-1), true, `la pestana del STL debe tener Explosionar oculto: ${JSON.stringify(estados)}`);
});

test("4. sin excepciones ni errores HTTP/consola durante 1-3", async () => {
  assert.deepEqual(pagina.excepciones, []);
  const ruido = /NETWORK_CHANGED|ALPN/;  // ruido de red del host, ver cdp.mjs
  assert.deepEqual(pagina.erroresConsola.filter((e) => !ruido.test(e) && !/favicon\.ico/.test(e) && !/\/ensamble$/.test(e)), []);
  assert.deepEqual(pagina.respuestasError.filter((e) => !/favicon\.ico/.test(e) && !/\/ensamble$/.test(e)), []);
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
