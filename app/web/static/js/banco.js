// Forja — los mandos del banco (ADR 0048): una sola barra abajo, con lo que se le puede hacer a la
// pieza, y una tira a la derecha con cómo se mira. Recibe los botones ya hechos: aquí solo se visten.

const NS = "http://www.w3.org/2000/svg";
const DIBUJOS = "/static/icons/forja-icons.svg?v=20261208";

export function icono(nombre) {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "fj-ico");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(NS, "use");
  use.setAttribute("href", `${DIBUJOS}#i-${nombre}`);
  svg.append(use);
  return svg;
}

/** Un botón (o enlace) con su dibujo. El texto del botón puede cambiar solo: el dibujo va fuera. */
export function mando(control, nombreIcono, corto = null) {
  const caja = document.createElement("span");
  caja.className = "fj-mando";
  if (corto) {
    if (!control.hasAttribute("aria-label")) control.setAttribute("aria-label", control.textContent);
    control.textContent = corto;
  }
  caja.append(control, icono(nombreIcono));
  return caja;
}

export function grupo(nombre, ...mandos) {
  const g = document.createElement("div");
  g.className = "fj-banco__grupo";
  g.setAttribute("role", "group");
  g.setAttribute("aria-label", nombre);
  g.append(...mandos);
  return g;
}

/** «Más»: abre hacia arriba y se cierra al elegir o al pulsar fuera. */
export function desplegable(texto, nombreIcono, elementos) {
  const d = document.createElement("details");
  d.className = "fj-riel__mas";
  const s = document.createElement("summary");
  s.className = "fj-btn";
  s.textContent = texto;
  const hoja = document.createElement("div");
  hoja.className = "fj-banco__hoja";
  hoja.append(...elementos);
  d.append(s, hoja);
  hoja.addEventListener("click", (ev) => { if (ev.target.closest("a, button")) d.open = false; });
  d.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && d.open) { d.open = false; s.focus(); ev.stopPropagation(); } });
  d.addEventListener("focusout", (ev) => { if (ev.relatedTarget && !d.contains(ev.relatedTarget)) d.open = false; });
  document.addEventListener("pointerdown", (ev) => { if (d.open && !d.contains(ev.target)) d.open = false; });
  return mandoDe(d, nombreIcono);
}

function mandoDe(nodo, nombreIcono) {
  const caja = document.createElement("span");
  caja.className = "fj-mando";
  caja.append(nodo, icono(nombreIcono));
  return caja;
}

/** Botón de la tira de vista: solo dibujo, con su explicación al pasar por encima. */
export function vista(nombre, nombreIcono, ayuda, alPulsar) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "fj-btn";
  b.setAttribute("aria-label", nombre);
  b.dataset.ayuda = ayuda;
  b.append(icono(nombreIcono));
  b.addEventListener("click", alPulsar);
  return b;
}
