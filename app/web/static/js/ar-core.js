// Forja — «En mi espacio»: funciones puras (sin DOM ni three), probadas en
// tests/web/ar-core.test.mjs.

/** Forja trabaja en milímetros; WebXR en metros. */
export const MM_A_M = 0.001;

/** Altura (mm desde la base) a la que corta una fracción 0..1 de la pieza. */
export function alturaDeCorte(altoMm, fraccion) {
  const alto = Number.isFinite(altoMm) && altoMm > 0 ? altoMm : 0;
  const f = Number.isFinite(fraccion) ? Math.min(1, Math.max(0, fraccion)) : 1;
  return alto * f;
}

function numero(mm) {
  if (!Number.isFinite(mm)) return "?";
  return mm >= 100 ? String(Math.round(mm)) : mm.toFixed(1).replace(/\.0$/, "");
}

/** «120 × 80 × 35,5 mm · escala 1:1» a partir del tamaño {x, y, z} en mm. */
export function etiquetaMedidas(tamano) {
  const lados = [tamano?.x, tamano?.y, tamano?.z].map((v) => numero(v).replace(".", ","));
  return `${lados.join(" × ")} mm · escala 1:1`;
}

/** Documentos cuyo nombre contiene el texto, sin distinguir mayúsculas ni tildes. */
export function filtrarDocumentos(documentos, texto) {
  const plano = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const aguja = plano(texto).trim();
  const lista = Array.isArray(documentos) ? documentos.filter((d) => d && typeof d.id === "string") : [];
  return aguja ? lista.filter((d) => plano(d.nombre).includes(aguja)) : lista;
}

/** Puerto del proxy HTTPS (`forja-https` en docker-compose.yml). */
export const PUERTO_HTTPS = 8711;

/**
 * URL de «En mi espacio» para un documento, siempre por HTTPS (WebXR lo
 * exige) y con el mismo host por el que se abrió el visor. null si el id o
 * el host no son válidos.
 */
export function enlaceEspacio(hostname, id) {
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]+$/.test(id)) return null;
  if (typeof hostname !== "string" || !/^(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])$/.test(hostname)) return null;
  return `https://${hostname}:${PUERTO_HTTPS}/static/ar.html?doc=${id}`;
}

/** ¿El visor está abierto por una dirección que el teléfono no puede alcanzar? */
export function esHostLocal(hostname) {
  const h = String(hostname ?? "").toLowerCase();
  return h === "" || h === "localhost" || h === "[::1]" || h === "::1" || /^127\./.test(h) || h === "0.0.0.0";
}

/**
 * Limpia lo que el usuario escribe como dirección del PC («http://192.168.1.5:8710/»
 * -> «192.168.1.5»). null si no queda un nombre o IP utilizable por el teléfono.
 */
export function normalizarHost(texto) {
  const limpio = String(texto ?? "").trim().replace(/^[a-z]+:\/\//i, "").replace(/[/?#].*$/, "").replace(/:\d+$/, "");
  if (!/^[A-Za-z0-9.-]{1,253}$/.test(limpio) || esHostLocal(limpio)) return null;
  return limpio;
}

/** Ángulo (rad) en el plano del suelo del segmento a->b; a y b son {x, z}. */
export function anguloPlano(a, b) {
  return Math.atan2(a.z - b.z, b.x - a.x);
}

/** Lleva unos grados cualesquiera al rango [-180, 180). */
export function envolverGrados(grados) {
  if (!Number.isFinite(grados)) return 0;
  return ((((grados + 180) % 360) + 360) % 360) - 180;
}

/** «a ras», «+12,5 cm» o «−3 cm» para la elevación sobre la superficie. */
export function etiquetaAltura(cm) {
  if (!Number.isFinite(cm) || cm === 0) return "a ras";
  const texto = Math.abs(cm).toFixed(1).replace(/\.0$/, "").replace(".", ",");
  return `${cm > 0 ? "+" : "−"}${texto} cm`;
}
