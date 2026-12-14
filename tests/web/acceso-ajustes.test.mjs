// Pantalla «Acceso a Forja» (ADR 0042, P4): app/web/static/js/acceso-ajustes.js.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { auth } from "./_dom.mjs";

const version = /\?v=(\d+)/.exec(readFileSync(new URL("../../app/web/index.html", import.meta.url), "utf8"))[1];
const { abrirAcceso, iniciarPanelAcceso, pedir, tiempoRelativo, TEXTOS_ACCESO } = await import(`../../app/web/static/js/acceso-ajustes.js?v=${version}`);
const { TEXTOS } = await import(`../../app/web/static/js/acceso.js?v=${version}`);

const CLAVE = "n".repeat(43);
const REGISTRO = `claude mcp add --transport http forja-http http://localhost:8710/mcp --header "X-Forja-Token: ${CLAVE}"`;
const QUITAR = "claude mcp remove forja-http";
const ROTADA = { clave: CLAVE, comando_registro: REGISTRO, comando_quitar: QUITAR, url_mcp: "http://localhost:8710/mcp" };
const AHORA = Date.parse("2026-12-14T12:00:00Z");
const ESTE = { id: "s_0000000000000001", nombre: "Chrome en Linux", origen: "configuracion", creada: "2026-12-10T08:00:00Z", ultimo_uso: "2026-12-14T11:58:00Z", actual: true };
const OTRO = { id: "s_0000000000000002", nombre: "<img src=x onerror=alert(1)>", origen: "clave", creada: "2026-12-12T08:00:00Z", ultimo_uso: "2026-12-13T09:00:00Z", actual: false };

function documentoFalso() {
  const todos = [];
  return {
    todos,
    body: { append() {} },
    createElement(tag) {
      const n = {
        tag, children: [], attrs: {}, hidden: false, disabled: false, value: "", type: "", _texto: "",
        get textContent() { return n._texto + n.children.map((h) => h.textContent).join(""); },
        set textContent(v) { n._texto = String(v); n.children = []; },
        set innerHTML(v) { throw new Error("innerHTML no se usa en esta pantalla"); },
        append(...h) { n.children.push(...h); },
        replaceChildren(...h) { n._texto = ""; n.children = h; },
        setAttribute(k, v) { n.attrs[k] = String(v); },
        showModal() { n.open = true; }, close() { n.open = false; }, remove() { n.removed = true; }, focus() {},
      };
      todos.push(n);
      return n;
    },
  };
}
const dialogoDe = (doc) => doc.todos.find((n) => n.tag === "dialog");
const vivos = (doc) => {
  const recorrer = (n) => [n, ...n.children.flatMap(recorrer)];
  const d = dialogoDe(doc);
  return d.removed ? [] : recorrer(d);
};
const porTexto = (doc, texto) => vivos(doc).find((n) => n.tag === "button" && n.textContent === texto);
const enPantalla = (doc) => vivos(doc).map((n) => n._texto).join("\n");
const titulo = (doc) => vivos(doc).find((n) => n.tag === "h2")?.textContent;
const alertas = (doc) => vivos(doc).filter((n) => n.attrs.role === "alert" && !n.hidden).map((n) => n.textContent);
const tick = async () => { for (let i = 0; i < 8; i += 1) await new Promise((r) => setTimeout(r, 0)); };
const respuesta = (cuerpo, status = 200) => ({ ok: status < 400, status, json: async () => { if (cuerpo === undefined) throw new Error("sin cuerpo"); return cuerpo; } });

/** Servidor falso: `rutas` es "MÉTODO /ruta" → respuesta o función; anota cada llamada. */
function servidor(rutas) {
  const llamadas = [];
  const fetchFn = async (url, op = {}) => {
    const llave = `${op.method || "GET"} ${url}`;
    llamadas.push({ llave, op });
    const r = rutas[llave];
    if (!r) throw new Error(`llamada inesperada: ${llave}`);
    return typeof r === "function" ? r(op) : r;
  };
  return { fetchFn, llamadas, de: (llave) => llamadas.filter((l) => l.llave === llave) };
}
const base = (extra = {}, dispositivos = [ESTE, OTRO], estado = {}) => ({
  "GET /acceso/estado": () => respuesta({ estado: "configurada", clave_fija: false, sesion: true, dispositivo: ESTE, ...estado }),
  "GET /acceso/dispositivos": () => respuesta({ dispositivos }),
  ...extra,
});
async function abrir(rutas, opciones = {}) {
  const doc = documentoFalso();
  const s = servidor(rutas);
  const fin = abrirAcceso({ doc, fetchFn: s.fetchFn, ubicacion: { protocol: "http:", hostname: "localhost" }, ahora: () => AHORA, ...opciones });
  await tick();
  return { doc, fin, ...s };
}

