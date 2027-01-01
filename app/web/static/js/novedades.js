// ADR 0059: avisar de que hay una Forja más nueva y dejar que la persona decida.
// El aviso es un botón en la barra y, la primera vez, una tarjeta en el almacén. «Actualizar» solo
// existe si en el equipo se encendió (`scripts/actualizar.sh --con-boton`); si no, se enseña la orden.
// Las notas vienen de GitHub: se leen como texto y nunca como HTML.
import { forgetSessionToken, requestSessionToken } from "./auth.js?v=20261208";

export const TEXTOS_NOVEDADES = {
  orden: "sh scripts/actualizar.sh",
  ordenBoton: "sh scripts/actualizar.sh --con-boton",
  comoOrden: "Ejecútalo en una terminal, dentro de la carpeta de Forja:",
  comoBoton: "¿Prefieres un botón aquí? Enciéndelo una vez con:",
  garantia: "Tus piezas no cambian. Se copian antes, y si algo falla vuelve sola la versión que tienes.",
  corte: "Forja se apaga un momento al final: lo que tu agente tenga a medias se corta.",
  nadie: "El equipo de Forja no recogió el pedido, así que lo retiré. Actualízala con la orden:",
  tarda: "Forja lleva unos minutos sin contestar. Mira en su equipo: docker compose logs forja",
};
export const PASOS = [
  ["bajar", "Traer la versión nueva"],
  ["construir", "Construirla aparte"],
  ["ensayar", "Arrancarla sin tus piezas, para ver que funciona"],
  ["respaldar", "Copiar tus piezas"],
  ["cambiar", "Hacer el cambio"],
  ["comprobar", "Comprobar que contesta"],
];
const GRUPOS = [
  [/^(destacado|lo más nuevo|highlights)/i, "destacado"],
  [/^(added|nuevo|añadido)/i, "nuevo"],
  [/^(changed|cambi|removed|quitado|deprecated)/i, "cambia"],
  [/^(fixed|arreglado|corregido)/i, "arreglado"],
  [/^(security|seguridad)/i, "seguridad"],
];
export const ROTULOS = { nuevo: "Nuevo", cambia: "Cambia", arreglado: "Arreglado", seguridad: "Seguridad" };
const ESPERA_RECOGER_MS = 20000;
const ESPERA_VUELTA_MS = 6 * 60000;
const RECIENTE_S = 15 * 60;

