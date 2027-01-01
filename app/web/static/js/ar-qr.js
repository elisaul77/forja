// Forja — diálogo «En mi espacio»: un QR que lleva el teléfono directo a la
// pieza en realidad aumentada (`/static/ar.html?doc=<id>` por el proxy HTTPS).
//
// El QR se dibuja en el navegador con la librería vendorizada
// `vendor/qrcode/qrcode.js` (qrcode-generator 1.4.4, MIT), cargada solo al
// abrir el diálogo. Si el visor está abierto por `localhost`, el teléfono no
// puede llegar: se pide una vez la dirección del PC en la red y se recuerda
// en este navegador (nunca viaja al servidor ni queda en el repo).

import { esMano } from "./en-mano-core.js?v=20261208";
import { enlaceEspacio, esHostLocal, normalizarHost } from "./ar-core.js?v=20261208";

const CLAVE_HOST = "forja.ar.host";
const SVG = "http://www.w3.org/2000/svg";
let cargaQr = null;

export function cargarLibreria(doc = document) {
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

export function dibujarQr(doc, qrcode, texto, etiqueta = "Código QR para abrir la pieza en el teléfono") {
  const qr = qrcode(0, "M");
  qr.addData(texto);
  qr.make();
  const n = qr.getModuleCount();
  const margen = 4;
  const svg = doc.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", `0 0 ${n + margen * 2} ${n + margen * 2}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", etiqueta);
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

export function hostGuardado() {
  try { return normalizarHost(localStorage.getItem(CLAVE_HOST)); } catch { return null; }
}

export function recordarHost(host) { try { localStorage.setItem(CLAVE_HOST, host); } catch { /* sin almacenamiento */ } }

/** Abre (creándolo la primera vez) el diálogo con el QR de la pieza `ficha`. */
export function abrirDialogoEspacio(doc, ficha, hostnameVisor = globalThis.location?.hostname) {
  // ADR 0057: en el propio teléfono no hay código que escanear.
  const directo = esMano() && !esHostLocal(hostnameVisor) ? enlaceEspacio(hostnameVisor, ficha.id) : null;
  if (directo) { globalThis.open(directo, "_blank", "noopener"); return null; }
  let dialogo = doc.getElementById("fj-dialogo-espacio");
  if (!dialogo) {
    dialogo = el(doc, "dialog", { id: "fj-dialogo-espacio", class: "fj-dialogo fj-dialogo--espacio" });
    doc.body.append(dialogo);
    dialogo.addEventListener("click", (e) => { if (e.target === dialogo) dialogo.close(); });
  }

  const titulo = el(doc, "h3", {}, "Pruébala en tu espacio");
  const pieza = el(doc, "p", { class: "fj-espacio__entrada" },
    ficha.nombre ? `Mira «${ficha.nombre}» a tamaño real sobre tu mesa antes de imprimirla.` : "Mira la pieza a tamaño real sobre tu mesa antes de imprimirla.");
  const marco = el(doc, "div", { class: "fj-espacio__qr" });
  const paso = (texto, detalle) => el(doc, "li", {}, el(doc, "strong", {}, texto), el(doc, "span", {}, detalle));
  const pasos = el(doc, "ol", { class: "fj-espacio__pasos" },
    paso("Apunta la cámara del teléfono al código", "Con el teléfono en la misma WiFi que este equipo."),
    paso("Acepta el aviso del certificado", "Solo la primera vez: «Avanzado» y luego «Continuar». El certificado es de tu propio Forja."),
    paso("Pulsa «Ver en mi espacio»", "Apunta a la mesa o al suelo y toca para posar la pieza."),
  );
  const requisito = el(doc, "p", { class: "fj-dialogo__ayuda" }, "Funciona en Chrome de un Android con ARCore.");
  const guia = el(doc, "div", { class: "fj-espacio__guia" }, pasos, requisito);
  const cuadro = el(doc, "div", { class: "fj-espacio__cuadro" }, marco, guia);
  const enlace = el(doc, "a", { class: "fj-espacio__url", target: "_blank", rel: "noopener" });
  const ayuda = el(doc, "p", { class: "fj-espacio__aviso", role: "status" });
  const entrada = el(doc, "input", {
    type: "text", inputmode: "url", autocomplete: "off", spellcheck: "false", class: "fj-input",
    placeholder: "192.168.1.…", "aria-label": "Dirección de este PC en la red",
  });
  const campo = el(doc, "label", { class: "fj-campo" }, "Dirección de este PC en la red", entrada);
  const copiar = el(doc, "button", { type: "button", class: "fj-btn fj-btn--ghost" }, "Copiar enlace");
  const cerrar = el(doc, "button", { type: "button", class: "fj-btn fj-btn--primary" }, "Listo");
  const acciones = el(doc, "div", { class: "fj-dialogo__acciones" }, copiar, cerrar);
  const cuerpo = el(doc, "div", { class: "fj-dialogo__form" }, titulo, pieza, campo, ayuda, cuadro, enlace, acciones);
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
      cuadro.hidden = true;
      ayuda.textContent = "Abriste Forja por «localhost», que el teléfono no alcanza. Escribe la IP de este PC en tu WiFi y la recuerdo.";
      return;
    }
    enlace.textContent = url;
    enlace.setAttribute("href", url);
    cuadro.hidden = false;
    ayuda.textContent = "";
    try {
      marco.replaceChildren(dibujarQr(doc, await cargarLibreria(doc), url));
    } catch (e) {
      marco.replaceChildren();
      ayuda.textContent = `No pude dibujar el QR (${e.message}); usa el enlace.`;
    }
  };

  entrada.addEventListener("input", () => {
    const host = normalizarHost(entrada.value);
    if (host) recordarHost(host);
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