test("tiempoRelativo: momento, minutos, horas y días", () => {
  assert.equal(tiempoRelativo(null, AHORA), "sin uso todavía");
  assert.equal(tiempoRelativo("2026-12-14T11:55:00Z", AHORA), "hace un momento");
  assert.equal(tiempoRelativo("2026-12-14T11:20:00Z", AHORA), "hace 40 min");
  assert.equal(tiempoRelativo("2026-12-14T09:00:00Z", AHORA), "hace 3 h");
  assert.equal(tiempoRelativo("2026-12-13T09:00:00Z", AHORA), "hace 1 día");
  assert.equal(tiempoRelativo("2026-12-04T09:00:00Z", AHORA), "hace 10 días");
});

test("pedir: cookie del mismo origen, JSON solo con cuerpo, y nunca la cabecera de la clave", async () => {
  const s = servidor({ "POST /x": respuesta({ a: 1 }), "DELETE /y": respuesta(undefined, 204), "GET /z": respuesta({ detail: "Texto fijo." }, 409) });
  assert.deepEqual(await pedir(s.fetchFn, "/x", { method: "POST", cuerpo: { b: 2 } }), { ok: true, status: 200, datos: { a: 1 }, error: "" });
  assert.equal(s.llamadas[0].op.credentials, "same-origin");
  assert.equal(s.llamadas[0].op.headers["Content-Type"], "application/json");
  assert.equal((await pedir(s.fetchFn, "/y", { method: "DELETE" })).ok, true);
  assert.equal(s.llamadas[1].op.body, undefined);
  assert.equal((await pedir(s.fetchFn, "/z")).error, "Texto fijo.");
  assert.equal((await pedir(async () => { throw new TypeError("Failed to fetch"); }, "/z")).error, TEXTOS.sinConexion);
  for (const l of s.llamadas) assert.equal(Object.keys(l.op.headers).some((k) => /token|authorization/i.test(k)), false);
});

test("gestión: lista con «Este navegador», más nuevo primero, y los nombres como texto", async () => {
  const { doc } = await abrir(base());
  assert.equal(titulo(doc), "Acceso a Forja");
  const filas = vivos(doc).filter((n) => n.className === "fj-acceso__fila");
  assert.equal(filas.length, 2);
  assert.match(filas[0].textContent, /<img src=x onerror=alert\(1\)>/, "el nombre se pinta tal cual, como texto");
  assert.match(filas[0].textContent, /Clave · Abierta el .*2026 · Último uso hace 1 día/);
  assert.match(filas[1].textContent, /Chrome en LinuxEste navegador/);
  assert.match(filas[1].textContent, /Primer arranque · .* · Último uso hace un momento/);
  assert.equal(filas[0].children[1].textContent, "Cerrar sesión");
  assert.equal(filas[1].children[1].textContent, "Cerrar esta sesión");
  assert.equal(porTexto(doc, "Rotar la clave…").disabled, false);
  assert.equal(porTexto(doc, "Cerrar las demás sesiones").disabled, false);
  assert.equal(enPantalla(doc).includes(TEXTOS_ACCESO.clave), true);
});

test("una sola sesión: «Cerrar las demás sesiones» queda desactivado", async () => {
  const { doc } = await abrir(base({}, [ESTE]));
  assert.equal(porTexto(doc, "Cerrar las demás sesiones").disabled, true);
});

test("clave fija por FORJA_TOKEN: no se puede rotar y lo explica", async () => {
  const { doc } = await abrir(base({}, [ESTE], { clave_fija: true }));
  assert.equal(porTexto(doc, "Rotar la clave…").disabled, true);
  assert.equal(enPantalla(doc).includes(TEXTOS_ACCESO.claveFija), true);
});

test("http fuera del propio equipo: avisa y enlaza a la dirección https", async () => {
  const { doc } = await abrir(base(), { ubicacion: { protocol: "http:", hostname: "192.168.1.80" } });
  assert.equal(enPantalla(doc).includes(TEXTOS_ACCESO.sinCifrar), true);
  assert.equal(vivos(doc).find((n) => n.tag === "a").href, "https://192.168.1.80:8711/");
  const local = await abrir(base());
  assert.equal(enPantalla(local.doc).includes(TEXTOS_ACCESO.sinCifrar), false);
});

