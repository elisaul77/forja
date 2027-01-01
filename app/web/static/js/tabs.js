import { DICE_MARCA } from "./charla-core.js?v=20261208";
import { renderDesign, designHit, disposeDesign, refreshDesign, panelSectionFor } from "./design.js?v=20261208";
// Forja — gestor de pestañas: cada pestaña posee su propio contenedor de
// visor y su propia instancia de ForjaViewer (cámara/selección independientes
// por pestaña, ver ADR-0002 / plan Fase 2).
import { ForjaViewer } from "./viewer.js?v=20261208";
import { ForjaNotasControlador } from "./notes.js?v=20261208";
import { claseModo } from "./dibujo-indicacion.js?v=20261208";
import { ForjaHistorialControlador, renderizarPanelHistorial } from "./historial.js?v=20261208";
import { ForjaHistorial2Controlador, renderizarHistorial2 } from "./historial2.js?v=20261208";
import { ForjaParametrosControlador, renderizarPanelParametros } from "./parametros.js?v=20261208";
import { obtenerDocumento, obtenerMallaConRevision, obtenerTokenSesion, textoAviso, esFalloDeRed, mensajeFallo } from "./api.js?v=20261208";
import { crearBotonCupon } from "./cupon.js?v=20261208";
import { ForjaEnsambleControlador, renderizarPanelEnsamble } from "./ensamble.js?v=20261208";
import { AnimationView } from "./animation.js?v=20261208";
import { renderPiecesPanel } from "./pieces.js?v=20261208";
// Qué cargas secundarias pinta cada panel, y cómo se nombran en el aviso (tuteo, tono neutro).
const CLAVES_POR_PANEL = { design: ["notas"], historial: ["historial", "ramas"], parametros: ["parametros"], ensamble: ["ensamble"], piezas: ["materiales"] };
const NOMBRES_CARGA = { notas: "las notas", historial: "el historial", ramas: "las ramas", parametros: "los parámetros", ensamble: "el ensamble", materiales: "los materiales" };
const PAUSA_REINTENTO_MS = 1500;
import { coloresDePiezas, guardarMateriales, obtenerMateriales } from "./materiales.js?v=20261208";
import { construirAnclas } from "./orca.js?v=20261208";
import { abrirDialogoEspacio } from "./ar-qr.js?v=20261208";
import { createRefreshScheduler } from "./live-core.js?v=20261208";
import { ForjaRamasControlador, renderizarPanelRamas, textoResumen } from "./ramas.js?v=20261208";
import { crearSelectorDisposicion, fichaEnDisposicion, rotuloDisposicion } from "./disposiciones.js?v=20261208";
import { ForjaMedidasControlador } from "./medidas.js?v=20261208";
import { abrirVitrina } from "./vitrina.js?v=20261208";
import { cerrarEscenario } from "./escenario.js?v=20261208";
import { simularImpresion } from "./impresion.js?v=20261208";
import { ponerAPrueba } from "./prueba.js?v=20261208";
import { Esbozo } from "./esbozo.js?v=20261208";
import { darVida } from "./vida.js?v=20261208";
import { mezclar } from "./mezcla.js?v=20261208";
import { viajar } from "./tiempo.js?v=20261208";
import { tituloDe } from "./vitrina-core.js?v=20261208";
import { Mover } from "./mover.js?v=20261208";
import { esferaConAlLado, ponerAlLado, situarAlLado } from "./escala.js?v=20261208";
import { CONOCIDOS, material as textoMaterial, medidas as textoMedidas, parecido } from "./escala-core.js?v=20261208";
import { montarCubo } from "./cubo.js?v=20261208";
import { desplegable, grupo, icono, mando, vista } from "./banco.js?v=20261208";

/** `formato` no cambia en la vida de un documento: lo conserva si la ficha nueva no lo trae. */
export function conFormato(nueva, anterior) {
  return nueva.formato || !anterior?.formato ? nueva : { ...nueva, formato: anterior.formato };
}


export class TabManager {
  constructor({ tabsEl, mainEl, vacioEl, statusEls }) {
    this.tabsEl = tabsEl;
    this.mainEl = mainEl;
    this.vacioEl = vacioEl;
    this.statusEls = statusEls;
    statusEls.comparar.addEventListener("change", () => {
      const viewer = this.tabs.get(this.activeId)?.viewer;
      if (!viewer) return;
      ponerAlLado(viewer, statusEls.comparar.value || null);
      viewer.volarA(viewer.direccionHaciaCamara(), esferaConAlLado(viewer));
    });
    this.tabs = new Map(); // docId -> { boton, contenedor, viewer, ficha, notas, historial }
    this.activeId = null;
    // Lo asigna app.js: abre (o activa) la pestaña de un documento por id.
    this.abrirDocumento = null;
    // Barra de herramientas (24a): avisa cuando cambian pestaña activa o selección.
    this.onEstadoCambio = null;
    // El almacén (ADR 0048) se aparta cuando una pestaña pasa delante y vuelve al cerrar la última.
    this.onActivar = null;
    this.onVacio = null;
    // Cursor de deshacer (24a2): avisa cuando el historial de un documento cambió.
    this.onHistorialCambio = null;

    // Panel lateral (Fase 4), compartido entre pestañas: muestra siempre
    // los datos de la pestaña activa.
    this.panel = document.getElementById("fj-panel-lateral");
    this.panelSeccionHistorial = document.getElementById("fj-panel-historial");
    this.panelSeccionRamas = document.getElementById("fj-panel-ramas");
    this.panelSeccionParametros = document.getElementById("fj-panel-parametros");
    this.panelSeccionEnsamble = document.getElementById("fj-panel-ensamble");
    this.panelSeccionPiezas = document.getElementById("fj-panel-piezas");
    this.panelSeccionMedidas = document.getElementById("fj-panel-medidas");
    this.panelSeccionDesign = document.getElementById("fj-panel-design");
    // Indicaciones (antes «Diseño») es la lista única: notas, trazos y propuestas.
    this.panelActivo = "design";
    // Aviso de los paneles secundarios que no cargaron (con «Reintentar»); vive bajo la cabecera.
    this.avisoFallos = document.createElement("div");
    this.avisoFallos.className = "fj-panel-lateral__vacio is-aviso fj-panel-fallo";
    this.avisoFallos.setAttribute("role", "status");
    this.avisoFallos.hidden = true;
    this.panel.querySelector(".fj-panel-lateral__header")?.after(this.avisoFallos);
    this.panelTitulo = document.getElementById("fj-panel-titulo");
    document.getElementById("fj-panel-lateral-cerrar").addEventListener("click", () => this.cerrarPanel());
    this.panel.addEventListener("keydown", event => { if (event.key === "Escape") this.cerrarPanel(); });
    // Pasar por un par de «Medidas» enciende sus dos piezas; pulsarlo, las trae cerca.
    const visorActivo = () => this.tabs.get(this.activeId)?.viewer;
    this.panelSeccionMedidas.addEventListener("pointerover", (ev) => { const f = ev.target.closest("li[data-a]"); visorActivo()?.avivarPieza(f ? [f.dataset.a, f.dataset.b] : null); });
    this.panelSeccionMedidas.addEventListener("pointerleave", () => visorActivo()?.avivarPieza(null));
    this.panelSeccionMedidas.addEventListener("click", (ev) => { const f = ev.target.closest("li[data-a]"); if (f) visorActivo()?.framePiece(f.dataset.a); });
    // El lomo (ADR 0048): las fichas del cuaderno, siempre a la vista. Pulsar la abierta lo cierra.
    this.lomo = document.getElementById("fj-lomo");
    for (const boton of this.lomo.querySelectorAll(".fj-panel-lateral__tab")) {
      boton.prepend(icono(boton.dataset.icono));
      boton.addEventListener("click", () => {
        if (!this.panel.hidden && this.panelActivo === boton.dataset.panel) this.cerrarPanel();
        else this.abrirPanel(boton.dataset.panel);
      });
    }
  }

  tieneAbierto(docId) {
    return this.tabs.has(docId);
  }

