// Forja — orquestación de la página: barra superior, lista de documentos
// del servidor, subida de archivos y apertura de pestañas.
import { recibirArchivo, lanzarSiguiente, textoImportando, textoFinalFallos, decidirOcupado, MENSAJE_OCUPADO } from "./cola-archivos.js?v=20261208";
import { listarDocumentos, obtenerDocumento, obtenerMallaConRevision, subirDocumento, esCancelacion, esFalloDeRed, MENSAJE_SIN_CONEXION } from "./api.js?v=20261208";
import { montarAlmacen } from "./almacen.js?v=20261208";
import { abrirEjemplo as pedirEjemplo, cargarEjemplos } from "./ejemplos.js?v=20261208";
import { montarSoltar } from "./soltar.js?v=20261208";
import { TabManager } from "./tabs.js?v=20261208";
import { montarBarraHerramientas } from "./toolbar-ui.js?v=20261208";
import { montarCintaViva } from "./cinta-viva.js?v=20261208";
import { abrirHoja } from "./hoja.js?v=20261208";
import { montarCharla } from "./charla.js?v=20261208";
import { startLive } from "./live.js?v=20261208";
import { iniciarAgente } from "./agente.js?v=20261208";
import { montarEnMano } from "./en-mano.js?v=20261208";
import { iniciarPanelPerfil } from "./perfil.js?v=20261208";
import { iniciarConfiguracion } from "./acceso.js?v=20261208";
import { iniciarPanelAcceso } from "./acceso-ajustes.js?v=20261208";
import { iniciarVinculo } from "./vincular.js?v=20261208";
import { montarNovedades } from "./novedades.js?v=20261208";

const tabs = new TabManager({
  tabsEl: document.getElementById("fj-tabs"),
  mainEl: document.getElementById("fj-main"),
  vacioEl: document.getElementById("fj-main-vacio"),
  statusEls: {
    barra: document.getElementById("fj-status"),
    comparar: document.getElementById("fj-status-comparar"),
    nombre: document.getElementById("fj-status-nombre"),
    volumen: document.getElementById("fj-status-volumen"),
    bbox: document.getElementById("fj-status-bbox"),
    solidos: document.getElementById("fj-status-solidos"),
    valido: document.getElementById("fj-status-valido"),
  },
});

const barra = montarBarraHerramientas({ tabs });
const cintaViva = montarCintaViva({ tabs, barra });

const deletedDocuments = new Set();
tabs.abrirDocumento = (id) => abrirDocumentoPorId(id);
async function abrirDocumentoPorId(id) {
  if (deletedDocuments.has(id)) return;
  if (tabs.tieneAbierto(id)) { tabs.activar(id); return; }
  const [ficha, malla] = await Promise.all([obtenerDocumento(id), obtenerMallaConRevision(id)]);
  if (deletedDocuments.has(id)) return;
  await tabs.abrirTab(ficha, malla.buffer, malla.revision);
  if (ficha.revision && ficha.revision !== malla.revision) tabs.aplicarCambioExterno(id, ["geometria"], ficha.revision);
  if (deletedDocuments.has(id)) tabs.cerrar(id);
}

