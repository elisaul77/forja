// Forja — la cinta viva (ADR 0047), parte pura: qué es lo que se ha señalado, qué se le
// puede hacer, con qué operaciones, y qué quiere decir una frase. Sin DOM, red ni three.js:
// tests/web/futuros-core.test.mjs. Las unidades son milímetros.

const TAU = Math.PI * 2;
const punto = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const suma = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const resta = (a, b) => suma(a, b, -1);
const cruz = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const largo = (a) => Math.hypot(...a);
const unidad = (a) => { const l = largo(a) || 1; return a.map((c) => c / l); };
const acotar = (x, a, b) => Math.min(b, Math.max(a, x));
const redondear = (x, n = 3) => Number(x.toFixed(n));

/** Número en español, sin decimales que no dicen nada: 12, 3,4, 0,25. */
export const cifra = (x, decimales = 2) => Number(x).toLocaleString('es', { maximumFractionDigits: decimales });

/** Medida «redonda» (1, 2, 5, 10…) más cercana por debajo. */
export function redonda(x) {
  const base = 10 ** Math.floor(Math.log10(Math.max(x, 1e-6)));
  const m = x / base;
  return redondear((m >= 5 ? 5 : m >= 2 ? 2 : 1) * base, 2);
}

/**
 * Giro (grados, ejes fijos x-y-z, como `rotation_deg` en el servidor) que lleva el eje Z a `n`.
 */
export function giroHacia(n) {
  const [x, y, z] = unidad(n);
  return [0, redondear(Math.acos(acotar(z, -1, 1)) * 360 / TAU, 6), redondear(Math.hypot(x, y) < 1e-9 ? 0 : Math.atan2(y, x) * 360 / TAU, 6)];
}

// Taladros pasantes (ISO 273, serie media), cabeza cilíndrica (DIN 912 con holgura) e insertos térmicos.
export const TORNILLOS = {
  M2: { paso: 2.4, cabeza: 4.4, hondo: 2.4, inserto: 3.2, insertoHondo: 5 },
  'M2,5': { paso: 2.9, cabeza: 5.4, hondo: 2.9, inserto: 4, insertoHondo: 6.7 },
  M3: { paso: 3.4, cabeza: 6.5, hondo: 3.4, inserto: 4, insertoHondo: 6.7 },
  M4: { paso: 4.5, cabeza: 8, hondo: 4.4, inserto: 5.6, insertoHondo: 9.1 },
  M5: { paso: 5.5, cabeza: 10, hondo: 5.4, inserto: 6.4, insertoHondo: 10.5 },
  M6: { paso: 6.6, cabeza: 11, hondo: 6.4, inserto: 8, insertoHondo: 13.7 },
};
const METRICAS = Object.keys(TORNILLOS);

// ---------------- Qué se ha señalado ----------------

/** Largo y ancho de una cara plana, en los ejes que mandan sus lados rectos. */
export function medidasCara(cara, aristas) {
  const n = unidad(cara.huella.direccion);
  let u = null;
  let mejor = 0;
  const puntos = [];
  for (const i of cara.contorno) {
    const a = aristas[i];
    if (!a) continue;
    puntos.push(...a.puntos);
    if (a.huella.subtipo === 'LINE' && a.huella.medida > mejor) {
      mejor = a.huella.medida;
      u = resta(a.puntos.at(-1), a.puntos[0]);
    }
  }
  if (puntos.length < 2) return null;
  u = unidad(u ?? (Math.abs(n[2]) < 0.9 ? cruz(n, [0, 0, 1]) : [1, 0, 0]));
  const v = unidad(cruz(n, u));
  const rango = (eje) => {
    let a = Infinity; let b = -Infinity;
    for (const p of puntos) { const d = punto(p, eje); a = Math.min(a, d); b = Math.max(b, d); }
    return b - a;
  };
  const lados = [rango(u), rango(v)].sort((a, b) => b - a);
  const redondo = cara.contorno.every((i) => aristas[i]?.radio)
    && new Set(cara.contorno.map((i) => aristas[i].radio.toFixed(2))).size === 1;
  return { largo: lados[0], ancho: lados[1], diametro: redondo ? 2 * aristas[cara.contorno[0]].radio : null };
}

/** Tipo de lo señalado: `plana`, `agujero`, `cilindro`, `redondeo`, `otra`, `arista`, `malla` o `pieza`. */
export function claseDe(sel) {
  if (sel.arista) return 'arista';
  if (sel.cara) {
    if (sel.cara.huella.subtipo === 'PLANE') return 'plana';
    if (sel.cara.radio) return sel.cara.completo ? (sel.cara.hueco ? 'agujero' : 'cilindro') : 'redondeo';
    return 'otra';
  }
  return sel.normal ? 'malla' : 'pieza';
}

