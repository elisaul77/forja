// Forja — quitar de una pieza lo que no trabaja (ADR 0050): el cálculo, fuera del hilo que
// dibuja. Cada vuelta manda la forma que lleva; el encargo se puede cambiar sobre la marcha.
import { cubicar, nodosDeCaras } from "./fem-core.js?v=20261208";
import { agruparCaras } from "./rotura-core.js?v=20261208";
import { Aligerado, agujeros } from "./aligerar-core.js?v=20261208";
import { Piel, afinar, campoDe } from "./aligerar-malla.js?v=20261208";

let obra = null;
let mano = 0;
let huecos = []; // agujeros de tornillo y eje: no se tocan nunca
let grueso = 0;
let marcha = false;
let nuevo = null; // último encargo sin atender
const canal = new MessageChannel();
const respirar = () => new Promise((ok) => { canal.port1.onmessage = ok; canal.port2.postMessage(0); });
const conRadio = (cargas) => cargas.map((c) => ({ ...c, radio: mano }));

/** Cubos a menos de `grueso` mm de unos triángulos. */
function cerca(rejilla, triangulos, grueso) {
  const { n, h } = rejilla;
  const m = n.map((v) => v + 1);
  let nodos = nodosDeCaras(rejilla, triangulos);
  for (let v = Math.max(0, Math.round(grueso / h) - 1); v > 0; v--) {
    const mas = nodos.slice();
    for (let g = 0; g < nodos.length; g++) if (nodos[g]) { mas[g + 1] = mas[g - 1] = mas[g + m[0]] = mas[g - m[0]] = mas[g + m[0] * m[1]] = mas[g - m[0] * m[1]] = 1; }
    nodos = mas;
  }
  const cubos = new Uint8Array(n[0] * n[1] * n[2]);
  for (let e = 0; e < cubos.length; e++) {
    const b = e % n[0] + m[0] * (Math.floor(e / n[0]) % n[1] + m[1] * Math.floor(e / (n[0] * n[1])));
    if (nodos[b] || nodos[b + 1] || nodos[b + m[0]] || nodos[b + m[0] + 1] || nodos[b + m[0] * m[1]] || nodos[b + m[0] * m[1] + 1] || nodos[b + m[0] * m[1] + m[0]] || nodos[b + m[0] * m[1] + m[0] + 1]) cubos[e] = 1;
  }
  return cubos;
}

async function correr() {
  if (marcha) return;
  marcha = true;
  try {
    while (obra && (!obra.lista || nuevo)) {
      if (nuevo) { obra.pedir(nuevo); nuevo = null; }
      obra.paso();
      const { nodos } = campoDe(obra.rejilla, obra.pieza.elementos, obra.forma);
      postMessage({ tipo: "vuelta", nodos, llena: obra.llena, rigidez: obra.rigidez, lista: obra.lista, vuelta: obra.vuelta }, [nodos.buffer]);
      await respirar();
    }
  } catch { postMessage({ tipo: "fallo" }); obra = null; }
  marcha = false;
}

const tareas = {
  empezar({ pos, fijas, cargas, cubos, fraccion, capas, rodeado, minimo }) {
    const rejilla = cubicar(pos, cubos);
    mano = 0.03 * Math.hypot(...rejilla.n) * rejilla.h;
    const fijos = nodosDeCaras(rejilla, fijas);
    huecos = agujeros(pos, agruparCaras(pos), 0.12 * Math.hypot(...rejilla.n) * rejilla.h);
    grueso = Math.max(minimo, rejilla.h);
    const quieto = cerca(rejilla, huecos, grueso);
    try { obra = new Aligerado(rejilla, fijos, conRadio(cargas), { fraccion, capas, rodeado, minimo, quieto }); }
    catch { postMessage({ tipo: "fallo" }); return; }
    const { elementos } = obra.pieza;
    const { m, h, origen, nodos } = campoDe(rejilla, elementos, new Float32Array(elementos.length).fill(1));
    // La pieza de partida en la misma rejilla: dice qué parte de la piel nueva queda dentro.
    const molde = new Float32Array(nodos.length);
    const n = rejilla.n;
    for (const e of elementos) {
      const b = e % n[0] + 2 + m[0] * (Math.floor(e / n[0]) % n[1] + 2 + m[1] * (Math.floor(e / (n[0] * n[1])) + 2));
      for (let k = 0; k < 8; k++) molde[b + (k & 1) + (k >> 1 & 1) * m[0] + (k >> 2) * m[0] * m[1]] += rejilla.rho[e] / 8;
    }
    postMessage({ tipo: "lista", campo: { m, h, origen }, molde, respetados: huecos.length > 0 }, [molde.buffer]);
    void correr();
  },
  /** `protegidas`: triángulos de las caras que hay que dejar como están. */
  pedir({ encargo: { protegidas, ...encargo } }) {
    if (protegidas && obra) encargo.quieto = cerca(obra.rejilla, [...huecos, ...protegidas], grueso);
    nuevo = { ...nuevo, ...encargo, ...(encargo.cargas && { cargas: conRadio(encargo.cargas) }) };
    void correr();
  },
  acabar() {
    if (!obra) return;
    const { rejilla, pieza, forma } = obra;
    let campo = campoDe(rejilla, pieza.elementos, forma, 3);
    if (campo.nodos.length < 3e5) campo = afinar(campo);
    const malla = new Piel(campo).malla(campo.nodos);
    postMessage({ tipo: "molde", malla }, [malla.buffer]);
  },
};
addEventListener("message", ({ data }) => tareas[data.tipo](data));