// ---------------------------------------------------------------- Puro
export function comparar(a, b) {
  const [x, y] = [a, b].map((v) => String(v).split(".").map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}

const sinMarcas = (t) => t.replace(/ ?\((?:[^()]*; )?ADR \d{4}\)/g, "").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim();

/** «**Título**: lo demás», «Título (detalle): lo demás» o una frase suelta. */
function punto(crudo) {
  const negrita = /^\*\*(.+?)\*\*[\s:.]*([\s\S]*)$/.exec(crudo);
  let titulo = negrita ? negrita[1] : crudo; let texto = negrita ? negrita[2] : "";
  if (!negrita) {
    const corte = /^(.{4,160}?)(?:: | — |\. )([\s\S]+)$/.exec(crudo);
    if (corte) [, titulo, texto] = corte;
  }
  titulo = sinMarcas(titulo).replace(/[.:]$/, ""); texto = sinMarcas(texto);
  return { titulo, texto: texto && texto[0].toUpperCase() + texto.slice(1) };
}

/** Las notas de una versión (el trozo del CHANGELOG), repartidas. Lo que no se entiende se deja fuera. */
export function leerNotas(markdown) {
  const sale = { destacado: [], nuevo: [], cambia: [], arreglado: [], seguridad: [] };
  let grupo = null; let abierto = null;
  const cerrar = () => { if (abierto !== null && grupo) sale[grupo].push(punto(abierto.trim())); abierto = null; };
  for (const linea of String(markdown ?? "").split(/\r?\n/)) {
    const titulo = /^#{2,4}\s+(.+)$/.exec(linea); const guion = /^[-*]\s+(.+)$/.exec(linea);
    if (titulo) { cerrar(); grupo = GRUPOS.find(([re]) => re.test(titulo[1].trim()))?.[1] ?? null; }
    else if (guion) { cerrar(); abierto = guion[1]; }
    else if (/^\s+\S/.test(linea) && abierto !== null) abierto += ` ${linea.trim()}`;
    else cerrar();
  }
  cerrar(); return sale;
}

/** Lo que se enseña de varias versiones a la vez: lo destacado de la más nueva a la más vieja, y el resto contado. */
export function reunir(versiones, tope = 6) {
  const leidas = versiones.map((v) => ({ ...v, puntos: leerNotas(v.notas) }));
  let arriba = leidas.flatMap((v) => v.puntos.destacado);
  const deRelleno = arriba.length === 0;
  if (deRelleno) arriba = leidas.flatMap((v) => [...v.puntos.nuevo, ...v.puntos.cambia, ...v.puntos.seguridad, ...v.puntos.arreglado]);
  const cuenta = Object.fromEntries(Object.keys(ROTULOS).map((g) => [g, leidas.reduce((n, v) => n + v.puntos[g].length, 0)]));
  return { arriba: arriba.slice(0, tope), leidas, cuenta, todo: Object.values(cuenta).reduce((a, b) => a + b, 0), cabe: deRelleno && arriba.length <= tope };
}

export function resumirCuenta(cuenta) {
  const n = (c, uno, varios) => (c ? `${c} ${c === 1 ? uno : varios}` : "");
  const partes = [n(cuenta.nuevo, "novedad", "novedades"), n(cuenta.cambia, "cambio", "cambios"), n(cuenta.arreglado, "arreglo", "arreglos"), n(cuenta.seguridad, "mejora de seguridad", "mejoras de seguridad")].filter(Boolean);
  return partes.length > 1 ? `${partes.slice(0, -1).join(", ")} y ${partes.at(-1)}` : partes[0] ?? "";
}

/** ¿Hay una actualización en marcha ahora mismo, la haya empezado quien la haya empezado? */
export function enMarcha(d, ahora = Date.now()) {
  const p = d?.progreso;
  return Boolean(p && p.fase !== "lista" && p.fase !== "fallo" && ahora / 1000 - p.hora < RECIENTE_S);
}

/**
 * Qué enseñar mientras se actualiza. `d` es la última respuesta (null si Forja no contesta), `de` la
 * versión al empezar, `desde` cuándo se pidió y `vista` la última fase vista.
 */
export function momento({ d, de, desde, vista = null, ahora = Date.now(), mudaDesde = null }) {
  if (!d) return ahora - (mudaDesde ?? ahora) > ESPERA_VUELTA_MS ? { que: "muda", fase: vista } : { que: "sigue", fase: vista === "respaldar" || vista === null ? vista : "cambiar" };
  if (d.version !== de) return { que: "lista", fase: "lista" };
  const p = d.progreso; const mia = p && p.hora * 1000 >= desde - 5000;
  if (mia && p.fase === "fallo") return { que: "fallo", fase: p.paso || vista, motivo: p.motivo };
  if (mia && p.fase === "lista") return { que: "sigue", fase: "comprobar" };
  if (mia) return { que: "sigue", fase: p.fase };
  if (ahora - desde > ESPERA_RECOGER_MS) return { que: "nadie", fase: null };
  return { que: "sigue", fase: null };
}

// ---------------------------------------------------------------- Página
const nodo = (tag, clase, texto) => { const n = document.createElement(tag); if (clase) n.className = clase; if (texto !== undefined) n.textContent = texto; return n; };
const boton = (texto, clase, alPulsar) => { const b = nodo("button", clase, texto); b.type = "button"; b.onclick = alPulsar; return b; };
const guardado = {
  leer: (k) => { try { return localStorage.getItem(`forja.${k}`) ?? ""; } catch { return ""; } },
  poner: (k, v) => { try { localStorage.setItem(`forja.${k}`, v); } catch { /* navegación privada */ } },
};
async function pedir(ruta, method = "GET") {
  const corta = new AbortController(); const reloj = setTimeout(() => corta.abort(), 12000);
  try {
    const r = await fetch(ruta, { method, credentials: "same-origin", headers: { Accept: "application/json" }, signal: corta.signal });
    const datos = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, datos, error: typeof datos?.detail === "string" ? datos.detail : `Forja respondió con un error (${r.status}).` };
  } catch { return { ok: false, status: 0, datos: null, error: "No se pudo conectar con Forja." }; } finally { clearTimeout(reloj); }
}
/** Pide la clave si este navegador no tiene sesión. `null` si la persona lo deja. */
async function conSesion(pregunta, motivo) {
  for (let vez = 0; ; vez++) {
    if (!(await requestSessionToken(motivo).catch(() => ""))) return null;
    const r = await pregunta(); if (r.status !== 401 || vez) return r; forgetSessionToken();
  }
}
function orden(texto) {
  const caja = nodo("div", "fj-nov__orden"); const codigo = nodo("code", "", texto);
  const copiar = boton("Copiar", "fj-btn fj-btn--ghost", async () => { try { await navigator.clipboard.writeText(texto); copiar.textContent = "Copiado"; } catch { getSelection()?.selectAllChildren(codigo); copiar.textContent = "Cópialo a mano"; } });
  caja.append(codigo, copiar); return caja;
}
const puntoNodo = (p) => { const li = nodo("li", ""); li.append(nodo("strong", "", p.titulo)); if (p.texto) li.append(nodo("span", "", p.texto)); return li; };
function lista(reunido) {
  const trozos = []; const ul = nodo("ul", "fj-nov__lista"); ul.append(...reunido.arriba.map(puntoNodo)); trozos.push(ul);
  if (!reunido.cabe && reunido.todo) {
    const mas = nodo("details", "fj-nov__todo"); mas.append(nodo("summary", "", `Todo lo que trae: ${resumirCuenta(reunido.cuenta)}`));
    for (const v of reunido.leidas) {
      if (reunido.leidas.length > 1) mas.append(nodo("h3", "", v.version));
      for (const [g, rotulo] of Object.entries(ROTULOS)) if (v.puntos[g].length) { const u = nodo("ul", "fj-nov__menudo"); u.append(...v.puntos[g].map(puntoNodo)); mas.append(nodo("h4", "", rotulo), u); }
    }
    trozos.push(mas);
  }
  return trozos;
}