/** `{ titulo, detalle }`: lo que se señala, con las medidas que uno iría a buscar. */
export function describir(sel) {
  const clase = claseDe(sel);
  if (clase === 'arista') {
    const { huella, radio } = sel.arista;
    const cerrada = radio && Math.abs(huella.medida - TAU * radio) < 0.02 * huella.medida;
    if (cerrada) return { titulo: 'Borde redondo', detalle: `Ø ${cifra(2 * radio)} mm` };
    return { titulo: radio ? 'Arista curva' : 'Arista', detalle: `${cifra(huella.medida)} mm${radio ? `, radio ${cifra(radio)}` : ''}` };
  }
  if (clase === 'agujero') return { titulo: 'Agujero', detalle: `Ø ${cifra(2 * sel.cara.radio)} × ${cifra(sel.cara.largo)} mm de hondo` };
  if (clase === 'cilindro') return { titulo: 'Cilindro', detalle: `Ø ${cifra(2 * sel.cara.radio)} × ${cifra(sel.cara.largo)} mm` };
  if (clase === 'redondeo') return { titulo: 'Curva', detalle: `radio ${cifra(sel.cara.radio)} mm` };
  if (clase === 'plana') {
    const m = medidasCara(sel.cara, sel.topo.aristas);
    if (!m) return { titulo: 'Cara plana', detalle: '' };
    return { titulo: 'Cara plana', detalle: m.diametro ? `Ø ${cifra(m.diametro)} mm` : `${cifra(m.largo)} × ${cifra(m.ancho)} mm` };
  }
  if (clase === 'malla') return { titulo: 'Punto en la superficie', detalle: '' };
  if (clase === 'otra') return { titulo: 'Superficie curva', detalle: `${cifra(sel.cara.huella.medida, 0)} mm²` };
  const [x, y, z] = sel.caja.tam;
  return { titulo: 'Pieza entera', detalle: `${cifra(x, 1)} × ${cifra(y, 1)} × ${cifra(z, 1)} mm` };
}

/**
 * Dónde quiere uno el centro: el de la cara o el de un borde redondo si se ha tocado cerca;
 * si no, el punto tocado, a medio milímetro.
 */
export function iman(sel) {
  if (!sel.cara) return { punto: sel.punto, centrado: false };
  const m = medidasCara(sel.cara, sel.topo.aristas);
  // [centro, desde cuánto atrae]: el de la cara, poco; el de un borde redondo, hasta el borde.
  const centros = [[sel.cara.huella.centroide, m ? acotar(m.ancho * 0.12, 0.8, 4) : 0]];
  for (const i of [...sel.cara.contorno, ...sel.cara.huecos]) {
    const a = sel.topo.aristas[i];
    if (a?.radio && a.puntos.length > 12) {
      const [p, q, r] = [a.puntos[0], a.puntos[8], a.puntos[16]];
      const c = centroCirculo(p, q, r);
      if (c) centros.push([c, a.radio + 0.8]);
    }
  }
  const n = unidad(sel.normal);
  let mejor = null;
  for (const [c, alcance] of centros) {
    const enPlano = suma(c, n, punto(resta(sel.punto, c), n));
    const d = largo(resta(enPlano, sel.punto));
    if (d < alcance && (!mejor || d < mejor.d)) mejor = { d, punto: enPlano };
  }
  return mejor ? { punto: mejor.punto.map((c) => redondear(c)), centrado: true } : { punto: sel.punto.map((c) => redondear(c, 1)), centrado: false };
}

function centroCirculo(a, b, c) {
  const u = resta(b, a); const v = resta(c, a); const w = cruz(u, v);
  const d = 2 * punto(w, w);
  if (d < 1e-9) return null;
  const x = cruz(w, u); const y = cruz(v, w);
  return a.map((ai, i) => ai + (x[i] * punto(v, v) + y[i] * punto(u, u)) / d);
}

/** Aristas hermanas: el mismo largo y la misma forma, y paralelas si son rectas. */
export function iguales(arista, aristas) {
  const h = arista.huella;
  return aristas.filter(({ huella: o }) => o.subtipo === h.subtipo && Math.abs(o.medida - h.medida) <= 0.005 * h.medida
    && (h.subtipo !== 'LINE' || Math.abs(punto(unidad(o.direccion), unidad(h.direccion))) > 0.999));
}

// ---------------- Operaciones ----------------

