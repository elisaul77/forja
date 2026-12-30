// Forja — el adivino (ADR 0052), parte pura: qué viene después de lo que acabas de hacer. Las
// propuestas salen de la pieza (simetrías, series y anillos a medias, taladros sin rematar,
// esquinas sin redondear) y se ordenan con lo que esta persona suele hacer. Nada de esto sale
// del navegador. Sin DOM, red ni three.js: tests/web/adivino-core.test.mjs. Unidades: milímetros.
import { alEspacio, alPlano, dentro, margen } from "./cara-core.js?v=20261208";
import { alcance, bonita, redondear } from "./trazo-core.js?v=20261208";
import { TORNILLOS, cifra } from "./futuros-core.js?v=20261208";

const TAU = Math.PI * 2;
const GRADOS = 360 / TAU;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const escalar = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const MAX_OPERACIONES = 16; // las que admite un cambio (`Prepare`)
const SOBRA = 0.1;                 // lo que el útil sobresale para no dejar una piel

// Tuercas hexagonales (ISO 4032): entre caras con holgura de impresión, y alto.
export const TUERCAS = { M2: [4.3, 1.8], 'M2,5': [5.3, 2.2], M3: [5.8, 2.6], M4: [7.3, 3.4], M5: [8.3, 4.9], M6: [10.4, 5.4] };

// ---------------- Rasgos: lo que se pone o se quita, sin decir aún dónde está la cara ----------------
//
// Un rasgo es `{ que, c, partes: [{ forma, modo: 'quitar' | 'poner', hondo, desde? }] }`. `forma` va
// referida a `c`; `hondo` null es pasante; `desde` es a qué altura empieza (0 es la cara).

export const rasgo = (que, forma, modo, hondo, extra = {}) => {
  const { c, ...resto } = forma.puntos ? { ...forma, c: [0, 0] } : forma;
  return { que, c: [...c], partes: [{ forma: { ...resto, c: [0, 0] }, modo, hondo }], ...extra };
};
const conPartes = (r, que, partes) => ({ ...r, que, partes });
const llevar = (r, c) => ({ ...r, c: c.map((x) => redondear(x, 4) + 0) });
const conAngulo = (r, fn) => ({ ...r, partes: r.partes.map((p) => (p.forma.ang === undefined ? p : { ...p, forma: { ...p.forma, ang: fn(p.forma.ang) } })) });
const espejo = (r, e) => conAngulo(llevar(r, r.c.map((x, i) => (i === e ? -x : x))), (g) => (e === 0 ? Math.PI - g : -g));
const girado = (r, g, centro = [0, 0]) => {
  const [x, y] = [r.c[0] - centro[0], r.c[1] - centro[1]];
  return conAngulo(llevar(r, [centro[0] + x * Math.cos(g) - y * Math.sin(g), centro[1] + x * Math.sin(g) + y * Math.cos(g)]), (a) => a + g);
};
export const radioDe = (r) => Math.max(...r.partes.map((p) => alcance(p.forma)));
const primera = (r) => r.partes[0];
const quita = (r) => primera(r).modo === 'quitar';
const diametro = (r) => (primera(r).forma.tipo === 'circulo' ? primera(r).forma.d : null);

/** Giro del servidor (`rotation_deg`, ejes fijos x-y-z) para que el útil quede con esos ejes. */
export function giroDeEjes(x, y, z) {
  const sen = -x[2];
  const ry = Math.asin(Math.min(1, Math.max(-1, sen)));
  const [rx, rz] = Math.abs(sen) > 0.999999
    ? [Math.atan2(-z[1], y[1]), 0]
    : [Math.atan2(y[2], z[2]), Math.atan2(x[1], x[0])];
  return [rx, ry, rz].map((g) => redondear(g * GRADOS, 6) + 0);
}