export function montarNovedades({ pildora, enEntrada = () => false }) {
  let d = null; let tarjeta = null; let abierto = null;
  const arranque = { version: null };   // la versión que sirvió esta página
  const nueva = () => d?.nuevas?.[0] ?? null;

  function quitarTarjeta() { tarjeta?.remove(); tarjeta = null; }
  function ponerTarjeta(titulo, texto, accion, alPulsar, alCerrar = () => {}) {
    quitarTarjeta(); tarjeta = nodo("aside", "fj-nov-tarjeta"); tarjeta.setAttribute("role", "status");
    const cerrar = boton("×", "fj-btn fj-btn--ghost fj-btn--icon", () => { alCerrar(); quitarTarjeta(); }); cerrar.setAttribute("aria-label", "Cerrar aviso");
    const cuerpo = nodo("div", ""); cuerpo.append(nodo("strong", "", titulo)); if (texto) cuerpo.append(nodo("span", "", texto));
    tarjeta.append(cuerpo, boton(accion, "fj-btn fj-btn--primary", () => { quitarTarjeta(); alPulsar(); }), cerrar); document.body.append(tarjeta);
  }

  function pintar() {
    const v = nueva(); const va = enMarcha(d); const saltada = v && guardado.leer("version.saltada") === v.version;
    pildora.hidden = !(va || (v && !saltada)); pildora.classList.toggle("is-viva", va);
    pildora.textContent = va ? "Actualizando…" : v ? `Forja ${v.version}` : ""; pildora.title = va ? "Forja se está actualizando" : "Hay una versión nueva de Forja";
    if (arranque.version && d.version !== arranque.version && !abierto) { ponerTarjeta(`Forja ya está en la ${d.version}`, "Recarga para usarla.", "Recargar", recargar); return; }
    if (v && !saltada && !va && !abierto && !tarjeta && enEntrada() && guardado.leer("version.avisada") !== v.version) {
      const primero = reunir(d.nuevas, 1).arriba[0];
      ponerTarjeta(`Ya salió Forja ${v.version}`, primero?.titulo ?? "", "Ver qué trae", abrir, () => guardado.poner("version.avisada", v.version));
    }
  }
  const recargar = () => { guardado.poner("version.estrena", arranque.version ?? ""); location.reload(); };

  async function revisar() {
    const r = await pedir("/version"); if (!r.ok || !r.datos?.version) return;   // una Forja anterior no tiene esta ruta
    d = r.datos; arranque.version ??= d.version; pintar();
  }

  // ------------------------------------------------ La ventana
  function ventana(clase = "") {
    const v = nodo("dialog", `fj-dialogo fj-nov ${clase}`); v.setAttribute("aria-labelledby", "fj-nov-titulo");
    v.onclose = () => { v.remove(); if (abierto === v) abierto = null; if (d) pintar(); };
    document.body.append(v); abierto = v; v.showModal(); return v;
  }
  function cabecera(de, a, bajada) {
    const c = nodo("header", "fj-nov__cabeza"); const h = nodo("h2", "fj-nov__numero", a); h.id = "fj-nov-titulo"; h.setAttribute("aria-label", `Forja ${a}`);
    c.append(nodo("p", "fj-nov__de", de), h); if (bajada) c.append(nodo("p", "fj-nov__bajada", bajada)); return c;
  }
  const fecha = (iso) => { const t = Date.parse(`${iso}T12:00:00`); return Number.isFinite(t) ? new Date(t).toLocaleDateString("es", { day: "numeric", month: "long" }) : ""; };

  function abrir() {
    if (abierto || !d) return;
    if (enMarcha(d)) { seguir(ventana(), d.progreso.a, d.progreso.hora * 1000); return; }
    const v = nueva(); if (!v) return;
    guardado.poner("version.avisada", v.version); quitarTarjeta();
    const w = ventana(); const r = reunir(d.nuevas); const error = nodo("p", "fj-pregunta__error"); error.setAttribute("role", "alert"); error.hidden = true;
    const cuerpo = nodo("div", "fj-nov__cuerpo"); cuerpo.append(...lista(r));
    const web = nodo("a", "fj-nov__web", "Verla en GitHub"); web.href = v.url; web.target = "_blank"; web.rel = "noopener noreferrer"; cuerpo.append(web);
    const pie = nodo("footer", "fj-nov__pie");
    const fila = nodo("div", "fj-dialogo__acciones");
    const saltar = boton("Saltar esta versión", "fj-btn fj-btn--ghost", () => { guardado.poner("version.saltada", v.version); w.close(); });
    const luego = boton("Más tarde", "fj-btn", () => w.close());
    if (d.boton) {
      const ya = boton(`Actualizar a la ${v.version}`, "fj-btn fj-btn--primary", async () => {
        ya.disabled = true; error.hidden = true;
        const r2 = await conSesion(() => pedir("/version/actualizar", "POST"), "Vas a actualizar Forja");
        ya.disabled = false; if (!r2) return;
        if (!r2.ok) { error.textContent = r2.error; error.hidden = false; return; }
        seguir(w, v.version, Date.now());
      });
      pie.append(nodo("p", "fj-nov__nota", `${TEXTOS_NOVEDADES.garantia} ${TEXTOS_NOVEDADES.corte}`), error); fila.append(saltar, luego, ya);
    } else {
      const aparte = nodo("details", "fj-nov__aparte"); aparte.append(nodo("summary", "", "Quiero un botón para la próxima"), nodo("p", "fj-nov__nota", TEXTOS_NOVEDADES.comoBoton), orden(TEXTOS_NOVEDADES.ordenBoton));
      pie.append(nodo("p", "fj-nov__nota", TEXTOS_NOVEDADES.comoOrden), orden(TEXTOS_NOVEDADES.orden), nodo("p", "fj-nov__nota", TEXTOS_NOVEDADES.garantia), aparte); fila.append(saltar, luego);
    }
    pie.append(fila); w.replaceChildren(cabecera(`Tienes la ${d.version}`, v.version, `Forja, ${fecha(v.fecha)}`), cuerpo, pie); w.focus();
  }

  /** Los pasos, según los cuenta el equipo de Forja, hasta que esta página pueda recargarse. */
  function seguir(w, a, desde) {
    const de = d.version; let vista = null; let muda = null; let vivo = true;
    const filas = new Map(PASOS.map(([id, texto]) => [id, nodo("li", "", texto)]));
    const ol = nodo("ol", "fj-nov__pasos"); ol.append(...filas.values());
    const dicho = nodo("p", "fj-nov__nota", "Puedes cerrar esta ventana: sigue sola."); dicho.setAttribute("role", "status");
    const cuerpo = nodo("div", "fj-nov__cuerpo"); cuerpo.append(ol); const pie = nodo("footer", "fj-nov__pie"); const fila = nodo("div", "fj-dialogo__acciones"); fila.append(boton("Cerrar", "fj-btn", () => w.close())); pie.append(dicho, fila);
    w.classList.add("fj-nov--marcha"); w.replaceChildren(cabecera(`De la ${de} a la`, a), cuerpo, pie);
    w.addEventListener("close", () => { vivo = false; void revisar(); });
    const marcar = (fase, fallo = false) => {
      const i = PASOS.findIndex(([id]) => id === fase);
      PASOS.forEach(([id], k) => { const li = filas.get(id); li.className = fase === "lista" || k < i ? "is-hecho" : k === i ? (fallo ? "is-fallo" : "is-ahora") : ""; if (k === i && !fallo) li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current"); });
      w.style.setProperty("--calor", fase === "lista" ? 1 : Math.max(0, i) / PASOS.length);
    };
    marcar("bajar");
    const mirar = async () => {
      if (!vivo) return;
      const r = await pedir("/version"); if (!vivo) return;
      const ahora = Date.now(); if (r.ok && r.datos) { d = r.datos; muda = null; } else muda ??= ahora;
      const m = momento({ d: r.ok ? r.datos : null, de, desde, vista, ahora, mudaDesde: muda });
      if (m.fase && m.fase !== vista) { vista = m.fase; marcar(vista, m.que === "fallo"); }
      if (m.que === "lista") { marcar("lista"); dicho.textContent = `Forja ${d.version} está en marcha. Recargando…`; guardado.poner("version.estrena", de); setTimeout(() => location.reload(), 1400); return; }
      if (m.que === "fallo") { marcar(vista, true); dicho.classList.add("is-fallo"); dicho.textContent = `${m.motivo || "No se pudo actualizar."} Tienes la ${de} y tus piezas están como estaban.`; return; }
      if (m.que === "nadie") { await pedir("/version/actualizar", "DELETE"); ol.remove(); dicho.textContent = TEXTOS_NOVEDADES.nadie; dicho.after(orden(TEXTOS_NOVEDADES.orden)); return; }
      if (m.que === "muda") { dicho.classList.add("is-fallo"); dicho.textContent = TEXTOS_NOVEDADES.tarda; return; }
      if (!r.ok) dicho.textContent = "Forja se está cambiando. Vuelve sola en unos segundos.";
      setTimeout(mirar, 1500);
    };
    setTimeout(mirar, 800);
  }

  /** Recién estrenada: qué hay de nuevo, una sola vez. */
  function estrenar() {
    const de = guardado.leer("version.estrena"); if (!de) return; guardado.poner("version.estrena", "");
    if (comparar(d.version, de) <= 0 || !d.esta || abierto) return;
    const w = ventana("fj-nov--estrena"); const cuerpo = nodo("div", "fj-nov__cuerpo"); cuerpo.append(...lista(reunir([d.esta])));
    const pie = nodo("footer", "fj-nov__pie"); const fila = nodo("div", "fj-dialogo__acciones"); fila.append(boton("A trabajar", "fj-btn fj-btn--primary", () => w.close())); pie.append(fila);
    w.replaceChildren(cabecera("Ya tienes la", d.version), cuerpo, pie);
  }

  /** «Acceso» enseña siempre la versión y deja buscar. */
  function seccion() {
    const s = nodo("section", "fj-acceso__seccion"); const fila = nodo("div", "fj-configurar__botones"); const texto = nodo("p", "fj-acceso__texto"); texto.setAttribute("role", "status");
    const ver = boton("Ver qué trae", "fj-btn fj-btn--primary", () => { const caja = s.closest("dialog"); caja?.querySelector(".fj-dialogo__acciones .fj-btn--ghost")?.click(); setTimeout(abrir, 60); });
    const buscar = boton("Buscar ahora", "fj-btn", async () => { buscar.disabled = true; texto.textContent = "Preguntando a GitHub…"; const r = await pedir("/version/buscar", "POST"); if (r.ok) { d = r.datos; pintar(); } buscar.disabled = false; decir(); });
    const decir = () => {
      const v = nueva(); ver.hidden = !v; buscar.hidden = Boolean(v) || d?.avisa === false;
      texto.textContent = !d ? "No se pudo leer la versión." : v ? `Tienes la ${d.version} y ya salió la ${v.version}.` : d.avisa === false ? `Tienes la ${d.version}. Los avisos están apagados en este equipo.`
        : d.mirado_hace_s === null || d.sin_respuesta ? `Tienes la ${d.version}. No pude preguntar a GitHub si hay otra.` : `Tienes la ${d.version}, la última.`;
    };
    decir(); fila.append(ver, buscar); s.append(nodo("h3", "", "Versión"), texto, fila); return s;
  }

  pildora.onclick = abrir;
  void revisar().then(() => { if (d) estrenar(); });
  setInterval(() => { if (document.visibilityState === "visible") void revisar(); }, 6 * 3600e3);
  return { revisar, abrir, seccion };
}
