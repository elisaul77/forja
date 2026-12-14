// ADR 0041 (P3): pantalla del primer arranque. Si Forja no tiene clave, el
// visor abre «Configura Forja»: con el código de un solo uso (del enlace de
// scripts/configurar.sh o escrito a mano) se genera o se escribe la clave, se
// muestra UNA vez junto al comando para conectar el asistente, y este
// navegador queda con sesión (cookie HttpOnly). La clave vive solo en una
// variable de este cierre mientras se ve la segunda pantalla; al pulsar
// «Ya la guardé» se borra de la variable y del DOM.
import { tomarCodigo } from "./configurar-fragmento.js?v=20261208";
import { fetchAccessState, markSessionOpen } from "./auth.js?v=20261208";

export const TEXTOS = {
  titulo: "Configura Forja",
  intro: "Es la primera vez que se abre esta instalación. Crea la clave que protege los cambios y con la que se conecta tu asistente.",
  codigoRecibido: "Código recibido con el enlace.",
  codigoAyuda: "Ejecuta «sh scripts/configurar.sh» en el equipo donde corre Forja: te da el enlace con el código. Vale hasta que Forja quede configurada.",
  propiaAyuda: "Entre 20 y 128 caracteres: letras sin tilde, números y . _ ~ -",
  sinCifrar: "Esta conexión no está cifrada: la clave viajará en claro por la red. Si puedes, configura desde el propio equipo o por la dirección https (puerto 8711).",
  sinConexion: "No se pudo conectar con Forja. Comprueba que esté en marcha y vuelve a intentarlo.",
  tituloClave: "Guarda tu clave",
  introClave: "Forja no la vuelve a mostrar. La necesitas para conectar tu asistente y para entrar desde otro navegador.",
  copiada: "Copiada.",
  sinPortapapeles: "Este navegador no deja copiar aquí: pulsa «Mostrar» y cópiala a mano.",
  listo: "Forja configurada. Este navegador ya tiene sesión.",
};

const OCULTA = "•".repeat(24);
const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i;

function nodo(doc, tag, clase, texto) {
  const n = doc.createElement(tag);
  if (clase) n.className = clase;
  if (texto !== undefined) n.textContent = texto;
  return n;
}

function boton(doc, texto, clase = "fj-btn") {
  const b = nodo(doc, "button", clase, texto);
  b.type = "button";
  return b;
}

/** ¿La clave viajaría sin cifrar por la red? (http fuera del propio equipo) */
export function conexionSinCifrar(ubicacion) {
  return ubicacion?.protocol === "http:" && !LOCAL.test(String(ubicacion.hostname || ""));
}

/**
 * La clave, una sola vez: nace oculta, «Mostrar/Ocultar», «Copiar clave» y, debajo, cada comando
 * con su «Copiar comando». Quien llama guarda la clave en SU cierre y la entrega por `leerClave`
 * y `leer` (texto del comando, ya con el espacio inicial): al borrar esas variables aquí no queda nada.
 * Devuelve `{ nodos, ver }` (los bloques a insertar y el botón que recibe el foco).
 */
