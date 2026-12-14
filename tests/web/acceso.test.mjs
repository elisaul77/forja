// Pantalla del primer arranque (ADR 0041, P3): app/web/static/js/acceso.js y configurar-fragmento.js.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { auth } from "./_dom.mjs";

const version = /\?v=(\d+)/.exec(readFileSync(new URL("../../app/web/index.html", import.meta.url), "utf8"))[1];
const { extraerCodigo } = await import(`../../app/web/static/js/configurar-fragmento.js?v=${version}`);
const { abrirConfiguracion, conexionSinCifrar, enviarConfiguracion, TEXTOS } = await import(`../../app/web/static/js/acceso.js?v=${version}`);

const CLAVE = "k".repeat(43);
const COMANDO = `claude mcp add --transport http forja-http http://localhost:8710/mcp --header "X-Forja-Token: ${CLAVE}"`;

function documentoFalso() {
  const todos = [];
  const doc = {
    todos,
    body: { append() {} },
    createElement(tag) {
      const n = {
        tag, children: [], attrs: {}, hidden: false, disabled: false, value: "", type: "", checked: false, _texto: "",
        get textContent() { return n._texto + n.children.map((h) => h.textContent).join(""); },
        set textContent(v) { n._texto = String(v); n.children = []; },
        append(...h) { n.children.push(...h); },
        replaceChildren(...h) { n._texto = ""; n.children = h; },
        setAttribute(k, v) { n.attrs[k] = String(v); },
        showModal() { n.open = true; }, close() { n.open = false; }, remove() { n.removed = true; }, focus() {},
      };
      todos.push(n);
      return n;
    },
  };
  return doc;
}
const vivos = (doc) => {
  const dialogo = doc.todos.find((n) => n.tag === "dialog");
  const recorrer = (n) => [n, ...n.children.flatMap(recorrer)];
  return dialogo.removed ? [] : recorrer(dialogo);
};
const porTexto = (doc, texto) => vivos(doc).find((n) => n.tag === "button" && n.textContent === texto);
const tick = () => new Promise((r) => setTimeout(r, 0));
const respuesta = (cuerpo, status = 200) => ({ ok: status < 400, status, json: async () => cuerpo });

test("el fragmento #configurar= se lee una vez y se borra de la URL", () => {
  const llamadas = [];
  const hist = { state: null, replaceState: (...a) => llamadas.push(a) };
  const codigo = extraerCodigo({ hash: "#configurar=ABCDE-FGHJK", pathname: "/", search: "?abrir=" }, hist);
  assert.equal(codigo, "ABCDE-FGHJK");
  assert.deepEqual(llamadas, [[null, "", "/?abrir="]]);
  assert.equal(extraerCodigo({ hash: "#otra-cosa", pathname: "/" }, hist), "");
  assert.equal(llamadas.length, 1, "sin código no toca el historial");
});

test("aviso de conexión sin cifrar solo para http fuera del propio equipo", () => {
  assert.equal(conexionSinCifrar({ protocol: "http:", hostname: "192.168.1.80" }), true);
  assert.equal(conexionSinCifrar({ protocol: "http:", hostname: "localhost" }), false);
  assert.equal(conexionSinCifrar({ protocol: "http:", hostname: "127.0.0.1" }), false);
  assert.equal(conexionSinCifrar({ protocol: "https:", hostname: "forja.local" }), false);
});

test("enviarConfiguracion: JSON, cookie del mismo origen y texto fijo del servidor en los errores", async () => {
  const vistas = [];
  const ok = await enviarConfiguracion(async (url, op) => { vistas.push({ url, op }); return respuesta({ clave: CLAVE }); }, { codigo: "x", modo: "generar" });
  assert.equal(ok.ok, true);
  assert.equal(vistas[0].url, "/acceso/configurar");
  assert.equal(vistas[0].op.credentials, "same-origin");
  assert.equal(vistas[0].op.headers["Content-Type"], "application/json");
  const mal = await enviarConfiguracion(async () => respuesta({ detail: "Código de configuración incorrecto." }, 403), {});
  assert.deepEqual(mal, { ok: false, status: 403, error: "Código de configuración incorrecto." });
  const red = await enviarConfiguracion(async () => { throw new TypeError("Failed to fetch"); }, {});
  assert.equal(red.error, TEXTOS.sinConexion);
});

