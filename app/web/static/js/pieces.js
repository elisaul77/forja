// Per-tab display state belongs to the viewer, never to the stored document.
// Exception (fdm-D): the material of each piece IS document data, edited
// through `materiales` ({materiales, guardar(cambios)}) and saved by POST.
import { entradaDesdeFormulario, etiquetaMaterial } from "./materiales.js?v=20261208";
import { esCancelacion, pintarEstado } from "./api.js?v=20261208";
import { nombreHumano } from "./mover-core.js?v=20261208";
import { icono } from "./banco.js?v=20261208";

const MAX_MINI = 250_000; // triángulos: una miniatura de más no compensa
const FILAMENTOS = [["Negro", "#26272B"], ["Blanco", "#F2F0EA"], ["Gris", "#8F9296"], ["Rojo", "#C2392B"], ["Naranja", "#E8722C"], ["Amarillo", "#E9B72F"], ["Verde", "#3F9158"], ["Azul", "#2F6DB5"], ["Morado", "#7A56B0"]];

/** Retrato de la pieza: su propia malla, desde la esquina de siempre. */
async function retratar(viewer, piece, lienzo) {
  const indice = piece.mesh?.geometry?.getIndex?.();
  if (!indice || indice.count / 3 > MAX_MINI) return;
  const THREE = await import("three");
  const { geometriaDe, pintarMini } = await import("./minis.js?v=20261208");
  if (!lienzo.isConnected) return;
  const origen = piece.mesh.geometry.getAttribute("position").array;
  const posiciones = new Float32Array(indice.count * 3);
  for (let i = 0; i < indice.count; i++) posiciones.set(origen.subarray(indice.array[i] * 3, indice.array[i] * 3 + 3), i * 3);
  const color = piece.mesh.material.color;
  const g = geometriaDe({ posiciones, nuevos: new Uint8Array(indice.count / 3) }, color, color);
  const { center, radius } = piece.mesh.geometry.boundingSphere;
  pintarMini(lienzo, g, { direccion: new THREE.Vector3(1, -1, 0.75).normalize(), centro: center, radio: Math.max(radius, 0.1) * 0.96 });
  g.dispose();
}
const enCm = (v) => v.toLocaleString("es", { maximumFractionDigits: v < 100 ? 1 : 0 });
const medidasDe = (b) => (b ? `${enCm(b[1] - b[0])} × ${enCm(b[3] - b[2])} × ${enCm(b[5] - b[4])} mm` : "");

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, action) {
  const node = element("button", text, "fj-btn");
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

export function renderPiecesPanel(viewer, documentName, materiales = null) {
  const asignados = materiales?.materiales ?? {};
  const panel = document.getElementById("fj-panel-piezas");
  panel.replaceChildren();
  if (!viewer.pieces.size) {
    panel.append(element("p", "Este modelo se muestra como una malla completa. Vuelve a abrirlo para cargar su árbol de piezas.", "fj-piece-hint"));
    return;
  }

  const manifest = viewer.pieceManifest;
  if (manifest.aviso || manifest.nombres_inciertos || !manifest.identificadas) {
    panel.append(element("p", manifest.aviso || (manifest.nombres_inciertos
      ? "No se pudieron confirmar los nombres originales. Se muestran nombres genéricos."
      : "Malla única: este archivo no contiene piezas identificadas."), "fj-piece-hint"));
  }
  const search = element("input", undefined, "fj-input fj-piece-search");
  search.type = "search";
  search.placeholder = "Buscar una pieza";
  search.setAttribute("aria-label", "Buscar piezas");
  search.value = viewer.pieceSearch ?? "";
  if (viewer.pieces.size > 6) panel.append(search);

  const status = element("p", "", "fj-piece-hint");
  status.setAttribute("role", "status");
  const actions = element("div", undefined, "fj-piece-actions");
  const isolate = button("Ver solo esta", () => { viewer.isolatePiece(viewer.selectedPiece); update(); });
  const restore = button("Volver a ver todas", () => { viewer.isolatePiece(null); update(); });
  const frame = button("Acercar", () => viewer.framePiece(viewer.selectedPiece));
  const showAll = button("Mostrar todas", () => { viewer.showAllPieces(); update(); });
  actions.append(isolate, restore, frame);
  const cabecera = element("div", undefined, "fj-piece-cabecera");
  cabecera.append(status, showAll);
  panel.append(cabecera);

  const list = element("ul", undefined, "fj-piece-list");
  list.setAttribute("aria-label", `Piezas de ${documentName}`);
  const rows = [];
  // Las miniaturas se pintan al asomarse: un ensamble puede traer cientos.
  const vigia = typeof IntersectionObserver === "function" ? new IntersectionObserver((vistas) => {
    for (const v of vistas) if (v.isIntersecting) { vigia.unobserve(v.target); void retratar(viewer, v.target.pieza, v.target); }
  }, { root: panel, rootMargin: "120px" }) : null;
  for (const [name, piece] of viewer.pieces) {
    const row = element("li", undefined, "fj-piece-row");
    const retrato = element("canvas", undefined, "fj-piece-retrato");
    retrato.width = 144; retrato.height = 112;
    retrato.setAttribute("aria-hidden", "true");
    retrato.pieza = piece;
    vigia?.observe(retrato);
    const select = button(undefined, () => { viewer.selectPiece(name); update(); });
    select.className = "fj-piece-name";
    select.title = name;
    select.dataset.piece = name;
    select.addEventListener("dblclick", () => viewer.framePiece(name));
    const que = element("span", undefined, "fj-piece-que");
    que.append(element("strong", nombreHumano(name)), element("small", [medidasDe(piece.bbox), asignados[name] ? etiquetaMaterial(asignados[name]) : ""].filter(Boolean).join(", ")));
    select.append(retrato, que);
    if (asignados[name]?.color) {
      const swatch = element("span", undefined, "fj-piece-swatch");
      swatch.setAttribute("aria-hidden", "true");
      swatch.style.background = asignados[name].color;
      select.append(swatch);
    }
    const visible = button(undefined, () => { viewer.setPieceVisible(name, !piece.mesh.visible); update(); });
    visible.className = "fj-btn fj-piece-ojo";
    if (document.createElementNS) visible.append(icono("eye"));
    row.append(select, visible);
    // Pasar por encima la enciende en el visor: así se sabe cuál es sin tocar nada.
    row.addEventListener("pointerenter", () => viewer.avivarPieza?.(name));
    row.addEventListener("pointerleave", () => viewer.avivarPieza?.(null));
    list.append(row);
    rows.push({ name, piece, row, visible, select });
  }
  const empty = element("p", "No hay piezas que coincidan con la búsqueda.", "fj-piece-hint");
  const detail = element("div", undefined, "fj-piece-detail");
  panel.append(empty, list);
  search.addEventListener("input", () => { viewer.pieceSearch = search.value; update(); });

  function update() {
    const selected = viewer.pieces.get(viewer.selectedPiece);
    const query = search.value.trim().toLocaleLowerCase("es").replaceAll("_", " ");
    let shown = 0;
    let visibleCount = 0;
    for (const { name, piece, row, visible, select } of rows) {
      row.hidden = !name.toLocaleLowerCase("es").replaceAll("_", " ").includes(query);
      if (!row.hidden) shown++;
      if (piece.mesh.visible) visibleCount++;
      visible.setAttribute("aria-pressed", String(piece.mesh.visible));
      visible.setAttribute("aria-label", `${piece.mesh.visible ? "Ocultar" : "Mostrar"} ${nombreHumano(name)}`);
      visible.disabled = Boolean(viewer.isolatedPiece);
      select.setAttribute("aria-pressed", String(name === viewer.selectedPiece));
      row.classList.toggle("is-selected", name === viewer.selectedPiece);
      row.classList.toggle("is-hidden", !piece.mesh.visible);
    }
    empty.hidden = shown > 0;
    isolate.disabled = !selected || viewer.pieces.size < 2;
    restore.hidden = !viewer.isolatedPiece;
    isolate.hidden = Boolean(viewer.isolatedPiece);
    frame.disabled = !selected || !selected.mesh.visible;
    showAll.hidden = visibleCount === viewer.pieces.size || Boolean(viewer.isolatedPiece);
    pintarEstado(status, viewer.isolatedPiece
      ? `Solo se ve ${nombreHumano(viewer.isolatedPiece)}`
      : query ? `${shown} de ${viewer.pieces.size} piezas`
        : visibleCount === viewer.pieces.size ? `${visibleCount} ${visibleCount === 1 ? "pieza" : "piezas"}` : `${visibleCount} de ${viewer.pieces.size} piezas a la vista`);
    // Lo que se le puede hacer a la elegida se abre dentro de su propia ficha.
    if (selected && detail.dataset.pieza !== viewer.selectedPiece) {
      detail.dataset.pieza = viewer.selectedPiece;
      detail.replaceChildren(actions);
      const datos = [];
      if (Number.isFinite(selected.volumen)) datos.push(`${(selected.volumen / 1000).toLocaleString("es", { maximumFractionDigits: 2 })} cm³`);
      if (selected.fragmentos > 1) datos.push(`${selected.fragmentos} sólidos forman esta pieza`);
      if (datos.length) detail.append(element("p", datos.join(". "), "fj-piece-hint"));
      if (materiales) detail.append(materialForm(selected.nombre));
      const suya = rows.find((r) => r.name === viewer.selectedPiece);
      suya?.row.append(detail);
      if (panel.dataset.elegida !== viewer.selectedPiece) suya?.row.scrollIntoView?.({ block: "nearest" });
    } else if (!selected) detail.replaceChildren();
    if (!selected) delete detail.dataset.pieza;
    panel.dataset.elegida = viewer.selectedPiece ?? "";
  }
  update();
  // `aviso` de «guardar materiales» (no cambió nada): se muestra una vez, ya re-pintado el panel.
  if (materiales?.aviso) { pintarEstado(status, materiales.aviso, "aviso"); materiales.aviso = ""; }

  function materialForm(name) {
    const actual = asignados[name] ?? {};
    const form = element("form", undefined, "fj-piece-material");
    const campo = (texto, input) => { const l = element("label", texto, "fj-campo"); l.append(input); return l; };
    let color = actual.color ?? null;
    const paleta = element("div", undefined, "fj-piece-paleta");
    paleta.setAttribute("role", "group");
    paleta.setAttribute("aria-label", "Color del filamento");
    const botones = [];
    const elegir = (tono) => {
      color = tono;
      for (const b of botones) b.setAttribute("aria-pressed", String((b.dataset.tono || null) === color));
      otro.classList.toggle("is-active", Boolean(color) && !FILAMENTOS.some(([, t]) => t === color));
      if (color) otroColor.value = color.toLowerCase();
      viewer.probarColor?.(name, color); // se ve ya en la pieza; al guardar, se queda
    };
    for (const [nombre, tono] of [["Sin color", ""], ...FILAMENTOS]) {
      const b = button("", () => elegir(tono || null));
      b.className = "fj-piece-tono";
      b.dataset.tono = tono; b.title = nombre;
      b.setAttribute("aria-label", nombre);
      if (tono) b.style.background = tono; else b.classList.add("is-empty");
      botones.push(b);
    }
    const otro = element("label", undefined, "fj-piece-tono fj-piece-tono--otro");
    otro.title = "Otro color";
    const otroColor = element("input"); otroColor.type = "color"; otroColor.value = (color ?? "#a8a29e").toLowerCase();
    otroColor.setAttribute("aria-label", "Otro color");
    otroColor.addEventListener("input", () => elegir(otroColor.value.toUpperCase()));
    otro.append(otroColor);
    paleta.append(...botones, otro);
    for (const b of botones) b.setAttribute("aria-pressed", String((b.dataset.tono || null) === color));
    otro.classList.toggle("is-active", Boolean(color) && !FILAMENTOS.some(([, t]) => t === color));
    const material = element("input", undefined, "fj-input");
    material.maxLength = 64; material.placeholder = "PETG negro"; material.value = actual.material ?? "";
    const extrusor = element("input", undefined, "fj-input");
    extrusor.type = "number"; extrusor.min = "1"; extrusor.max = "16"; extrusor.step = "1"; extrusor.placeholder = "1";
    extrusor.value = actual.extrusor ?? "";
    const fila = element("div", undefined, "fj-piece-material__fila");
    fila.append(campo("Filamento", material), campo("Extrusor", extrusor));
    const msg = element("span", "", "fj-piece-hint"); msg.setAttribute("role", "status");
    const guardar = element("button", "Guardar filamento", "fj-btn fj-btn--primary"); guardar.type = "submit";
    const quitar = button("Quitar", () => enviar(null));
    quitar.disabled = !asignados[name];
    quitar.hidden = quitar.disabled;
    const pie = element("div", undefined, "fj-piece-actions");
    pie.append(guardar, quitar);
    form.append(paleta, fila, pie, msg);
    form.addEventListener("submit", event => {
      event.preventDefault();
      try {
        enviar(entradaDesdeFormulario({ material: material.value, color: color ?? "", extrusor: extrusor.value, conColor: Boolean(color) }));
      } catch (error) { msg.textContent = error.message; }
    });
    async function enviar(entrada) {
      guardar.disabled = true; quitar.disabled = true; msg.textContent = "Guardando…";
      try {
        await materiales.guardar({ [name]: entrada });
      } catch (error) {
        if (esCancelacion(error)) pintarEstado(msg, error.message, "aviso");
        else pintarEstado(msg, `No se pudo guardar: ${error.message}`, "error");
        guardar.disabled = false; quitar.disabled = !asignados[name];
      }
    }
    return form;
  }
}
