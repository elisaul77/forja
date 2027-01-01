// Forja — el Claude que trae dentro (ADR 0056): lógica pura, probada en tests/web/claude.test.mjs.

export const NIVELES = { low: "Ligero", medium: "Medio", high: "Alto", xhigh: "Muy alto", max: "Máximo" };
const ORDEN = Object.keys(NIVELES);

/** Los modelos de la cuenta, sin repetir: «el de la casa» sobra si ya está con su nombre. `otros`: los de antes. */
export function catalogo(modelos) {
  const con = modelos.filter((m) => m.id !== "default" || !modelos.some((x) => x.id !== "default" && x.real === m.real && !x.otros));
  return { ahora: con.filter((m) => !m.otros), otros: con.filter((m) => m.otros) };
}
export const nivelesDe = (m) => ORDEN.filter((n) => m?.esfuerzos?.includes(n));
/** El esfuerzo que de verdad se usará: lo pedido, o lo más cercano por debajo que admita ese modelo. */
export function nivelValido(m, pedido) {
  const l = nivelesDe(m); if (!l.length) return null;
  return l.findLast((n) => ORDEN.indexOf(n) <= ORDEN.indexOf(pedido)) ?? l[0];
}
/** Lo que pone el botón: «Automático» o «Opus 5.6, alto». */
export function rotulo(ajustes, modelos) {
  if (ajustes?.auto !== false) return "Automático";
  const m = modelos.find((x) => x.id === ajustes.modelo); const n = nivelValido(m, ajustes.esfuerzo);
  return `${m?.nombre ?? ajustes.modelo}${n ? `, ${NIVELES[n].toLowerCase()}` : ""}`;
}
export const nombreModelo = (id, modelos) => modelos.find((m) => m.id === id)?.nombre ?? id;

export function duracion(s) {
  const n = Math.max(0, Math.round(s)); if (n < 60) return `${n} s`;
  return n % 60 && n < 600 ? `${Math.floor(n / 60)} min ${n % 60} s` : `${Math.round(n / 60)} min`;
}
/** Con qué se hizo una respuesta: «Opus 5.6, alto, 1 min 12 s». */
export const conQue = (con) => [con.modelo, con.esfuerzo && NIVELES[con.esfuerzo]?.toLowerCase(), con.s && duracion(con.s)].filter(Boolean).join(", ");

export function hora(t, ahora, zona = undefined) {
  const d = new Date(t * 1000); const h = d.toLocaleTimeString("es", { hour: "numeric", minute: "2-digit", hour12: false, timeZone: zona });
  return t - ahora > 20 * 3600 ? `el ${d.toLocaleDateString("es", { weekday: "long", timeZone: zona })} a las ${h}` : `a las ${h}`;
}
/** Lo que queda del límite de la cuenta. */
export function consumo(uso, ahora) {
  return [["cinco_horas", "Estas 5 horas"], ["semana", "Esta semana"]].filter(([k]) => uso?.[k] && !(uso[k].vuelve < ahora)).map(([k, nombre]) => {
    const parte = Math.min(1, Math.max(0, uso[k].usado)); return { nombre, parte, texto: `${Math.round(parte * 100)} % usado`, vuelve: uso[k].vuelve ? `Se renueva ${hora(uso[k].vuelve, ahora)}` : "", justo: parte >= 0.8 };
  });
}

/** Qué falta para que pueda trabajar, o null si está listo. `hacer`: lo que arregla la persona con un botón. */
export function queFalta(c) {
  if (!c?.instalado || c.listo) return null;
  if (!c.conectado) return { titulo: "El Claude de Forja está apagado", texto: "Enciéndelo en una terminal, dentro de la carpeta de Forja.", orden: "docker compose up -d forja-agente forja-portero" };
  if (!c.version) return c.aviso ? { titulo: "Claude no se ha podido instalar", texto: `${c.aviso}` } : { titulo: "Preparando a Claude", texto: "Se instala solo la primera vez. Puedes ir pidiendo: empieza en cuanto esté.", avance: c.bajando ?? 0 };
  const { tipo, caduca } = c.cuenta ?? {};
  if (!tipo) return { titulo: "Falta tu cuenta de Claude", texto: "Conéctala una vez, desde aquí mismo.", hacer: "Conectar mi cuenta" };
  if (tipo === "prestada" && caduca < c.ahora + 60) return { titulo: "La sesión de este equipo ha caducado", texto: "Se recupera sola en cuanto uses Claude en él. Para no depender de eso, dale a Forja su propia sesión.", hacer: "Conectar mi cuenta" };
  return { titulo: "Claude no reconoce la sesión", texto: "Vuelve a conectarla y sigue donde estaba.", hacer: "Conectar mi cuenta" };
}
export const deQuien = (cuenta) => (cuenta?.tipo === "propia" ? "Con su propia sesión" : cuenta?.tipo === "prestada" ? "Con la sesión de este equipo" : "Sin cuenta");

/** Solo se abre una página de Claude, venga lo que venga. */
export function enlaceSeguro(texto) {
  try { const u = new URL(texto); return u.protocol === "https:" && /(^|\.)(claude\.ai|claude\.com|anthropic\.com)$/.test(u.hostname) ? u.href : null; } catch { return null; }
}