/** Operaciones del servidor (contrato `Operation`) que hacen esos rasgos sobre la cara. */
export function operacionesDe(rasgos, cara, piece, pasante) {
  const ops = [];
  for (const r of rasgos) for (const { forma, modo, hondo, desde = 0 } of r.partes) {
    const quitar = modo === 'quitar';
    const alto = (hondo ?? pasante) + SOBRA;
    // Quitar: del borde hacia dentro. Poner: hacia fuera. El sobrante solapa siempre con la cara.
    const z = quitar ? -desde - alto / 2 + SOBRA : desde + alto / 2 - SOBRA;
    const pieza = (primitive, size, c, g) => {
      const giro = (forma.ang ?? 0) + g;
      const x = cara.u.map((k, i) => k * Math.cos(giro) + cara.v[i] * Math.sin(giro));
      const y = cara.v.map((k, i) => k * Math.cos(giro) - cara.u[i] * Math.sin(giro));
      const a = forma.ang ?? 0;
      const lugar = [r.c[0] + c[0] * Math.cos(a) - c[1] * Math.sin(a), r.c[1] + c[0] * Math.sin(a) + c[1] * Math.cos(a)];
      ops.push({ kind: quitar ? 'subtract' : 'union', piece, primitive, size: size.map((s) => redondear(s, 4)),
        center: alEspacio(cara, lugar, z).map((s) => redondear(s, 4) + 0), rotation_deg: giroDeEjes(x, y, cara.n) });
    };
    if (forma.tipo === 'circulo') pieza('cylinder', [forma.d, forma.d, alto], [0, 0], 0);
    else if (forma.tipo === 'rect') pieza('box', [forma.w, forma.h, alto], [0, 0], 0);
    else if (forma.tipo === 'ranura') {
      const semi = (forma.l - forma.d) / 2;
      pieza('box', [2 * semi, forma.d, alto], [0, 0], 0);
      for (const s of [-1, 1]) pieza('cylinder', [forma.d, forma.d, alto], [s * semi, 0], 0);
    } else if (forma.tipo === 'hexagono') {
      // Tres rectángulos girados 60° cubren justo el hexágono.
      for (let i = 0; i < 3; i++) pieza('box', [forma.s / Math.sqrt(3), forma.s, alto], [0, 0], i * TAU / 6);
    }
  }
  return ops;
}

/** Al revés: el rasgo de unas operaciones ya hechas sobre esa cara, o `null` si no es de esta clase. */
export function rasgoDe(operaciones, cara) {
  const partes = [];
  let c = null;
  for (const op of operaciones) {
    if (!['union', 'subtract'].includes(op.kind) || op.primitive !== 'cylinder') return null;
    const [, ry, rz] = op.rotation_deg.map((g) => g / GRADOS);
    if (op.rotation_deg[0] === 0) {
      const eje = [Math.sin(ry) * Math.cos(rz), Math.sin(ry) * Math.sin(rz), Math.cos(ry)];
      if (Math.abs(escalar(eje, cara.n)) < 0.9999) return null;
    }
    const [x, y, z] = alPlano(cara, op.center);
    c ??= [x, y];
    if (dist(c, [x, y]) > 0.01) return null;
    const quitar = op.kind === 'subtract';
    const hondo = quitar ? op.size[2] / 2 - z : op.size[2] / 2 + z;
    partes.push({ forma: { tipo: 'circulo', c: [0, 0], d: op.size[0] }, modo: quitar ? 'quitar' : 'poner', hondo: redondear(hondo, 2) });
  }
  return partes.length ? { que: partes.length > 1 ? 'tornillo' : partes[0].modo === 'quitar' ? 'agujero' : 'poste', c, partes } : null;
}

// ---------------- ¿Cabe ahí? ----------------

/** ¿Se puede poner ese rasgo en ese sitio sin salirse ni pisar otro? */
function cabe(r, cara, ocupados) {
  const radio = radioDe(r);
  const pared = quita(r) ? 0.8 : 0;
  if (!dentro(cara, r.c)) return false;
  // Al borde de fuera se le guarda pared; los agujeros de dentro se miran como círculos.
  if (margen(cara, r.c, [cara.exterior]) < radio + pared) return false;
  return ocupados.every((o) => dist(o.c, r.c) > radio + o.r + pared);
}
const ocupadosDe = (cara, hechos) => [...cara.circulos.map((k) => ({ c: k.c, r: k.d / 2 })), ...hechos.map((h) => ({ c: h.c, r: radioDe(h) }))];