test("sin configurar y sin sesión: cada estado con su texto; entrar recarga el panel", async () => {
  const sin = await abrir({ "GET /acceso/estado": respuesta({ estado: "sin_configurar", clave_fija: false, sesion: false }) });
  assert.equal(enPantalla(sin.doc).includes(auth.TEXTO_SIN_CONFIGURAR), true);
  assert.equal(sin.de("GET /acceso/dispositivos").length, 0);

  let conSesion = false;
  const pedidas = [];
  const { doc, de } = await abrir({
    "GET /acceso/estado": () => respuesta({ estado: "configurada", clave_fija: false, sesion: conSesion }),
    "GET /acceso/dispositivos": () => respuesta({ dispositivos: [ESTE] }),
  }, { pedirClave: async (motivo) => { pedidas.push(motivo); conSesion = true; return auth.SESSION_MARKER; } });
  assert.equal(enPantalla(doc).includes(TEXTOS_ACCESO.sinSesion), true);
  assert.equal(de("GET /acceso/dispositivos").length, 0);
  await porTexto(doc, "Entrar con la clave").onclick();
  await tick();
  assert.equal(pedidas.length, 1);
  assert.equal(vivos(doc).filter((n) => n.className === "fj-acceso__fila").length, 1);
});

test("fallo de red al cargar: lo dice y deja reintentar", async () => {
  let caido = true;
  const { doc } = await abrir({
    "GET /acceso/estado": () => { if (caido) throw new TypeError("Failed to fetch"); return respuesta({ estado: "configurada", sesion: true }); },
    "GET /acceso/dispositivos": () => respuesta({ dispositivos: [ESTE] }),
  });
  assert.deepEqual(alertas(doc), [TEXTOS.sinConexion]);
  caido = false;
  porTexto(doc, "Reintentar").onclick();
  await tick();
  assert.equal(vivos(doc).filter((n) => n.className === "fj-acceso__fila").length, 1);
});

test("la lista no carga: «No se pudo cargar la lista» con Reintentar, y la clave sigue rotable", async () => {
  const { doc } = await abrir(base({ "GET /acceso/dispositivos": () => respuesta({ detail: "x" }, 500) }));
  assert.match(alertas(doc)[0], /^No se pudo cargar la lista\. Reintentar$/);
  assert.equal(porTexto(doc, "Rotar la clave…").disabled, false);
});

test("401 en la lista: se olvida la sesión y el panel pasa a pedir la clave", async () => {
  auth.markSessionOpen();
  let n = 0;
  const { doc } = await abrir({
    "GET /acceso/estado": () => { n += 1; return respuesta({ estado: "configurada", clave_fija: false, sesion: n === 1 }); },
    "GET /acceso/dispositivos": () => respuesta({ detail: "token requerido" }, 401),
  });
  assert.equal(n, 2, "tras el 401 se consulta el estado una vez más");
  assert.equal(enPantalla(doc).includes(TEXTOS_ACCESO.sinSesion), true);
});

test("cerrar la sesión de otro navegador: confirma, DELETE con su id y la lista se refresca", async () => {
  let lista = [ESTE, OTRO];
  const { doc, de, llamadas } = await abrir(base({
    "GET /acceso/dispositivos": () => respuesta({ dispositivos: lista }),
    [`DELETE /acceso/dispositivos/${OTRO.id}`]: () => { lista = [ESTE]; return respuesta(undefined, 204); },
  }));
  vivos(doc).filter((n) => n.className === "fj-acceso__fila")[0].children[1].onclick();
  assert.equal(titulo(doc), "Cerrar sesión");
  assert.match(enPantalla(doc), /Ese navegador tendrá que volver a escribir la clave\./);
  assert.equal(enPantalla(doc).includes(TEXTOS_ACCESO.propia), false);
  assert.equal(llamadas.some((l) => l.llave.startsWith("DELETE")), false, "sin confirmar no se llama");
  await porTexto(doc, "Cerrar sesión").onclick();
  await tick();
  assert.equal(de(`DELETE /acceso/dispositivos/${OTRO.id}`).length, 1);
  assert.equal(vivos(doc).filter((n) => n.className === "fj-acceso__fila").length, 1);
  assert.match(enPantalla(doc), /Sesión cerrada\./);
});

