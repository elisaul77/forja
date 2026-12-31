// Forja's own dialogs: the access key and short text questions.
// They replace window.prompt, which blocks the page and is missing in
// embedded browsers. The key is exchanged once for the HttpOnly cookie session
// (POST /acceso/sesion, ADR 0039); the viewer never stores or resends it.
let pending = null;
// Memory-only knowledge that the browser holds a cookie session. The cookie
// itself is HttpOnly: the viewer cannot read it, only ask GET /acceso/estado.
let hasSession = false;
// True after a 401 dropped a session we had: the next dialog says so.
let rejected = false;

/** Non-secret truthy marker `requestSessionToken` resolves to once a cookie session exists. */
export const SESSION_MARKER = "sesion";
export const TEXTO_SIN_CONFIGURAR = "Forja aún no está configurada. Abre el enlace de configuración que da scripts/configurar.sh.";
const TEXTO_SIN_CONEXION = "No se pudo conectar con Forja. Comprueba que esté en marcha y vuelve a intentarlo.";

/** A 401 happened: forget the session so the next protected action asks for the key again. */
export function forgetSessionToken() {
  if (hasSession) rejected = true;
  hasSession = false;
}

/** The person closed this browser's session on purpose: no "invalid key" notice next time. */
export function markSessionClosed() {
  hasSession = false;
  rejected = false;
}

/** Record that a cookie session exists (e.g. the setup screen just opened one). */
export function markSessionOpen() {
  hasSession = true;
  rejected = false;
}

/** `{estado, clave_fija, sesion, dispositivo}` from GET /acceso/estado; throws on network/HTTP failure. */
export async function fetchAccessState() {
  const resp = await fetch("/acceso/estado", { credentials: "same-origin", headers: { Accept: "application/json" } });
  if (!resp.ok) throw new Error(`No se pudo consultar el acceso a Forja (${resp.status})`);
  return resp.json();
}

/** Whether this browser already has a session, without ever asking for the key. */
export async function tieneSesion() {
  return hasSession || (await fetchAccessState().catch(() => null))?.sesion === true;
}

/** Exchange the key for the cookie session. Returns "" on success or the error text to show. */
export async function openSession(clave) {
  let resp;
  try {
    resp = await fetch("/acceso/sesion", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clave }),
    });
  } catch {
    return TEXTO_SIN_CONEXION;
  }
  if (resp.ok) { markSessionOpen(); return ""; }
  if (resp.status === 409) return TEXTO_SIN_CONFIGURAR;
  let detail = "";
  try { const body = await resp.json(); if (typeof body.detail === "string") detail = body.detail; } catch { /* sin cuerpo JSON */ }
  return detail || `Forja rechazó la clave (${resp.status}).`;
}

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

// Shared shell: <dialog class="fj-dialogo fj-pregunta"><form>…</form></dialog>.
// `build(form, finish)` fills the form and returns the element to focus.
function openDialog(ariaLabel, build) {
  return new Promise((resolve) => {
    const dialog = node("dialog", "fj-dialogo fj-pregunta");
    dialog.setAttribute("aria-label", ariaLabel);
    const form = node("form", "fj-dialogo__form");
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    dialog.oncancel = (event) => { event.preventDefault(); finish(""); };
    const focusTarget = build(form, finish);
    dialog.append(form);
    document.body.append(dialog);
    dialog.showModal();
    focusTarget?.focus();
  });
}

function actions(form, finish, submitText) {
  const row = node("div", "fj-dialogo__acciones");
  const cancel = node("button", "fj-btn fj-btn--ghost", "Cancelar");
  cancel.type = "button";
  cancel.onclick = () => finish("");
  const submit = node("button", "fj-btn fj-btn--primary", submitText);
  submit.type = "submit";
  row.append(cancel, submit);
  form.append(row);
}