/** De una lista de sitios, los que faltan; `null` si alguno no cabe (una simetría a medias no lo es). */
function losQueFaltan(sitios, cara, hechos) {
  const faltan = [];
  const ocupados = ocupadosDe(cara, hechos);
  for (const s of sitios) {
    const r = radioDe(s);
    if (ocupados.some((o) => dist(o.c, s.c) < 0.12 * r + 0.05 && Math.abs(o.r - r) < 0.15 * r)) continue;
    if (faltan.some((f) => dist(f.c, s.c) < 0.05)) continue;
    if (!cabe(s, cara, [...ocupados, ...faltan.map((f) => ({ c: f.c, r: radioDe(f) }))])) return null;
    faltan.push(s);
  }
  return faltan;
}

const NUMEROS = ['cero', 'una', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce'];
const cuantas = (n) => NUMEROS[n] ?? String(n);
const nombreDe = (r, n = 1) => {
  const [uno, varios] = { agujero: ['agujero', 'agujeros'], tornillo: ['tornillo', 'tornillos'], poste: ['poste', 'postes'], ranura: ['ranura', 'ranuras'],
    cajeado: ['cajeado', 'cajeados'], tuerca: ['tuerca', 'tuercas'], inserto: ['inserto', 'insertos'], bloque: ['bloque', 'bloques'] }[r.que] ?? ['igual', 'iguales'];
  return n === 1 ? uno : varios;
};
const masc = (n) => (n === 1 ? 'un' : cuantas(n));

/**
 * Repeticiones que completan lo que se ha empezado: esquinas, espejo, serie y corona.
 * `hechos` son los rasgos iguales que ya hay en la cara (el último, el que se acaba de hacer).
 */
export function repeticiones(ultimo, cara, hechos = [ultimo]) {
  const lista = [];
  const poner = (id, texto, razon, peso, sitios) => {
    const rasgos = losQueFaltan(sitios, cara, hechos);
    if (rasgos?.length && rasgos.length * operacionesPorRasgo(ultimo) <= MAX_OPERACIONES) lista.push({ id, clase: 'repetir', texto: texto(rasgos.length), razon, peso, rasgos });
  };
  const [x, y] = ultimo.c;
  const eps = 0.02 * Math.max(cara.ancho, cara.alto);
  const [lejosX, lejosY] = [Math.abs(x) > eps, Math.abs(y) > eps];
  const nombre = (n) => nombreDe(ultimo, n);

  // Serie: dos o más en fila con el mismo paso.
  const otros = hechos.filter((h) => h !== ultimo && Math.abs(radioDe(h) - radioDe(ultimo)) < 0.02);
  const previo = otros.sort((a, b) => dist(a.c, ultimo.c) - dist(b.c, ultimo.c))[0];
  if (previo) {
    const paso = [x - previo.c[0], y - previo.c[1]];
    const enFila = (h) => { const d = [h.c[0] - x, h.c[1] - y]; const l = Math.hypot(...paso); const k = (d[0] * paso[0] + d[1] * paso[1]) / l / l; return Math.abs(d[0] * paso[1] - d[1] * paso[0]) / l < 0.05 && Math.abs(k - Math.round(k)) < 0.02; };
    const veces = otros.filter(enFila).length;
    const sitios = [];
    for (const s of [1, -1]) for (let k = 1; k < 40; k++) {
      const c = [x + paso[0] * k * s, y + paso[1] * k * s];
      if (hechos.some((h) => dist(h.c, c) < 0.05)) continue;
      if (!cabe(llevar(ultimo, c), cara, ocupadosDe(cara, []))) break;
      sitios.push(llevar(ultimo, c));
    }
    // Simétricos entre sí respecto al centro: es una pareja, no el principio de una fila.
    const pareja = veces === 1 && Math.abs(x + previo.c[0]) < eps * 2 && Math.abs(y + previo.c[1]) < eps * 2;
    if (sitios.length) poner('serie', (n) => `Seguir la fila: ${masc(n)} más`, `cada ${cifra(Math.hypot(...paso), 1)} mm`, veces > 1 ? 1.5 : pareja ? 0.35 : 0.95, sitios);
  }

  if (cara.redonda && (lejosX || lejosY)) {
    for (const [n, peso] of [[4, 0.95], [6, 0.8], [3, 0.75], [8, 0.4]]) poner(`corona-${n}`, (k) => `Una corona de ${n}: ${masc(k)} más`, 'cara redonda', peso, Array.from({ length: n - 1 }, (_, i) => girado(ultimo, (i + 1) * TAU / n)));
  } else if (lejosX && lejosY) {
    poner('esquinas', (n) => (n === 3 ? `Los otros tres ${nombre(3)}` : n === 1 ? `El ${nombre(1)} que falta` : `Los ${cuantas(n)} que faltan`), 'mismo margen en las cuatro esquinas', 1, [espejo(ultimo, 0), espejo(ultimo, 1), espejo(espejo(ultimo, 0), 1)]);
    poner('espejo-x', () => `El ${nombre(1)} de enfrente`, 'simétrico', 0.55, [espejo(ultimo, 0)]);
    poner('espejo-y', () => `El ${nombre(1)} de enfrente`, 'simétrico', 0.5, [espejo(ultimo, 1)]);
  } else if (lejosX || lejosY) {
    poner(lejosX ? 'espejo-x' : 'espejo-y', () => `El ${nombre(1)} de enfrente`, 'simétrico', 0.95, [espejo(ultimo, lejosX ? 0 : 1)]);
    if (Math.abs(cara.ancho - cara.alto) < eps) poner('corona-4', (n) => `Uno en cada lado: ${masc(n)} más`, 'cara cuadrada', 0.7, [1, 2, 3].map((i) => girado(ultimo, i * TAU / 4)));
  }
  // Alrededor de un círculo grande que ya está en la cara: una brida.
  const eje = cara.circulos.filter((k) => k.d > radioDe(ultimo) * 2.4 && dist(k.c, ultimo.c) > k.d / 2 && dist(k.c, ultimo.c) < k.d * 1.6).sort((a, b) => dist(a.c, ultimo.c) - dist(b.c, ultimo.c))[0];
  if (eje && !cara.redonda) for (const [n, peso] of [[4, 0.85], [6, 0.7], [3, 0.6]]) poner(`brida-${n}`, () => `${n} alrededor del agujero grande`, 'corona de tornillos', peso, Array.from({ length: n - 1 }, (_, i) => girado(ultimo, (i + 1) * TAU / n, eje.c)));
  return lista;
}
const operacionesPorRasgo = (r) => r.partes.reduce((s, p) => s + ({ ranura: 3, hexagono: 3 }[p.forma.tipo] ?? 1), 0);

// ---------------- Rematar lo hecho ----------------

const metricaDePaso = (d) => Object.keys(TORNILLOS).find((m) => Math.abs(TORNILLOS[m].paso - d) < 0.26) ?? null;

/** Lo que se le hace a unos taladros o postes ya puestos. `grueso` es el material bajo la cara. */
export function remates(hechos, cara, grueso) {
  const lista = [];
  const r = hechos.at(-1);
  const d = diametro(r);
  const n = hechos.length;
  const cada = (id, texto, razon, peso, partes) => {
    if (hechos.length * partes.length > MAX_OPERACIONES) return;
    const rasgos = hechos.map((h) => conPartes(h, id, partes));
    if (rasgos.every((x) => margen(cara, x.c, [cara.exterior]) > radioDe(x) + (quita(x) ? 0.5 : 0))) lista.push({ id, clase: 'rematar', texto, razon, peso, rasgos });
  };
  const a = n > 1 ? `a los ${cuantas(n)}` : '';
  const circulo = (x) => ({ tipo: 'circulo', c: [0, 0], d: x });
  if (d && quita(r) && r.partes.length === 1) {
    const m = metricaDePaso(d);
    if (m && (grueso ?? 0) > TORNILLOS[m].hondo + 1.2) cada('cabeza', `Esconder la cabeza ${n > 1 ? 'de los tornillos' : 'del tornillo'} ${m}`, `Ø ${cifra(d)} es paso de ${m}`, 0.9, [{ forma: circulo(TORNILLOS[m].cabeza), modo: 'quitar', hondo: TORNILLOS[m].hondo }]);
    if (m && (grueso ?? 0) > TUERCAS[m][1] + 1.2) cada('hueco-tuerca', `Hueco para tuerca ${m} ${a}`.trim(), `Ø ${cifra(d)} es paso de ${m}`, 0.55, [{ forma: { tipo: 'hexagono', c: [0, 0], s: TUERCAS[m][0], ang: 0 }, modo: 'quitar', hondo: TUERCAS[m][1] }]);
  }
  if (d && !quita(r)) {
    const alto = primera(r).hondo;
    const [m, t] = Object.entries(TORNILLOS).filter(([, x]) => x.inserto < d - 2.2).at(-1) ?? [];
    if (m) cada('inserto', `Inserto ${m} en ${n > 1 ? 'los postes' : 'el poste'}`, `cabe en Ø ${cifra(d)}`, 0.95, [{ forma: circulo(t.inserto), modo: 'quitar', hondo: Math.min(t.insertoHondo, alto + (grueso ?? 0) - 1), desde: -alto }]);
    cada('hueco', `Hacer ${n > 1 ? 'huecos los postes' : 'hueco el poste'}`, 'un tubo', 0.5, [{ forma: circulo(bonita(d * 0.5)), modo: 'quitar', hondo: alto, desde: -alto }]);
  }
  return lista;
}

// ---------------- Aristas ----------------

/** Aristas rectas que salen de las esquinas de fuera de la cara, hacia dentro de la pieza. */
export function esquinasDe(cara, topo) {
  if (!topo) return [];
  const convexas = cara.exterior.filter((p, i, l) => {
    const a = l[(i + l.length - 1) % l.length]; const b = l[(i + 1) % l.length];
    return (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]) > 0.2 * dist(p, a) * dist(p, b);
  });
  return topo.aristas.map((arista) => {
    if (arista.huella.subtipo !== 'LINE' || Math.abs(escalar(arista.huella.direccion, cara.n)) < 0.999) return null;
    const q = alPlano(cara, arista.puntos.reduce((m, p) => (alPlano(cara, p)[2] > alPlano(cara, m)[2] ? p : m)));
    return Math.abs(q[2]) < 0.05 && convexas.some((p) => dist(p, q) < 0.05) ? { arista, c: [q[0], q[1]] } : null;
  }).filter(Boolean);
}