const feedback = document.getElementById("fj-feedback");
let busy = false;
const colaArchivos = [];
const fallosCola = [];
const esperandoLibre = [];
async function withLoading(message, action, { esperar = false, tono = null } = {}) {
  for (;;) {
    const decision = decidirOcupado({ ocupado: busy, esperar, hayError: feedback.classList.contains("is-error") });
    if (decision === "esperar") { await new Promise(resolve => esperandoLibre.push(resolve)); continue; }
    if (decision === "avisar") {
      feedback.hidden = false;
      feedback.classList.remove("is-error");
      feedback.classList.add("is-aviso");
      feedback.textContent = MENSAJE_OCUPADO;
    }
    if (decision !== "seguir") return;
    break;
  }
  busy = true;
  feedback.hidden = false;
  feedback.classList.remove("is-error", "is-aviso");
  if (tono) feedback.classList.add(tono);
  feedback.textContent = message;
  document.getElementById("fj-main").setAttribute("aria-busy", "true");
  btnAbrirArchivo.disabled = true;
  try {
    await action();
    feedback.hidden = true;
  } catch (error) {
    if (esCancelacion(error)) {
      feedback.classList.add("is-aviso");
      feedback.textContent = error.message;
    } else {
      feedback.classList.add("is-error");
      feedback.textContent = esFalloDeRed(error) ? MENSAJE_SIN_CONEXION : `No se pudo abrir el documento: ${error.message}. Puedes volver a intentarlo.`;
    }
  } finally {
    busy = false;
    btnAbrirArchivo.disabled = false;
    document.getElementById("fj-main").setAttribute("aria-busy", "false");
    if (colaArchivos.length) lanzarSiguiente(colaArchivos, importarArchivo);
    else {
      const final = textoFinalFallos(fallosCola);
      fallosCola.length = 0;
      if (final) {
        feedback.hidden = false;
        feedback.classList.remove("is-aviso");
        feedback.classList.add("is-error");
        feedback.textContent = final;
      }
    }
    for (const resolve of esperandoLibre.splice(0)) resolve();
  }
}

// ---------------- Abrir archivo (subida) ----------------
const btnAbrirArchivo = document.getElementById("fj-btn-abrir-archivo");
const inputArchivo = document.getElementById("fj-input-archivo");

btnAbrirArchivo.addEventListener("click", () => inputArchivo.click());
document.getElementById("fj-empty-open").addEventListener("click", () => btnAbrirArchivo.click());

function importarArchivo(archivo) {
  return withLoading(textoImportando(archivo.name, fallosCola), async () => {
    try {
      const ficha = await subirDocumento(archivo);
      const malla = await obtenerMallaConRevision(ficha.id);
      await tabs.abrirTab(ficha, malla.buffer, malla.revision);
      if (ficha.revision && ficha.revision !== malla.revision) tabs.aplicarCambioExterno(ficha.id, ["geometria"], ficha.revision);
    } catch (error) {
      if (!esCancelacion(error)) fallosCola.push({ nombre: archivo.name, motivo: esFalloDeRed(error) ? MENSAJE_SIN_CONEXION : error.message });
      throw error;
    }
  }, { tono: fallosCola.length ? "is-error" : null });
}

function recibir(archivo) {
  recibirArchivo(archivo, {
    ocupado: () => busy,
    cola: colaArchivos,
    importar: importarArchivo,
    avisar: texto => {
      feedback.hidden = false;
      feedback.classList.remove("is-error");
      feedback.classList.add("is-aviso");
      feedback.textContent = texto;
    },
  });
}

inputArchivo.addEventListener("change", () => {
  const archivo = inputArchivo.files[0];
  inputArchivo.value = "";
  if (archivo) recibir(archivo);
});
montarSoltar({ alSoltar: archivos => archivos.forEach(recibir) });

// ---------------- El almacén (ADR 0048) ----------------
/** Crea un documento nuevo a partir de un ejemplo y lo abre. */
function abrirEjemplo(ejemplo) {
  return withLoading(`Creando «${ejemplo.titulo}»…`, async () => {
    const ficha = await pedirEjemplo(ejemplo.id);
    await abrirDocumentoPorId(ficha.id);
  });
}

// ---------------- La hoja en blanco (ADR 0052) ----------------
/** Se dibuja el contorno de una pieza, se levanta y se abre lista para seguir dibujando encima. */
function piezaNueva() {
  abrirHoja({
    app: document.querySelector(".fj-app"),
    alCrear: async (id, { posicion, objetivo }) => {
      tabs.sinEntrada = id;
      await abrirDocumentoPorId(id);
      const entrada = tabs.tabs.get(id);
      for (let k = 0; k < 40 && entrada && !entrada.adivino; k++) await new Promise((ok) => setTimeout(ok, 50));
      if (!entrada?.adivino) return;
      const { camera, controls } = entrada.viewer;
      entrada.viewer.taller.parar("vuelo");
      camera.position.copy(posicion); controls.target.copy(objetivo); controls.update();
      entrada.acciones.esbozo.click();
      void entrada.adivino.alNacer();
    },
  });
}
tabs.piezaNueva = piezaNueva;

