// Forja — cliente HTTP mínimo contra el backend FastAPI.
// Contrato: la malla siempre viaja binaria (STL), nunca como arreglo JSON.

import { requestSessionToken, forgetSessionToken } from "./auth.js?v=20261208";

const BASE = "";

// La clave nunca vive en el visor: auth.js la cambia una vez por la sesión por cookie
// (ADR 0039) y cada petición protegida la lleva sola (cookie HttpOnly, mismo origen).

/** Sesión del navegador; si falta, pide la clave con el diálogo propio de Forja ("" si se cancela). */
export function obtenerTokenSesion(motivo = "") {
  return requestSessionToken(motivo);
}

/** Texto único cuando la persona cierra el diálogo de la clave sin escribirla. */
export const MENSAJE_CANCELADO = "Operación cancelada: no escribiste la clave";

/** Error silencioso: la persona canceló; no es un fallo y no debe pintarse de rojo. */
export class OperacionCancelada extends Error {
  constructor() {
    super(MENSAJE_CANCELADO);
    this.name = "OperacionCancelada";
    this.cancelado = true;
  }
}

export const esCancelacion = (error) => Boolean(error && error.cancelado === true);

/**
 * Cabeceras de una petición que muta: pide la clave (diálogo propio) y, si se
 * cancela, lanza `OperacionCancelada` ANTES de que salga ninguna petición.
 */
export async function cabecerasConClave(motivo = "", extra = {}) {
  const sesion = ((await obtenerTokenSesion(motivo)) || "").trim();
  if (!sesion) throw new OperacionCancelada();
  return { ...extra };
}

/**
 * Texto y tono de un fallo para pintarlo: una cancelación es siempre `MENSAJE_CANCELADO` en tono
 * neutro ("aviso"), sin el prefijo de fallo; cualquier otro error lleva `prefijo` y tono "error".
 */
export function describirFallo(prefijo, error) {
  if (esCancelacion(error)) return { texto: MENSAJE_CANCELADO, tipo: "aviso" };
  if (esFalloDeRed(error)) return { texto: MENSAJE_SIN_CONEXION, tipo: "error" };
  return { texto: `${prefijo}: ${error.message}`, tipo: "error" };
}

/** Frase única para cuando el navegador no llega a Forja (el servidor apagado, la red caída). */
export const MENSAJE_SIN_CONEXION = "No se pudo conectar con Forja. Comprueba que esté en marcha y vuelve a intentarlo.";

const TEXTO_RED = /failed to fetch|networkerror|network request failed|load failed|fetch failed/i;

/** ¿El fallo es de red (no hubo respuesta del servidor)? Un `detail` del servidor nunca lo es. */
export function esFalloDeRed(error) {
  if (!error || error.status !== undefined || error.cancelado === true) return false;
  return error.name === "TypeError" || TEXTO_RED.test(String(error.message ?? ""));
}

/** Texto de un fallo para la persona: la frase de red o el mensaje del propio error. */
export function mensajeFallo(error) {
  return esFalloDeRed(error) ? MENSAJE_SIN_CONEXION : String(error?.message ?? error);
}

/** `prefijo: mensaje`, o solo la frase de red (sin prefijo que la haga ruidosa). */
export function textoFallo(prefijo, error) {
  return esFalloDeRed(error) ? MENSAJE_SIN_CONEXION : `${prefijo}: ${error?.detalle ?? error?.message ?? error}`;
}

/** `aviso` del servidor (frase corta: la operación salió bien pero no cambió nada) o "". */
export function textoAviso(respuesta) {
  const texto = respuesta && typeof respuesta.aviso === "string" ? respuesta.aviso.trim() : "";
  return texto;
}

/**
 * Recolector del `aviso` de UNA acción: solo guarda lo que le entregan las peticiones de esa
 * acción (`registrar`), así un aviso de otra petición (lectura, consulta de fondo) no lo pisa.
 */
export function crearRecolectorAviso() {
  const recolector = {
    texto: "",
    registrar(texto) {
      if (typeof texto === "string" && texto.trim()) recolector.texto = texto.trim();
    },
  };
  return recolector;
}

/**
 * Pinta un texto de estado: tipo "aviso" (neutro, tokens --fj-info), "error" o "" (éxito).
 * `aviso` y `error` son excluyentes, así nunca se contradicen con un éxito.
 */
