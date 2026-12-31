// Forja — qué se puede hacer a la medida de una cabeza (ADR 0053): los diseños, sus estilos y sus
// mandos. Lo usan igual el ordenador y el espejo del teléfono, así que un diseño viaja como números.
import { aMano, antifaz, corona, gafas, SITIOS } from "./medida-core.js?v=20261208";

export const COLORES = [
  { id: "brasa", nombre: "Brasa", color: "#e0632c", metal: 0, brillo: 0.35 },
  { id: "negro", nombre: "Negro", color: "#17181b", metal: 0, brillo: 0.25 },
  { id: "carey", nombre: "Carey", color: "#6b3417", metal: 0, brillo: 0.18 },
  { id: "oro", nombre: "Oro", color: "#e3ae4c", metal: 1, brillo: 0.24 },
  { id: "acero", nombre: "Acero", color: "#c3c8cf", metal: 1, brillo: 0.28 },
  { id: "hueso", nombre: "Hueso", color: "#ece5d6", metal: 0, brillo: 0.5 },
  { id: "bosque", nombre: "Bosque", color: "#1f6b4c", metal: 0, brillo: 0.35 },
  { id: "noche", nombre: "Noche", color: "#28407f", metal: 0, brillo: 0.35 },
];

const m = (id, nombre, min, max, paso, unidad = "mm") => ({ id, nombre, min, max, paso, unidad });
export const DISENOS = {
  gafas: {
    nombre: "Gafas", color: "negro", hacer: gafas,
    dice: "Tres piezas con bisagra: el puente copia tu nariz y las patillas llegan justo a tus orejas.",
    base: { cuadradas: 0.45, gato: 0.15, alto: 0.8, aro: 3.6, grosor: 4 },
    estilos: [["Clásicas", {}], ["Redondas", { cuadradas: 0, gato: 0, alto: 0.95, aro: 2.8 }], ["Rectas", { cuadradas: 0.9, gato: 0, alto: 0.62 }], ["Gato", { cuadradas: 0.4, gato: 1, alto: 0.74 }], ["Gruesas", { cuadradas: 0.6, gato: 0.1, alto: 0.78, aro: 5.6, grosor: 5 }]],
    mandos: [m("cuadradas", "Forma", 0, 1, 0.05, ""), m("gato", "Esquina alta", 0, 1, 0.05, ""), m("alto", "Alto del cristal", 0.5, 1, 0.02, ""), m("aro", "Aro", 2.4, 7, 0.2), m("grosor", "Grueso", 3, 6, 0.2)],
  },
  antifaz: {
    nombre: "Antifaz", color: "brasa", hacer: antifaz,
    dice: "Sigue tu cara a poco más de un milímetro, con ranuras para una goma.",
    base: { cubre: 0.2, punta: 4, ojo: 1, holgura: 1.2, grosor: 2.4 },
    estilos: [["Antifaz", {}], ["Zorro", { cubre: 0.3, punta: 22 }], ["Media cara", { cubre: 0.55, punta: 6 }], ["Máscara", { cubre: 1, punta: 0 }]],
    mandos: [m("cubre", "Cuánto cubre", 0, 1, 0.05, ""), m("punta", "Puntas", 0, 26, 1), m("ojo", "Ojos", 0.8, 1.2, 0.05, ""), m("holgura", "Aire con la piel", 0.4, 4, 0.2), m("grosor", "Grueso", 1.6, 5, 0.2)],
  },
  corona: {
    nombre: "Corona", color: "oro", hacer: corona,
    dice: "Rodea tu frente y se cierra detrás con una goma o una cinta.",
    base: { puntas: 9, alto: 42, banda: 11, pico: 0, pelo: 3, vuelo: 5, grosor: 2.4 },
    estilos: [["Corona", {}], ["Diadema", { puntas: 15, alto: 24, banda: 7, pico: 24, vuelo: 2 }], ["Reina", { puntas: 7, alto: 66, banda: 13, vuelo: 14 }], ["Aro", { puntas: 5, alto: 18, banda: 9, vuelo: 0 }]],
    mandos: [m("puntas", "Puntas", 3, 17, 2, ""), m("alto", "Alto", 14, 80, 1), m("banda", "Aro", 6, 20, 1), m("pico", "Pico en la frente", 0, 34, 1), m("vuelo", "Se abre", 0, 24, 1), m("pelo", "Sitio para el pelo", 0, 16, 1), m("grosor", "Grueso", 1.6, 4, 0.2)],
  },
  mano: {
    nombre: "A mano", color: "bosque", hacer: (c, { trazos, ...p }) => (trazos?.length ? aMano(c, trazos, p) : null),
    dice: "Dibuja sobre la cara lo que quieras ponerte: rodea una zona o traza líneas, tantas como quieras. Todo se suma.",
    base: { holgura: 1.2, grosor: 2.4 }, estilos: [],
    mandos: [m("holgura", "Aire con la piel", 0.4, 4, 0.2), m("grosor", "Grueso", 1.6, 5, 0.2)],
  },
};