// ---------------- A tu medida (ADR 0053) ----------------
/** Diseña sobre una cabeza de verdad. Con `doc`, para probarse una pieza que ya existe. */
let medida = null;
async function aMedida(doc = null, { nombre = null, sitio = null } = {}) {
  medida ??= await import("./medida.js?v=20261208");
  // Desde el banco, la pieza que hay delante es la que uno quiere verse puesta.
  doc ??= almacen.abierto ? null : tabs.activeId ?? null;
  const ya = medida.medidaAbierta(); if (ya) { if (doc) ya.probar({ doc, nombre, sitio }); return ya; }
  const abierta = medida.abrirMedida({ app: document.querySelector(".fj-app"), doc, nombre: nombre ?? (doc ? nombreDe(doc) : null), sitio, alCrear: (id) => abrirDocumentoPorId(id), hablar: (texto) => charla.enviar(texto), alCambiar: () => charla.retema() });
  charla.retema(); return abierta;
}
/** Ponerse en la cabeza una pieza cualquiera, esté donde esté. */
const probarse = (doc, nombre = null) => void aMedida(doc, { nombre: nombre ?? nombreDe(doc) });
const nombres = new Map();
const nombreDe = (doc) => tabs.tabs.get(doc)?.ficha?.nombre ?? nombres.get(doc) ?? null;
const aprenderNombres = () => listarDocumentos({ borradores: true }).then((l) => { for (const d of l) nombres.set(d.id, d.nombre); charla.renombrar(); }).catch(() => {});
/** La lista solo se pide si la conversación nombra una pieza que aún no conocemos, y una vez por pieza. */
const preguntados = new Set();
const nombreOPedirlo = (doc) => { const n = nombreDe(doc); if (!n && doc && !preguntados.has(doc)) { preguntados.add(doc); void aprenderNombres(); } return n; };
/** El agente enseña una pieza puesta (ADR 0054): se abre el probador o cambia lo que ya se lleva. */
async function probar(p) {
  if (p.objeto) { await junto(p); return; }
  if (p.nombre) nombres.set(p.doc, p.nombre); else { if (!nombreDe(p.doc)) await aprenderNombres(); p = { ...p, nombre: nombreDe(p.doc) }; }
  (medida?.medidaAbierta() ?? await aMedida(p.doc, p)).probar(p);
}
const decir = (texto) => { feedback.hidden = false; feedback.classList.remove("is-error", "is-aviso"); feedback.textContent = texto; };
/** Lo diseñado para algo escaneado: se abre en el banco, con el objeto al lado. */
async function junto({ doc, objeto, mensaje }) {
  if (tabs.tabs.has(doc)) tabs.activar(doc); else await abrirDocumentoPorId(doc);
  const entrada = tabs.tabs.get(doc); if (!entrada) return;
  const { ensenarObjeto } = await import("./objeto-visto.js?v=20261208"); await ensenarObjeto(entrada, objeto);
  if (mensaje) decir(mensaje);
}
/** Pídeselo a tu agente: una pieza suelta, algo para tu cabeza o para algo de verdad. */
let pedir = null;
async function pedirDiseno(opciones = {}) { pedir ??= await import("./pedir.js?v=20261208"); return pedir.pedirDiseno({ hablar: (texto, tema, mas) => charla.enviar(texto, tema, mas), tresIdeas: charla.conClaude(), aMedida: () => void aMedida(), ...opciones }); }
/** El teléfono acaba de traer un objeto: aparece en el banco y se pregunta qué hacerle. */
async function objetoTraido(id) {
  await withLoading("Trayendo el objeto…", () => abrirDocumentoPorId(id)); const nombre = tabs.tabs.get(id)?.ficha?.nombre; if (!nombre) return;
  const abierto = pedir?.pidiendo(); if (abierto?.esperaObjeto()) abierto.conObjeto({ id, nombre });
}
tabs.pedirDiseno = pedirDiseno;
tabs.aMedida = aMedida;
document.getElementById("fj-btn-nueva").addEventListener("click", piezaNueva);


