// Forja — esbozar (ADR 0052), parte pura: qué forma está dibujando la mano, antes de que acabe.
// Cada forma posible se compara con el trazo y gana la que menos se aparta; un arco basta para
// adivinar el círculo y dos lados bastan para el rectángulo. Luego `encajar` la pone donde uno
// la quería: centrada, alineada, con el mismo margen y con una medida que existe.
// Sin DOM, red ni three.js: tests/web/esbozo-core.test.mjs. Unidades: milímetros.

const TAU = Math.PI * 2;
const acotar = (x, a, b) => Math.min(b, Math.max(a, x));
export const redondear = (x, n = 3) => Number(x.toFixed(n));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const girar = ([x, y], g) => [x * Math.cos(g) - y * Math.sin(g), x * Math.sin(g) + y * Math.cos(g)];
const media = (l) => l.reduce((s, x) => s + x, 0) / l.length;

const areaDe = (l) => l.reduce((s, p, i) => { const q = l[(i + 1) % l.length]; return s + (p[0] * q[1] - q[0] * p[1]) / 2; }, 0);

/** Círculo que mejor pasa por los puntos (Kåsa, sin iterar). */
export function ajusteCirculo(puntos) {
  const m = [media(puntos.map((p) => p[0])), media(puntos.map((p) => p[1]))];
  let [suu, svv, suv, suuu, svvv, suvv, svuu] = [0, 0, 0, 0, 0, 0, 0];
  for (const [x, y] of puntos) {
    const [u, v] = [x - m[0], y - m[1]];
    suu += u * u; svv += v * v; suv += u * v; suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u;
  }
  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-12) return null;
  const [a, b] = [(suuu + suvv) / 2, (svvv + svuu) / 2];
  const [uc, vc] = [(a * svv - b * suv) / det, (b * suu - a * suv) / det];
  return { c: [uc + m[0], vc + m[1]], r: Math.sqrt(uc * uc + vc * vc + (suu + svv) / puntos.length) };
}

/** Puntos repartidos a la misma distancia a lo largo del trazo. */
export function repartir(puntos, cuantos) {
  const largos = [0];
  for (let i = 1; i < puntos.length; i++) largos.push(largos[i - 1] + dist(puntos[i], puntos[i - 1]));
  const total = largos.at(-1);
  if (!(total > 0)) return [];
  const salida = [];
  let i = 1;
  for (let k = 0; k < cuantos; k++) {
    const s = total * k / (cuantos - 1);
    while (i < largos.length - 1 && largos[i] < s) i++;
    const f = (s - largos[i - 1]) / (largos[i] - largos[i - 1] || 1);
    salida.push([0, 1].map((e) => puntos[i - 1][e] + (puntos[i][e] - puntos[i - 1][e]) * f));
  }
  return salida;
}

// Hacia dónde miran los tramos, contando cada `360 / m` grados como el mismo sitio.
function rumbo(p, m) {
  let [x, y, total] = [0, 0, 0];
  for (let i = 2; i < p.length; i += 1) {
    const [dx, dy] = [p[i][0] - p[i - 2][0], p[i][1] - p[i - 2][1]];
    const l = Math.hypot(dx, dy);
    const g = Math.atan2(dy, dx) * m;
    x += l * Math.cos(g); y += l * Math.sin(g); total += l;
  }
  return { giro: Math.atan2(y, x) / m, fuerza: total ? Math.hypot(x, y) / total : 0 };
}

const aRect = ([x, y], w, h) => {
  const [dx, dy] = [Math.abs(x) - w / 2, Math.abs(y) - h / 2];
  return dx > 0 || dy > 0 ? Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) : -Math.max(dx, dy);
};

