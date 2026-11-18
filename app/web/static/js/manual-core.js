// Forja — manual de montaje: lógica pura (sin DOM ni three), probada en
// tests/web/manual-core.test.mjs.
//
// Una pieza aquí es `{ nombre, min: [x, y, z], max: [x, y, z], volumen }`
// (milímetros, Z arriba). Una articulación es la del ensamble de Forja:
// `{ id, tipo: fijo|giro|deslizamiento, padre, hijo, limites }`.

const RE_TORNILLERIA = /(tornillo|tuerca|perno|arandela|pasador|prisionero|remache|esp[aá]rrago|inserto|\bm\d{1,2}\b|\bm\d{1,2}x\d+)/i;

/** ¿El nombre de la pieza es de ferretería (no se imprime, se compra)? */
export function esTornilleria(nombre) {
  return RE_TORNILLERIA.test(String(nombre ?? "").replace(/_/g, " "));
}

const centro = (p) => [0, 1, 2].map((i) => (p.min[i] + p.max[i]) / 2);
const lados = (p) => [0, 1, 2].map((i) => p.max[i] - p.min[i]);

/** Firma de forma: lados ordenados y volumen, redondeados; iguales => misma pieza repetida. */
export function firmaDeForma(pieza) {
  const l = lados(pieza).sort((a, b) => a - b).map((v) => v.toFixed(1));
  return `${l.join("x")}|${Number.isFinite(pieza.volumen) ? pieza.volumen.toPrecision(3) : "?"}`;
}

/** Agrupa piezas repetidas: `[{ firma, nombres: [...], pieza (la primera) }]`, en orden de aparición. */
export function agruparIguales(piezas) {
  const grupos = new Map();
  for (const pieza of piezas) {
    const firma = firmaDeForma(pieza);
    if (!grupos.has(firma)) grupos.set(firma, { firma, nombres: [], pieza });
    grupos.get(firma).nombres.push(pieza.nombre);
  }
  return [...grupos.values()];
}

/** De las ya colocadas, la que queda justo debajo (solape en planta) o, si no, la más cercana. */
function apoyoDe(pieza, colocadas) {
  let mejor = null;
  let mejorHueco = Infinity;
  for (const otra of colocadas) {
    const solapa = otra.min[0] < pieza.max[0] && otra.max[0] > pieza.min[0] &&
      otra.min[1] < pieza.max[1] && otra.max[1] > pieza.min[1];
    const hueco = Math.abs(pieza.min[2] - otra.max[2]);
    if (solapa && hueco < mejorHueco) { mejor = otra; mejorHueco = hueco; }
  }
  if (mejor) return mejor.nombre;
  const c = centro(pieza);
  let distancia = Infinity;
  for (const otra of colocadas) {
    const o = centro(otra);
    const d = Math.hypot(c[0] - o[0], c[1] - o[1], c[2] - o[2]);
    if (d < distancia) { distancia = d; mejor = otra; }
  }
  return mejor ? mejor.nombre : null;
}

const deAbajoArriba = (a, b) => (a.min[2] - b.min[2]) || ((b.volumen ?? 0) - (a.volumen ?? 0)) || a.nombre.localeCompare(b.nombre);

/**
 * Orden de montaje. Con articulaciones: se parte de la pieza base (la que no
 * es hija de nadie; a igualdad, la de más volumen) y se recorre el árbol a lo
 * ancho. Lo que no cuelga de ninguna unión se coloca de abajo arriba. La
 * tornillería va siempre al final. Devuelve `[{ pieza, sobre, union }]`.
 */
export function ordenDeMontaje(piezas, articulaciones = []) {
  const porNombre = new Map(piezas.map((p) => [p.nombre, p]));
  const uniones = (Array.isArray(articulaciones) ? articulaciones : [])
    .filter((u) => u && porNombre.has(u.padre) && porNombre.has(u.hijo) && u.padre !== u.hijo);
  const pasos = [];
  const colocadas = [];
  const hechas = new Set();
  const colocar = (pieza, sobre, union) => {
    hechas.add(pieza.nombre);
    colocadas.push(pieza);
    pasos.push({ pieza: pieza.nombre, sobre, union });
  };

  if (uniones.length) {
    const hijas = new Set(uniones.map((u) => u.hijo));
    const raices = [...new Set(uniones.map((u) => u.padre))].filter((n) => !hijas.has(n))
      .map((n) => porNombre.get(n)).sort((a, b) => (b.volumen ?? 0) - (a.volumen ?? 0));
    // Un ciclo sin raíz clara: se empieza por el padre de la primera unión.
    const inicio = raices.length ? raices : [porNombre.get(uniones[0].padre)];
    for (const raiz of inicio) {
      if (hechas.has(raiz.nombre)) continue;
      colocar(raiz, colocadas.length ? apoyoDe(raiz, colocadas) : null, null);
      const cola = [raiz.nombre];
      while (cola.length) {
        const actual = cola.shift();
        for (const union of uniones) {
          if (union.padre !== actual || hechas.has(union.hijo)) continue;
          colocar(porNombre.get(union.hijo), actual, union);
          cola.push(union.hijo);
        }
      }
    }
  }

  const resto = piezas.filter((p) => !hechas.has(p.nombre));
  const impresas = resto.filter((p) => !esTornilleria(p.nombre)).sort(deAbajoArriba);
  const ferreteria = resto.filter((p) => esTornilleria(p.nombre)).sort(deAbajoArriba);
  for (const pieza of [...impresas, ...ferreteria]) {
    colocar(pieza, colocadas.length ? apoyoDe(pieza, colocadas) : null, null);
  }
  return pasos;
}

