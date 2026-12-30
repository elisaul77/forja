// Forja — la pieza en números de andar por casa (ADR 0048). Sin DOM: tests/web/escala-core.test.mjs.
const n = (v, d = 1) => v.toLocaleString("es", { maximumFractionDigits: d });

/** g/cm³. El peso es el de la pieza maciza: el laminador la hará más ligera. */
export const DENSIDAD_PLA = 1.24;

/** «97 × 94 × 54 mm», o en centímetros o metros si es grande. */
export function medidas(bbox) {
  const lados = [bbox[1] - bbox[0], bbox[3] - bbox[2], bbox[5] - bbox[4]];
  const mayor = Math.max(...lados);
  const [entre, unidad] = mayor >= 3000 ? [1000, "m"] : mayor >= 600 ? [10, "cm"] : [1, "mm"];
  return `${lados.map((x) => n(x / entre, entre === 1 && x >= 100 ? 1 : 2)).join(" × ")} ${unidad}`;
}

/** «26,4 cm³, 33 g en PLA macizo». `null` si el volumen no es de fiar. */
export function material(volumen) {
  if (!(volumen > 0)) return null;
  const cm3 = volumen / 1000;
  const g = cm3 * DENSIDAD_PLA;
  const peso = g >= 1000 ? `${n(g / 1000, 2)} kg` : `${n(g, g < 10 ? 1 : 0)} g`;
  return `${n(cm3, cm3 < 10 ? 2 : cm3 < 100 ? 1 : 0)} cm³, ${peso} en PLA macizo`;
}

/** Cosas que todo el mundo ha tenido en la mano, con su tamaño real (mm). */
export const CONOCIDOS = [
  { id: "moneda", nombre: "una moneda de 1 €", alto: 2.33, mayor: 23.25 },
  { id: "pila", nombre: "una pila AA", alto: 50.5, mayor: 50.5 },
  { id: "tarjeta", nombre: "una tarjeta de crédito", alto: 53.98, mayor: 85.6 },
  { id: "lata", nombre: "una lata de refresco", alto: 115.2, mayor: 115.2 },
  { id: "balon", nombre: "un balón de fútbol", alto: 220, mayor: 220 },
];

/** El objeto conocido de tamaño más parecido. */
export function parecido(bbox) {
  const mayor = Math.max(bbox[1] - bbox[0], bbox[3] - bbox[2], bbox[5] - bbox[4]);
  return CONOCIDOS.reduce((m, c) => (Math.abs(Math.log(c.mayor / mayor)) < Math.abs(Math.log(m.mayor / mayor)) ? c : m));
}
