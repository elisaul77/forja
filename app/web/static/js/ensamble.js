// Articulaciones y puente de suspensión: comparte la API utilizada por MCP.
import { cabecerasConClave, esCancelacion, textoAviso, pintarEstado, mensajeFallo } from "./api.js?v=20261208";
import { forgetSessionToken } from "./auth.js?v=20261208";
import { ejeDe, nombreHumano } from "./mover-core.js?v=20261208";

async function request(path, method = "GET", data, withRevision = false) {
  const headers = method === "GET" ? {} : await cabecerasConClave("", { "Content-Type": "application/json" });
  const response = await fetch(path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) });
  // Una clave incorrecta se olvida para que la próxima vez se pida de nuevo (auth.js avisa de ello).
  if (response.status === 401) forgetSessionToken();
  const result = await response.json();
  if (!response.ok) throw new Error(typeof result.detail === "string" ? result.detail : JSON.stringify(result.detail));
  return withRevision ? { data: result, revision: response.headers.get("X-Forja-Revision") } : result;
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function field(parent, title, value, type = "number") {
  const label = element("label", title, "fj-campo");
  const input = element("input", undefined, "fj-input");
  input.type = type; input.value = value;
  if (type === "number") input.step = "any";
  label.append(input); parent.append(label);
  return input;
}

function select(parent, title, choices, value) {
  const label = element("label", title, "fj-campo");
  const input = element("select", undefined, "fj-select");
  for (const [key, text] of choices) {
    const option = element("option", text); option.value = key; input.append(option);
  }
  input.value = value;
  label.append(input); parent.append(label);
  return input;
}

export { request as solicitarEnsamble };

export class ForjaEnsambleControlador {
  constructor(docId, onChange, onPreviewChange = () => {}, formato = undefined) {
    this.formato = formato;
    this.docId = docId; this.onChange = onChange; this.onPreviewChange = onPreviewChange;
    this.data = { piezas: [], articulaciones: [], valores: {} };
    this.revision = null;
    this.error = ""; this.busy = false;
    this.aviso = ""; // `aviso` del servidor tras la última acción (operación sin efecto)
  }
  /** Lo que se ve en el visor: el `Mover` de la pestaña, si lo hay. */
  get visor() { return this.mover ?? null; }
  async cargarInicial() {
    // Solo un STEP tiene sólidos con nombre: para una malla no se pide (el servidor respondería 400).
    if (this.formato && this.formato !== "step") {
      this.data = { piezas: [], articulaciones: [], valores: {} }; this.revision = null;
      this.error = "Los ensambles necesitan un documento con sólidos con nombre (STEP). Este documento es una malla, así que aquí no hay piezas que articular.";
      return;
    }
    try {
      const result = await request(`/documentos/${this.docId}/ensamble`, "GET", undefined, true);
      this.data = result.data; this.revision = result.revision; this.error = ""; this.fallo = null;
    } catch (error) { this.revision = null; this.fallo = error; this.error = mensajeFallo(error); }
  }
  async run(action, status) {
    if (this.busy) return;
    this.busy = true; this.aviso = ""; pintarEstado(status, "Procesando…");
    try { await action(); }
    catch (error) { pintarEstado(status, mensajeFallo(error), esCancelacion(error) ? "aviso" : "error"); }
    finally { this.busy = false; }
  }
}

const UNIDAD = { giro: "°", deslizamiento: " mm" };
const cifra = (v) => Number(v).toLocaleString("es", { maximumFractionDigits: 2 });