/** Con qué se dibuja: el lápiz rodea o traza, y la goma quita. */
export const ANCHOS = { min: 3, max: 40, paso: 1, base: 8 };
export const TRAZOS_MAXIMOS = 60;
const PUNTOS_POR_TRAZO = 160;
/** Deja un trazo en pocos puntos, sin perder su forma. */
export function aligerarTrazo(p) {
  const salto = Math.ceil(p.length / PUNTOS_POR_TRAZO);
  return p.filter((_, i) => i % salto === 0 || i === p.length - 1).map(([x, z]) => [Math.round(x * 10) / 10, Math.round(z * 10) / 10]);
}
function entenderTrazos(p = {}) {
  const puntos = (l) => (Array.isArray(l) ? l.slice(0, 600).filter((q) => Array.isArray(q) && numero(q[0]) && numero(q[1]) && Math.abs(q[0]) < 300 && Math.abs(q[1]) < 900).map(([x, z]) => [x, z]) : []);
  // Los de antes tenían un solo trazo.
  const lista = Array.isArray(p.trazos) ? p.trazos : Array.isArray(p.trazo) ? [{ que: "zona", espejo: p.simetrica !== false, p: p.trazo }] : [];
  return lista.slice(-TRAZOS_MAXIMOS).map((t) => ({ que: t?.que === "linea" ? "linea" : "zona", quita: t?.quita === true, espejo: t?.espejo === true, ancho: numero(t?.ancho) ? Math.min(ANCHOS.max, Math.max(ANCHOS.min, t.ancho)) : ANCHOS.base, p: puntos(t?.p) })).filter((t) => t.p.length);
}

const numero = (x) => typeof x === "number" && Number.isFinite(x);
/** Un diseño que llega de fuera, limpio: solo lo que se conoce y dentro de sus topes. null si no vale. */
export function entenderDiseno(d) {
  if (d?.doc !== undefined) return typeof d.doc === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(d.doc) ? { doc: d.doc, sitio: SITIOS.some(([s]) => s === d.sitio) ? d.sitio : "encima", color: colorDe(d.color).id, rev: typeof d.rev === "string" ? d.rev.slice(0, 80) : "" } : null;
  const que = Object.hasOwn(DISENOS, d?.que ?? "") ? DISENOS[d.que] : null;
  if (!que) return null;
  const p = { ...que.base };
  for (const { id, min, max } of que.mandos) if (numero(d.p?.[id])) p[id] = Math.min(max, Math.max(min, d.p[id]));
  if (d.que === "mano") p.trazos = entenderTrazos(d.p);
  return { que: d.que, p, color: colorDe(d.color ?? que.color).id };
}
export const colorDe = (id) => COLORES.find((c) => c.id === id) ?? COLORES[0];
/** La pieza de un diseño sobre una cabeza, o null si todavía no hay nada que hacer. */
export const hacer = (cabeza, { que, p }) => DISENOS[que].hacer(cabeza, p);