  _mostrarSeccionPanel(seccion) {
    if (seccion !== "ensamble") this.tabs.get(this.activeId)?.mover.soltar();
    this.panelActivo = seccion;
    this.panelSeccionDesign.hidden = seccion !== "design";
    this.panelSeccionHistorial.hidden = seccion !== "historial";
    // Historial 2.0: «Ramas» vive en el cajón de la vista Historial.
    this.panel.classList.toggle("fj-panel-lateral--historial", seccion === "historial");
    this.panelSeccionParametros.hidden = seccion !== "parametros";
    this.panelSeccionEnsamble.hidden = seccion !== "ensamble";
    this.panelSeccionMedidas.hidden = seccion !== "medidas";
    this.panelSeccionPiezas.hidden = seccion !== "piezas";
    this._pintarLomo();
  }

  cerrarPanel() {
    if (this.panel.hidden) return;
    this.tabs.get(this.activeId)?.mover.soltar();
    this.panel.hidden = true;
    this._pintarLomo();
    this.panelReturnFocus?.focus();
  }

  /** Qué ficha está abierta y cuáles tienen algo dentro para este documento. */
  _pintarLomo() {
    const entrada = this.tabs.get(this.activeId);
    this.lomo.hidden = !entrada;
    for (const boton of this.lomo.children) {
      const abierta = !this.panel.hidden && boton.dataset.panel === this.panelActivo;
      boton.classList.toggle("is-active", abierta);
      boton.setAttribute("aria-pressed", String(abierta));
      if (abierta) this.panelTitulo.textContent = boton.textContent;
      // Sin parámetros, la ficha se quita; si no se pudieron leer, se deja: el panel explica qué falló.
      if (boton.dataset.panel === "parametros" && entrada) boton.hidden = !abierta && !entrada.parametros.tieneParametros() && !entrada.fallos.has("parametros");
    }
  }

  abrirPanel(seccion) {
    if (!this.activeId) return;
    seccion = panelSectionFor(seccion);
    if (this.panel.hidden) this.panelReturnFocus = document.activeElement;
    this.panel.hidden = false;
    this._mostrarSeccionPanel(seccion);
    this._renderizarPanelPestanaActiva();
    this.lomo.querySelector(`[data-panel="${seccion}"]`)?.focus();
  }

  _renderizarPanelPestanaActiva() {
    const entrada = this.tabs.get(this.activeId);
    if (!entrada) return;
    if (this.panelActivo === "design") renderDesign(entrada, this.panelSeccionDesign);
    renderizarPanelHistorial(entrada.historial);
    if (this.panelActivo === "historial") {
      renderizarHistorial2(entrada.h2);
      renderizarPanelRamas(entrada.ramas);
    }
    renderizarPanelParametros(entrada.parametros);
    if (this.panelActivo === "ensamble") renderizarPanelEnsamble(entrada.ensamble);
    if (this.panelActivo === "piezas") renderPiecesPanel(entrada.viewer, entrada.ficha.nombre, entrada.materiales);
    if (this.panelActivo === "medidas") entrada.medidas.mostrar(entrada.revision);
    this._pintarFallos(entrada);
  }

  /** Muestra, bajo la cabecera, qué carga del panel a la vista falló y deja reintentarla. */
  _pintarFallos(entrada) {
    // Solo la pestaña activa y vigente pinta el aviso compartido; las demás lo harán al activarse.
    if (this.activeId !== entrada.ficha.id || this.tabs.get(entrada.ficha.id) !== entrada) return;
    const claves = (CLAVES_POR_PANEL[this.panelActivo] ?? []).filter(clave => entrada.fallos.has(clave));
    this.avisoFallos.replaceChildren();
    this.avisoFallos.hidden = claves.length === 0;
    for (const clave of claves) {
      const fallo = entrada.fallos.get(clave);
      const texto = document.createElement("p");
      texto.textContent = fallo.reintentando
        ? `Cargando ${NOMBRES_CARGA[clave]}… tardó más de lo normal.`
        : `No se pudo cargar ${NOMBRES_CARGA[clave]}. ${esFalloDeRed(fallo.error) ? "Parece que Forja no responde ahora mismo." : mensajeFallo(fallo.error)}`;
      this.avisoFallos.append(texto);
      if (!fallo.reintentando) {
        const reintentar = document.createElement("button");
        reintentar.type = "button";
        reintentar.className = "fj-btn";
        reintentar.textContent = "Reintentar";
        reintentar.addEventListener("click", () => void this.reintentarCarga(entrada, clave));
        this.avisoFallos.append(reintentar);
      }
    }
  }

  /** Carga de un panel secundario: si falla, el documento sigue abierto, se reintenta una vez sola
   * tras una pausa corta y, si vuelve a fallar, el panel queda marcado hasta que cargue. */
  async _cargarSecundario(entrada, clave, tarea) {
    entrada.cargadores.set(clave, tarea);
    try {
      await tarea();
      entrada.fallos.delete(clave);
    } catch (error) {
      entrada.fallos.set(clave, { error, reintentando: true });
      entrada.reintentos.set(clave, setTimeout(async () => {
        entrada.reintentos.delete(clave);
        if (this.tabs.get(entrada.ficha.id) !== entrada) return;
        await this.reintentarCarga(entrada, clave, { automatico: true });
      }, PAUSA_REINTENTO_MS));
    }
    this._pintarFallos(entrada);
  }

  /** Recarga solo un panel secundario (botón «Reintentar» o reintento automático). */
  async reintentarCarga(entrada, clave, { automatico = false } = {}) {
    const tarea = entrada.cargadores.get(clave);
    if (!tarea || this.tabs.get(entrada.ficha.id) !== entrada) return;
    entrada.fallos.set(clave, { error: entrada.fallos.get(clave)?.error, reintentando: true });
    this._pintarFallos(entrada);
    try {
      await tarea();
      entrada.fallos.delete(clave);
      if (this.activeId === entrada.ficha.id && !this.panel.hidden) this._renderizarPanelPestanaActiva();
    } catch (error) {
      entrada.fallos.set(clave, { error, reintentando: false });
    }
    if (this.tabs.get(entrada.ficha.id) === entrada) this._pintarFallos(entrada);
  }