/** Aristas del borde de fuera de la cara. */
export function bordeDe(cara, topo) {
  if (!topo) return [];
  const encima = (p) => { const q = alPlano(cara, p); return Math.abs(q[2]) < 0.05 && Math.abs(margen(cara, q, [cara.exterior])) < 0.06; };
  return topo.aristas.filter((a) => a.puntos.every(encima));
}

/** Aristas que rodean unos círculos de la cara (la boca de un taladro, el pie de un poste). */
export function anillosDe(hechos, cara, topo) {
  if (!topo) return [];
  return topo.aristas.filter((a) => {
    if (!a.radio) return false;
    const q = alPlano(cara, a.puntos[0]);
    return Math.abs(q[2]) < 0.05 && hechos.some((h) => Math.abs(dist(h.c, q) - a.radio) < 0.06 && Math.abs(radioDe(h) - a.radio) < 0.06);
  });
}

/** Propuesta sobre aristas con esa medida. `texto(v)` la nombra. */
export const deAristas = (p, valor) => ({ ...p, clase: 'aristas', valor, nombre: p.texto, texto: p.texto(valor),
  conValor: (v) => ({ ...deAristas(p, v), peso: p.peso }),
  operaciones: (piece) => [{ kind: p.kind, piece, huellas: p.aristas.map((a) => a.huella), valor_mm: valor }] });

