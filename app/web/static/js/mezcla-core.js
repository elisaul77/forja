// Forja — mezclar versiones (ADR 0062), las cuentas del mapa: tu pieza en el centro y sus versiones
// alrededor. Sin DOM, red ni three.js: tests/web/mezcla.test.mjs. El mapa va de -1 a 1, con `y` hacia abajo.

/** Dónde cae la esquina `i` de `n`: la primera arriba, las demás en el sentido del reloj. */
export function esquina(i, n) {
  const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
  return { x: Math.cos(a), y: Math.sin(a) };
}

/**
 * Cuánto hay de cada versión en un punto. Como mucho pesan dos vecinas y el centro: así el centro es
 * exactamente tu pieza y cada esquina exactamente la suya. Fuera del mapa vale el borde más cercano al centro.
 */
export function pesos(p, n) {
  const w = new Array(n).fill(0);
  const giro = ((Math.atan2(p.y, p.x) + Math.PI / 2) / (2 * Math.PI) + 2) % 1;
  const i = Math.floor(giro * n) % n; const j = (i + 1) % n;
  const a = esquina(i, n); const b = esquina(j, n); const det = a.x * b.y - a.y * b.x;
  let u = Math.max(0, (p.x * b.y - p.y * b.x) / det); let v = Math.max(0, (a.x * p.y - a.y * p.x) / det);
  const s = u + v; if (s > 1) { u /= s; v /= s; }
  w[i] = u; w[j] = v;
  return { w, centro: Math.max(0, 1 - u - v), x: a.x * u + b.x * v, y: a.y * u + b.y * v };
}

const acotar = (x, m) => Math.min(m.max ?? Infinity, Math.max(m.min ?? -Infinity, x));

/** Las medidas de ese punto. Lo que se cuenta (vértebras, dientes) salta de una en una. */
export function medidasEn(w, valores, esquinas, medidas) {
  const r = {};
  for (const [k, v0] of Object.entries(valores)) {
    let v = v0; w.forEach((c, i) => { if (c) v += c * ((esquinas[i].valores[k] ?? v0) - v0); });
    r[k] = medidas[k]?.entero ? Math.round(acotar(v, medidas[k])) : Number(acotar(v, medidas[k] ?? {}).toFixed(2));
  }
  return r;
}
export const claveDe = (valores) => JSON.stringify(Object.entries(valores).sort(([a], [b]) => (a < b ? -1 : 1)));

const cifra = (x) => Number(x).toLocaleString("es", { maximumFractionDigits: 2 });
const PEGADAS = new Set(["°", "º", "%"]);
export function conUnidad(x, unidad = "") {
  const u = { grados: "°", deg: "°", x: "", u: "" }[unidad] ?? unidad;
  return `${cifra(x)}${!u || PEGADAS.has(u) ? "" : " "}${u}`;
}
/** Las medidas que más se mueven, para leer: `[{ rotulo, antes, ahora }]`. */
export function cambios(valores, ahora, medidas, tope = 4) {
  return Object.keys(valores).filter((k) => ahora[k] !== valores[k])
    .sort((a, b) => Math.abs(ahora[b] - valores[b]) / (Math.abs(valores[b]) || 1) - Math.abs(ahora[a] - valores[a]) / (Math.abs(valores[a]) || 1))
    .slice(0, tope).map((k) => ({ rotulo: medidas[k]?.rotulo ?? k, antes: conUnidad(valores[k], medidas[k]?.unidad), ahora: conUnidad(ahora[k], medidas[k]?.unidad) }));
}
/** «60 % Ligera, 40 % Alas grandes». */
export function receta(w, centro, esquinas, titulo) {
  const partes = w.map((c, i) => [c, esquinas[i].titulo]).concat([[centro, titulo]]).map(([c, t]) => [Math.round(c * 100), t]).filter(([c]) => c > 0);
  return partes.sort((a, b) => b[0] - a[0]).map(([c, t]) => `${c} % ${t}`).join(", ");
}