test("cancelar el cierre vuelve a la lista sin llamar", async () => {
  const { doc, llamadas } = await abrir(base());
  vivos(doc).filter((n) => n.className === "fj-acceso__fila")[0].children[1].onclick();
  porTexto(doc, "Cancelar").onclick();
  await tick();
  assert.equal(titulo(doc), "Acceso a Forja");
  assert.equal(llamadas.some((l) => l.llave.startsWith("DELETE")), false);
});

test("404 al cerrar: ese navegador ya no tenía sesión; se refresca y lo dice", async () => {
  const { doc } = await abrir(base({ [`DELETE /acceso/dispositivos/${OTRO.id}`]: () => respuesta({ detail: "Ese navegador ya no tiene sesión." }, 404) }));
  vivos(doc).filter((n) => n.className === "fj-acceso__fila")[0].children[1].onclick();
  await porTexto(doc, "Cerrar sesión").onclick();
  await tick();
  assert.equal(titulo(doc), "Acceso a Forja");
  assert.match(enPantalla(doc), /Ese navegador ya no tiene sesión\./);
});

test("cerrar la propia sesión: avisa del restablecimiento, cierra el panel y el visor olvida la sesión", async () => {
  auth.markSessionOpen();
  const avisos = [];
  const { doc, fin, de } = await abrir(base({ [`DELETE /acceso/dispositivos/${ESTE.id}`]: () => respuesta(undefined, 204) }), { avisar: (t) => avisos.push(t) });
  vivos(doc).filter((n) => n.className === "fj-acceso__fila")[1].children[1].onclick();
  assert.equal(enPantalla(doc).includes(TEXTOS_ACCESO.propia), true);
  await porTexto(doc, "Cerrar sesión").onclick();
  assert.equal(await fin, "cerrada");
  assert.equal(de(`DELETE /acceso/dispositivos/${ESTE.id}`).length, 1);
  assert.equal(dialogoDe(doc).removed, true);
  assert.deepEqual(avisos, [TEXTOS_ACCESO.cerrada]);
  // El visor ya no cree tener sesión: la siguiente acción protegida consulta el estado.
  let consultado = false;
  const fetchReal = globalThis.fetch;
  globalThis.fetch = async () => { consultado = true; return { ok: true, json: async () => ({ estado: "configurada", sesion: true }) }; };
  try { await auth.requestSessionToken(); } finally { globalThis.fetch = fetchReal; }
  assert.equal(consultado, true);
});

test("cerrar las demás y cerrar todas: cuerpo exacto de cada una", async () => {
  const cuerpos = [];
  const rutas = base({ "POST /acceso/dispositivos/cerrar-todas": (op) => { cuerpos.push(JSON.parse(op.body)); return respuesta({ cerradas: 1 }); } });
  const a = await abrir(rutas);
  porTexto(a.doc, "Cerrar las demás sesiones").onclick();
  assert.equal(enPantalla(a.doc).includes(TEXTOS_ACCESO.propia), false);
  await porTexto(a.doc, "Cerrar sesión").onclick();
  await tick();
  assert.match(enPantalla(a.doc), /Las demás sesiones quedaron cerradas\./);
  const b = await abrir(rutas);
  porTexto(b.doc, "Cerrar todas, incluida esta").onclick();
  assert.equal(enPantalla(b.doc).includes(TEXTOS_ACCESO.propia), true);
  await porTexto(b.doc, "Cerrar sesión").onclick();
  assert.equal(await b.fin, "cerrada");
  assert.deepEqual(cuerpos, [{ incluida_esta: false }, { incluida_esta: true }]);
});

