// Forja — orquestación de la página: barra superior, lista de documentos
// del servidor, subida de archivos y apertura de pestañas.
import { recibirArchivo, lanzarSiguiente, textoImportando, textoFinalFallos, decidirOcupado, MENSAJE_OCUPADO } from "./cola-archivos.js?v=20261208";
import { listarDocumentos, obtenerDocumento, obtenerMallaConRevision, subirDocumento, esCancelacion, textoFallo, esFalloDeRed, MENSAJE_SIN_CONEXION } from "./api.js?v=20261208";
import { createLibrary, latestStep } from "./library.js?v=20261208";
import { abrirEjemplo as pedirEjemplo, cargarEjemplos } from "./ejemplos.js?v=20261208";
import { TabManager } from "./tabs.js?v=20261208";
import { montarBarraHerramientas } from "./toolbar-ui.js?v=20261208";
import { montarCintaViva } from "./cinta-viva.js?v=20261208";
import { startLive } from "./live.js?v=20261208";
import { iniciarAgente } from "./agente.js?v=20261208";
import { iniciarPanelPerfil } from "./perfil.js?v=20261208";
import { iniciarConfiguracion } from "./acceso.js?v=20261208";
import { iniciarPanelAcceso } from "./acceso-ajustes.js?v=20261208";

const tabs = new TabManager({
  tabsEl: document.getElementById("fj-tabs"),
  mainEl: document.getElementById("fj-main"),
  vacioEl: document.getElementById("fj-main-vacio"),
  statusEls: {
    nombre: document.getElementById("fj-status-nombre"),
    volumen: document.getElementById("fj-status-volumen"),
    bbox: document.getElementById("fj-status-bbox"),
    solidos: document.getElementById("fj-status-solidos"),
    valido: document.getElementById("fj-status-valido"),
  },
});

montarCintaViva({ tabs, barra: montarBarraHerramientas({ tabs }) });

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

inputArchivo.addEventListener("change", () => {
  const archivo = inputArchivo.files[0];
  inputArchivo.value = "";
  if (!archivo) return;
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
});

// ---------------- Documentos del servidor (dropdown) ----------------
const btnDocumentos = document.getElementById("fj-btn-documentos");
const dropdownDocumentos = document.getElementById("fj-dropdown-documentos");
const listaDocumentos = document.getElementById("fj-lista-documentos");
const documentSearch = document.getElementById("fj-document-search");
let documents = [];
const dialogoEjemplos = document.getElementById("fj-dialogo-ejemplos");
const listaEjemplosDialogo = document.getElementById("fj-ejemplos-dialogo-lista");
// Galería de ejemplos: crea un documento nuevo «Ejemplo — …» y lo abre.
function abrirEjemplo(ejemplo) {
  if (!busy && dialogoEjemplos.open) dialogoEjemplos.close();
  return withLoading(`Creando «${ejemplo.titulo}»…`, async () => {
    const ficha = await pedirEjemplo(ejemplo.id);
    await abrirDocumentoPorId(ficha.id);
  });
}
function mostrarEjemplos() {
  dialogoEjemplos.showModal();
  void cargarEjemplos(listaEjemplosDialogo, abrirEjemplo);
}
document.getElementById("fj-ejemplos-cerrar").onclick = () => dialogoEjemplos.close();
void cargarEjemplos(document.getElementById("fj-ejemplos-lista"), abrirEjemplo);

const library = createLibrary({
  openDocument: doc => withLoading(`Abriendo ${doc.nombre}…`, () => abrirDocumentoPorId(doc.id)),
  onEjemplos: mostrarEjemplos,
  onRestored: id => {
    deletedDocuments.delete(id);
    void refrescarListaDocumentos();
  },
  onDeleted: id => {
    deletedDocuments.add(id);
    tabs.cerrar(id);
    feedback.hidden = false;
    feedback.classList.remove('is-error', 'is-aviso');
    feedback.textContent = 'Documento movido a la papelera. Puedes restaurarlo desde la biblioteca.';
    documents = documents.filter(doc => doc.id !== id);
    filterDocuments();
    const url = new URL(location.href);
    if (url.searchParams.has('abrir')) {
      const remaining = url.searchParams.get('abrir').split(',').filter(value => value.trim() !== id);
      if (remaining.length) url.searchParams.set('abrir', remaining.join(','));
      else url.searchParams.delete('abrir');
      history.replaceState(null, '', url);
    }
  },
});
document.getElementById('fj-btn-galeria').onclick = () => library.show();
iniciarPanelPerfil({
  boton: document.getElementById("fj-btn-perfil"),
  dialogo: document.getElementById("fj-dialogo-perfil"),
  abrirDocumento: id => withLoading("Abriendo la probeta…", () => abrirDocumentoPorId(id)),
});

