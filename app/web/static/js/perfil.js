// Forja — panel «Perfil de impresora» (fdm-A): ver el perfil de tolerancias
// activo, generar la probeta de calibración y capturar las mediciones.
// Las funciones puras (compensar, construirMediciones) no tocan el DOM.
import { forgetSessionToken } from "./auth.js?v=20261208";
import { cabecerasConClave, describirFallo, mensajeFallo, textoFallo } from "./api.js?v=20261208";

export const GRUPOS = [
  { campo: "agujeros", titulo: "Agujeros verticales", nominales: [3, 5, 8] },
  { campo: "agujeros_horizontales", titulo: "Agujeros horizontales", nominales: [3, 5, 8] },
  { campo: "ejes", titulo: "Ejes", nominales: [3, 5, 8] },
  { campo: "ranuras", titulo: "Ranuras", nominales: [2, 3, 5] },
];
export const HOLGURAS = [0.1, 0.2, 0.3, 0.4, 0.5];

/** Medida a modelar para que la impresa mida `d` (offset = a + b·d). */
export function compensar(d, coef) {
  const a = Number(coef?.a ?? 0);
  const b = Number(coef?.b ?? 0);
  return Math.round(((d - a) / (1 + b)) * 1000) / 1000;
}

/** `{grupo: {nominal: "texto"}}` + holguras → cuerpo `mediciones` del POST.
 * Ignora campos vacíos; lanza Error si algo no es un número positivo. */
export function construirMediciones(valores, holguras = {}) {
  const mediciones = {};
  for (const { campo, nominales } of GRUPOS) {
    const lista = [];
    for (const nominal of nominales) {
      const texto = String(valores?.[campo]?.[nominal] ?? "").trim().replace(",", ".");
      if (!texto) continue;
      const medido = Number(texto);
      if (!Number.isFinite(medido) || medido <= 0) throw new Error(`Medida no válida: ${texto}`);
      lista.push({ nominal, medido });
    }
    if (lista.length) mediciones[campo] = lista;
  }
  for (const clave of ["holgura_deslizante", "holgura_presion"]) {
    const texto = String(holguras[clave] ?? "").trim();
    if (texto) mediciones[clave] = Number(texto);
  }
  return mediciones;
}

async function pedir(url, opciones = {}) {
  const resp = await fetch(url, opciones);
  if (resp.status === 401) forgetSessionToken();
  if (!resp.ok) {
    let detalle = resp.statusText;
    try { detalle = (await resp.json()).detail ?? detalle; } catch { /* no JSON */ }
    throw new Error(`${resp.status} ${typeof detalle === "string" ? detalle : JSON.stringify(detalle)}`);
  }
  return resp.json();
}

