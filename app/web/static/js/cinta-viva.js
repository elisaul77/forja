// Forja — la cinta viva (ADR 0047). Una cinta de CAD enseña nombres de herramientas; esta
// enseña resultados. Se señala un sitio de la pieza y cada botón es la propia pieza con ese
// cambio ya hecho, calculado por el servidor. Se pasa por encima para verlo a su tamaño, se
// arrastra para cambiar la medida y se pulsa para quedárselo. O se dice con palabras.
// Los textos se escriben solo con textContent.
import * as THREE from "three";
import {
  ajustarValor, cifra, describir, futurosDe, interpretar, leerEnsayo, mover, textoEncargo, textoValor, textoVolumen,
} from "./futuros-core.js?v=20261208";
import {
  aplicarCandidatoDiseno, ensayarCambio, esCancelacion, obtenerDocumento, prepararCandidatoDiseno,
} from "./api.js?v=20261208";
import { Mano } from "./mano.js?v=20261208";
import { geometriaDe, pintarMini } from "./minis.js?v=20261208";
import { ACCIONES } from "./toolbar-actions.js?v=20261208";
import { debeIgnorarAtajo } from "./toolbar.js?v=20261208";
import { cssVarColor } from "./viewer.js?v=20261208";

const SPRITE = "/static/icons/forja-icons.svg?v=20261208";
const PX_POR_PASO = 9;
const MINI = [152, 84];

const el = (etiqueta, clase, texto) => {
  const e = document.createElement(etiqueta);
  if (clase) e.className = clase;
  if (texto !== undefined) e.textContent = texto;
  return e;
};
const boton = (clase, texto) => Object.assign(el("button", clase, texto), { type: "button" });
function icono(nombre) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "fj-cinta__icono");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const uso = document.createElementNS("http://www.w3.org/2000/svg", "use");
  uso.setAttribute("href", `${SPRITE}#i-${nombre}`);
  svg.append(uso);
  return svg;
}

