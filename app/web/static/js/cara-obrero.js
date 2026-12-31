// Forja — trabajador de «A tu medida» (ADR 0053): de unas fotos de una cara a su cabeza en milímetros.
// Corre aparte para que la cámara no se pare. No usa la red salvo para leer los modelos de Forja.
import { ajustar, angulos, escalaIris, leerModelo, vertices } from "./cabeza-core.js?v=20261208";
import { colorear } from "./tono-core.js?v=20261208";

const CARA = "/static/vendor/cara/";
let modelo = null; let glr = null; let fina = null;

async function cargarModelo() {
  modelo ??= leerModelo(await (await fetch(`${CARA}cabeza.bin?v=20261208`)).arrayBuffer());
  return modelo;
}
/** GLR es opcional: si no está instalado (o no arranca aquí), la cabeza sale solo con MediaPipe. */
function cargarFina() {
  fina ??= (async () => {
    try {
      if (!(await fetch(`${CARA}fina/glr.tflite`, { method: "HEAD" })).ok) return false;
      const L = await import("/static/vendor/cara/fina/litert.js");
      await L.loadLiteRt(`${CARA}fina/wasm/`);
      const m = await L.loadAndCompile(`${CARA}fina/glr.tflite`, { accelerator: "wasm" });
      glr = { L, m };
      return true;
    } catch (error) { console.info("Sin lectura fina:", error.message); return false; }
  })();
  return fina;
}

const LADO = 448;
/** Los 729 puntos de GLR en píxeles de la foto, cada uno con su incertidumbre. */
async function leerFina(foto, puntos) {
  const { L, m } = glr;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of puntos) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const s = Math.max(x1 - x0, y1 - y0) * 1.4; const [ox, oy] = [(x0 + x1 - s) / 2, (y0 + y1 - s) / 2];
  const k = new OffscreenCanvas(LADO, LADO).getContext("2d", { willReadFrequently: true });
  k.fillStyle = "#000"; k.fillRect(0, 0, LADO, LADO);
  k.drawImage(foto, ox, oy, s, s, 0, 0, LADO, LADO);
  const q = k.getImageData(0, 0, LADO, LADO).data; const u = new Uint8Array(LADO * LADO * 3);
  for (let i = 0, j = 0; i < q.length; i += 4) { u[j++] = q[i]; u[j++] = q[i + 1]; u[j++] = q[i + 2]; }
  const entra = new L.Tensor(u, [1, LADO, LADO, 3]);
  const sale = await m.run({ image: entra });
  const [P, V] = [await sale.landmarks_pixel.data(), await sale.landmarks_variances.data()];
  entra.delete(); for (const t of Object.values(sale)) t.delete();
  const e = s / LADO;
  return Array.from({ length: P.length / 2 }, (_, i) => [ox + P[2 * i] * e, oy + P[2 * i + 1] * e, Math.sqrt(V[i]) * e]);
}

async function medir({ vistas, ancho, alto }) {
  const m = await cargarModelo(); const o = { ancho, alto };
  const mp = vistas.map((v) => ({ puntos: v.puntos }));
  const contar = (r, fino) => {
    const V = vertices(m, r.forma); const e = escalaIris(mp, r, V, m.sitios);
    return { forma: r.forma, f: r.f, escala: e.escala, sd: e.sd, error: r.error, fina: fino, lados: r.poses.map((p) => angulos(p.R).lado) };
  };
  let r = ajustar(m, mp, o);
  postMessage({ tipo: "cabeza", fase: 1, ...contar(r, false) });
  if (await cargarFina()) {
    const finas = [];
    for (const [i, v] of vistas.entries()) {
      finas.push({ puntos: await leerFina(v.foto, v.puntos) });
      postMessage({ tipo: "avance", hecho: (i + 1) / (vistas.length + 1) });
    }
    const f = ajustar(m, finas, { ...o, finas: true, fuerza: 10, partida: { f: r.f, forma: [], poses: r.poses } });
    // Si la lectura fina se pierde (gafas, poca luz), vale más la primera.
    if (f.error < Math.max(6, 3 * r.error)) r = { ...f, buena: true };
  }
  const V = vertices(m, r.forma);
  const color = colorear(m, V, r, vistas.map((v) => ({ foto: leerFoto(v.foto) })), o);
  for (const v of vistas) v.foto.close();
  postMessage({ tipo: "cabeza", fase: 2, ...contar(r, Boolean(r.buena)), color });
}
function leerFoto(foto) {
  const k = new OffscreenCanvas(foto.width, foto.height).getContext("2d", { willReadFrequently: true });
  k.drawImage(foto, 0, 0);
  return k.getImageData(0, 0, foto.width, foto.height).data;
}

onmessage = async ({ data }) => {
  try {
    if (data.tipo === "preparar") { await cargarModelo(); postMessage({ tipo: "listo" }); await cargarFina(); }
    if (data.tipo === "medir") await medir(data);
  } catch (error) { postMessage({ tipo: "error", texto: error.message }); }
};