const cilindro = (kind, piece, centro, eje, diametro, alto) => ({
  kind, piece, primitive: 'cylinder', size: [redondear(diametro), redondear(diametro), redondear(alto)],
  center: centro.map((c) => redondear(c, 4)), rotation_deg: giroHacia(eje),
});
const cono = (piece, base, haciaDentro, diametro) => ({
  // Avellanado a 90°: la altura es el radio. La punta mira hacia dentro.
  kind: 'subtract', piece, primitive: 'cone', size: [redondear(diametro), 1, redondear(diametro / 2)],
  center: suma(base, haciaDentro, diametro / 4).map((c) => redondear(c, 4)), rotation_deg: giroHacia(haciaDentro),
});
const SOBRA = 0.1; // lo que el útil sobresale de la cara para no dejar una piel

/** Extremo del agujero más cercano a donde se ha tocado, y hacia dónde entra. */
function boca(cara, tocado) {
  const eje = unidad(cara.eje);
  const lado = punto(resta(tocado, cara.centro), eje) >= 0 ? 1 : -1;
  return { base: suma(cara.centro, eje, lado * cara.largo / 2), dentro: eje.map((c) => -c * lado) };
}

const mm = (clave, defecto, min, max, paso, prefijo = '') => ({ clave, defecto: redondear(acotar(defecto, min, max), 2), min, max: redondear(max, 2), paso, unidad: 'mm', prefijo });
const pasoDe = (x) => (x >= 20 ? 1 : x >= 4 ? 0.5 : 0.1);

/**
 * Lo que se le puede hacer a lo señalado. Cada futuro es
 * `{ id, nombre, valor, operaciones(v), hecho(v), entera? }`: `valor` describe el número que se
 * arrastra (o `opciones`), y `operaciones` son las del contrato `Operation` del servidor.
 * `entera`: cambia toda la pieza, así que se enseña completa.
 */