export async function postConToken(url, cuerpo) {
  const headers = await cabecerasConClave("", { "Content-Type": "application/json" });
  return pedir(url, {
    method: "POST",
    headers,
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
}

function el(tag, attrs = {}, ...hijos) {
  const nodo = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") nodo.className = v;
    else nodo.setAttribute(k, v);
  }
  for (const hijo of hijos) nodo.append(hijo);
  return nodo;
}

const NS = "http://www.w3.org/2000/svg";
const ESCALA = 7; // píxeles por milímetro del dibujo
const EXAGERA = 12; // la desviación se dibuja agrandada: una décima no se vería
const num = (v, d = 2) => Number(v).toLocaleString("es", { maximumFractionDigits: d });

/** Lo que hay que modelar para que salga `nominal`, con el perfil activo. */
export function aModelar(perfil, grupo, nominal) {
  if (grupo === "ranuras") return Math.round((nominal - Number(perfil.ranura_offset ?? 0)) * 1000) / 1000;
  const coef = { agujeros: perfil.agujero, agujeros_horizontales: perfil.agujero_horizontal ?? perfil.agujero, ejes: perfil.eje }[grupo];
  return compensar(nominal, coef);
}

/** Dibujo de un elemento de la probeta: lo pedido en claro y lo medido, exagerado, en naranja. */
function dibujo(grupo, nominal) {
  const svg = document.createElementNS(NS, "svg");
  const lado = 76;
  svg.setAttribute("viewBox", `0 0 ${lado} ${lado}`);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", `fj-probeta__dibujo fj-probeta__dibujo--${grupo}`);
  const forma = (clase) => {
    const n = document.createElementNS(NS, grupo === "ranuras" ? "rect" : "circle");
    n.setAttribute("class", clase);
    svg.append(n);
    return (mm) => {
      const w = Math.max(2, mm * ESCALA);
      const datos = grupo === "ranuras" ? { x: (lado - w) / 2, y: 10, width: w, height: 56, rx: 3 } : { cx: lado / 2, cy: lado / 2, r: w / 2 };
      for (const [k, v] of Object.entries(datos)) n.setAttribute(k, String(v));
    };
  };
  forma("pedida")(nominal);
  const medida = forma("medida");
  return { svg, medir: (mm) => { medida(nominal + (mm - nominal) * EXAGERA); svg.classList.toggle("is-medido", mm !== nominal); } };
}

/** Monta el botón y el diálogo. `abrirDocumento(id)` abre la probeta creada. */
export function iniciarPanelPerfil({ boton, dialogo, abrirDocumento }) {
  const cuerpo = dialogo.querySelector("#fj-perfil-cuerpo");
  const estado = dialogo.querySelector("#fj-perfil-estado");
  const avisar = (texto, error = false) => {
    estado.textContent = texto;
    estado.classList.toggle("is-error", error === true || error === "error");
    estado.classList.toggle("is-aviso", error === "aviso");
  };

  async function pintar() {
    cuerpo.replaceChildren(el("p", { class: "fj-dialogo__ayuda" }, "Cargando perfil…"));
    let perfil;
    try {
      perfil = await pedir("/perfiles/activo");
    } catch (err) {
      cuerpo.replaceChildren();
      avisar(textoFallo("No se pudo leer el perfil", err), true);
      return;
    }
    const form = el("div", { class: "fj-perfil" });
    form.append(el("p", { class: "fj-perfil__que" }, perfil.semilla
      ? "Valores de partida, sin medir todavía. Con una probeta impresa y un calibre, los encajes saldrán a la primera."
      : `Calibrada con ${perfil.nombre}. Cada script nuevo ya compensa lo que tu impresora encoge o engorda.`));

    const datos = el("div", { class: "fj-perfil__grid" });
    const campo = (etiqueta, id, valor, tipo = "text") => {
      const input = el("input", { id, class: "fj-input", type: tipo, value: valor ?? "" });
      if (tipo === "number") input.step = "0.01";
      datos.append(el("label", { class: "fj-campo" }, etiqueta, input));
      return input;
    };
    const nombre = campo("Nombre del perfil", "fj-perfil-nombre", perfil.nombre);
    const material = campo("Material", "fj-perfil-material", perfil.material);
    const boquilla = campo("Boquilla (mm)", "fj-perfil-boquilla", perfil.boquilla, "number");
    const capa = campo("Altura de capa (mm)", "fj-perfil-capa", perfil.altura_capa, "number");
    form.append(datos);

    const btnProbeta = el("button", { type: "button", class: "fj-btn" }, "Generar probeta");
    form.append(el("div", { class: "fj-perfil__guia" },
      el("p", {}, "Imprime la probeta con tu material de siempre y mide cada hueco con el calibre. Lo que no midas, déjalo en blanco."), btnProbeta));

    // La probeta, dibujada: cada medida se escribe en el hueco del que sale.
    const entradas = {};
    const probeta = el("div", { class: "fj-probeta" });
    for (const { campo: grupo, titulo, nominales } of GRUPOS) {
      const fila = el("fieldset", { class: "fj-probeta__grupo" }, el("legend", {}, titulo));
      entradas[grupo] = {};
      const sitio = el("div", { class: "fj-probeta__fila" });
      for (const nominal of nominales) {
        const { svg, medir } = dibujo(grupo, nominal);
        const input = el("input", { class: "fj-input", type: "text", inputmode: "decimal", placeholder: num(nominal) });
        input.setAttribute("aria-label", `${titulo}, de ${nominal} mm: medida real`);
        const pie = el("small", {}, `Se modela a ${num(aModelar(perfil, grupo, nominal))}`);
        const previo = pie.textContent;
        medir(nominal);
        input.addEventListener("input", () => {
          const medido = Number(input.value.trim().replace(",", "."));
          const vale = input.value.trim() !== "" && Number.isFinite(medido) && medido > 0;
          medir(vale ? Math.min(nominal * 1.4, Math.max(nominal * 0.6, medido)) : nominal);
          const falta = Math.round((medido - nominal) * 1000) / 1000;
          pie.textContent = !vale ? previo : falta === 0 ? "Clavado" : `${num(Math.abs(falta))} mm más ${falta > 0 ? "ancho" : "estrecho"}`;
        });
        entradas[grupo][nominal] = input;
        sitio.append(el("label", { class: "fj-probeta__hueco" }, svg, input, pie));
      }
      fila.append(sitio);
      probeta.append(fila);
    }
    form.append(probeta);
    const selectorHolgura = (etiqueta, actual) => {
      const select = el("select", { class: "fj-select" }, el("option", { value: "" }, "Sin cambio"));
      for (const h of HOLGURAS) select.append(el("option", { value: String(h) }, `${h} mm${h === actual ? " (actual)" : ""}`));
      return { select, label: el("label", { class: "fj-campo" }, etiqueta, select) };
    };
    const deslizante = selectorHolgura("El primero en el que entra solo", perfil.holgura_deslizante);
    const presion = selectorHolgura("El primero en el que entra apretando", perfil.holgura_presion);
    form.append(el("fieldset", { class: "fj-perfil__grupo" },
      el("legend", {}, "El pin suelto de 5 mm, en los agujeros marcados del .1 al .5"), deslizante.label, presion.label));

    const acciones = el("div", { class: "fj-dialogo__acciones" });
    const btnGuardar = el("button", { type: "button", class: "fj-btn fj-btn--primary" }, "Guardar y activar");
    acciones.append(btnGuardar);
    form.append(acciones);
    cuerpo.replaceChildren(form);

    btnProbeta.onclick = async () => {
      btnProbeta.disabled = true;
      avisar("Generando probeta… (unos segundos)");
      try {
        const doc = await postConToken("/perfiles/probeta");
        avisar("Probeta creada: «Calibración de tolerancias».");
        dialogo.close();
        await abrirDocumento(doc.id);
      } catch (err) {
        const f = describirFallo("No se pudo generar la probeta", err);
        avisar(f.texto, f.tipo);
      } finally {
        btnProbeta.disabled = false;
      }
    };
    btnGuardar.onclick = async () => {
      let mediciones;
      try {
        const valores = {};
        for (const [grupo, porNominal] of Object.entries(entradas)) {
          valores[grupo] = Object.fromEntries(Object.entries(porNominal).map(([n, i]) => [n, i.value]));
        }
        mediciones = construirMediciones(valores, {
          holgura_deslizante: deslizante.select.value, holgura_presion: presion.select.value,
        });
      } catch (err) {
        avisar(mensajeFallo(err), true);
        return;
      }
      const cuerpoPost = { nombre: nombre.value.trim(), material: material.value.trim() || null, mediciones };
      if (boquilla.value) cuerpoPost.boquilla = Number(boquilla.value);
      if (capa.value) cuerpoPost.altura_capa = Number(capa.value);
      btnGuardar.disabled = true;
      try {
        await postConToken("/perfiles", cuerpoPost);
        await pintar();
        avisar("Perfil guardado y activo: los scripts nuevos ya lo usan.");
      } catch (err) {
        const f = describirFallo("No se pudo guardar", err);
        avisar(f.texto, f.tipo);
      } finally {
        btnGuardar.disabled = false;
      }
    };
  }

  boton.addEventListener("click", () => {
    avisar("");
    dialogo.showModal();
    void pintar();
  });
  dialogo.querySelector("#fj-perfil-cerrar").addEventListener("click", () => dialogo.close());
}
