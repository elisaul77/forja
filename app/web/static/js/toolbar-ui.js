// Forja — barra de herramientas (fase 24a): cinta con pestañas, bloque Claude
// fijo a la derecha, tooltips propios, paleta de comandos (Ctrl+K) y hoja de
// atajos (?). Todo sale de ACCIONES (toolbar-actions.js) y la lógica de
// toolbar.js. Los textos se escriben solo con textContent.
import { costumbres } from "./costumbres.js?v=20261208";
import { abrirDialogoEspacio } from "./ar-qr.js?v=20261208";
import { dejarEncargo } from "./agente.js?v=20261208";
import { PESTANAS, ACCIONES } from "./toolbar-actions.js?v=20261208";
import {
  estadoAccion, tooltipLineas, filtrarPaleta, claveDesdeEvento, debeIgnorarAtajo, buscarPorAtajo,
  repartirGrupos, visibleEnCinta, pestanasConBotones, pistaDePestana,
} from "./toolbar.js?v=20261208";
import { buildDescargaUrl, buildDescargaPlanoUrl, buildOrcaLink, slugDescarga, AVISO_ORCA } from "./orca.js?v=20261208";
import { obtenerEstadoDeshacer, deshacerDocumento, rehacerDocumento, esCancelacion, textoAviso, textoFallo } from "./api.js?v=20261208";
import { abrirRasgo } from "./features.js?v=20261208";
import { prepararOperacion, pedirCambioPieza } from "./design.js?v=20261208";

const NS = "http://www.w3.org/2000/svg";
const SPRITE = "/static/icons/forja-icons.svg?v=20261208";
const RETRASO_TOOLTIP_MS = 350;
// Reserva del botón «más» al repartir la fila (igual que su min-width en forja-toolbar.css).
const ANCHO_MAS_PX = 64;
// Sin layout (DOM de pruebas) no hay medida: se toma 0 y todo cabe. En un navegador
// offsetWidth y clientWidth son siempre números finitos.
const medirEn = (elemento, propiedad) => (Number.isFinite(elemento[propiedad]) ? elemento[propiedad] : 0);

// Cliente del cursor de deshacer (24a2). Inyectable en las pruebas.
const API_HISTORIA = { obtenerEstadoDeshacer, deshacerDocumento, rehacerDocumento };

/**
 * Monta la barra sobre #fj-cinta. `tabs` es el TabManager de app.js.
 * Devuelve { actualizar, ejecutar } para quien necesite refrescarla o lanzar una acción.
 */
