// Forja — costumbres (ADR 0052): qué medidas usa esta persona y qué hace después de qué. Se
// cuenta en este navegador y no sale de él. La parte pura se prueba en
// tests/web/adivino-core.test.mjs.
const CLAVE = 'forja-costumbres';
const MAX_MEDIDAS = 24;

export const vacias = () => ({ v: 1, pasos: {}, medidas: {}, vistos: [] });

/** Anota una propuesta aceptada o rechazada después de `antes`. */
export function anotar(h, antes, id, si) {
  const paso = ((h.pasos[antes] ??= {})[id] ??= [0, 0]);
  paso[si ? 0 : 1] += 1;
  if (paso[0] + paso[1] > 60) h.pasos[antes][id] = paso.map((n) => Math.round(n / 2)); // lo viejo pesa menos
  return h;
}

/** Cuánto sube o baja una propuesta: aceptar sube rápido y rechazar baja despacio. */
export function peso(h, antes, id) {
  const [si, no] = h.pasos[antes]?.[id] ?? [0, 0];
  return Math.max(0.35, 1 + 0.35 * Math.log2(1 + si) - 0.12 * Math.log2(1 + no));
}

export function usar(h, clase, medida) {
  if (!(medida > 0)) return h;
  const m = (h.medidas[clase] ??= {});
  const k = String(Math.round(medida * 100) / 100);
  m[k] = (m[k] ?? 0) + 1;
  const claves = Object.keys(m);
  if (claves.length > MAX_MEDIDAS) delete m[claves.reduce((a, b) => (m[b] < m[a] ? b : a))];
  return h;
}

export const familiares = (h, clase) => Object.entries(h.medidas[clase] ?? {}).sort((a, b) => b[1] - a[1]).map(([k]) => Number(k));

/** Aprende de los cambios ya aplicados en un documento (sus manifiestos de candidatos). */
export function aprenderDe(h, candidatos) {
  for (const c of candidatos) {
    if (c.manifest_state !== 'applied' || h.vistos.includes(c.id)) continue;
    h.vistos.push(c.id);
    for (const op of c.operations ?? []) if (['subtract', 'union'].includes(op.kind) && op.primitive === 'cylinder') usar(h, 'd', op.size[0]);
  }
  h.vistos = h.vistos.slice(-400);
  return h;
}

export class Costumbres {
  constructor(almacen = globalThis.localStorage) {
    this.almacen = almacen;
    try { const h = JSON.parse(almacen.getItem(CLAVE)); this.h = h?.v === 1 ? h : vacias(); } catch { this.h = vacias(); }
  }

  /** Enciende o apaga las propuestas; devuelve cómo quedan. */
  alternar() { this.h.apagado = !this.h.apagado; this.guardar(); return !this.h.apagado; }

  guardar() { try { this.almacen.setItem(CLAVE, JSON.stringify(this.h)); } catch { /* sin sitio o en privado: se olvida al cerrar */ } }
  anotar(antes, id, si) { anotar(this.h, antes, id, si); this.guardar(); }
  usar(clase, medida) { usar(this.h, clase, medida); this.guardar(); }
  peso(antes, id) { return peso(this.h, antes, id); }
  familiares() { return Object.fromEntries(['d', 's', 'l'].map((c) => [c, familiares(this.h, c)])); }
  aprenderDe(candidatos) { aprenderDe(this.h, candidatos); this.guardar(); }
}

/** Las de esta persona: una sola libreta para toda la aplicación. */
export const costumbres = new Costumbres();
