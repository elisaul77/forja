// Forja — el renglón (ADR 0052): la propuesta escrita junto a la pieza, como el texto en gris de un
// editor de código. Tab la acepta, ↑ y ↓ enseñan otra, Esc la quita; y se pulsa con el dedo.
// Solo hay uno a la vez. Los textos se escriben con textContent.
import { esMano, tapado } from "./en-mano-core.js?v=20261208";

const el = (etiqueta, clase, texto) => {
  const e = document.createElement(etiqueta);
  if (clase) e.className = clase;
  if (texto !== undefined) e.textContent = texto;
  return e;
};
const boton = (clase, texto, etiqueta, alPulsar) => {
  const b = Object.assign(el("button", clase, texto), { type: "button" });
  if (etiqueta) b.setAttribute("aria-label", etiqueta);
  b.addEventListener("click", alPulsar);
  return b;
};

let vivo = null; // el renglón que manda en el teclado

/** El teclado está libre: nadie escribe ni recorre botones. */
export function tecladoLibre(caja) {
  if (document.querySelector("dialog[open]")) return false;
  const a = document.activeElement;
  return !a || a === document.body || caja?.contains(a) || a.tagName === "CANVAS";
}

export class Renglon {
  /** `alAceptar()`, `alMover(paso)`, `alDescartar()`, `alTeclear(texto)` (números; opcional). */
  constructor(contenedor, acciones) {
    this.acciones = acciones;
    this.contenedor = contenedor;
    this.numeros = "";
    this.caja = el("div", "fj-renglon");
    this.caja.hidden = true;
    this.caja.setAttribute("role", "group");
    this.caja.setAttribute("aria-label", "Propuesta de Forja");
    this.si = boton("fj-renglon__si", "", null, () => acciones.alAceptar());
    this.texto = el("span", "fj-renglon__texto");
    this.medida = el("span", "fj-renglon__medida");
    this.razon = el("span", "fj-renglon__razon");
    const tecla = el("kbd", "fj-renglon__tecla", "Tab");
    tecla.setAttribute("aria-hidden", "true");
    this.si.append(tecla, this.texto, this.medida, this.razon);
    this.otra = boton("fj-renglon__otra", "", "Otra propuesta", () => acciones.alMover(1));
    this.no = boton("fj-renglon__no", "×", "Quitar la propuesta", () => acciones.alDescartar());
    this.caja.append(this.si, this.otra, this.no);
    this.voz = el("p", "fj-visualmente-oculto");
    this.voz.setAttribute("role", "status");
    contenedor.append(this.caja, this.voz);
    this._tecla = (e) => this._alTeclear(e);
    window.addEventListener("keydown", this._tecla, true);
  }

  get visible() { return !this.caja.hidden; }

  mostrar({ texto, medida = "", razon = "", i = 0, n = 1, lugar = null, ocupado = false, soloLeer = false }) {
    if (vivo && vivo !== this) vivo.ocultar();
    vivo = this;
    this.ocupado = ocupado;
    this.soloLeer = soloLeer;
    this.texto.textContent = texto;
    this.medida.textContent = medida;
    this.medida.hidden = !medida;
    this.razon.textContent = razon;
    this.razon.hidden = !razon;
    this.caja.classList.toggle("is-ocupado", ocupado);
    this.caja.classList.toggle("is-leer", soloLeer);
    this.otra.hidden = n < 2 || ocupado || soloLeer;
    this.otra.textContent = esMano() ? `${i + 1}/${n}` : `${i + 1}/${n} ↑↓`;
    this.no.hidden = ocupado || soloLeer;
    this.caja.hidden = false;
    this.situar(lugar);
    // Mientras se dibuja cambia muchas veces por segundo: eso no se lee en voz alta.
    if (!soloLeer) this.voz.textContent = ocupado ? texto : `Propuesta: ${texto}${medida ? `, ${medida}` : ""}. Tabulador para aceptarla.`;
  }

  /** Debajo de lo que se propone, sin salirse del visor ni pisar la barra. */
  situar(lugar) {
    if (lugar !== undefined) this.lugar = lugar;
    const { clientWidth: ancho, clientHeight: alto } = this.contenedor;
    const { offsetWidth: w, offsetHeight: h } = this.caja;
    const suelo = alto - Math.max(104, tapado.abajo + 14) - h;
    const x = this.lugar ? (this.lugar.x0 + this.lugar.x1) / 2 : ancho / 2;
    const y = this.lugar ? this.lugar.y1 + 22 : suelo;
    this.caja.style.transform = `translate(${Math.round(Math.min(Math.max(x - w / 2, 12), Math.max(12, ancho - w - 12)))}px, ${Math.round(Math.min(Math.max(y, 60), Math.max(60, suelo)))}px)`;
  }

  ocultar() {
    this.caja.hidden = true;
    this.numeros = "";
    this.voz.textContent = "";
    if (vivo === this) vivo = null;
  }

  _alTeclear(e) {
    if (vivo !== this || !this.visible || this.ocupado || this.soloLeer || e.ctrlKey || e.metaKey || e.altKey || !this.contenedor.isConnected || !this.contenedor.offsetParent) return;
    if (!tecladoLibre(this.caja)) return;
    const hacer = (fn) => { e.preventDefault(); e.stopImmediatePropagation(); fn(); };
    if (e.key === "Tab" && !e.shiftKey) hacer(() => this.acciones.alAceptar());
    else if (e.key === "Enter" && !this.caja.contains(document.activeElement)) hacer(() => this.acciones.alAceptar());
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") hacer(() => this.acciones.alMover(e.key === "ArrowDown" ? 1 : -1));
    else if (e.key === "Escape") hacer(() => { if (this.numeros) { this.numeros = ""; this.acciones.alTeclear?.(""); } else this.acciones.alDescartar(); });
    else if (this.acciones.alTeclear && this.acciones.admiteNumeros?.()) {
      if (/^[0-9.,x* ]$/i.test(e.key) && (this.numeros || /[0-9]/.test(e.key))) hacer(() => { this.numeros += e.key; this.acciones.alTeclear(this.numeros); });
      else if (e.key === "Backspace" && this.numeros) hacer(() => { this.numeros = this.numeros.slice(0, -1); this.acciones.alTeclear(this.numeros); });
    }
  }

  dispose() { window.removeEventListener("keydown", this._tecla, true); this.ocultar(); this.caja.remove(); this.voz.remove(); }
}