/** Redondeos y biseles que pide la pieza. `hechos` puede ir vacío. */
export function suavizados(hechos, cara, topo, grueso) {
  const lista = [];
  const poner = (id, texto, razon, peso, kind, aristas, valor) => { if (aristas.length && aristas.length <= 64 && valor > 0.19) lista.push(deAristas({ id, texto, razon, peso, kind, aristas }, valor)); };
  const esquinas = esquinasDe(cara, topo);
  const lado = Math.min(cara.ancho, cara.alto);
  if (esquinas.length > 1) {
    // Con un taladro en la esquina, el redondeo bonito es el concéntrico: toda la pared igual.
    const cerca = esquinas.map((e) => Math.min(...hechos.filter(quita).map((h) => Math.min(Math.abs(h.c[0] - e.c[0]), Math.abs(h.c[1] - e.c[1])))));
    const comun = hechos.length && cerca.every((x) => Math.abs(x - cerca[0]) < 0.05) && cerca[0] < lado * 0.45 ? redondear(cerca[0], 2) : null;
    const valor = comun ?? bonita(Math.min(lado * 0.12, 8));
    poner('esquinas-redondas', (v) => `Redondear las ${cuantas(esquinas.length)} esquinas, ${cifra(v)} mm`, comun ? 'concéntrico con los agujeros' : 'esquinas vivas', comun ? 0.92 : 0.6, 'fillet', esquinas.map((e) => e.arista), valor);
  }
  const pies = anillosDe(hechos.filter((h) => !quita(h)), cara, topo);
  if (pies.length) poner('pie', () => `Reforzar el pie ${pies.length > 1 ? 'de los postes' : 'del poste'}`, 'es por donde parten', 0.8, 'fillet', pies, bonita(Math.min(2, pies[0].radio * 0.4)));
  const bocas = anillosDe(hechos.filter(quita), cara, topo);
  if (bocas.length) poner('bocas', () => `Quitar el filo ${bocas.length > 1 ? 'de las bocas' : 'de la boca'}`, 'entra mejor el tornillo', 0.45, 'chamfer', bocas, 0.5);
  const valor = redondear(Math.min(1, (grueso ?? 4) * 0.25), 1);
  poner('borde', (v) => `Biselar el borde, ${cifra(v)} mm`, 'cantos sin filo', 0.42, 'chamfer', bordeDe(cara, topo), valor);
  return lista;
}