export function futurosDe(sel) {
  const piece = sel.pieza;
  const clase = claseDe(sel);
  const { diagonal } = sel.caja;
  const lista = [];
  const anadir = (id, nombre, valor, operaciones, hecho, extra = {}) =>
    lista.push({ id, nombre, valor, operaciones, hecho: hecho ?? (() => nombre), ...extra });
  const bordes = (sufijo, huellas, radio, nombre) => {
    if (!huellas.length || huellas.length > 64) return;
    const tope = Math.max(radio * 4, 2);
    anadir(`redondear${sufijo}`, `Redondear ${nombre}`, mm('radio', radio, 0.2, tope, pasoDe(radio)),
      (v) => [{ kind: 'fillet', piece, huellas, valor_mm: v }], (v) => `Redondeo de ${cifra(v)} mm`);
    anadir(`biselar${sufijo}`, `Biselar ${nombre}`, mm('bisel', Math.min(radio, 2), 0.2, tope, pasoDe(radio)),
      (v) => [{ kind: 'chamfer', piece, huellas, valor_mm: v }], (v) => `Bisel de ${cifra(v)} mm`);
  };

  if (clase === 'arista') {
    const { huella } = sel.arista;
    const base = redonda(acotar(huella.medida * 0.08, 0.5, 5));
    bordes('', [huella], base, 'esta arista');
    const hermanas = iguales(sel.arista, sel.topo.aristas);
    // El borde de un agujero es la forma más fácil de cogerlo: se ofrece también lo del agujero.
    const i = sel.topo.aristas.indexOf(sel.arista);
    const cilindrica = sel.topo.caras.find((c) => c.radio && c.completo && c.contorno.includes(i));
    if (cilindrica) lista.push(...futurosDe({ ...sel, arista: null, cara: cilindrica }).filter((f) => !f.id.endsWith('-contorno')));
    if (hermanas.length > 1) bordes('-iguales', hermanas.map((a) => a.huella), base, `las ${hermanas.length}`);
    return lista;
  }

  if (clase === 'plana' || clase === 'malla' || clase === 'otra') {
    const { punto: c } = iman(sel);
    const n = unidad(sel.normal);
    const dentro = n.map((x) => -x);
    const m = clase === 'plana' ? medidasCara(sel.cara, sel.topo.aristas) : null;
    const ancho = m?.ancho ?? diagonal * 0.3;
    if (clase === 'plana') {
      const paso = redonda(acotar(diagonal * 0.12, 1, 20));
      const { huella } = sel.cara;
      anadir('alargar', 'Sacar la cara', mm('distancia', paso, 0.1, 200, pasoDe(paso), '+'),
        (v) => [{ kind: 'push_pull', piece, huellas: [huella], valor_mm: v }], (v) => `${cifra(v)} mm más`);
      const fondo = redonda(acotar(sel.hondo ? sel.hondo * 0.3 : paso / 2, 0.2, 20));
      anadir('rebajar', 'Meter la cara', mm('distancia', fondo, 0.1, sel.hondo ? sel.hondo * 0.98 : 200, pasoDe(fondo), '−'),
        (v) => [{ kind: 'push_pull', piece, huellas: [huella], valor_mm: -v }], (v) => `${cifra(v)} mm menos`);
      bordes('-contorno', sel.cara.contorno.map((i) => sel.topo.aristas[i].huella), redonda(acotar(ancho * 0.05, 0.5, 4)), 'su borde');
    }
    const hoyo = redonda(acotar(ancho * 0.3, 1, 20));
    const pasante = diagonal + 2;
    anadir('agujero', 'Agujero pasante', mm('diametro', hoyo, 0.5, diagonal, pasoDe(hoyo), 'Ø '),
      (v) => [cilindro('subtract', piece, suma(c, dentro, pasante / 2 - SOBRA), n, v, pasante)], (v) => `Agujero de ${cifra(v)} mm`);
    // Solo las métricas cuyo hueco cabe a lo ancho de la cara.
    const caben = (campo) => {
      const opciones = METRICAS.filter((x) => TORNILLOS[x][campo] < ancho - 1);
      return opciones.length ? { clave: 'metrica', opciones, defecto: [ancho > 26 ? 'M4' : 'M3', opciones.at(-1)].find((x) => opciones.includes(x)) } : null;
    };
    const conCabeza = caben('cabeza');
    if (conCabeza) anadir('tornillo', 'Tornillo a ras', conCabeza, (v) => {
      const t = TORNILLOS[v];
      return [cilindro('subtract', piece, suma(c, dentro, pasante / 2 - SOBRA), n, t.paso, pasante),
        cilindro('subtract', piece, suma(c, dentro, t.hondo / 2 - SOBRA), n, t.cabeza, t.hondo + 2 * SOBRA)];
    }, (v) => `Hueco para tornillo ${v}`);
    const conInserto = caben('inserto');
    if (conInserto) anadir('inserto', 'Inserto térmico', conInserto, (v) => {
      const t = TORNILLOS[v];
      return [cilindro('subtract', piece, suma(c, dentro, t.insertoHondo / 2 - SOBRA), n, t.inserto, t.insertoHondo + 2 * SOBRA)];
    }, (v) => `Hueco para inserto ${v}`);
    const poste = redonda(acotar(ancho * 0.25, 2, 10));
    anadir('poste', 'Poste', mm('alto', poste * 2, 0.5, 200, pasoDe(poste * 2), '↑ '),
      (v) => [cilindro('union', piece, suma(c, n, v / 2 - SOBRA / 2), n, poste, v + SOBRA)], (v) => `Poste de ${cifra(v)} mm`);
    if (clase === 'plana') {
      // Vaciar se atasca en piezas con mucha superficie curva (una rosca lo tumba): ahí no se propone.
      const sencilla = sel.topo.caras.length <= 60 && sel.topo.caras.every((f) => /^(PLANE|CYLINDER)$/.test(f.huella.subtipo));
      const grueso = Math.min(...sel.caja.tam);
      if (sencilla && grueso > 4) {
        const pared = grueso > 12 ? 2 : 1.2;
        anadir('vaciar', 'Vaciar por aquí', mm('pared', pared, 0.4, grueso / 2, 0.2),
          (v) => [{ kind: 'shell', piece, huellas: [sel.cara.huella], valor_mm: v }], (v) => `Vaciada con pared de ${cifra(v)} mm`, { entera: true });
      }
      const eje = ['x', 'y', 'z'][[0, 1, 2].find((i) => Math.abs(n[i]) > 0.9999)];
      if (eje) anadir('espejo', 'Doblar en espejo', null,
        () => [{ kind: 'mirror', piece, eje, plano_mm: redondear(c['xyz'.indexOf(eje)], 4) }], () => 'Doblada en espejo', { entera: true });
    }
    if (n[2] > -0.9999 || sel.caja.min[2] > 0.01) anadir('cama', 'Apoyar aquí', null,
      () => [{ kind: 'drop_to_bed', piece, normal: n.map((x) => redondear(x, 6)) }], () => 'Apoyada en la cama', { entera: true });
    return lista;
  }

  if (clase === 'agujero' || clase === 'cilindro') {
    const { cara } = sel;
    const d = redondear(2 * cara.radio, 2);
    const eje = unidad(cara.eje);
    const hueco = clase === 'agujero';
    // El tubo solapa la pared vieja para que quede un solo cuerpo.
    const tubo = (kind, fuera, dentro) => [{ kind, piece, primitive: 'tube', size: [redondear(fuera), redondear(dentro), redondear(cara.largo)],
      center: cara.centro.map((c) => redondear(c, 4)), rotation_deg: giroHacia(eje) }];
    const justo = (v) => Math.abs(v - d) < 0.005;
    const otroDiametro = (v) => (hueco
      ? (v > d ? [cilindro('subtract', piece, cara.centro, eje, v, cara.largo)] : tubo('union', d + 1, v))
      : (v > d ? tubo('union', v, Math.max(d - 1, 0.1)) : tubo('subtract', d + 1, v)));
    anadir('diametro', hueco ? 'Agrandar' : 'Engordar', { ...mm('diametro', d + redonda(Math.max(d * 0.3, 0.2)), 0.5, Math.max(d * 4, 10), pasoDe(d), 'Ø '), evita: justo },
      otroDiametro, (v) => `Ahora mide Ø ${cifra(v)} mm`);
    if (d > 1.2) anadir('estrechar', hueco ? 'Estrechar' : 'Adelgazar', { ...mm('diametro', d - redonda(d * 0.3), 0.4, Math.max(d * 4, 10), pasoDe(d), 'Ø '), evita: justo },
      otroDiametro, (v) => `Ahora mide Ø ${cifra(v)} mm`);
    if (hueco) {
      const { base, dentro } = boca(cara, sel.punto);
      const cabe = METRICAS.filter((m) => TORNILLOS[m].paso >= d - 0.05);
      if (cabe.length) anadir('paso', 'Que pase un tornillo', { clave: 'metrica', opciones: cabe, defecto: cabe[0] },
        (v) => [cilindro('subtract', piece, cara.centro, eje, Math.max(TORNILLOS[v].paso, d + 0.02), cara.largo)], (v) => `Paso libre para ${v}`);
      anadir('avellanar', 'Avellanar', mm('diametro', d * 2, d + 0.4, d * 4, pasoDe(d), 'Ø '),
        (v) => [cono(piece, base, dentro, v)], (v) => `Avellanado de ${cifra(v)} mm`);
      anadir('tapar', 'Tapar', null, () => [cilindro('union', piece, cara.centro, eje, d + 0.2, cara.largo)], () => 'Agujero tapado');
    } else {
      const taladro = redonda(d * 0.5);
      anadir('centro', 'Agujero por el eje', mm('diametro', taladro, 0.5, d * 0.95, pasoDe(taladro), 'Ø '),
        (v) => [cilindro('subtract', piece, cara.centro, eje, v, 2 * diagonal)], (v) => `Agujero de ${cifra(v)} mm`);
    }
    bordes('-contorno', cara.contorno.map((i) => sel.topo.aristas[i].huella).filter((h) => h.subtipo !== 'LINE'),
      redonda(acotar(d * 0.08, 0.3, 3)), hueco ? 'la boca' : 'los extremos');
    return lista;
  }
  return deLaPieza(sel);
}

