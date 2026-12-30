// Forja — «¿Y si…?» (ADR 0052), parte pura: en qué más podría convertirse la pieza. Cada idea es
// un «futuro» de los de futuros-core (operaciones de verdad, con su medida), y van de lo prudente
// a lo raro. Sin DOM, red ni three.js: tests/web/ysi-core.test.mjs. Unidades: milímetros.
import { bordeDe, esquinasDe, giroDeEjes, operacionesDe, rasgo } from "./adivino-core.js?v=20261208";
import { alEspacio, dentro, margen } from "./cara-core.js?v=20261208";
import { TORNILLOS, cifra } from "./futuros-core.js?v=20261208";
import { bonita, redondear } from "./trazo-core.js?v=20261208";

const acotar = (x, a, b) => Math.min(b, Math.max(a, x));
const mm = (defecto, min, max, prefijo = '') => ({ clave: 'medida', defecto: redondear(acotar(defecto, min, max), 2), min, max: redondear(max, 2), paso: defecto >= 20 ? 1 : defecto >= 4 ? 0.5 : 0.2, unidad: 'mm', prefijo });
const R = (g) => g * Math.PI / 180;

/**
 * Ideas para una pieza. `cara` es la de arriba (la grande), `base` la de abajo, `grueso` lo que hay
 * entre las dos; `topo` solo la tienen los sólidos. `medida` es el taladro que más se usa.
 */
