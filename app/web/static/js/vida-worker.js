// Forja — dar vida a un conjunto (ADR 0051): el mundo, fuera del hilo que dibuja. Reparte la
// preparación entre ayudantes, entiende las uniones y avanza un paso por cada imagen que se pide.
import { cajasCerca, partes, revivir } from "./vida-malla.js?v=20261208";
import { Mundo, conDeclaradas, entender, revisar } from "./vida-core.js?v=20261208";
import { Articulado, articulable, enlazar, revisarArticulado } from "./vida-articulado.js?v=20261208";

const TOPE_PIEZAS = 260;
let mundo; let piezas; let declaradas = []; let plan = null;
let crear; // monta el mundo de nuevo, con cada pieza en su sitio
let pasos = 14;

/** Unos cuantos ayudantes con una cola: cada encargo va al primero que queda libre o, si se dice, a uno concreto. */
class Cuadrilla {
  constructor(n) {
    this.colas = []; this.comun = []; this.esperan = new Map(); this.turno = 0;
    this.gente = Array.from({ length: n }, (_, i) => {
      const w = new Worker(new URL("./vida-obrero.js?v=20261208", import.meta.url), { type: "module" });
      w.onmessage = ({ data }) => { const { ok } = this.esperan.get(data.turno); this.esperan.delete(data.turno); ok({ ...data, quien: i }); this._sigue(i); };
      w.onerror = (e) => { for (const { mal } of this.esperan.values()) mal(new Error(e.message || "falló un ayudante")); };
      this.colas.push([]);
      return w;
    });
    this.libre = this.gente.map(() => true);
  }
  _sigue(i) { const t = this.colas[i].shift() ?? this.comun.shift(); this.libre[i] = !t; if (t) this.gente[i].postMessage(t.m, t.llevar); }
  pedir(m, llevar = [], quien = -1) {
    const turno = ++this.turno;
    return new Promise((ok, mal) => {
      this.esperan.set(turno, { ok, mal }); (quien < 0 ? this.comun : this.colas[quien]).push({ m: { ...m, turno }, llevar });
      this.libre.forEach((l, i) => { if (l && (quien < 0 || quien === i)) this._sigue(i); });
    });
  }
  cerrar() { for (const w of this.gente) w.terminate(); }
}

