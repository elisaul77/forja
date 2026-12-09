// ADR 0041 (P3): el enlace de configuración trae el código de un solo uso en
// el fragmento (`#configurar=ABCDE-FGHJK`). Este módulo, sin imports, se carga
// ANTES que errores-cliente.js: lee el código, lo quita de la barra de
// direcciones y del historial con `history.replaceState`, y lo entrega una
// sola vez a acceso.js. Así ningún reporte de error ni ninguna captura de
// `location` lo ve.
const PREFIJO = "configurar=";
let codigo = "";

/** Saca el código de `loc.hash` y limpia la URL. Devuelve el código o "". */
export function extraerCodigo(loc, hist) {
  const fragmento = String(loc?.hash || "").replace(/^#/, "");
  if (!fragmento.startsWith(PREFIJO)) return "";
  let valor = fragmento.slice(PREFIJO.length);
  try { valor = decodeURIComponent(valor); } catch { /* se queda tal cual */ }
  try { hist?.replaceState(hist.state ?? null, "", `${loc.pathname || "/"}${loc.search || ""}`); } catch { /* sin historial */ }
  return valor.trim().slice(0, 64);
}

/** El código del enlace, una sola vez: la segunda llamada devuelve "". */
export function tomarCodigo() {
  const valor = codigo;
  codigo = "";
  return valor;
}

if (typeof location !== "undefined" && typeof history !== "undefined") {
  codigo = extraerCodigo(location, history);
}
