// ADR 0058: entrar en Forja desde otro navegador sin escribir la clave.
// En la mesa, «Vincular celular» enseña un QR de un solo uso; en el celular, el enlace
// (`#vincular=…`) pregunta antes de entrar: así una vista previa del enlace no lo gasta.
// El código no es la clave ni sirve para obtenerla.
import { esHostLocal, normalizarHost } from "./ar-core.js?v=20261208";
import { cargarLibreria, dibujarQr, hostGuardado, recordarHost } from "./ar-qr.js?v=20261208";
import { fetchAccessState, markSessionOpen } from "./auth.js?v=20261208";
import { extraerCodigo, tomarVinculo } from "./configurar-fragmento.js?v=20261208";

export const TEXTOS_VINCULO = {
  seccion: "Celular y otros navegadores",
  invita: "Entra desde tu celular escaneando un código, sin escribir la clave.",
  titulo: "Vincular celular",
  pasos: "Apunta la cámara del celular al código, abre el enlace y pulsa «Entrar». Sirve una sola vez.",
  falta: "El celular no llega a «localhost». Escribe la dirección de este equipo en tu WiFi o en tu VPN.",
  sinQr: "No pude dibujar el código; usa el enlace.",
  entrarTitulo: "Entrar en Forja",
  entrarTexto: "Este navegador podrá guardar cambios y hablar con el agente, sin escribir la clave. Puedes cerrar la sesión cuando quieras desde «Acceso».",
  dentro: "Listo: este navegador ya está dentro.",
  yaDentro: "Este navegador ya tenía sesión. El enlace sigue sin usar.",
  sinConexion: "No se pudo conectar con Forja. Comprueba que esté en marcha y vuelve a intentarlo.",
};

function nodo(doc, tag, clase, texto) {
  const n = doc.createElement(tag);
  if (clase) n.className = clase;
  if (texto !== undefined) n.textContent = texto;
  return n;
}
function boton(doc, texto, clase = "fj-btn") { const b = nodo(doc, "button", clase, texto); b.type = "button"; return b; }

/** El enlace que abre el celular: misma entrada que usa la mesa, con una dirección que el celular alcance. */
export function enlaceVinculo(ubicacion, host, codigo) {
  const puerto = ubicacion.port ? `:${ubicacion.port}` : "";
  return `${ubicacion.protocol}//${host}${puerto}/#vincular=${codigo}`;
}

/** Los `id` que no estaban antes: el navegador que acaba de entrar con el código. */
export function recienLlegado(antes, ahora) {
  const conocidos = new Set(antes.map((d) => d.id));
  return ahora.find((d) => d.origen === "vinculo" && !conocidos.has(d.id)) || null;
}

/**
 * El contenido de «Vincular celular». `pedir` es la llamada a /acceso/* del panel. Avisa por
 * `alEntrar(dispositivo)` cuando alguien usa el código. Devuelve `{ nodos, parar }`.
 */
export function vistaVincular(doc, { codigo, caducaS, dispositivos, pedir, ubicacion = globalThis.location,
  portapapeles = globalThis.navigator?.clipboard, alEntrar = () => {}, alCaducar = () => {}, cada = 2000 }) {
  const local = esHostLocal(ubicacion.hostname);
  const marco = nodo(doc, "div", "fj-espacio__qr fj-vincular__qr");
  const entrada = nodo(doc, "input", "fj-input");
  entrada.type = "text";
  entrada.placeholder = "192.168.1.…";
  entrada.autocomplete = "off";
  entrada.value = local ? hostGuardado() || "" : "";
  const campo = nodo(doc, "label", "fj-campo");
  campo.append(nodo(doc, "span", "", "Dirección de este equipo"), entrada);
  campo.hidden = !local;
  const enlace = nodo(doc, "code", "fj-configurar__comando");
  const copiar = boton(doc, "Copiar enlace", "fj-btn fj-btn--ghost");
  const estado = nodo(doc, "p", "fj-configurar__estado");
  estado.setAttribute("role", "status");

  const url = () => { const host = local ? normalizarHost(entrada.value) : ubicacion.hostname; return host ? enlaceVinculo(ubicacion, host, codigo) : ""; };
  const pintar = async () => {
    const destino = url();
    enlace.textContent = destino;
    copiar.disabled = !destino;
    estado.textContent = destino ? "" : TEXTOS_VINCULO.falta;
    if (!destino) { marco.replaceChildren(); return; }
    try {
      const qrcode = await cargarLibreria(doc);
      if (destino === url()) marco.replaceChildren(dibujarQr(doc, qrcode, destino, "Código QR para entrar en Forja desde el celular"));
    } catch { estado.textContent = TEXTOS_VINCULO.sinQr; }
  };
  entrada.oninput = () => { const h = normalizarHost(entrada.value); if (h) recordarHost(h); void pintar(); };
  copiar.onclick = async () => {
    try { await portapapeles.writeText(url()); copiar.textContent = "Copiado"; } catch { copiar.textContent = "Cópialo a mano"; }
  };
  void pintar();

  const hasta = Date.now() + caducaS * 1000;
  let vivo = true;
  let reloj = null;
  const mirar = async () => {
    if (!vivo) return;
    const r = await pedir("/acceso/dispositivos");
    if (!vivo) return;
    const nuevo = r.ok ? recienLlegado(dispositivos, r.datos?.dispositivos || []) : null;
    if (nuevo) { vivo = false; alEntrar(nuevo); return; }
    if (Date.now() >= hasta) { vivo = false; alCaducar(); return; }
    reloj = setTimeout(mirar, cada);
  };
  reloj = setTimeout(mirar, cada);
  return { nodos: [nodo(doc, "p", "fj-acceso__texto", TEXTOS_VINCULO.pasos), campo, marco, enlace, estado], copiar,
    parar: () => { vivo = false; clearTimeout(reloj); } };
}

