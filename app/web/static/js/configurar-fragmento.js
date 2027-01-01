// ADR 0041 (P3): el enlace de configuración trae el código de un solo uso en
// el fragmento (`#configurar=ABCDE-FGHJK`). Este módulo, sin imports, se carga
// ANTES que errores-cliente.js: lee el código, lo quita de la barra de
// direcciones y del historial con `history.replaceState`, y lo entrega una
// sola vez a acceso.js. Así ningún reporte de error ni ninguna captura de
// `location` lo ve. El enlace para entrar desde otro navegador (`#vincular=…`, ADR 0058)
// sigue el mismo camino y lo recoge vincular.js.
const PREFIJO = "configurar=";
let codigo = "";
let vinculo = "";

/** Saca el código de `loc.hash` y limpia la URL. Devuelve el código o "". */
export function extraerCodigo(loc, hist, prefijo = PREFIJO) {
  const fragmento = String(loc?.hash || "").replace(/^#/, "");
  if (!fragmento.startsWith(prefijo)) return "";
  let valor = fragmento.slice(prefijo.length);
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

/** El código del enlace para entrar, una sola vez. */
export function tomarVinculo() {
  const valor = vinculo;
  vinculo = "";
  return valor;
}

if (typeof location !== "undefined" && typeof history !== "undefined") {
  codigo = extraerCodigo(location, history);
  vinculo = extraerCodigo(location, history, "vincular=");
}
