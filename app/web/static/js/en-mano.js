// Forja — en la mano (ADR 0057). En un teléfono la pieza ocupa la pantalla entera y todo lo demás está donde
// llega el pulgar: una barra abajo, bandejas que se arrastran y una rueda que se abre bajo el dedo. Son las
// mismas acciones de siempre (toolbar-actions.js): aquí solo cambia desde dónde se cogen.
// Los textos se escriben solo con textContent.
import { icono } from "./banco.js?v=20261208";
import { dosDedos } from "./dos-dedos.js?v=20261208";
import {
  CORTES, CORTOS, DE_MIRAR, ESBELTA, EN_MANO, MODOS, PETALOS, VISTAS, alturas, apartados, bajoElDedo, dondeQueda, posicionDe, tapado,
} from "./en-mano-core.js?v=20261208";
import { medidas as textoMedidas } from "./escala-core.js?v=20261208";
import { ACCIONES } from "./toolbar-actions.js?v=20261208";
import { estadoAccion, filtrarPaleta } from "./toolbar.js?v=20261208";
import { tituloDe } from "./vitrina-core.js?v=20261208";

const el = (etiqueta, clase = "", texto = null, attrs = {}) => {
  const n = document.createElement(etiqueta);
  if (clase) n.className = clase;
  if (texto !== null) n.textContent = texto;
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};
const boton = (clase, al, attrs = {}) => { const b = el("button", clase, null, { type: "button", ...attrs }); b.addEventListener("click", al); return b; };
/** Un toque en la mano al pasar por algo. Donde no se puede, no pasa nada. */
const toque = (ms) => { try { navigator.vibrate?.(ms); } catch { /* sin motor */ } };
const accionDe = (id) => ACCIONES.find((a) => a.id === id) ?? null;
const PULSACION_MS = 190;
const DIBUJANDO = "pizarra-dibujando";