export function bloqueSecreto(doc, { leerClave, comandos = [], portapapeles, etiquetaClave = "Clave de Forja" }) {
  let visible = false;
  const valorClave = nodo(doc, "code", "fj-configurar__secreto", OCULTA);
  const filas = comandos.map((c) => ({ ...c, valor: nodo(doc, "code", "fj-configurar__comando") }));
  const pintar = () => {
    const clave = leerClave();
    valorClave.textContent = visible && clave ? clave : OCULTA;
    for (const f of filas) {
      const texto = String(f.leer() || "").trim();
      f.valor.textContent = visible || !clave ? texto : texto.split(clave).join(OCULTA.slice(0, 8));
    }
  };
  const estado = nodo(doc, "p", "fj-configurar__estado");
  estado.setAttribute("role", "status");
  const copiar = async (texto) => {
    try {
      if (!portapapeles?.writeText) throw new Error("sin portapapeles");
      await portapapeles.writeText(texto);
      estado.textContent = TEXTOS.copiada;
    } catch {
      estado.textContent = TEXTOS.sinPortapapeles;
    }
  };

  const bloqueClave = nodo(doc, "div", "fj-configurar__bloque");
  const filaClave = nodo(doc, "div", "fj-configurar__fila");
  const ver = boton(doc, "Mostrar");
  ver.setAttribute("aria-pressed", "false");
  ver.onclick = () => {
    visible = !visible;
    ver.textContent = visible ? "Ocultar" : "Mostrar";
    ver.setAttribute("aria-pressed", String(visible));
    pintar();
  };
  const copiarClave = boton(doc, "Copiar clave");
  copiarClave.onclick = () => { const clave = leerClave(); return clave && copiar(clave); };
  filaClave.append(valorClave);
  const botonesClave = nodo(doc, "div", "fj-configurar__botones");
  botonesClave.append(ver, copiarClave);
  bloqueClave.append(nodo(doc, "span", "fj-configurar__etiqueta", etiquetaClave), filaClave, botonesClave);

  const bloques = filas.map((f) => {
    const bloque = nodo(doc, "div", "fj-configurar__bloque");
    const copiarComando = boton(doc, "Copiar comando");
    copiarComando.onclick = () => { const texto = f.leer(); return texto && copiar(texto); };
    const botones = nodo(doc, "div", "fj-configurar__botones");
    botones.append(copiarComando);
    bloque.append(nodo(doc, "span", "fj-configurar__etiqueta", f.etiqueta), f.valor);
    if (f.ayuda) bloque.append(nodo(doc, "p", "fj-dialogo__ayuda", f.ayuda));
    bloque.append(botones);
    return bloque;
  });
  pintar();
  return { nodos: [bloqueClave, ...bloques, estado], ver };
}

/** Envía la configuración. Devuelve `{ ok, datos }` o `{ ok:false, error, status }` con el texto fijo del servidor. */
export async function enviarConfiguracion(fetchFn, cuerpo) {
  let resp;
  try {
    resp = await fetchFn("/acceso/configurar", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cuerpo),
    });
  } catch {
    return { ok: false, status: 0, error: TEXTOS.sinConexion };
  }
  let datos = null;
  try { datos = await resp.json(); } catch { /* sin cuerpo JSON */ }
  if (resp.ok && datos && typeof datos.clave === "string") return { ok: true, datos };
  const detalle = datos && typeof datos.detail === "string" ? datos.detail : "";
  return { ok: false, status: resp.status, error: detalle || `Forja no pudo configurarse (${resp.status}).` };
}

/**
 * Abre la pantalla de configuración y resuelve cuando la persona pulsa «Ya la guardé»
 * (`true`) o cuando Forja resulta estar ya configurada (`false`).
 */
