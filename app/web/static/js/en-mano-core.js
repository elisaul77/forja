// Forja — en la mano (ADR 0057), la parte pura: dónde cae cada pétalo de la rueda, cuándo una bandeja
// se queda a media altura y qué trozo de la escena se ve cuando algo tapa la pantalla. Sin DOM ni red.

/** Un teléfono, de pie o tumbado. */
export const EN_MANO = "(max-width: 760px), (max-height: 520px) and (pointer: coarse)";
export const esMano = () => globalThis.matchMedia?.(EN_MANO)?.matches === true;

/** Lo que tapan la cabecera, la barra y las bandejas, en px. Lo leen quienes ponen cosas sobre la pieza. */
export const tapado = { arriba: 0, derecha: 0, abajo: 0, izquierda: 0 };

// ---------------- La rueda ----------------
/** Siempre en el mismo sitio: así el pulgar se las aprende. */
export const PETALOS = {
  banco: [
    { id: "crear-esbozar", texto: "Esbozar", icono: "stroke" },
    { id: "crear-ysi", texto: "¿Y si…?", icono: "spark" },
    { id: "insp-prueba", texto: "Poner a prueba", icono: "force" },
    { id: "ens-vida", texto: "Dar vida", icono: "gears" },
    { id: "imp-simular", texto: "Simular impresión", icono: "layers" },
    { id: "vista-espacio", texto: "En mi mesa", icono: "phone" },
    { id: "vista-repeticion", texto: "Viajar en el tiempo", icono: "history" },
  ],
  almacen: [
    { id: "vista-abrir", texto: "Abrir archivo", icono: "folder" },
    { id: "crear-nueva", texto: "Dibujar", icono: "stroke" },
    { id: "crear-pedir", texto: "Pedir un diseño", icono: "claude" },
    { id: "vista-perfil", texto: "Impresora", icono: "printer" },
    { id: "acceso", texto: "Acceso", icono: "props" },
  ],
};
const DESDE = 164; const HASTA = 16; // grados, de izquierda a derecha por arriba
/** Más alta que ancha: así cabe el nombre de cada pétalo sin pisar al de al lado. */
export const ESBELTA = 1.42;
const CIEGO = 40;                    // tan cerca del botón no se elige nada

export const anguloDe = (i, n) => (n === 1 ? 90 : DESDE + (HASTA - DESDE) * i / (n - 1));
/** Posición de un pétalo respecto del botón. `y` crece hacia abajo, como en la pantalla. */
export function posicionDe(i, n, radio) {
  const a = anguloDe(i, n) * Math.PI / 180;
  return { x: Math.cos(a) * radio, y: -Math.sin(a) * radio * ESBELTA };
}
/** Qué hay bajo el dedo: un pétalo, «todas» (más allá de la rueda, hacia arriba) o nada. */
export function bajoElDedo(dx, dy, n, radio) {
  if (Math.hypot(dx, dy) < CIEGO || dy > CIEGO) return null;
  if (-dy > radio * ESBELTA + 46) return "todas";
  const alto = -dy / ESBELTA;
  if (Math.hypot(dx, alto) > radio + 74) return null;
  const a = Math.atan2(Math.max(0, alto), dx) * 180 / Math.PI;
  const paso = n > 1 ? (DESDE - HASTA) / (n - 1) : 180;
  const i = Math.round((DESDE - a) / paso);
  return Math.min(n - 1, Math.max(0, i));
}

// ---------------- Bandejas ----------------
/** Las alturas en que se queda una bandeja en una pantalla de `alto` px. */
export const alturas = (alto, media = 0.5) => ({ media: Math.round(alto * media), alta: Math.round(alto - 44) });
/** Al soltarla: `alto` que tiene, `v` px/ms (hacia abajo, positiva). Devuelve "alta", "media" o null (se cierra). */
export function dondeQueda(actual, v, { media, alta }) {
  if (v > 0.55) return actual > media * 1.12 ? "media" : null;
  if (v < -0.55) return actual < media * 0.9 ? "media" : "alta";
  if (actual < media * 0.62) return null;
  return actual < (media + alta) / 2 ? "media" : "alta";
}

// ---------------- El hueco que queda para la pieza ----------------
/**
 * La cámara sigue mirando a la pieza; lo que cambia es qué trozo de su imagen se pinta. Así la pieza se
 * centra en lo que queda libre, y solo se aleja si no cabe. Para `camera.setViewOffset(W, H, x, y, w, h)`.
 */