test("rotar: un solo POST {confirmar:true} tras confirmar; clave oculta, dos comandos y «Ya la guardé» la borra", async () => {
  const copiado = [];
  const { doc, de } = await abrir(base({
    "POST /acceso/clave/rotar": () => respuesta({ ...ROTADA }),
    "POST /acceso/dispositivos/cerrar-todas": () => respuesta({ cerradas: 2 }),
  }), { portapapeles: { writeText: async (t) => copiado.push(t) } });
  porTexto(doc, "Rotar la clave…").onclick();
  assert.equal(titulo(doc), "¿Rotar la clave?");
  assert.equal(enPantalla(doc).includes(TEXTOS_ACCESO.rotar), true);
  assert.equal(de("POST /acceso/clave/rotar").length, 0, "abrir la confirmación no rota");
  await porTexto(doc, "Rotar la clave").onclick();
  const posts = de("POST /acceso/clave/rotar");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].op.body, JSON.stringify({ confirmar: true }));
  assert.equal(posts[0].op.credentials, "same-origin");

  assert.equal(titulo(doc), "Guarda tu clave nueva");
  assert.equal(enPantalla(doc).includes(CLAVE), false, "la clave nace oculta, también dentro del comando");
  assert.equal(enPantalla(doc).includes(QUITAR), true);
  assert.equal(enPantalla(doc).includes(TEXTOS_ACCESO.sospecha), true);
  assert.equal(enPantalla(doc).includes(TEXTOS_ACCESO.dosPestanas), true);
  const etiquetas = vivos(doc).filter((n) => n.className === "fj-configurar__etiqueta").map((n) => n.textContent);
  assert.deepEqual(etiquetas, ["Clave nueva de Forja", "1. Quita el registro anterior", "2. Registra la clave nueva"]);

  // Esc no cierra con la clave en pantalla.
  let evitado = false;
  dialogoDe(doc).oncancel({ preventDefault() { evitado = true; } });
  assert.equal(evitado, true);
  assert.equal(dialogoDe(doc).removed, undefined);
  assert.equal(titulo(doc), "Guarda tu clave nueva");

  // Segundo Esc seguido: el navegador no deja cancelarlo y cierra el diálogo por su cuenta.
  // Chrome no siempre dispara `close` después: basta el `cancel` no cancelable para reabrir.
  dialogoDe(doc).oncancel({ cancelable: false, preventDefault() {} });
  dialogoDe(doc).open = false;
  await tick();
  assert.equal(dialogoDe(doc).open, true, "con la clave en pantalla el diálogo se vuelve a abrir");
  dialogoDe(doc).open = false;
  dialogoDe(doc).onclose();
  assert.equal(dialogoDe(doc).open, true, "también si llega el evento close");
  assert.equal(titulo(doc), "Guarda tu clave nueva");

  porTexto(doc, "Mostrar").onclick();
  assert.equal(enPantalla(doc).includes(CLAVE), true);
  await porTexto(doc, "Copiar clave").onclick();
  const copiarComando = vivos(doc).filter((n) => n.tag === "button" && n.textContent === "Copiar comando");
  assert.equal(copiarComando.length, 2);
  await copiarComando[0].onclick();
  await copiarComando[1].onclick();
  assert.deepEqual(copiado, [CLAVE, ` ${QUITAR}`, ` ${REGISTRO}`], "los comandos copiados empiezan con un espacio");

  await porTexto(doc, "Cerrar las demás sesiones").onclick();
  assert.match(enPantalla(doc), /Se cerraron 2 sesiones\./);
  assert.equal(enPantalla(doc).includes(CLAVE), true, "cerrar las demás no quita la clave de la pantalla");

  porTexto(doc, "Ya la guardé").onclick();
  await tick();
  assert.equal(titulo(doc), "Acceso a Forja");
  assert.equal(enPantalla(doc).includes(CLAVE), false);
  assert.equal(JSON.stringify(doc.todos.filter((n) => vivos(doc).includes(n)).map((n) => n._texto)).includes(CLAVE), false);
  // Ya sin clave, Esc cierra.
  dialogoDe(doc).oncancel({ preventDefault() {} });
  assert.equal(dialogoDe(doc).removed, true);
});

test("errores al rotar: 429, 409, 403, 500 y red se muestran con el texto del servidor", async () => {
  const casos = [
    [429, "Demasiados intentos. Espera 3601 segundos."],
    [409, "La clave la fija FORJA_TOKEN en la configuración del contenedor; cámbiala allí."],
    [403, "La clave solo se rota desde el visor, con una sesión abierta."],
    [500, "No se pudo guardar la clave nueva. La clave anterior sigue valiendo."],
  ];
  for (const [status, detail] of casos) {
    const { doc } = await abrir(base({ "POST /acceso/clave/rotar": () => respuesta({ detail }, status) }));
    porTexto(doc, "Rotar la clave…").onclick();
    await porTexto(doc, "Rotar la clave").onclick();
    assert.deepEqual(alertas(doc), [detail]);
    assert.equal(porTexto(doc, "Rotar la clave").disabled, false, "se puede reintentar");
    assert.equal(titulo(doc), "¿Rotar la clave?");
  }
  const red = await abrir(base({ "POST /acceso/clave/rotar": () => { throw new TypeError("Failed to fetch"); } }));
  porTexto(red.doc, "Rotar la clave…").onclick();
  await porTexto(red.doc, "Rotar la clave").onclick();
  assert.deepEqual(alertas(red.doc), [TEXTOS.sinConexion]);
});

