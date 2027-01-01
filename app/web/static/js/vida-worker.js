// Forja — dar vida a un conjunto (ADR 0051): el mundo, fuera del hilo que dibuja. Reparte la
// preparación entre ayudantes, entiende las uniones y avanza un paso por cada imagen que se pide.
import { cajasCerca, partes, revivir } from "./vida-malla.js?v=20261208";
import { nombreHumano } from "./mover-core.js?v=20261208";
import { Mundo, conDeclaradas, entender, oficio, revisar } from "./vida-core.js?v=20261208";
import { Articulado, articulable, enlazar, revisarArticulado } from "./vida-articulado.js?v=20261208";
import { Animado, articularSolo, dichasDe, revisarPosturas, unionesDe } from "./vida-posturas.js?v=20261208";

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

async function montar({ piezas: entran, declaradas: dichas, movimiento = null, nucleos }) {
  // 1. Partes: una malla sola puede traer todos los eslabones de una cadena.
  const trozos = [];
  entran.forEach((p, i) => {
    const lista = partes(p.pos);
    lista.forEach((t, k) => trozos.push({ pieza: i, grupo: p.nombre, nombre: lista.length === 1 ? p.nombre : `${p.nombre || "parte"} ${k + 1}`, tri: lista.length === 1 ? null : Uint32Array.from(t), n: t.length }));
  });
  if (trozos.length > TOPE_PIEZAS) { postMessage({ tipo: "imposible", texto: `Son ${trozos.length} piezas: demasiadas para moverlas a la vez. Oculta algunas en el panel Piezas.` }); return; }
  const caras = Boolean(movimiento) || articulable(entran, dichas) || entran.some((p) => oficio(p.nombre) === "eje"); // por sus articulaciones se mueve de verdad lo que haga falta: hay que ver todos los choques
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
    const grupos = valen.map((i) => trozos[i].grupo); let hecho = null;
    if (movimiento) { // lo dicen sus posturas (ADR 0063)
      const d = unionesDe(movimiento, grupos); if (d.uniones.some((u) => u.tipo !== "fijo")) { const visto = enlazar(piezas, d.uniones, junto, { tronco: d.tronco }); hecho = () => new Animado(piezas, visto, junto, movimiento.posturas); }
    }
    if (!hecho) { // lo definió el documento (ADR 0060)
      declaradas = dichasDe(dichas, grupos);
      if (articulable(piezas, declaradas)) { const visto = enlazar(piezas, declaradas, junto); hecho = () => new Articulado(piezas, visto, junto); }
    }
    if (!hecho) { // lo dicen sus pasadores o, si no, lo que se toca (ADR 0051)
      const { visto, articulado } = declaradas.length ? { visto: conDeclaradas(entender(piezas, junto), declaradas, piezas) } : articularSolo(piezas, junto);
      hecho = articulado ? () => new Articulado(piezas, articulado, junto) : () => { for (const u of visto.uniones) delete u.k; return new Mundo(piezas, visto); };
    }
    crear = hecho;
    mundo = crear();
    postMessage({
      tipo: "lista", partes: valen.map((i, k) => ({ pieza: trozos[i].pieza, tri: trozos[i].tri, nombre: piezas[k].nombre, talla: piezas[k].forma.talla, caja: piezas[k].caja, centro: piezas[k].centro })),
      avisos: avisos(), talla: mundo.talla, caja: mundo.caja, suelo: mundo.zSuelo, ...estado(),
      ...(mundo.posturas ? { posturas: mundo.posturas.map((p) => p.nombre), parejas: mundo.parejas, alcance: mundo.alcance(), dura: mundo.dura } : {}),
    });
  } finally { cuadrilla.cerrar(); }
  if (mundo?.posturas) await repasarPosturas(); else if (mundo?.articulado) await buscarPlan();
}
const avisos = () => (mundo.articulado ? revisarArticulado(mundo) : revisar(piezas, mundo.uniones, mundo));

