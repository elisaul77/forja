// Forja's own dialogs: the access key and short text questions.
// They replace window.prompt, which blocks the page and is missing in
// embedded browsers. The key keeps the same tab-scoped storage as before.
const key = "fj_token";
let pending = null;
// Last key handed out by this module. If storage is empty again when the
// next request arrives, a 401 removed it: the dialog says so.
let issued = null;

export function forgetSessionToken() {
  sessionStorage.removeItem(key);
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

// `reason` (opcional, en español) explica por qué se pide la clave.
export function requestSessionToken(reason = "") {
  const stored = sessionStorage.getItem(key)?.trim();
  if (stored) return Promise.resolve(stored);
  if (pending) return pending;
  const rejected = issued !== null;
  issued = null;
  pending = openDialog("Clave de Forja", (form, finish) => {
    const title = node("h3", "", "Clave de Forja");
    const explanation = node("p", "fj-pregunta__texto",
      `${reason || "Esta acción cambia un documento"}. La clave protege los cambios en este equipo y se recuerda solo en esta pestaña.`);
    const error = node("p", "fj-pregunta__error", "La clave anterior no era correcta. Vuelve a escribirla.");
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
      node("p", "", "Forja la creó al arrancar por primera vez y la guarda como secreto del contenedor. Es la misma que registraste al conectar tu asistente."),
    );
    form.onsubmit = (event) => {
      event.preventDefault();
      const token = input.value.trim();
      if (!token) return;
      sessionStorage.setItem(key, token);
      issued = token;
      input.value = "";
      finish(token);
    };
    form.append(title, explanation, error, label, help);
    actions(form, (value) => { input.value = ""; finish(value); }, "Continuar");
    return input;
  }).finally(() => { pending = null; });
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
