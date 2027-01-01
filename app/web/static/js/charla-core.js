// Forja — la conversación con el agente (ADR 0055): lógica pura, probada en tests/web/charla.test.mjs.

/** Junta las entradas del servidor en turnos: lo que dices, los pasos que da y lo que contesta. */
export function turnos(entradas) {
  const l = []; const ideas = new Map(entradas.filter((e) => e.de === "idea").map((e) => [e.id, { ...e, documento: e.documento_id, version: e.fin ?? e.t, pasos: [] }]));
  for (const e of entradas) {
    const suya = ideas.get(e.de === "idea" ? e.id : e.de === "paso" ? e.encargo : null);
    if (e.de === "idea") {
      let u = l.at(-1);
      if (u?.tipo !== "ideas" || u.padre !== e.padre) l.push(u = { tipo: "ideas", id: `i-${e.padre}`, padre: e.padre, ideas: [], documento: null });
      u.ideas.push(suya);
    } else if (suya) { // «Tres ideas»: cada paso va con la suya, no al hilo
      suya.pasos.push(e);
      if (e.documento_id && HACE.has(e.herramienta) && e.estado === "hecho") { suya.documento = e.documento_id; suya.version = e.fin ?? e.t; }
    } else if (e.de === "paso") {
      let u = l.at(-1);
      if (u?.tipo !== "pasos") l.push(u = { tipo: "pasos", id: `p-${e.id}`, pasos: [], documento: null, version: 0, sobre: null });
      u.pasos.push(e);
      if (e.documento_id && HACE.has(e.herramienta) && e.estado === "hecho") { u.documento = e.documento_id; u.version = e.fin ?? e.t; u.sobre = e.sobre ?? u.sobre; }
      if (e.variantes?.length && e.documento_id) l.push({ tipo: "variantes", id: `v-${e.id}`, de: e.documento_id, version: e.fin ?? e.t, variantes: e.variantes, documento: null }); // ADR 0062
    } else if (e.de === "plan") { // ADR 0063: lo que va a hacer, tachándose
      if (!ideas.has(e.encargo)) l.push({ tipo: "plan", id: e.id, pasos: e.pasos, van: e.van, vivo: entradas.some((x) => x.id === e.encargo && x.estado === "en_ello"), documento: null });
    } else if (e.de === "enlace") l.push({ tipo: "enlace", id: e.id, sentido: e.sentido, documento: null, lleva: e.documento_id });
    else l.push({ tipo: e.de === "agente" ? "agente" : "persona", id: e.id, ...e, documento: e.de === "agente" ? e.documento_id : null, version: e.t });
  }
  // La misma pieza no se enseña dos veces seguidas: la tarjeta va con lo último que se dijo de ella.
  let visto = null;
  for (let i = l.length - 1; i >= 0; i--) {
    if (l[i].tipo === "persona" || l[i].tipo === "ideas") { visto = null; continue; } if (l[i].tipo === "plan") continue;
    if (l[i].documento && l[i].documento === visto) l[i].documento = null; else if (l[i].documento) visto = l[i].documento;
  }
  return l;
}
/** «variante-alas-grandes» → «Alas grandes». */
export function tituloRama(rama) {
  const t = rama.replace(/^(variante|idea|versi[oó]n)[-_ ]+/i, "").replace(/[-_]/g, " ").trim() || rama;
  return rama === "main" ? "La principal" : t.charAt(0).toUpperCase() + t.slice(1);
}
/** Las herramientas que cambian la pieza. */
export const HACE = new Set(["ejecutar_script", "parametros", "restaurar", "abrir_archivo"]);