export function ideas({ pieza, cara, base = null, topo = null, grueso, caja, medida = null }) {
  const lista = [];
  const t = grueso ?? Math.min(...caja.tam);
  const [w, h] = [cara.ancho, cara.alto];
  const lado = Math.min(w, h);
  const pasante = caja.diagonal + 2;
  const ops = (rasgos) => operacionesDe(rasgos, cara, pieza, pasante);
  const idea = (id, familia, nombre, valor, operaciones, hecho) => lista.push({ id, familia, nombre, valor, operaciones, hecho: hecho ?? (() => nombre), entera: true, idea: true });
  const rect = (c, a, b, ang = 0) => ({ tipo: 'rect', c, w: redondear(a, 2), h: redondear(b, 2), ang });
  const circulo = (c, d) => ({ tipo: 'circulo', c, d: redondear(d, 2) });
  const dentroDe = (m) => (cara.redonda ? circulo([0, 0], cara.redonda - 2 * m) : rect([0, 0], w - 2 * m, h - 2 * m));

  // ---------------- La piel ----------------
  const canto = [...esquinasDe(cara, topo).map((e) => e.arista), ...bordeDe(cara, topo)];
  if (canto.length && canto.length <= 64) {
    const r = bonita(Math.min(lado * 0.08, t * 0.45, 6));
    if (r >= 0.4) idea('suave', 'piel', 'Toda suave', mm(r, 0.2, Math.max(lado / 2, 1)), (v) => [{ kind: 'fillet', piece: pieza, huellas: canto.map((a) => a.huella), valor_mm: v }], (v) => `Cantos de ${cifra(v)} mm`);
  }
  const borde = bordeDe(cara, topo);
  if (borde.length && borde.length <= 64) idea('gema', 'piel', 'Tallada', mm(bonita(Math.min(lado * 0.12, t * 0.6)), 0.2, Math.max(lado / 2, 1)), (v) => [{ kind: 'chamfer', piece: pieza, huellas: borde.map((a) => a.huella), valor_mm: v }], (v) => `Bisel de ${cifra(v)} mm`);

  // ---------------- El hueco ----------------
  if (t > 5 && lado > 12) idea('bandeja', 'hueco', 'Bandeja', mm(Math.max(2, bonita(lado * 0.06)), 0.8, lado * 0.45), (v) => ops([rasgo('cajeado', dentroDe(v), 'quitar', redondear(t * 0.65, 2))]));
  if (lado > 16 && !cara.circulos.some((k) => Math.hypot(...k.c) < lado / 2 && k.d > lado * 0.3)) {
    const libre = Math.max(4, bonita(lado * 0.18), ...cara.circulos.map((k) => (cara.redonda ? cara.redonda / 2 - Math.hypot(...k.c) : Math.min(w / 2 - Math.abs(k.c[0]), h / 2 - Math.abs(k.c[1]))) + k.d / 2 + 2));
    if (libre < lado * 0.42) idea('marco', 'hueco', 'Solo el marco', mm(Math.ceil(libre * 2) / 2, 1, lado * 0.48), (v) => ops([rasgo('ventana', dentroDe(v), 'quitar', null)]));
  }
  const suelo = topo?.caras.filter((c) => c.huella.subtipo === 'PLANE' && c.huella.direccion.reduce((s, x, i) => s + x * cara.n[i], 0) < -0.999).sort((a, b) => b.huella.medida - a.huella.medida)[0];
  if (suelo && t > 6 && topo.caras.length <= 60) idea('cascara', 'hueco', 'Cáscara ligera', mm(t > 14 ? 2 : 1.2, 0.4, t / 2, ''), (v) => [{ kind: 'shell', piece: pieza, huellas: [suelo.huella], valor_mm: v }]);
  if (lado > 14 && !cara.redonda) {
    const larga = w >= h;
    const [L, A] = larga ? [w, h] : [h, w];
    const sitios = [-1.5, -0.5, 0.5, 1.5].map((k) => k * L * 0.18);
    idea('rejilla', 'hueco', 'Que respire', mm(bonita(L * 0.07), 0.8, L * 0.15), (v) => ops(sitios.map((s) => rasgo('ranura', rect(larga ? [s, 0] : [0, s], larga ? v : A * 0.6, larga ? A * 0.6 : v), 'quitar', null))));
  }
  if (base && t > 7 && w > 14) idea('puente', 'hueco', 'Puente', mm(bonita(Math.min(w * 0.55, t * 1.4)), 2, Math.min(w * 0.9, t * 1.9)), (v) => [{ kind: 'subtract', piece: pieza, primitive: 'cylinder', size: [v, v, redondear(pasante, 2)], center: alEspacio(cara, [0, 0], -t).map((x) => redondear(x, 4)), rotation_deg: giroDeEjes(cara.n, cara.u, cara.v) }]);

  // ---------------- Para qué sirve ----------------
  const metricas = Object.keys(TORNILLOS).filter((m) => TORNILLOS[m].cabeza * 3 < lado);
  if (metricas.length && !cara.circulos.length) {
    const habitual = metricas.find((m) => medida && Math.abs(TORNILLOS[m].paso - medida) < 0.3);
    const sitios = (m) => {
      const e = TORNILLOS[m].cabeza / 2 + 2;
      if (cara.redonda) { const r = cara.redonda / 2 - e; return [[r, 0], [0, r], [-r, 0], [0, -r]]; }
      return [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([x, y]) => [x * (w / 2 - e), y * (h / 2 - e)]);
    };
    if (sitios(metricas[0]).every((p) => dentro(cara, p) && margen(cara, p) > 1.5)) idea('atornillada', 'uso', 'Atornillada', { clave: 'metrica', opciones: metricas, defecto: habitual ?? (metricas.includes('M3') ? 'M3' : metricas[0]) }, (m) => ops(sitios(m).map((p) => rasgo('agujero', circulo(p, TORNILLOS[m].paso), 'quitar', null))), (m) => `Cuatro agujeros ${m}`);
  }
  {
    // Una oreja con su ojal, en el lado de arriba.
    const g = Math.min(t, 6);
    const oreja = (d) => { const D = d * 2 + 4; const c = [0, (cara.redonda ? cara.redonda / 2 : h / 2) + d * 0.35]; return [{ ...rasgo('oreja', circulo(c, D), 'poner', 0.1), D, c }, rasgo('ojal', circulo([0, c[1] + d * 0.35], d), 'quitar', null)]; };
    idea('colgar', 'uso', 'Para colgar', mm(5, 2, Math.max(4, lado * 0.4)), (v) => {
      const [o, ojal] = oreja(v);
      return [{ kind: 'union', piece: pieza, primitive: 'cylinder', size: [o.D, o.D, g], center: alEspacio(cara, o.c, -g / 2).map((x) => redondear(x, 4)), rotation_deg: giroDeEjes(cara.u, cara.v, cara.n) }, ...ops([ojal])];
    });
  }
  if (lado > 10) idea('asa', 'uso', 'Con asa', mm(bonita(Math.min(w * 0.55, 60)), 8, Math.max(10, w * 0.95)), (v) => [{ kind: 'union', piece: pieza, primitive: 'torus', size: [v, redondear(acotar(v * 0.16, 2, lado * 0.8), 2), 1], center: alEspacio(cara, [0, 0]).map((x) => redondear(x, 4)), rotation_deg: giroDeEjes(cara.n, cara.u, cara.v) }]);
  if (base) idea('pie', 'uso', 'Con pie', mm(bonita(Math.max(3, lado * 0.15)), 1, lado), (v) => {
    const g = redondear(acotar(t * 0.2, 1.6, 5), 2);
    const op = { kind: 'union', piece: pieza, center: alEspacio(cara, [0, 0], -t + g / 2).map((x) => redondear(x, 4)), rotation_deg: giroDeEjes(cara.u, cara.v, cara.n) };
    return [cara.redonda ? { ...op, primitive: 'cylinder', size: [cara.redonda + 2 * v, cara.redonda + 2 * v, g] } : { ...op, primitive: 'box', size: [redondear(w + 2 * v, 2), redondear(h + 2 * v, 2), g] }];
  });

  // ---------------- Otra forma ----------------
  if (t > 9 && h > 12) idea('atril', 'forma', 'Atril', { clave: 'grados', defecto: Math.round(acotar(Math.atan2(t * 0.6, h) * 180 / Math.PI, 5, 30)), min: 2, max: 60, paso: 1, unidad: '°', prefijo: '' }, (v) => {
    // Un bloque enorme inclinado se lleva lo que sobra; la arista de atrás no se mueve.
    const L = 2 * pasante;
    const [c, s] = [Math.cos(R(v)), Math.sin(R(v))];
    const y = cara.v.map((x, i) => x * c + cara.n[i] * s);
    const z = cara.n.map((x, i) => x * c - cara.v[i] * s);
    const p = alEspacio(cara, [0, h / 2]).map((x, i) => redondear(x + z[i] * L / 2, 4));
    return [{ kind: 'subtract', piece: pieza, primitive: 'box', size: [L, L, L].map((x) => redondear(x, 2)), center: p, rotation_deg: giroDeEjes(cara.u, y, z) }];
  }, (v) => `Inclinada ${cifra(v)}°`);
  if (!cara.redonda && lado > 8 && Math.max(w, h) < lado * 1.9) idea('redonda', 'forma', 'Redonda', mm(redondear(lado, 1), lado * 0.4, Math.hypot(w, h), 'Ø '), (v) => [{ kind: 'intersect', piece: pieza, primitive: 'cylinder', size: [v, v, redondear(2 * pasante, 2)], center: alEspacio(cara, [0, 0]).map((x) => redondear(x, 4)), rotation_deg: giroDeEjes(cara.u, cara.v, cara.n) }]);
  if (t > lado * 0.35) idea('canto-rodado', 'forma', 'Canto rodado', mm(redondear(Math.hypot(w, h, t) * 0.84, 1), lado * 0.6, Math.hypot(w, h, t), 'Ø '), (v) => [{ kind: 'intersect', piece: pieza, primitive: 'sphere', size: [v, 1, 1], center: alEspacio(cara, [0, 0], -t / 2).map((x) => redondear(x, 4)) }]);
  idea('esbelta', 'forma', 'Más esbelta', { clave: 'porcentaje', defecto: 140, min: 105, max: 400, paso: 5, unidad: '%', prefijo: '' }, (v) => {
    const e = cara.n.findIndex((x) => Math.abs(x) > 0.9);
    const f = [0, 1, 2].map((i) => redondear(i === e ? v / 100 : 1 / Math.sqrt(v / 100), 4));
    return [{ kind: 'scale', piece: pieza, factor: f }];
  });
  const e = cara.v.findIndex((x) => Math.abs(x) > 0.9999);
  if (e >= 0) idea('gemela', 'forma', 'Con su gemela', null, () => [{ kind: 'mirror', piece: pieza, eje: 'xyz'[e], plano_mm: redondear(caja.min[e] + (cara.v[e] > 0 ? caja.tam[e] : 0), 4) }]);
  return lista;
}

/** Unas cuantas ideas variadas: de cada familia, por turnos, y otras en cada tanda. */
export function tanda(todas, vuelta = 0, cuantas = 8, peso = () => 1) {
  const familias = new Map();
  for (const f of [...todas].sort((a, b) => peso(b.id) - peso(a.id))) familias.set(f.familia, [...(familias.get(f.familia) ?? []), f]);
  const cola = [];
  const filas = [...familias.values()];
  for (let i = 0; cola.length < todas.length; i++) for (const fila of filas) if (fila[i]) cola.push(fila[i]);
  if (cola.length <= cuantas) return cola;
  return Array.from({ length: cuantas }, (_, i) => cola[(vuelta * cuantas + i) % cola.length]);
}