/** El mismo agujero, con fondo. */
function agujeroCiego(sel, hondo) {
  const { punto: c } = iman(sel);
  const n = unidad(sel.normal);
  return (v) => [cilindro('subtract', sel.pieza, suma(c, n, -(hondo / 2 - SOBRA / 2)), n, v, hondo + SOBRA)];
}

/** Lo que se le hace a la pieza entera, sin señalar un sitio. */
function deLaPieza({ pieza: piece, caja }) {
  const ejeLargo = 'xyz'[caja.tam.indexOf(Math.max(...caja.tam))];
  const i = 'xyz'.indexOf(ejeLargo);
  const entera = { entera: true };
  return [
    { id: 'escalar', nombre: 'Escalar', valor: { clave: 'porcentaje', defecto: 120, min: 5, max: 1000, paso: 5, unidad: '%', prefijo: '' },
      operaciones: (v) => [{ kind: 'scale', piece, factor: [v / 100, v / 100, v / 100] }], hecho: (v) => `Al ${cifra(v)} %`, ...entera },
    { id: 'partir', nombre: 'Partir', valor: { clave: 'porcentaje', defecto: 50, min: 2, max: 98, paso: 2, unidad: '%', prefijo: 'al ' },
      operaciones: (v) => [{ kind: 'split', piece, eje: ejeLargo, plano_mm: redondear(caja.min[i] + caja.tam[i] * v / 100, 3) }], hecho: () => 'Partida en dos', ...entera },
    { id: 'espejo', nombre: 'Doblar en espejo', valor: null,
      operaciones: () => [{ kind: 'mirror', piece, eje: ejeLargo, plano_mm: redondear(caja.min[i] + caja.tam[i], 4) }], hecho: () => 'Doblada en espejo', ...entera },
    { id: 'girar', nombre: 'Girar', valor: { clave: 'grados', defecto: 90, min: -360, max: 360, paso: 5, unidad: '°', prefijo: '' },
      operaciones: (v) => [{ kind: 'transform', piece, rotation_deg: [0, 0, v], origin: caja.min.map((c, k) => redondear(c + caja.tam[k] / 2, 4)) }],
      hecho: (v) => `Girada ${cifra(v)}°`, ...entera },
    { id: 'cama', nombre: 'Bajar a la cama', valor: null,
      operaciones: () => [{ kind: 'drop_to_bed', piece, normal: [0, 0, -1] }], hecho: () => 'Apoyada en la cama', ...entera },
  ];
}