/** Cambia el código por la sesión de este navegador. Devuelve "" o el texto del error. */
export async function usarVinculo(fetchFn, codigo) {
  let resp;
  try {
    resp = await fetchFn("/acceso/vinculo/usar", { method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ codigo }) });
  } catch { return TEXTOS_VINCULO.sinConexion; }
  if (resp.ok) { markSessionOpen(); return ""; }
  let detalle = "";
  try { detalle = (await resp.json())?.detail; } catch { /* sin cuerpo JSON */ }
  return typeof detalle === "string" && detalle ? detalle : `Forja respondió con un error (${resp.status}).`;
}

/** Pregunta y entra. Resuelve a `true` si este navegador quedó dentro. */
export function abrirEntrada({ codigo, doc = document, fetchFn = (...a) => fetch(...a) }) {
  return new Promise((resolver) => {
    const dialogo = nodo(doc, "dialog", "fj-dialogo fj-acceso fj-vincular");
    dialogo.setAttribute("aria-labelledby", "fj-vincular-titulo");
    let hecho = false;
    const terminar = (valor) => { if (hecho) return; hecho = true; dialogo.close(); dialogo.remove(); resolver(valor); };
    dialogo.onclose = () => terminar(false);
    const titulo = nodo(doc, "h2", "", TEXTOS_VINCULO.entrarTitulo);
    titulo.id = "fj-vincular-titulo";
    const error = nodo(doc, "p", "fj-pregunta__error");
    error.setAttribute("role", "alert");
    error.hidden = true;
    const no = boton(doc, "Ahora no", "fj-btn fj-btn--ghost");
    no.onclick = () => terminar(false);
    const entrar = boton(doc, "Entrar", "fj-btn fj-btn--primary");
    entrar.onclick = async () => {
      entrar.disabled = true;
      error.hidden = true;
      const fallo = await usarVinculo(fetchFn, codigo);
      if (!fallo) { terminar(true); return; }
      entrar.disabled = false;
      error.textContent = fallo;
      error.hidden = false;
    };
    const fila = nodo(doc, "div", "fj-dialogo__acciones");
    fila.append(no, entrar);
    const caja = nodo(doc, "div", "fj-dialogo__form fj-acceso__vista");
    caja.append(titulo, nodo(doc, "p", "fj-acceso__texto", TEXTOS_VINCULO.entrarTexto), error, fila);
    dialogo.append(caja);
    doc.body.append(dialogo);
    dialogo.showModal();
    entrar.focus();
  });
}

/** Al cargar el visor, y si el enlace se abre en una pestaña que ya tenía Forja. */
export function iniciarVinculo({ avisar = () => {} } = {}) {
  let abierto = false;
  const atender = async (codigo) => {
    if (!codigo || abierto) return;
    abierto = true;
    try {
      const estado = await fetchAccessState().catch(() => null);
      if (estado?.sesion) { markSessionOpen(); avisar(TEXTOS_VINCULO.yaDentro); return; }
      if (await abrirEntrada({ codigo })) avisar(TEXTOS_VINCULO.dentro);
    } finally { abierto = false; }
  };
  globalThis.addEventListener?.("hashchange", () => { void atender(extraerCodigo(location, history, "vincular=")); });
  return atender(tomarVinculo());
}