async function montar({ piezas: entran, declaradas: dichas, nucleos }) {
  // 1. Partes: una malla sola puede traer todos los eslabones de una cadena.
  const trozos = [];
  entran.forEach((p, i) => {
    const lista = partes(p.pos);
    lista.forEach((t, k) => trozos.push({ pieza: i, nombre: lista.length === 1 ? p.nombre : `${p.nombre || "parte"} ${k + 1}`, tri: lista.length === 1 ? null : Uint32Array.from(t), n: t.length }));
  });
  if (trozos.length > TOPE_PIEZAS) { postMessage({ tipo: "imposible", texto: `Son ${trozos.length} piezas: demasiadas para moverlas a la vez. Oculta algunas en el panel Piezas.` }); return; }
  const caras = articulable(entran, dichas); // por sus articulaciones se mueve de verdad lo que haga falta: hay que ver todos los choques
  // 2. Cada una por su lado, las grandes primero.
  const cuadrilla = new Cuadrilla(Math.max(1, Math.min(nucleos, trozos.length)));
  let hechas = 0; const orden = trozos.map((_, i) => i).sort((a, b) => trozos[b].n - trozos[a].n); const datos = new Array(trozos.length);
  try {
    await Promise.all(orden.map(async (i) => {
      const { pieza, tri } = trozos[i]; const { pos } = entran[pieza];
      let q = pos.slice(0);
      if (tri) { q = new Float32Array(tri.length * 9); tri.forEach((t, k) => q.set(pos.subarray(t * 9, t * 9 + 9), k * 9)); }
      datos[i] = await cuadrilla.pedir({ tipo: "preparar", id: i, pos: q, caras }, [q.buffer]);
      postMessage({ tipo: "avance", hechas: ++hechas, total: trozos.length });
    }));
    const valen = trozos.map((_, i) => i).filter((i) => !datos[i].nada);
    if (!valen.length) { postMessage({ tipo: "imposible", texto: "Aquí no hay piezas con volumen que mover." }); return; }
    const nuevo = new Map(valen.map((v, k) => [v, k])); const cerca = new Map();
    // 3. Quién está cerca de quién.
    piezas = await Promise.all(valen.map(async (i) => {
      const d = datos[i];
      const otras = valen.filter((j) => j !== i && cajasCerca(datos[j].caja, d.caja, 0.6)).map((j) => ({ de: nuevo.get(j), puntos: datos[j].puntos, racimos: datos[j].racimos }));
      const r = await cuadrilla.pedir({ tipo: "medir", id: i, otras }, [], d.quien);
      for (const c of r.cerca) cerca.set(c.de * 65536 + nuevo.get(i), c);
      return revivir({ nombre: trozos[i].nombre, volumen: d.volumen, centro: d.centro, inercia: d.inercia, caja: d.caja, puntos: d.puntos, racimos: d.racimos, cilindros: d.cilindros, bolas: d.bolas, forma: r.forma });
    }));
    const NADA = { i: [], d: [] }; const junto = (a, b) => cerca.get(a * 65536 + b) ?? NADA;
    declaradas = dichas.map((d) => ({ ...d, a: piezas.findIndex((p) => p.nombre === d.padre), b: piezas.findIndex((p) => p.nombre === d.hijo) })).filter((d) => d.a >= 0 && d.b >= 0);
    if (articulable(piezas, declaradas)) { const visto = enlazar(piezas, declaradas, junto); crear = () => new Articulado(piezas, visto, junto); }
    else { const visto = conDeclaradas(entender(piezas, junto), declaradas, piezas); crear = () => { for (const u of visto.uniones) delete u.k; return new Mundo(piezas, visto); }; }
    mundo = crear();
    postMessage({
      tipo: "lista", partes: valen.map((i, k) => ({ pieza: trozos[i].pieza, tri: trozos[i].tri, nombre: piezas[k].nombre, talla: piezas[k].forma.talla, caja: piezas[k].caja, centro: piezas[k].centro })),
      avisos: avisos(), talla: mundo.talla, caja: mundo.caja, suelo: mundo.zSuelo, ...estado(),
    });
  } finally { cuadrilla.cerrar(); }
  if (mundo?.articulado) await buscarPlan();
}
const avisos = () => (mundo.articulado ? revisarArticulado(mundo) : revisar(piezas, mundo.uniones, mundo));

/** Calcula cómo se despliega el conjunto sin dejar de atender a la página. */
async function buscarPlan() {
  const turno = new MessageChannel(); const ceder = () => new Promise((ok) => { turno.port1.onmessage = ok; turno.port2.postMessage(0); });
  const pasos = crear().planear(); let t = performance.now();
  for (;;) {
    const { done, value } = pasos.next(); if (done) { plan = value; break; }
    if (performance.now() - t > 20) { await ceder(); t = performance.now(); }
  }
  turno.port1.close(); mundo.plan = plan; if (plan) postMessage({ tipo: "plan", dura: mundo.dura, caja: plan.caja, avance: plan.avance, mueven: plan.metas.filter(Number.isFinite).length, avisos: avisos() });
}

/** Cómo está montado ahora: cambia al soltar o fijar piezas. */
function estado() {
  return {
    maquina: mundo.maquina, articulado: Boolean(mundo.articulado), gravedad: mundo.gravedad > 0, papeles: piezas.map((_, i) => mundo.papel(i)), cuerpoDe: [...mundo.cuerpoDe], fijos: mundo.cuerpos.map((c) => c.fijo),
    ejes: mundo.juntas.filter((j) => j.eje).map((j) => ({ c: j.c, eje: j.eje, largo: Math.max(j.media * 2, j.u.r * 2), r: j.u.r, tipo: j.u.tipo, a: j.u.a, b: j.u.b, holgura: j.juego })),
    rotulas: mundo.juntas.filter((j) => j.u.tipo === "rotula").map((j) => ({ c: j.u.c, r: j.u.r, a: j.u.a, b: j.u.b })),
    unidas: mundo.uniones.filter((u) => u.activa && ["pegada", "apretada", "fundida"].includes(u.tipo)).map((u) => [u.a, u.b, u.tipo]),
    motores: [...mundo.motores].map(([u, m]) => ({ a: u.a, b: u.b, velocidad: m.velocidad })),
  };
}
const contar = () => postMessage({ tipo: "estado", ...estado() });

