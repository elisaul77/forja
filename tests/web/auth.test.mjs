import test from "node:test";
import assert from "node:assert/strict";
import { documentoQueResponde, fetchConAcceso } from "./_dialogo.mjs";
import { auth } from "./_dom.mjs";

const { requestSessionToken, forgetSessionToken, markSessionOpen, SESSION_MARKER, TEXTO_SIN_CONFIGURAR } = auth;

// Las notas de DOM completas viven en _dialogo.mjs; aquí hace falta ver los nodos.
function setup(opciones = {}, delegado = async () => { throw new Error("no debe llamarse"); }) {
  forgetSessionToken();
  const nodes = [];
  const almacenamiento = { setItem() { throw new Error("la clave no se guarda en el navegador"); },
    getItem() { throw new Error("la clave no se lee del navegador"); }, removeItem() {} };
  globalThis.sessionStorage = almacenamiento;
  globalThis.localStorage = almacenamiento;
  globalThis.document = {
    body: { append() {} },
    createElement(tag) {
      const node = { tag, value: "", children: [], append(...c) { this.children.push(...c); },
        setAttribute() {}, showModal() { this.open = true; }, close() { this.open = false; },
        remove() { this.removed = true; }, focus() {} };
      nodes.push(node);
      return node;
    },
  };
  globalThis.fetch = fetchConAcceso(delegado, opciones);
  return { nodes, acceso: globalThis.fetch.acceso };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const enviar = async (nodes, valor) => {
  nodes.find((n) => n.tag === "input").value = valor;
  await nodes.find((n) => n.tag === "form").onsubmit({ preventDefault() {} });
};

test("estado.sesion=true: resuelve con un marcador no secreto y sin diálogo", async () => {
  const { nodes } = setup({ sesion: true });
  assert.equal(await requestSessionToken(), SESSION_MARKER);
  assert.equal(nodes.length, 0);
  // con la sesión en memoria ya no vuelve a preguntar al servidor
  assert.equal(await requestSessionToken(), SESSION_MARKER);
  assert.deepEqual(globalThis.fetch.acceso.log, ["estado"]);
});

test("un solo diálogo compartido; al enviar, la clave se cambia por sesión y no queda en ninguna parte", async () => {
  const { nodes, acceso } = setup({ clave: "dummy-test-key" });
  const first = requestSessionToken(), second = requestSessionToken();
  assert.equal(first, second);
  await tick();
  const input = nodes.find((n) => n.tag === "input");
  assert.equal(input.type, "password");
  await enviar(nodes, "  dummy-test-key  ");
  assert.equal(await first, SESSION_MARKER);
  assert.notEqual(await first, "dummy-test-key");
  assert.equal(input.value, "");
  assert.equal(nodes.find((n) => n.tag === "dialog").removed, true);
  assert.deepEqual(acceso.log, ["estado", "sesion"]);
  assert.deepEqual(JSON.parse(acceso.cuerpos[0]), { clave: "dummy-test-key" });
  assert.equal(await requestSessionToken(), SESSION_MARKER);
  assert.equal(acceso.log.length, 2, "con sesión no vuelve a preguntar");
});

test("clave incorrecta: el error del servidor sale en el diálogo y se puede reintentar", async () => {
  const { nodes } = setup({ clave: "buena" });
  const asked = requestSessionToken();
  await tick();
  await enviar(nodes, "mala");
  const error = nodes.find((n) => n.tag === "p" && n.className === "fj-pregunta__error");
  assert.equal(error.textContent, "Clave incorrecta.");
  assert.equal(error.hidden, false);
  assert.equal(nodes.find((n) => n.tag === "input").value, "");
  await enviar(nodes, "buena");
  assert.equal(await asked, SESSION_MARKER);
});

for (const [status, detail] of [[403, "Acceso denegado."], [429, "Demasiados intentos. Espera 30 s."], [409, "Forja aún no está configurada."]]) {
  test(`error ${status} del servidor: se muestra su texto fijo`, async () => {
    const { nodes } = setup({ clave: "x", fallo: { status, detail } });
    const asked = requestSessionToken();
    await tick();
    await enviar(nodes, "x");
    const error = nodes.find((n) => n.tag === "p" && n.className === "fj-pregunta__error");
    assert.equal(error.textContent, status === 409 ? TEXTO_SIN_CONFIGURAR : detail);
    nodes.find((n) => n.textContent === "Cancelar").onclick();
    assert.equal(await asked, "");
  });
}

test("estado sin_configurar: no pide clave y dice cómo configurar", async () => {
  const { nodes, acceso } = setup({ estado: "sin_configurar" });
  const asked = requestSessionToken();
  await tick();
  assert.equal(nodes.some((n) => n.tag === "input"), false);
  assert.equal(nodes.some((n) => n.textContent === TEXTO_SIN_CONFIGURAR), true);
  assert.equal(TEXTO_SIN_CONFIGURAR, "Forja aún no está configurada. Abre el enlace de configuración que da scripts/configurar.sh.");
  nodes.find((n) => n.textContent === "Cerrar").onclick();
  assert.equal(await asked, "");
  assert.deepEqual(acceso.log, ["estado"]);
});

test("cancelar no deja sesión y permite pedir otra vez", async () => {
  const { nodes } = setup({ clave: "x" });
  const first = requestSessionToken();
  await tick();
  nodes.find((n) => n.tag === "dialog").oncancel({ preventDefault() {} });
  assert.equal(await first, "");
  const second = requestSessionToken();
  await tick();
  nodes.filter((n) => n.tag === "button" && n.textContent === "Cancelar").at(-1).onclick();
  assert.equal(await second, "");
  assert.equal(nodes.filter((n) => n.tag === "dialog").length, 2);
});

test("tras un 401 (forgetSessionToken) vuelve a preguntar y avisa de que la anterior no valía", async () => {
  const { nodes, acceso } = setup({ clave: "x" });
  const first = requestSessionToken();
  await tick();
  await enviar(nodes, "x");
  await first;
  forgetSessionToken();
  acceso.sesion = false;
  const before = nodes.length;
  const second = requestSessionToken();
  await tick();
  const notice = nodes.slice(before).find((n) => n.className === "fj-pregunta__error");
  assert.equal(notice.hidden, false);
  assert.match(notice.textContent, /no era válida/);
  nodes.slice(before).find((n) => n.textContent === "Cancelar").onclick();
  assert.equal(await second, "");
  const third = requestSessionToken();
  await tick();
  assert.equal(nodes.filter((n) => n.className === "fj-pregunta__error").at(-1).hidden, false);
  nodes.filter((n) => n.textContent === "Cancelar").at(-1).onclick();
  await third;
});

test("markSessionOpen: otra pantalla (configuración) abre sesión y no hay diálogo", async () => {
  const { nodes } = setup();
  markSessionOpen();
  assert.equal(await requestSessionToken(), SESSION_MARKER);
  assert.equal(nodes.length, 0);
});

test("ayuda del diálogo: la clave de la configuración y «Forja recordará este navegador»", async () => {
  const { nodes } = setup({ clave: "x" });
  const asked = requestSessionToken();
  await tick();
  assert.equal(nodes.some((n) => n.textContent?.includes("Forja recordará este navegador")), true);
  assert.equal(nodes.some((n) => n.textContent?.includes("solo en esta pestaña")), false);
  nodes.find((n) => n.textContent === "Cancelar").onclick();
  await asked;
});

test("requestText returns the trimmed text, or empty when cancelled", async () => {
  const { requestText } = auth;
  const { nodes } = setup();
  const asked = requestText({ title: "Nueva rama", label: "Nombre", pattern: "[A-Za-z0-9_-]+" });
  const input = nodes.find((n) => n.tag === "input");
  assert.equal(input.pattern, "[A-Za-z0-9_-]+");
  input.value = "  prueba-1 ";
  nodes.find((n) => n.tag === "form").onsubmit({ preventDefault() {} });
  assert.equal(await asked, "prueba-1");
  const cancelled = requestText({ title: "Nueva rama", label: "Nombre" });
  nodes.filter((n) => n.tag === "dialog").at(-1).oncancel({ preventDefault() {} });
  assert.equal(await cancelled, "");
});

test("ninguna petición protegida lleva X-Forja-Token ni se usa sessionStorage/localStorage en app/web", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const raiz = path.resolve(import.meta.dirname, "../../app/web");
  const hallados = [];
  const recorrer = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const ruta = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== "vendor") recorrer(ruta); continue; }
      if (!/\.(js|html)$/.test(e.name)) continue;
      const texto = fs.readFileSync(ruta, "utf8");
      if (/X-Forja-Token|fj_token|sessionStorage/.test(texto)) hallados.push(path.relative(raiz, ruta));
    }
  };
  recorrer(raiz);
  assert.deepEqual(hallados, []);
});