export function montarEnMano({ app, tabs, barra, cintaViva, almacen, charla, medida }) {
  const raiz = document.documentElement;
  const consulta = matchMedia(EN_MANO);
  const panel = document.getElementById("fj-panel-lateral");
  const lomo = document.getElementById("fj-lomo");
  const aviso = document.getElementById("fj-feedback");
  const lanzador = document.getElementById("fj-btn-charla");
  const conversacion = document.querySelector(".fj-charla");
  const tira = document.querySelector(".fj-viva");
  let activo = false;
  const entrada = () => tabs.tabs.get(tabs.activeId) ?? null;
  const tumbado = () => innerWidth > innerHeight;
  const enAlmacen = () => app.classList.contains("fj-app--almacen");

  // ---------------------------------------------------------------- Lo que hay siempre
  const cabeza = el("header", "fj-em-cabeza");
  const nombre = el("strong"); const detalle = el("span");
  const quien = boton("fj-em-quien", () => hojaPiezas(), { "aria-haspopup": "dialog" });
  quien.append(nombre, detalle);
  const deshacer = boton("fj-em-redondo", () => barra.ejecutar(accionDe("hist-deshacer")), { "aria-label": "Deshacer" });
  const rehacer = boton("fj-em-redondo", () => barra.ejecutar(accionDe("hist-rehacer")), { "aria-label": "Rehacer" });
  deshacer.append(icono("undo")); rehacer.append(icono("redo"));
  const salir = boton("fj-em-salir", () => modo?.salir());
  cabeza.append(quien, rehacer, deshacer, salir);

  const pie = el("nav", "fj-em-barra", null, { "aria-label": "Forja" });
  const hueco = (al) => { const b = boton("fj-em-hueco", al); b.append(el("span", "fj-em-dibujo"), el("span", "fj-em-rotulo")); return b; };
  const huecos = [0, 1, 2, 3].map((i) => hueco(() => alPulsar[i]?.()));
  let alPulsar = [];
  const marca = el("button", "fj-em-marca", null, { type: "button", "aria-label": "Herramientas", "aria-haspopup": "menu", "aria-expanded": "false" });
  marca.append(el("span", "", "◈", { "aria-hidden": "true" }));
  pie.append(huecos[0], huecos[1], marca, huecos[2], huecos[3]);

  // ---------------------------------------------------------------- Bandejas
  const bandejas = new Map(); // nodo → bandeja
  /** Convierte un nodo en una bandeja que se arrastra. `media()`: fracción de alto, o "justa" (lo que mida). */
  function bandeja(nodo, { media, cerrar }) {
    nodo.classList.add("fj-em-bandeja");
    const asa = boton("fj-em-asa", () => { if (!b.movida) b.poner(b.parada === "alta" ? "media" : "alta"); b.movida = false; }, { "aria-label": "Más alta o más baja" });
    nodo.prepend(asa);
    const util = () => innerHeight - pieDe();
    const b = {
      nodo, parada: "media", alto: 0, movida: false,
      topes() {
        if (media() !== "justa") return alturas(util(), media());
        nodo.style.setProperty("--em-alto", "auto");
        const suyo = Math.min(nodo.scrollHeight + 1, Math.round(util() * 0.78));
        nodo.style.setProperty("--em-alto", `${b.alto}px`);
        return { media: suyo, alta: suyo };
      },
      poner(parada, { ya = false } = {}) {
        const t = b.topes(); b.parada = parada; b.alto = t[parada];
        nodo.style.setProperty("--em-alto", `${b.alto}px`); nodo.dataset.parada = parada; medir(ya);
      },
      cerrar() {
        if (nodo.hidden) return;
        const listo = () => { nodo.classList.remove("is-saliendo"); cerrar(); };
        if (matchMedia("(prefers-reduced-motion: reduce)").matches) { listo(); return; }
        nodo.classList.add("is-saliendo"); medir(); setTimeout(listo, 190);
      },
    };
    bandejas.set(nodo, b);

    // Se arrastra por el asa o la cabecera, y también tirando hacia abajo de una lista que ya está arriba del todo.
    let tiro = null;
    const empezar = (y, x, blanco) => {
      const cabecera = blanco.closest(".fj-em-asa, [data-em-asa]");
      tiro = { y0: y, x0: x, alto: b.alto, asa: Boolean(cabecera), va: false, v: 0, y, t: performance.now(), blanco };
    };
    const mover = (y, x) => {
      if (!tiro) return false;
      const dy = y - tiro.y0;
      if (!tiro.va) {
        if (Math.hypot(dy, x - tiro.x0) < 7) return false;
        const rollo = tiro.blanco.closest(".fj-em-rollo");
        const puede = tiro.asa || (dy > Math.abs(x - tiro.x0) * 1.4 && (!rollo || rollo.scrollTop <= 0) && !tiro.blanco.closest("input, textarea, select, canvas"));
        if (!puede) { tiro = null; return false; }
        tiro.va = true; tiro.y0 = y; nodo.classList.add("is-tirando"); return true;
      }
      const ahora = performance.now();
      if (ahora > tiro.t) tiro.v = 0.6 * (y - tiro.y) / (ahora - tiro.t) + 0.4 * tiro.v;
      tiro.y = y; tiro.t = ahora;
      b.alto = Math.max(0, Math.min(util() - 24, tiro.alto - (y - tiro.y0)));
      nodo.style.setProperty("--em-alto", `${b.alto}px`); medir(true);
      return true;
    };
    const soltar = () => {
      const t = tiro; tiro = null; nodo.classList.remove("is-tirando");
      if (!t?.va) return;
      b.movida = true; setTimeout(() => { b.movida = false; }, 60);
      const v = performance.now() - t.t > 90 ? 0 : t.v;
      const queda = dondeQueda(b.alto, v, b.topes());
      toque(5);
      if (queda) b.poner(queda); else b.cerrar();
    };
    nodo.addEventListener("touchstart", (e) => { if (activo && !tumbado() && e.touches.length === 1) empezar(e.touches[0].clientY, e.touches[0].clientX, e.target); else tiro = null; }, { passive: true });
    nodo.addEventListener("touchmove", (e) => { if (mover(e.touches[0].clientY, e.touches[0].clientX) && e.cancelable) e.preventDefault(); }, { passive: false });
    nodo.addEventListener("touchend", soltar); nodo.addEventListener("touchcancel", soltar);
    return b;
  }

  // La de Forja: sirve para «Ver», las herramientas, las piezas abiertas…
  const hoja = el("section", "fj-em-hoja", null, { role: "dialog", "aria-labelledby": "fj-em-titulo" }); hoja.hidden = true;
  const titulo = el("h2", "", "", { id: "fj-em-titulo" });
  const cabecera = el("header", "fj-em-hoja__cabeza", null, { "data-em-asa": "" });
  const cuerpo = el("div", "fj-em-hoja__cuerpo fj-em-rollo"); const suelo = el("div", "fj-em-hoja__pie");
  cabecera.append(titulo, boton("fj-em-cerrar", () => cerrarHoja(), { "aria-label": "Cerrar" }));
  hoja.append(cabecera, cuerpo, suelo);
  let cual = null; let repintar = null;
  let media = 0.5;
  const suya = bandeja(hoja, { media: () => media, cerrar: () => { hoja.hidden = true; cual = null; repintar = null; pintar(); } });
  function cerrarHoja() { suya.cerrar(); }
  function abrirHoja(clave, { texto, alto = 0.5, parada = "media", pinta }) {
    if (cual === clave && !hoja.hidden) { cerrarHoja(); return; }
    recoger(hoja);
    cual = clave; media = alto; titulo.textContent = texto; repintar = () => pinta();
    hoja.dataset.clase = clave; hoja.classList.remove("is-saliendo"); cuerpo.replaceChildren(); suelo.replaceChildren(); hoja.hidden = false;
    pinta(); cuerpo.scrollTop = 0; suya.poner(parada); vigilar(cerrarHoja, () => !hoja.hidden && cual === clave); pintar();
  }

  const delPanel = bandeja(panel, { media: () => (tabs.panelActivo === "historial" ? 0.74 : 0.52), cerrar: () => tabs.cerrarPanel() });
  panel.querySelector(".fj-panel-lateral__header").setAttribute("data-em-asa", "");
  const deCharla = bandeja(conversacion, { media: () => 0.62, cerrar: () => charla.cerrar() });
  conversacion.querySelector(".fj-charla__cabeza").setAttribute("data-em-asa", "");
  conversacion.querySelector(".fj-charla__hilo").classList.add("fj-em-rollo");

  /** Solo hay una abierta: la que llega recoge a las demás. */
  function recoger(menos = null) {
    if (menos !== hoja && !hoja.hidden) { hoja.hidden = true; cual = null; repintar = null; }
    if (menos !== panel && !panel.hidden) tabs.cerrarPanel();
    if (menos !== conversacion && !conversacion.hidden) charla.cerrar();
    if (menos !== tira && tira && !tira.hidden) cintaViva.soltar();
    cerrarRueda();
  }
  const mirarAbrirse = (nodo, b) => new MutationObserver(() => {
    if (!activo) return;
    if (!nodo.hidden && !nodo.dataset.emAbierta) {
      nodo.dataset.emAbierta = "1"; recoger(nodo); b.poner("media"); vigilar(() => b.cerrar(), () => !nodo.hidden);
    } else if (nodo.hidden) { delete nodo.dataset.emAbierta; medir(); }
    pintar();
  }).observe(nodo, { attributes: true, attributeFilter: ["hidden"] });
  let seccion = null; // el historial necesita más sitio que los demás
  new MutationObserver(() => { if (activo && !panel.hidden && seccion !== tabs.panelActivo) { seccion = tabs.panelActivo; delPanel.poner(delPanel.parada); } }).observe(lomo, { attributes: true, attributeFilter: ["aria-pressed"], subtree: true });
  mirarAbrirse(panel, delPanel); mirarAbrirse(conversacion, deCharla);
  if (tira) {
    tira.append(boton("fj-em-cerrar fj-em-cerrar--tira", () => cintaViva.soltar(), { "aria-label": "Soltar" }));
    let habia = false;
    new MutationObserver(() => {
      if (!activo) return; const hay = !tira.hidden;
      if (hay && !habia) { recoger(tira); vigilar(() => cintaViva.soltar(), () => !tira.hidden); } habia = hay; medir(); pintar();
    }).observe(tira, { attributes: true, attributeFilter: ["hidden"] });
  }

  /** El gesto de «atrás» del teléfono cierra lo que haya abierto en vez de irse de Forja. */
  function vigilar(cerrar, sigue) {
    if (typeof CloseWatcher !== "function") return;
    try { const v = new CloseWatcher(); v.onclose = () => { if (sigue()) cerrar(); }; const fin = setInterval(() => { if (!sigue()) { clearInterval(fin); v.destroy(); } }, 400); } catch { /* ya hay uno */ }
  }

  // ---------------------------------------------------------------- El hueco para la pieza
  const pieDe = () => (raiz.classList.contains("en-mano--teclea") || tumbado() ? 0 : pie.offsetHeight);
  function medir(ya = false) {
    const visor = entrada()?.viewer;
    if (!activo) { Object.assign(tapado, { arriba: 0, derecha: 0, abajo: 0, izquierda: 0 }); for (const e of tabs.tabs.values()) e.viewer.apartar(null, { ya: true }); return; }
    const abierta = [...bandejas.values()].find((b) => !b.nodo.hidden && !b.nodo.classList.contains("is-saliendo"));
    const conTira = tira && !tira.hidden; const e = entrada();
    const animacion = e && !enAlmacen() && e.animation.mode !== "cad" ? e.animation.panel.offsetHeight + 10 : 0;
    let abajo = 0; let derecha = 0;
    if (tumbado()) {
      derecha = pie.offsetWidth + (abierta ? abierta.nodo.offsetWidth : 0);
      abajo = conTira ? tira.offsetHeight : animacion;
    } else {
      const tope = Math.round((innerHeight - pieDe()) * 0.66);
      abajo = pieDe() + (abierta ? Math.min(abierta.alto, tope) : conTira ? tira.offsetHeight : animacion);
    }
    raiz.style.setProperty("--em-tapa", `${abajo}px`);
    Object.assign(tapado, { arriba: cabeza.offsetHeight, derecha, abajo, izquierda: 0 });
    visor?.apartar(tapado, { ya });
  }

  // ---------------------------------------------------------------- La rueda
  const rueda = el("div", "fj-em-rueda", null, { role: "menu", "aria-label": "Herramientas" }); rueda.hidden = true;
  const dicho = el("p", "fj-em-rueda__dicho", null, { role: "status" });
  const todas = boton("fj-em-rueda__todas", () => { cerrarRueda(); hojaHerramientas(); }, { role: "menuitem" });
  todas.append(icono("grid"), el("span", "", "Todas las herramientas"));
  let petalos = []; let centro = null; let radio = 0; let bajo = null; let gesto = null;

  function abrirRueda() {
    if (!rueda.hidden) return;
    recoger(); const lista = PETALOS[enAlmacen() ? "almacen" : "banco"]; const r = marca.getBoundingClientRect(); const de = tumbado();
    centro = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    radio = Math.round(Math.min(152, (de ? innerHeight : innerWidth) / 2 - 42));
    petalos = lista.map((p, i) => {
      const a = accionDe(p.id); const { habilitada, motivo } = a ? estadoAccion(a, barra.estado()) : { habilitada: true, motivo: null };
      const b = boton("fj-em-petalo", () => elegir(i), { role: "menuitem" }); const donde = posicionDe(i, lista.length, radio);
      const [x, y] = de ? [donde.y, donde.x] : [donde.x, donde.y];
      b.style.cssText = `left:${centro.x}px;top:${centro.y}px;--x:${x.toFixed(1)}px;--y:${y.toFixed(1)}px;--i:${i}`;
      b.classList.toggle("is-apagado", !habilitada);
      b.append(icono(p.icono), el("span", "", p.texto));
      return { ...p, motivo: habilitada ? null : motivo, nodo: b };
    });
    todas.hidden = enAlmacen(); dicho.textContent = "";
    rueda.style.setProperty("--radio", `${radio}px`); rueda.style.setProperty("--alto", `${Math.round(radio * ESBELTA)}px`); rueda.style.setProperty("--cx", `${centro.x}px`); rueda.style.setProperty("--cy", `${centro.y}px`);
    rueda.replaceChildren(...petalos.map((p) => p.nodo), todas, dicho);
    rueda.hidden = false; bajo = null; marca.setAttribute("aria-expanded", "true"); raiz.classList.add("en-mano--rueda"); toque(12);
    vigilar(cerrarRueda, () => !rueda.hidden);
  }
  function cerrarRueda() { if (rueda.hidden) return; rueda.hidden = true; marca.setAttribute("aria-expanded", "false"); raiz.classList.remove("en-mano--rueda"); }
  function elegir(i) {
    const p = petalos[i]; if (!p) return;
    if (p.motivo) { dicho.textContent = p.motivo; return; }
    cerrarRueda();
    if (p.id === "acceso") document.getElementById("fj-btn-acceso").click(); else hacer(accionDe(p.id));
  }
  function senalar(que) {
    if (que === bajo) return;
    bajo = que; petalos.forEach((p, i) => p.nodo.classList.toggle("is-bajo", i === que)); todas.classList.toggle("is-bajo", que === "todas");
    dicho.textContent = typeof que === "number" ? petalos[que].motivo ?? petalos[que].texto : "";
    if (que !== null) toque(7);
  }
  marca.addEventListener("contextmenu", (e) => e.preventDefault());
  marca.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    marca.setPointerCapture(e.pointerId);
    if (!rueda.hidden) { gesto = { cierra: true, x: e.clientX, y: e.clientY }; return; }
    gesto = { x: e.clientX, y: e.clientY, va: false, reloj: setTimeout(abrirRueda, PULSACION_MS) };
  });
  marca.addEventListener("pointermove", (e) => {
    if (!gesto || gesto.cierra) return;
    if (!gesto.va && Math.hypot(e.clientX - gesto.x, e.clientY - gesto.y) > 12) { gesto.va = true; clearTimeout(gesto.reloj); abrirRueda(); }
    if (!gesto.va || rueda.hidden) return;
    const dx = e.clientX - centro.x; const dy = e.clientY - centro.y;
    const que = tumbado() ? bajoElDedo(dy, dx, petalos.length, radio) : bajoElDedo(dx, dy, petalos.length, radio);
    senalar(que === "todas" && todas.hidden ? null : que);
  });
  const soltarMarca = (cancelado) => {
    const g = gesto; gesto = null; if (!g) return;
    if (g.cierra) { cerrarRueda(); return; }
    clearTimeout(g.reloj);
    if (cancelado) { cerrarRueda(); return; }
    if (!g.va) { abrirRueda(); return; }          // un toque: se queda abierta y se pulsa
    const que = bajo; senalar(null);
    if (que === "todas") { cerrarRueda(); hojaHerramientas(); } else if (que === null) cerrarRueda(); else if (petalos[que].motivo) dicho.textContent = petalos[que].motivo; else elegir(que);
  };
  marca.addEventListener("pointerup", () => soltarMarca(false)); marca.addEventListener("pointercancel", () => soltarMarca(true));
  marca.addEventListener("click", (e) => { if (e.detail === 0) { if (rueda.hidden) abrirRueda(); else cerrarRueda(); } }); // teclado y lectores
  rueda.addEventListener("click", (e) => { if (e.target === rueda) cerrarRueda(); });

  /** La animación del ensamble no cabe en la barra de abajo: en el teléfono se entra a su modo directamente. */
  function hacer(a) {
    if (a.id === "ens-reproducir") { entrada()?.animation.setMode("animation"); return; }
    barra.ejecutar(a);
  }

  // ---------------------------------------------------------------- Las hojas
  const ficha = (a, texto = null, { tras = null, pulsado = null } = {}) => {
    const { habilitada, motivo } = estadoAccion(a, barra.estado());
    const b = boton("fj-em-ficha", () => {
      if (!habilitada) { decir(motivo); return; }
      toque(6); hacer(a); if (tras) tras(); else if (cual) cerrarHoja();
    });
    b.classList.toggle("is-apagado", !habilitada);
    if (pulsado !== null) b.setAttribute("aria-pressed", String(pulsado));
    b.append(icono(a.icono), el("span", "", texto ?? a.etiqueta));
    return b;
  };
  const rejilla = (...fichas) => { const r = el("div", "fj-em-rejilla"); r.append(...fichas); return r; };

  function hojaHerramientas() {
    const campo = el("input", "fj-input", null, { type: "search", placeholder: "Busca, o di qué quieres hacer", "aria-label": "Buscar una herramienta", autocomplete: "off", enterkeyhint: "go" });
    const utiles = apartados(ACCIONES).flatMap((g) => g.acciones);
    const pinta = () => {
      const texto = campo.value.trim();
      if (!texto) {
        cuerpo.replaceChildren(...apartados(ACCIONES).flatMap((g) => [el("h3", "", g.nombre), rejilla(...g.acciones.map((a) => ficha(a, CORTOS[a.id] ?? a.etiquetaCorta ?? null)))]));
      } else {
        const demirar = [...VISTAS, ...MODOS, ...DE_MIRAR].map(([id]) => accionDe(id));
        const salen = filtrarPaleta([...new Set([...utiles, ...demirar])], texto);
        const pide = boton("fj-em-pide", () => { cerrarHoja(); void charla.enviar(texto); });
        pide.append(icono("claude"), el("span", "", `Pedírselo a tu agente: «${texto}»`));
        cuerpo.replaceChildren(...(salen.length ? [rejilla(...salen.map((a) => ficha(a)))] : []), pide);
      }
    };
    abrirHoja("herramientas", { texto: "Herramientas", alto: 0.62, parada: "alta", pinta });
    if (cual !== "herramientas") return;
    campo.addEventListener("input", () => { pinta(); cuerpo.scrollTop = 0; });
    const f = el("form"); f.append(campo); f.addEventListener("submit", (e) => { e.preventDefault(); campo.blur(); cuerpo.querySelector(".fj-em-ficha:not(.is-apagado), .fj-em-pide")?.click(); });
    suelo.append(f);
  }

  /** Cada vista es tu pieza vista desde ahí, no ocho cubos iguales. */
  let retratos = { malla: null, nodo: null };
  function vistas(e) {
    if (retratos.malla === e.viewer.mesh && retratos.nodo) return retratos.nodo;
    const r = el("div", "fj-em-vistas");
    for (const [id, texto] of VISTAS) { const b = ficha(accionDe(id), texto, { tras: () => {} }); b.dataset.vista = id; r.append(b); }
    retratos = { malla: e.viewer.mesh, nodo: r };
    void import("./vistas-mini.js?v=20261208").then(({ retratar }) => retratar(e.viewer, r)).catch(() => {}); // sin dibujo se quedan los iconos
    return r;
  }

  let corte = { por: 0, donde: 0.5 };
  function hojaVer() {
    const pinta = () => {
      const e = entrada(); if (!e) { cerrarHoja(); return; }
      const v = e.viewer; const trozos = [];
      trozos.push(vistas(e));
      const modos = MODOS.filter(([id]) => id !== "ens-explosionada" || e.ficha.formato === "step");
      trozos.push(rejilla(...modos.map(([id, t]) => ficha(accionDe(id), t, {
        pulsado: estadoAccion(accionDe(id), barra.estado()).habilitada && Boolean(accionDe(id).activo?.(barra.contexto)),
        tras: () => { if (id === "vista-plano-corte" && v.corteActivo) cortar(v); pinta(); if (id === "vista-plano-corte" || id === "ens-explosionada") cuerpo.scrollTo({ top: 0, behavior: "smooth" }); },
      }))));
      if (v.corteActivo) {
        const fila = el("div", "fj-em-elige", null, { role: "group", "aria-label": "Por dónde se corta" });
        CORTES.forEach(([t], i) => { const b = boton("", () => { corte = { por: i, donde: 0.5 }; cortar(v); pinta(); }, { "aria-pressed": String(corte.por === i) }); b.textContent = t; fila.append(b); });
        trozos.unshift(tirador("Corte", corte.donde * 100, (x) => { corte.donde = x / 100; cortar(v); }), fila);
      }
      const rango = e.contenedor.querySelector(".fj-explosion__rango");
      if (rango && !rango.hidden) trozos.unshift(tirador("Separación", Number(rango.value), (x) => { rango.value = String(x); rango.dispatchEvent(new Event("input")); }));
      const informe = e.ficha.disposiciones;
      if (informe) {
        const fila = el("div", "fj-em-elige", null, { role: "group", "aria-label": "Colocación de las piezas" });
        for (const b of e.contenedor.querySelectorAll(".fj-disposiciones__botones .fj-btn")) {
          const otro = boton("", () => { b.click(); setTimeout(pinta, 50); setTimeout(pinta, 900); }, { "aria-pressed": b.getAttribute("aria-pressed") }); otro.textContent = b.textContent; fila.append(otro);
        }
        if (fila.children.length > 3) fila.className = "fj-em-tira";
        trozos.unshift(fila);
      }
      trozos.push(rejilla(...DE_MIRAR.map(([id, t]) => ficha(accionDe(id), t))));
      const junto = document.getElementById("fj-status-comparar");
      const al = el("div", "fj-em-tira", null, { role: "group", "aria-label": "Comparar tamaño" });
      for (const o of junto.options) {
        const b = boton("", () => { junto.value = o.value; junto.dispatchEvent(new Event("change")); pinta(); }, { "aria-pressed": String(junto.value === o.value) }); b.textContent = o.value ? o.textContent.replace(/^Junto a /, "") : "Nada"; al.append(b);
      }
      trozos.push(el("h3", "", "Al lado, para ver su tamaño"), al);
      const arriba = cuerpo.scrollTop; cuerpo.replaceChildren(...trozos); cuerpo.scrollTop = arriba;
    };
    abrirHoja("ver", { texto: "Ver", alto: 0.5, pinta });
  }
  function cortar(v) {
    const n = CORTES[corte.por][1]; const [a, b] = v.rangoEscena(n); const d = a + (b - a) * corte.donde;
    v.activarCorte(n.map((x) => x * d), n);
  }
  function tirador(texto, valor, al) {
    const l = el("label", "fj-em-tirador"); const r = el("input", "", null, { type: "range", min: "0", max: "100", step: "1" }); r.value = String(Math.round(valor));
    const o = el("output", "", `${r.value} %`); r.addEventListener("input", () => { o.textContent = `${r.value} %`; al(Number(r.value)); });
    l.append(el("span", "", texto), o, r); return l;
  }

  function hojaPiezas() {
    abrirHoja("piezas", { texto: "En el banco", alto: "justa", pinta() {
      const e = entrada(); const lista = el("div", "fj-em-abiertas");
      for (const [id, t] of tabs.tabs) {
        const fila = el("div", "fj-em-abierta"); const ir = boton("", () => { tabs.activar(id); cerrarHoja(); }, id === tabs.activeId ? { "aria-current": "true" } : {});
        ir.append(el("strong", "", tituloDe(t.ficha.nombre)), el("span", "", textoMedidas(t.ficha.bbox)));
        fila.append(ir, boton("fj-em-cerrar", () => { tabs.cerrar(id); if (tabs.tabs.size) { repintar?.(); suya.poner("media"); } else cerrarHoja(); }, { "aria-label": `Cerrar ${tituloDe(t.ficha.nombre)}` }));
        lista.append(fila);
      }
      const datos = ["volumen", "solidos", "valido"].map((k) => tabs.statusEls[k]?.textContent).filter(Boolean).join(" · ");
      cuerpo.replaceChildren(...(e ? [el("p", "fj-em-datos", datos)] : []), lista);
    } });
  }

  // Una pieza del almacén: lo que en el escritorio sale al pasar por encima.
  document.addEventListener("forja:celda", (ev) => {
    if (!activo) return;
    const { doc, nombre: suNombre, acciones, abrir } = ev.detail;
    abrirHoja(`celda-${doc.id}`, { texto: suNombre, alto: "justa", pinta() {
      const l = el("div", "fj-em-lista");
      const fila = (texto, al) => { const b = boton("", () => { cerrarHoja(); setTimeout(al, 200); }); b.textContent = texto; l.append(b); };
      if (!doc.papelera) fila("Abrirla", () => abrir.click());
      for (const b of acciones.children) fila(b.textContent, () => b.click());
      cuerpo.replaceChildren(l);
    } });
  });

  // ---------------------------------------------------------------- Avisos
  let reloj = null;
  function decir(texto) { aviso.hidden = false; aviso.classList.remove("is-error", "is-aviso"); aviso.textContent = texto; }
  new MutationObserver(() => {
    clearTimeout(reloj);
    // Con el dedo un aviso no puede quedarse encima de la pieza: lo dicho, dicho está.
    if (activo && !aviso.hidden && document.getElementById("fj-main").getAttribute("aria-busy") !== "true") reloj = setTimeout(() => { aviso.hidden = true; }, aviso.classList.contains("is-error") ? 9000 : 5200);
  }).observe(aviso, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["hidden", "class"] });
  aviso.addEventListener("click", (e) => { if (activo && !e.target.closest("a, button")) aviso.hidden = true; });

  // ---------------------------------------------------------------- En qué se está
  let modo = null;
  /** Lo que tiene tomado el dedo (dibujar, marcar, animar, comparar) y cómo se sale. */
  function modoDe(e) {
    if (!e) return null;
    if (e.viewer.esbozando) return { texto: "Terminar de dibujar", salir: () => e.acciones.esbozo.click() };
    if (e.notas.modo && e.notas.modo !== DIBUJANDO) return { texto: "Dejar de marcar", pista: e.notas.modo === "nota" ? "Toca la pieza donde quieras dejar la nota." : "Toca dónde quieres dibujar.", salir: () => { e.notas.cancelarModos(); pintar(); } };
    if (e.animation.mode !== "cad") return { texto: "Salir de la animación", salir: () => e.animation.setMode("cad") };
    if (e.viewer.corteActivo && cual !== "ver") return { texto: "Quitar el corte", salir: () => barra.ejecutar(accionDe("vista-plano-corte")) };
    return null;
  }
  const poner = (i, dibujo, texto, al, { pulsado = false, apagado = false } = {}) => {
    const b = huecos[i]; alPulsar[i] = al;
    if (b.dataset.dibujo !== dibujo) { b.firstChild.replaceChildren(icono(dibujo)); b.dataset.dibujo = dibujo; }
    b.lastChild.textContent = texto; b.classList.toggle("is-activo", pulsado); b.disabled = apagado;
  };
  const alternarCharla = () => { if (charla.abierta) deCharla.cerrar(); else charla.mostrar(); };
  function pintar() {
    if (!activo) return;
    const e = entrada(); const arriba = enAlmacen();
    alPulsar = [];
    if (arriba || !e) {
      if (e) poner(0, "cube", "Al banco", () => { recoger(); almacen.cerrar(); }); else poner(0, "folder", "Abrir", () => barra.ejecutar(accionDe("vista-abrir")));
      poner(1, "face", "A tu medida", () => { recoger(); barra.ejecutar(accionDe("crear-medida")); });
      poner(2, "camera", "Escanear", () => { recoger(); barra.ejecutar(accionDe("crear-traer")); });
    } else {
      const conParametros = e.parametros.tieneParametros();
      poner(0, "library", "Almacén", () => { recoger(); almacen.mostrar(); });
      poner(1, conParametros ? "sliders" : "box", conParametros ? "Ajustar" : "Piezas", () => { if (panel.hidden) tabs.abrirPanel(conParametros ? "parametros" : "piezas"); else delPanel.cerrar(); }, { pulsado: !panel.hidden });
      poner(2, "eye", "Ver", hojaVer, { pulsado: cual === "ver" });
    }
    const tono = lanzador.dataset.tono ?? ""; const sin = /\((\d+)\)/.exec(lanzador.textContent)?.[1];
    poner(3, "claude", tono === "vivo" ? "Trabajando" : "Agente", alternarCharla, { pulsado: charla.abierta });
    huecos[3].dataset.tono = tono; if (sin) huecos[3].dataset.cuenta = sin; else delete huecos[3].dataset.cuenta;
    cabeza.hidden = arriba || !e;
    if (e) {
      nombre.textContent = tituloDe(e.ficha.nombre);
      detalle.textContent = tabs.statusEls.bbox.textContent + (tabs.tabs.size > 1 ? ` · ${tabs.tabs.size} abiertas` : "");
      for (const [b, id] of [[deshacer, "hist-deshacer"], [rehacer, "hist-rehacer"]]) b.hidden = !estadoAccion(accionDe(id), barra.estado()).habilitada;
      const antes = modo?.texto; modo = modoDe(e); if (modo?.pista && modo.texto !== antes) decir(modo.pista); else if (!modo && e?.notas.modo === DIBUJANDO && aviso.textContent.startsWith("Toca dónde")) aviso.hidden = true; salir.hidden = !modo; salir.textContent = modo?.texto ?? ""; cabeza.classList.toggle("is-modo", Boolean(modo));
    }
    medir();
  }
  let pendiente = null;
  const pronto = () => { pendiente ??= requestAnimationFrame(() => { pendiente = null; pintar(); }); };
  barra.alRedibujar(pronto);
  new MutationObserver(pronto).observe(app, { attributes: true, attributeFilter: ["class"] });
  new MutationObserver(pronto).observe(lanzador, { attributes: true, childList: true, characterData: true, subtree: true });
  // Los modos del visor se notan en las clases de su caja.
  new MutationObserver(pronto).observe(document.getElementById("fj-main"), { attributes: true, attributeFilter: ["class", "aria-pressed"], subtree: true });

  dosDedos(document.getElementById("fj-main"), () => { const e = entrada(); return e && !app.classList.contains("fj-app--vitrina") && (e.viewer.esbozando || e.notas.modo === DIBUJANDO) ? e.viewer : null; });

  // Dos dedos, un toque: deshacer. Tres: rehacer.
  let dedos = null;
  const principal = document.getElementById("fj-main");
  principal.addEventListener("touchstart", (e) => {
    if (!activo || enAlmacen() || !e.target.closest("canvas") || app.classList.contains("fj-app--vitrina")) { dedos = null; return; }
    if (e.touches.length === 1) dedos = { n: 1, t: performance.now(), p: [[e.touches[0].clientX, e.touches[0].clientY]], movido: false };
    else if (dedos) { dedos.n = Math.max(dedos.n, e.touches.length); dedos.p = [...e.touches].map((t) => [t.clientX, t.clientY]); }
  }, { passive: true, capture: true });
  principal.addEventListener("touchmove", (e) => { if (dedos?.n > 1) for (const [i, t] of [...e.touches].entries()) if (dedos.p[i] && Math.hypot(t.clientX - dedos.p[i][0], t.clientY - dedos.p[i][1]) > 14) dedos.movido = true; }, { passive: true, capture: true });
  principal.addEventListener("touchend", (e) => {
    if (!dedos || e.touches.length) return; const d = dedos; dedos = null;
    if (d.n < 2 || d.movido || performance.now() - d.t > 260) return;
    const a = accionDe(d.n === 2 ? "hist-deshacer" : "hist-rehacer"); if (!estadoAccion(a, barra.estado()).habilitada) return;
    toque(10); barra.ejecutar(a);
  }, { capture: true });

  // ---------------------------------------------------------------- Teclado en pantalla
  const escribe = (n) => n?.matches?.("textarea, input:not([type=range], [type=checkbox], [type=radio], [type=file], [type=button])") && matchMedia("(pointer: coarse)").matches;
  const alEscribir = () => {
    if (!activo) return; const si = Boolean(escribe(document.activeElement));
    if (si === raiz.classList.contains("en-mano--teclea")) return;
    raiz.classList.toggle("en-mano--teclea", si);
    const b = [...bandejas.values()].find((x) => !x.nodo.hidden); if (b) b.poner(si && b.nodo.contains(document.activeElement) ? "alta" : b.parada); else medir();
  };
  document.addEventListener("focusin", alEscribir); document.addEventListener("focusout", () => setTimeout(alEscribir, 60));

  // ---------------------------------------------------------------- Entrar y salir
  function aplicar() {
    const antes = activo; activo = consulta.matches;
    raiz.classList.toggle("en-mano", activo); raiz.classList.toggle("en-mano--tumbado", activo && tumbado());
    if (activo) {
      if (lomo.parentElement !== panel) panel.querySelector(".fj-panel-lateral__header").after(lomo);
      for (const s of panel.querySelectorAll(".fj-panel-lateral__seccion")) s.classList.add("fj-em-rollo");
      for (const b of bandejas.values()) if (!b.nodo.hidden) b.poner(b.parada, { ya: true });
      pintar();
    } else if (antes) { cerrarRueda(); hoja.hidden = true; cual = null; panel.after(lomo); raiz.style.removeProperty("--em-tapa"); medir(); }
  }
  document.body.append(cabeza, pie, hoja, rueda);
  consulta.addEventListener("change", aplicar); window.addEventListener("resize", () => { if (activo) aplicar(); });
  aplicar();
  return { get activo() { return activo; }, pintar };
}