/**
 * Junta pasos consecutivos de piezas idénticas sin unión propia («coloca las 4 patas»): `[{ piezas: [...], sobre, union }]`.
 */
export function agruparPasos(pasos, piezas) {
  const firma = new Map(piezas.map((p) => [p.nombre, firmaDeForma(p)]));
  const grupos = [];
  for (const paso of pasos) {
    const ultimo = grupos[grupos.length - 1];
    // Piezas idénticas seguidas van en un solo paso aunque cada una apoye en
    // una vecina distinta (las cuatro patas de una mesa).
    if (ultimo && !paso.union && !ultimo.union && firma.get(ultimo.piezas[0]) === firma.get(paso.pieza)) {
      ultimo.piezas.push(paso.pieza);
    } else {
      grupos.push({ piezas: [paso.pieza], sobre: paso.sobre, union: paso.union });
    }
  }
  return grupos;
}

/**
 * Dirección (eje unitario con signo) por la que la pieza llega a su sitio:
 * el eje dominante entre el centro de lo ya montado y el de la pieza. Sin
 * nada montado, o centros coincidentes, baja desde arriba.
 */
export function direccionDeEntrada(pieza, montado) {
  if (!montado) return [0, 0, 1];
  const c = centro(pieza);
  const m = centro(montado);
  const d = [c[0] - m[0], c[1] - m[1], c[2] - m[2]];
  // Normalizado por el tamaño de lo montado: una pieza encima de una base
  // ancha entra en vertical aunque su centro esté desplazado en planta.
  const l = lados(montado).map((v) => Math.max(v, 1e-6));
  const peso = d.map((v, i) => Math.abs(v) / l[i]);
  const eje = peso.indexOf(Math.max(...peso));
  if (peso[eje] < 1e-6) return [0, 0, 1];
  const direccion = [0, 0, 0];
  direccion[eje] = Math.sign(d[eje]);
  return direccion;
}

/** Densidades orientativas (g/cm³) por familia de filamento. */
export const DENSIDADES = { PLA: 1.24, PETG: 1.27, ABS: 1.04, ASA: 1.07, TPU: 1.21, PA: 1.14, NYLON: 1.14, PC: 1.2 };

/** Familia de filamento reconocida en un texto libre («PETG negro» -> «PETG»); PLA por defecto. */
export function familiaDeMaterial(texto) {
  const t = String(texto ?? "").toUpperCase();
  return Object.keys(DENSIDADES).find((k) => t.includes(k)) ?? "PLA";
}

/** Peso de la pieza maciza en gramos (cota superior: el relleno real lo baja). */
export function pesoMacizo(volumenMm3, material) {
  if (!Number.isFinite(volumenMm3) || volumenMm3 <= 0) return null;
  return (volumenMm3 / 1000) * DENSIDADES[familiaDeMaterial(material)];
}

const TIPOS_UNION = {
  fijo: "queda fija",
  giro: "gira sobre su eje",
  deslizamiento: "desliza a lo largo de su guía",
};

const lista = (nombres) => (nombres.length <= 1 ? nombres.join("")
  : `${nombres.slice(0, -1).join(", ")} y ${nombres[nombres.length - 1]}`);

const numero_ = (v) => String(v).replace("-", "−").replace(".", ",");

/** Frase del paso para el instructivo. */
export function textoPaso(grupo, numero) {
  const varias = grupo.piezas.length > 1;
  const que = varias ? `las ${grupo.piezas.length} piezas ${lista(grupo.piezas)}` : `la pieza ${grupo.piezas[0]}`;
  if (grupo.sobre === null) return `Empieza por ${que}: ${varias ? "son" : "es"} la base del montaje.`;
  const ferreteria = grupo.piezas.every(esTornilleria);
  let frase = `${ferreteria ? "Coloca y aprieta" : "Coloca"} ${que} en ${grupo.sobre}.`;
  if (grupo.union) {
    const como = TIPOS_UNION[grupo.union.tipo] ?? "queda unida";
    const lim = Array.isArray(grupo.union.limites) && grupo.union.limites.length === 2 && grupo.union.tipo !== "fijo"
      ? ` (de ${numero_(grupo.union.limites[0])} a ${numero_(grupo.union.limites[1])}${grupo.union.tipo === "giro" ? "°" : " mm"})` : "";
    frase += ` Una vez puesta, ${como}${lim}.`;
  }
  return frase;
}

/** «120 × 80 × 35,5 mm» con los lados de mayor a menor. */
export function medidas(pieza) {
  return `${lados(pieza).sort((a, b) => b - a)
    .map((v) => (v >= 100 ? String(Math.round(v)) : v.toFixed(1).replace(/\.0$/, "")).replace(".", ","))
    .join(" × ")} mm`;
}