// ---------------- Explorar ----------------
/** Por dónde se empieza: las esquinas ya se forjan aparte; luego los radios, los gajos y los bordes. */
export function rumbo(n) {
  const e = Array.from({ length: n }, (_, i) => esquina(i, n)); const l = [];
  for (const a of e) l.push({ x: a.x / 2, y: a.y / 2 });
  e.forEach((a, i) => { const b = e[(i + 1) % n]; l.push({ x: (a.x + b.x) / 2.6, y: (a.y + b.y) / 2.6 }); });
  e.forEach((a, i) => { const b = e[(i + 1) % n]; l.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }); });
  return l;
}
const lejos = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
/** Lo siguiente que vale la pena forjar, o `null`. Después del rumbo, se afina la frontera de lo imposible. */
export function siguiente(muestras, n, tope = 34) {
  if (muestras.length >= tope) return null;
  const nuevo = (p) => muestras.every((m) => lejos(m, p) > 0.08);
  for (const p of rumbo(n)) if (nuevo(p)) return p;
  let mejor = null; let d = Infinity;
  for (const a of muestras) if (!a.ok) for (const b of muestras) if (b.ok) {
    const l = lejos(a, b); if (l >= d || l < 0.17) continue;
    const p = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; if (nuevo(p)) { mejor = p; d = l; }
  }
  return mejor;
}
/**
 * Lo que se sabe de un punto por lo que se forjó cerca: `{ sale: 0..1, volumen, cerca: 0..1 }`. `recta(q)`: el
 * volumen si todo fuese en línea recta entre versiones; lo forjado corrige esa cuenta y el mapa no hace manchas.
 */
export function saber(p, muestras, recta = () => 0) {
  let si = 0; let todo = 0; let volumen = 0; let d = Infinity;
  for (const m of muestras) {
    const l = lejos(m, p); d = Math.min(d, l); const c = 1 / (l ** 3 + 1e-4); todo += c;
    if (m.ok) { si += c; volumen += c * (m.volumen - recta(m)); }
  }
  return { sale: todo ? si / todo : 1, volumen: si ? recta(p) + volumen / si : null, cerca: Math.max(0, 1 - Math.max(0, d - 0.1) / 0.42) };
}
/** De ligera (pizarra) a pesada (brasa). */
export function tono(t) {
  const c = [[58, 74, 96], [150, 84, 62], [240, 119, 43], [255, 205, 140]]; const x = Math.min(0.9999, Math.max(0, t)) * 3; const i = Math.floor(x); const f = x - i;
  return c[i].map((a, k) => Math.round(a + (c[i + 1][k] - a) * f));
}
/** Un paseo que pasa por todas las versiones y vuelve a casa. `t` en segundos. */
export function paseo(t, n) {
  const dura = n * 2.6 + 2.2; if (t >= dura) return null;
  const suave = (x) => x * x * (3 - 2 * x); const e = (i) => esquina(((i % n) + n) % n, n); const u = (t - 1.1) / 2.6;
  if (u <= 0) { const k = suave(t / 1.1); return { x: e(0).x * k, y: e(0).y * k }; }
  const i = Math.floor(u);
  if (i >= n - 1) { const k = 1 - suave(Math.min(1, (u - (n - 1)) * 2.6 / 3.7)); return { x: e(n - 1).x * k, y: e(n - 1).y * k }; }
  const f = suave(Math.min(1, Math.max(0, (u - i - 0.18) / 0.82))); const hondo = 1 - 0.45 * Math.sin(Math.PI * f);
  return { x: (e(i).x * (1 - f) + e(i + 1).x * f) * hondo, y: (e(i).y * (1 - f) + e(i + 1).y * f) * hondo };
}

/** Abre un sobre FJM1: `{ datos, piezas }`, con las piezas aún cerradas (FJP1) o `null`. */
export function abrirSobre(buffer) {
  const v = new DataView(buffer); if (buffer.byteLength < 8 || v.getUint32(0, false) !== 0x464a4d31) throw new Error("respuesta de mezcla no reconocida");
  const n = v.getUint32(4, true); const datos = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, n)));
  const o = 8 + n; const fin = o + (datos.malla ?? buffer.byteLength - o); let sueltas = null;
  if (buffer.byteLength > fin) {
    // Con `casa`, es la malla de tu pieza puesta en esta: la misma lista de triángulos, punto por punto.
    const k = v.getUint32(fin, true); sueltas = []; let p = fin + 4 + k;
    for (const [nombre, t, casa] of JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, fin + 4, k)))) { sueltas.push({ nombre, casa, pos: new Float32Array(buffer.slice(p, p + t * 36)) }); p += t * 36; }
  }
  return { datos, piezas: fin > o ? buffer.slice(o, fin) : null, sueltas };
}