/** Tras redondear o biselar aristas: las que son como ellas y siguen vivas. */
export function gemelas(huellas, topo, kind, valor) {
  if (!topo || !huellas.length) return [];
  const h = huellas[0];
  const hechas = new Set(huellas.map((x) => x.centroide.map((c) => c.toFixed(1)).join()));
  const quedan = topo.aristas.filter(({ huella: o }) => o.subtipo === h.subtipo && Math.abs(o.medida - h.medida) <= 0.005 * h.medida
    && (h.subtipo !== 'LINE' || Math.abs(escalar(o.direccion, h.direccion)) > 0.999) && !hechas.has(o.centroide.map((c) => c.toFixed(1)).join()));
  if (!quedan.length || quedan.length > 24) return [];
  const verbo = kind === 'fillet' ? 'Redondear' : 'Biselar';
  return [deAristas({ id: 'gemelas', kind, aristas: quedan, razon: 'son iguales', peso: 1,
    texto: (v) => `${verbo} ${quedan.length === 1 ? 'la otra' : `las otras ${cuantas(quedan.length)}`}, ${cifra(v)} mm` }, valor)];
}

/** Con qué se suele empezar en una pieza recién hecha: cuatro taladros con la medida de siempre. */
export function primeros(cara, grueso, medida = 3.4) {
  const lado = Math.min(cara.ancho, cara.alto);
  if (cara.circulos.length || cara.lazos.length > 1 || (grueso ?? 99) > 16 || lado < medida * 5) return [];
  const e = bonita(Math.max(medida * 1.5, Math.min(lado * 0.12, medida * 2.5)));
  const sitios = cara.redonda ? [0, 1, 2, 3].map((i) => [Math.cos(i * TAU / 4), Math.sin(i * TAU / 4)].map((x) => x * (cara.redonda / 2 - e)))
    : [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => [x * (cara.ancho / 2 - e), y * (cara.alto / 2 - e)]);
  const rasgos = sitios.map((c) => rasgo('agujero', { tipo: 'circulo', c: c.map((x) => redondear(x, 4) + 0), d: medida }, 'quitar', null));
  const m = metricaDePaso(medida);
  return rasgos.every((r) => cabe(r, cara, [])) ? [{ id: 'primeros', clase: 'repetir', texto: `Cuatro agujeros${m ? ` ${m}` : ''} en las esquinas`.replace('las esquinas', cara.redonda ? 'corona' : 'las esquinas'), razon: `Ø ${cifra(medida)}`, peso: 0.7, rasgos }] : [];
}

// ---------------- Lo que se acaba de esbozar: ¿agujero, hueco o bulto? ----------------

