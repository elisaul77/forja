// Forja — poner a prueba una pieza (ADR 0046): el cálculo, fuera del hilo que dibuja.
// Mientras se resuelve, va mandando soluciones intermedias: la pieza cede desde el primer instante.
import { Pieza, cubicar, nodosCriticos, nodosDeCaras } from "./fem-core.js?v=20261208";
import { agruparCaras, elegirAgarre, elegirSujecion, romper, teselar } from "./rotura-core.js?v=20261208";

let pos; let caras; let rejilla; let pieza; let orla; let mano;
let turno = 0;
const canal = new MessageChannel();
const respirar = () => new Promise((ok) => { canal.port1.onmessage = ok; canal.port2.postMessage(0); });

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
function media(v) {
  f32[0] = v;
  const x = u32[0];
  const signo = (x >>> 16) & 0x8000;
  const e = ((x >>> 23) & 0xff) - 112;
  if (e <= 0) return e < -10 ? signo : signo | (((x & 0x7fffff) | 0x800000) >> (14 - e));
  return e >= 31 ? signo | 0x7bff : signo | (e << 10) | ((x >>> 13) & 0x3ff);
}

/** Nodos vacíos pegados a la pieza y de quién copian: la superficie pasa entre ellos. */
function crearOrla() {
  const m = rejilla.n.map((v) => v + 1);
  const saltos = [1, -1, m[0], -m[0], m[0] * m[1], -m[0] * m[1]];
  const lleno = pieza.esNodo.slice();
  orla = [];
  let frente = [];
  for (let g = 0; g < lleno.length; g++) if (lleno[g]) frente.push(g);
  for (let vuelta = 0; vuelta < 2; vuelta++) {
    const nuevos = new Map();
    for (const g of frente) {
      const c = [g % m[0], Math.floor(g / m[0]) % m[1], Math.floor(g / (m[0] * m[1]))];
      saltos.forEach((s, i) => {
        const k = i >> 1;
        if (i & 1 ? c[k] === 0 : c[k] === m[k] - 1) return;
        if (!lleno[g + s]) nuevos.set(g + s, [...(nuevos.get(g + s) ?? []), g]);
      });
    }
    for (const [g, de] of nuevos) { orla.push([g, de]); lleno[g] = 1; }
    frente = [...nuevos.keys()];
  }
}

function entregar(paso, punto, id) {
  const { mover, tension } = pieza.campos(paso.u);
  const total = pieza.esNodo.length;
  const vale = nodosCriticos(pieza, punto, paso.radio);
  const criticos = [];
  for (let g = 0; g < total; g++) if (vale[g]) criticos.push(g);
  const critT = new Float32Array(criticos.length * 18);
  const critP = new Float32Array(criticos.length * 3);
  const { h, origen, n } = rejilla;
  criticos.forEach((g, i) => {
    critT.set(tension.subarray(g * 18, g * 18 + 18), i * 18);
    critP[i * 3] = origen[0] + (g % (n[0] + 1)) * h;
    critP[i * 3 + 1] = origen[1] + (Math.floor(g / (n[0] + 1)) % (n[1] + 1)) * h;
    critP[i * 3 + 2] = origen[2] + Math.floor(g / ((n[0] + 1) * (n[1] + 1))) * h;
  });
  // Lo que se mueve bajo la mano: media de los nodos cargados.
  const punta = new Float32Array(9);
  const f = pieza.niveles[0];
  for (const [i, w] of pieza.carga(punto, mano).peso) for (let c = 0; c < 9; c++) punta[c] += w * paso.u[i * 9 + c];
  let tope = 0; // desplazamiento mayor de toda la pieza, para la exageración
  for (let i = 0; i < f.nodos * 9; i++) tope = Math.max(tope, Math.abs(paso.u[i]));

  for (const [g, de] of orla) {
    for (let c = 0; c < 9; c++) { let s = 0; for (const d of de) s += mover[d * 9 + c]; mover[g * 9 + c] = s / de.length; }
    for (let c = 0; c < 18; c++) { let s = 0; for (const d of de) s += tension[d * 18 + c]; tension[g * 18 + c] = s / de.length; }
  }
  const mayor = (v) => { let m = 1e-20; for (let i = 0; i < v.length; i++) m = Math.max(m, Math.abs(v[i])); return m; };
  const kMover = mayor(mover); const kTension = mayor(tension);
  const texMover = [0, 1, 2].map((caso) => {
    const t = new Uint16Array(total * 4);
    for (let g = 0; g < total; g++) for (let k = 0; k < 3; k++) { const v = mover[g * 9 + k * 3 + caso]; if (v) t[g * 4 + k] = media(v / kMover); }
    return t;
  });
  const texTension = [0, 1, 2, 3, 4].map((parte) => {
    const t = new Uint16Array(total * 4);
    for (let g = 0; g < total; g++) for (let k = 0; k < 4 && parte * 4 + k < 18; k++) { const v = tension[g * 18 + parte * 4 + k]; if (v) t[g * 4 + k] = media(v / kTension); }
    return t;
  });
  postMessage({ tipo: "campo", id, final: paso.final, casi: paso.final || paso.error < 3e-3, texMover, texTension, kMover, kTension, critT, critP, punta, tope },
    [...texMover, ...texTension, critT, critP, punta].map((v) => v.buffer));
}

const tareas = {
  preparar({ pos: malla, cubos }) {
    pos = malla;
    caras = agruparCaras(pos);
    rejilla = cubicar(pos, cubos);
    if (!rejilla.llenos) { postMessage({ tipo: "imposible" }); return; }
    mano = 0.03 * Math.hypot(...rejilla.n) * rejilla.h; // se tira con la mano, no con una aguja
    const sujecion = elegirSujecion(pos, caras);
    const agarre = elegirAgarre(pos, sujecion);
    const area = caras.caras.reduce((s, c) => s + c.area, 0);
    const t = teselar(pos, caras.normales, caras.grupo, Math.max(1.6 * rejilla.h, Math.sqrt(area / 90_000)));
    postMessage({ tipo: "lista", ...t, sujecion, agarre, rejilla: { h: rejilla.h, origen: rejilla.origen, n: rejilla.n } }, [t.pos.buffer, t.normales.buffer, t.grupo.buffer]);
  },
  sujetar({ grupos }) {
    turno++;
    const elegidos = new Set(grupos);
    const trozos = [];
    for (let t = 0; t < caras.grupo.length; t++) if (elegidos.has(caras.grupo[t])) trozos.push(...pos.subarray(t * 9, t * 9 + 9));
    pieza = new Pieza(rejilla, nodosDeCaras(rejilla, trozos));
    const vale = Boolean(pieza.total && pieza.niveles?.[0].nodos);
    if (vale) crearOrla();
    postMessage({ tipo: "sujeta", vale });
  },
  async agarrar({ punto, id }) {
    const mio = ++turno;
    let ultima = 0;
    let algo = false;
    for (const paso of pieza.pasos(punto, { radio: mano, tolerancia: 1e-4 })) {
      algo = true;
      const ahora = performance.now();
      if (paso.final || (paso.iteraciones >= 3 && ahora - ultima > 160)) { entregar(paso, punto, id); ultima = performance.now(); }
      await respirar();
      if (turno !== mio) return;
    }
    if (!algo) postMessage({ tipo: "campo", id, vacio: true, final: true });
  },
  romper({ agarre, punto, normal, id }) {
    const r = romper(pieza, agarre, punto, normal);
    postMessage({ tipo: "rota", id, ...r }, r.lado ? [r.lado.buffer] : []);
  },
};
addEventListener("message", ({ data }) => tareas[data.tipo](data));