const agente = iniciarAgente({ tabs, abrirDocumento: (id) => abrirDocumentoPorId(id) });
startLive({
  tabs,
  onSenalAgente: () => { void agente.aplicarSenal(); },
  onLibraryChanged: (name, id) => {
    if (name === "documento_eliminado") {
      deletedDocuments.add(id);
      documents = documents.filter(doc => doc.id !== id);
      filterDocuments();
    }
    if (!dropdownDocumentos.hidden) void refrescarListaDocumentos();
    document.dispatchEvent(new CustomEvent("forja:library-changed", { detail: { name, id } }));
  },
});
if (new URLSearchParams(location.search).get("depurar") === "1") {
  window.__forjaDepurar = Object.freeze({ pestanas: () => tabs.depurar() });
}

function filterDocuments() {
  const query = documentSearch.value.trim().toLocaleLowerCase("es");
  renderDocuments(documents.filter(doc => doc.nombre.toLocaleLowerCase("es").includes(query)));
}
documentSearch.addEventListener("input", filterDocuments);
document.getElementById("fj-empty-documents").addEventListener("click", (event) => {
  event.stopPropagation();
  library.show();
});

async function refrescarListaDocumentos() {
  listaDocumentos.textContent = "Cargando documentos…";
  let documentos = [];
  try {
    documentos = await listarDocumentos();
  } catch (err) {
    documents = [];
    listaDocumentos.replaceChildren();
    const aviso = document.createElement("div");
    aviso.className = "fj-dropdown__empty";
    aviso.textContent = textoFallo(`Error al listar`, err);
    listaDocumentos.appendChild(aviso);
    return;
  }
  documents = documentos.filter(doc => !deletedDocuments.has(doc.id));
  filterDocuments();
}

function renderDocuments(documentos) {
  listaDocumentos.replaceChildren();
  if (documentos.length === 0) {
    const vacio = document.createElement("div");
    vacio.className = "fj-dropdown__empty";
    vacio.textContent = documents.length ? "No hay documentos que coincidan con la búsqueda." : "Sin documentos en el servidor todavía.";
    listaDocumentos.appendChild(vacio);
    return;
  }
  for (const doc of documentos) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "fj-doc-item";
    item.innerHTML = `<span class="fj-doc-item__nombre"></span><span class="fj-doc-item__meta"></span>`;
    item.querySelector(".fj-doc-item__nombre").textContent = doc.nombre;
    item.querySelector(".fj-doc-item__meta").textContent =
      `${doc.volumen.toFixed(2)} mm³ · ${doc.solidos} sólido(s)`;
    item.addEventListener("click", async () => {
      dropdownDocumentos.hidden = true;
      btnDocumentos.setAttribute("aria-expanded", "false");
      await withLoading(`Abriendo ${doc.nombre}…`, async () => {
        await abrirDocumentoPorId(doc.id);
      });
    });
    const row = document.createElement('div');
    row.className = 'fj-library-row';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'fj-btn';
    remove.textContent = 'Papelera';
    remove.setAttribute('aria-label', `Mover ${doc.nombre} a la papelera`);
    remove.onclick = () => library.trash(doc);
    row.append(item, remove);
    listaDocumentos.appendChild(row);
  }
}

btnDocumentos.addEventListener("click", async (ev) => {
  ev.stopPropagation();
  const abrir = dropdownDocumentos.hidden;
  dropdownDocumentos.hidden = !abrir;
  btnDocumentos.setAttribute("aria-expanded", String(abrir));
  if (abrir) {
    documentSearch.focus();
    await refrescarListaDocumentos();
  }
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !dropdownDocumentos.hidden) {
    dropdownDocumentos.hidden = true;
    btnDocumentos.setAttribute("aria-expanded", "false");
    btnDocumentos.focus();
  }
});

document.addEventListener("click", (ev) => {
  if (!dropdownDocumentos.hidden && !dropdownDocumentos.contains(ev.target) && ev.target !== btnDocumentos) {
    dropdownDocumentos.hidden = true;
    btnDocumentos.setAttribute("aria-expanded", "false");
  }
});

// ---------------- Apertura vía ?abrir=id1,id2 (usada por pruebas/capturas) ----------------
async function abrirDesdeQueryParam() {
  const params = new URLSearchParams(location.search);
  const abrir = params.get("abrir");
  if (!params.has('abrir')) {
    await withLoading('Cargando el último STEP…', async () => {
      const latest = latestStep(await listarDocumentos());
      if (latest) await abrirDocumentoPorId(latest.id);
    });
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
iniciarPanelAcceso({ boton: document.getElementById("fj-btn-acceso"), avisar: avisarAcceso });

abrirDesdeQueryParam();