const encargos = {
  montar: (d) => montar(d).catch((e) => postMessage({ tipo: "imposible", texto: "No se pudo preparar este conjunto.", detalle: String(e?.stack ?? e) })),
  /** Un cuadro: avanza `dt` y devuelve dónde está todo. */
  cuadro({ dt, hasta, poses }) {
    if (!mundo) return;
    if (hasta) mundo.llevar(hasta);
    const t = performance.now();
    if (dt > 0) mundo.avanzar(dt, pasos);
    const tarda = performance.now() - t;
    // Con piezas muy complicadas, menos pasitos: mejor algo menos exacto que a tirones.
    if (dt > 0) pasos = tarda > 22 ? Math.max(8, pasos - 1) : tarda < 9 ? Math.min(16, pasos + 1) : pasos;
    const sal = poses ?? new Float32Array(piezas.length * 7); mundo.poses(sal);
    const marchas = mundo.marchas(1 - Math.exp(-dt / 0.35)); const c = mundo.contactos();
    let atasco = null; for (const [u, m] of mundo.motores) if (m.atasco > 0.5) { const p = mundo.lista.filter((x) => x.fuerza).sort((x, y) => y.fuerza - x.fuerza)[0]; atasco = { a: u.a, b: u.b, con: p ? [p.i, p.j] : null, donde: p?.donde ?? null }; }
    postMessage({ tipo: "cuadro", poses: sal, marchas, contactos: c, resortes: mundo.resortes(), tension: mundo.mano?.tension ?? 0, bloqueada: Boolean(mundo.mano?.c.fijo), atasco, inquieto: mundo.inquieto(), despliegue: plan ? mundo.despliegue() : null, sigue: mundo.guia?.meta ?? null, tarda }, [sal.buffer, marchas.buffer]);
  },
  agarrar({ pieza, punto }) { mundo.agarrar(pieza, punto); },
  soltar() { mundo?.soltar(); },
  despegar({ pieza }) { if (mundo.despegar(pieza)) { contar(); postMessage({ tipo: "despegada", pieza }); } },
  motor({ pieza, velocidad }) { const u = mundo.motor(pieza, velocidad); if (u) contar(); else postMessage({ tipo: "sinEje", pieza }); },
  todos({ velocidad }) { for (const j of mundo.juntas) if (j.u.tipo === "motor") mundo.motores.set(j.u, { velocidad, atasco: 0 }); contar(); },
  ritmo({ factor }) { for (const m of mundo.motores.values()) { m.velocidad = factor * Math.sign(m.velocidad || 1); m.atasco = 0; } contar(); },
  invertir() { for (const m of mundo.motores.values()) { m.velocidad = -m.velocidad; m.rampa = 0; m.atasco = 0; } contar(); },
  pararMotores() { mundo.motores.clear(); contar(); },
  gravedad({ si }) { mundo.gravedad = si ? 1 : 0; contar(); },
  fijar({ pieza, si }) { mundo.fijar(pieza, si); contar(); },
  /** Despliega o recoge el conjunto: solo hasta `meta`, o donde marca la barra (`en`). */
  desplegar({ meta, en }) { if (!plan) return; mundo.gravedad = 0; mundo.desplegar({ meta, en }); contar(); },
  rehacer() { const g = mundo.gravedad; mundo = crear(); mundo.plan = plan; mundo.gravedad = g; contar(); },
};
addEventListener("message", ({ data }) => encargos[data.tipo](data));
