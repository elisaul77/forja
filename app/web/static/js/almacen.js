// Forja — el almacén (ADR 0048): la entrada de la Forja. Cada documento es su pieza, de pie en una
// balda; se busca escribiendo, se abre cogiéndola. Sustituye a la lista y a la galería.
import { tieneSesion } from "./auth.js?v=20261208";
import {
  conservarDocumento, describirFallo, enviarDocumentoAPapelera, listarDocumentos, listarPapelera,
  pintarEstado, purgarDePapelera, restaurarDePapelera, textoAviso, textoFallo,
} from "./api.js?v=20261208";
import { cargarEjemplos } from "./ejemplos.js?v=20261208";
import { coloresDePiezas, obtenerMateriales } from "./materiales.js?v=20261208";
import { textoCaducidad } from "./library.js?v=20261208";
import { movimientoReducido } from "./taller.js?v=20261208";
import { Escaparate } from "./almacen-escena.js?v=20261208";
import { DICE_MARCA } from "./charla-core.js?v=20261208";
import { ORDENES, encaja, haceCuanto, medidasDe, nombreLimpio, ordenar } from "./almacen-core.js?v=20261208";

const SECCIONES = { piezas: "Piezas", borradores: "Borradores", papelera: "Papelera", ejemplos: "Ejemplos" };

function el(etiqueta, clase = "", texto = null, atributos = {}) {
  const n = document.createElement(etiqueta);
  if (clase) n.className = clase;
  if (texto !== null) n.textContent = texto;
  for (const [k, v] of Object.entries(atributos)) n.setAttribute(k, v);
  return n;
}

function boton(texto, clase, alPulsar, etiqueta = null) {
  const b = el("button", clase, texto, { type: "button" });
  if (etiqueta) b.setAttribute("aria-label", etiqueta);
  b.addEventListener("click", alPulsar);
  return b;
}

/**
 * `abrirDocumento(doc)` abre la pestaña y se resuelve al terminar (o al fallar);
 * `hayBanco()` dice si queda algún documento abierto al que volver.
 */
