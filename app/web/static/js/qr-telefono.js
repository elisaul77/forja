// Forja — el código que lleva el teléfono a una página de Forja, con la dirección de este PC si hace falta
// (ADR 0053 y 0054). `ruta()` da la página; si devuelve algo vacío, `espera` dice por qué.
import { esHostLocal, normalizarHost, PUERTO_HTTPS } from "./ar-core.js?v=20261208";
import { esMano } from "./en-mano-core.js?v=20261208";
import { cargarLibreria, dibujarQr, hostGuardado, recordarHost } from "./ar-qr.js?v=20261208";

const el = (etiqueta, clase, texto = null, attrs = {}) => { const n = document.createElement(etiqueta); if (clase) n.className = clase; if (texto) n.textContent = texto; for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };

/** Ya estás en el teléfono: no hay código que escanear, se abre la página aquí mismo. */
function enEsteTelefono(ruta, espera) {
  const caja = el("div", "fj-medida__aqui"); const abrir = el("a", "fj-btn fj-btn--primary", "Abrir la cámara", { target: "_blank", rel: "noopener" }); const nota = el("p", "fj-medida__nota");
  const pintar = async () => {
    const donde = ruta(); if (donde) abrir.href = `https://${location.hostname}:${PUERTO_HTTPS}${donde}`; else abrir.removeAttribute("href");
    nota.textContent = donde ? "La primera vez el navegador avisa del certificado: es el de tu propio Forja. Pulsa «Avanzado» y «Continuar»." : espera();
  };
  caja.append(abrir, nota); void pintar(); caja.pintar = pintar; return caja;
}

export function qrTelefono({ ruta, etiqueta, espera = () => "Preparando el enlace…" }) {
  if (esMano()) return enEsteTelefono(ruta, espera);
  const caja = el("div", "fj-medida__qr"); const marco = el("div", "fj-medida__marco"); const campo = el("label", "fj-campo", "Dirección de este PC en la red");
  const entrada = el("input", "fj-input", null, { type: "text", inputmode: "url", autocomplete: "off", spellcheck: "false", placeholder: "192.168.1.…" }); campo.append(entrada);
  const nota = el("p", "fj-medida__nota"); const propio = location.hostname; campo.hidden = !esHostLocal(propio); entrada.value = hostGuardado() || "";
  const pintar = async () => {
    const host = campo.hidden ? propio : normalizarHost(entrada.value); const donde = ruta();
    if (!donde) { nota.textContent = espera(); return; }
    if (!host) { marco.replaceChildren(); nota.textContent = "Escribe la IP de este PC en tu WiFi: el teléfono no llega a «localhost»."; return; }
    try { marco.replaceChildren(dibujarQr(document, await cargarLibreria(), `https://${host}:${PUERTO_HTTPS}${donde}`, etiqueta)); nota.textContent = "Con el teléfono en tu WiFi. La primera vez avisará del certificado: es el de tu propio Forja."; }
    catch (error) { nota.textContent = `No pude dibujar el código: ${error.message}`; }
  };
  entrada.addEventListener("input", () => { const h = normalizarHost(entrada.value); if (h) recordarHost(h); void pintar(); });
  caja.append(marco, campo, nota); void pintar(); caja.pintar = pintar; return caja;
}