export const futurosDePieza = deLaPieza;

/** Ajusta un valor escrito o arrastrado a lo que el futuro admite. */
export function ajustarValor(valor, v) {
  if (!valor) return null;
  if (valor.opciones) return valor.opciones.includes(v) ? v : valor.defecto;
  if (!Number.isFinite(v)) return valor.defecto;
  const x = redondear(acotar(v, valor.min, valor.tope ?? valor.max), 2);
  return valor.evita?.(x) ? redondear(x + valor.paso, 2) : x;
}

/** Valor tras `pasos` de arrastre o de rueda. */
export function mover(valor, v, pasos) {
  if (!valor || !pasos) return v;
  if (valor.opciones) return valor.opciones[acotar(valor.opciones.indexOf(v) + pasos, 0, valor.opciones.length - 1)];
  const siguiente = Math.round((v + pasos * valor.paso) / valor.paso) * valor.paso;
  const x = ajustarValor(valor, siguiente);
  return valor.evita?.(siguiente) && pasos < 0 ? ajustarValor(valor, siguiente - valor.paso) : x;
}

export const textoValor = (valor, v) => (valor.opciones ? v : `${valor.prefijo}${cifra(v)} ${valor.unidad}`);

/** «+1,2 cm³», «−340 mm³» o «mismo material». */
export function textoVolumen(antes, ahora) {
  const d = ahora - antes;
  if (Math.abs(d) < 0.01) return 'mismo material';
  const signo = d > 0 ? '+' : '−';
  const x = Math.abs(d);
  return x >= 1000 ? `${signo}${cifra(x / 1000, x >= 10000 ? 1 : 2)} cm³` : `${signo}${cifra(x, x < 10 ? 2 : 0)} mm³`;
}

// ---------------- Qué quiere decir una frase ----------------

export const normalizar = (t) => String(t).toLocaleLowerCase('es').normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim();

// Verbos de cada futuro, por orden: gana el primero que casa y que lo señalado admite.
const VERBOS = [
  ['avellanar', /avellan/],
  ['inserto', /insert/],
  ['tornillo', /(cabeza|ras|hundid|embutid|escondid).*(tornillo|\bm ?\d)|(tornillo|\bm ?\d).*(cabeza|ras|hundid|embutid|escondid)|tornillo/],
  ['paso', /tornillo|\bm ?\d/],
  ['tapar', /\btap(a|ar|alo|ame|e)\b|\bcierra|cerrar|rellen/],
  ['estrechar', /estrech|reduc|achic|mas (pequen|chic|fin|estrech|delgad)|adelgaz/],
  ['diametro', /agrand|ensanch|engord|engros|diametro|mas (grand|anch|grues|gord)/],
  ['centro', /agujer|taladr|perfor|orifici|hueco\b/],
  ['agujero', /agujer|taladr|perfor|orifici|hueco\b|\bpas(a|e|o) .*(cable|eje|varilla)/],
  ['vaciar', /vaci|ahuec|\bhueca|cascar|carcasa|\bpared/],
  ['redondear', /redonde|filete|suaviz|curv|\broma|sin filo/],
  ['biselar', /bisel|chaflan|achaflan|achafl/],
  ['espejo', /espej|simetr|reflej|dobla/],
  ['poste', /poste|column|pivote|espiga|pilar|\bpata\b|cilindr|tet(on|in)/],
  ['cama', /apoy|\bcama\b|acuest|acostar|tumba|boca ?abajo/],
  ['partir', /\bpart(e|ir|ela|elo|irla)\b|divid|\bmitad|\bcort(a|ar|ala)\b/],
  ['escalar', /escal|\d ?%|por ciento|(doble|mitad) de (grande|tamano)|mas (grande|pequen|chic)/],
  ['girar', /\bgir(a|ar|ala|alo)\b|\brot(a|ar|ala)\b|\bvolte/],
  ['rebajar', /rebaj|hund|mete|baj(a|ar|ala)\b|acort|recort|mas (cort|baj|fin|delgad)|menos (alt|larg|grues)|adelgaz|\bquit(a|ale|ar)\b(?!.*(material|peso|sobr))/],
  ['alargar', /alarg|\bsac(a|ar|ala)\b|sub(e|ir|ela)\b|crec|extru|levant|estir|engord|engros|mas (alt|larg|grues|gord|anch)|\btir(a|ar)\b/],
  // «hazlo de 10», «que mida 8»: la medida que se tiene delante.
  ['diametro', /^(que (sea|mida)|hazl[oa]|ponl[oa]|dejal[oa]) (de |a |en )?\d/],
  ['redondear', /^(que (sea|mida)|hazl[oa]|ponl[oa]|dejal[oa]) (de |a |en )?\d/],
];

