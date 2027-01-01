// Forja — dar vida a un conjunto (ADR 0051): un ayudante del mundo. Prepara unas cuantas piezas y
// mide lo cerca que las demás están de ellas. Hay varios a la vez, uno por núcleo libre.
import { preparar, revivir, vecinos } from "./vida-malla.js?v=20261208";

const mias = new Map();
const tareas = {
  /** Entrega todo menos la forma, que se queda aquí hasta que se midan las cercanías. */
  preparar({ id, pos, caras }) {
    const p = preparar(pos, { caras });
    if (!p) return { nada: true };
    mias.set(id, revivir(p));
    const { forma, ...resto } = p;
    return { ...resto, talla: forma.talla };
  },
  /** `otras`: `[{ de, puntos, racimos }]`. Devuelve la forma, ya con sus ladrillos de esa zona. */
  medir({ id, otras }) {
    const { forma } = mias.get(id); mias.delete(id);
    const cerca = otras.map((o) => ({ de: o.de, ...vecinos(forma, o) }));
    return { cerca, forma: { ...forma } };
  },
};
addEventListener("message", ({ data }) => {
  const r = tareas[data.tipo](data);
  const llevar = []; const ver = (x, n = 0) => { if (ArrayBuffer.isView(x)) { if (!llevar.includes(x.buffer)) llevar.push(x.buffer); } else if (x && typeof x === "object" && n < 3) for (const k in x) ver(x[k], n + 1); };
  if (data.tipo === "medir") ver(r);
  postMessage({ turno: data.turno, ...r }, llevar);
});