export function pintarEstado(nodo, texto, tipo = "") {
  if (!nodo) return;
  nodo.textContent = texto;
  nodo.classList.toggle("is-error", tipo === "error");
  nodo.classList.toggle("is-aviso", tipo === "aviso");
}

export async function eliminarDocumento(id) {
  const headers = await cabecerasConClave();
  const resp = await fetch(`${BASE}/documentos/${encodeURIComponent(id)}`, {
    method: "DELETE", headers,
  });
  if (resp.status === 401) forgetSessionToken();
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}

/** Papelera de la galería (fase 1): mover, listar, restaurar y purgar; todas piden el token. */
async function pedirConToken(metodo, ruta) {
  const headers = await cabecerasConClave();
  const resp = await fetch(`${BASE}${ruta}`, { method: metodo, headers });
  if (resp.status === 401) forgetSessionToken();
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}

export function enviarDocumentoAPapelera(id) {
  return pedirConToken("POST", `/documentos/${encodeURIComponent(id)}/papelera`);
}

export function listarPapelera() {
  return pedirConToken("GET", "/papelera");
}

export function restaurarDePapelera(id) {
  return pedirConToken("POST", `/papelera/${encodeURIComponent(id)}/restaurar`);
}

export function purgarDePapelera(id) {
  return pedirConToken("DELETE", `/papelera/${encodeURIComponent(id)}`);
}

async function parseError(resp) {
  let detalle = resp.statusText;
  try {
    const cuerpo = await resp.json();
    detalle = cuerpo.detail ?? detalle;
  } catch {
    // cuerpo no era JSON; se conserva statusText
  }
  const error = new Error(`${resp.status} ${detalle}`);
  // La barra de herramientas distingue el 409 (historial cambiado) del resto.
  error.status = resp.status;
  error.detalle = detalle;
  return error;
}

/** Lista compacta de documentos ya existentes en el servidor. */
/** Sin opciones, la galería sin borradores (fase 2); `borradores: true` los incluye. */
export async function listarDocumentos({ borradores = false } = {}) {
  const resp = await fetch(`${BASE}/documentos${borradores ? "?borradores=true" : ""}`);
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}

/** Conserva un borrador (fase 2): deja de caducar y sale de la galería. Pide el token. */
export function conservarDocumento(id) {
  return pedirConToken("POST", `/documentos/${encodeURIComponent(id)}/conservar`);
}

/** Ficha completa de un documento (incluye bbox/volumen/solidos/valido). */
export async function obtenerDocumento(id) {
  const resp = await fetch(`${BASE}/documentos/${id}`);
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}

/** Bytes binarios de la malla (STL) de un documento. */
export async function obtenerMalla(id) {
  return (await obtenerMallaConRevision(id)).buffer;
}

/** Malla y revisión del mismo snapshot del servidor. */
export async function obtenerMallaConRevision(id, { signal, disposicion = null } = {}) {
  const colocada = disposicion ? `&disposicion=${encodeURIComponent(disposicion)}` : "";
  const resp = await fetch(`${BASE}/documentos/${encodeURIComponent(id)}/malla?componentes=true${colocada}`, { signal });
  if (!resp.ok) throw await parseError(resp);
  const revision = resp.headers.get("X-Forja-Revision");
  return { buffer: await resp.arrayBuffer(), revision };
}

/** Cómo se mueve un conjunto según sus propias posturas, vistas desde la que hay en pantalla (ADR 0063), o null. */
export async function obtenerMovimiento(id, { disposicion = null } = {}) {
  const resp = await fetch(`${BASE}/documentos/${encodeURIComponent(id)}/ensamble/movimiento${disposicion ? `?disposicion=${encodeURIComponent(disposicion)}` : ""}`, { cache: "no-store" });
  if (!resp.ok) throw await parseError(resp);
  return (await resp.json()).movimiento;
}

/** Sube un archivo STEP/STL nuevo; devuelve la ficha completa creada. */
export async function subirDocumento(file) {
  const datos = new FormData();
  datos.append("file", file);
  const resp = await fetch(`${BASE}/documentos`, { method: "POST", body: datos });
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}

