// Forja — leer una cara (ADR 0053): MediaPipe da 478 puntos por fotograma; el trabajador, la cabeza.
// La imagen no sale de esta página: los modelos se sirven desde Forja y corren en el navegador.
const CARA = "/static/vendor/cara/";

/**
 * Lector de puntos: `leer(fuente, t)` devuelve [[x, y, z]…] en píxeles, o null si no hay cara. En vídeo
 * llevan además `gestos`: cuánto se hace cada uno de los 52 gestos con nombre (los de ARKit), de 0 a 1.
 */
export async function abrirLector({ video = false } = {}) {
  const { FaceLandmarker } = await import("/static/vendor/cara/vision_bundle.mjs");
  const ficheros = { wasmLoaderPath: `${CARA}vision_wasm_internal.js`, wasmBinaryPath: `${CARA}vision_wasm_internal.wasm` };
  const abrir = (delegate) => FaceLandmarker.createFromOptions(ficheros, { baseOptions: { modelAssetPath: `${CARA}face_landmarker.task`, delegate }, runningMode: video ? "VIDEO" : "IMAGE", numFaces: 1, outputFaceBlendshapes: video });
  // La gráfica del teléfono va mejor, pero no todas valen.
  const l = video ? await abrir("GPU").catch(() => abrir("CPU")) : await abrir("CPU");
  const aPuntos = (r, w, h) => {
    const l_ = r.faceLandmarks[0]?.map((p) => [p.x * w, p.y * h, p.z * w]); if (!l_) return null;
    const g = r.faceBlendshapes?.[0]?.categories; if (g) l_.gestos = Object.fromEntries(g.map((c) => [c.categoryName, c.score]));
    return l_;
  };
  return {
    leer(fuente, t) {
      const [w, h] = [fuente.videoWidth ?? fuente.width, fuente.videoHeight ?? fuente.height];
      return aPuntos(video ? l.detectForVideo(fuente, t) : l.detect(fuente), w, h);
    },
    cerrar: () => l.close(),
  };
}

/** El trabajador que mide. `medir(vistas, ancho, alto, avisar)` resuelve con la cabeza definitiva. */
export function abrirMedidor() {
  const w = new Worker(new URL("./cara-obrero.js?v=20261208", import.meta.url), { type: "module" });
  let en = null;
  w.onmessage = ({ data }) => {
    if (data.tipo === "error") { en?.no(new Error(data.texto)); en = null; }
    else if (data.tipo === "cabeza" && data.fase === 2) { en?.si(data); en = null; }
    else en?.avisar?.(data);
  };
  w.onerror = (e) => { en?.no(new Error(e.message || "el lector de caras no arranca")); en = null; };
  w.postMessage({ tipo: "preparar" });
  return {
    medir: (vistas, ancho, alto, avisar) => new Promise((si, no) => { en = { si, no, avisar }; w.postMessage({ tipo: "medir", vistas, ancho, alto }, vistas.map((v) => v.foto)); }),
    cerrar: () => w.terminate(),
  };
}

/** Cuánta luz hay y de qué color, en una muestra pequeña de la imagen. */
export function luzDe(fuente, k) {
  k.drawImage(fuente, 0, 0, 16, 16);
  const q = k.getImageData(0, 0, 16, 16).data; const s = [0, 0, 0];
  for (let i = 0; i < q.length; i += 4) for (let c = 0; c < 3; c++) s[c] += q[i + c] / 255 / 256;
  return s;
}
