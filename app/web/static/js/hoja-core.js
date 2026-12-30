// Forja — la hoja en blanco (ADR 0052), parte pura: en qué cuerpos puede convertirse un contorno
// dibujado en el suelo, y el script de build123d que los hace. El script lleva PARAMETROS, así que
// la pieza nace con sus deslizadores. Sin DOM, red ni three.js: tests/web/hoja-core.test.mjs.
import { bonita, medidasDe, redondear } from "./trazo-core.js?v=20261208";

const acotar = (x, a, b) => Math.min(b, Math.max(a, x));

/** Lado corto de la forma: de él salen las alturas que se proponen. */
export function tamano(f) {
  if (f.puntos) return Math.min(...[0, 1].map((e) => Math.max(...f.puntos.map((p) => p[e])) - Math.min(...f.puntos.map((p) => p[e]))));
  return { circulo: f.d, rect: Math.min(f.w, f.h), ranura: f.d, hexagono: f.s }[f.tipo];
}

/** ¿Se puede inclinar o torcer sin que se cruce consigo misma? */
const sencilla = (f) => !f.puntos;

/**
 * Cuerpos posibles, de más a menos probable: `{ id, texto, alto, pared?, taper?, giro?, tope }`.
 * `que(id)` multiplica según la costumbre.
 */
export function cuerpos(forma, que = () => 1) {
  const s = tamano(forma);
  const plana = forma.tipo === 'poligono' || forma.tipo === 'ranura';
  const pared = s > 60 ? 2.4 : s > 16 ? 2 : 1.2;
  const lista = [
    { id: 'placa', texto: 'Placa', alto: s > 80 ? 5 : s > 25 ? 4 : 3, peso: plana ? 1.1 : 1 },
    { id: 'caja', texto: forma.tipo === 'circulo' ? 'Vaso' : 'Caja abierta', alto: bonita(acotar(s * (forma.tipo === 'circulo' ? 1.1 : 0.5), 6, 120)), pared, peso: forma.tipo === 'rect' ? 0.95 : 0.85 },
    { id: 'bloque', texto: forma.tipo === 'circulo' ? 'Cilindro' : 'Bloque', alto: bonita(acotar(s * 0.7, 5, 200)), peso: 0.8 },
    { id: 'marco', texto: forma.tipo === 'circulo' ? 'Anillo' : 'Marco', alto: s > 40 ? 6 : 4, pared: Math.max(pared, bonita(s * 0.1)), peso: 0.6 },
  ];
  if (sencilla(forma)) lista.push({ id: 'conico', texto: forma.tipo === 'circulo' ? 'Cono cortado' : 'Pirámide cortada', alto: bonita(acotar(s * 0.6, 5, 150)), taper: 10, peso: 0.5 });
  if (forma.tipo === 'circulo') lista.push({ id: 'cupula', texto: 'Media esfera', alto: redondear(s / 2, 2), fijo: true, peso: 0.55 });
  else if (forma.tipo !== 'ranura') lista.push({ id: 'torcido', texto: 'Jarrón torcido', alto: bonita(acotar(s * 1.6, 20, 200)), pared, giro: 45, peso: forma.tipo === 'hexagono' || forma.tipo === 'curva' ? 0.9 : 0.55 });
  return lista.filter((c) => !(c.pared && c.pared * 2.6 > s)).map((c) => ({ ...c, peso: c.peso * que(c.id) })).sort((a, b) => b.peso - a.peso);
}

/** La forma, metida `m` milímetros hacia dentro (la pared de una caja, la cima de un cono). */
export function reducir(f, m) {
  if (!m) return f;
  if (!f.puntos) return { ...f, ...Object.fromEntries(medidasDe(f).map((k) => [k, Math.max(0.05, f[k] - 2 * m)])) };
  const l = f.puntos;
  const puntos = l.map((p, i) => {
    const a = l[(i + l.length - 1) % l.length]; const b = l[(i + 1) % l.length];
    if (f.tipo === 'curva') { const [tx, ty] = [b[0] - a[0], b[1] - a[1]]; const k = Math.hypot(tx, ty) || 1; return [p[0] - ty / k * m, p[1] + tx / k * m]; }
    // Esquina: el corte de los dos lados ya metidos.
    const n1 = normal(a, p); const n2 = normal(p, b);
    const k = m / Math.max(0.15, 1 + n1[0] * n2[0] + n1[1] * n2[1]);
    return [p[0] + (n1[0] + n2[0]) * k, p[1] + (n1[1] + n2[1]) * k];
  });
  return { ...f, puntos };
}
const normal = (a, b) => { const [x, y] = [b[0] - a[0], b[1] - a[1]]; const l = Math.hypot(x, y) || 1; return [-y / l, x / l]; };

const n = (x) => String(redondear(x, 3));
const parametro = (nombre, valor, min, max, paso, desc, unidad = 'mm') => `    "${nombre}": {"valor": ${n(valor)}, "min": ${n(min)}, "max": ${n(max)}, "paso": ${n(paso)}, "unidad": "${unidad}", "desc": "${desc}"},`;

const PERFIL = {
  circulo: { campos: { d: ['diametro', 'Diámetro'] }, py: (m) => `Circle(p["diametro"] / 2 - ${m})` },
  rect: { campos: { w: ['largo', 'Largo'], h: ['ancho', 'Ancho'] }, py: (m) => `rectangulo(p["largo"] - 2 * ${m}, p["ancho"] - 2 * ${m}, p["esquinas"] - ${m})` },
  ranura: { campos: { l: ['largo', 'Largo de punta a punta'], d: ['ancho', 'Ancho'] }, py: (m) => `SlotOverall(p["largo"] - 2 * ${m}, p["ancho"] - 2 * ${m})` },
  hexagono: { campos: { s: ['entre_caras', 'Distancia entre caras'] }, py: (m) => `RegularPolygon(radius=p["entre_caras"] / 2 - ${m}, side_count=6, major_radius=False)` },
  poligono: { campos: {}, py: (m) => (m === '0' ? 'contorno()' : `offset(contorno(), amount=-${m}, kind=Kind.INTERSECTION)`) },
  curva: { campos: {}, py: (m) => (m === '0' ? 'curva(PUNTOS)' : `curva(hacia_dentro(PUNTOS, ${m}))`) },
};