export function montarAlmacen({ app, abrirDocumento, abrirEjemplo, elegirArchivo, piezaNueva, aMedida, pedirDiseno, probarse, hayBanco, alPapelera, alRestaurar, hablar = () => {}, alCambiar = () => {} }) {
  const raiz = el("section", "fj-almacen", null, { "aria-label": "Almacén de piezas" });
  raiz.hidden = true;
  const lienzo = el("canvas", "fj-almacen__lienzo", null, { "aria-hidden": "true" });
  const rollo = el("div", "fj-almacen__rollo");
  const cabeza = el("header", "fj-almacen__cabeza");
  const campo = el("label", "fj-almacen__buscar");
  const buscar = el("input", "", null, { type: "search", placeholder: "Busca una pieza", "aria-label": "Buscar en el almacén", autocomplete: "off", spellcheck: "false" });
  campo.append(buscar);
  const mandos = el("div", "fj-almacen__mandos");
  const secciones = el("div", "fj-almacen__secciones", null, { role: "group", "aria-label": "Qué se ve" });
  const botonesSeccion = Object.entries(SECCIONES).map(([clave, texto]) => {
    const b = boton(texto, "fj-btn", () => ver(clave));
    b.dataset.seccion = clave;
    secciones.append(b);
    return b;
  });
  const orden = el("select", "fj-select", null, { "aria-label": "Orden" });
  for (const [clave, texto] of Object.entries(ORDENES)) { const o = el("option", "", texto); o.value = clave; orden.append(o); }
  const escala = boton("A escala real", "fj-btn", () => {
    comun = !comun;
    escala.setAttribute("aria-pressed", String(comun));
    escalar();
  });
  escala.setAttribute("aria-pressed", "false");
  escala.title = "Ver unas junto a otras con su tamaño de verdad";
  const volver = boton("Volver al banco", "fj-btn", () => cerrar());
  const subir = boton("Abrir archivo", "fj-btn fj-almacen__subir", elegirArchivo);
  const nueva = boton("Dibujar una pieza", "fj-btn fj-btn--primary fj-almacen__nueva", () => piezaNueva());
  nueva.title = "Traza su contorno a mano y Forja la levanta";
  const medida = boton("A tu medida", "fj-btn fj-almacen__medida", () => aMedida());
  medida.title = "Diseña sobre tu propia cabeza";
  const pedir = boton("Pedir un diseño", "fj-btn fj-almacen__pedir", () => pedirDiseno());
  pedir.title = "Di qué quieres, o enséñale algo de verdad con el teléfono, y lo diseña tu agente";
  mandos.append(secciones, orden, escala, medida, pedir, nueva, subir, volver);
  cabeza.append(campo, mandos);
  const estado = el("p", "fj-almacen__estado", null, { role: "status" });
  const baldas = el("div", "fj-almacen__baldas");
  const ejemplos = el("div", "fj-almacen__ejemplos fj-ejemplos__lista");
  rollo.append(cabeza, estado, baldas, ejemplos);
  raiz.append(lienzo, rollo);
  app.append(raiz);

  let escena = null;
  let sinDibujo = false;
  let obrero = null;
  let seccion = "piezas";
  let documentos = [];
  let comun = false;
  let vuelta = 0;       // descarta respuestas de una sección que ya no se ve
  let ocupado = false;
  let refresco = null;
  const celdas = new Map();    // id → { doc, nodo, abrir, meta }
  const mallas = new Map();    // id → { clave, tam, nombres } de lo ya puesto
  const pedidas = new Map();   // id → clave
  const cola = [];

  // ---------------- Mallas ----------------
  function empezarEscena() {
    if (escena || sinDibujo) return;
    try {
      escena = new Escaparate(lienzo);
      escena.alCuadro = avanzarRollo;
      escena.ocupado = () => rolloMeta !== null;
    } catch { sinDibujo = true; raiz.classList.add("fj-almacen--sin-dibujo"); return; }
    obrero = new Worker("/static/js/almacen-obrero.js?v=20261208", { type: "module" });
    obrero.addEventListener("message", ({ data }) => void recibir(data));
    obrero.addEventListener("error", () => { enCurso = null; });
  }

  const claveDe = (doc) => String(doc.revision ?? doc.actualizado ?? doc.papelera ?? "");
  let enCurso = null;

  /** De una en una y primero lo que se está viendo: el servidor no se atraganta. */
  function siguiente() {
    if (enCurso || !obrero || raiz.hidden) return;
    const { scrollTop, clientHeight } = rollo;
    let mejor = -1; let cerca = Infinity;
    cola.forEach((id, i) => {
      const c = celdas.get(id);
      const y = c ? c.nodo.offsetTop : Infinity;
      const lejos = y + 200 < scrollTop ? scrollTop - y + 2000 : Math.max(0, y - scrollTop - clientHeight) + y * 1e-3;
      if (lejos < cerca) { cerca = lejos; mejor = i; }
    });
    if (mejor < 0) return;
    const [id] = cola.splice(mejor, 1);
    const celda = celdas.get(id);
    if (!celda) { siguiente(); return; }
    enCurso = id;
    escena.avivar(id, 1);
    obrero.postMessage({ id, clave: claveDe(celda.doc), soloGuardada: Boolean(celda.doc.papelera) });
  }

  async function recibir({ id, malla, fallo }) {
    if (enCurso === id) enCurso = null;
    const celda = celdas.get(id);
    escena.avivar(id, 0);
    if (celda && malla) {
      const colores = celda.doc.papelera ? {} : await obtenerMateriales(id).then((r) => coloresDePiezas(r.materiales)).catch(() => ({}));
      if (celdas.get(id) === celda) {
        escena.vestir(id, malla, colores, { oxidada: Boolean(celda.doc.papelera) });
        const tam = malla.caja.max.map((v, i) => v - malla.caja.min[i]);
        mallas.set(id, { clave: claveDe(celda.doc), tam, nombres: malla.nombres });
        escribirMeta(celda);
        if (comun || orden.value === "tamano") programarRecolocar();
      }
    } else if (celda) {
      celda.nodo.classList.add("is-sin-vista");
      if (fallo) celda.sinVista = true;
      escribirMeta(celda);
    }
    siguiente();
  }

  function pedirMalla(doc) {
    const clave = claveDe(doc);
    if (sinDibujo || pedidas.get(doc.id) === clave) return;
    pedidas.set(doc.id, clave);
    if (!cola.includes(doc.id)) cola.push(doc.id);
  }

  // ---------------- Baldas ----------------
  function escribirMeta(celda) {
    const { doc, meta, dentro } = celda;
    const datos = mallas.get(doc.id);
    const partes = [];
    if (dentro) partes.push(`lleva ${dentro.replaceAll("_", " ")}`);
    if (doc.borrador) partes.push(textoCaducidad(doc.expira));
    if (doc.papelera) partes.push(`tirada ${haceCuanto(doc.papelera)}`);
    if (datos) partes.push(medidasDe(datos.tam));
    if (doc.solidos > 1) partes.push(`${doc.solidos.toLocaleString("es")} piezas`);
    if (celda.principal && !doc.papelera) partes.push(haceCuanto(doc.actualizado));
    if (celda.sinVista) partes.push("sin vista previa");
    const veces = comun && escena ? escena.reduccion(doc.id) : 1;
    if (veces > 1.15) partes.push(`aquí, ${veces.toLocaleString("es", { maximumFractionDigits: veces < 10 ? 1 : 0 })} veces más pequeña`);
    meta.textContent = partes.join(" · ");
    escribirCharla(celda);
  }

  /** Lo último que se habló de la pieza con el agente (ADR 0061): un toque la abre por ahí. */
  let marcas = new Map();
  function escribirCharla(celda) {
    const m = celda.doc.papelera ? null : marcas.get(celda.doc.id);
    if (!m) { celda.charla?.remove(); celda.charla = null; return; }
    if (!celda.charla) {
      celda.charla = boton("", "fj-celda__charla", () => void coger(celda.doc).then(hablar));
      celda.charla.append(el("span"));
      celda.meta.after(celda.charla);
    }
    const dice = m.marca && m.marca !== "lista" ? DICE_MARCA[m.marca] : m.ultimo;
    if (celda.charla.firstChild.textContent !== dice) celda.charla.firstChild.textContent = dice;
    if (m.marca) celda.charla.dataset.marca = m.marca; else delete celda.charla.dataset.marca;
    celda.charla.setAttribute("aria-label", `Seguir hablando de ${nombreLimpio(celda.doc.nombre)}. ${dice}`);
  }

  function crearCelda(doc) {
    const nodo = el("article", "fj-celda");
    nodo.dataset.docId = doc.id;
    const nombre = nombreLimpio(doc.nombre);
    const abrir = boton("", "fj-celda__abrir", () => (doc.papelera ? restaurar(doc) : coger(doc)), doc.papelera ? `Restaurar ${nombre}` : `Abrir ${nombre}`);
    const placa = el("div", "fj-celda__placa");
    const titulo = el("h3", "", nombre);
    titulo.title = doc.nombre;
    const meta = el("p", "fj-celda__meta");
    placa.append(titulo, meta);
    const acciones = el("div", "fj-celda__acciones");
    if (doc.papelera) {
      acciones.append(boton("Restaurar", "fj-btn", () => restaurar(doc), `Devolver ${nombre} a la balda`),
        boton("Eliminar para siempre", "fj-btn", () => purgar(doc), `Eliminar para siempre ${nombre}`));
    } else {
      if (doc.borrador) acciones.append(boton("Conservar", "fj-btn", () => conservar(doc), `Conservar ${nombre}`));
      acciones.append(boton("Ponérmela", "fj-btn", () => probarse(doc.id, doc.nombre), `Ver ${nombre} en tu cabeza`));
      acciones.append(boton("A la papelera", "fj-btn", () => tirar(doc), `Mover ${nombre} a la papelera`));
    }
    nodo.append(abrir, placa, acciones, boton("", "fj-celda__mas", () => document.dispatchEvent(new CustomEvent("forja:celda", { detail: { doc, nombre, acciones, abrir } })), `Más de ${nombre}`));
    const celda = { doc, nodo, abrir, meta };
    nodo.addEventListener("pointerenter", () => escena?.senalar(doc.id));
    nodo.addEventListener("pointerleave", () => { if (escena?.senalada === doc.id) escena.senalar(null); });
    nodo.addEventListener("focusin", () => escena?.senalar(doc.id));
    return celda;
  }

  function pintar() {
    const texto = buscar.value;
    const visibles = [];
    for (const doc of ordenar(documentos, orden.value, (d) => { const t = mallas.get(d.id)?.tam; return t ? Math.hypot(...t) : Math.cbrt(d.volumen ?? 0); })) {
      const { si, dentro } = encaja(doc, texto, mallas.get(doc.id)?.nombres);
      if (!si) continue;
      let celda = celdas.get(doc.id);
      if (!celda || celda.doc !== doc) {
        const nueva = crearCelda(doc);
        celda?.nodo.remove();
        celdas.set(doc.id, celda = nueva);
      }
      celda.dentro = dentro;
      visibles.push(celda);
    }
    const ids = new Set(documentos.map((d) => d.id));
    for (const [id, c] of celdas) if (!ids.has(id)) { c.nodo.remove(); celdas.delete(id); }
    const principal = seccion === "piezas" && !texto && orden.value === "reciente" && visibles.length > 3 ? visibles[0] : null;
    visibles.forEach((c) => {
      c.principal = c === principal;
      c.nodo.classList.toggle("fj-celda--principal", c.principal);
      escribirMeta(c);
      pedirMalla(c.doc);
    });
    // Solo se tocan los que cambian de sitio: el foco y el cursor no se pierden.
    visibles.forEach((c, i) => { if (baldas.children[i] !== c.nodo) baldas.insertBefore(c.nodo, baldas.children[i] ?? null); });
    while (baldas.children.length > visibles.length) baldas.lastChild.remove();
    contar(visibles.length, texto);
    colocar();
    siguiente();
  }

  function contar(n, texto) {
    if (seccion === "ejemplos") { pintarEstado(estado, "Piezas de muestra. Cada una se abre como un documento nuevo, tuyo."); return; }
    if (!documentos.length) {
      pintarEstado(estado, { piezas: "Aún no hay piezas. Suelta aquí un STEP o un STL, o empieza por un ejemplo.", borradores: "No hay borradores.", papelera: "La papelera está vacía." }[seccion]);
      return;
    }
    const cosa = { piezas: ["pieza", "piezas"], borradores: ["borrador", "borradores"], papelera: ["pieza en la papelera", "piezas en la papelera"] }[seccion];
    pintarEstado(estado, texto.trim() ? (n ? `${n} de ${documentos.length}` : `Nada se llama «${texto.trim()}»`) : `${n} ${cosa[n === 1 ? 0 : 1]}`);
  }

  /** Lee dónde ha puesto la página cada celda y se lo dice a la escena. */
  function colocar() {
    if (!escena || raiz.hidden) return;
    escena.medidas(raiz.clientWidth, raiz.clientHeight);
    const huecos = new Map();
    const filas = new Map(); // y de la balda → tramos ocupados
    const margen = baldas.offsetLeft;
    for (const nodo of baldas.children) {
      const c = celdas.get(nodo.dataset.docId);
      const x = nodo.offsetLeft; const y = nodo.offsetTop + c.abrir.offsetHeight; // respecto del rollo
      huecos.set(c.doc.id, {
        x: x + nodo.offsetWidth / 2, y, ancho: nodo.offsetWidth * (c.principal ? 0.72 : 0.7), alto: c.abrir.offsetHeight * (c.principal ? 0.8 : 0.74),
        tibia: c.doc.borrador ? 0.32 : 0,
      });
      const tramos = filas.get(y) ?? [];
      const anterior = tramos.at(-1);
      if (anterior && x - anterior.hasta < 60) anterior.hasta = x + nodo.offsetWidth;
      else tramos.push({ desde: x, hasta: x + nodo.offsetWidth, y });
      filas.set(y, tramos);
    }
    // La última balda llega hasta el final aunque le falten piezas.
    const derecha = margen + baldas.clientWidth;
    const tablas = [...filas.values()].flat();
    for (const t of tablas) if (derecha - t.hasta > 10 && !tablas.some((o) => o !== t && o.y > t.y - 400 && o.y < t.y + 400 && o.desde >= t.hasta)) t.hasta = derecha;
    // Van de pared a pared: solo se corta la que deja sitio a la pieza principal.
    escena.colocar(huecos, tablas.map((t) => ({ ...t, desde: t.desde - margen < 4 ? -200 : t.desde, hasta: derecha - t.hasta < 4 ? raiz.clientWidth + 200 : t.hasta })));
    escena.desplazar(rollo.scrollTop);
  }

  function escalar() {
    let valor = null;
    if (comun) {
      // La escala la marca una pieza grande de las que hay, no la mayor: junto a un coche, un tornillo no se vería.
      const tallas = [...baldas.children].map((n) => mallas.get(n.dataset.docId)?.tam).filter(Boolean).map((t) => Math.max(...t)).sort((a, b) => a - b);
      const talla = tallas[Math.floor((tallas.length - 1) * 0.7)];
      if (talla) valor = 170 / talla;
    }
    escena?.ponerEscala(valor);
    for (const c of celdas.values()) escribirMeta(c);
  }

  let recolocar = null;
  function programarRecolocar() {
    clearTimeout(recolocar);
    recolocar = setTimeout(() => { if (raiz.hidden) return; if (orden.value === "tamano") pintar(); if (comun) escalar(); }, 500);
  }

  // ---------------- Desplazamiento: el lienzo y la página van en el mismo cuadro ----------------
  let rolloMeta = null;
  function avanzarRollo(dt) {
    if (rolloMeta !== null) {
      const v = rollo.scrollTop + (rolloMeta - rollo.scrollTop) * (1 - Math.exp(-14 * dt));
      const llega = Math.abs(rolloMeta - v) < 0.8;
      rollo.scrollTop = llega ? rolloMeta : v;
      if (llega) rolloMeta = null;
    }
    escena.rollo = rollo.scrollTop;
  }
  rollo.addEventListener("wheel", (ev) => {
    if (!escena || movimientoReducido() || ev.ctrlKey) return;
    ev.preventDefault();
    const paso = ev.deltaMode === 1 ? 34 : ev.deltaMode === 2 ? rollo.clientHeight : 1;
    const tope = rollo.scrollHeight - rollo.clientHeight;
    rolloMeta = Math.max(0, Math.min(tope, (rolloMeta ?? rollo.scrollTop) + ev.deltaY * paso));
    escena.pedir();
  }, { passive: false });
  rollo.addEventListener("scroll", () => { if (rolloMeta === null) escena?.desplazar(rollo.scrollTop); clearTimeout(refresco); refresco = setTimeout(siguiente, 120); });
  raiz.addEventListener("pointermove", (ev) => {
    if (ev.pointerType === "touch") return;
    const r = raiz.getBoundingClientRect();
    escena?.alumbrar(ev.clientX - r.left, ev.clientY - r.top);
  });
  raiz.addEventListener("pointerleave", () => escena?.alumbrar(null));
  new ResizeObserver(() => colocar()).observe(baldas);

  // ---------------- Acciones ----------------
  const fallo = (prefijo, error) => {
    const { texto, tipo } = describirFallo(prefijo, error);
    pintarEstado(estado, texto, tipo === "aviso" ? "aviso" : "error");
  };

  /** Coge la pieza: vuela al centro al rojo mientras se abre, y el banco aparece detrás. */
  async function coger(doc) {
    if (ocupado) return;
    ocupado = true;
    raiz.classList.add("is-cogiendo");
    rolloMeta = null;
    escena?.volar(doc.id);
    const minimo = new Promise((r) => setTimeout(r, escena && !movimientoReducido() ? 620 : 0));
    const [bien] = await Promise.all([abrirDocumento(doc), minimo]);
    ocupado = false;
    if (bien) { cerrar(); return; }
    raiz.classList.remove("is-cogiendo");
    escena?.posar();
  }

  async function conOcupado(prefijo, tarea) {
    if (ocupado) return;
    ocupado = true;
    try { await tarea(); } catch (error) { fallo(prefijo, error); } finally { ocupado = false; }
  }

  const quitar = (doc) => { documentos = documentos.filter((d) => d.id !== doc.id); pedidas.delete(doc.id); pintar(); };

  // Reversible: a la papelera no pide confirmación; nada se borra del disco.
  const tirar = (doc) => conOcupado("No se movió la pieza", async () => {
    await enviarDocumentoAPapelera(doc.id);
    quitar(doc);
    alPapelera(doc.id);
    const nombre = nombreLimpio(doc.nombre);
    pintarEstado(estado, `«${nombre}» está en la papelera. `);
    estado.append(boton("Deshacer", "fj-btn", () => conOcupado("No se restauró la pieza", async () => {
      await restaurarDePapelera(doc.id);
      alRestaurar(doc.id);
      await cargar();
    }), `Sacar ${nombre} de la papelera`));
  });

  const restaurar = (doc) => conOcupado("No se restauró la pieza", async () => {
    await restaurarDePapelera(doc.id);
    escena?.olvidar(doc.id);
    mallas.delete(doc.id);
    quitar(doc);
    alRestaurar(doc.id);
    pintarEstado(estado, `«${nombreLimpio(doc.nombre)}» vuelve a estar en su balda.`);
  });

  const conservar = (doc) => conOcupado(`No se conservó «${nombreLimpio(doc.nombre)}»`, async () => {
    const aviso = textoAviso(await conservarDocumento(doc.id));
    await cargar();
    pintarEstado(estado, aviso || `«${nombreLimpio(doc.nombre)}» conservada: ya no caduca.`, aviso ? "aviso" : "");
  });

  const purgar = (doc) => conOcupado("No se eliminó la pieza", async () => {
    if (!await confirmarBorrado(doc)) return;
    await purgarDePapelera(doc.id);
    quitar(doc);
    pintarEstado(estado, `«${nombreLimpio(doc.nombre)}» se eliminó para siempre.`);
  });

  function confirmarBorrado(doc) {
    return new Promise((resolver) => {
      const d = el("dialog", "fj-dialogo fj-dialogo--pregunta", null, { "aria-labelledby": "fj-borrar-titulo" });
      const caja = el("div", "fj-dialogo__form");
      const titulo = el("h3", "", `¿Eliminar «${nombreLimpio(doc.nombre)}» para siempre?`, { id: "fj-borrar-titulo" });
      const fin = (valor) => { d.close(); d.remove(); resolver(valor); };
      const no = boton("Dejarla en la papelera", "fj-btn", () => fin(false));
      const acciones = el("div", "fj-dialogo__acciones");
      acciones.append(no, boton("Eliminar para siempre", "fj-btn fj-btn--peligro", () => fin(true)));
      caja.append(titulo, el("p", "", "Se borran del servidor el documento, sus notas, su historial, su ensamble y lo exportado. No se puede deshacer. El archivo original que importaste no se toca."), acciones);
      d.append(caja);
      d.addEventListener("cancel", (ev) => { ev.preventDefault(); fin(false); });
      document.body.append(d);
      d.showModal();
      no.focus();
    });
  }

  // ---------------- Secciones ----------------
  async function cargar() {
    const esta = ++vuelta;
    try {
      const lista = seccion === "papelera" ? await listarPapelera()
        : (await listarDocumentos({ borradores: seccion === "borradores" })).filter((d) => seccion !== "borradores" || d.borrador);
      if (esta !== vuelta) return;
      documentos = lista.map((d) => ({ ...d, papelera: seccion === "papelera" ? d.papelera ?? "sin fecha" : undefined }));
      pintar();
      if (seccion === "piezas" && obrero && await tieneSesion()) {
        const tiradas = await listarPapelera().catch(() => null);
        if (tiradas) obrero.postMessage({ conservar: [...lista, ...tiradas].map((d) => d.id) });
      }
    } catch (error) {
      if (esta === vuelta) pintarEstado(estado, textoFallo("No se pudo leer el almacén", error), "error");
    }
  }

  function ver(clave) {
    if (seccion !== clave) {
      seccion = clave;
      documentos = [];
      pedidas.clear(); cola.length = 0;
      for (const id of [...celdas.keys()]) { celdas.get(id).nodo.remove(); escena?.olvidar(id); }
      celdas.clear();
      rollo.scrollTop = 0;
    }
    for (const b of botonesSeccion) b.setAttribute("aria-pressed", String(b.dataset.seccion === clave));
    const muestras = clave === "ejemplos";
    baldas.hidden = campo.hidden = orden.hidden = escala.hidden = muestras;
    ejemplos.hidden = !muestras;
    if (muestras) { vuelta++; contar(0, ""); colocar(); void cargarEjemplos(ejemplos, (e) => { cerrar(); void abrirEjemplo(e); }); }
    else { if (!documentos.length) pintarEstado(estado, "Abriendo el almacén…"); void cargar(); }
  }

  let previo = null;
  function mostrar(clave = "piezas") {
    // También mientras se está yendo: quien vuelve a pulsar quiere quedarse.
    if (raiz.hidden || raiz.classList.contains("is-saliendo")) {
      previo = document.activeElement;
      raiz.hidden = false;
      raiz.classList.remove("is-cogiendo", "is-saliendo");
      app.classList.add("fj-app--almacen");
      empezarEscena();
      escena?.activar(true);
      escena?.posar();
    }
    volver.hidden = !hayBanco();
    ver(clave);
    alCambiar();
    if (matchMedia("(pointer: fine)").matches) buscar.focus({ preventScroll: true });
  }

  function cerrar() {
    if (raiz.hidden || raiz.classList.contains("is-saliendo")) return;
    app.classList.remove("fj-app--almacen");
    raiz.classList.add("is-saliendo");
    alCambiar();
    const fin = () => {
      if (!raiz.classList.contains("is-saliendo")) return;
      raiz.hidden = true;
      raiz.classList.remove("is-saliendo", "is-cogiendo");
      escena?.posar();
      escena?.activar(false);
    };
    if (movimientoReducido() || !escena) fin(); else setTimeout(fin, 420);
    if (previo?.isConnected && !raiz.contains(previo)) previo.focus({ preventScroll: true });
    previo = null;
  }

  buscar.addEventListener("input", () => { rolloMeta = null; rollo.scrollTop = 0; pintar(); });
  orden.addEventListener("change", pintar);
  raiz.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      if (buscar.value) { buscar.value = ""; pintar(); buscar.focus(); } else if (hayBanco()) cerrar(); else return;
      ev.preventDefault(); ev.stopPropagation();
      return;
    }
    if (ev.target === buscar && ev.key === "Enter") { ev.preventDefault(); baldas.querySelector(".fj-celda__abrir")?.click(); return; }
    const pasos = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[ev.key];
    const enCelda = ev.target.closest?.(".fj-celda");
    if (!pasos || ev.target === orden || (ev.target === buscar && ev.key !== "ArrowDown")) return;
    ev.preventDefault();
    if (!enCelda) { baldas.querySelector(".fj-celda__abrir")?.focus(); return; }
    // La celda más cercana en esa dirección, por donde están de verdad.
    const centro = (n) => { const r = n.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
    const [x, y] = centro(enCelda);
    let mejor = null;
    for (const n of baldas.children) {
      const [a, b] = centro(n);
      const avance = (a - x) * pasos[0] + (b - y) * pasos[1];
      if (n === enCelda || avance < 20) continue;
      const coste = avance + 3 * Math.abs((a - x) * pasos[1] + (b - y) * pasos[0]);
      if (!mejor || coste < mejor.coste) mejor = { n, coste };
    }
    if (!mejor && ev.key === "ArrowUp") buscar.focus();
    mejor?.n.querySelector(".fj-celda__abrir").focus();
  });

  document.addEventListener("forja:library-changed", () => {
    if (raiz.hidden || seccion === "ejemplos") return;
    clearTimeout(recarga);
    recarga = setTimeout(() => void cargar(), 150);
  });
  let recarga = null;

  return {
    mostrar, cerrar,
    marcar(m) { marcas = m; for (const c of celdas.values()) escribirCharla(c); },
    get cogiendo() { return raiz.classList.contains("is-cogiendo") && ocupado; },
    get abierto() { return !raiz.hidden && !raiz.classList.contains("is-saliendo"); },
  };
}
