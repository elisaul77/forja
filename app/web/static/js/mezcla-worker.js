// Forja — mezclar versiones (ADR 0062): las correspondencias, fuera del hilo que dibuja.
import { corresponder, normalesSuaves, recoger } from "./mezcla-malla.js?v=20261208";

const base = new Map(); // pieza -> { pos, nor }
self.addEventListener("message", ({ data: d }) => {
  const llevar = []; const salen = [];
  if (d.tipo === "base") {
    for (const { nombre, pos } of d.piezas) { const nor = normalesSuaves(pos); base.set(nombre, { pos, nor }); const copia = nor.slice(); salen.push({ nombre, nor: copia }); llevar.push(copia.buffer); }
  } else {
    const suyas = new Map(d.piezas.map((p) => [p.nombre, p]));
    for (const [nombre, a] of base) {
      const b = suyas.get(nombre); // el kernel dice a dónde va cada punto; si no pudo, se busca por cercanía
      const pos = !b ? recoger(a.pos) : b.casa && b.pos.length === a.pos.length ? b.pos.slice() : corresponder(a.pos, b.pos).pos; const nor = b ? normalesSuaves(pos) : a.nor.slice();
      for (let i = 0; i < pos.length; i++) { pos[i] -= a.pos[i]; nor[i] -= a.nor[i]; }
      salen.push({ nombre, pos, nor }); llevar.push(pos.buffer, nor.buffer);
    }
  }
  self.postMessage({ tipo: d.tipo, i: d.i, piezas: salen }, llevar);
});