/** Cómo va un plan: «2 de 5», «Hecho» o dónde se quedó. */
export const decirPlan = ({ pasos, van, vivo }) => (van >= pasos.length ? "Hecho" : vivo ? `${van} de ${pasos.length}` : `Se quedó en ${van} de ${pasos.length}`);
export const enMarcha = (u) => u.pasos.some((p) => p.estado === "en_marcha");
/** Cuánto se ha tardado: «0:42», «2:05». */
export const reloj = (s) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, "0")}`;
export function duracion(s) {
  const n = Math.max(0, Math.round(s));
  if (n < 60) return `${n} s`;
  return n % 60 && n < 600 ? `${Math.floor(n / 60)} min ${n % 60} s` : `${Math.round(n / 60)} min`;
}
/** «7 pasos en 2 min 10 s». */
export function resumen(u) {
  const hasta = Math.max(...u.pasos.map((p) => p.fin ?? p.t)); const n = u.pasos.length;
  return `${n} ${n === 1 ? "paso" : "pasos"} en ${duracion(hasta - u.pasos[0].t)}`;
}

/** Lo que se dice del agente. `pendientes`: hay algo tuyo que nadie ha recogido. `otro`: está con otro diseño. */
export function decirEstado({ estado, desde }, { ahora, paso = null, pendientes = false, dibuja = false, otro = false } = {}) {
  const t = desde ? ahora - desde : 0;
  if (otro && ["trabajando", "pensando"].includes(estado)) return { texto: pendientes ? "En cola" : "Ahora está con otra pieza", tono: "otro", t: null };
  if (estado === "trabajando") return { texto: paso ?? "Trabajando", tono: "vivo", t };
  if (estado === "pensando") return { texto: dibuja ? "Dibujando" : "Pensando", tono: "vivo", t };
  if (estado === "escuchando") return { texto: "A la escucha", tono: "listo", t: null };
  if (estado === "callado") return { texto: `Sin noticias desde hace ${duracion(t)}`, tono: "aviso", t: null };
  return { texto: pendientes ? "No hay nadie a la escucha" : "Sin conectar", tono: pendientes ? "aviso" : "apagado", t: null };
}

/** Lo que ha pasado desde la última vez: `{ respuestas, versiones }`. La primera vez no hay novedades. */
export function novedades(antes, entradas) {
  if (!antes) return { respuestas: [], versiones: [], siguen: [] };
  const ideas = new Set(entradas.filter((e) => e.de === "idea").map((e) => e.id)); // se eligen, no se abren solas
  return {
    respuestas: entradas.filter((e) => e.de === "agente" && !antes.has(e.id)),
    siguen: entradas.filter((e) => e.de === "enlace" && e.sentido === "sigue" && !antes.has(e.id)),
    versiones: entradas.filter((e) => e.de === "paso" && e.estado === "hecho" && e.documento_id && HACE.has(e.herramienta) && !ideas.has(e.encargo) && antes.get(e.id) !== "hecho"),
  };
}
export const huella = (entradas) => new Map(entradas.map((e) => [e.id, e.estado ?? "dicho"]));

/** El encargo que lleva ahora el Claude de Forja (ADR 0056), o null. */
export const enManos = (entradas) => entradas.findLast((e) => e.motor && e.estado === "en_ello" && !e.con_otro && (e.de === "persona" || e.de === "idea")) ?? null;
/** Lo que se dice de una idea mientras se hace y al acabar. */
export function decirIdea(idea, vivo) {
  if (idea.estado === "fallo") return idea.mensaje ?? "No salió"; if (idea.estado === "parado") return "Parada";
  if (idea.estado === "hecho") return idea.documento ? "" : (idea.mensaje ?? "No hizo ninguna pieza");
  const paso = idea.pasos.findLast((p) => p.estado === "en_marcha"); if (paso) return paso.texto;
  return vivo?.fase === "escribiendo" ? `Dibujando, ${vivo.lineas ?? 0} ${vivo.lineas === 1 ? "línea" : "líneas"}` : idea.documento ? "Mejorándola" : "Pensando";
}

// ---------------- una conversación por diseño (ADR 0061) ----------------
/** La de lo que aún no se ha pedido: el servidor le da nombre con el primer mensaje. */
export const EN_BLANCO = "nuevo";
/** De qué conversación es lo que se va a decir. Lo que se pide para un objeto empieza la suya: la pieza será otra. */
export const hiloDe = (t) => t.hilo ?? t.pieza ?? (t.sobre === "objeto" ? null : t.documento) ?? EN_BLANCO;
/** Lo que se marca de una conversación que no se está viendo: trabajando, espera, elige, lista o nada. */
export const marcaDe = (h, visible) => (h.estado === "trabajando" || h.estado === "espera" ? h.estado : h.hilo === visible ? null : h.estado === "elige" ? "elige" : h.sin_leer ? "lista" : null);
export const DICE_MARCA = { trabajando: "Trabajando", espera: "En cola", elige: "Elige una", lista: "Listo" };
const ORDEN = ["trabajando", "elige", "lista", "espera"];
/** Las otras que piden algo ahora, la que está en marcha primero. */
export const otras = (hilos, visible) => hilos.filter((h) => h.vive && h.hilo !== visible).map((h) => ({ ...h, marca: marcaDe(h, visible) })).filter((h) => h.marca).sort((a, b) => ORDEN.indexOf(a.marca) - ORDEN.indexOf(b.marca) || b.t - a.t);
/** Lo último que se habló, en una línea: «Tú: más alto». */
export const ultimo = (h) => (h.de === "persona" ? `Tú: ${h.texto}` : h.texto);