/** La parte de `pieza` que queda dentro de `molde` (los dos, STL binario). Devuelve otro STL; no guarda nada (ADR 0050). */
export async function recortarMalla(pieza, molde, documento) {
  const datos = new FormData();
  datos.append("pieza", new Blob([pieza]), "pieza.stl");
  datos.append("molde", new Blob([molde]), "molde.stl");
  if (documento) datos.append("documento", documento);
  const resp = await fetch(`${BASE}/mallas/recortar`, { method: "POST", body: datos });
  if (!resp.ok) throw await parseError(resp);
  return resp.arrayBuffer();
}

// ---------------- Fase 4: nombrado estable, notas/pizarra, historial ----------------

/** Lista compacta de caras `[{id, tipo, centroide, normal, area}]` (solo STEP). */
export async function obtenerCaras(id) {
  const resp = await fetch(`${BASE}/documentos/${id}/caras`);
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}

/** `Uint32Array`: por cada triángulo de `/malla`, la posición en `obtenerCaras()`. */
export async function obtenerCarasTriangulos(id) {
  const resp = await fetch(`${BASE}/documentos/${id}/caras_triangulos`);
  if (!resp.ok) throw await parseError(resp);
  return new Uint32Array(await resp.arrayBuffer());
}

/** `{resumen: [...]}` — notas (pines) y trazos (pizarra) de un documento. */
export async function listarNotas(id, detalle = false) {
  const resp = await fetch(`${BASE}/documentos/${id}/notas?detalle=${detalle}`);
  if (!resp.ok) throw await parseError(resp);
  return (await resp.json()).resumen;
}

export async function crearNota(id, comentario, referencia) {
  const resp = await fetch(`${BASE}/documentos/${id}/notas`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ comentario, referencia }),
  });
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}

export async function borrarNota(id, notaId) {
  const resp = await fetch(`${BASE}/documentos/${id}/notas/${notaId}`, { method: "DELETE" });
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}

export async function actualizarVisibilidadNota(id, notaId, visible) {
  const resp = await fetch(`${BASE}/documentos/${id}/notas/${notaId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ visible }),
  });
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}

export async function crearTrazo(id, cuerpo) {
  const resp = await fetch(`${BASE}/documentos/${id}/trazos`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(cuerpo),
  });
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}

export async function borrarTrazo(id, trazoId) {
  const resp = await fetch(`${BASE}/documentos/${id}/trazos/${trazoId}`, { method: "DELETE" });
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}

export async function actualizarVisibilidadTrazo(id, trazoId, visible) {
  const resp = await fetch(`${BASE}/documentos/${id}/trazos/${trazoId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ visible }),
  });
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}

/** `[{id, fecha, mensaje}]` — historial compacto de un documento. */
export async function obtenerHistorial(id) {
  const resp = await fetch(`${BASE}/documentos/${id}/historial`);
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}

// ---------------- Fase 5C: scripts paramétricos ----------------

/** `{esquema, valores}` — ambos `{}` si el documento no declara PARAMETROS. */
export async function obtenerParametros(id) {
  const resp = await fetch(`${BASE}/documentos/${id}/parametros`);
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}

/** Re-ejecuta el script del documento con `valores`; devuelve la ficha + `valores` + `ms`. */
export async function aplicarParametros(id, valores, extra = {}) {
  const resp = await fetch(`${BASE}/documentos/${id}/parametros`, {
    method: "POST",
    headers: await cabecerasConClave("", { "Content-Type": "application/json" }),
    body: JSON.stringify({ valores, ...extra }),
  });
  if (resp.status === 401) forgetSessionToken();
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}

export async function restaurarDocumento(id, snapshot) {
  const resp = await fetch(`${BASE}/documentos/${id}/restaurar`, {
    method: "POST",
    headers: await cabecerasConClave("", { "Content-Type": "application/json" }),
    body: JSON.stringify({ snapshot }),
  });
  if (resp.status === 401) {
    // token vacio/incorrecto: se olvida para volver a pedirlo la proxima vez.
    forgetSessionToken();
  }
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}

// ---------------- Fase 24a2: cursor de deshacer y rehacer (ADR-0022) ----------------