function candidatos(p, { libre }) {
  const lista = [];
  const cierre = dist(p[0], p.at(-1));
  const largo = p.reduce((s, q, i) => (i ? s + dist(q, p[i - 1]) : 0), 0);
  // Una recta es un trazo que no se aparta de su cuerda.
  if (cierre > largo * 0.94) lista.push({ tipo: 'linea', a: p[0], b: p.at(-1), error: (1 - cierre / largo) * 0.6 });

  const k = ajusteCirculo(p);
  if (k) {
    let barrido = 0;
    for (let i = 1; i < p.length; i++) {
      const g = Math.atan2(p[i][1] - k.c[1], p[i][0] - k.c[0]) - Math.atan2(p[i - 1][1] - k.c[1], p[i - 1][0] - k.c[0]);
      barrido += Math.atan2(Math.sin(g), Math.cos(g));
    }
    barrido = Math.abs(barrido);
    const error = Math.sqrt(media(p.map((q) => (dist(q, k.c) - k.r) ** 2))) / k.r;
    if (barrido > 2.1) lista.push({ tipo: 'circulo', c: k.c, d: 2 * k.r, error: error + Math.max(0, 3.4 - barrido) * 0.03, avance: Math.min(1, barrido / TAU) });
  }

  const cuatro = rumbo(p, 4);
  const enEjes = p.map((q) => girar(q, -cuatro.giro));
  const xs = enEjes.map((q) => q[0]); const ys = enEjes.map((q) => q[1]);
  // El borde lo marcan los tramos, no el temblor que más se sale.
  const orden = (l) => [...l].sort((a, b) => a - b);
  const extremo = (l) => { const o = orden(l); const r = Math.max(1, Math.round(l.length * 0.04)); return [media(o.slice(0, r + 1)), media(o.slice(-r - 1))]; };
  const [[x0, x1], [y0, y1]] = [extremo(xs), extremo(ys)];
  const [w, h] = [x1 - x0, y1 - y0];
  const medio = [(x0 + x1) / 2, (y0 + y1) / 2];
  const chico = Math.min(w, h);
  const cubierto = largo / (2 * (w + h));
  if (cuatro.fuerza > 0.42 && chico > Math.max(w, h) * 0.05 && cubierto > 0.42) {
    const error = media(enEjes.map((q) => aRect([q[0] - medio[0], q[1] - medio[1]], w, h))) / (chico / 2);
    lista.push({ tipo: 'rect', c: girar(medio, cuatro.giro), w, h, ang: cuatro.giro, error: error * 1.05 + Math.max(0, 0.7 - cubierto) * 0.08, avance: Math.min(1, cubierto) });
  }
  if (Math.max(w, h) > chico * 1.35 && cuatro.fuerza > 0.3 && cubierto > 0.55) {
    // Ranura: un rectángulo cuyos extremos son medios círculos.
    const tumbada = w >= h;
    const semi = (Math.max(w, h) - chico) / 2;
    const error = media(enEjes.map((q) => {
      const [s, t] = tumbada ? [q[0] - medio[0], q[1] - medio[1]] : [q[1] - medio[1], q[0] - medio[0]];
      return Math.abs(Math.hypot(Math.max(Math.abs(s) - semi, 0), t) - chico / 2);
    })) / (chico / 2);
    const eje = girar(tumbada ? [semi, 0] : [0, semi], cuatro.giro);
    const c = girar(medio, cuatro.giro);
    lista.push({ tipo: 'ranura', c, l: Math.max(w, h), d: chico, ang: Math.atan2(eje[1], eje[0]), error: error + 0.012, avance: Math.min(1, cubierto) });
  }
  const seis = rumbo(p, 6);
  if (seis.fuerza > 0.45 && k && cubierto > 0.6) {
    const apotemas = p.map((q) => { let m = 0; for (let i = 0; i < 6; i++) { const g = seis.giro + (i + 0.5) * TAU / 6; m = Math.max(m, (q[0] - k.c[0]) * Math.cos(g) + (q[1] - k.c[1]) * Math.sin(g)); } return m; });
    const a = media(apotemas);
    lista.push({ tipo: 'hexagono', c: k.c, s: 2 * a, ang: seis.giro, error: Math.sqrt(media(apotemas.map((x) => (x - a) ** 2))) / a + 0.012, avance: Math.min(1, cubierto) });
  }
  if (libre && (cierre < largo * 0.12 || cierre < Math.max(w, h) * 0.22)) lista.push(poligonoDe(p, cuatro));
  return lista.sort((a, b) => a.error - b.error);
}