function showNotConfigured() {
  return openDialog("Forja sin configurar", (form, finish) => {
    const message = node("p", "fj-pregunta__texto", TEXTO_SIN_CONFIGURAR);
    message.setAttribute("role", "alert");
    const row = node("div", "fj-dialogo__acciones");
    const close = node("button", "fj-btn fj-btn--primary", "Cerrar");
    close.type = "button";
    close.onclick = () => finish("");
    row.append(close);
    form.append(node("h3", "", "Forja aún no está configurada"), message, row);
    return close;
  });
}

function askKey(reason) {
  return openDialog("Clave de Forja", (form, finish) => {
    const title = node("h3", "", "Clave de Forja");
    const explanation = node("p", "fj-pregunta__texto",
      `${reason || "Esta acción cambia un documento"}. La clave protege los cambios en este equipo; Forja recordará este navegador.`);
    const error = node("p", "fj-pregunta__error", "La clave o la sesión anterior no era válida. Vuelve a escribir la clave.");
    error.hidden = !rejected;
    error.setAttribute("role", "alert");
    const label = node("label", "fj-campo");
    const caption = node("span", "", "Clave");
    const field = node("div", "fj-pregunta__clave");
    const input = node("input", "fj-input");
    input.type = "password";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.required = true;
    const reveal = node("button", "fj-btn fj-btn--ghost", "Mostrar");
    reveal.type = "button";
    reveal.setAttribute("aria-pressed", "false");
    reveal.onclick = () => {
      const visible = input.type === "password";
      input.type = visible ? "text" : "password";
      reveal.textContent = visible ? "Ocultar" : "Mostrar";
      reveal.setAttribute("aria-pressed", String(visible));
    };
    field.append(input, reveal);
    label.append(caption, field);
    const help = node("details", "fj-pregunta__ayuda");
    help.append(
      node("summary", "", "¿Cuál es la clave?"),
      node("p", "", "Es la clave que Forja te mostró al configurarla, la misma que registraste en tu asistente. Se guarda solo en este navegador como una sesión, no como la clave."),
    );
    let busy = false;
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (busy) return;
      const typed = input.value.trim();
      if (!typed) return;
      input.value = "";
      busy = true;
      const failure = await openSession(typed);
      busy = false;
      if (!failure) { finish(SESSION_MARKER); return; }
      error.textContent = failure;
      error.hidden = false;
      input.focus();
    };
    form.append(title, explanation, error, label, help);
    actions(form, (value) => { input.value = ""; finish(value); }, "Continuar");
    return input;
  });
}

// `reason` (opcional, en español) explica por qué se pide la clave. Resuelve a
// SESSION_MARKER (no secreto) cuando ya hay sesión por cookie, o "" si se cancela.
export function requestSessionToken(reason = "") {
  if (hasSession) return Promise.resolve(SESSION_MARKER);
  if (pending) return pending;
  pending = (async () => {
    const state = await fetchAccessState();
    if (state.sesion) { markSessionOpen(); return SESSION_MARKER; }
    if (state.estado === "sin_configurar") return showNotConfigured();
    return askKey(reason);
  })().finally(() => { pending = null; });
  return pending;
}

/**
 * Pregunta un texto corto (nombre de rama, de hito…). Devuelve el texto sin
 * espacios alrededor, o "" si se cancela. `pattern` es el atributo HTML que
 * valida el navegador; `hint` explica qué se acepta.
 */
export function requestText({ title, label, hint = "", pattern = "", submitText = "Aceptar", value = "" }) {
  return openDialog(title, (form, finish) => {
    const heading = node("h3", "", title);
    const field = node("label", "fj-campo");
    const input = node("input", "fj-input");
    input.type = "text";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.required = true;
    input.value = value;
    if (pattern) input.pattern = pattern;
    field.append(node("span", "", label), input);
    form.append(heading, field);
    if (hint) form.append(node("p", "fj-dialogo__ayuda", hint));
    form.onsubmit = (event) => {
      event.preventDefault();
      const text = input.value.trim();
      if (text) finish(text);
    };
    actions(form, finish, submitText);
    return input;
  });
}