/** Trabaja a ratos en algo largo, sin dejar de atender a la página. */
async function aRatos(tarea, rato = 20) {
  const turno = new MessageChannel(); const ceder = () => new Promise((ok) => { turno.port1.onmessage = ok; turno.port2.postMessage(0); }); let t = performance.now();
  for (;;) { const { done, value } = tarea.next(); if (done) { turno.port1.close(); return value; } if (performance.now() - t > rato) { await ceder(); t = performance.now(); } }
}
/** Calcula cómo se despliega el conjunto. */
async function buscarPlan() {
  plan = await aRatos(crear().planear()); mundo.plan = plan; if (plan) postMessage({ tipo: "plan", dura: mundo.dura, caja: plan.caja, avance: plan.avance, mueven: plan.metas.filter(Number.isFinite).length, avisos: avisos() });
}
/** Recorre los caminos entre posturas y cuenta lo que se atraviesa. */
async function repasarPosturas() {
  const choques = await aRatos(mundo.repasar(), 7); postMessage({ tipo: "avisos", avisos: [...revisarPosturas(mundo, choques, nombreHumano), ...avisos()].slice(0, 6) });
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
    postMessage({ tipo: "cuadro", poses: sal, marchas, contactos: c, resortes: mundo.resortes(), tension: mundo.mano?.tension ?? 0, bloqueada: Boolean(mundo.mano?.c.fijo), atasco, inquieto: mundo.inquieto(), despliegue: plan ? mundo.despliegue() : null, sigue: mundo.guia?.meta ?? null, posturas: mundo.comoVa?.() ?? null, tarda }, [sal.buffer, marchas.buffer]);
  },
  agarrar({ pieza, punto }) { mundo.agarrar(pieza, punto); },
  soltar() { mundo?.soltar(); },
  despegar({ pieza }) { if (mundo.despegar(pieza)) { contar(); postMessage({ tipo: "despegada", pieza }); } },
  motor({ pieza, velocidad }) { const u = mundo.motor(pieza, velocidad); if (u) contar(); else postMessage({ tipo: "sinEje", pieza }); },
  todos({ velocidad }) { for (const j of mundo.juntas) if (j.u.tipo === "motor") mundo.motores.set(j.u, { velocidad, atasco: 0 }); contar(); },
  ritmo({ factor }) { for (const m of mundo.motores.values()) { m.velocidad = factor * Math.sign(m.velocidad || 1); m.atasco = 0; } contar(); },
  invertir() { for (const m of mundo.motores.values()) { m.velocidad = -m.velocidad; m.rampa = 0; m.atasco = 0; } contar(); },
  pararMotores() { mundo.motores.clear(); contar(); },
  gravedad({ si }) { mundo.parar?.(); mundo.gravedad = si ? 1 : 0; contar(); },
  fijar({ pieza, si }) { mundo.fijar(pieza, si); contar(); },
  /** Despliega o recoge el conjunto: solo hasta `meta`, o donde marca la barra (`en`). */
  desplegar({ meta, en }) { if (!plan) return; mundo.gravedad = 0; mundo.desplegar({ meta, en }); contar(); },
  /** Ir a una postura, enseñarlas todas o alternar los dos pasos de una pareja (ADR 0063). */
  posar({ i }) { if (!mundo?.posturas) return; const habia = mundo.gravedad; mundo.solo(false); mundo.irA(i); if (habia) contar(); },
  solo({ si }) { if (!mundo?.posturas) return; if (si) { mundo.gravedad = 0; mundo.solo(true); contar(); } else mundo.parar(); },
  alternar({ p }) { if (!mundo?.posturas) return; mundo.gravedad = 0; mundo.alternar(p); contar(); },
  rehacer() { const g = mundo.gravedad; mundo = crear(); mundo.plan = plan; mundo.gravedad = g; contar(); },
};
addEventListener("message", ({ data }) => encargos[data.tipo](data));
