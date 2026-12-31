// Forja — la conversación con el agente (ADR 0055): lógica pura, probada en tests/web/charla.test.mjs.

/** Junta las entradas del servidor en turnos: lo que dices, los pasos que da y lo que contesta. */
export function turnos(entradas) {
  const l = [];
  for (const e of entradas) {
    if (e.de === "paso") {
      let u = l.at(-1);
      if (u?.tipo !== "pasos") l.push(u = { tipo: "pasos", id: `p-${e.id}`, pasos: [], documento: null, version: 0, sobre: null });
      u.pasos.push(e);
      if (e.documento_id && HACE.has(e.herramienta) && e.estado === "hecho") { u.documento = e.documento_id; u.version = e.fin ?? e.t; u.sobre = e.sobre ?? u.sobre; }
    } else l.push({ tipo: e.de === "agente" ? "agente" : "persona", id: e.id, ...e, documento: e.de === "agente" ? e.documento_id : null, version: e.t });
  }
  // La misma pieza no se enseña dos veces seguidas: la tarjeta va con lo último que se dijo de ella.
  let visto = null;
  for (let i = l.length - 1; i >= 0; i--) {
    if (l[i].tipo === "persona") { visto = null; continue; }
    if (l[i].documento && l[i].documento === visto) l[i].documento = null; else if (l[i].documento) visto = l[i].documento;
  }
  return l;
}
/** Las herramientas que cambian la pieza. */
export const HACE = new Set(["ejecutar_script", "parametros", "restaurar", "abrir_archivo"]);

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

/** Lo que se dice del agente. `pendientes`: hay algo tuyo que nadie ha recogido. */
export function decirEstado({ estado, desde }, { ahora, paso = null, pendientes = false } = {}) {
  const t = desde ? ahora - desde : 0;
  if (estado === "trabajando") return { texto: paso ?? "Trabajando", tono: "vivo", t };
  if (estado === "pensando") return { texto: "Pensando", tono: "vivo", t };
  if (estado === "escuchando") return { texto: "A la escucha", tono: "listo", t: null };
  if (estado === "callado") return { texto: `Sin noticias desde hace ${duracion(t)}`, tono: "aviso", t: null };
  return { texto: pendientes ? "No hay nadie a la escucha" : "Sin conectar", tono: pendientes ? "aviso" : "apagado", t: null };
}

/** Lo que ha pasado desde la última vez: `{ respuestas, versiones }`. La primera vez no hay novedades. */
export function novedades(antes, entradas) {
  if (!antes) return { respuestas: [], versiones: [] };
  return {
    respuestas: entradas.filter((e) => e.de === "agente" && !antes.has(e.id)),
    versiones: entradas.filter((e) => e.de === "paso" && e.estado === "hecho" && e.documento_id && HACE.has(e.herramienta) && antes.get(e.id) !== "hecho"),
  };
}
export const huella = (entradas) => new Map(entradas.map((e) => [e.id, e.estado ?? "dicho"]));