/** Lecturas de una forma dibujada sobre una cara, de más a menos probable. */
export function lecturas(forma, cara, grueso) {
  const lista = [];
  const t = grueso ?? 10;
  const poner = (id, texto, peso, r) => lista.push({ id, clase: 'forma', texto, razon: '', peso, rasgos: [r] });
  const chico = { circulo: forma.d, rect: Math.min(forma.w, forma.h), ranura: forma.d, hexagono: forma.s }[forma.tipo];
  const medio = bonita(Math.max(1, t * 0.4));
  const grande = alcance(forma) * 2 > Math.min(cara.ancho, cara.alto) * 0.55;
  const redondo = forma.tipo === 'circulo';
  const nombre = redondo ? 'agujero' : forma.tipo === 'ranura' ? 'ranura' : 'cajeado';
  if (forma.tipo === 'hexagono') {
    const m = Object.keys(TUERCAS).reduce((a, b) => (Math.abs(TUERCAS[b][0] - forma.s) < Math.abs(TUERCAS[a][0] - forma.s) ? b : a));
    const [s, alto] = TUERCAS[m];
    if (Math.abs(s - forma.s) < s * 0.3 && t > alto + 0.8) poner('tuerca', `Sitio para una tuerca ${m}`, 1.1, { que: 'tuerca', c: forma.c, partes: [{ forma: { ...forma, c: [0, 0], s }, modo: 'quitar', hondo: alto }, { forma: { tipo: 'circulo', c: [0, 0], d: TORNILLOS[m].paso }, modo: 'quitar', hondo: null }] });
  }
  if (redondo) {
    const m = metricaDePaso(forma.d);
    if (m && t > TORNILLOS[m].hondo + 1.2) poner('tornillo', `Tornillo ${m} con la cabeza escondida`, 0.5, { que: 'tornillo', c: forma.c, partes: [{ forma: { ...forma, c: [0, 0], d: TORNILLOS[m].paso }, modo: 'quitar', hondo: null }, { forma: { tipo: 'circulo', c: [0, 0], d: TORNILLOS[m].cabeza }, modo: 'quitar', hondo: TORNILLOS[m].hondo }] });
  }
  poner('pasante', redondo ? 'Agujero pasante' : forma.tipo === 'ranura' ? 'Ranura pasante' : 'Ventana', redondo ? (chico < t * 6 ? 1 : 0.8) : t < 9 ? 0.85 : 0.6, rasgo(nombre, forma, 'quitar', null));
  poner('hundir', redondo ? 'Agujero con fondo' : forma.tipo === 'ranura' ? 'Ranura con fondo' : 'Cajeado', redondo ? 0.55 : grande ? 0.95 : 0.8, rasgo(nombre, forma, 'quitar', medio));
  poner('levantar', redondo ? 'Poste' : 'Bloque', redondo ? 0.7 : 0.65, rasgo(redondo ? 'poste' : 'bloque', forma, 'poner', bonita(Math.max(2, redondo ? chico * 1.2 : Math.min(chico, t * 1.5)))));
  return lista;
}

/** Una recta sobre la cara: partir por ahí, un surco o un nervio. */
export function lecturasDeLinea({ a, b }, cara, grueso) {
  const largo = dist(a, b);
  if (largo < 1) return [];
  let g = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const recto = Math.round(g / (TAU / 8)) * TAU / 8;
  if (Math.abs(g - recto) < 0.15) g = recto;
  const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2].map((x) => Math.round(x * 2) / 2);
  const grosor = bonita(Math.min(3, Math.max(1.2, Math.min(cara.ancho, cara.alto) * 0.05)));
  const forma = { tipo: 'rect', c, w: bonita(largo), h: grosor, ang: g };
  const lista = [
    { id: 'nervio', clase: 'forma', texto: 'Nervio', razon: 'refuerza', peso: 0.8, rasgos: [rasgo('nervio', forma, 'poner', bonita(Math.max(3, grosor * 3)))] },
    { id: 'surco', clase: 'forma', texto: 'Surco', razon: '', peso: 0.7, rasgos: [rasgo('surco', forma, 'quitar', bonita(Math.max(0.6, Math.min(2, (grueso ?? 6) * 0.3))))] },
  ];
  // Partir solo sabe hacerlo a escuadra con los ejes: se ofrece si la recta cruza la cara y va así.
  const normal = cara.u.map((x, i) => -x * Math.sin(g) + cara.v[i] * Math.cos(g));
  const e = normal.findIndex((x) => Math.abs(x) > 0.9999);
  if (e >= 0 && largo > 0.6 * Math.min(cara.ancho, cara.alto)) {
    const p = alEspacio(cara, c);
    lista.unshift({ id: 'partir', clase: 'corte', texto: 'Partir por aquí', razon: '', peso: 1, aristas: [{ puntos: [[c[0] - Math.cos(g) * largo / 2, c[1] - Math.sin(g) * largo / 2], [c[0] + Math.cos(g) * largo / 2, c[1] + Math.sin(g) * largo / 2]].map((q) => alEspacio(cara, q)) }],
      operaciones: (piece) => [{ kind: 'split', piece, eje: 'xyz'[e], plano_mm: redondear(p[e], 3) }] });
  }
  return lista;
}

