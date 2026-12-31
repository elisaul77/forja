// Forja — la cabeza medida, guardada solo en este navegador (ADR 0053).
import { aTexto, deTexto } from "./tono-core.js?v=20261208";

const CLAVE = "forja-cabeza";
const bien = (c) => Array.isArray(c?.forma) && c.forma.length <= 128 && c.forma.every((x) => Number.isFinite(x) && Math.abs(x) < 20) && c.escala > 0.6 && c.escala < 1.6;

/** Lo que se guarda y se pasa por el enlace: números, sin fotos. */
export function resumir({ forma, escala, sd, error, fina, color = null }) {
  return { v: 1, forma: forma.map((x) => Math.round(x * 1000) / 1000), escala: Math.round(escala * 1e4) / 1e4, sd, error, fina, color: color && aTexto(color) };
}
/** Devuelve una cabeza válida o null: lo que llega de fuera no se da por bueno. */
export function entenderCabeza(c, n = 0) {
  if (!bien(c)) return null;
  let color = null;
  try { color = typeof c.color === "string" ? deTexto(c.color) : null; } catch { /* sin color */ }
  if (color && n && color.length !== n * 3) color = null;
  return { forma: c.forma, escala: c.escala, sd: Number(c.sd) || 0.05, error: Number(c.error) || 0, fina: Boolean(c.fina), color };
}
export function recordar(resumen) { try { localStorage.setItem(CLAVE, JSON.stringify(resumen)); } catch { /* sin sitio: solo dura esta visita */ } }
export function recordada() { try { return JSON.parse(localStorage.getItem(CLAVE)); } catch { return null; } }
export function olvidar() { try { localStorage.removeItem(CLAVE); } catch { /* nada que olvidar */ } }