void cargarEjemplos(document.getElementById("fj-ejemplos-lista"), abrirEjemplo);

let charla = null;
const almacen = montarAlmacen({
  app: document.querySelector(".fj-app"),
  hayBanco: () => tabs.tabs.size > 0,
  abrirEjemplo,
  elegirArchivo: () => btnAbrirArchivo.click(),
  piezaNueva,
  aMedida: () => void aMedida(),
  pedirDiseno: () => void pedirDiseno(),
  probarse,
  alCambiar: () => charla?.retema(),
  hablar: () => charla?.mostrar(),
  abrirDocumento: async doc => {
    await withLoading(`Abriendo ${doc.nombre}…`, () => abrirDocumentoPorId(doc.id));
    return tabs.activeId === doc.id;
  },
  alRestaurar: id => { deletedDocuments.delete(id); },
  alPapelera: id => {
    deletedDocuments.add(id);
    tabs.cerrar(id);
    const url = new URL(location.href);
    if (url.searchParams.has('abrir')) {
      const remaining = url.searchParams.get('abrir').split(',').filter(value => value.trim() !== id);
      if (remaining.length) url.searchParams.set('abrir', remaining.join(','));
      else url.searchParams.delete('abrir');
      history.replaceState(null, '', url);
    }
  },
});
// Cualquier pestaña que pase delante (un archivo, el agente, un clic) trae de vuelta el banco.
tabs.onActivar = () => { if (!almacen.cogiendo) almacen.cerrar(); charla?.retema(); };
tabs.onVacio = () => { if (!almacen.abierto) almacen.mostrar(); charla?.retema(); };
const btnAlmacen = document.getElementById("fj-btn-almacen");
btnAlmacen.addEventListener("click", () => { if (almacen.abierto && tabs.tabs.size) almacen.cerrar(); else almacen.mostrar(); });
document.getElementById("fj-empty-documents").addEventListener("click", () => almacen.mostrar());

iniciarPanelPerfil({
  boton: document.getElementById("fj-btn-perfil"),
  dialogo: document.getElementById("fj-dialogo-perfil"),
  abrirDocumento: id => withLoading("Abriendo la probeta…", () => abrirDocumentoPorId(id)),
});

const agente = iniciarAgente({ tabs, abrirDocumento: (id) => abrirDocumentoPorId(id), probar, esDeOtra: (id) => charla?.esDeOtra(id) });
// ---------------- La conversación con el agente (ADR 0055) ----------------
/** De qué se habla: lo que hay delante. */
function temaDeAhora() {
  const m = medida?.medidaAbierta(); const limpio = (n) => (n ?? "").replace(/\.(stl|step|stp)$/i, "").replaceAll("_", " ");
  if (m) { const doc = m.estado.diseno.doc ?? null; const n = limpio(nombreOPedirlo(doc)); return { sobre: "cabeza", documento: doc, etiqueta: !doc ? "Para tu cabeza" : n ? `Sobre «${n}», en tu cabeza` : "Sobre esta pieza, en tu cabeza" }; }
  if (!almacen.abierto && tabs.activeId) return { sobre: "libre", documento: tabs.activeId, etiqueta: `Sobre «${limpio(nombreDe(tabs.activeId))}»` };
  return { sobre: "libre", etiqueta: "Una pieza nueva" };
}
/** Lo que llega mientras miras se enseña solo: en la cabeza lo que es para la cabeza, y en el banco lo demás. */
async function alLlegarDelAgente(e, tipo) {
  const doc = e.documento_id; if (!doc) return; aprenderNombres();
  const puesta = medida?.medidaAbierta();
  if (e.sobre === "cabeza") { if (tipo === "respuesta" || puesta) await probar({ doc, sitio: null }); return; }
  if (tipo !== "respuesta" || puesta || e.sobre === "objeto") return;
  if (tabs.tabs.has(doc)) tabs.activar(doc); else await abrirDocumentoPorId(doc);
}
charla = montarCharla({
  app: document.querySelector(".fj-app"), lanzador: document.getElementById("fj-btn-charla"), contexto: temaDeAhora, nombreDe: nombreOPedirlo,
  abrir: (doc) => { medida?.medidaAbierta()?.cerrar(); void abrirDocumentoPorId(doc); }, probarse, alLlegar: (e, tipo) => void alLlegarDelAgente(e, tipo),
  alMarcar: (m) => { tabs.marcar(m); almacen.marcar(m); },
  mezclar: async (doc) => { medida?.medidaAbierta()?.cerrar(); await abrirDocumentoPorId(doc); tabs.tabs.get(doc)?.acciones.mezcla.click(); },
});
tabs.hablar = () => charla.mostrar();
tabs.encargar = (texto) => charla.enviar(texto, null, { ideas: false });
tabs.agenteOcupado = () => charla.trabaja();
// ADR 0057: en un teléfono, la misma Forja con los mandos al alcance del pulgar.
montarEnMano({ app: document.querySelector(".fj-app"), tabs, barra, cintaViva, almacen, charla, medida: () => medida?.medidaAbierta() ?? null });