// Frases que no cambian la pieza: llevan a algo que Forja ya sabe hacer.
const ATAJOS = [
  ['crear-ysi', /^(y si|que tal si)\b|\bideas?\b|sorprende|inspira|que (mas )?(podria|puedo) (ser|hacer)/],
  ['crear-nueva', /(pieza|dibujo|algo) nuev[oa]|desde cero|hoja en blanco|empezar/],
  ['crear-esbozar', /\besboz|mano alzada|(quiero|dejame) dibujar/],
  ['vista-probarmela', /prob(ar|a)(me|mela)|me queda|puesta en mi/],
  ['crear-medida', /\bgafas|antifaz|mascara|\bcorona|diadema|mi (cara|cabeza|medida)|a (tu|mi) medida|disfraz/],
  ['crear-mezclar', /\bmezcl|\bcombina(r|lo|la)?\b.*version|\bversiones\b|a medio camino|\bvariantes\b/],
  ['ens-vida', /(que|como|si) (se )?(muev|gir|funcion)|\bmueve(lo|la)\b|dar(le)? vida|cobr.*vida|\bmotor\b|engran|\bcuelga|mecanism|se (traba|atasca)/],
  ['insp-aligerar', /aliger|quita(r|le)? (peso|material)|menos (peso|material|filamento)|mas liger|ahorra.*(material|filamento)|(lo que|material).*sobr/],
  ['insp-prueba', /romp|resist|aguant|fuerte|\bpeso\b.*soport|soporta/],
  ['imp-simular', /(simul|cuanto|ver).*(impr|tarda)|cuanto.*(filamento|material|gasta)|tarda|capa a capa/],
  ['imp-abrir-orca', /orca|lamina(r|lo|dor)/],
  ['imp-exportar-stl', /\bstl\b/],
  ['imp-exportar-3mf', /\b3mf\b|export|descarg|\bimprim/],
  ['planos-dxf', /\bdxf\b/],
  ['planos-generar', /\bplano|\bpdf\b|acotad/],
  ['ens-manual', /manual|instruc|como se (arma|monta)/],
  ['ens-explosionada', /explo(ta|si|t)|separ(a|ar) las piezas|como encaja/],
  ['vista-espacio', /realidad|telefono|celular|movil|en mi (mesa|casa|espacio)|tamano real/],
  ['vista-plano-corte', /por dentro|el interior|seccion/],
  ['vista-rayos-x', /transparente|rayos ?x|translucid/],
  ['vista-vitrina', /vitrina|video|grab(a|ar)|present(a|ar)/],
  ['vista-repeticion', /como (se hizo|nacio)|repeticion|time ?lapse/],
  ['inspec-propiedades', /cuanto (pesa|mide|ocupa)|volumen|dimension|medidas/],
  ['inspec-medir', /\bmedir|\bmide|distancia|holgura/],
  ['imp-cupon', /encaj|cupon|ajuste/],
  ['hist-deshacer', /deshac|deshaz|vuelve atras|me equivoque/],
  ['hist-rehacer', /rehac|rehaz/],
  ['hist-historial', /histori|version(es)? anterior/],
];

const NUMERO = /(-?\d+(?:[.,]\d+)?)/;
const numero = (t) => Number(t.replace(',', '.'));

const HONDO = /(\d+(?:[.,]\d+)?) ?(?:mm )?de (?:hond|fond|profund)\w*|(?:hond|fond|profund)\w* de (\d+(?:[.,]\d+)?)/;

/** Primera cifra de la frase que no es la métrica de un tornillo ni una profundidad. */
function cifraDe(frase) {
  const t = frase.replace(/\bm ?\d+(?:[.,]\d+)?\b/g, ' ').replace(HONDO, ' ');
  const hallado = t.match(NUMERO);
  if (!hallado) return null;
  const resto = t.slice(hallado.index + hallado[0].length);
  return numero(hallado[1]) * (/^ ?(cm|centimetro)/.test(resto) ? 10 : 1);
}

function metricaDe(t) {
  const m = t.match(/\bm ?(\d+(?:[.,]\d+)?)\b/);
  const nombre = m && `M${m[1].replace('.', ',')}`;
  return nombre && TORNILLOS[nombre] ? nombre : null;
}

/**
 * Lee una frase. Devuelve una de:
 * `{ tipo: 'futuro', futuro, valor }`  — algo que se le hace a lo señalado, con su valor;
 * `{ tipo: 'senalar', texto }`         — se entiende, pero falta decir dónde;
 * `{ tipo: 'accion', id }`             — algo que Forja ya hace;
 * `{ tipo: 'encargo' }`                — no lo sabe hacer sola: es para el agente;
 * `null`                               — frase vacía.
 */