  /** Abre (o reactiva si ya existe) una pestaña para el documento dado. */
  async abrirTab(ficha, mallaArrayBuffer, revision = ficha.revision) {
    if (this.tabs.has(ficha.id)) {
      this.activar(ficha.id);
      return;
    }

    const boton = document.createElement("div");
    boton.className = "fj-tab";
    boton.setAttribute("role", "tab");
    boton.title = ficha.nombre;
    boton.addEventListener("keydown", event => {
      if (event.target !== boton) return;
      if (["Enter", " "].includes(event.key)) {
        event.preventDefault(); this.activar(ficha.id);
      }
      if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        const ids = [...this.tabs.keys()];
        let index = ids.indexOf(ficha.id);
        if (event.key === "Home") index = 0;
        else if (event.key === "End") index = ids.length - 1;
        else index = (index + (event.key === "ArrowRight" ? 1 : -1) + ids.length) % ids.length;
        this.activar(ids[index]); this.tabs.get(ids[index]).boton.focus();
      }
    });
    boton.innerHTML = `<span class="fj-tab__nombre"></span><button type="button" class="fj-tab__cerrar" aria-label="Cerrar">×</button>`;
    boton.querySelector(".fj-tab__nombre").textContent = ficha.nombre;
    boton.querySelector(".fj-tab__cerrar").setAttribute("aria-label", `Cerrar ${ficha.nombre}`);
    boton.addEventListener("click", (ev) => {
      if (ev.target.closest(".fj-tab__cerrar")) return;
      this.activar(ficha.id);
    });
    boton.querySelector(".fj-tab__cerrar").addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.cerrar(ficha.id);
    });
    this.tabsEl.appendChild(boton);

    const contenedor = document.createElement("div");
    contenedor.className = "fj-viewport";
    contenedor.dataset.documentoId = ficha.id;
    this.mainEl.appendChild(contenedor);

    const viewer = new ForjaViewer(contenedor);
    viewer.cargarMallaSTL(mallaArrayBuffer);
    viewer.onDesignHit = hit => { if(!viewer.soloVista && this.activeId === ficha.id && this.panelActivo === "design") designHit(this.tabs.get(ficha.id), hit); };

    const notas = new ForjaNotasControlador(viewer, ficha.id);
    notas.alCambiarMarcas = () => this._refrescarIndicaciones(ficha.id);
    viewer.canSelectPiece = () => !notas.modo && animation.mode === "cad" && !viewer.esbozando;
    viewer.onPieceSelection = () => {
      if (this.activeId === ficha.id && !this.panel.hidden && this.panelActivo === "piezas") {
        const actual = this.tabs.get(ficha.id);
        renderPiecesPanel(viewer, actual.ficha.nombre, actual.materiales);
      }
      if (this.activeId === ficha.id && !this.panel.hidden && this.panelActivo === "historial") {
        renderizarHistorial2(this.tabs.get(ficha.id).h2);
      }
    };
    const historial = new ForjaHistorialControlador(ficha.id, async (registroActualizado) => {
      await this._alRestaurar(ficha.id, registroActualizado);
    });
    const ramas = new ForjaRamasControlador(ficha.id, {
      alCambiar: async (registro) => { this._salirComparacion(ficha.id); await this._alRestaurar(ficha.id, registro); },
      alComparar: async (resumen, mallaA, mallaB) => this._mostrarComparacion(ficha.id, resumen, mallaA, mallaB),
    });
    const h2 = new ForjaHistorial2Controlador(ficha.id, {
      alCambiar: async (registro) => { this._salirComparacion(ficha.id); await this._alRestaurar(ficha.id, registro); },
      alComparar: async (resumen, mallaA, mallaB, opciones) => this._mostrarComparacion(ficha.id, resumen, mallaA, mallaB, opciones),
      piezaSeleccionada: () => viewer.selectedPiece,
    });
    const parametros = new ForjaParametrosControlador(ficha.id, async (registroActualizado) => {
      await this._alCambiarParametros(ficha.id, registroActualizado);
    });
    // F23b (ADR-0025): the editable dimensions of the document are labels on the 3D model.
    parametros.alListarCotas = (etiquetas) => viewer.mostrarEtiquetasCotas(etiquetas);
    const ensamble = new ForjaEnsambleControlador(ficha.id, async (registroActualizado) => {
      await this._alCambiarParametros(ficha.id, registroActualizado);
    }, () => {
      const current = this.tabs.get(ficha.id);
      if (current) current.animation.setAssembly(ensamble.data, ensamble.revision, current.revision);
    }, ficha.formato);

    const toolbar = document.createElement("div");
    toolbar.className = "fj-viewport__toolbar";
    toolbar.setAttribute("role", "group");
    toolbar.setAttribute("aria-label", "Herramientas del documento");
    const btnNota = document.createElement("button");
    btnNota.type = "button";
    btnNota.className = "fj-btn";
    btnNota.textContent = "Añadir nota";
    btnNota.addEventListener("click", () => {
      btnNota.classList.toggle("is-active", notas.activarModoNota());
      btnPizarra.classList.remove("is-active");
    });
    const btnPizarra = document.createElement("button");
    btnPizarra.type = "button";
    btnPizarra.className = "fj-btn";
    btnPizarra.textContent = "Dibujar indicación";
    btnPizarra.addEventListener("click", async () => {
      btnNota.classList.remove("is-active");
      const activo = await notas.activarModoPizarra();
      btnPizarra.classList.toggle("is-active", activo);
    });
    // Cualquier cambio de modo (salir con Terminar/Esc/Cancelar, o la animación) marca los botones.
    notas.alCambiarModo = (modo) => {
      const activos = claseModo(modo);
      btnNota.classList.toggle("is-active", activos.nota);
      btnPizarra.classList.toggle("is-active", activos.pizarra);
    };
    const anclasOrca = construirAnclas(document, window.location.origin, ficha, (texto) => {
      const feedback = document.getElementById("fj-feedback");
      if (!feedback) return;
      feedback.hidden = false;
      feedback.classList.remove("is-error", "is-aviso");
      feedback.textContent = texto;
    }, () => viewer.selectedPiece);
    const btnEspacio = document.createElement("button");
    btnEspacio.type = "button";
    btnEspacio.className = "fj-btn fj-riel__espacio";
    btnEspacio.textContent = "En tu espacio";
    btnEspacio.setAttribute("aria-label", "Pruébala en tu espacio: verla a tamaño real con el teléfono");
    btnEspacio.addEventListener("click", () => abrirDialogoEspacio(document, ficha));
    const btnCupon = crearBotonCupon(document, {
      id: ficha.id,
      origin: window.location.origin,
      obtenerPieza: () => viewer.selectedPiece,
      obtenerToken: obtenerTokenSesion,
      abrirDocumento: (id) => this.abrirDocumento?.(id),
      mostrar: (texto, esError, enlace) => {
        const feedback = document.getElementById("fj-feedback");
        if (!feedback) return;
        feedback.hidden = false;
        feedback.classList.toggle("is-error", esError === true);
        feedback.classList.toggle("is-aviso", esError === "aviso");
        feedback.textContent = texto;
        if (enlace) {
          const a = document.createElement("a");
          a.className = "fj-btn";
          a.href = enlace.href;
          a.textContent = enlace.texto;
          feedback.append(" ", a);
        }
      },
    });
    viewer.onSeleccion = () => { anclasOrca.refrescar?.(); this.onEstadoCambio?.(); };
    contenedor.appendChild(toolbar);
    const animation = new AnimationView(contenedor, viewer, toolbar, () => {
      const vista = this.tabs.get(ficha.id);
      if (vista?.disposicion) {
        this._avisar(`La animación usa la disposición ${rotuloDisposicion(vista.ficha.disposiciones?.principal ?? "principal")}: cámbiala antes.`);
        return false;
      }
      if (notas.ocupado()) {
        const feedback = document.getElementById("fj-feedback");
        feedback.hidden = false;
        feedback.textContent = "Termina la nota o el trazo antes de abrir la animación.";
        return false;
      }
      this._salirComparacion(ficha.id);
      notas.modo = null;
      btnNota.classList.remove("is-active");
      btnPizarra.classList.remove("is-active");
      viewer.ocultarPlanoPizarra();
      return true;
    }, ficha.id);

    // ADR 0048: cómo se mira, arriba a la derecha (el cubo y su tira); qué se hace, en la barra de abajo.
    const cubo = montarCubo(contenedor, viewer);
    viewer.alPintar = () => cubo.seguir();
    viewer.alSituar = () => situarAlLado(viewer);
    const viewControls = document.createElement("div");
    viewControls.className = "fj-view-controls";
    viewControls.setAttribute("role", "group");
    viewControls.setAttribute("aria-label", "Controles de vista 3D");
    viewControls.append(vista("Encuadrar", "expand", "Encuadrar: que quepa toda la pieza", () => viewer.volarA(viewer.direccionHaciaCamara())));
    for (const [nombre, dibujo, ayuda, inicial, accion] of [
      ["Cuadrícula", "grid", "Cuadrícula del suelo", true, enabled => viewer.setGridVisible(enabled)],
      ["Vista de alambre", "wire", "Alambre: solo las aristas, como una radiografía", false, enabled => viewer.setWireframe(enabled)],
    ]) {
      const conmutador = vista(nombre, dibujo, ayuda, () => {
        const enabled = conmutador.getAttribute("aria-pressed") !== "true";
        conmutador.setAttribute("aria-pressed", String(enabled)); accion(enabled);
      });
      conmutador.setAttribute("aria-pressed", String(inicial));
      viewControls.append(conmutador);
    }
    // F19 (ADR-0027): vista explosionada de display. Solo STEP (piezas con nombre).
    // El deslizador (0-100 %) aparece al activar el botón. No llama a la API.
    const explosion = vista("Explosionar", "split", "Separar las piezas para ver cómo encajan", () => {});
    explosion.setAttribute("aria-pressed", "false");
    explosion.hidden = ficha.formato !== "step";
    const separacion = document.createElement("input");
    separacion.type = "range"; separacion.min = "0"; separacion.max = "100"; separacion.step = "1"; separacion.value = "50";
    separacion.className = "fj-explosion__rango"; separacion.hidden = true;
    separacion.setAttribute("aria-label", "Separación de la vista explosionada");
    const porcentaje = document.createElement("output");
    porcentaje.className = "fj-explosion__valor"; porcentaje.hidden = true; porcentaje.textContent = "50 %";
    const articulacionesVigentes = () => this.tabs.get(ficha.id)?.ensamble?.data?.articulaciones ?? [];
    explosion.addEventListener("click", () => {
      if (animation.mode !== "cad") {
        const feedback = document.getElementById("fj-feedback");
        feedback.hidden = false;
        feedback.textContent = "Sal del modo animación para explosionar las piezas.";
        return;
      }
      const activa = explosion.getAttribute("aria-pressed") !== "true";
      explosion.setAttribute("aria-pressed", String(activa));
      separacion.hidden = porcentaje.hidden = !activa;
      viewer.setExplosion(activa ? Number(separacion.value) / 100 : 0, articulacionesVigentes);
    });
    separacion.addEventListener("input", () => {
      porcentaje.textContent = `${separacion.value} %`;
      if (explosion.getAttribute("aria-pressed") === "true") viewer.setExplosion(Number(separacion.value) / 100, articulacionesVigentes);
    });
    const tirador = document.createElement("div");
    tirador.className = "fj-explosion";
    tirador.append(explosion, separacion, porcentaje);
    viewControls.append(tirador);
    // ADR 0044: la pieza sola, a pantalla completa, para enseñarla o grabarla.
    const vitrina = document.createElement("button");
    vitrina.type = "button"; vitrina.className = "fj-btn fj-btn--vitrina"; vitrina.textContent = "Vitrina"; vitrina.setAttribute("aria-label", "Vitrina"); vitrina.title = "Ver la pieza sola, a pantalla completa y en movimiento";
    vitrina.addEventListener("click", () => {
      if (animation.mode !== "cad" || notas.ocupado()) { this._avisar("Termina la nota, el trazo o la animación antes de abrir la Vitrina."); return; }
      this._salirComparacion(ficha.id);
      abrirVitrina(this.tabs.get(ficha.id));
    });
    // ADR 0045: cómo se imprimiría lo que se ve, capa a capa.
    const impresion = document.createElement("button");
    impresion.type = "button"; impresion.className = "fj-btn fj-riel__impresion"; impresion.textContent = "Simular impresión";
    impresion.title = "Ver cómo se imprime capa a capa, con su tiempo y su material (tecla L)";
    impresion.addEventListener("click", () => {
      if (animation.mode !== "cad" || notas.ocupado()) { this._avisar("Termina la nota, el trazo o la animación antes de simular la impresión."); return; }
      this._salirComparacion(ficha.id);
      simularImpresion(this.tabs.get(ficha.id), { avisar: (texto) => this._avisar(texto) });
    });
    // ADR 0046: agarrar la pieza, tirar y ver cuánto aguanta.
    const prueba = document.createElement("button");
    prueba.type = "button"; prueba.className = "fj-btn fj-riel__prueba"; prueba.textContent = "Poner a prueba";
    prueba.title = "Tirar de la pieza con el ratón y ver cuánto aguanta antes de romperse (tecla T)";
    prueba.addEventListener("click", () => {
      if (animation.mode !== "cad" || notas.ocupado()) { this._avisar("Termina la nota, el trazo o la animación antes de poner la pieza a prueba."); return; }
      this._salirComparacion(ficha.id);
      ponerAPrueba(this.tabs.get(ficha.id), { avisar: (texto) => this._avisar(texto), alGuardar: (id) => this.abrirDocumento?.(id) });
    });
    // ADR 0050: quitar de la pieza lo que no trabaja, con la misma mordaza y la misma mano.
    const aligerar = document.createElement("button");
    aligerar.type = "button"; aligerar.className = "fj-btn fj-riel__aligerar"; aligerar.textContent = "Aligerar";
    aligerar.title = "Quitar el material que no trabaja y quedarse con lo que aguanta (tecla A)";
    aligerar.addEventListener("click", () => {
      if (animation.mode !== "cad" || notas.ocupado()) { this._avisar("Termina la nota, el trazo o la animación antes de aligerar la pieza."); return; }
      this._salirComparacion(ficha.id);
      ponerAPrueba(this.tabs.get(ficha.id), { avisar: (texto) => this._avisar(texto), aligerar: true, alGuardar: (id) => this.abrirDocumento?.(id) });
    });
    // ADR 0062: un mapa entre esta pieza y sus versiones.
    const mezcla = document.createElement("button");
    mezcla.type = "button"; mezcla.className = "fj-btn fj-riel__mezcla"; mezcla.textContent = "Mezclar";
    mezcla.title = "Mezclar versiones: la pieza se transforma bajo tu mano (tecla K)";
    mezcla.addEventListener("click", () => {
      if (animation.mode !== "cad" || notas.ocupado()) { this._avisar("Termina la nota, el trazo o la animación antes de mezclar versiones."); return; }
      this._salirComparacion(ficha.id); mezcla.disabled = true;
      void mezclar(this.tabs.get(ficha.id), { avisar: (texto) => this._avisar(texto), ocupado: () => this.agenteOcupado?.() === true }).finally(() => { mezcla.disabled = false; });
    });
    // ADR 0051: encontrar los ejes y mover el conjunto por contacto.
    const vida = document.createElement("button");
    vida.type = "button"; vida.className = "fj-btn fj-riel__vida"; vida.textContent = "Dar vida";
    vida.title = "Ver cómo se mueve: Forja encuentra los ejes y las piezas se empujan de verdad (tecla D)";
    vida.addEventListener("click", () => {
      if (animation.mode !== "cad" || notas.ocupado()) { this._avisar("Termina la nota, el trazo o la animación antes de dar vida a la pieza."); return; }
      this._salirComparacion(ficha.id);
      darVida(this.tabs.get(ficha.id), { avisar: (texto) => this._avisar(texto), encargar: this.encargar ? (texto) => this.encargar(texto) : null });
    });
    // ADR 0048: recorrer las versiones guardadas sobre la propia pieza.
    const tiempo = document.createElement("button");
    tiempo.type = "button"; tiempo.className = "fj-btn fj-riel__tiempo"; tiempo.textContent = "Viajar en el tiempo";
    tiempo.title = "Ver cómo era la pieza en cada versión y volver a la que quieras (tecla Y)";
    tiempo.addEventListener("click", () => {
      if (animation.mode !== "cad" || notas.ocupado()) { this._avisar("Termina la nota, el trazo o la animación antes de viajar en el tiempo."); return; }
      this._salirComparacion(ficha.id);
      void viajar(this.tabs.get(ficha.id), { avisar: (texto) => this._avisar(texto) });
    });
    // ADR 0052: dibujar sobre la pieza y que Forja termine el trazo; y ver en qué podría convertirse.
    const esbozo = document.createElement("button");
    esbozo.type = "button"; esbozo.className = "fj-btn fj-riel__esbozo"; esbozo.textContent = "Esbozar"; esbozo.setAttribute("aria-pressed", "false");
    esbozo.title = "Dibujar a mano sobre la pieza: Forja termina la forma y la hace (tecla E)";
    esbozo.addEventListener("click", () => {
      const entrada = this.tabs.get(ficha.id);
      if (entrada.esbozo?.activo) { entrada.esbozo.salir(); return; }
      if (animation.mode !== "cad" || notas.ocupado()) { this._avisar("Termina la nota, el trazo o la animación antes de esbozar."); return; }
      this._salirComparacion(ficha.id);
      entrada.esbozo ??= new Esbozo(entrada, { alCambiar: (si) => { esbozo.setAttribute("aria-pressed", String(si)); esbozo.classList.toggle("is-active", si); } });
      entrada.esbozo.entrar();
    });
    const ysi = document.createElement("button");
    ysi.type = "button"; ysi.className = "fj-btn fj-riel__ysi"; ysi.textContent = "¿Y si…?";
    ysi.title = "Ver en qué más podría convertirse esta pieza (tecla Q)";
    ysi.addEventListener("click", () => {
      if (animation.mode !== "cad" || notas.ocupado()) { this._avisar("Termina la nota, el trazo o la animación antes de pedir ideas."); return; }
      this._salirComparacion(ficha.id);
      this.tabs.get(ficha.id).esbozo?.salir();
      void this.alImaginar?.(this.tabs.get(ficha.id));
    });
    toolbar.append(
      grupo("Crear", mando(esbozo, "stroke"), mando(ysi, "spark")),
      grupo("Marcar", mando(btnNota, "pin"), mando(btnPizarra, "sketch", "Dibujar")),
      grupo("Probar", mando(btnEspacio, "phone"), mando(impresion, "layers"), mando(prueba, "force"), mando(aligerar, "lighten"), mando(vida, "gears"), mando(mezcla, "blend"), mando(tiempo, "history"), mando(vitrina, "eye")),
      grupo("Sacar", ...anclasOrca.slice(0, 2).map((a, i) => mando(a, i ? "export" : "orca")), desplegable("Más", "library", [btnCupon, ...anclasOrca.slice(2)])),
    );
    contenedor.append(viewControls);
    const selector = crearSelectorDisposicion(document, nombre => void this.elegirDisposicion(ficha.id, nombre));
    contenedor.append(selector.caja);
    const help = document.createElement("div");
    help.className = "fj-view-help";
    // El cuadro de la rejilla cambia con el tamaño del modelo: se dice cuánto mide.
    const paso = viewer.taller.paso;
    help.textContent = `Cuadro de ${paso >= 1000 ? `${paso / 1000} m` : `${paso} mm`}`;
    const gestos = document.createElement("span");
    gestos.textContent = "Arrastrar: girar · Rueda: acercar · Botón derecho: desplazar";
    help.append(gestos);
    contenedor.append(help);
    const notice = document.createElement("div");
    notice.className = "fj-live-notice";
    notice.textContent = "El modelo cambió; se actualizará al terminar";
    notice.hidden = true;
    contenedor.append(notice);
    // ADR 0044: qué cambió en la última revisión, mientras se enfría.
    const cambio = document.createElement("div");
    cambio.className = "fj-cambio";
    cambio.setAttribute("role", "status");
    cambio.hidden = true;
    const cambioTexto = document.createElement("span");
    const cambioVer = document.createElement("button");
    cambioVer.type = "button"; cambioVer.className = "fj-btn"; cambioVer.textContent = "Ver otra vez";
    cambio.append(cambioTexto, cambioVer);
    contenedor.append(cambio);
    let ocultarCambio;
    const mostrarCambio = () => {
      cambio.hidden = false;
      clearTimeout(ocultarCambio);
      ocultarCambio = setTimeout(() => { cambio.hidden = true; }, 9000);
    };
    viewer.onCambio = (texto, visible) => { cambioTexto.textContent = texto; cambioVer.hidden = !visible; mostrarCambio(); };
    cambioVer.addEventListener("click", () => { viewer.repetirCambio(); mostrarCambio(); });
    // G3: banda del modo Comparar (resumen numérico + volver).
    const banda = document.createElement("div");
    banda.className = "fj-comparar";
    banda.hidden = true;
    contenedor.append(banda);

    // Historial 2.0: divisor arrastrable de la vista antes/después.
    const divisor = document.createElement("div");
    divisor.className = "fj-divisor";
    divisor.hidden = true;
    divisor.tabIndex = 0;
    divisor.setAttribute("role", "slider");
    divisor.setAttribute("aria-label", "Deslizador antes / después");
    divisor.setAttribute("aria-valuemin", "0");
    divisor.setAttribute("aria-valuemax", "100");
    divisor.innerHTML = '<span class="fj-divisor__etq fj-divisor__etq--a"></span><span class="fj-divisor__asa" aria-hidden="true">⟷</span><span class="fj-divisor__etq fj-divisor__etq--b"></span>';
    const moverDivisor = fraccion => {
      const f = Math.min(0.98, Math.max(0.02, fraccion));
      divisor.style.left = `${f * 100}%`;
      divisor.setAttribute("aria-valuenow", String(Math.round(f * 100)));
      viewer.fijarDivision(f);
    };
    divisor._mover = moverDivisor;
    divisor.addEventListener("pointerdown", ev => {
      ev.preventDefault();
      divisor.setPointerCapture(ev.pointerId);
      const mover = e => { const r = contenedor.getBoundingClientRect(); moverDivisor((e.clientX - r.left) / r.width); };
      const soltar = () => { divisor.removeEventListener("pointermove", mover); divisor.removeEventListener("pointerup", soltar); };
      divisor.addEventListener("pointermove", mover);
      divisor.addEventListener("pointerup", soltar);
    });
    divisor.addEventListener("keydown", ev => {
      const actual = Number(divisor.getAttribute("aria-valuenow") || 50) / 100;
      if (ev.key === "ArrowLeft") { ev.preventDefault(); moverDivisor(actual - 0.05); }
      if (ev.key === "ArrowRight") { ev.preventDefault(); moverDivisor(actual + 0.05); }
    });
    contenedor.append(divisor);

    const medidas = new ForjaMedidasControlador({
      docId: ficha.id,
      contenedor: this.panelSeccionMedidas,
      visible: () => this.activeId === ficha.id && !this.panel.hidden && this.panelActivo === "medidas",
    });
    const entry = { fallos: new Map(), cargadores: new Map(), reintentos: new Map(), boton, contenedor, viewer, ficha, notas, historial, ramas, h2, divisor, banda, parametros, ensamble, animation, cubo,
      medidas, selector, disposicion: null, revision, pendingPanels: new Set(), panelLoading: false, localRefresh: false, notice };
    // Controles que la barra de herramientas reutiliza (no se duplican).
    entry.acciones = { nota: btnNota, pizarra: btnPizarra, cupon: btnCupon, explosion, vitrina, impresion, prueba, aligerar, vida, mezcla, tiempo, esbozo, ysi };
    // ADR 0048: con el panel Ensamble abierto, las piezas se mueven con la mano.
    entry.mover = ensamble.mover = new Mover(entry);
    // Acciones del panel Indicaciones: mismos modos que los botones del visor.
    entry.designActions = {
      pointMode: () => { if (notas.modo !== "nota") btnNota.click(); },
      drawMode: () => btnPizarra.click(),
    };
    // Tras deshacer una propuesta (restaurar), recarga la pestaña entera.
    entry.alRestaurar = registro => this._alRestaurar(ficha.id, registro);
    // Indicaciones: «Ver propuesta» usa la misma vista antes/después que el historial.
    entry.compararPropuesta = async (mallaPropuesta, estados, { lineas, alSalir } = {}) => {
      const mallaActual = (await obtenerMallaConRevision(ficha.id)).buffer;
      this._mostrarComparacion(ficha.id, { piezas: estados }, mallaActual, mallaPropuesta, {
        modo: "dividida", etiquetas: ["Ahora", "Propuesta"], titulo: "Ahora → Propuesta", lineas, alSalir,
      });
    };
    entry.salirComparacion = () => this._salirComparacion(ficha.id);
    entry.materiales = {
      materiales: {},
      guardar: async cambios => {
        const respuesta = await guardarMateriales(ficha.id, cambios);
        entry.materiales.aviso = textoAviso(respuesta); // lo muestra el panel de piezas una vez
        this._aplicarMateriales(entry, respuesta.materiales);
      },
    };
    boton.dataset.revision = revision ?? "";
    entry.scheduler = createRefreshScheduler({
      canRun: () => this.activeId === ficha.id && !document.hidden && !entry.localRefresh && !notas.ocupado() && !parametros.ocupado(),
      fetchMesh: async signal => {
        const mesh = await this._bajarMalla(entry, { signal });
        const record = await obtenerDocumento(ficha.id);
        return { ...mesh, ficha: record };
      },
      applyMesh: async result => {
        if (result.ficha.revision && result.revision !== result.ficha.revision) {
          entry.scheduler.notify(result.ficha.revision);
          return false;
        }
        await this._aplicarMalla(ficha.id, result.ficha, result);
      },
      onPending: pending => {
        boton.classList.toggle("is-stale", pending);
        boton.title = pending ? `${entry.ficha.nombre} · actualización pendiente` : entry.ficha.nombre;
        notice.hidden = !(pending && notas.ocupado());
      },
      onError: error => {
        if (String(error.message).startsWith("404")) this.documentoEliminado(ficha.id);
      },
    });
    entry.scheduler.setShown(revision);
    this.tabs.set(ficha.id, entry);
    this._pintarDisposicion(entry);
    // Esenciales: el registro del documento y la malla (ya cargados por quien llama). El resto son
    // paneles secundarios: si uno falla el modelo se abre igual y ese panel muestra «Reintentar».
    await Promise.all([
      this._cargarSecundario(entry, "notas", () => notas.cargarInicial()),
      this._cargarSecundario(entry, "historial", () => historial.cargarInicial()),
      this._cargarSecundario(entry, "ramas", () => ramas.cargarInicial()),
      this._cargarSecundario(entry, "parametros", async () => {
        await parametros.cargarInicial();
        this._pintarLomo();
      }),
      this._cargarSecundario(entry, "ensamble", async () => {
        await ensamble.cargarInicial();
        if (ensamble.fallo) { const fallo = ensamble.fallo; ensamble.fallo = null; throw fallo; }
        animation.setAssembly(ensamble.data, ensamble.revision, entry.revision);
      }),
      this._cargarSecundario(entry, "materiales", async () => {
        const respuesta = await obtenerMateriales(ficha.id);
        this._aplicarMateriales(entry, respuesta.materiales);
      }),
    ]);
    animation.setAssembly(ensamble.data, ensamble.revision, entry.revision);
    this.activar(ficha.id);
    viewer.ajustarVista();
    if (this.sinEntrada !== ficha.id) viewer.forjar(); // la recién dibujada ya se ha visto levantarse
  }

  /** Cómo va la conversación de cada pieza abierta (ADR 0061): `Map documento → { marca }`. */
  marcar(marcas = this.marcas ?? new Map()) {
    this.marcas = marcas;
    for (const [id, t] of this.tabs) {
      const marca = marcas.get(id)?.marca ?? null;
      if (marca) t.boton.dataset.marca = marca; else delete t.boton.dataset.marca;
      t.boton.title = marca ? `${t.ficha.nombre}. Tu agente: ${DICE_MARCA[marca].toLowerCase()}` : t.ficha.nombre;
    }
  }

  activar(docId) {
    const entrada = this.tabs.get(docId);
    if (!entrada) return;
    if (this.activeId !== docId) { this.tabs.get(this.activeId)?.animation.pause(); this.tabs.get(this.activeId)?.mover.soltar(); }

    for (const [id, t] of this.tabs) {
      const activa = id === docId;
      t.boton.classList.toggle("is-active", activa);
      t.boton.setAttribute("aria-selected", String(activa));
      t.boton.tabIndex = activa ? 0 : -1;
      t.contenedor.classList.toggle("is-active", activa);
    }
    this.activeId = docId;
    this.marcar();
    this.vacioEl.hidden = true;
    this.onActivar?.(docId);
    this._pintarLomo();
    // El contenedor pasa de display:none a visible: forzar reajuste y
    // renderizado inmediato (no depender solo del bucle de animación).
    entrada.viewer.resize();
    this._actualizarStatusBar(entrada.ficha);
    if (!this.panel.hidden) this._renderizarPanelPestanaActiva();
    else this._pintarFallos(entrada);
    entrada.scheduler.flush(true);
    this.onEstadoCambio?.();
  }

  /** Callback del panel de historial tras un `restaurar` exitoso: recarga
   * la malla/ficha/notas de la pestaña con el estado ya restaurado. */
  async _alRestaurar(docId, registroActualizado, { conservarVista = false } = {}) {
    const entrada = this.tabs.get(docId);
    if (!entrada) return;
    entrada.localRefresh = true;
    try {
      await entrada.scheduler.cancelAndWait();
      const malla = await this._bajarMalla(entrada);
      if (this.tabs.get(docId) !== entrada) return;
      entrada.ficha = conFormato(registroActualizado, entrada.ficha);
      entrada.boton.querySelector(".fj-tab__nombre").textContent = registroActualizado.nombre;
      entrada.animation.pause();
      entrada.animation.resetPose();
      entrada.viewer.cargarMallaSTL(malla.buffer, { conservarVista });
      this._setRevision(entrada, malla.revision);
      entrada.notas.invalidarCaras();
      await Promise.all([entrada.notas.recargar(), entrada.historial.cargarInicial(), entrada.ramas.cargarInicial().catch(() => {}), entrada.h2.invalidar(), entrada.parametros.cargarInicial(), entrada.ensamble.cargarInicial(), this._cargarMateriales(entrada), this._recargarDisposicion(entrada)]);
      this._pintarLomo();
      entrada.animation.setAssembly(entrada.ensamble.data, entrada.ensamble.revision, entrada.revision);
      if (docId === this.activeId) {
        this._actualizarStatusBar(entrada.ficha);
        this._renderizarPanelPestanaActiva();
      }
    } finally {
      entrada.localRefresh = false;
      entrada.scheduler.flush(true);
      this.onHistorialCambio?.(docId);
    }
  }

  /** Recarga la pestaña tras deshacer, rehacer o aplicar un cambio desde la barra (24a2,
   * ADR 0047): `registro` es la respuesta del servidor. La cámara no se mueve: quien
   * trabaja sobre un sitio de la pieza lo sigue teniendo delante. */
  recargarTrasRevision(docId, registro) {
    return this._alRestaurar(docId, registro, { conservarVista: true });
  }

  /** Tras crear o cambiar una marca: refresca Indicaciones si está a la vista. */
  _refrescarIndicaciones(docId) {
    const entry = this.tabs.get(docId);
    if (!entry || this.activeId !== docId || this.panel.hidden || this.panelActivo !== "design") return;
    refreshDesign(entry);
  }

  /** Callback del panel de parámetros tras un re-cálculo exitoso: nueva
   * malla (sin re-encuadrar la cámara), ficha, notas re-resueltas e
   * historial. Devuelve los ms que tardó bajar la malla. */
  async _alCambiarParametros(docId, registroActualizado) {
    const entrada = this.tabs.get(docId);
    if (!entrada) return 0;
    const inicio = performance.now();
    entrada.localRefresh = true;
    try {
      await entrada.scheduler.cancelAndWait();
      const malla = await this._bajarMalla(entrada);
      if (this.tabs.get(docId) !== entrada) return 0;
      entrada.animation.pause();
      entrada.animation.resetPose();
      entrada.viewer.cargarMallaSTL(malla.buffer, { conservarVista: true });
      this._setRevision(entrada, malla.revision);
      entrada.notas.invalidarCaras();
      const msMalla = performance.now() - inicio;
      entrada.ficha = conFormato(registroActualizado, entrada.ficha);
      await Promise.all([entrada.notas.recargar(), entrada.historial.cargarInicial(), entrada.ramas.cargarInicial().catch(() => {}), entrada.h2.invalidar(), entrada.ensamble.cargarInicial(), this._cargarMateriales(entrada), this._recargarDisposicion(entrada)]);
      entrada.animation.setAssembly(entrada.ensamble.data, entrada.ensamble.revision, entrada.revision);
      if (docId === this.activeId) {
        this._actualizarStatusBar(entrada.ficha);
        if (!this.panel.hidden && this.panelActivo !== "parametros") this._renderizarPanelPestanaActiva();
      }
      return msMalla;
    } finally {
      entrada.localRefresh = false;
      entrada.scheduler.flush(true);
    }
  }

  _avisar(texto) {
    const feedback = document.getElementById("fj-feedback");
    feedback.hidden = false;
    feedback.classList.remove("is-error");
    feedback.classList.add("is-aviso");
    feedback.textContent = texto;
  }

  /** Malla de lo que la pestaña está mostrando. Si esa disposición ya no existe
   * (un deshacer, otro script), vuelve a la principal. */
  async _bajarMalla(entry, opciones = {}) {
    try {
      return await obtenerMallaConRevision(entry.ficha.id, { ...opciones, disposicion: entry.disposicion });
    } catch (error) {
      if (!entry.disposicion || error.status !== 404) throw error;
      entry.disposicion = null;
      return obtenerMallaConRevision(entry.ficha.id, opciones);
    }
  }

  async _recargarDisposicion(entry) {
    const { disposiciones, aviso_disposiciones } = await obtenerDocumento(entry.ficha.id);
    entry.ficha = { ...entry.ficha, disposiciones, aviso_disposiciones };
    this._pintarDisposicion(entry);
  }

  _pintarDisposicion(entry, ocupado = false) {
    const soloVista = Boolean(entry.disposicion);
    entry.viewer.setSoloVista(soloVista);
    for (const boton of [entry.acciones.nota, entry.acciones.pizarra]) boton.disabled = soloVista;
    entry.selector.actualizar(entry.ficha, entry.disposicion, ocupado);
    if (entry.ficha.id === this.activeId) this._actualizarStatusBar(entry.ficha);
  }

  /** Cambia entre las disposiciones del documento (ADR 0043). No toca nada guardado. */
  async elegirDisposicion(docId, nombre) {
    const entry = this.tabs.get(docId);
    const informe = entry?.ficha.disposiciones;
    if (!informe || entry.localRefresh) return;
    const elegida = nombre === informe.principal ? null : nombre;
    if (elegida === entry.disposicion) return;
    if (entry.notas.ocupado() || entry.animation.mode !== "cad") {
      this._avisar("Termina la nota, el trazo o la animación antes de cambiar de disposición.");
      return;
    }
    const previa = entry.disposicion;
    entry.localRefresh = true;
    entry.notas.modo = null;
    entry.contenedor.querySelectorAll(".fj-viewport__toolbar .is-active").forEach(b => b.classList.remove("is-active"));
    this._salirComparacion(docId);
    entry.disposicion = elegida;
    entry.selector.actualizar(entry.ficha, elegida, true);
    try {
      await entry.scheduler.cancelAndWait();
      const malla = await this._bajarMalla(entry);
      if (this.tabs.get(docId) !== entry) return;
      entry.viewer.cargarMallaSTL(malla.buffer, { conservarVista: true, resaltar: false });
      entry.viewer.ajustarVista();
      if (malla.revision !== entry.revision) entry.scheduler.notify(malla.revision);
    } catch (error) {
      entry.disposicion = previa;
      this._avisar(`No se pudo cambiar de disposición: ${mensajeFallo(error)}`);
    } finally {
      entry.localRefresh = false;
      this._pintarDisposicion(entry);
      entry.scheduler.flush(true);
    }
  }

  /** G3: modo Comparar sobre el visor de la pestaña. */
  _mostrarComparacion(docId, resumen, mallaA, mallaB, opciones = {}) {
    const entry = this.tabs.get(docId);
    if (!entry) return;
    entry.animation.setMode("cad");
    const dividida = opciones.modo === "dividida";
    const [etqA, etqB] = opciones.etiquetas ?? [resumen.a.sha_corto.slice(0, 7), resumen.b.sha_corto.slice(0, 7)];
    entry.alSalirComparacion = opciones.alSalir ?? null;
    if (dividida) {
      entry.viewer.mostrarComparacionDividida(mallaA, mallaB, resumen.piezas);
      entry.divisor.querySelector(".fj-divisor__etq--a").textContent = `◀ ${etqA}`;
      entry.divisor.querySelector(".fj-divisor__etq--b").textContent = `${etqB} ▶`;
      entry.divisor.hidden = false;
      entry.divisor._mover(0.5);
    } else {
      entry.viewer.mostrarComparacion(mallaA, mallaB, resumen.piezas);
      entry.divisor.hidden = true;
    }
    entry.banda.textContent = "";
    entry.banda.classList.toggle("is-dividida", dividida);
    const titulo = document.createElement("strong");
    titulo.textContent = opciones.titulo ?? `Comparar ${resumen.a.sha_corto.slice(0, 7)} → ${resumen.b.sha_corto.slice(0, 7)}`;
    const modos = document.createElement("div");
    modos.className = "fj-comparar__modos";
    modos.setAttribute("role", "group");
    modos.setAttribute("aria-label", "Modo de comparación");
    for (const [modo, texto] of [["dividida", "Dividida"], ["superpuesta", "Superpuesta"]]) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "fj-btn fj-btn--ghost"; b.textContent = texto;
      b.setAttribute("aria-pressed", String((modo === "dividida") === dividida));
      b.addEventListener("click", () => this._mostrarComparacion(docId, resumen, mallaA, mallaB, { ...opciones, modo }));
      modos.append(b);
    }
    const leyenda = document.createElement("div");
    leyenda.className = "fj-comparar__leyenda";
    leyenda.textContent = dividida ? "Arrastra el divisor · verde: añadida · rojo: quitada · ámbar: cambiada · gris: igual" : "verde: añadida · rojo: quitada · ámbar: cambiada · gris: igual";
    const lista = document.createElement("ul");
    for (const linea of opciones.lineas ?? textoResumen(resumen)) {
      const li = document.createElement("li"); li.textContent = linea; lista.appendChild(li);
    }
    const volver = document.createElement("button");
    volver.type = "button"; volver.className = "fj-btn"; volver.textContent = "Volver";
    volver.addEventListener("click", () => this._salirComparacion(docId));
    entry.banda.append(titulo, modos, leyenda, lista, volver);
    entry.banda.hidden = false;
  }

  _salirComparacion(docId) {
    const entry = this.tabs.get(docId);
    if (!entry) return;
    entry.viewer.salirComparacion();
    entry.banda.hidden = true;
    entry.divisor.hidden = true;
    entry.ramas.comparando = null;
    const alSalir = entry.alSalirComparacion;
    entry.alSalirComparacion = null;
    alSalir?.();
  }

  /** fdm-D: materiales por pieza (colores en el visor + panel Piezas).
   * Un fallo de red deja los anteriores: nunca rompe la pestaña. */
  async _cargarMateriales(entry) {
    try {
      const respuesta = await obtenerMateriales(entry.ficha.id);
      this._aplicarMateriales(entry, respuesta.materiales);
      entry.fallos.delete("materiales");
    } catch (error) {
      // No se traga: el panel Piezas lo marca con «Reintentar» hasta que cargue.
      entry.fallos.set("materiales", { error, reintentando: false });
      entry.cargadores.set("materiales", async () => this._aplicarMateriales(entry, (await obtenerMateriales(entry.ficha.id)).materiales));
    }
  }

  _aplicarMateriales(entry, materiales) {
    if (this.tabs.get(entry.ficha.id) !== entry) return;
    entry.materiales.materiales = materiales ?? {};
    entry.viewer.setPieceColors(coloresDePiezas(entry.materiales.materiales));
    if (this.activeId === entry.ficha.id && !this.panel.hidden && this.panelActivo === "piezas") {
      renderPiecesPanel(entry.viewer, entry.ficha.nombre, entry.materiales);
    }
  }

  _setRevision(entry, revision) {
    entry.revision = revision;
    entry.boton.dataset.revision = revision ?? "";
    entry.scheduler.setShown(revision);
  }

  async _aplicarMalla(docId, ficha, mesh) {
    const entry = this.tabs.get(docId);
    if (!entry) return;
    this._salirComparacion(docId);
    entry.animation.pause();
    entry.animation.resetPose();
    entry.viewer.cargarMallaSTL(mesh.buffer, { conservarVista: true });
    entry.notas.invalidarCaras();
    entry.ficha = conFormato(ficha, entry.ficha);
    this._setRevision(entry, mesh.revision);
    this._pintarDisposicion(entry);
    await Promise.all([entry.notas.recargar(), entry.historial.cargarInicial(), entry.ramas.cargarInicial().catch(() => {}), entry.h2.invalidar(), entry.ensamble.cargarInicial(), this._cargarMateriales(entry)]);
    entry.animation.setAssembly(entry.ensamble.data, entry.ensamble.revision, entry.revision);
    if (!entry.parametros.ocupado()) await entry.parametros.cargarInicial();
    if (this.tabs.get(docId) !== entry) return;
    this._pintarLomo();
    if (this.activeId === docId) {
      this._actualizarStatusBar(entry.ficha);
      if (!this.panel.hidden && !(this.panelActivo === "parametros" && entry.parametros.ocupado())) this._renderizarPanelPestanaActiva();
    }
  }

  /** Un script de `docId` se está construyendo: el panel Medidas muestra sus cifras en gris. */
  medidasConstruyendo(docId) {
    this.tabs.get(docId)?.medidas.marcarConstruyendo();
  }

  aplicarCambioExterno(docId, cambios = [], revision = null) {
    const entry = this.tabs.get(docId);
    if (!entry) return;
    entry.medidas.nuevaRevision(revision);
    if (cambios.includes("geometria") && (!revision || revision !== entry.revision)) {
      entry.scheduler.notify(revision);
    }
    for (const tag of cambios) if (tag !== "geometria") entry.pendingPanels.add(tag);
    if (cambios.includes("historial") || cambios.includes("geometria")) this.onHistorialCambio?.(docId);
    void this._actualizarPaneles(docId);
  }

  async _actualizarPaneles(docId) {
    const entry = this.tabs.get(docId);
    if (!entry || entry.panelLoading || entry.pendingPanels.size === 0) return;
    const tasks = [];
    for (const tag of [...entry.pendingPanels]) {
      if ((tag === "notas" && entry.notas.ocupado()) || (tag === "parametros" && entry.parametros.ocupado())) continue;
      entry.pendingPanels.delete(tag);
      if (tag === "notas") tasks.push(entry.notas.recargar());
      if (tag === "historial") tasks.push(entry.historial.cargarInicial(), entry.ramas.cargarInicial().catch(() => {}), entry.h2.invalidar());
      if (tag === "ensamble") tasks.push(entry.ensamble.cargarInicial().then(() => {
        if (this.tabs.get(docId) === entry) entry.animation.setAssembly(entry.ensamble.data, entry.ensamble.revision, entry.revision);
      }));
      if (tag === "ramas") tasks.push(entry.ramas.cargarInicial(), entry.h2.invalidar());
      if (tag === "parametros") tasks.push(entry.parametros.cargarInicial());
      if (tag === "design" && this.activeId === docId && this.panelActivo === "design") renderDesign(entry, this.panelSeccionDesign);
      if (tag === "materiales") tasks.push(this._cargarMateriales(entry));
    }
    if (!tasks.length) return;
    entry.panelLoading = true;
    await Promise.allSettled(tasks);
    entry.panelLoading = false;
    if (this.activeId === docId && !this.panel.hidden && this.tabs.get(docId) === entry &&
        !(this.panelActivo === "parametros" && entry.parametros.ocupado())) this._renderizarPanelPestanaActiva();
    if (entry.pendingPanels.size) void this._actualizarPaneles(docId);
  }

  reconciliar(documentos) {
    const known = new Map(documentos.filter(doc => doc && typeof doc.id === "string").map(doc => [doc.id, doc.revision]));
    for (const [id, entry] of this.tabs) {
      if (!known.has(id)) this.documentoEliminado(id);
      else this.aplicarCambioExterno(id,
        known.get(id) === entry.revision ? ["notas", "historial", "parametros", "ensamble", "materiales", "ramas"]
          : ["geometria", "notas", "historial", "parametros", "ensamble", "materiales", "ramas"], known.get(id));
    }
  }

  documentoEliminado(docId) {
    const name = this.tabs.get(docId)?.ficha.nombre;
    if (!name) return;
    this.cerrar(docId);
    const feedback = document.getElementById("fj-feedback");
    feedback.hidden = false;
    feedback.textContent = `El documento «${name}» fue eliminado.`;
  }

  reanudarPendientes() {
    for (const [id, entry] of this.tabs) {
      entry.notice.hidden = !(entry.scheduler.pending && entry.notas.ocupado());
      entry.scheduler.flush();
      void this._actualizarPaneles(id);
    }
  }

  depurar() {
    return [...this.tabs].map(([id, entry]) => ({ id, revision: entry.revision,
      camara: entry.viewer.camera.position.toArray(), objetivo: entry.viewer.controls.target.toArray(),
      seleccion: entry.viewer.selectedPiece, pendiente: entry.scheduler.pending }));
  }

  cerrar(docId) {
    const entrada = this.tabs.get(docId);
    if (!entrada) return;
    const hadFocus = entrada.boton.contains(document.activeElement);

    cerrarEscenario(entrada.viewer);
    entrada.scheduler.dispose();
    for (const temporizador of entrada.reintentos.values()) clearTimeout(temporizador);

    entrada.notas.destruir();
    entrada.parametros.destruir();
    entrada.animation.dispose();
    entrada.cubo.dispose();
    entrada.mover.dispose();
    entrada.esbozo?.dispose();
    entrada.adivino?.dispose();
    entrada.viewer.dispose();
    entrada.contenedor.remove();
    entrada.boton.remove();
    disposeDesign(docId);
    this.tabs.delete(docId);
    this.onEstadoCambio?.();
    if (hadFocus && this.activeId !== docId) this.tabs.get(this.activeId)?.boton.focus();

    if (this.activeId === docId) {
      this.activeId = null;
      const restante = this.tabs.keys().next().value;
      if (restante !== undefined) {
        this.activar(restante);
        if (hadFocus) this.tabs.get(restante).boton.focus();
      } else {
        this.vacioEl.hidden = false;
        this.panel.hidden = true;
        this._pintarLomo();
        this._actualizarStatusBar(null);
        if (hadFocus) document.getElementById("fj-empty-open").focus();
        this.onVacio?.();
      }
    }
  }

  _actualizarStatusBar(ficha) {
    const s = this.statusEls;
    s.barra.classList.toggle("is-vacia", !ficha);
    if (!ficha) { s.nombre.textContent = ""; return; }
    const entrada = this.tabs.get(ficha.id);
    ficha = fichaEnDisposicion(ficha, entrada?.disposicion);
    s.nombre.textContent = tituloDe(ficha.nombre);
    s.nombre.title = ficha.nombre;
    s.bbox.textContent = textoMedidas(ficha.bbox);
    const peso = textoMaterial(ficha.volumen);
    s.volumen.textContent = peso ?? "Malla abierta: sin volumen fiable";
    s.volumen.title = Number.isFinite(ficha.volumen) ? `${ficha.volumen.toLocaleString("es", { maximumFractionDigits: 2 })} mm³. El peso es el de la pieza maciza; con relleno pesará menos` : "";
    s.solidos.textContent = ficha.solidos === 1 ? "1 pieza" : `${ficha.solidos} piezas`;
    s.valido.textContent = ficha.valido ? "Geometría sana" : "Geometría con fallos";
    s.valido.className = `fj-status__salud ${ficha.valido ? "is-sana" : "is-rota"}`;
    const al = parecido(ficha.bbox);
    s.comparar.replaceChildren(...[["", "Comparar tamaño"], ...[al, ...CONOCIDOS.filter((c) => c !== al)].map((c) => [c.id, `Junto a ${c.nombre}`])].map(([valor, texto]) => {
      const o = document.createElement("option"); o.value = valor; o.textContent = texto; return o;
    }));
    s.comparar.value = entrada?.viewer.alLado?.userData.id ?? "";
  }
}