/** Contorno libre: con esquinas, un polígono de lados rectos; sin ellas, una curva suave. */
function poligonoDe(p, cuatro) {
  const lazo = p.slice(0, -1);
  const tam = Math.max(...[0, 1].map((e) => Math.max(...lazo.map((q) => q[e])) - Math.min(...lazo.map((q) => q[e]))));
  const vertices = podar(lazo, tam * 0.05);
  const apartado = media(lazo.map((q) => Math.min(...vertices.map((a, i) => aTramo(q, a, vertices[(i + 1) % vertices.length]))))) / tam;
  if (vertices.length < 3 || vertices.length > 12 || apartado > 0.016) return { tipo: 'curva', puntos: suavizar(lazo, 24), error: 0.075, avance: 1 };
  // Lados casi a escuadra (o a 45°) se ponen a escuadra: se gira cada lado y se vuelven a cortar.
  const paso = TAU / 8;
  const lados = vertices.map((a, i) => {
    const b = vertices[(i + 1) % vertices.length];
    let g = Math.atan2(b[1] - a[1], b[0] - a[0]);
    if (cuatro.fuerza > 0.35) { const cerca = cuatro.giro + Math.round((g - cuatro.giro) / paso) * paso; if (Math.abs(g - cerca) < 0.24) g = cerca; }
    return { m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], g };
  });
  const rectos = lados.map((l, i) => corte(lados[(i + lados.length - 1) % lados.length], l) ?? vertices[i]);
  const sano = rectos.every((q, i) => dist(q, vertices[i]) < tam * 0.2);
  return { tipo: 'poligono', puntos: sano ? rectos : vertices, ang: cuatro.giro, error: 0.06, avance: 1 };
}