export function interpretar(texto, sel = null, caja = null) {
  const t = normalizar(texto);
  if (t.length < 3) return null;
  const m = metricaDe(t);
  const n = cifraDe(t);
  const porcentaje = t.match(/(\d+(?:[.,]\d+)?) ?(%|por ciento)/);
  const locales = sel ? futurosDe(sel) : [];
  const enteros = sel || caja ? deLaPieza(sel ?? caja) : [];
  // Una pregunta («cuánto aguanta») nunca es una orden de cambiar la pieza.
  const pregunta = /^(cuant|como|que |cual|donde|ver |muestra|ensena)/.test(t);
  let falta = false;
  if (!pregunta) {
    for (const [id, patron] of VERBOS) {
      if (!patron.test(t)) continue;
      if (porcentaje && id !== 'escalar' && id !== 'partir') continue;
      const todas = /\btod(a|o)s\b|iguales|las (cuatro|cinco|seis|ocho|\d)/.test(t);
      const candidatos = locales.filter((f) => f.id === id || f.id.startsWith(`${id}-`));
      const futuro = (todas ? candidatos.find((f) => f.id.endsWith('-iguales')) : null) ?? candidatos[0] ?? enteros.find((f) => f.id === id);
      if (!futuro) { if (!sel) falta = true; continue; }
      if (futuro.valor?.opciones) {
        if (m && !futuro.valor.opciones.includes(m)) continue;
        return { tipo: 'futuro', futuro, valor: m ?? futuro.valor.defecto };
      }
      let valor = futuro.valor?.defecto ?? null;
      if (id === 'escalar') valor = porcentaje ? numero(porcentaje[1]) : /doble/.test(t) ? 200 : /mitad/.test(t) ? 50 : n ?? (/pequen|chic/.test(t) ? 80 : 120);
      else if (id === 'partir') valor = porcentaje ? numero(porcentaje[1]) : 50;
      else if (n !== null && futuro.valor) valor = id === 'girar' ? n : Math.abs(n);
      const hondo = id === 'agujero' && t.match(HONDO);
      const f = hondo ? { ...futuro, id: 'agujero-ciego', nombre: 'Agujero ciego', operaciones: agujeroCiego(sel, numero(hondo[1] ?? hondo[2])) } : futuro;
      const admitido = ajustarValor(f.valor, valor);
      // Si lo escrito no cabe, se dice: un número de la persona no se cambia en silencio.
      return { tipo: 'futuro', futuro: f, valor: admitido, ...(f.valor && Math.abs(admitido - valor) > 0.005 ? { pedido: valor } : {}) };
    }
  }
  for (const [id, patron] of ATAJOS) if (patron.test(t)) return { tipo: 'accion', id };
  if (falta) return { tipo: 'senalar', texto };
  return { tipo: 'encargo' };
}

/** Encargo para el agente: la frase y a qué se refiere «esto». */
export function textoEncargo(frase, sel) {
  if (!sel) return frase.trim();
  const { titulo, detalle } = describir(sel);
  return `${frase.trim()}\n\nSeñalado: ${titulo.toLocaleLowerCase('es')}${detalle ? ` (${detalle})` : ''}.`;
}

/** Índice de la polilínea más cercana al cursor, a `radio` píxeles como mucho; -1 si ninguna. */
export function aristaBajoCursor(x, y, polilineas, radio) {
  let mejor = -1;
  let minimo = radio * radio;
  polilineas.forEach((p, i) => {
    for (let k = 1; k < p.length; k++) {
      const [ax, ay] = p[k - 1]; const dx = p[k][0] - ax; const dy = p[k][1] - ay;
      const l = dx * dx + dy * dy;
      const u = l ? acotar(((x - ax) * dx + (y - ay) * dy) / l, 0, 1) : 0;
      const d = (ax + dx * u - x) ** 2 + (ay + dy * u - y) ** 2;
      if (d < minimo) { minimo = d; mejor = i; }
    }
  });
  return mejor;
}

/** Abre un sobre FJE1 (ADR 0047): `{ cabecera, posiciones, nuevos }`. */
export function leerEnsayo(buffer) {
  const vista = new DataView(buffer);
  if (buffer.byteLength < 8 || vista.getUint32(0, false) !== 0x464a4531) throw new Error('respuesta de ensayo no reconocida');
  const n = vista.getUint32(4, true);
  const cabecera = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, n)));
  const inicio = 8 + n;
  const posiciones = new Float32Array(buffer, inicio, cabecera.triangulos * 9);
  return { cabecera, posiciones, nuevos: new Uint8Array(buffer, inicio + posiciones.byteLength, cabecera.triangulos) };
}
