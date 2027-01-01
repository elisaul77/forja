// Forja — hablar con tu agente (ADR 0055): una columna que está siempre, en el almacén, en el banco y en
// «A tu medida». Lo que pides, cada paso que da mientras lo da, lo que contesta y la pieza, ya dibujada.
// Cada diseño tiene su conversación (ADR 0061): se ve la de lo que hay delante, y cambia con ello.
import { esMano } from "./en-mano-core.js?v=20261208";
import { DICE_MARCA, EN_BLANCO, decirEstado, decirIdea, decirPlan, enManos, enMarcha, hiloDe, huella, marcaDe, novedades, otras, reloj, tituloRama, turnos, ultimo } from "./charla-core.js?v=20261208";
import { retrato } from "./retrato.js?v=20261208";
import { activarRama, listarRamas } from "./ramas.js?v=20261208";
import { NIVELES, conQue, nombreModelo, queFalta } from "./claude-core.js?v=20261208";
import { cabecerasConClave } from "./api.js?v=20261208";
import { haceCuanto } from "./almacen-core.js?v=20261208";
import { mandosClaude } from "./claude-mandos.js?v=20261208";

const ABIERTA = "forja-charla"; const FRASE = "quédate a la escucha en Forja"; const ORDEN = "sh scripts/agente.sh";
const el = (etiqueta, clase = "", texto = null, attrs = {}) => { const n = document.createElement(etiqueta); if (clase) n.className = clase; if (texto !== null) n.textContent = texto; for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
const boton = (texto, clase, al, attrs = {}) => { const b = el("button", clase, texto, { type: "button", ...attrs }); b.addEventListener("click", al); return b; };
const limpio = (n) => (n ?? "").replace(/\.(stl|step|stp)$/i, "").replaceAll("_", " ");
async function copiar(texto, b) {
  try { await navigator.clipboard.writeText(texto); } catch { const t = el("textarea"); t.value = texto; document.body.append(t); t.select(); document.execCommand("copy"); t.remove(); }
  const antes = b.textContent; b.textContent = "Copiado"; setTimeout(() => { b.textContent = antes; }, 1600);
}

/**
 * `contexto()`: de qué se habla ahora, `{ sobre, documento, pieza, nombre, etiqueta }`. `alLlegar(entrada, tipo)`:
 * llega una respuesta («respuesta») o una versión nueva («version») a la conversación que se está viendo.
 * `alMarcar(Map documento → { marca, ultimo, t })`: cómo van todas, para las pestañas y el almacén.
 */
export function montarCharla({ app, lanzador, contexto, nombreDe, abrir, probarse, alLlegar, alMarcar, mezclar = null }) {
  const raiz = el("aside", "fj-charla", null, { "aria-label": "Tu agente" }); raiz.hidden = true;
  const titulo = el("h2", "", "Una pieza nueva"); const estado = el("p", "fj-charla__estado", null, { role: "status" });
  const vaciar = boton("Vaciar", "fj-btn fj-btn--ghost", () => void olvidar(), { title: "Borra esta conversación. Tus piezas no se tocan." });
  const nueva = boton("+", "fj-btn fj-btn--ghost fj-btn--icon", () => { fijar({ sobre: "libre", hilo: EN_BLANCO, etiqueta: "Una pieza nueva" }); if (!esMano()) campo.focus(); }, { title: "Empieza otra pieza, con su propia conversación", "aria-label": "Empezar otra pieza" });
  const vecinas = el("nav", "fj-charla__otras", null, { "aria-label": "Otras conversaciones" }); vecinas.hidden = true;
  const cabecera = el("header", "fj-charla__cabeza"); const quien = el("div"); quien.append(titulo, estado); cabecera.append(quien, vaciar, nueva, boton("×", "fj-btn fj-btn--ghost fj-btn--icon", () => cerrar(), { "aria-label": "Cerrar la conversación" }), vecinas);
  const hilo = el("div", "fj-charla__hilo", null, { role: "log", "aria-label": "Conversación" });
  const form = el("form", "fj-charla__form"); const tema = el("div", "fj-charla__tema"); const campo = el("textarea", "", null, { rows: "2", maxlength: "2000", "aria-label": "Escríbele a tu agente", placeholder: "Pídele una pieza o un cambio" });
  const enviarBtn = el("button", "fj-btn fj-btn--primary", "Enviar", { type: "submit" }); const pie = el("div", "fj-charla__pie"); const tres = boton("3 ideas", "fj-charla__tres", () => { trio = !trio; tres.setAttribute("aria-pressed", String(trio)); campo.focus(); }, { "aria-pressed": "false", title: "Tres diseños a la vez, para que elijas. Gasta como tres encargos." });
  let trio = false; let claude = null; let vivos = {}; let leyendoVivo = false; let otroVivo = false;
  const mandos = mandosClaude({ alCambiar(c) { claude = c; tres.hidden = !c.instalado; pintarEstado(); } }); tres.hidden = true;
  pie.append(mandos.abre, tres, enviarBtn); form.append(mandos.panel, tema, campo, pie);
  raiz.append(cabecera, hilo, form); document.body.append(raiz);
  const punto = el("span", "fj-charla__punto", null, { "aria-hidden": "true" }); const rotulo = el("span", "", "Tu agente"); lanzador.replaceChildren(punto, rotulo);

  let rev = null; let entradas = []; let agente = { estado: "ausente", desde: null }; let desfase = 0; let antes = null; let fijo = null; let puestoEn = ""; let actual = null; let hilos = []; let firmaVecinas = ""; const borradores = new Map(); let leyendo = false; let otra = false; let caido = false; let ultimaFirma = "";
  const nodos = new Map(); const abiertos = new Set();
  const pendientes = () => entradas.some((e) => e.de === "persona" && e.estado === "pendiente");
  const pasoVivo = () => entradas.findLast((e) => e.de === "paso" && e.estado === "en_marcha")?.texto ?? null;
  const ahora = () => Date.now() / 1000 + desfase;

  // ---------------------------------------------------------------- de qué diseño se habla (ADR 0061)
  const delante = () => { const t = contexto(); return `${t.sobre}·${t.documento ?? ""}`; };
  const fijar = (t) => { fijo = t; puestoEn = delante(); situar(); };
  /** La conversación es la de lo que hay delante. Una elegida a mano se queda hasta que se abre otra cosa. */
  function situar() {
    if (fijo && puestoEn !== delante()) fijo = null;
    const h = hiloDe(temaDe()); pintarTema(); if (h === actual) return;
    if (actual !== null) { if (campo.value.trim()) borradores.set(actual, campo.value); else borradores.delete(actual); }
    actual = h; rev = null; antes = null; entradas = []; viva = null; ultimaFirma = null; nodos.clear(); tarjetas.clear(); hilo.replaceChildren(); hilo.dataset.leyendo = "1"; campo.value = borradores.get(h) ?? ""; crecer(); pintarEstado(); void leer().then(() => { hilo.scrollTop = hilo.scrollHeight; });
  }
  const nombreHilo = (h) => (h.documento_id ? limpio(nombreDe(h.documento_id)) || "Tu pieza" : h.titulo);
  const irA = (h) => { if (h.documento_id) abrir(h.documento_id); else fijar({ sobre: "libre", hilo: h.hilo, etiqueta: "Una pieza nueva" }); };
  function pintarVecinas() {
    const l = otras(hilos, actual).slice(0, 3); const firma = JSON.stringify(l.map((h) => [h.hilo, h.marca, nombreHilo(h)])); if (firma === firmaVecinas) return; firmaVecinas = firma;
    vecinas.hidden = !l.length; vecinas.replaceChildren(...l.map((h) => { const b = boton("", "fj-vecina", () => irA(h)); b.dataset.marca = h.marca; b.append(el("span", "fj-vecina__nombre", nombreHilo(h)), el("span", "fj-vecina__que", DICE_MARCA[h.marca])); return b; }));
  }
  function repartir() {
    const visible = raiz.hidden ? null : actual;
    alMarcar(new Map(hilos.filter((h) => h.documento_id && h.vive).map((h) => [h.documento_id, { marca: marcaDe(h, visible), ultimo: ultimo(h), t: h.t }]))); pintarVecinas();
    if (visible && !document.hidden && hilos.find((h) => h.hilo === visible)?.sin_leer) void fetch("/agente/charla/visto", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hilo: visible }) }).catch(() => {});
  }

  // ---------------------------------------------------------------- traer lo que hay
  async function leer() {
    if (actual === null) { situar(); return; }
    if (leyendo) { otra = true; return leyendo; }
    leyendo = traer(); try { await leyendo; } finally { leyendo = false; }
    if (otra) { otra = false; await leer(); }
  }
  async function traer() {
    const de = actual;
    try {
      const r = await fetch(`/agente/charla?hilo=${encodeURIComponent(de)}${rev === null ? "" : `&rev=${rev}`}`, { cache: "no-store" });
      if (r.status === 404 && rev === null) { caido = "viejo"; return; } if (!r.ok) throw new Error(String(r.status));
      const d = await r.json(); if (de !== actual) { otra = true; return; } caido = false; desfase = d.ahora - Date.now() / 1000; agente = d.agente; rev = d.rev;
      if (d.entradas) {
        delete hilo.dataset.leyendo; hilos = d.hilos ?? [];
        if (d.hilo && d.hilo !== actual) { // ha nacido la pieza: es la misma conversación, con su nombre
          actual = d.hilo; if (fijo) fijo = { ...fijo, hilo: d.hilo, [fijo.sobre === "objeto" ? "pieza" : "documento"]: d.hilo }; pintarTema();
        }
        const n = novedades(antes, d.entradas); entradas = d.entradas; antes = huella(entradas); pintarHilo(); repartir();
        for (const v of n.versiones.slice(-1)) alLlegar(v, "version"); for (const x of [...n.respuestas, ...n.siguen]) alLlegar(x, "respuesta");
      }
    } catch { caido = true; } finally { if (de === actual && caido) delete hilo.dataset.leyendo; pintarEstado(); }
  }

  /** El nombre del diseño en el que está, si no es el que se ve. */
  function ocupadoCon() { if (!agente.hilo || agente.hilo === actual) return null; const h = hilos.find((x) => x.hilo === agente.hilo); return h ? (h.documento_id ? `«${nombreHilo(h)}»` : "otra pieza") : "otra cosa"; }

  /** Lo que Claude está haciendo en este instante: varias veces por segundo, sin tocar el hilo. */
  async function leerVivo() {
    if (raiz.hidden) return; if (leyendoVivo) { otroVivo = true; return; } leyendoVivo = true;
    try { const r = await fetch("/agente/vivo", { cache: "no-store" }); if (r.ok) { vivos = (await r.json()).vivos; pintarVivo(); pintarEstado(); } } catch { /* ya vendrá el siguiente */ } finally { leyendoVivo = false; if (otroVivo) { otroVivo = false; void leerVivo(); } }
  }

  // ---------------------------------------------------------------- pintar
  function pintarEstado() {
    const e = caido === "viejo" ? { texto: "Reinicia Forja para hablar con él", tono: "aviso", t: null } : caido ? { texto: "Sin conexión con Forja. Reintentando", tono: "aviso", t: null } : decirEstado(agente, { ahora: ahora(), paso: pasoVivo(), pendientes: pendientes(), dibuja: vivos[enManos(entradas)?.id]?.fase === "escribiendo", otro: Boolean(ocupadoCon()) });
    const sinLeer = otras(hilos, raiz.hidden ? null : actual).filter((h) => h.marca === "lista" || h.marca === "elige").length;
    estado.textContent = e.texto; raiz.dataset.tono = e.tono; lanzador.dataset.tono = e.tono === "otro" ? "vivo" : e.tono; rotulo.textContent = e.tono === "vivo" ? e.texto : sinLeer ? `Tu agente (${sinLeer})` : "Tu agente"; lanzador.title = e.texto;
    vaciar.hidden = !entradas.length; nueva.hidden = actual === EN_BLANCO; pintarBoton(); pintarCola();
    for (const n of hilo.querySelectorAll("[data-desde]")) n.textContent = reloj(ahora() - Number(n.dataset.desde));
  }
  const paso = (p) => {
    const li = el("li", `fj-paso es-${p.estado}`); li.append(el("span", "fj-paso__que", p.texto));
    if (p.estado === "en_marcha") li.append(el("span", "fj-paso__t", reloj(ahora() - p.t), { "data-desde": p.t })); else if (p.detalle || p.estado === "cortado") li.append(el("span", "fj-paso__sale", p.detalle ?? "Se cortó"));
    return li;
  };
  const revisiones = new Map(); let espera = null;
  /** La pieza cambió por otro lado (se rehízo a tu medida, la editaste): la última foto suya se repite. */
  function refrescar(doc, revision) {
    if (revisiones.get(doc) === revision) return; revisiones.set(doc, revision); clearTimeout(espera);
    void mirarRamaSi(doc); espera = setTimeout(() => { if (!raiz.hidden) [...hilo.querySelectorAll("[data-doc]")].findLast((n) => n.dataset.doc === doc)?.closest("figure")?.fotografiar(); }, 700);
  }
  const mirarRamaSi = (doc) => { if (puestas.has(doc)) return mirarRama(doc); };
  function tarjeta(u) {
    const puesta = u.sobre === "cabeza"; const nombre = limpio(nombreDe(u.documento)) || "Tu pieza"; const c = el("figure", "fj-charla__pieza"); const img = el("img", "", null, { alt: puesta ? `${nombre}, en la cabeza` : nombre, width: 640, height: 460 }); const ver = boton("", "fj-charla__foto", () => (puesta ? probarse(u.documento) : abrir(u.documento)), { "aria-label": puesta ? `Ver ${nombre} en la cabeza` : `Abrir ${nombre}` });
    ver.append(img); c.fotografiar = () => void retrato(u.documento, `${u.version}·${revisiones.get(u.documento) ?? ""}`, { puesta, nombre }).then((url) => { img.src = url; c.classList.add("es-lista"); }).catch(() => c.classList.add("sin-foto")); c.fotografiar();
    const pie = el("figcaption"); pie.append(el("strong", "", nombre, { "data-doc": u.documento }), boton(puesta ? "Verla puesta" : "Abrirla", "fj-btn", () => (puesta ? probarse(u.documento) : abrir(u.documento))), boton(puesta ? "Al banco" : "Ponérmela", "fj-btn", () => (puesta ? abrir(u.documento) : probarse(u.documento)))); c.append(ver, pie); return c;
  }
  /** «Parar» cuando trabaja y no has escrito nada; «Enviar» en cuanto escribes: le llega a mitad de trabajo. */
  function pintarBoton() { const para = Boolean(enManos(entradas)) && !campo.value.trim(); enviarBtn.textContent = para ? "Parar" : "Enviar"; enviarBtn.classList.toggle("fj-btn--primary", !para); enviarBtn.dataset.para = para ? "1" : ""; }
  async function parar() { enviarBtn.disabled = true; try { await fetch("/agente/claude/parar", { method: "POST", headers: await cabecerasConClave("Vas a parar a tu agente", { "Content-Type": "application/json" }), body: JSON.stringify({ hilo: actual }) }); } catch { /* sigue el botón */ } finally { setTimeout(() => { enviarBtn.disabled = false; }, 1200); } }

  // ---- tres ideas: la foto de cada una cambia según la mejora
  const tarjetas = new Map();
  function idea(i) {
    let t = tarjetas.get(i.id);
    if (!t) {
      const n = el("article", "fj-idea"); const foto = boton("", "fj-idea__foto", () => { if (t.i.documento) (t.i.sobre === "cabeza" ? probarse : abrir)(t.i.documento); }); const img = el("img", "", null, { alt: "", width: 640, height: 460 }); const trazo = el("pre", "fj-idea__trazo", null, { "aria-hidden": "true" }); foto.append(img, trazo);
      const dice = el("p", "fj-idea__dice"); const pie = el("div", "fj-idea__pie"); const cab = el("div"); cab.append(el("h3", "", i.titulo), dice); const quedar = boton("Quedarme con esta", "fj-btn", () => void elegir(t.i)); pie.append(cab, quedar); n.append(foto, pie); t = { n, foto, img, trazo, dice, quedar, version: null, i }; tarjetas.set(i.id, t);
    }
    t.i = i; t.n.dataset.estado = i.estado; t.n.classList.toggle("es-elegida", i.elegida === true); t.n.classList.toggle("es-otra", i.elegida === false); t.foto.disabled = !i.documento;
    const nombre = i.documento ? limpio(nombreDe(i.documento)) || i.titulo : i.titulo; t.foto.setAttribute("aria-label", i.documento ? `Ver ${nombre}` : `${i.titulo}, en camino`);
    t.quedar.hidden = !i.documento || i.estado === "en_ello" || i.elegida === true; t.quedar.textContent = i.elegida === false ? "Mejor esta" : "Quedarme con esta";
    if (i.documento && t.version !== i.version) { const v = t.version = i.version; void retrato(i.documento, String(v), { puesta: i.sobre === "cabeza", nombre }).then((url) => { if (t.version === v) { t.img.src = url; t.n.classList.add("es-lista"); } }).catch(() => {}); }
    pintarIdea(t); return t.n;
  }
  function pintarIdea(t) {
    const v = vivos[t.i.id]; const dice = decirIdea(t.i, v) || (t.i.elegida ? "La elegida" : limpio(nombreDe(t.i.documento))); if (t.dice.textContent !== dice) t.dice.textContent = dice;
    if (v?.fase === "escribiendo" && v.codigo) t.trazo.textContent = v.codigo; t.trazo.hidden = t.i.estado !== "en_ello" || !t.trazo.textContent || t.n.classList.contains("es-lista");
  }
  // ---- las versiones que hizo de una pieza (ADR 0062): quedarse con una, o mezclarlas
  const puestas = new Map(); // documento -> rama que tiene puesta
  async function mirarRama(doc) { const r = await listarRamas(doc).catch(() => null); if (r && puestas.get(doc) !== r.activa) { puestas.set(doc, r.activa); for (const n of hilo.querySelectorAll(".fj-variante")) if (n.dataset.de === doc) n.marcar(); } }
  function variante(u, v) {
    const n = el("article", "fj-idea fj-variante", null, { "data-de": u.de }); const t = tituloRama(v.rama); const foto = boton("", "fj-idea__foto", () => void ponerla(u.de, v.rama), { "aria-label": `Ponerte «${t}»` }); const img = el("img", "", null, { alt: "", width: 640, height: 460 }); foto.append(img);
    const pie = el("div", "fj-idea__pie"); const cab = el("div"); cab.append(el("h3", "", t), el("p", "fj-idea__dice", [v.porque, v.medidas?.length === 3 && `${v.medidas.map((m) => Math.round(m)).join(" × ")} mm`].filter(Boolean).join(". "))); const quedar = boton("Quedarme con esta", "fj-btn", () => void ponerla(u.de, v.rama)); pie.append(cab, quedar); n.append(foto, pie);
    n.marcar = () => { const si = puestas.get(u.de) === v.rama; n.classList.toggle("es-elegida", si); quedar.hidden = si; }; n.marcar();
    void retrato(u.de, String(u.version), { rama: v.rama, nombre: t }).then((url) => { img.src = url; n.classList.add("es-lista"); }).catch(() => {}); return n;
  }
  async function ponerla(doc, rama) {
    try { if (puestas.get(doc) !== rama) await activarRama(doc, rama); puestas.set(doc, rama); } catch (error) { estado.textContent = error.cancelado ? "No se cambió" : `No se cambió: ${error.message}`; return; }
    await mirarRama(doc); for (const n of hilo.querySelectorAll(".fj-variante")) if (n.dataset.de === doc) n.marcar(); abrir(doc);
  }

  async function elegir(i) {
    const r = await cabecerasConClave("Vas a elegir un diseño de tu agente").then((headers) => fetch(`/agente/idea/${i.id}/elegir`, { method: "POST", headers })).catch(() => null); if (!r?.ok) { void leer(); return; }
    await leer(); (i.sobre === "cabeza" ? probarse : abrir)(i.documento);
  }

  function pintarTurno(u) {
    if (u.tipo === "variantes") {
      const n = el("section", "fj-turno fj-turno--ideas fj-variantes"); n.append(...u.variantes.map((v) => variante(u, v))); void mirarRama(u.de);
      if (mezclar && u.variantes.length > 1) n.append(boton("Mezclarlas", "fj-btn fj-variantes__mezclar", () => void mezclar(u.de), { title: "Un mapa entre todas: mueve el punto y la pieza se transforma" })); return n;
    }
    if (u.tipo === "ideas") { const n = el("section", "fj-turno fj-turno--ideas"); n.append(...u.ideas.map(idea)); return n; }
    if (u.tipo === "pasos") {
      const n = el("section", "fj-turno fj-turno--pasos"); const vivo = enMarcha(u); const l = el("ol", "fj-pasos"); const todos = abiertos.has(u.id); const muestra = todos || u.pasos.length <= 4 ? u.pasos : u.pasos.slice(-3);
      if (muestra.length < u.pasos.length || todos) n.append(boton(todos ? "Ver menos" : u.pasos.length === 4 ? "Un paso antes" : `${u.pasos.length - 3} pasos antes`, "fj-pasos__mas", () => { if (todos) abiertos.delete(u.id); else abiertos.add(u.id); nodos.delete(u.id); pintarHilo(); }, { "aria-expanded": String(todos) }));
      l.append(...muestra.map(paso)); n.append(l); if (u.documento) n.append(tarjeta(u)); n.classList.toggle("es-vivo", vivo); return n;
    }
    if (u.tipo === "plan") {
      const n = el("section", "fj-turno fj-turno--plan", null, { "aria-label": "Lo que va a hacer" }); n.classList.toggle("es-vivo", u.vivo && u.van < u.pasos.length); const cab = el("header"); cab.append(el("h3", "", "El plan"), el("span", "", decirPlan(u))); const l = el("ol");
      n.style.setProperty("--van", String(u.van / u.pasos.length)); l.append(...u.pasos.map((t, i) => { const e = i < u.van ? "hecho" : i === u.van && u.vivo ? "ahora" : "luego"; const li = el("li", `es-${e}`, t); if (e === "ahora") li.setAttribute("aria-current", "step"); return li; })); n.append(cab, l); return n;
    }
    if (u.tipo === "enlace") {
      const n = el("p", "fj-turno fj-turno--enlace", u.sentido === "sigue" ? "Sigue en " : "Salió de "); n.append(boton(limpio(nombreDe(u.lleva)) || "otra pieza", "fj-charla__enlace", () => abrir(u.lleva), { "data-doc": u.lleva })); return n;
    }
    const n = el("section", `fj-turno fj-turno--${u.tipo}`); n.append(el("p", "", u.texto)); if (u.documento && u.tipo === "agente") n.append(tarjeta(u));
    if (u.tipo === "agente" && u.con?.modelo) { const con = el("p", "fj-turno__con", conQue(u.con)); if (u.con.porque) con.title = u.con.porque; n.append(con); }
    if (u.fallo) { const otra = el("div", "fj-turno__arreglo"); const pedido = entradas.find((e) => e.id === u.encargo); if (u.fallo === "cuenta") otra.append(boton("Conectar mi cuenta", "fj-btn fj-btn--primary", () => void mandos.conectar())); if (pedido) otra.append(boton("Volver a intentarlo", "fj-btn", () => void enviar(pedido.texto))); n.append(otra); }
    return n;
  }
  function pintarHilo() {
    const abajo = hilo.scrollHeight - hilo.scrollTop - hilo.clientHeight < 90; const l = turnos(entradas); const vivos = new Set(l.map((u) => u.id));
    for (const [id, x] of nodos) if (!vivos.has(id)) { x.nodo.remove(); nodos.delete(id); }
    let previo = null;
    for (const u of l) {
      const firma = JSON.stringify(u.tipo === "pasos" ? [u.pasos.map((p) => [p.id, p.estado]), u.documento, u.version] : u.tipo === "plan" ? [u.pasos, u.van, u.vivo] : u.tipo === "variantes" ? [u.version, u.variantes.length] : u.tipo === "ideas" ? u.ideas.map((i) => [i.estado, i.documento, i.version, i.elegida, i.pasos.length, i.pasos.at(-1)?.estado]) : [u.texto, u.documento]); let x = nodos.get(u.id);
      if (x?.firma !== firma) { const nodo = pintarTurno(u); if (x) { nodo.style.animation = "none"; x.nodo.replaceWith(nodo); } x = { nodo, firma }; nodos.set(u.id, x); }
      const sitio = previo ? previo.nextSibling : hilo.firstChild; if (sitio !== x.nodo) hilo.insertBefore(x.nodo, sitio); previo = x.nodo;
    }
    while (hilo.lastChild && hilo.lastChild !== previo && previo && !hilo.lastChild.classList.contains("fj-charla__cola")) hilo.lastChild.remove();
    ultimaFirma = null; pintarCola(); if (abajo) hilo.scrollTop = hilo.scrollHeight;
  }
  /** Lo que va al final del hilo: que piensa, que nadie escucha o cómo se empieza. */
  function pintarCola() {
    const suyo = enManos(entradas); const falta = caido ? null : queFalta(claude); const ocupado = ocupadoCon(); const cola = !suyo && !falta && ocupado && pendientes() && ["trabajando", "pensando"].includes(agente.estado); const piensa = !suyo && !ocupado && agente.estado === "pensando" && entradas.length; const nadie = !caido && !falta && !claude?.listo && ["ausente", "callado"].includes(agente.estado) && (pendientes() || !entradas.length);
    if (hilo.dataset.leyendo) return;
    const firma = suyo ? `suyo${suyo.id}` : cola ? `cola${ocupado}` : piensa ? `piensa${agente.desde}` : falta && (pendientes() || !entradas.length || falta.hacer) ? `falta${JSON.stringify(falta)}${entradas.length ? 1 : 0}` : nadie ? `nadie${entradas.length ? 1 : 0}` : entradas.length ? "" : `vacia${actual === EN_BLANCO ? JSON.stringify(recientes().map((h) => [h.hilo, h.t, h.estado, nombreHilo(h)])) : ""}`; if (firma === ultimaFirma) { if (suyo) pintarVivo(); return; } ultimaFirma = firma;
    const abajo = hilo.scrollHeight - hilo.scrollTop - hilo.clientHeight < 90; for (const x of hilo.querySelectorAll(".fj-charla__cola")) x.remove(); let n = null;
    if (suyo) { n = colaViva(suyo); } else if (cola) {
      n = el("section", "fj-charla__cola fj-charla__turno"); n.append(el("p", "", `En cola. Empieza en cuanto acabe con ${ocupado}.`), boton("Quitar de la cola", "fj-btn", () => void parar()));
    } else if (firma.startsWith("falta")) {
      n = el("section", "fj-charla__cola fj-charla__ayuda"); n.append(el("h3", "", falta.titulo), el("p", "", falta.texto)); if (falta.avance !== undefined) { const b = el("progress", "fj-charla__avance", null, { max: "1", value: String(falta.avance), "aria-label": falta.titulo }); n.append(b); }
      if (falta.hacer) n.append(boton(falta.hacer, "fj-btn fj-btn--primary", () => void mandos.conectar())); if (falta.orden) { const o = el("div", "fj-charla__orden"); o.append(el("code", "", falta.orden), boton("Copiar", "fj-btn", (e) => void copiar(falta.orden, e.currentTarget))); n.append(o); }
    } else if (piensa) { n = el("ol", "fj-pasos fj-charla__cola"); n.append(paso({ estado: "en_marcha", texto: "Pensando", t: agente.desde ?? ahora() })); }
    else if (nadie || !entradas.length) {
      n = el("section", "fj-charla__cola fj-charla__ayuda"); n.append(el("h3", "", entradas.length ? "Tu mensaje está guardado, pero nadie escucha" : actual === EN_BLANCO ? "Pídele lo que se te ocurra" : "Aún no habéis hablado de esta pieza"));
      n.append(el("p", "", entradas.length ? "Lo recogerá en cuanto conectes a tu agente." : actual !== EN_BLANCO ? "Pídele un cambio o pregúntale algo. Lo que habléis aquí se queda con ella." : "Verás aquí cada paso que da, y la pieza según la va haciendo. Puedes escribirle mientras trabaja."));
      if (nadie) {
        const l = el("dl"); const fila = (t, d, orden) => { const dd = el("dd"); dd.append(el("code", "", orden), boton("Copiar", "fj-btn", (e) => void copiar(orden, e.currentTarget))); l.append(el("dt", "", t), el("dd", "", d), dd); };
        fila("Que atienda solo", "En una terminal, dentro de la carpeta de Forja. Se queda pendiente y despierta a Claude con cada mensaje.", ORDEN); fila("Desde un Claude abierto", "Escríbele esto en la conversación que tenga Forja conectado.", FRASE); n.append(l);
      }
      if (actual === EN_BLANCO && recientes().length) {
        const l = el("div", "fj-recientes"); l.append(el("h3", "", "Sigue con"));
        for (const h of recientes()) { const b = boton("", "fj-reciente", () => irA(h)); const m = marcaDe(h, null); if (m) b.dataset.marca = m; b.append(el("strong", "", nombreHilo(h)), el("span", "fj-reciente__t", m ? DICE_MARCA[m] : haceCuanto(new Date(h.t * 1000).toISOString())), el("span", "fj-reciente__que", ultimo(h))); l.append(b); }
        n.classList.add("con-recientes"); n.append(l);
      }
    }
    if (n) hilo.append(n); if (abajo) hilo.scrollTop = hilo.scrollHeight;
  }

  const recientes = () => hilos.filter((h) => h.vive).slice(0, 5);

  // ---- lo que piensa, lo que dice y lo que escribe, mientras lo hace
  let viva = null;
  function colaViva(e) {
    const n = el("section", "fj-charla__cola fj-vivo"); const que = el("ol", "fj-pasos"); const li = el("li", "fj-paso es-en_marcha"); const rot = el("span", "fj-paso__que"); const t = el("span", "fj-paso__t", "", { "data-desde": e.motor }); li.append(rot, t); que.append(li);
    const piensa = el("p", "fj-vivo__piensa"); const habla = el("p", "fj-vivo__habla"); const codigo = el("pre", "fj-vivo__codigo", null, { "aria-hidden": "true" });
    const c = e.con ?? {}; const con = el("p", "fj-turno__con", [[nombreModelo(c.modelo, claude?.modelos ?? []), c.esfuerzo && NIVELES[c.esfuerzo].toLowerCase()].filter(Boolean).join(", "), c.porque].filter(Boolean).join(". ")); con.hidden = !c.modelo || e.de === "idea";
    n.append(habla, que, piensa, codigo, con); viva = { n, que, rot, t, piensa, habla, codigo, id: e.id, de: e.de }; pintarVivo(); return n;
  }
  function pintarVivo() {
    for (const t of tarjetas.values()) if (t.i.estado === "en_ello") pintarIdea(t);
    if (!viva || !viva.n.isConnected && ultimaFirma !== `suyo${viva.id}`) return; const abajo = hilo.scrollHeight - hilo.scrollTop - hilo.clientHeight < 90; const v = vivos[viva.id]; const idea = viva.de === "idea"; const fase = idea ? "ideas" : v?.fase ?? "pensando"; const enPaso = Boolean(pasoVivo());
    viva.n.dataset.fase = fase; viva.que.hidden = enPaso || fase === "hablando" || idea; viva.rot.textContent = fase === "escribiendo" ? `Dibujando, ${v.lineas} ${v.lineas === 1 ? "línea" : "líneas"}` : "Pensando"; if (v?.desde) viva.t.dataset.desde = v.desde;
    viva.habla.hidden = fase !== "hablando"; if (fase === "hablando") viva.habla.textContent = v.texto; viva.piensa.hidden = fase !== "pensando" || !v?.texto || enPaso; if (!viva.piensa.hidden) viva.piensa.textContent = v.texto;
    viva.codigo.hidden = fase !== "escribiendo" || !v.codigo; if (!viva.codigo.hidden) viva.codigo.textContent = v.codigo; if (abajo) hilo.scrollTop = hilo.scrollHeight;
  }

  // ---------------------------------------------------------------- escribir
  const temaDe = () => fijo ?? contexto();
  function pintarTema() {
    const t = temaDe(); const doc = t.sobre === "objeto" ? t.pieza : t.documento; titulo.textContent = doc ? limpio(nombreDe(doc)) || "Tu pieza" : "Una pieza nueva"; titulo.title = titulo.textContent;
    tema.hidden = t.sobre === "libre" && !(fijo && hiloDe(contexto()) !== actual); tema.replaceChildren(el("span", "", t.etiqueta)); if (fijo) tema.append(boton("×", "fj-charla__soltar", () => { fijo = null; situar(); }, { "aria-label": "Volver a lo que tienes delante" }));
  }
  async function enviar(texto, sobreQue = null, { ideas = trio } = {}) {
    const limpioTexto = texto.trim(); if (!limpioTexto) return; if (sobreQue) fijar(sobreQue); else situar(); const t = temaDe(); mostrar({ enfocar: false });
    const aqui = actual; enviarBtn.disabled = true;
    try {
      const cabeceras = { "Content-Type": "application/json" }; const r = await fetch("/agente/encargo", { method: "POST", headers: claude?.instalado ? await cabecerasConClave("Vas a usar tu cuenta de Claude desde este navegador", cabeceras) : cabeceras, body: JSON.stringify({ texto: limpioTexto, sobre: t.sobre, documento_id: t.documento ?? null, pieza_id: t.pieza ?? null, ...(aqui === EN_BLANCO ? {} : { hilo: aqui }), ...(ideas && claude?.instalado ? { ideas: 3 } : {}) }) });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.detail ?? `Forja respondió ${r.status}`);
      const { hilo: suyo } = await r.json(); trio = false; tres.setAttribute("aria-pressed", "false"); borradores.delete(aqui); if (aqui === actual && campo.value.trim() === limpioTexto) { campo.value = ""; crecer(); }
      if (aqui === EN_BLANCO && actual === EN_BLANCO && suyo) { fijo = { ...t, hilo: suyo }; puestoEn = delante(); actual = suyo; rev = null; }
      await leer(); hilo.scrollTop = hilo.scrollHeight;
    } catch (error) { if (aqui === actual) campo.value = limpioTexto; else borradores.set(aqui, limpioTexto); estado.textContent = error.cancelado ? "No se envió" : `No se envió: ${error.message}`; raiz.dataset.tono = "aviso"; } finally { enviarBtn.disabled = false; }
  }
  const crecer = () => { campo.style.height = "auto"; campo.style.height = campo.scrollHeight ? `${Math.min(campo.scrollHeight, 190)}px` : ""; }; // cerrada no mide nada
  campo.addEventListener("input", () => { crecer(); pintarBoton(); }); campo.addEventListener("focus", situar);
  campo.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } if (e.key === "Escape") campo.blur(); });
  form.addEventListener("submit", (e) => { e.preventDefault(); if (enviarBtn.dataset.para && !campo.value.trim()) { if (e.submitter === enviarBtn) void parar(); return; } void enviar(campo.value); });
  async function olvidar() { await fetch("/agente/charla/vaciar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hilo: actual }) }).catch(() => {}); rev = null; antes = new Map(); await leer(); }

  // ---------------------------------------------------------------- abrir y cerrar
  function mostrar({ enfocar = true, sobreQue = null } = {}) {
    if (sobreQue) fijar(sobreQue); const estaba = !raiz.hidden; raiz.hidden = false; document.documentElement.classList.add("con-charla"); lanzador.setAttribute("aria-expanded", "true"); try { localStorage.setItem(ABIERTA, "1"); } catch { /* sin sitio */ }
    situar(); repartir(); pintarEstado(); if (!estaba) { hilo.scrollTop = hilo.scrollHeight; dispatchEvent(new Event("resize")); document.dispatchEvent(new CustomEvent("forja:charla", { detail: { abierta: true } })); } if (enfocar && !esMano()) campo.focus(); void leer(); void mandos.leer(); void leerVivo();
  }
  function cerrar() { raiz.hidden = true; document.documentElement.classList.remove("con-charla"); lanzador.setAttribute("aria-expanded", "false"); try { localStorage.removeItem(ABIERTA); } catch { /* sin sitio */ } dispatchEvent(new Event("resize")); document.dispatchEvent(new CustomEvent("forja:charla", { detail: { abierta: false } })); }
  lanzador.addEventListener("click", () => (raiz.hidden ? mostrar() : cerrar()));

  let vuelta = 0;
  setInterval(() => { pintarEstado(); if (document.hidden) return; vuelta++; if (vuelta % (!raiz.hidden || pendientes() || agente.estado === "trabajando" || agente.estado === "pensando" ? 3 : 15) === 0) { void leer(); if (!raiz.hidden && document.activeElement !== campo) situar(); } }, 1000);
  void leer(); let recordada = null; try { recordada = localStorage.getItem(ABIERTA); } catch { /* sin sitio */ }
  if (recordada && innerWidth > 1100) mostrar({ enfocar: false });
  /** Los nombres llegan después que la conversación. */
  const renombrar = () => { for (const n of hilo.querySelectorAll("[data-doc]")) n.textContent = limpio(nombreDe(n.dataset.doc)) || n.textContent; pintarTema(); pintarVecinas(); };
  return { mostrar, cerrar, enviar, leer, leerVivo, leerClaude: mandos.leer, renombrar, refrescar, conClaude: () => claude?.instalado === true, trabaja: () => agente.estado === "trabajando" || agente.estado === "pensando", get abierta() { return !raiz.hidden; }, retema: situar,
    /** ¿Es cosa de otra conversación en la que está trabajando? Lo suyo no aparta a la persona de lo que mira. */
    esDeOtra: (doc) => agente.hilo === doc && doc !== actual && ["trabajando", "pensando"].includes(agente.estado) };
}