// ---------------- Todo junto ----------------

/**
 * Propuestas ordenadas para `ultimo` (o para una cara con cosas a medias).
 * `peso(id)` multiplica según la costumbre de la persona.
 */
export function proponer({ ultimo, cara, hechos = ultimo ? [ultimo] : [], topo = null, grueso = null, peso = () => 1, antes = null, medida }) {
  const lista = [];
  if (ultimo) {
    const rep = repeticiones(ultimo, cara, hechos);
    lista.push(...rep);
    // Con algo a medias, primero se completa; luego se remata.
    const amedias = rep.some((p) => p.peso >= 0.9) ? 0.62 : 1;
    for (const p of remates(hechos, cara, grueso)) lista.push({ ...p, peso: p.peso * amedias });
    for (const p of suavizados(hechos, cara, topo, grueso)) lista.push({ ...p, peso: p.peso * amedias });
  } else lista.push(...(antes === 'nueva' ? primeros(cara, grueso, medida) : []), ...suavizados([], cara, topo, grueso));
  return lista.map((p) => ({ ...p, peso: p.peso * peso(p.id) })).sort((a, b) => b.peso - a.peso);
}

/** Al abrir una pieza: lo que parece a medias. Solo si hay al menos dos iguales y falta alguno. */
export function aMedias(cara, hechos) {
  const grupos = new Map();
  for (const h of hechos) { const k = radioDe(h).toFixed(1); grupos.set(k, [...(grupos.get(k) ?? []), h]); }
  for (const iguales of [...grupos.values()].sort((a, b) => b.length - a.length)) {
    if (iguales.length < 2) continue;
    for (const h of iguales) {
      const p = repeticiones(h, cara, [...iguales.filter((x) => x !== h), h]).filter((x) => x.rasgos.length < iguales.length && /^(esquinas|corona|brida)/.test(x.id)).sort((a, b) => a.rasgos.length - b.rasgos.length)[0];
      if (p) return { ...p, ultimo: h, hechos: iguales };
    }
  }
  return null;
}

/** Texto de la medida de un rasgo: «Ø 5 × 12», «20 × 8 × 3». */
export function medidaDe(r) {
  const { forma, hondo } = primera(r);
  const lados = { circulo: () => `Ø ${cifra(forma.d)}`, rect: () => `${cifra(forma.w)} × ${cifra(forma.h)}`, ranura: () => `${cifra(forma.l)} × ${cifra(forma.d)}`, hexagono: () => `${cifra(forma.s)} entre caras` }[forma.tipo]?.() ?? '';
  return hondo === null || hondo === undefined ? lados : `${lados} × ${cifra(hondo)}`;
}

/** Cambia las medidas de una forma con los números tecleados: «8», «20x10», «8x5» (el último, la altura). */
export function conNumeros(r, texto) {
  const numeros = texto.split(/[x×* ]+/i).map((t) => Number(t.replace(',', '.'))).filter((n) => Number.isFinite(n) && n > 0);
  if (!numeros.length) return null;
  const [p, ...resto] = r.partes;
  const campos = { circulo: ['d'], rect: ['w', 'h'], ranura: ['l', 'd'], hexagono: ['s'] }[p.forma.tipo] ?? [];
  const forma = { ...p.forma };
  campos.forEach((c, i) => { if (numeros[i]) forma[c] = numeros[i]; });
  if (forma.tipo === 'ranura' && forma.l <= forma.d) return null;
  return { ...r, partes: [{ ...p, forma, hondo: numeros[campos.length] ?? p.hondo }, ...resto] };
}