/** Script de build123d para esa forma y ese cuerpo, y el nombre del documento. */
export function scriptDe(forma, cuerpo) {
  const { campos, py } = PERFIL[forma.tipo];
  const lineas = [];
  for (const m of medidasDe(forma)) { const [nombre, desc] = campos[m]; const v = forma[m]; lineas.push(parametro(nombre, v, Math.max(1, v * 0.25), v * 4, v < 10 ? 0.1 : 0.5, desc)); }
  const liso = cuerpo.id === 'cupula';
  if (!liso) lineas.push(parametro('alto', cuerpo.alto, 0.4, Math.max(cuerpo.alto * 5, 50), cuerpo.alto < 10 ? 0.1 : 0.5, 'Alto'));
  if (forma.tipo === 'rect') lineas.push(parametro('esquinas', cuerpo.esquinas ?? 0, 0, Math.min(forma.w, forma.h) / 2 - 0.1, 0.5, 'Radio de las esquinas'));
  if (cuerpo.pared) lineas.push(parametro('pared', cuerpo.pared, 0.4, tamano(forma) / 2.6, 0.1, 'Grueso de la pared'));
  if (cuerpo.id === 'caja' || cuerpo.id === 'torcido') lineas.push(parametro('fondo', cuerpo.pared, 0.4, Math.max(cuerpo.alto / 2, cuerpo.pared), 0.1, 'Grueso del fondo'));
  if (cuerpo.taper) lineas.push(parametro('inclinacion', cuerpo.taper, 0, 30, 1, 'Cuánto se cierra hacia arriba', 'grados'));
  if (cuerpo.giro) lineas.push(parametro('giro', cuerpo.giro, -180, 180, 5, 'Cuánto se retuerce', 'grados'));

  const ayudas = [];
  if (forma.tipo === 'rect') ayudas.push(`def rectangulo(largo, ancho, esquinas):
    radio = min(esquinas, largo / 2 - 0.01, ancho / 2 - 0.01)
    return RectangleRounded(largo, ancho, radio) if radio > 0.05 else Rectangle(largo, ancho)`);
  if (forma.puntos) ayudas.push(`PUNTOS = [${forma.puntos.map(([x, y]) => `(${n(x)}, ${n(y)})`).join(', ')}]`);
  if (forma.tipo === 'poligono') ayudas.push('def contorno():\n    return Polygon(*PUNTOS, align=None)');
  if (forma.tipo === 'curva') ayudas.push(`def curva(puntos):
    return make_face(Spline(*puntos, periodic=True))


def hacia_dentro(puntos, cuanto):
    salida = []
    for i, (x, y) in enumerate(puntos):
        (ax, ay), (bx, by) = puntos[i - 1], puntos[(i + 1) % len(puntos)]
        tx, ty = bx - ax, by - ay
        largo = (tx * tx + ty * ty) ** 0.5
        salida.append((x - ty / largo * cuanto, y + tx / largo * cuanto))
    return salida`);
  const [fuera, dentro] = [py('0').replaceAll(' - 2 * 0', '').replaceAll(' - 0', ''), py('p["pared"]')];
  const hacer = {
    placa: `resultado = extrude(${fuera}, p["alto"])`,
    bloque: `resultado = extrude(${fuera}, p["alto"])`,
    caja: `fuera = extrude(${fuera}, p["alto"])\nhueco = extrude(${dentro}, p["alto"])\nresultado = fuera - Pos(0, 0, p["fondo"]) * hueco`,
    marco: `resultado = extrude(${fuera}, p["alto"]) - Pos(0, 0, -1) * extrude(${dentro}, p["alto"] + 2)`,
    conico: `resultado = extrude(${fuera}, p["alto"], taper=p["inclinacion"])`,
    cupula: `radio = p["diametro"] / 2\nresultado = Sphere(radio) & Pos(0, 0, radio) * Box(4 * radio, 4 * radio, 2 * radio)`,
    torcido: `def torre(perfil, desde, hasta):
    # El mismo perfil a varias alturas, cada vez un poco más girado.
    alturas = [desde + (hasta - desde) * i / 6 for i in range(7)]
    return loft([Pos(0, 0, z) * Rot(0, 0, p["giro"] * z / p["alto"]) * perfil for z in alturas])


resultado = torre(${fuera}, 0, p["alto"]) - torre(${dentro}, p["fondo"], p["alto"] + 0.5)`,
  }[cuerpo.id];
  return {
    nombre: cuerpo.texto,
    codigo: `# Nació de un trazo a mano en Forja: ${cuerpo.texto.toLocaleLowerCase('es')}.
from build123d import *

PARAMETROS = {
${lineas.join('\n')}
}
p = {nombre: PARAMS[nombre] for nombre in PARAMETROS}
${ayudas.length ? `\n\n${ayudas.join('\n\n\n')}\n\n` : ''}
${hacer}
`,
  };
}

/** Texto de la medida del cuerpo: «80 × 50 × 4». */
export function conAltura(cuerpo, alto) { return cuerpo.fijo ? cuerpo : { ...cuerpo, alto: redondear(Math.max(0.6, alto), 2) }; }