export function montarBarraHerramientas({ tabs, documento = document, api = API_HISTORIA }) {
  const cinta = documento.getElementById("fj-cinta");
  if (!cinta) throw new Error("falta el contenedor #fj-cinta de la barra de herramientas");
  const feedback = documento.getElementById("fj-feedback");
  const app = documento.querySelector(".fj-app");
  const origen = window.location.origin;

  let pestanaActiva = "vista";
  let desarmarCara = null;
  let visorArmado = null;
  let temporizadorTooltip = null;
  // Cinta de una fila: pestaña activa, grupos que no caben y estado del menú «más».
  let entradasGrupos = [];
  let masAbierto = false;
  // Cinta viva (ADR 0047): se entera de cada redibujo y pone su pestaña la primera.
  let viva = null;
  // ADR 0057: la barra del teléfono enseña lo mismo con otros botones.
  const oyentes = new Set();

  // ---------------- Estado y avisos ----------------
  const entradaActiva = () => tabs.tabs.get(tabs.activeId) ?? null;
  const requerirEntrada = () => {
    const entrada = entradaActiva();
    if (!entrada) throw new Error("no hay un documento abierto");
    return entrada;
  };
  // Cursor de deshacer por documento (24a2, ADR-0022): sale del GET y se vuelve a
  // leer tras cada cambio de revisión. Un fallo de lectura queda como { error }.
  const cursores = new Map();
  let movimientoEnCurso = false;

  async function refrescarCursor(docId) {
    if (!docId) return;
    try {
      cursores.set(docId, await api.obtenerEstadoDeshacer(docId));
    } catch (error) {
      cursores.set(docId, { error: textoFallo(`No se pudo leer el historial`, error) });
    }
    renderizar();
  }

  const estadoActual = () => {
    const entrada = entradaActiva();
    return {
      documento: entrada ? { formato: entrada.ficha.formato } : null,
      seleccion: entrada?.viewer.selectedPiece ?? null,
      historia: entrada ? cursores.get(entrada.ficha.id) ?? null : null,
    };
  };

  function mostrar(texto, esError = false) {
    if (!feedback) return;
    feedback.hidden = false;
    // `esError`: true = fallo; "aviso" = neutro (operación sin efecto o cancelada); false = éxito.
    feedback.classList.toggle("is-error", esError === true);
    feedback.classList.toggle("is-aviso", esError === "aviso");
    feedback.textContent = texto;
  }

  function abrirEnlace(url, nombreArchivo = null) {
    const enlace = documento.createElement("a");
    enlace.href = url;
    enlace.rel = "noopener";
    if (nombreArchivo) enlace.download = nombreArchivo;
    enlace.click();
  }

  // ---------------- Selección de cara («Mirar de frente») ----------------
  function armarCara(fn) {
    const visor = requerirEntrada().viewer;
    desarmarPick();
    const lienzo = visor.renderer.domElement;
    const alSoltar = (evento) => {
      if (evento.button !== 0) return;
      // Si el documento ya no está en primer plano, el picking no le pertenece.
      if (entradaActiva()?.viewer !== visor) {
        desarmarPick();
        return;
      }
      const golpe = visor.raycastearMalla(evento.clientX, evento.clientY);
      if (!golpe) {
        mostrar("Ahí no hay ninguna cara. Toca el modelo, o pulsa Esc para dejarlo.");
        return;
      }
      desarmarPick();
      fn(golpe);
    };
    lienzo.addEventListener("pointerup", alSoltar);
    visorArmado = visor;
    desarmarCara = () => {
      lienzo.removeEventListener("pointerup", alSoltar);
      visorArmado = null;
    };
    mostrar("Toca una cara del modelo para mirarla de frente. Esc cancela.");
  }

  function desarmarPick() {
    if (desarmarCara) {
      desarmarCara();
      desarmarCara = null;
    }
  }

  // Cambiar de pestaña o cerrar el documento desarma el picking del visor anterior.
  function sincronizarPick() {
    if (visorArmado && visorArmado !== entradaActiva()?.viewer) desarmarPick();
  }

  // Única fuente del estado del visor: los botones de la cinta y los de la barra
  // del visor (Cuadrícula, Malla) y los indicadores de notas/pizarra se leen de aquí.
  function sincronizarVisor() {
    const entrada = entradaActiva();
    if (!entrada) return;
    const visor = entrada.viewer;
    for (const control of entrada.contenedor?.querySelectorAll("button") ?? []) {
      const etiqueta = control.getAttribute("aria-label");
      if (etiqueta === "Cuadrícula") control.setAttribute("aria-pressed", String(Boolean(visor.grid?.visible)));
      else if (etiqueta === "Malla") control.setAttribute("aria-pressed", String(Boolean(visor.wireframe)));
    }
    const modo = entrada.notas?.modo ?? null;
    entrada.acciones?.nota?.classList.toggle("is-active", modo === "nota");
    entrada.acciones?.pizarra?.classList.toggle("is-active", String(modo ?? "").startsWith("pizarra"));
  }

  // Deshacer o rehacer un paso. La cabeza que se envía es la del último cursor leído:
  // si el historial cambió por debajo, el servidor responde 409 y se vuelve a leer.
  async function moverHistoria(accion) {
    const entrada = requerirEntrada();
    const docId = entrada.ficha.id;
    const cursor = cursores.get(docId);
    if (!cursor || cursor.error) throw new Error("el historial todavía no está disponible");
    if (movimientoEnCurso) {
      mostrar("Espera a que termine el deshacer o rehacer anterior.");
      return;
    }
    movimientoEnCurso = true;
    try {
      const llamar = accion === "deshacer" ? api.deshacerDocumento : api.rehacerDocumento;
      const registro = await llamar(docId, cursor.cabeza);
      await tabs.recargarTrasRevision(docId, registro);
      const aviso = textoAviso(registro);
      if (aviso) mostrar(aviso, "aviso");
      else mostrar(accion === "deshacer"
        ? "Revisión anterior restaurada. El historial no se borra: se añadió una revisión nueva."
        : "Revisión rehecha.");
    } catch (error) {
      if (esCancelacion(error)) mostrar(error.message, "aviso");
      else if (error.status === 409) mostrar(error.detalle, true);
      else mostrar(`No se pudo ${accion}: ${error.detalle ?? error.message}`, true);
    } finally {
      movimientoEnCurso = false;
      await refrescarCursor(docId);
    }
  }

  // ---------------- Contexto de las acciones ----------------
  const contexto = {
    deshacer: () => moverHistoria("deshacer"),
    rehacer: () => moverHistoria("rehacer"),
    visor: () => requerirEntrada().viewer,
    entrada: () => entradaActiva(),
    // ADR 0052: sobre la pieza abierta, o en la hoja en blanco si no hay ninguna delante.
    esbozar() {
      const entrada = app?.classList.contains("fj-app--almacen") ? null : entradaActiva();
      if (entrada) entrada.acciones.esbozo.click(); else tabs.piezaNueva();
    },
    piezaNueva: () => tabs.piezaNueva(),
    aMedida: () => tabs.aMedida(),
    pedirDiseno: (o) => tabs.pedirDiseno(o),
    paraEsta: () => { const e = requerirEntrada(); return tabs.pedirDiseno({ para: "objeto", objeto: { id: tabs.activeId, nombre: e.ficha.nombre } }); },
    hablar: () => tabs.hablar(),
    probarmela: () => { requerirEntrada(); return tabs.aMedida(tabs.activeId); },
    alternarAdivino() {
      const activo = costumbres.alternar();
      if (!activo) for (const e of tabs.tabs.values()) e.adivino?.quitar();
      mostrar(activo ? "Forja propone el siguiente paso después de cada cambio." : "Forja ya no propone el siguiente paso.");
    },
    pieza: () => entradaActiva()?.viewer.selectedPiece ?? null,
    // Fase 24d (ADR-0029): formulario de un rasgo; crea un candidato, nunca cambia la geometría.
    rasgo(tipo) {
      const entrada = requerirEntrada();
      return abrirRasgo({
        documentoId: entrada.ficha.id,
        tipo,
        piezaInicial: entrada.viewer.selectedPiece ?? null,
        mostrar,
        panel: (seccion) => tabs.abrirPanel(seccion),
      });
    },
    enfoqueActivo: () => Boolean(app?.classList.contains("fj-app--enfoque")),
    clic(id) {
      const control = documento.getElementById(id);
      if (!control) throw new Error(`no existe el control ${id}`);
      control.click();
    },
    panel(seccion) {
      requerirEntrada();
      tabs.abrirPanel(seccion);
    },
    // F23a (ADR-0023): abre Parámetros y lleva el foco a «Cotas del plano». Sin
    // PARAMETROS la sección no se dibuja: se dice por qué en la franja de estado.
    cotas() {
      requerirEntrada();
      tabs.abrirPanel("parametros");
      const seccion = documento.querySelector("#fj-panel-parametros .fj-cotas");
      if (!seccion) {
        mostrar("Este documento no declara PARAMETROS: sus cotas no se pueden editar desde aquí.", false);
        return;
      }
      seccion.tabIndex = -1;
      seccion.scrollIntoView?.({ block: "nearest" });
      seccion.focus();
    },
    mostrar,
    exportar(ext) {
      const { ficha } = requerirEntrada();
      const url = buildDescargaUrl(origen, ficha.id, ficha.nombre, ext);
      if (!url) throw new Error(`formato de exportación no disponible: ${ext}`);
      abrirEnlace(url);
    },
    plano(ext) {
      const { ficha } = requerirEntrada();
      const url = buildDescargaPlanoUrl(origen, ficha.id, ficha.nombre, ext);
      if (!url) throw new Error(`formato de plano no disponible: ${ext}`);
      abrirEnlace(url);
    },
    orca() {
      const { ficha } = requerirEntrada();
      const enlace = buildOrcaLink(origen, ficha.id, ficha.nombre, "3mf");
      if (!enlace) throw new Error("no se pudo construir el enlace de OrcaSlicer");
      abrirEnlace(enlace);
      mostrar(AVISO_ORCA);
    },
    // Páginas propias del documento activo (manual de montaje, repetición…), en pestaña nueva.
    pagina(nombre) {
      const { ficha } = requerirEntrada();
      if (!/^[a-z]+$/.test(nombre) || !/^[A-Za-z0-9_-]+$/.test(ficha.id)) throw new Error("página no disponible");
      const enlace = documento.createElement("a");
      enlace.href = `/static/${nombre}.html?doc=${ficha.id}`;
      enlace.target = "_blank";
      enlace.rel = "noopener";
      enlace.click();
    },
    // QR para ver la pieza a escala real con el teléfono (realidad aumentada).
    espacio() {
      const { ficha } = requerirEntrada();
      abrirDialogoEspacio(documento, ficha);
    },
    captura() {
      const { ficha, viewer } = requerirEntrada();
      abrirEnlace(viewer.capturar(), `${slugDescarga(ficha.nombre)}-vista.png`);
    },
    propiedades() {
      const { ficha } = requerirEntrada();
      const volumen = Number(ficha.volumen).toLocaleString("es", { maximumFractionDigits: 2 });
      mostrar(`${ficha.nombre}: ${volumen} mm³ · ${ficha.solidos} sólido(s).`);
    },
    enfoque() {
      app?.classList.toggle("fj-app--enfoque");
    },
    // 24b (ADR-0026): Indicaciones > «Preparar una alternativa manual» ajustada al tipo.
    operacion(preset) {
      const entrada = requerirEntrada();
      tabs.abrirPanel("design");
      prepararOperacion(entrada, preset);
      mostrar("Revisa los valores en Indicaciones > Preparar una alternativa manual. Nada cambia hasta aplicar el candidato.");
    },
    // 24b: indicación ligada a la pieza seleccionada.
    pedirCambio() {
      const entrada = requerirEntrada();
      tabs.abrirPanel("design");
      pedirCambioPieza(entrada, entrada.viewer.selectedPiece);
      mostrar("Describe el cambio en Indicaciones; quedará ligado a la pieza seleccionada.");
    },
    // Encargo ya redactado para el agente: una indicación más, que él recoge
    // con `esperar_indicacion` (o cuando se le pida revisar Forja).
    async encargo(texto, lugar = null) {
      const entrada = requerirEntrada();
      await dejarEncargo(entrada.ficha.id, texto, lugar);
      tabs.abrirPanel("design");
      mostrar("Encargo guardado en Indicaciones. Claude lo recoge si está a la escucha, o cuando le pidas revisar Forja.");
    },
    elegirCara: (fn) => armarCara(fn),
    // Cancela por el estado de la pestaña: picking, modo de nota y de pizarra, y selección.
    cancelar() {
      desarmarPick();
      const entrada = entradaActiva();
      if (!entrada) return;
      entrada.notas?.cancelarModos();
      entrada.viewer.selectPiece(null);
    },
  };

  function ejecutarAccion(accion) {
    const { habilitada, motivo } = estadoAccion(accion, estadoActual());
    if (!habilitada) {
      mostrar(motivo);
      return;
    }
    const fallo = (error) => mostrar(`No se pudo ejecutar «${accion.etiqueta}»: ${error.message}`, true);
    try {
      const resultado = accion.ejecutar(contexto);
      if (resultado && typeof resultado.then === "function") {
        resultado.catch(fallo).finally(() => renderizar());
        return;
      }
    } catch (error) {
      fallo(error);
    }
    renderizar();
  }

  // ---------------- Tooltips propios ----------------
  const tooltip = documento.createElement("div");
  tooltip.id = "fj-tooltip";
  tooltip.className = "fj-tooltip";
  tooltip.setAttribute("role", "tooltip");
  tooltip.hidden = true;
  documento.body.append(tooltip);

  function mostrarTooltip(boton, accion) {
    clearTimeout(temporizadorTooltip);
    const estado = estadoActual();
    const { habilitada } = estadoAccion(accion, estado);
    const lineas = tooltipLineas(accion, estado);
    tooltip.replaceChildren();
    lineas.forEach((texto, indice) => {
      const linea = documento.createElement("div");
      const esMotivo = !habilitada && indice === lineas.length - 1;
      linea.className = indice === 0 ? "fj-tooltip__titulo" : esMotivo ? "fj-tooltip__motivo" : "fj-tooltip__texto";
      linea.textContent = texto;
      tooltip.append(linea);
    });
    const rect = boton.getBoundingClientRect();
    tooltip.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 300))}px`;
    tooltip.style.top = `${rect.bottom + 6}px`;
    tooltip.hidden = false;
  }

  function programarTooltip(boton, accion) {
    clearTimeout(temporizadorTooltip);
    temporizadorTooltip = setTimeout(() => mostrarTooltip(boton, accion), RETRASO_TOOLTIP_MS);
  }

  function ocultarTooltip() {
    clearTimeout(temporizadorTooltip);
    tooltip.hidden = true;
  }

  // ---------------- Cinta ----------------
  function crearIcono(nombre) {
    const svg = documento.createElementNS(NS, "svg");
    svg.setAttribute("class", "fj-cinta__icono");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const uso = documento.createElementNS(NS, "use");
    uso.setAttribute("href", `${SPRITE}#i-${nombre}`);
    svg.append(uso);
    return svg;
  }

  function crearBoton(accion, estado, { ia = false } = {}) {
    const boton = documento.createElement("button");
    boton.type = "button";
    boton.className = `fj-cinta__boton${ia ? " fj-cinta__boton--ia" : ""}`;
    boton.dataset.accion = accion.id;
    const { habilitada } = estadoAccion(accion, estado);
    boton.classList.toggle("is-disabled", !habilitada);
    boton.setAttribute("aria-disabled", String(!habilitada));
    if (accion.activo && entradaActiva()) {
      const activa = Boolean(accion.activo(contexto));
      boton.setAttribute("aria-pressed", String(activa));
      boton.classList.toggle("is-on", activa);
    }
    const texto = documento.createElement("span");
    texto.className = "fj-cinta__texto";
    texto.textContent = ia ? accion.etiquetaCorta ?? accion.etiqueta : accion.etiqueta;
    if (texto.textContent !== accion.etiqueta) boton.setAttribute("aria-label", accion.etiqueta);
    boton.append(crearIcono(accion.icono), texto);
    boton.setAttribute("aria-describedby", "fj-tooltip");
    boton.addEventListener("click", () => ejecutarAccion(accion));
    boton.addEventListener("pointerenter", () => programarTooltip(boton, accion));
    boton.addEventListener("pointerleave", ocultarTooltip);
    boton.addEventListener("focus", () => mostrarTooltip(boton, accion));
    boton.addEventListener("blur", ocultarTooltip);
    return boton;
  }

  const fila = documento.createElement("div");
  fila.className = "fj-cinta__fila";
  const pestanasEl = documento.createElement("div");
  pestanasEl.className = "fj-cinta__pestanas";
  pestanasEl.setAttribute("role", "tablist");
  pestanasEl.setAttribute("aria-label", "Pestañas de herramientas");
  const claudeEl = documento.createElement("div");
  claudeEl.className = "fj-cinta__claude";
  claudeEl.setAttribute("role", "group");
  claudeEl.setAttribute("aria-label", "Claude");
  // Motivo común cuando casi toda la pestaña está apagada («Selecciona una pieza primero»).
  const pistaEl = documento.createElement("div");
  pistaEl.className = "fj-cinta__pista";
  pistaEl.setAttribute("role", "status");
  pistaEl.hidden = true;
  fila.append(pestanasEl, pistaEl, claudeEl);
  const gruposEl = documento.createElement("div");
  gruposEl.className = "fj-cinta__grupos";
  gruposEl.setAttribute("role", "toolbar");
  gruposEl.setAttribute("aria-label", "Herramientas de la pestaña");
  cinta.replaceChildren(fila, gruposEl);

  // «Más»: menú con los grupos que no caben en la fila (teclado: Enter/flechas/Escape).
  const masEnvoltorio = documento.createElement("div");
  masEnvoltorio.className = "fj-cinta__mas-wrap";
  masEnvoltorio.hidden = true;
  const masBoton = documento.createElement("button");
  masBoton.type = "button";
  masBoton.className = "fj-cinta__mas";
  masBoton.dataset.mas = "mas";
  masBoton.textContent = "Más";
  masBoton.setAttribute("aria-haspopup", "menu");
  masBoton.setAttribute("aria-controls", "fj-cinta-menu");
  masBoton.setAttribute("aria-expanded", "false");
  masBoton.setAttribute("aria-label", "Más herramientas");
  const menuMas = documento.createElement("div");
  menuMas.id = "fj-cinta-menu";
  menuMas.className = "fj-cinta__menu";
  menuMas.setAttribute("role", "menu");
  menuMas.setAttribute("aria-label", "Más herramientas");
  menuMas.hidden = true;
  masEnvoltorio.append(masBoton, menuMas);
  const elementosMenu = () => [...menuMas.querySelectorAll('[role="menuitem"]')];

  function pintarMas() {
    const abierto = masAbierto && !masEnvoltorio.hidden;
    masBoton.setAttribute("aria-expanded", String(abierto));
    menuMas.hidden = !abierto;
  }

  function llenarMenu(ocultos, estado) {
    menuMas.replaceChildren();
    for (const { nombre, acciones } of ocultos) {
      const titulo = documento.createElement("div");
      titulo.className = "fj-cinta__menu-grupo";
      titulo.setAttribute("aria-hidden", "true");
      titulo.textContent = nombre;
      menuMas.append(titulo);
      for (const accion of acciones) {
        const { habilitada } = estadoAccion(accion, estado);
        const item = documento.createElement("button");
        item.type = "button";
        item.className = `fj-cinta__menu-item${habilitada ? "" : " is-disabled"}`;
        item.setAttribute("role", "menuitem");
        item.setAttribute("aria-disabled", String(!habilitada));
        item.dataset.accion = accion.id;
        item.textContent = accion.etiqueta;
        item.addEventListener("click", () => {
          masAbierto = false;
          ejecutarAccion(accion);
        });
        menuMas.append(item);
      }
    }
  }

  // Mide cada grupo con todos visibles y oculta desde el final los que no caben.
  function repartirCinta() {
    for (const entrada of entradasGrupos) entrada.bloque.hidden = false;
    const anchos = entradasGrupos.map((entrada) => medirEn(entrada.bloque, "offsetWidth"));
    const { visibles, ocultos } = repartirGrupos(anchos, medirEn(gruposEl, "clientWidth"), ANCHO_MAS_PX);
    for (const indice of ocultos) entradasGrupos[indice].bloque.hidden = true;
    masEnvoltorio.hidden = ocultos.length === 0;
    if (ocultos.length === 0) masAbierto = false;
    llenarMenu(ocultos.map((indice) => entradasGrupos[indice]), estadoActual());
    pintarMas();
    return visibles;
  }

  masBoton.addEventListener("click", () => {
    masAbierto = !masAbierto;
    pintarMas();
    if (masAbierto) elementosMenu()[0]?.focus();
  });
  masBoton.addEventListener("keydown", (evento) => {
    if (evento.key !== "ArrowDown") return;
    evento.preventDefault();
    masAbierto = true;
    pintarMas();
    elementosMenu()[0]?.focus();
  });
  menuMas.addEventListener("keydown", (evento) => {
    if (evento.key === "Escape") {
      evento.preventDefault();
      masAbierto = false;
      pintarMas();
      masBoton.focus();
      return;
    }
    if (evento.key !== "ArrowDown" && evento.key !== "ArrowUp") return;
    evento.preventDefault();
    const items = elementosMenu();
    const indice = items.indexOf(documento.activeElement);
    const siguiente = evento.key === "ArrowDown" ? indice + 1 : indice - 1;
    items[(siguiente + items.length) % items.length]?.focus();
  });

  function renderizar() {
    sincronizarVisor();
    // Redibujar la cinta reemplaza sus botones: se devuelve el foco al mismo control.
    const enCinta = documento.activeElement?.closest?.("#fj-cinta");
    const idFoco = enCinta ? documento.activeElement.dataset?.accion ?? documento.activeElement.dataset?.mas ?? null : null;
    const estado = estadoActual();
    // Solo pestañas con algo que pulsar: las que son todo «próximamente» no ocupan sitio.
    const pestanas = pestanasConBotones(PESTANAS, ACCIONES);
    if (!pestanas.some((p) => p.id === pestanaActiva)) pestanaActiva = pestanas[0]?.id ?? "vista";
    pestanasEl.replaceChildren();
    for (const p of pestanas) {
      const activa = p.id === pestanaActiva;
      const boton = documento.createElement("button");
      boton.type = "button";
      boton.className = `fj-cinta__pestana${activa ? " is-active" : ""}`;
      boton.setAttribute("role", "tab");
      boton.setAttribute("aria-selected", String(activa));
      boton.tabIndex = activa ? 0 : -1;
      boton.textContent = p.etiqueta;
      boton.addEventListener("click", () => { pestanaActiva = p.id; viva?.plegar(); renderizar(); });
      boton.addEventListener("keydown", (evento) => {
        const paso = evento.key === "ArrowRight" ? 1 : evento.key === "ArrowLeft" ? -1 : 0;
        if (!paso) return;
        const indice = (pestanas.findIndex((x) => x.id === pestanaActiva) + paso + pestanas.length) % pestanas.length;
        pestanaActiva = pestanas[indice].id;
        renderizar();
        pestanasEl.querySelector(`[data-pestana="${pestanaActiva}"]`)?.focus();
      });
      boton.dataset.pestana = p.id;
      pestanasEl.append(boton);
    }

    const grupos = new Map();
    const deLaPestana = ACCIONES.filter((a) => a.pestana === pestanaActiva && visibleEnCinta(a));
    const pista = pistaDePestana(deLaPestana, estado);
    pistaEl.hidden = !pista;
    pistaEl.textContent = pista ? `${pista} para usar estas herramientas` : "";
    for (const accion of deLaPestana) {
      if (!grupos.has(accion.grupo)) grupos.set(accion.grupo, []);
      grupos.get(accion.grupo).push(accion);
    }
    entradasGrupos = [];
    for (const [nombre, acciones] of grupos) {
      const bloque = documento.createElement("div");
      bloque.className = "fj-cinta__grupo";
      const botones = documento.createElement("div");
      botones.className = "fj-cinta__botones";
      botones.setAttribute("role", "group");
      botones.setAttribute("aria-label", nombre);
      for (const accion of acciones) botones.append(crearBoton(accion, estado));
      const titulo = documento.createElement("div");
      titulo.className = "fj-cinta__titulo";
      titulo.setAttribute("aria-hidden", "true");
      titulo.textContent = nombre;
      bloque.append(botones, titulo);
      entradasGrupos.push({ nombre, acciones, bloque });
    }
    gruposEl.replaceChildren(...entradasGrupos.map((entrada) => entrada.bloque), masEnvoltorio);
    repartirCinta();

    claudeEl.replaceChildren();
    for (const accion of ACCIONES.filter((a) => a.pestana === "claude" && visibleEnCinta(a))) {
      claudeEl.append(crearBoton(accion, estado, { ia: true }));
    }
    if (viva) { pestanasEl.prepend(viva.pestana); viva.alRedibujar(entradaActiva()); }
    for (const fn of oyentes) fn();
    if (idFoco === "mas") masBoton.focus();
    else if (idFoco) documento.querySelector(`#fj-cinta [data-accion="${idFoco}"]`)?.focus();
  }

  // ---------------- Paleta de comandos (Ctrl+K) ----------------
  const paleta = documento.createElement("dialog");
  paleta.id = "fj-paleta";
  paleta.className = "fj-dialogo fj-paleta";
  paleta.setAttribute("aria-label", "Paleta de comandos");
  const busqueda = documento.createElement("input");
  busqueda.type = "search";
  busqueda.className = "fj-input fj-paleta__busqueda";
  busqueda.placeholder = "Buscar una acción… (Enter ejecuta la primera disponible)";
  busqueda.setAttribute("aria-label", "Buscar una acción");
  busqueda.autocomplete = "off";
  const lista = documento.createElement("div");
  lista.className = "fj-paleta__lista";
  lista.setAttribute("role", "listbox");
  paleta.append(busqueda, lista);
  documento.body.append(paleta);

  const etiquetaPestana = (id) => PESTANAS.find((p) => p.id === id)?.etiqueta ?? id;
  let foco = null;

  function renderPaleta() {
    const estado = estadoActual();
    const acciones = filtrarPaleta(ACCIONES, busqueda.value);
    lista.replaceChildren();
    if (acciones.length === 0) {
      const vacio = documento.createElement("div");
      vacio.className = "fj-paleta__vacio";
      vacio.textContent = "Ninguna acción coincide con la búsqueda.";
      lista.append(vacio);
      return;
    }
    for (const accion of acciones) {
      const { habilitada, motivo } = estadoAccion(accion, estado);
      const item = documento.createElement("button");
      item.type = "button";
      item.className = `fj-paleta__item${habilitada ? "" : " is-disabled"}`;
      item.setAttribute("role", "option");
      const pedible = accion.estado === "proximamente" && Boolean(estado.documento);
      item.setAttribute("aria-disabled", String(!habilitada && !pedible));
      item.dataset.accion = accion.id;
      if (habilitada) item.dataset.listo = "";
      const nombre = documento.createElement("span");
      nombre.className = "fj-paleta__nombre";
      nombre.textContent = accion.etiqueta;
      const meta = documento.createElement("span");
      meta.className = "fj-paleta__meta";
      meta.textContent = `${etiquetaPestana(accion.pestana)} · ${accion.grupo ?? ""}${accion.atajo ? ` · ${accion.atajo}` : ""}`;
      item.append(nombre, meta);
      if (!habilitada) {
        const aviso = documento.createElement("span");
        aviso.className = "fj-paleta__motivo";
        // Lo que aún no es un botón ya se puede tener: lo hace el agente.
        aviso.textContent = pedible ? "Todavía no es un botón. Pulsa para pedírselo a Claude." : motivo;
        item.append(aviso);
      }
      item.addEventListener("click", () => {
        paleta.close();
        if (pedible) {
          contexto.encargo(`${accion.etiqueta}: ${accion.tooltip}`).catch((error) => mostrar(`No se pudo guardar el encargo: ${error.message}`, true));
          return;
        }
        ejecutarAccion(accion);
      });
      lista.append(item);
    }
  }

  busqueda.addEventListener("input", renderPaleta);
  busqueda.addEventListener("keydown", (evento) => {
    if (evento.key === "Enter") {
      evento.preventDefault();
      lista.querySelector("[data-listo]")?.click(); // un encargo no sale con un Enter suelto
    } else if (evento.key === "ArrowDown") {
      evento.preventDefault();
      lista.querySelector('[role="option"]')?.focus();
    }
  });
  lista.addEventListener("keydown", (evento) => {
    if (evento.key !== "ArrowDown" && evento.key !== "ArrowUp") return;
    evento.preventDefault();
    const items = [...lista.querySelectorAll('[role="option"]')];
    const indice = items.indexOf(documento.activeElement);
    const siguiente = evento.key === "ArrowDown" ? indice + 1 : indice - 1;
    if (siguiente < 0) busqueda.focus();
    else items[siguiente]?.focus();
  });
  paleta.addEventListener("close", () => foco?.focus?.());

  function abrirPaleta() {
    foco = documento.activeElement;
    busqueda.value = "";
    renderPaleta();
    paleta.showModal();
    busqueda.focus();
  }

  // ---------------- Hoja de atajos (?) ----------------
  const atajos = documento.createElement("dialog");
  atajos.id = "fj-atajos";
  atajos.className = "fj-dialogo fj-atajos";
  atajos.setAttribute("aria-labelledby", "fj-atajos-titulo");
  const cabeceraAtajos = documento.createElement("div");
  cabeceraAtajos.className = "fj-atajos__cabecera";
  const tituloAtajos = documento.createElement("h3");
  tituloAtajos.id = "fj-atajos-titulo";
  tituloAtajos.textContent = "Atajos de teclado";
  const cerrarAtajos = documento.createElement("button");
  cerrarAtajos.type = "button";
  cerrarAtajos.className = "fj-btn fj-btn--ghost";
  cerrarAtajos.textContent = "Cerrar";
  cerrarAtajos.addEventListener("click", () => atajos.close());
  cabeceraAtajos.append(tituloAtajos, cerrarAtajos);
  const filas = documento.createElement("div");
  filas.className = "fj-atajos__filas";
  const filaAtajo = (tecla, texto) => {
    const fila = documento.createElement("div");
    fila.className = "fj-atajos__fila";
    const kbd = documento.createElement("kbd");
    kbd.textContent = tecla;
    const descripcion = documento.createElement("span");
    descripcion.textContent = texto;
    fila.append(kbd, descripcion);
    return fila;
  };
  filas.append(filaAtajo("?", "Mostrar esta ayuda"), filaAtajo("Ctrl+K", "Paleta de comandos"), filaAtajo("/", "Decir qué quieres hacer"),
    filaAtajo("Tab", "Hacer lo que Forja propone"), filaAtajo("↑ ↓", "Ver otra propuesta"), filaAtajo("Esc", "Quitar la propuesta"));
  for (const accion of ACCIONES.filter((a) => a.atajo)) {
    filas.append(filaAtajo(accion.atajo, accion.etiqueta));
    if (accion.atajoAlterno) filas.append(filaAtajo(accion.atajoAlterno, accion.etiqueta));
  }
  atajos.append(cabeceraAtajos, filas);
  documento.body.append(atajos);

  function abrirAtajos() {
    foco = documento.activeElement;
    atajos.showModal();
    cerrarAtajos.focus();
  }
  atajos.addEventListener("close", () => foco?.focus?.());

  // ---------------- Atajos globales (un solo listener) ----------------
  documento.addEventListener("keydown", (evento) => {
    const dialogoAbierto = Boolean(documento.querySelector("dialog[open]"));
    const activo = documento.activeElement;
    const zonaVisor = !activo || activo === documento.body || Boolean(activo.closest?.("#fj-main, #fj-cinta"));
    // Las guardas van primero: campos, zonas editables y diálogos conservan sus teclas (también Ctrl+K).
    if (debeIgnorarAtajo(evento, { target: evento.target, dialogoAbierto, zonaVisor })) return;
    if (claveDesdeEvento(evento) === "Ctrl+K") {
      evento.preventDefault();
      abrirPaleta();
      return;
    }
    if (evento.key === "?") {
      evento.preventDefault();
      abrirAtajos();
      return;
    }
    const accion = buscarPorAtajo(ACCIONES, claveDesdeEvento(evento));
    if (!accion) return;
    evento.preventDefault();
    ejecutarAccion(accion);
  });

  // Los clics del visor (Cuadrícula, Malla) llegan aquí al burbujear: la cinta se
  // redibuja para reflejar el estado nuevo sin esperar a una acción de la barra.
  // Un clic fuera del «más» cierra su menú; uno dentro (o en sus elementos) lo deja decidir.
  documento.addEventListener("click", (evento) => {
    if (masAbierto && !evento.target?.closest?.(".fj-cinta__mas-wrap")) masAbierto = false;
    renderizar();
  });
  // Redibujar al cambiar el ancho de la cinta (ventana, panel lateral, pantalla completa).
  if (typeof globalThis.ResizeObserver === "function") {
    new globalThis.ResizeObserver(() => repartirCinta()).observe(cinta);
  }
  tabs.onEstadoCambio = () => {
    sincronizarPick();
    renderizar();
    void refrescarCursor(tabs.activeId);
  };
  // Un cambio externo o de otra acción del historial (live, notas, restaurar) relee el cursor.
  tabs.onHistorialCambio = (docId) => {
    if (docId === tabs.activeId) void refrescarCursor(docId);
    else cursores.delete(docId);
  };
  renderizar();
  return {
    actualizar: renderizar,
    ejecutar: ejecutarAccion,
    contexto,
    estado: estadoActual,
    alRedibujar: (fn) => oyentes.add(fn),
    /** Une la cinta viva: `{ pestana, linea, tira, plegar(), alRedibujar(entrada) }`. */
    unir(cintaViva) {
      viva = cintaViva;
      pistaEl.after(viva.linea);
      cinta.append(viva.tira);
      renderizar();
    },
  };
}