/** `{puede_deshacer, puede_rehacer, cabeza, destino_deshacer, destino_rehacer}`. */
export async function obtenerEstadoDeshacer(id) {
  const resp = await fetch(`${BASE}/documentos/${encodeURIComponent(id)}/deshacer`);
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}

/** `esperado` es la `cabeza` que el cliente vio: si el historial cambió, el servidor responde 409. */
export function deshacerDocumento(id, esperado) {
  return moverHistoria(id, "deshacer", esperado);
}

export function rehacerDocumento(id, esperado) {
  return moverHistoria(id, "rehacer", esperado);
}

async function moverHistoria(id, accion, esperado) {
  const resp = await fetch(`${BASE}/documentos/${encodeURIComponent(id)}/${accion}`, {
    method: "POST",
    headers: await cabecerasConClave("", { "Content-Type": "application/json" }),
    body: JSON.stringify({ esperado }),
  });
  if (resp.status === 401) forgetSessionToken();
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}

// ---------------- Fase 24d: rasgos de modificación (ADR-0029) ----------------

/** Diseño del documento: `revision`, `state_revision`, `pieces` y `design.parts`. */
export async function obtenerDisenoDocumento(id) {
  const resp = await fetch(`${BASE}/documentos/${encodeURIComponent(id)}/design`);
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}

/** `{pieza, tipo, total, truncado, elementos: [{id, huella}]}`: solo lectura. */
export async function obtenerReferenciasDiseno(id, pieza, tipo) {
  const query = new URLSearchParams({ pieza, tipo });
  const resp = await fetch(`${BASE}/documentos/${encodeURIComponent(id)}/design/referencias?${query}`);
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}

/** Crea un candidato (nunca cambia la geometría): se aplica desde Indicaciones. */
export async function prepararCandidatoDiseno(id, cuerpo) {
  const resp = await fetch(`${BASE}/documentos/${encodeURIComponent(id)}/design/candidates`, {
    method: "POST",
    headers: await cabecerasConClave("", { "Content-Type": "application/json" }),
    body: JSON.stringify(cuerpo),
  });
  if (resp.status === 401) forgetSessionToken();
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}

// ---------------- Cinta viva: ensayos (ADR 0047) ----------------

/** Caras y aristas de una pieza, tal como se señalan en el visor. */
export async function obtenerTopologia(id, pieza) {
  const resp = await fetch(`${BASE}/documentos/${encodeURIComponent(id)}/design/topologia?${new URLSearchParams({ pieza })}`);
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}

/** Cómo quedaría la pieza (sobre FJE1). No guarda nada ni pide clave. */
export async function ensayarCambio(id, revision, operations, signal) {
  const resp = await fetch(`${BASE}/documentos/${encodeURIComponent(id)}/design/ensayo`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ revision, operations }), signal,
  });
  if (!resp.ok) throw await parseError(resp);
  return resp.arrayBuffer();
}

/** Los cambios preparados y aplicados de un documento, con sus operaciones. */
export async function obtenerCandidatos(id) {
  const resp = await fetch(`${BASE}/documentos/${encodeURIComponent(id)}/design/candidates`);
  if (!resp.ok) throw await parseError(resp);
  const cuerpo = await resp.json();
  return cuerpo.items ?? cuerpo.candidates ?? [];
}

/** Crea un documento con un script de build123d (la hoja en blanco, ADR 0052). */
export async function crearDesdeScript(codigo, nombre) {
  const resp = await fetch(`${BASE}/documentos/script`, {
    method: "POST", headers: await cabecerasConClave("Vas a crear una pieza nueva", { "Content-Type": "application/json" }),
    body: JSON.stringify({ codigo, nombre, permanente: true, motivo: "Esbozada a mano" }),
  });
  if (resp.status === 401) forgetSessionToken();
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}

/** Aplica un candidato ya preparado: aquí sí cambia el documento, con su paso en el historial. */
export async function aplicarCandidatoDiseno(id, candidato) {
  const resp = await fetch(`${BASE}/documentos/${encodeURIComponent(id)}/design/candidates/${encodeURIComponent(candidato)}/apply`, {
    method: "POST", headers: await cabecerasConClave("Este cambio modifica la pieza"),
  });
  if (resp.status === 401) forgetSessionToken();
  if (!resp.ok) throw await parseError(resp);
  return resp.json();
}