// ADR 0059: avisa si hay una Forja más nueva; actualizar lo decide la persona.
const novedades = montarNovedades({ pildora: document.getElementById("fj-btn-novedades"), enEntrada: () => almacen.abierto });

startLive({
  tabs,
  onDocumentoCambiado: (id, revision) => { medida?.medidaAbierta()?.cambiado(id, revision); charla.refrescar(id, revision); },
  onObjeto: (id) => void objetoTraido(id),
  onSenalAgente: () => { void agente.aplicarSenal(); },
  onCharla: () => void charla.leer(),
  onClaude: () => void charla.leerClaude(),
  onVivo: () => void charla.leerVivo(),
  // Al volver de un corte se recupera lo que se perdió.
  onConectado: () => { void agente.aplicarSenal({ soloSinVer: true }); void charla.leer(); void charla.leerClaude(); void novedades.revisar(); },
  onLibraryChanged: (name, id) => {
    if (name === "documento_eliminado") deletedDocuments.add(id);
    document.dispatchEvent(new CustomEvent("forja:library-changed", { detail: { name, id } }));
  },
});
if (new URLSearchParams(location.search).get("depurar") === "1") {
  window.__forjaDepurar = Object.freeze({ pestanas: () => tabs.depurar() });
}

// ---------------- Apertura vía ?abrir=id1,id2 (usada por pruebas/capturas) ----------------
async function abrirDesdeQueryParam() {
  const params = new URLSearchParams(location.search);
  const abrir = params.get("abrir");
  if (!params.has('abrir')) {
    almacen.mostrar();
    return;
  }
  if (!abrir) return;
  const ids = abrir.split(",").map((s) => s.trim()).filter(Boolean);
  for (const id of ids) {
    await withLoading("Cargando modelo 3D…", async () => {
      await abrirDocumentoPorId(id);
    }, { esperar: true });
  }
  // Fase 5C: `&panel=parametros|notas|historial` abre ese panel lateral
  // (mismo uso que `?abrir=`: pruebas/capturas sin clics).
  const panel = params.get("panel");
  if (panel && ["notas", "historial", "ramas", "parametros", "ensamble", "piezas", "design", "medidas"].includes(panel)) tabs.abrirPanel(panel);
}

// ADR 0041: sin clave, el visor abre primero «Configura Forja».
const avisarAcceso = (texto) => {
  feedback.hidden = false;
  feedback.classList.remove("is-error", "is-aviso");
  feedback.textContent = texto;
};
iniciarConfiguracion({ avisar: avisarAcceso });
// ADR 0042: «Acceso» rota la clave y cierra sesiones de navegadores.
iniciarPanelAcceso({ boton: document.getElementById("fj-btn-acceso"), avisar: avisarAcceso, version: novedades.seccion });
// ADR 0058: entrar desde otro navegador con un enlace de un solo uso.
void iniciarVinculo({ avisar: avisarAcceso });

abrirDesdeQueryParam();
