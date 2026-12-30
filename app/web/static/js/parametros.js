// Forja — panel de parámetros de un script paramétrico (Fase 5C).
// Mismo endpoint que la herramienta MCP `parametros` (contrato Fase 5: la UI
// y el MCP comparten UN endpoint): GET para leer el esquema, POST (con token)
// para re-calcular. Cada cambio se agrupa 300 ms antes de enviarse; si llega
// otro cambio mientras el servidor re-calcula, se envía uno solo al terminar
// con los últimos valores.
import { aplicarParametros, obtenerParametros, esCancelacion, pintarEstado, textoAviso, textoFallo } from "./api.js?v=20261208";
import { nombreHumano } from "./mover-core.js?v=20261208";
import { renderizarCotas } from "./cotas.js?v=20261208";

const panelParametros = document.getElementById("fj-panel-parametros");
const ESPERA_MS = 300;

function formatoMs(ms) {
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`;
}

export class ForjaParametrosControlador {
  constructor(docId, alCambiar) {
    this.docId = docId;
    this.esquema = {};
    this.valores = {};
    // Llamado tras un re-cálculo exitoso (tabs.js recarga malla/ficha/notas);
    // devuelve los ms que tardó en bajar la malla.
    this._alCambiar = alCambiar;
    this._temporizador = null;
    this._enVuelo = false;
    this._pendiente = false;
    this.estado = "";
    this.error = false;
    this._estadoEl = null;
  }

  async cargarInicial() {
    const datos = await obtenerParametros(this.docId);
    this.esquema = datos.esquema ?? {};
    this.valores = { ...(datos.valores ?? {}) };
  }

  tieneParametros() {
    return Object.keys(this.esquema).length > 0;
  }

  ocupado() {
    return this._temporizador !== null || this._enVuelo || this._pendiente ||
      (panelParametros.contains(document.activeElement) && document.activeElement?.matches("input"));
  }

  destruir() {
    clearTimeout(this._temporizador);
    this._estadoEl = null;
  }

  programar(nombre, valor) {
    this.valores[nombre] = valor;
    clearTimeout(this._temporizador);
    this._temporizador = setTimeout(() => this._enviar(), ESPERA_MS);
  }

  /** `tipo`: true/"error" = fallo, "aviso" = neutro (no cambió nada / canceló), false = éxito. */
  _mostrarEstado(texto, tipo = false) {
    const clase = tipo === "aviso" ? "aviso" : tipo ? "error" : "";
    this.estado = texto;
    this.error = clase === "error";
    this.tipoEstado = clase;
    pintarEstado(this._estadoEl, texto, clase);
  }

  async _enviar() {
    this._temporizador = null;
    if (this._enVuelo) {
      this._pendiente = true;
      return;
    }
    this._enVuelo = true;
    this._mostrarEstado("Recalculando…");
    const inicio = performance.now();
    try {
      const respuesta = await aplicarParametros(this.docId, { ...this.valores });
      const msMalla = await this._alCambiar(respuesta);
      const total = performance.now() - inicio;
      if (!this._pendiente) this.valores = { ...respuesta.valores };
      const aviso = textoAviso(respuesta);
      if (aviso) {
        // El servidor recalculó, pero nada cambió: decirlo con su texto, no fingir un cambio.
        this._mostrarEstado(aviso, "aviso");
      } else {
        this._mostrarEstado(
          `Lista en ${formatoMs(total)}`
        );
        if (this._estadoEl) this._estadoEl.title = `Servidor ${formatoMs(respuesta.ms)} · malla ${formatoMs(msMalla ?? 0)}`;
      }
    } catch (err) {
      if (esCancelacion(err)) this._mostrarEstado(err.message, "aviso");
      else this._mostrarEstado(textoFallo(`No se pudo recalcular`, err), true);
    } finally {
      this._enVuelo = false;
      if (this._pendiente) {
        this._pendiente = false;
        this._enviar();
      }
    }
  }
}

function crearCampo(controlador, nombre, def) {
  const fila = document.createElement("div");
  fila.className = "fj-param";

  const etiqueta = document.createElement("label");
  etiqueta.className = "fj-param__etiqueta";
  etiqueta.textContent = nombreHumano(nombre);
  etiqueta.title = nombre;

  const controles = document.createElement("div");
  controles.className = "fj-param__controles";

  const numero = document.createElement("input");
  numero.type = "number";
  numero.className = "fj-input fj-param__numero";
  numero.step = def.paso ?? "any";
  if (def.min !== undefined) numero.min = def.min;
  if (def.max !== undefined) numero.max = def.max;
  numero.value = controlador.valores[nombre] ?? def.valor;
  numero.id = `fj-param-${nombre}`;
  etiqueta.htmlFor = numero.id;
  const cifra = document.createElement("span");
  cifra.className = "fj-param__cifra";
  cifra.append(numero, def.unidad ?? "");
  const cabeza = document.createElement("div");
  cabeza.className = "fj-param__cabeza";
  cabeza.append(etiqueta, cifra);
  fila.appendChild(cabeza);

  let deslizador = null;
  if (def.min !== undefined && def.max !== undefined) {
    deslizador = document.createElement("input");
    deslizador.type = "range";
    deslizador.className = "fj-param__deslizador";
    deslizador.min = def.min;
    deslizador.max = def.max;
    deslizador.step = def.paso ?? "any";
    deslizador.value = numero.value;
    deslizador.setAttribute("aria-label", `${nombre} (deslizador)`);
    deslizador.addEventListener("input", () => {
      numero.value = deslizador.value;
      pintar();
      controlador.programar(nombre, Number(deslizador.value));
    });
    const carril = document.createElement("div");
    carril.className = "fj-param__carril";
    carril.style.setProperty?.("--serie", `${100 * (def.valor - def.min) / (def.max - def.min || 1)}%`);
    carril.append(deslizador);
    controles.appendChild(carril);
  }

  numero.addEventListener("change", () => {
    const valor = Number(numero.value);
    const fueraDeRango =
      numero.value === "" ||
      !Number.isFinite(valor) ||
      (def.min !== undefined && valor < def.min) ||
      (def.max !== undefined && valor > def.max);
    numero.classList.toggle("is-error", fueraDeRango);
    if (fueraDeRango) {
      controlador._mostrarEstado(`${nombreHumano(nombre)}: ${def.min === undefined ? `como mucho ${def.max}` : def.max === undefined ? `al menos ${def.min}` : `entre ${def.min} y ${def.max}`}`, true);
      return;
    }
    if (deslizador) deslizador.value = numero.value;
    pintar();
    controlador.programar(nombre, valor);
  });
  // Lo que se ha movido se nota, y siempre se puede volver a la medida con la que nació la pieza.
  const volver = document.createElement("button");
  volver.type = "button";
  volver.className = "fj-param__volver";
  volver.textContent = `Volver a ${def.valor}`;
  volver.addEventListener("click", () => {
    numero.value = def.valor;
    if (deslizador) deslizador.value = def.valor;
    numero.classList.remove("is-error");
    pintar();
    controlador.programar(nombre, def.valor);
  });
  function pintar() {
    volver.hidden = Number(numero.value) === Number(def.valor);
    fila.classList.toggle("is-cambiado", !volver.hidden);
    if (deslizador) deslizador.style.setProperty?.("--hecho", `${100 * (Number(numero.value) - def.min) / (def.max - def.min || 1)}%`);
  }
  pintar();
  controles.appendChild(volver);
  fila.appendChild(controles);

  if (def.desc) {
    const ayuda = document.createElement("div");
    ayuda.className = "fj-param__desc";
    ayuda.textContent = def.desc;
    fila.appendChild(ayuda);
  }
  return fila;
}

export function renderizarPanelParametros(controlador) {
  panelParametros.textContent = "";
  controlador._estadoEl = null;
  if (!controlador.tieneParametros()) {
    const vacio = document.createElement("div");
    vacio.className = "fj-panel-lateral__vacio";
    vacio.textContent =
      "Esta pieza no trae medidas que se puedan mover. Las tienen las que nacen de un script " +
      "con PARAMETROS = {...} y construir(params). A las demás se les cambia el tamaño tocándolas en el visor.";
    panelParametros.appendChild(vacio);
    return;
  }
  for (const [nombre, def] of Object.entries(controlador.esquema)) {
    panelParametros.appendChild(crearCampo(controlador, nombre, def));
  }
  const estado = document.createElement("div");
  estado.className = "fj-param__estado";
  estado.setAttribute("role", "status");
  panelParametros.appendChild(estado);
  controlador._estadoEl = estado;
  controlador._mostrarEstado(controlador.estado || "Mueve una medida y la pieza se vuelve a forjar.", controlador.error);
  // F23a: cotas del plano; las ligadas a un parámetro se editan aquí mismo.
  const cotasEl = document.createElement("div");
  cotasEl.className = "fj-cotas";
  panelParametros.appendChild(cotasEl);
  renderizarCotas(cotasEl, controlador.docId, async (respuesta) => {
    controlador.valores = { ...respuesta.valores };
    await controlador._alCambiar(respuesta);
    renderizarPanelParametros(controlador);
  }, (etiquetas) => controlador.alListarCotas?.(etiquetas));
}