const aTramo = (q, a, b) => {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const k = acotar(((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(a[0] + dx * k - q[0], a[1] + dy * k - q[1]);
};

function corte(a, b) {
  const det = Math.sin(b.g - a.g);
  if (Math.abs(det) < 0.25) return null;
  const k = ((b.m[0] - a.m[0]) * Math.sin(b.g) - (b.m[1] - a.m[1]) * Math.cos(b.g)) / det;
  return [a.m[0] + Math.cos(a.g) * k, a.m[1] + Math.sin(a.g) * k];
}

/** Douglas-Peucker sobre un lazo cerrado, empezando por sus dos puntos más alejados. */
function podar(lazo, tolerancia) {
  let i0 = 0; let i1 = 0; let lejos = 0;
  lazo.forEach((a, i) => lazo.forEach((b, j) => { const d = dist(a, b); if (d > lejos) { lejos = d; i0 = i; i1 = j; } }));
  const tramo = (a, b) => {
    const puntos = []; for (let i = a; i !== b; i = (i + 1) % lazo.length) puntos.push(lazo[i]);
    puntos.push(lazo[b]);
    const corta = (l) => {
      let mejor = 0; let donde = -1;
      for (let i = 1; i < l.length - 1; i++) { const d = aTramo(l[i], l[0], l.at(-1)); if (d > mejor) { mejor = d; donde = i; } }
      return mejor > tolerancia ? [...corta(l.slice(0, donde + 1)).slice(0, -1), ...corta(l.slice(donde))] : [l[0], l.at(-1)];
    };
    return corta(puntos).slice(0, -1);
  };
  const v = [...tramo(i0, i1), ...tramo(i1, i0)];
  // Los dos puntos de partida pueden caer en mitad de un lado.
  return v.filter((q, i) => v.length < 4 || aTramo(q, v[(i + v.length - 1) % v.length], v[(i + 1) % v.length]) > tolerancia * 0.6);
}

function suavizar(lazo, cuantos) {
  let p = repartir([...lazo, lazo[0]], cuantos * 3 + 1).slice(0, -1);
  for (let v = 0; v < 6; v++) p = p.map((q, i) => { const [a, b] = [p[(i + p.length - 1) % p.length], p[(i + 1) % p.length]]; return [(a[0] + 2 * q[0] + b[0]) / 4, (a[1] + 2 * q[1] + b[1]) / 4]; });
  return p.filter((_, i) => i % 3 === 0);
}

/**
 * Lee un trazo, terminado o a medias. `libre` admite contornos cualesquiera.
 * Devuelve `{ forma, otras, seguridad, avance }` o `null` si aún no se parece a nada.
 */
export function entender(puntos, { libre = false } = {}) {
  if (puntos.length < 5) return null;
  const p = repartir(puntos, 72);
  if (!p.length) return null;
  const lista = candidatos(p, { libre }).filter((c) => c.error < 0.2);
  if (!lista.length) return null;
  const formas = lista.map(({ error, avance, ...forma }) => forma);
  return { forma: formas[0], otras: formas.slice(1), seguridad: acotar(1 - lista[0].error / 0.2, 0, 1), avance: lista[0].avance ?? 1 };
}

// ---------------- Medidas que existen ----------------

/** Medida con la que uno se quedaría: una que ya se usa si cae cerca, o un número redondo. */
export function bonita(x, familiares = [], holgura = 0.1) {
  let mejor = null;
  for (const f of familiares) { const d = Math.abs(f - x) / x; if (d < holgura && (!mejor || d < mejor.d)) mejor = { d, f }; }
  if (mejor) return mejor.f;
  const paso = x < 3 ? 0.2 : x < 10 ? 0.5 : x < 30 ? 1 : x < 200 ? 5 : 10;
  const redondo = Math.round(x / paso) * paso;
  // De cinco en cinco solo si no se nota; si no, al milímetro.
  return redondear(Math.abs(redondo - x) / x < 0.05 ? redondo : Math.round(x), 2);
}

export const medidasDe = (f) => ({ circulo: ['d'], rect: ['w', 'h'], ranura: ['l', 'd'], hexagono: ['s'] }[f.tipo] ?? []);
/** Radio del círculo que rodea la forma: lo que ocupa como mucho. */
export const alcance = (f) => ({
  circulo: () => f.d / 2, rect: () => Math.hypot(f.w, f.h) / 2, ranura: () => f.l / 2, hexagono: () => f.s / Math.sqrt(3),
}[f.tipo] ?? (() => Math.max(...f.puntos.map((p) => Math.hypot(...p)))))();

/** Contorno de la forma en el plano, en sentido antihorario. */
export function contorno(f, pasos = 48) {
  const poner = (l) => l.map((p) => { const q = girar(p, f.ang ?? 0); return [q[0] + f.c[0], q[1] + f.c[1]]; });
  if (f.tipo === 'circulo') return poner(Array.from({ length: pasos }, (_, i) => [f.d / 2 * Math.cos(i * TAU / pasos), f.d / 2 * Math.sin(i * TAU / pasos)]));
  if (f.tipo === 'rect') return poner([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => [x * f.w / 2, y * f.h / 2]));
  if (f.tipo === 'hexagono') return poner(Array.from({ length: 6 }, (_, i) => [f.s / Math.sqrt(3) * Math.cos(i * TAU / 6), f.s / Math.sqrt(3) * Math.sin(i * TAU / 6)]));
  if (f.tipo === 'ranura') {
    const [r, semi, m] = [f.d / 2, (f.l - f.d) / 2, pasos / 2];
    return poner(Array.from({ length: pasos + 2 }, (_, i) => { const der = i <= m; const g = -TAU / 4 + (der ? i : i - 1) * TAU / 2 / m; return [(der ? semi : -semi) + r * Math.cos(g), r * Math.sin(g)]; }));
  }
  return f.puntos;
}

/**
 * Pone la forma donde se quería. `cara` da el centro, los bordes y lo que ya hay; `tol` son los
 * milímetros que se perdonan. Devuelve `{ forma, guias, razones }`: las guías son rectas `[a, b]`
 * que se dibujan para decir por qué ha saltado ahí.
 */
export function encajar(forma, cara, { tol = 1, familiares = {}, hechas = [] } = {}) {
  const f = { ...forma };
  const guias = []; const razones = [];
  if (f.tipo === 'linea') return { forma: f, guias, razones };
  if (f.puntos) {
    // Un contorno libre se endereza y, si tiene esquinas, se lleva a milímetros enteros.
    const g = f.ang !== undefined && Math.abs(f.ang) < 0.23 ? -f.ang : 0;
    const m = [0, 1].map((e) => media(f.puntos.map((p) => p[e])));
    f.puntos = f.puntos.map((p) => { const q = girar([p[0] - m[0], p[1] - m[1]], g); return [q[0] + m[0], q[1] + m[1]].map((x) => redondear(f.tipo === 'poligono' ? Math.round(x) : x, 2) + 0); });
    if (areaDe(f.puntos) < 0) f.puntos.reverse();
    f.ang = 0;
    return { forma: f, guias, razones: f.tipo === 'poligono' ? ['a escuadra'] : [] };
  }
  // Ángulo: a escuadra con la cara si va casi a escuadra.
  if (f.ang !== undefined) {
    const paso = f.tipo === 'hexagono' ? TAU / 12 : TAU / 8;
    const recto = Math.round(f.ang / paso) * paso;
    if (Math.abs(f.ang - recto) < 0.23) f.ang = recto;
    if (f.tipo === 'rect') { // un rectángulo girado 90° es el mismo con los lados cambiados
      const vueltas = Math.round(f.ang / (TAU / 4));
      if (vueltas % 2) [f.w, f.h] = [f.h, f.w];
      f.ang -= vueltas * TAU / 4;
    }
    f.ang = redondear(f.ang, 6) + 0;
  }
  const mismas = hechas.filter((h) => h.tipo === f.tipo);
  for (const m of medidasDe(f)) {
    const deAqui = mismas.map((h) => h[m]);
    const aqui = deAqui.find((x) => Math.abs(x - f[m]) < 0.18 * f[m]);
    f[m] = aqui ?? bonita(f[m], familiares[f.tipo === 'circulo' ? 'd' : f.tipo === 'hexagono' ? 's' : 'l'] ?? []);
    if (aqui !== undefined && !razones.includes('igual que el otro')) razones.push('igual que el otro');
  }
  if (f.tipo === 'rect' && f.w !== f.h && Math.abs(f.w - f.h) < 0.12 * Math.max(f.w, f.h)) { f.w = f.h = Math.max(f.w, f.h); razones.push('cuadrado'); }
  if (f.tipo === 'ranura' && f.l <= f.d) f.l = redondear(f.d * 1.5, 2);

  const semi = [cara.ancho / 2, cara.alto / 2];
  const centros = [...hechas.map((h) => h.c), ...cara.circulos.map((k) => k.c)];
  const encima = centros.find((c) => dist(c, f.c) < tol * 1.2);
  if (encima) { f.c = [...encima]; razones.push('mismo centro'); return { forma: f, guias, razones }; }
  const c = [...f.c];
  const fijo = [null, null];
  for (const e of [0, 1]) {
    const opciones = [[0, 'centrado', 1.25]];
    for (const o of centros) {
      opciones.push([o[e], 'alineado', 1]);
      if (Math.abs(o[e]) > tol) opciones.push([-o[e], 'simétrico', 1]);
      // Mismo margen al borde que otro, aunque sea en el otro eje.
      const m = semi[1 - e] - Math.abs(o[1 - e]);
      if (m > 0 && m < semi[e]) opciones.push([Math.sign(c[e] || 1) * (semi[e] - m), 'mismo margen', 0.8]);
    }
    let mejor = null;
    for (const [valor, razon, peso] of opciones) { const d = Math.abs(valor - c[e]) / peso; if (d < tol && (!mejor || d < mejor.d)) mejor = { d, valor, razon }; }
    if (mejor) { fijo[e] = mejor; c[e] = mejor.valor; }
  }
  const borde = (e) => semi[e] - Math.abs(c[e]);
  if (cara.suelo) for (const e of [0, 1]) { if (!fijo[e]) c[e] = pasoFino(c[e]); } else if (!cara.redonda) {
    // En una esquina, a la misma distancia de los dos lados.
    if (!fijo[0] && !fijo[1] && borde(0) > 0 && borde(1) > 0 && Math.abs(borde(0) - borde(1)) < tol * 1.6) {
      const m = bonita((borde(0) + borde(1)) / 2, [], 0);
      for (const e of [0, 1]) { c[e] = Math.sign(c[e]) * (semi[e] - m); fijo[e] = { razon: 'misma distancia a los dos bordes' }; }
    } else for (const e of [0, 1]) if (!fijo[e]) c[e] = Math.sign(c[e] || 1) * (semi[e] - pasoFino(borde(e)));
  } else for (const e of [0, 1]) if (!fijo[e]) c[e] = pasoFino(c[e]);
  f.c = c.map((x) => redondear(x, 3) + 0);
  if (fijo[0]?.razon === 'centrado' && fijo[1]?.razon === 'centrado') razones.push('en el centro');
  else for (const e of [0, 1]) if (fijo[e] && !razones.includes(fijo[e].razon)) razones.push(fijo[e].razon);
  if (fijo[0]) guias.push([[c[0], -semi[1]], [c[0], semi[1]]]);
  if (fijo[1]) guias.push([[-semi[0], c[1]], [semi[0], c[1]]]);
  return { forma: f, guias, razones };
}
const pasoFino = (x) => Math.round(x * 2) / 2;