export function montarCintaViva({ tabs, barra }) {
  const app = document.querySelector(".fj-app");
  const manos = new Map(); // visor -> Mano
  let mano = null;
  let sel = null;
  let tarjetas = [];
  const vistos = new Map(); // operaciones -> ensayo ya calculado, mientras se señale lo mismo
  let vistosDe = null;
  let encima = null;      // la tarjeta que se está viendo en la pieza
  let abierta = false;
  let aplicando = false;
  let enMarcha = null;    // ensayo en curso: { tarjeta, control }
  let hecho = null;       // lo último que se aplicó, con su «Deshacer»
  let recienHecho = false; // tras aplicar se ve el resultado, no la siguiente propuesta, hasta mover el cursor
  let quieto = false;     // el documento está cambiando: no se ensaya sobre la versión vieja
  let volviendo = false;  // se está volviendo a señalar el mismo sitio tras aplicar
  let apartada = false;   // la persona se fue a otra pestaña: no se le quita de las manos

  // ---------------- La línea: decirlo ----------------
  const linea = el("label", "fj-decir");
  const entradaTexto = el("input", "fj-decir__campo");
  entradaTexto.type = "text";
  entradaTexto.autocomplete = "off";
  entradaTexto.spellcheck = false;
  entradaTexto.setAttribute("aria-label", "Di qué quieres hacer con la pieza");
  const tecla = el("kbd", "fj-decir__tecla", "/");
  tecla.setAttribute("aria-hidden", "true");
  linea.append(icono("claude"), entradaTexto, tecla);

  // ---------------- La pestaña y la tira ----------------
  const pestana = boton("fj-cinta__pestana fj-viva__pestana", "");
  pestana.setAttribute("role", "tab");
  pestana.hidden = true;
  const tira = el("div", "fj-viva");
  tira.setAttribute("role", "region");
  tira.setAttribute("aria-label", "Lo que puedes hacer aquí");
  tira.hidden = true;
  const ficha = el("div", "fj-viva__ficha");
  ficha.setAttribute("role", "status");
  const pista = el("div", "fj-viva__pista");
  tira.append(ficha, pista);

  const entrada = () => tabs.tabs.get(tabs.activeId) ?? null;
  const puede = () => {
    const e = entrada();
    return Boolean(e && mano && e.viewer === mano.viewer && !aplicando && !e.viewer.soloVista && e.viewer.explosion.factor === 0
      && !e.viewer.corteActivo && !e.alSalirComparacion && !(e.mover?.alMover && !e.mover.pidiendo) && e.viewer.canSelectPiece?.() !== false && !app.classList.contains("fj-app--vitrina")
      && (tabs.panel.hidden || tabs.panelActivo !== "design"));
  };

  // ---------------- Ensayos: uno cada vez, primero lo que se está mirando ----------------
  function siguiente() {
    if (enMarcha || !abierta || quieto) return;
    const t = (encima?.pendiente && encima) || tarjetas.find((x) => x.pendiente);
    if (!t) return;
    t.pendiente = false;
    const control = new AbortController();
    enMarcha = { tarjeta: t, control };
    const pedido = t.valor;
    const deEsta = mano;
    ensayar(t, pedido, control.signal)
      .catch((error) => { if (error.name !== "AbortError" && tarjetas.includes(t) && !t.pendiente) fallar(t, error); })
      .finally(() => {
        enMarcha = null;
        t.avisar?.();
        if (deEsta === mano) siguiente();
      });
  }

  async function ensayar(t, valor, signal) {
    const { revision } = await mano.diseno();
    const operaciones = t.futuro.operaciones(valor);
    const clave = JSON.stringify(operaciones);
    let visto = vistos.get(clave);
    if (!visto) {
      const datos = leerEnsayo(await ensayarCambio(entrada().ficha.id, revision, operaciones, signal));
      if (!tarjetas.includes(t)) return;
      visto = { cabecera: datos.cabecera, geometria: geometriaDe(datos, mano.colorDe(sel.pieza), new THREE.Color(cssVarColor("--fj-accent", "#e0813c"))) };
      vistos.set(clave, visto);
      olvidarViejos();
    }
    const tope = visto.cabecera.tope === null ? null : Math.abs(visto.cabecera.tope);
    if (tope !== null) {
      t.futuro.valor.tope = tope;
      if (t.valor > tope || t.valor === valor) t.valor = tope;
    }
    t.geometria = visto.geometria;
    t.cabecera = visto.cabecera;
    t.listo = tope ?? valor;
    t.motivo = null;
    pintarTarjeta(t);
    if (encima === t) mano.mostrarFuturo(sel.pieza, t.geometria);
  }

  /** Arrastrando se ven muchos: se guardan los últimos, y siempre los que están en pantalla. */
  function olvidarViejos(hasta = 40) {
    for (const [clave, { geometria }] of vistos) {
      if (vistos.size <= hasta) return;
      if (hasta && tarjetas.some((t) => t.geometria === geometria)) continue;
      vistos.delete(clave);
      geometria.dispose();
    }
  }

  function fallar(t, error) {
    t.motivo = error.status === 409 ? "La pieza cambió: vuelve a tocarla" : error.detalle ?? error.message;
    t.listo = null;
    pintarTarjeta(t);
    if (encima === t) mano.quitarFuturo();
    // Lo que no sale se aparta al final, con su porqué. Con el cursor en la fila no se mueve nada.
    if (!pista.matches(":hover, :focus-within") && !t.deFrase && !t.tocada) pista.insertBefore(t.caja, pista.querySelector(".fj-futuro--claude"));
  }

  const pedirEnsayo = (t) => { t.pendiente = true; siguiente(); };

  // ---------------- Tarjetas ----------------
  function camaraMini(t) {
    const { camera, controls } = mano.viewer;
    const direccion = camera.position.clone().sub(controls.target).normalize();
    const esfera = t.geometria.boundingSphere ?? (t.geometria.computeBoundingSphere(), t.geometria.boundingSphere);
    if (t.futuro.entera || !sel.punto) return { direccion, centro: esfera.center, radio: esfera.radius };
    // Cerca de lo que cambia, sin perder de vista de qué pieza es.
    const { nuevo } = t.geometria.userData;
    const lugar = new THREE.Vector3(...sel.punto);
    const alcance = nuevo ? Math.min(nuevo.radius, nuevo.center.distanceTo(lugar) + nuevo.radius) : 0;
    const radio = Math.min(esfera.radius, Math.max(alcance * 1.5, esfera.radius * 0.22, 6));
    if (nuevo) lugar.lerp(nuevo.center, Math.min(1, radio / (nuevo.radius * 1.5)) * 0.8);
    return { direccion, centro: lugar.lerp(esfera.center, radio / esfera.radius * 0.35), radio };
  }

  function pintarTarjeta(t) {
    t.caja.classList.toggle("is-pensando", !t.geometria && !t.motivo);
    t.caja.classList.toggle("is-imposible", Boolean(t.motivo));
    t.ver.setAttribute("aria-disabled", String(Boolean(t.motivo)));
    if (t.campo && document.activeElement !== t.campo) t.campo.value = t.futuro.valor.opciones ? t.valor : textoValor(t.futuro.valor, t.valor);
    if (t.geometria && !t.motivo) pintarMini(t.lienzo, t.geometria, camaraMini(t));
    const v = t.futuro.valor;
    const enTope = v?.tope && t.valor >= v.tope - 1e-6;
    t.cambio.textContent = t.motivo ?? (enTope ? "es el máximo" : t.cabecera && !(t.futuro.entera && !v) ? textoVolumen(t.cabecera.volumen_antes, t.cabecera.volumen) : "");
    t.cambio.classList.toggle("is-aviso", Boolean(enTope || t.motivo));
  }

  function cambiarValor(t, valor) {
    const v = ajustarValor(t.futuro.valor, valor);
    if (v === t.valor && !t.motivo) return;
    t.valor = v;
    t.tocada = true;
    t.motivo = null;
    pintarTarjeta(t);
    pedirEnsayo(t);
  }

  function mirar(t) {
    if (encima === t || aplicando) return;
    encima = t;
    if (!t) { mano?.quitarFuturo(); return; }
    if (t.geometria && !t.motivo) mano.mostrarFuturo(sel.pieza, t.geometria);
    else mano.quitarFuturo();
    if (t.pendiente) siguiente();
  }

  function crearTarjeta(futuro, valor = futuro.valor?.defecto ?? null, deFrase = false) {
    const t = { futuro, valor, deFrase, pendiente: true, geometria: null, cabecera: null, motivo: null, listo: null };
    t.caja = el("div", "fj-futuro is-pensando");
    t.caja.dataset.futuro = futuro.id;
    t.ver = boton("fj-futuro__ver");
    t.lienzo = el("canvas", "fj-futuro__mini");
    [t.lienzo.width, t.lienzo.height] = MINI.map((n) => n * Math.min(2, Math.ceil(window.devicePixelRatio || 1)));
    t.lienzo.setAttribute("aria-hidden", "true");
    t.ver.append(t.lienzo, el("span", "fj-futuro__nombre", futuro.nombre));
    const pie = el("div", "fj-futuro__pie");
    t.cambio = el("span", "fj-futuro__cambio");
    const v = futuro.valor;
    if (v?.opciones) {
      t.campo = el("select", "fj-futuro__valor");
      for (const o of v.opciones) t.campo.append(Object.assign(el("option", "", o), { value: o }));
      t.campo.addEventListener("change", () => cambiarValor(t, t.campo.value));
    } else if (v) {
      t.campo = el("input", "fj-futuro__valor");
      t.campo.type = "text";
      t.campo.inputMode = "decimal";
      t.campo.addEventListener("focus", () => { t.campo.value = cifra(t.valor); t.campo.select(); });
      t.campo.addEventListener("blur", () => { t.campo.value = textoValor(v, t.valor); });
      t.campo.addEventListener("input", () => {
        const n = Number(t.campo.value.replace(",", "."));
        if (t.campo.value.trim() && Number.isFinite(n) && n >= v.min) cambiarValor(t, n);
      });
      t.campo.addEventListener("keydown", (e) => {
        const paso = { ArrowUp: 1, ArrowDown: -1 }[e.key];
        if (paso) { e.preventDefault(); cambiarValor(t, mover(v, t.valor, paso)); t.campo.value = cifra(t.valor); }
        if (e.key === "Enter") { e.preventDefault(); void aplicar(t); }
      });
    }
    if (t.campo) { t.campo.setAttribute("aria-label", `Medida de «${futuro.nombre}»`); pie.append(t.campo); }
    pie.append(t.cambio);
    t.caja.append(t.ver, pie);

    t.caja.addEventListener("pointerenter", () => { if (!recienHecho) mirar(t); });
    t.caja.addEventListener("pointermove", (e) => { if (recienHecho && (e.movementX || e.movementY)) { recienHecho = false; mirar(t); } });
    t.caja.addEventListener("pointerleave", () => { if (!t.arrastre) mirar(null); });
    t.caja.addEventListener("focusin", () => mirar(t));
    t.caja.addEventListener("focusout", (e) => { if (!t.caja.contains(e.relatedTarget) && !t.caja.matches(":hover")) mirar(null); });
    // Arrastrar a los lados cambia la medida; soltar no aplica nada.
    t.ver.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !v) return;
      t.arrastre = { x: e.clientX, valor: t.valor, movido: false };
      t.ver.setPointerCapture(e.pointerId);
    });
    t.ver.addEventListener("pointermove", (e) => {
      const a = t.arrastre;
      if (!a) return;
      const pasos = Math.trunc((e.clientX - a.x) / (v.opciones ? PX_POR_PASO * 3 : PX_POR_PASO));
      if (pasos) a.movido = true;
      if (a.movido) { t.caja.classList.add("is-arrastrando"); cambiarValor(t, mover(v, a.valor, pasos)); }
    });
    const soltar = () => {
      t.caja.classList.remove("is-arrastrando");
      if (t.arrastre?.movido) t.callar = true;
      t.arrastre = null;
      if (!t.caja.matches(":hover")) mirar(null);
    };
    t.ver.addEventListener("pointerup", soltar);
    t.ver.addEventListener("pointercancel", soltar);
    t.ver.addEventListener("click", () => {
      if (t.callar) { t.callar = false; return; }
      void aplicar(t);
    });
    t.ver.addEventListener("keydown", (e) => {
      const paso = { ArrowUp: 1, ArrowDown: -1 }[e.key];
      if (paso && v) { e.preventDefault(); cambiarValor(t, mover(v, t.valor, paso)); }
      const lado = { ArrowRight: "nextElementSibling", ArrowLeft: "previousElementSibling" }[e.key];
      if (lado) { e.preventDefault(); t.caja[lado]?.querySelector("button")?.focus(); }
    });
    return t;
  }

  function tarjetaSimple(clase, nombreIcono, nombre, detalle, alPulsar) {
    const caja = el("div", `fj-futuro ${clase}`);
    const ver = boton("fj-futuro__ver");
    const hueco = el("span", "fj-futuro__mini fj-futuro__mini--icono");
    hueco.append(icono(nombreIcono));
    ver.append(hueco, el("span", "fj-futuro__nombre", nombre));
    ver.addEventListener("click", alPulsar);
    const pie = el("div", "fj-futuro__pie");
    pie.append(el("span", "fj-futuro__cambio", detalle));
    caja.append(ver, pie);
    return caja;
  }

  // ---------------- Quedárselo ----------------
  async function aplicar(t) {
    if (aplicando || t.motivo) return;
    aplicando = true;
    const e = entrada();
    const id = e.ficha.id;
    const lugar = sel;
    t.caja.classList.add("is-aplicando");
    try {
      // Solo se aplica lo que se ha visto salir bien, con ese mismo valor.
      while (!t.motivo && t.listo !== t.valor) {
        encima = t;
        t.pendiente ||= enMarcha?.tarjeta !== t;
        siguiente();
        await new Promise((ok) => { t.avisar = ok; });
      }
      if (t.motivo || sel !== lugar) return;
      mano.mostrarFuturo(sel.pieza, t.geometria);
      avisar("Forjando…");
      quieto = true;
      e.localRefresh = true; // el aviso del servidor llegaría a la vez que nuestra recarga
      const texto = t.futuro.hecho(t.valor);
      const { revision, state_revision } = await mano.diseno();
      const candidato = await prepararCandidatoDiseno(id, {
        revision, state_revision, request_id: globalThis.crypto.randomUUID?.() ?? `cinta-${Date.now()}-${Math.floor(performance.now() * 1000)}`,
        operations: t.futuro.operaciones(t.valor), summary: `${t.futuro.nombre}: ${texto}`.slice(0, 500),
      });
      await aplicarCandidatoDiseno(id, candidato.id);
      await tabs.recargarTrasRevision(id, await obtenerDocumento(id));
      quieto = false;
      hecho = texto;
      entradaTexto.value = "";
      if (entrada() === e) {
        aplicando = false;
        volviendo = recienHecho = true;
        try { if (!await mano.volverA(lugar)) { mano.soltar(); recibir(null); } } finally { volviendo = false; }
      }
    } catch (error) {
      mano.quitarFuturo();
      avisar(esCancelacion(error) ? error.message : error.status === 409 && !error.detalle ? "La pieza cambió: vuelve a tocarla" : `No se pudo: ${error.detalle ?? error.message}`, true);
    } finally {
      if (e.localRefresh) { e.localRefresh = false; e.scheduler.flush(true); }
      aplicando = quieto = false;
      t.caja.classList.remove("is-aplicando");
      siguiente();
    }
  }

  async function volverAtras() {
    const e = entrada();
    const lugar = sel;
    hecho = null;
    aplicando = true;
    quieto = true;
    enMarcha?.control.abort();
    avisar("Volviendo atrás…");
    try { await barra.contexto.deshacer(); } finally { aplicando = quieto = false; }
    if (entrada() !== e) return;
    if (!lugar?.punto || !await mano.volverA(lugar)) { mano.soltar(); cerrar(); }
  }

  // ---------------- Ficha: qué es esto ----------------
  function avisar(texto, esError = false) {
    ficha.replaceChildren(el("p", `fj-viva__aviso${esError ? " is-error" : ""}`, texto));
  }

  function pintarFicha(lectura) {
    ficha.replaceChildren();
    if (hecho) {
      const fila = el("p", "fj-viva__hecho", `✓ ${hecho}`);
      const deshacer = boton("fj-btn", "Deshacer");
      deshacer.addEventListener("click", () => void volverAtras());
      ficha.append(fila, deshacer);
    }
    if (sel?.punto) {
      const { titulo, detalle } = describir(sel);
      ficha.append(el("strong", "fj-viva__titulo", titulo), el("span", "fj-viva__detalle", detalle));
    }
    if (lectura?.tipo === "senalar") ficha.append(el("strong", "fj-viva__titulo", "¿Dónde?"), el("span", "fj-viva__detalle", "Toca en la pieza el sitio donde lo quieres."));
    else if (lectura?.pedido) ficha.append(el("span", "fj-viva__aviso", `Pediste ${cifra(lectura.pedido)}; aquí se puede entre ${cifra(lectura.futuro.valor.min)} y ${cifra(lectura.futuro.valor.max)}.`));
    else if (sel?.punto && sel.tocada) ficha.append(el("span", "fj-viva__aviso", "Esta pieza se toca a sí misma en algún borde. Puedes mirar, pero Forja no cambia piezas así."));
    else if (sel?.punto && !hecho) ficha.append(el("span", "fj-viva__ayuda", "Arrastra una imagen para cambiar la medida. Pulsa para quedártela."));
  }

  // ---------------- Montar la tira ----------------
  function piezaEntera() {
    const v = mano?.viewer;
    const nombre = v?.selectedPiece ?? (v?.pieces.size === 1 ? [...v.pieces.keys()][0] : null);
    return nombre ? { pieza: nombre, caja: mano.caja(nombre) } : null;
  }

  function vaciar() {
    enMarcha?.control.abort();
    encima = null;
    mano?.quitarFuturo();
    tarjetas = [];
    if (vistosDe !== sel) { olvidarViejos(0); vistosDe = sel; }
  }

  function pintar() {
    const frase = entradaTexto.value.trim();
    const entera = piezaEntera();
    const lectura = entrada() ? interpretar(frase, sel?.punto ? sel : null, entera) : null;
    if (!sel?.punto && !lectura && !hecho) { cerrar(); return; }
    // Una frase sobre la pieza entera no necesita que se señale nada.
    if (!sel?.punto) sel = lectura?.tipo === "futuro" ? entera : null;
    vaciar();
    const cajas = [];
    const futuros = sel?.punto ? futurosDe(sel) : [];
    if (lectura?.tipo === "futuro") {
      const i = futuros.findIndex((f) => f.id === lectura.futuro.id);
      if (i >= 0) futuros.splice(i, 1);
      tarjetas.push(crearTarjeta(lectura.futuro, lectura.valor, true));
    }
    tarjetas.push(...futuros.map((f) => crearTarjeta(f)));
    cajas.push(...tarjetas.map((t) => t.caja));
    if (lectura?.tipo === "accion") {
      const accion = ACCIONES.find((a) => a.id === lectura.id);
      cajas.unshift(tarjetaSimple("fj-futuro--accion", accion.icono, accion.etiqueta, accion.tooltip, () => { olvidarFrase(); cerrar(); barra.ejecutar(accion); }));
    }
    const claude = tarjetaSimple("fj-futuro--claude", "claude", frase ? "Pedírselo a Claude" : "Otra cosa…",
      frase ? `«${frase}»` : "Dilo con tus palabras", () => {
        if (!frase) { entradaTexto.focus(); return; }
        const lugar = sel?.punto ? { pieza: sel.pieza, punto: sel.punto } : null;
        const texto = textoEncargo(frase, sel?.punto ? sel : null);
        olvidarFrase();
        cerrar();
        barra.contexto.encargo(texto, lugar).catch((error) => barra.contexto.mostrar(`No se pudo guardar el encargo: ${error.message}`, true));
      });
    if (lectura?.tipo === "encargo") cajas.unshift(claude);
    else if (sel || frase) cajas.push(claude);
    if (frase && lectura?.tipo !== "senalar") cajas[0].classList.add("is-frase");
    pista.replaceChildren(...cajas);
    pista.scrollLeft = 0;
    pintarFicha(lectura);
    for (const t of tarjetas) pintarTarjeta(t);
    abrir();
    siguiente();
  }

  const olvidarFrase = () => { entradaTexto.value = ""; };

  function abrir() {
    abierta = true;
    tira.hidden = false;
    pestana.hidden = false;
    pestana.textContent = sel?.punto ? describir(sel).titulo : "Esto";
    marcar();
  }

  function marcar() {
    pestana.classList.toggle("is-active", abierta);
    pestana.setAttribute("aria-selected", String(abierta));
    app.classList.toggle("fj-app--viva", abierta);
  }

  function plegar() {
    if (!abierta) return;
    abierta = false;
    apartada = true;
    tira.hidden = true;
    mirar(null);
    marcar();
  }

  function cerrar() {
    vaciar();
    sel = null;
    hecho = null;
    abierta = false;
    apartada = false;
    tira.hidden = true;
    pestana.hidden = true;
    pista.replaceChildren();
    marcar();
  }

  /** Llega de la mano: lo señalado, `null` (fuera de la pieza) o un estado. */
  function recibir(que) {
    // El panel Ensamble está esperando un eje: lo señalado es para él.
    const pide = entrada()?.mover?.pidiendo;
    if (pide && que !== "mirando") { if (que?.punto) pide(que); mano?.soltar(); return; }
    if (que === "mirando") {
      vaciar(); hecho = null; pista.replaceChildren(); avisar("Mirando la pieza…");
      if (!apartada) { abierta = true; tira.hidden = false; marcar(); }
      return;
    }
    if (que === "sin-servidor") {
      cerrar();
      barra.contexto.mostrar("La cinta viva necesita que se reinicie Forja: el servidor todavía es el de antes.", "aviso");
      return;
    }
    if (que && !volviendo) hecho = null;
    sel = que;
    if (!sel) {
      if (hecho || entradaTexto.value.trim()) pintar(); else cerrar();
      return;
    }
    if (apartada && !entradaTexto.value.trim()) {
      // Está en otra pestaña a propósito: se le deja la puerta abierta, sin entrar.
      vaciar(); pista.replaceChildren();
      pestana.hidden = false;
      pestana.textContent = describir(sel).titulo;
      return;
    }
    pintar();
  }

  // ---------------- Eventos ----------------
  let espera = null;
  entradaTexto.addEventListener("input", () => {
    clearTimeout(espera);
    espera = setTimeout(() => { hecho = null; pintar(); }, 180);
  });
  entradaTexto.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      clearTimeout(espera);
      const frase = entradaTexto.value.trim();
      if (!frase) return;
      if (!tarjetas[0]?.deFrase || espera) { espera = null; pintar(); }
      pista.querySelector(".is-frase .fj-futuro__ver")?.click();
    } else if (e.key === "Escape") {
      e.stopPropagation();
      clearTimeout(espera);
      if (entradaTexto.value) { olvidarFrase(); if (sel?.punto) pintar(); else cerrar(); } else entradaTexto.blur();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      pista.querySelector("button")?.focus();
    }
  });
  pestana.addEventListener("click", (e) => { e.stopPropagation(); apartada = false; if (sel) pintar(); });
  tira.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    mano?.soltar(); mano?.viewer.selectPiece(null); olvidarFrase(); cerrar();
  });
  // La rueda recorre la fila de futuros.
  pista.addEventListener("wheel", (e) => {
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || pista.scrollWidth <= pista.clientWidth) return;
    e.preventDefault();
    pista.scrollLeft += e.deltaY;
  }, { passive: false });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "/" || e.ctrlKey || e.altKey) return;
    if (debeIgnorarAtajo(e, { target: e.target, dialogoAbierto: Boolean(document.querySelector("dialog[open]")) })) return;
    if (app.classList.contains("fj-app--vitrina")) return;
    e.preventDefault();
    entradaTexto.focus();
  });

  let girando = null;
  function alGirar() {
    if (!abierta || girando) return;
    girando = requestAnimationFrame(() => {
      girando = null;
      if (!abierta || !mano) return;
      const visible = pista.getBoundingClientRect();
      for (const t of tarjetas) {
        if (!t.geometria || t.motivo) continue;
        const r = t.caja.getBoundingClientRect();
        if (r.right > visible.left && r.left < visible.right) pintarMini(t.lienzo, t.geometria, camaraMini(t));
      }
    });
  }

  function alRedibujar(e) {
    const visor = e?.viewer ?? null;
    linea.hidden = !visor;
    entradaTexto.placeholder = sel?.punto ? "¿Qué le hacemos? «agujero de 5», «más alto»…" : "Toca la pieza, o di qué quieres hacerle";
    if (visor !== (mano?.viewer ?? null)) {
      if (mano) { mano.soltar(); mano.viewer.controls.removeEventListener("change", alGirar); }
      olvidarFrase();
      cerrar();
      for (const v of manos.keys()) if (v.dispuesto) manos.delete(v);
      mano = null;
      if (visor) {
        mano = manos.get(visor) ?? new Mano(e, { puede, alSenalar: recibir });
        manos.set(visor, mano);
        visor.controls.addEventListener("change", alGirar);
      }
      return;
    }
    if (!mano) return;
    // La malla cambió por otro camino (el agente, otra pestaña, deshacer): lo medido ya no vale.
    if (!mano.vigente() && !aplicando && (sel || abierta)) { if (hecho) recibir(null); else cerrar(); return; }
    // Se quitó la selección (Esc, «Seleccionar»): se suelta también el sitio.
    if (sel?.punto && visor.selectedPiece) sel.elegida = true;
    else if (!aplicando && sel?.punto && sel.elegida) { mano.soltar(); sel = null; if (!hecho) cerrar(); }
  }

  barra.unir({ pestana, linea, tira, plegar, alRedibujar });
}
