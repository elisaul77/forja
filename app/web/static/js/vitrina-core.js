// Forja — Vitrina (ADR 0044), parte pura: guion del ciclo y textos. tests/web/metal-core.test.mjs.

export const CICLO = 20;
const APERTURA = 0.55;
export const suave = (x) => { const k = Math.min(1, Math.max(0, x)); return k * k * k * (k * (6 * k - 15) + 10); };

/** Separación de las piezas (0 a 1) en el segundo `t` del ciclo. */
export function aperturaEn(t) {
  const s = t % CICLO;
  return APERTURA * (suave((s - 7) / 2.4) - suave((s - 13.5) / 2.2));
}

/** «mostertruck_ensamble.step» -> «Mostertruck ensamble». */
export function tituloDe(nombre) {
  const limpio = String(nombre ?? "").replace(/\.(step|stp|stl)$/i, "").replace(/[_\s]+/g, " ").trim()
    .replace(/\bescala (\d+) (\d+)\b/i, "escala $1:$2");
  return limpio ? limpio[0].toLocaleUpperCase("es") + limpio.slice(1) : "Sin nombre";
}

/** Datos medidos por el kernel que se enseñan al pie. */
export function datosDe(ficha) {
  const [x0, x1, y0, y1, z0, z1] = ficha.bbox;
  const n = (v, d = 1) => v.toLocaleString("es", { maximumFractionDigits: d });
  const datos = [["Medidas", `${n(x1 - x0)} × ${n(y1 - y0)} × ${n(z1 - z0)} mm`]];
  if (ficha.solidos > 1) datos.push(["Piezas", n(ficha.solidos, 0)]);
  if (ficha.volumen > 0) datos.push(["Material", `${n(ficha.volumen / 1000)} cm³`]);
  return datos;
}