test("flujo completo: código del enlace → clave oculta → «Ya la guardé» borra la clave del DOM", async () => {
  auth.forgetSessionToken();
  const doc = documentoFalso();
  const cuerpos = [];
  const copiado = [];
  const fin = abrirConfiguracion({
    doc, codigo: "ABCDE-FGHJK", ubicacion: { protocol: "http:", hostname: "localhost" },
    portapapeles: { writeText: async (t) => copiado.push(t) },
    fetchFn: async (url, op) => { cuerpos.push(JSON.parse(op.body)); return respuesta({ clave: CLAVE, comando_registro: COMANDO, url_mcp: "http://localhost:8710/mcp", dispositivo: { id: "s_1", nombre: "x" } }); },
  });
  const form = doc.todos.find((n) => n.tag === "form");
  await form.onsubmit({ preventDefault() {} });
  assert.deepEqual(cuerpos, [{ codigo: "ABCDE-FGHJK", modo: "generar" }]);
  const enPantalla = () => vivos(doc).map((n) => n._texto).join("\n");
  assert.equal(enPantalla().includes(CLAVE), false, "la clave nace oculta, también dentro del comando");
  porTexto(doc, "Mostrar").onclick();
  assert.equal(enPantalla().includes(CLAVE), true);
  await porTexto(doc, "Copiar comando").onclick();
  assert.equal(copiado[0], ` ${COMANDO}`, "el comando copiado empieza con un espacio");
  assert.equal(await auth.requestSessionToken(), auth.SESSION_MARKER, "el navegador ya tiene sesión");
  // Un cierre nativo (segundo Esc seguido) no se lleva la clave: el diálogo se vuelve a abrir.
  const abierto = doc.todos.find((n) => n.tag === "dialog");
  abierto.open = false;
  abierto.onclose();
  assert.equal(abierto.open, true);
  porTexto(doc, "Ya la guardé").onclick();
  assert.equal(await fin, true);
  const dialogo = doc.todos.find((n) => n.tag === "dialog");
  assert.equal(dialogo.removed, true);
  assert.equal(dialogo.children.length, 0, "el diálogo se vacía antes de quitarse");
});

test("clave propia: va en el cuerpo; un 422 deja escribir otra sin gastar el código", async () => {
  const doc = documentoFalso();
  const cuerpos = [];
  let intento = 0;
  abrirConfiguracion({
    doc, codigo: "", ubicacion: { protocol: "https:", hostname: "x" },
    fetchFn: async (url, op) => {
      cuerpos.push(JSON.parse(op.body));
      intento += 1;
      return intento === 1
        ? respuesta({ detail: "La clave debe tener entre 20 y 128 caracteres: letras sin tilde, números y . _ ~ -" }, 422)
        : respuesta({ clave: "mi.clave.de.casa~1234567", comando_registro: "c", url_mcp: "u" });
    },
  });
  const inputs = doc.todos.filter((n) => n.tag === "input");
  const codigo = inputs[0];
  const radioPropia = inputs.find((n) => n.value === "propia");
  const entradaPropia = inputs.find((n) => n.type === "password");
  codigo.value = "abcde fghjk";
  radioPropia.checked = true;
  radioPropia.onchange();
  entradaPropia.value = "corta";
  const form = doc.todos.find((n) => n.tag === "form");
  await form.onsubmit({ preventDefault() {} });
  assert.deepEqual(cuerpos[0], { codigo: "abcde fghjk", modo: "propia", clave: "corta" });
  const error = doc.todos.find((n) => n.attrs.role === "alert");
  assert.equal(error.hidden, false);
  assert.match(error.textContent, /entre 20 y 128/);
  assert.equal(codigo.value, "abcde fghjk", "el código se conserva para reintentar");
});

test("sin código ni enlace: pide escribirlo y no llama al servidor", async () => {
  const doc = documentoFalso();
  let llamado = false;
  abrirConfiguracion({ doc, codigo: "", ubicacion: {}, fetchFn: async () => { llamado = true; } });
  await doc.todos.find((n) => n.tag === "form").onsubmit({ preventDefault() {} });
  assert.equal(llamado, false);
  assert.match(doc.todos.find((n) => n.attrs.role === "alert").textContent, /Escribe el código/);
});

test("409: Forja ya estaba configurada, la pantalla se cierra sin sesión nueva y lo dice", async () => {
  const doc = documentoFalso();
  const avisos = [];
  const fin = abrirConfiguracion({ doc, codigo: "ABCDE-FGHJK", ubicacion: {}, avisar: (t) => avisos.push(t),
    fetchFn: async () => respuesta({ detail: "Forja ya está configurada. Inicia sesión con tu clave." }, 409) });
  await doc.todos.find((n) => n.tag === "form").onsubmit({ preventDefault() {} });
  assert.equal(await fin, false);
  assert.deepEqual(avisos, ["Forja ya está configurada. Inicia sesión con tu clave."]);
  await tick();
});

test("403 con el código del enlace: se oculta «recibido» y se pide escribir otro", async () => {
  const doc = documentoFalso();
  abrirConfiguracion({ doc, codigo: "ABCDE-FGHJK", ubicacion: {}, fetchFn: async () => respuesta({ detail: "Código de configuración incorrecto." }, 403) });
  await doc.todos.find((n) => n.tag === "form").onsubmit({ preventDefault() {} });
  const recibido = doc.todos.find((n) => n.className === "fj-configurar__recibido");
  const codigo = doc.todos.find((n) => n.tag === "input");
  assert.equal(recibido.hidden, true);
  assert.equal(codigo.value, "");
  assert.match(doc.todos.find((n) => n.attrs.role === "alert").textContent, /incorrecto/);
});