export function abrirConfiguracion({ doc = document, fetchFn = fetch, codigo = "", ubicacion = globalThis.location,
  portapapeles = globalThis.navigator?.clipboard, avisar = () => {} } = {}) {
  return new Promise((resolver) => {
    const dialogo = nodo(doc, "dialog", "fj-dialogo fj-configurar");
    dialogo.setAttribute("aria-labelledby", "fj-configurar-titulo");
    // No se cierra con Esc: sin clave el visor no puede cambiar nada.
    let clave = null;
    let comando = null;
    let terminado = false;
    // Un Esc sin gesto previo, o un segundo Esc seguido, llega como `cancel` NO cancelable y el
    // navegador cierra igual: el diálogo se vuelve a abrir.
    const reabrir = () => { if (!terminado && !dialogo.open) dialogo.showModal(); };
    dialogo.oncancel = (e) => {
      e.preventDefault();
      if (e.cancelable === false) setTimeout(reabrir, 0);
    };
    dialogo.onclose = reabrir;

    const terminar = (configurada) => {
      terminado = true;
      clave = null;
      comando = null;
      dialogo.replaceChildren();
      dialogo.close();
      dialogo.remove();
      resolver(configurada);
    };

    // ---------- Paso 1: código y tipo de clave ----------
    const form = nodo(doc, "form", "fj-dialogo__form fj-configurar__paso");
    const marca = nodo(doc, "p", "fj-configurar__marca", "◈ Forja · primer arranque");
    const titulo = nodo(doc, "h2", "", TEXTOS.titulo);
    titulo.id = "fj-configurar-titulo";
    const intro = nodo(doc, "p", "fj-configurar__texto", TEXTOS.intro);
    form.append(marca, titulo, intro);

    const campoCodigo = nodo(doc, "label", "fj-campo");
    const entradaCodigo = nodo(doc, "input", "fj-input fj-configurar__codigo");
    entradaCodigo.type = "text";
    entradaCodigo.autocomplete = "off";
    entradaCodigo.spellcheck = false;
    entradaCodigo.required = true;
    entradaCodigo.placeholder = "ABCDE-FGHJK";
    entradaCodigo.maxLength = 32;
    entradaCodigo.setAttribute("autocapitalize", "characters");
    entradaCodigo.value = codigo;
    campoCodigo.append(nodo(doc, "span", "", "Código de configuración"), entradaCodigo);
    const ayudaCodigo = nodo(doc, "p", "fj-dialogo__ayuda", TEXTOS.codigoAyuda);
    let recibido = null;
    if (codigo) {
      recibido = nodo(doc, "p", "fj-configurar__recibido");
      const cambiar = boton(doc, "Escribir otro", "fj-btn fj-btn--ghost");
      recibido.append(nodo(doc, "span", "", `✓ ${TEXTOS.codigoRecibido}`), cambiar);
      campoCodigo.hidden = true;
      ayudaCodigo.hidden = true;
      cambiar.onclick = () => {
        recibido.hidden = true;
        campoCodigo.hidden = false;
        ayudaCodigo.hidden = false;
        entradaCodigo.value = "";
        entradaCodigo.focus();
      };
      form.append(recibido);
    }
    form.append(campoCodigo, ayudaCodigo);

    const grupo = nodo(doc, "fieldset", "fj-configurar__modos");
    grupo.append(nodo(doc, "legend", "", "Clave"));
    const opcion = (valor, etiqueta, detalle, marcada) => {
      const l = nodo(doc, "label", "fj-configurar__modo");
      const r = nodo(doc, "input");
      r.type = "radio";
      r.name = "fj-configurar-modo";
      r.value = valor;
      r.checked = marcada;
      const texto = nodo(doc, "span", "fj-configurar__modo-texto");
      texto.append(nodo(doc, "strong", "", etiqueta), nodo(doc, "span", "", detalle));
      l.append(r, texto);
      grupo.append(l);
      return r;
    };
    const radioGenerar = opcion("generar", "Generar una clave segura", "Recomendado: 43 caracteres al azar que nadie puede adivinar.", true);
    const radioPropia = opcion("propia", "Usar mi propia clave", TEXTOS.propiaAyuda, false);
    form.append(grupo);

    const campoPropia = nodo(doc, "label", "fj-campo");
    const filaPropia = nodo(doc, "div", "fj-pregunta__clave");
    const entradaPropia = nodo(doc, "input", "fj-input");
    entradaPropia.type = "password";
    entradaPropia.autocomplete = "new-password";
    entradaPropia.spellcheck = false;
    entradaPropia.minLength = 20;
    entradaPropia.maxLength = 128;
    entradaPropia.pattern = "[A-Za-z0-9._~\\-]{20,128}";
    const verPropia = boton(doc, "Mostrar", "fj-btn fj-btn--ghost");
    verPropia.setAttribute("aria-pressed", "false");
    verPropia.onclick = () => {
      const visible = entradaPropia.type === "password";
      entradaPropia.type = visible ? "text" : "password";
      verPropia.textContent = visible ? "Ocultar" : "Mostrar";
      verPropia.setAttribute("aria-pressed", String(visible));
    };
    filaPropia.append(entradaPropia, verPropia);
    campoPropia.append(nodo(doc, "span", "", "Tu clave"), filaPropia);
    campoPropia.hidden = true;
    form.append(campoPropia);
    const alternarModo = () => {
      campoPropia.hidden = !radioPropia.checked;
      entradaPropia.required = radioPropia.checked;
      if (!radioPropia.checked) entradaPropia.value = "";
    };
    radioGenerar.onchange = alternarModo;
    radioPropia.onchange = alternarModo;

    if (conexionSinCifrar(ubicacion)) form.append(nodo(doc, "p", "fj-configurar__aviso", TEXTOS.sinCifrar));

    const error = nodo(doc, "p", "fj-pregunta__error");
    error.setAttribute("role", "alert");
    error.hidden = true;
    form.append(error);

    const acciones = nodo(doc, "div", "fj-dialogo__acciones");
    const enviar = nodo(doc, "button", "fj-btn fj-btn--primary", "Configurar Forja");
    enviar.type = "submit";
    acciones.append(enviar);
    form.append(acciones);

    const mostrarError = (texto) => {
      error.textContent = texto;
      error.hidden = false;
    };

    form.onsubmit = async (e) => {
      e.preventDefault();
      const codigoEscrito = String(entradaCodigo.value || "").trim();
      if (!codigoEscrito) {
        campoCodigo.hidden = false;
        ayudaCodigo.hidden = false;
        mostrarError("Escribe el código de configuración.");
        entradaCodigo.focus();
        return;
      }
      const cuerpo = { codigo: codigoEscrito, modo: radioPropia.checked ? "propia" : "generar" };
      if (radioPropia.checked) cuerpo.clave = String(entradaPropia.value || "");
      enviar.disabled = true;
      enviar.textContent = "Configurando…";
      error.hidden = true;
      const r = await enviarConfiguracion(fetchFn, cuerpo);
      cuerpo.clave = undefined;
      enviar.disabled = false;
      enviar.textContent = "Configurar Forja";
      if (!r.ok) {
        if (r.status === 409) { avisar(r.error); terminar(false); return; }
        mostrarError(r.error);
        if (r.status === 403) {
          // Código incorrecto: se deja escribir otro (el del enlace ya no vale).
          if (recibido) recibido.hidden = true;
          entradaCodigo.value = "";
          campoCodigo.hidden = false;
          ayudaCodigo.hidden = false;
        }
        return;
      }
      entradaPropia.value = "";
      entradaCodigo.value = "";
      clave = r.datos.clave;
      comando = ` ${r.datos.comando_registro}`;
      markSessionOpen();
      pasoClave(r.datos);
    };

    // ---------- Paso 2: la clave, una sola vez ----------
    function pasoClave(datos) {
      const paso = nodo(doc, "div", "fj-dialogo__form fj-configurar__paso");
      const t = nodo(doc, "h2", "", TEXTOS.tituloClave);
      t.id = "fj-configurar-titulo";
      paso.append(nodo(doc, "p", "fj-configurar__marca", "◈ Forja · primer arranque"), t,
        nodo(doc, "p", "fj-configurar__texto", TEXTOS.introClave));

      const secreto = bloqueSecreto(doc, {
        leerClave: () => clave,
        portapapeles,
        comandos: [{
          etiqueta: "Conectar Claude Code",
          leer: () => comando,
          ayuda: `Pégalo en una terminal. Al copiarlo empieza con un espacio, para que no quede en el historial del shell. Servidor MCP: ${datos.url_mcp || "/mcp"}`,
        }],
      });

      const acciones2 = nodo(doc, "div", "fj-dialogo__acciones");
      const listo = boton(doc, "Ya la guardé", "fj-btn fj-btn--primary");
      listo.onclick = () => terminar(true);
      acciones2.append(listo);
      paso.append(...secreto.nodos, acciones2);
      dialogo.replaceChildren(paso);
      secreto.ver.focus();
    }

    dialogo.append(form);
    doc.body.append(dialogo);
    dialogo.showModal();
    (codigo ? radioGenerar : entradaCodigo).focus();
  });
}

/** Al cargar el visor: si Forja no tiene clave, abre la pantalla de configuración. */
export async function iniciarConfiguracion({ avisar = () => {}, ...opciones } = {}) {
  const codigo = tomarCodigo();
  let estado;
  try {
    estado = await fetchAccessState();
  } catch {
    return false;
  }
  if (estado?.estado !== "sin_configurar") return false;
  const configurada = await abrirConfiguracion({ ...opciones, codigo, avisar });
  if (configurada) avisar(TEXTOS.listo);
  return configurada;
}
