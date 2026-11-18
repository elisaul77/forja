// Forja — diálogo «En mi espacio»: un QR que lleva el teléfono directo a la
// pieza en realidad aumentada (`/static/ar.html?doc=<id>` por el proxy HTTPS).
//
// El QR se dibuja en el navegador con la librería vendorizada
// `vendor/qrcode/qrcode.js` (qrcode-generator 1.4.4, MIT), cargada solo al
// abrir el diálogo. Si el visor está abierto por `localhost`, el teléfono no
// puede llegar: se pide una vez la dirección del PC en la red y se recuerda
// en este navegador (nunca viaja al servidor ni queda en el repo).

import { enlaceEspacio, esHostLocal, normalizarHost } from "./ar-core.js";

const CLAVE_HOST = "forja.ar.host";
const SVG = "http://www.w3.org/2000/svg";
let cargaQr = null;

function cargarLibreria(doc) {
  if (globalThis.qrcode) return Promise.resolve(globalThis.qrcode);
  cargaQr ??= new Promise((resolver, rechazar) => {
    const s = doc.createElement("script");
    s.src = "/static/vendor/qrcode/qrcode.js";
    s.onload = () => resolver(globalThis.qrcode);
    s.onerror = () => { cargaQr = null; rechazar(new Error("no se pudo cargar el generador de QR")); };
    doc.head.append(s);
  });
  return cargaQr;
}

function dibujarQr(doc, qrcode, texto) {
  const qr = qrcode(0, "M");
  qr.addData(texto);
  qr.make();
  const n = qr.getModuleCount();
  const margen = 4;
  const svg = doc.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", `0 0 ${n + margen * 2} ${n + margen * 2}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Código QR para abrir la pieza en el teléfono");
  svg.setAttribute("shape-rendering", "crispEdges");
  const fondo = doc.createElementNS(SVG, "rect");
  fondo.setAttribute("width", "100%");
  fondo.setAttribute("height", "100%");
  fondo.setAttribute("fill", "#fff");
  let d = "";
  for (let f = 0; f < n; f++) {
    for (let c = 0; c < n; c++) if (qr.isDark(f, c)) d += `M${c + margen} ${f + margen}h1v1h-1z`;
  }
  const modulos = doc.createElementNS(SVG, "path");
  modulos.setAttribute("d", d);
  modulos.setAttribute("fill", "#000");
  svg.append(fondo, modulos);
  return svg;
}

function el(doc, etiqueta, attrs = {}, ...hijos) {
  const nodo = doc.createElement(etiqueta);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") nodo.className = v; else nodo.setAttribute(k, v);
  }
  nodo.append(...hijos);
  return nodo;
}

function hostGuardado() {
  try { return normalizarHost(localStorage.getItem(CLAVE_HOST)); } catch { return null; }
}

/** Abre (creándolo la primera vez) el diálogo con el QR de la pieza `ficha`. */
export function abrirDialogoEspacio(doc, ficha, hostnameVisor = globalThis.location?.hostname) {
  let dialogo = doc.getElementById("fj-dialogo-espacio");
  if (!dialogo) {
    dialogo = el(doc, "dialog", { id: "fj-dialogo-espacio", class: "fj-dialogo fj-dialogo--espacio" });
    doc.body.append(dialogo);
    dialogo.addEventListener("click", (e) => { if (e.target === dialogo) dialogo.close(); });
  }

  const titulo = el(doc, "h3", {}, "Ver en mi espacio");
  const pieza = el(doc, "p", { class: "fj-dialogo__ayuda" }, ficha.nombre || "");
  const marco = el(doc, "div", { class: "fj-espacio__qr" });
  const enlace = el(doc, "a", { class: "fj-espacio__url", target: "_blank", rel: "noopener" });
  const ayuda = el(doc, "p", { class: "fj-dialogo__ayuda" });
  const entrada = el(doc, "input", {
    type: "text", inputmode: "url", autocomplete: "off", spellcheck: "false",
    placeholder: "192.168.1.…", "aria-label": "Dirección de este PC en la red",
  });
  const campo = el(doc, "label", { class: "fj-campo" }, "Dirección de este PC en la red", entrada);
  const copiar = el(doc, "button", { type: "button", class: "fj-btn" }, "Copiar enlace");
  const cerrar = el(doc, "button", { type: "button", class: "fj-btn" }, "Cerrar");
  const acciones = el(doc, "div", { class: "fj-dialogo__acciones" }, copiar, cerrar);
  const cuerpo = el(doc, "div", { class: "fj-dialogo__form" }, titulo, pieza, marco, enlace, campo, ayuda, acciones);
  dialogo.replaceChildren(cuerpo);

  const hostVisorSirve = !esHostLocal(hostnameVisor);
  campo.hidden = hostVisorSirve;
  entrada.value = hostGuardado() || "";

  const pintar = async () => {
    const host = hostVisorSirve ? hostnameVisor : normalizarHost(entrada.value);
    const url = host ? enlaceEspacio(host, ficha.id) : null;
    copiar.disabled = !url;
    if (!url) {
      marco.replaceChildren();
      enlace.textContent = "";
      enlace.removeAttribute("href");
      ayuda.textContent = "Abriste Forja por «localhost», que el teléfono no alcanza. Escribe la IP de este PC en tu WiFi y la recuerdo.";
      return;
    }
    enlace.textContent = url;
    enlace.setAttribute("href", url);
    ayuda.textContent = "Escanéalo con la cámara del teléfono (misma WiFi). La primera vez Chrome avisa del certificado local: «Avanzado» → «Continuar».";
    try {
      marco.replaceChildren(dibujarQr(doc, await cargarLibreria(doc), url));
    } catch (e) {
      marco.replaceChildren();
      ayuda.textContent = `No pude dibujar el QR (${e.message}); usa el enlace.`;
    }
  };

  entrada.addEventListener("input", () => {
    const host = normalizarHost(entrada.value);
    if (host) { try { localStorage.setItem(CLAVE_HOST, host); } catch { /* sin almacenamiento */ } }
    pintar();
  });
  copiar.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(enlace.getAttribute("href"));
      copiar.textContent = "Copiado";
    } catch { copiar.textContent = "Cópialo a mano"; }
  });
  cerrar.addEventListener("click", () => dialogo.close());

  pintar();
  if (!dialogo.open) dialogo.showModal();
  return dialogo;
}