export function encuadreLibre(W, H, { arriba = 0, derecha = 0, abajo = 0, izquierda = 0 } = {}) {
  if (!(W > 0 && H > 0) || !(arriba || derecha || abajo || izquierda)) return null;
  const ancho = Math.max(40, W - izquierda - derecha); const alto = Math.max(40, H - arriba - abajo);
  const ocupa = Math.min(W, H) * 0.84; // lo que mide en pantalla una pieza encuadrada
  const k = Math.min(3, Math.max(1, ocupa / alto, ocupa / ancho));
  const cx = izquierda + ancho / 2; const cy = arriba + alto / 2;
  return { x: W / 2 - cx * k, y: H / 2 - cy * k, w: W * k, h: H * k };
}

/** A pantalla completa los datos van abajo y en un teléfono ocupan un tercio: la escena sube esa mitad. */
export function asomo(contenedor, h, base) {
  if (!esMano()) return base * h;
  const pie = contenedor.querySelector(".fj-vitrina > .fj-impresion__pie")?.offsetHeight ?? 0;
  return Math.max(base, Math.min(0.3, (pie + 20) / 2 / h)) * h;
}

// ---------------- Todas las herramientas ----------------
/** En un teléfono no hay OrcaSlicer, ni ratón del que soltar una herramienta, ni ventana que agrandar. */
const SIN_SITIO = new Set(["imp-abrir-orca", "vista-enfoque", "inspec-seleccionar", "inspec-cancelar", "vista-documentos"]);
/** En una ficha cabe poco: lo que en la cinta explica el tooltip, aquí sobra. */
export const CORTOS = {
  "crear-nueva": "Pieza nueva", "crear-traer": "Escanear algo", "crear-para-esta": "Algo para esta pieza", "crear-hablar": "Hablar con él",
  "crear-adivinar": "Ideas solas", "ens-pose": "Mover a mano", "ens-reproducir": "Animar", "ens-comprobar": "¿Choca?", "insp-resistencia": "¿Aguanta?",
  "imp-probeta": "Probeta", "claude-cambio-seleccion": "Pedir cambio", "vista-perfil": "Impresora", "solido-apoyar": "Apoyar en la cama",
};
const APARTADOS = [
  ["Crear", (a) => a.grupo === "Crear" || a.grupo === "Ideas" || a.id === "vista-abrir"],
  ["Comprobar", (a) => a.grupo === "Resistencia" || a.grupo === "Medir" || a.grupo === "Análisis" || a.pestana === "ensamble"],
  ["Imprimir y sacar", (a) => a.pestana === "imprimir" || a.grupo === "Salida" || a.pestana === "planos" || a.id === "vista-perfil"],
  ["Medidas y versiones", (a) => a.grupo === "Diseño" || a.grupo === "Historia" || a.grupo === "Versión" || a.grupo === "Comparar"],
  ["Cambiar una pieza", (a) => a.pestana === "solido" || a.pestana === "croquis"],
  ["Marcar y pedir", (a) => a.pestana === "claude" || a.grupo === "Anotar"],
];
/** `[{ nombre, acciones }]` con lo que se puede hacer hoy desde un teléfono. Lo de mirar va en «Ver». */
export function apartados(acciones) {
  const quedan = acciones.filter((a) => a.estado !== "proximamente" && !SIN_SITIO.has(a.id));
  const puestas = new Set();
  return APARTADOS.map(([nombre, es]) => {
    const suyas = quedan.filter((a) => !puestas.has(a.id) && es(a));
    for (const a of suyas) puestas.add(a.id);
    return { nombre, acciones: suyas };
  }).filter((g) => g.acciones.length);
}
/** Lo que va en «Ver»: cómo se mira, sin cambiar nada. */
export const VISTAS = [
  ["vista-isometrica", "3D"], ["vista-frontal", "Frente"], ["vista-superior", "Arriba"], ["vista-derecha", "Derecha"],
  ["vista-ajustar", "Encuadrar"], ["vista-posterior", "Detrás"], ["vista-inferior", "Abajo"], ["vista-izquierda", "Izquierda"],
];
export const MODOS = [
  ["vista-plano-corte", "Cortar"], ["ens-explosionada", "Separar"], ["vista-rayos-x", "Rayos X"], ["vista-alambre", "Alambre"],
  ["vista-aristas", "Aristas"], ["vista-rejilla", "Rejilla"], ["vista-ejes", "Ejes"], ["vista-ortografica", "Sin perspectiva"],
];
export const DE_MIRAR = [
  ["vista-vitrina", "Vitrina"], ["vista-mirar-cara", "Cara de frente"], ["vista-aislar", "Solo esta"], ["vista-ocultar", "Ocultarla"],
  ["vista-mostrar-todo", "Mostrar todo"], ["vista-colores", "Colores"], ["vista-materiales", "Materiales"], ["vista-restaurar", "Vista inicial"],
];
/** Por dónde entra el corte: hacia dónde mira lo que se quita. */
export const CORTES = [["Por arriba", [0, 0, 1]], ["Por delante", [0, -1, 0]], ["De lado", [1, 0, 0]]];