test("401 al rotar: se olvida la sesión y el panel pide entrar", async () => {
  auth.markSessionOpen();
  let n = 0;
  const { doc } = await abrir({
    "GET /acceso/estado": () => { n += 1; return respuesta({ estado: "configurada", clave_fija: false, sesion: n === 1 }); },
    "GET /acceso/dispositivos": () => respuesta({ dispositivos: [ESTE] }),
    "POST /acceso/clave/rotar": () => respuesta({ detail: "token requerido" }, 401),
  });
  porTexto(doc, "Rotar la clave…").onclick();
  await porTexto(doc, "Rotar la clave").onclick();
  await tick();
  assert.equal(enPantalla(doc).includes(TEXTOS_ACCESO.sinSesion), true);
});

test("el visor nunca envía la clave: X-Forja-Token solo aparece en comentarios", () => {
  const dir = new URL("../../app/web/static/js/", import.meta.url);
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".js"))) {
    const lineas = readFileSync(new URL(f, dir), "utf8").split("\n").filter((l) => l.includes("X-Forja-Token"));
    for (const l of lineas) assert.match(l.trim(), /^(\/\/|\*|\/\*)/, `${f}: la cabecera de la clave no se usa en el visor`);
  }
  const fuente = readFileSync(new URL("acceso-ajustes.js", dir), "utf8");
  assert.equal(/innerHTML|sessionStorage|localStorage/.test(fuente), false);
});

test("401 que no se recupera: se pregunta el estado una sola vez más y no se insiste", async () => {
  auth.markSessionOpen();
  const { doc, de } = await abrir(base({ "GET /acceso/dispositivos": () => respuesta({ detail: "token requerido" }, 401) }));
  assert.equal(de("GET /acceso/estado").length, 2);
  assert.equal(de("GET /acceso/dispositivos").length, 2);
  assert.deepEqual(alertas(doc), [TEXTOS_ACCESO.sesionCaida]);
});

test("cierre nativo sin clave en pantalla: se limpia todo y «Acceso» se puede volver a abrir", async () => {
  const doc = documentoFalso();
  const s = servidor(base());
  const disparador = {};
  iniciarPanelAcceso({ boton: disparador, doc, fetchFn: s.fetchFn, ubicacion: {}, ahora: () => AHORA });
  const primera = disparador.onclick();
  await tick();
  const d1 = dialogoDe(doc);
  d1.open = false;
  d1.onclose();
  await primera;
  assert.equal(d1.removed, true);
  assert.equal(d1.children.length, 0);
  disparador.onclick();
  await tick();
  assert.equal(doc.todos.filter((n) => n.tag === "dialog").length, 2, "el botón abre un panel nuevo");
});

test("401 al cerrar las demás con la clave en pantalla: la clave se queda y lo explica", async () => {
  const { doc } = await abrir(base({
    "POST /acceso/clave/rotar": () => respuesta({ ...ROTADA }),
    "POST /acceso/dispositivos/cerrar-todas": () => respuesta({ detail: "token requerido" }, 401),
  }));
  porTexto(doc, "Rotar la clave…").onclick();
  await porTexto(doc, "Rotar la clave").onclick();
  await porTexto(doc, "Cerrar las demás sesiones").onclick();
  assert.equal(titulo(doc), "Guarda tu clave nueva");
  assert.equal(enPantalla(doc).includes(TEXTOS_ACCESO.sesionCaidaConClave), true);
});

test("Esc mientras se rota: el panel no se cierra y la clave nueva llega a verse", async () => {
  let soltar;
  const { doc } = await abrir(base({ "POST /acceso/clave/rotar": () => new Promise((r) => { soltar = () => r(respuesta({ ...ROTADA })); }) }));
  porTexto(doc, "Rotar la clave…").onclick();
  const enVuelo = porTexto(doc, "Rotar la clave").onclick();
  await tick();
  assert.equal(porTexto(doc, "Cancelar").disabled, true, "no se cancela una rotación en vuelo");
  dialogoDe(doc).oncancel({ cancelable: false, preventDefault() {} });
  dialogoDe(doc).open = false;
  dialogoDe(doc).onclose();
  assert.equal(dialogoDe(doc).removed, undefined);
  assert.equal(dialogoDe(doc).open, true);
  soltar();
  await enVuelo;
  assert.equal(titulo(doc), "Guarda tu clave nueva");
});
