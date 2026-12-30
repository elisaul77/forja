// Forja — mover el ensamble con la mano (ADR 0048), parte pura: qué eje hay donde se señala y cuánto
// se ha movido una articulación al arrastrar. Sin DOM ni three.js: tests/web/mover-core.test.mjs.
const resta = (a, b) => a.map((c, i) => c - b[i]);
const suma = (a, b, k = 1) => a.map((c, i) => c + b[i] * k);
const punto = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cruz = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const largo = (a) => Math.hypot(...a);
const unidad = (a) => { const l = largo(a) || 1; return a.map((c) => c / l); };
const redondo = (a, n) => a.map((c) => Number(c.toFixed(n)) + 0);

// Los nombres de los scripts van sin tildes; al leerlos, las palabras de siempre las recuperan.
const TILDES = { diametro: "diámetro", angulo: "ángulo", numero: "número", separacion: "separación", inclinacion: "inclinación", posicion: "posición", union: "unión", tamano: "tamaño", seccion: "sección", elevacion: "elevación" };

/** «giro_hombro» → «Giro hombro». */
export function nombreHumano(nombre) {
  const t = String(nombre ?? "").replace(/[_\s]+/g, " ").trim().replace(/[a-z]+/gi, (p) => TILDES[p] ?? p);
  return t ? t[0].toLocaleUpperCase("es") + t.slice(1) : "";
}

/** Centro, eje y radio del círculo que pasa por esos puntos, o null si están en línea. */
export function circulo(puntos) {
  if (puntos.length < 3) return null;
  const n = puntos.length - (largo(resta(puntos[0], puntos.at(-1))) < 1e-6 ? 1 : 0);
  if (n < 3) return null;
  const [a, b, c] = [puntos[0], puntos[Math.floor(n / 3)], puntos[Math.floor(2 * n / 3)]];
  const ab = resta(b, a); const ac = resta(c, a);
  const w = cruz(ab, ac);
  const ww = punto(w, w);
  if (ww < 1e-9) return null;
  const hacia = suma(cruz(w, ab).map((x) => x * punto(ac, ac)), cruz(ac, w), punto(ab, ab));
  const centro = suma(a, hacia, 1 / (2 * ww));
  return { centro, eje: unidad(w), radio: largo(resta(a, centro)) };
}

/**
 * El eje que hay en lo señalado con la mano: `{ origen, eje, texto }`. Un borde redondo da su centro;
 * uno recto, su propia línea; una cara, su perpendicular en el punto tocado.
 */
export function ejeDe(sel) {
  if (!sel?.punto) return null;
  const cm = (x) => x.toLocaleString("es", { maximumFractionDigits: 2 });
  if (sel.arista) {
    const { puntos, huella } = sel.arista;
    if (huella?.subtipo !== "LINE") {
      const c = circulo(puntos);
      if (c) return { origen: redondo(c.centro, 4), eje: redondo(positivo(c.eje), 6), texto: `Centro del círculo de ${cm(c.radio * 2)} mm` };
    }
    const d = resta(puntos.at(-1), puntos[0]);
    if (largo(d) < 1e-6) return null;
    return { origen: redondo(puntos[0], 4), eje: redondo(positivo(unidad(d)), 6), texto: `Arista de ${cm(largo(d))} mm` };
  }
  if (!sel.normal) return null;
  return { origen: redondo(sel.punto, 4), eje: redondo(positivo(unidad(sel.normal)), 6), texto: "Perpendicular a la cara, en el punto tocado" };
}
/** El mismo eje siempre con el mismo sentido: el del componente más grande, positivo. */
function positivo(v) {
  const i = v.reduce((m, x, k) => (Math.abs(x) > Math.abs(v[m]) + 1e-6 ? k : m), 0);
  return v[i] < 0 ? v.map((x) => -x) : v;
}

/** Ángulo con signo (grados) de `a` a `b` alrededor de `eje`, los dos vistos desde `origen`. */
export function anguloEntre(origen, eje, a, b) {
  const plano = (p) => { const v = resta(p, origen); return suma(v, eje, -punto(v, eje)); };
  const u = plano(a); const v = plano(b);
  return Math.atan2(punto(cruz(u, v), eje), punto(u, v)) * 180 / Math.PI;
}

/** Dónde corta el rayo al plano del giro, o null si se mira casi de canto. */
export function corteConPlano(origen, eje, desde, direccion) {
  const k = punto(direccion, eje);
  if (Math.abs(k) < 0.12) return null;
  const t = punto(resta(origen, desde), eje) / k;
  return t > 0 ? suma(desde, direccion, t) : null;
}

/** Milímetros a lo largo del eje del punto más cercano al rayo, o null si van paralelos. */
export function avanceEnEje(origen, eje, desde, direccion) {
  const d = unidad(direccion);
  const b = punto(eje, d);
  const den = 1 - b * b;
  if (den < 1e-3) return null;
  const w = resta(origen, desde);
  return (b * punto(d, w) - punto(eje, w)) / den;
}

/** Vaivén suave entre dos límites que empieza y acaba en cero, para probar un eje. */
export function vaiven(t, [min, max], dura = 2.6) {
  const x = t / dura;
  if (x >= 1) return 0;
  const s = Math.sin(x * Math.PI * 2);
  return s >= 0 ? s * max : -s * min;
}