export function renderizarPanelEnsamble(controller) {
  const panel = document.getElementById("fj-panel-ensamble");
  panel.replaceChildren(); panel.dataset.documentId = controller.docId;
  const refresh = () => { if (panel.dataset.documentId === controller.docId) renderizarPanelEnsamble(controller); };
  const visor = controller.visor;
  visor?.soltar();
  const status = element("p", undefined, "fj-ensamble-status");
  status.setAttribute("role", "status");
  // Un error pesa más que un aviso; el aviso nunca convive con un texto de éxito.
  const esMalla = Boolean(controller.formato) && controller.formato !== "step";
  if (controller.error) pintarEstado(status, controller.error, esMalla ? "" : "error");
  else if (controller.aviso) pintarEstado(status, controller.aviso, "aviso");
  panel.append(status);
  const data = controller.data;
  if (!data.piezas.length) return;
  if (data.piezas.length === 1 && !data.articulaciones.length) {
    panel.append(element("p", "Solo hay una pieza. Para que algo se mueva hacen falta al menos dos.", "fj-ensamble-guia"));
    return;
  }

  if (data.articulaciones.length && !controller.rehaciendo) pintarMovimientos();
  else pintarTaller();
  if (data.piezas.some((p) => /amortiguador|suspensi|mostertruck/i.test(p))) pintarSuspension();

  // ---------------- Mover lo que ya se mueve ----------------
  function pintarMovimientos() {
    if (data.obsoleto) {
      panel.append(element("p", "La pieza ha cambiado desde que se definieron estos movimientos. Repásalos para volver a usarlos.", "fj-ensamble-warning"));
      const repasar = element("button", "Repasar los movimientos", "fj-btn fj-btn--primary");
      repasar.type = "button";
      repasar.onclick = () => { controller.rehaciendo = true; refresh(); };
      panel.append(repasar);
    } else panel.append(element("p", visor ? "Coge una pieza en el visor y muévela, o usa los mandos." : "Mueve cada articulación con su mando.", "fj-ensamble-guia"));
    const filas = new Map();
    const valores = () => Object.fromEntries([...filas].map(([id, f]) => [id, Number(f.numero.value)]));
    const cambiado = () => [...filas].some(([id, f]) => Math.abs(Number(f.numero.value) - (data.valores[id] ?? 0)) > 1e-6);
    for (const joint of data.obsoleto && visor ? [] : data.articulaciones) {
      const row = element("div", undefined, "fj-ensamble-joint");
      const cabeza = element("div", undefined, "fj-param__cabeza");
      const quien = element("span", undefined, "fj-ensamble-quien");
      quien.append(element("strong", nombreHumano(joint.id)), element("small", joint.tipo === "fijo"
        ? `${nombreHumano(joint.hijo)} va pegada a ${nombreHumano(joint.padre)}`
        : `${nombreHumano(joint.hijo)} ${joint.tipo === "giro" ? "gira" : "desliza"} sobre ${nombreHumano(joint.padre)}`));
      cabeza.append(quien);
      row.append(cabeza);
      if (joint.tipo !== "fijo") {
        const [min, max] = joint.limites;
        const numero = element("input", undefined, "fj-input fj-param__numero");
        const mando = element("input", undefined, "fj-param__deslizador");
        numero.type = "number"; mando.type = "range";
        for (const i of [numero, mando]) {
          i.min = min; i.max = max; i.step = joint.tipo === "giro" ? 1 : "any"; i.value = data.valores[joint.id] ?? 0; i.disabled = data.obsoleto;
          i.setAttribute("aria-label", nombreHumano(joint.id));
        }
        numero.step = "any";
        const cifras = element("span", undefined, "fj-param__cifra");
        cifras.append(numero, UNIDAD[joint.tipo].trim());
        cabeza.append(cifras);
        const carril = element("div", undefined, "fj-param__carril");
        carril.append(mando);
        const topes = element("div", undefined, "fj-ensamble-topes");
        topes.append(element("span", `${cifra(min)}${UNIDAD[joint.tipo]}`), element("span", `${cifra(max)}${UNIDAD[joint.tipo]}`));
        row.append(carril, topes);
        const poner = (v) => {
          numero.value = mando.value = v;
          mando.style.setProperty?.("--hecho", `${100 * (v - min) / (max - min || 1)}%`);
        };
        poner(data.valores[joint.id] ?? 0);
        filas.set(joint.id, { numero, poner });
        mando.oninput = () => { poner(Number(mando.value)); alCambiar(); };
        numero.onchange = () => { poner(Math.min(max, Math.max(min, Number(numero.value) || 0))); alCambiar(); };
      }
      panel.append(row);
    }
    const apply = element("button", "Aplicar posición", "fj-btn fj-btn--primary");
    const deshacer = element("button", "Dejarlo como estaba", "fj-btn");
    apply.type = deshacer.type = "button";
    const pintarBotones = () => { const c = cambiado(); apply.disabled = data.obsoleto || !c; deshacer.hidden = !c; };
    function alCambiar() { visor?.poner(valores()); pintarBotones(); }
    if (visor && !data.obsoleto) visor.alMover = (v) => { for (const [id, f] of filas) f.poner(v[id] ?? 0); pintarBotones(); };
    apply.onclick = () => controller.run(async () => {
      const result = await request(`/documentos/${controller.docId}/ensamble/pose`, "POST", { valores: valores() });
      controller.aviso = textoAviso(result);
      visor?.soltar();
      await controller.onChange(result); await controller.cargarInicial(); refresh();
    }, status);
    deshacer.onclick = () => { for (const [id, f] of filas) f.poner(data.valores[id] ?? 0); visor?.poner(null); pintarBotones(); };
    pintarBotones();
    const acciones = element("div", undefined, "fj-ensamble-acciones");
    if (filas.size) acciones.append(apply, deshacer);
    const clear = element("button", "Quitar articulaciones; conservar posición", "fj-btn fj-btn--ghost");
    clear.type = "button";
    clear.onclick = () => controller.run(async () => {
      const quitado = await request(`/documentos/${controller.docId}/ensamble`, "DELETE");
      controller.aviso = textoAviso(quitado);
      controller.data = quitado;
      await controller.cargarInicial(); controller.onPreviewChange(); refresh();
    }, status);
    panel.append(acciones, clear);
  }

  // ---------------- Definir qué se mueve ----------------
  function pintarTaller() {
    panel.append(element("p", "Di qué pieza se mueve, sobre cuál, y por dónde pasa su eje: basta con tocar un agujero, un borde o una cara.", "fj-ensamble-guia"));
    const form = element("form", undefined, "fj-ensamble-form"); const rows = [];
    let quitados = false;
    const addRow = (previa = null) => {
      const n = rows.length;
      const row = element("fieldset", undefined, "fj-ensamble-joint");
      row.append(element("legend", `Movimiento ${n + 1}`));
      const choices = data.piezas.map(name => [name, nombreHumano(name)]);
      const child = select(row, "Se mueve", choices, previa?.hijo ?? data.piezas[Math.min(n + 1, data.piezas.length - 1)]);
      const parent = select(row, "Sobre", choices, previa?.padre ?? data.piezas[n && n < data.piezas.length ? n : 0]);
      const type = select(row, "Cómo", [["giro", "Gira"], ["deslizamiento", "Desliza"], ["fijo", "Va pegada"]], previa?.tipo ?? "giro");
      const conEje = element("div", undefined, "fj-ensamble-eje");
      const senalar = element("button", "Tocar el eje en la pieza", "fj-btn"); senalar.type = "button";
      const cual = element("p", previa ? "El eje que ya tenía" : "Todavía sin eje: por ahora pasa por el origen, hacia arriba", "fj-param__desc");
      const probar = element("button", "Probar", "fj-btn"); probar.type = "button";
      const botones = element("div", undefined, "fj-ensamble-acciones"); botones.append(senalar, probar);
      if (visor) conEje.append(botones, cual);
      const limites = element("div", undefined, "fj-ensamble-limites");
      const minimum = field(limites, "Desde", previa?.limites[0] ?? -45); const maximum = field(limites, "Hasta", previa?.limites[1] ?? 45);
      const aMano = element("details", undefined, "fj-ensamble-amano");
      aMano.append(element("summary", "Escribirlo a mano"));
      const name = field(aMano, "Nombre", previa?.id ?? `joint_${n + 1}`, "text");
      const origin = field(aMano, "Punto del eje X, Y, Z (mm)", (previa?.origen ?? [0, 0, 0]).join(", "), "text");
      const axis = field(aMano, "Dirección X, Y, Z", (previa?.eje ?? [0, 0, 1]).join(", "), "text");
      row.append(conEje, limites, aMano);
      type.onchange = () => { conEje.hidden = limites.hidden = type.value === "fijo"; };
      type.onchange();
      const fila = { name, parent, child, type, origin, axis, minimum, maximum };
      const ensayar = () => {
        try { visor?.probar(leer(fila)); pintarEstado(status, ""); } catch (error) { pintarEstado(status, error.message, "error"); }
      };
      probar.onclick = ensayar;
      senalar.onclick = () => {
        if (visor.pidiendo) { visor.pidiendo = null; senalar.textContent = "Tocar el eje en la pieza"; return; }
        senalar.textContent = "Toca un agujero, un borde o una cara";
        visor.pidiendo = (sel) => {
          const e = ejeDe(sel);
          if (!e) return;
          visor.pidiendo = null;
          senalar.textContent = "Tocar otro eje";
          origin.value = e.origen.join(", "); axis.value = e.eje.join(", "); cual.textContent = e.texto;
          if (sel.pieza && sel.pieza !== parent.value && data.piezas.includes(sel.pieza) && !previa && n === 0) child.value = sel.pieza;
          ensayar();
        };
      };
      rows.push(fila); form.append(row);
    };
    if (controller.rehaciendo) data.articulaciones.forEach((j) => addRow(j)); else addRow();
    const add = element("button", "Añadir otro movimiento", "fj-btn"); add.type = "button";
    add.onclick = () => { if (rows.length < 60) addRow(); };
    const save = element("button", "Guardar articulaciones", "fj-btn fj-btn--primary"); save.type = "submit";
    const vector = input => {
      const values = input.value.split(",").map(value => Number(value.trim()));
      if (values.length !== 3 || values.some(value => !Number.isFinite(value))) throw new Error("Usa tres números separados por comas para cada vector.");
      return values;
    };
    const leer = r => ({ id: r.name.value, padre: r.parent.value, hijo: r.child.value,
      tipo: r.type.value, origen: vector(r.origin), eje: vector(r.axis),
      limites: r.type.value === "fijo" ? [0, 0] : [Number(r.minimum.value), Number(r.maximum.value)], valor: 0 });
    form.onsubmit = event => {
      event.preventDefault();
      controller.run(async () => {
        const articulaciones = rows.map(leer);
        if (articulaciones.some((j) => j.padre === j.hijo)) throw new Error("Una pieza no puede moverse sobre sí misma: elige otra en «Sobre».");
        // El servidor no redefine encima: se quitan los de antes (la posición se conserva, y el historial los guarda).
        if (controller.rehaciendo && data.articulaciones.length && !quitados) {
          await request(`/documentos/${controller.docId}/ensamble`, "DELETE");
          quitados = true;
        }
        const guardado = await request(`/documentos/${controller.docId}/ensamble`, "POST", { articulaciones });
        controller.aviso = textoAviso(guardado);
        controller.data = guardado; controller.rehaciendo = false;
        visor?.soltar();
        await controller.cargarInicial(); controller.onPreviewChange(); refresh();
      }, status);
    };
    const acciones = element("div", undefined, "fj-ensamble-acciones");
    acciones.append(save);
    if (controller.rehaciendo) {
      const dejar = element("button", "Dejarlo", "fj-btn"); dejar.type = "button";
      dejar.onclick = () => { controller.rehaciendo = false; refresh(); };
      acciones.append(dejar);
    }
    form.append(acciones);
    panel.append(form, add);
  }

  // ---------------- Puente de suspensión (solo en ese vehículo) ----------------
  function pintarSuspension() {
    const bridge = element("button", "Consultar suspensión del mostertruck", "fj-btn fj-btn--ghost");
    bridge.type = "button";
    const output = element("div", undefined, "fj-ensamble-simulation");
    bridge.onclick = () => controller.run(async () => {
      const result = await request("/puentes/suspension/pose", "POST", {});
      output.replaceChildren(element("p", result.signo_correcto_al_subir ? "Los amortiguadores comprimen al subir la rueda." : "Revisar: el signo de compresión no coincide al subir la rueda."));
      for (const [key, title] of [["subida_rueda", "Subida de rueda"], ["cabeceo_sobre_eje_ruedas", "Cabeceo"], ["articulacion", "Articulación"]]) {
        output.append(element("strong", title));
        for (const row of result[key] ?? []) {
          const values = Object.entries(row).filter(([, value]) => typeof value === "object")
            .map(([side, value]) => `${side}: ${value.L} mm${value.dentro ? "" : " (fuera de carrera)"}`).join(" · ");
          output.append(element("p", `${row.mm ?? row.grados}${row.mm !== undefined ? " mm" : "°"} → ${values}`));
        }
      }
      status.textContent = "Consulta completada";
    }, status);
    panel.append(bridge, output);
  }
}
