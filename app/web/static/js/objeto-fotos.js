// Forja — las fotos de «Traer algo real» (ADR 0054): de la cámara, de un vídeo o sueltas; qué trozo de
// cada una es el objeto. Nada de esto sale de la página: los modelos se sirven desde Forja.
import { aGris, buscarMarcas } from "./marcas-core.js?v=20261208";
import { LADO } from "./escaner-core.js?v=20261208";

const CARA = "/static/vendor/cara/";
const MAYOR = 1920;
const lienzo = (w, h, leer = true) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c.getContext("2d", { willReadFrequently: leer }); };
const respirar = () => new Promise((s) => setTimeout(s));

export async function abrirCamaraTrasera(video) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("El navegador solo deja usar la cámara por HTTPS: abre esta página con el código QR de Forja, o elige un vídeo ya grabado.");
  let flujo;
  try { flujo = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } } }); }
  catch (e) { throw new Error(e.name === "NotAllowedError" ? "Sin permiso para la cámara no puedo ver el objeto. Actívalo en el candado de la barra de direcciones." : `No pude abrir la cámara (${e.message}).`); }
  video.srcObject = flujo; await video.play();
  await new Promise((si) => { if (video.videoWidth) si(); else video.addEventListener("loadedmetadata", si, { once: true }); });
}

/** Marcas vistas en una imagen, con las coordenadas contadas desde su centro. */
export class Ojo {
  constructor(tope) { this.tope = tope; this.k = lienzo(16, 16); this.gris = null; }
  mirar(fuente, w, h) {
    const e = Math.min(1, this.tope / Math.max(w, h)); const [a, b] = [Math.round(w * e), Math.round(h * e)]; const c = this.k.canvas; if (c.width !== a || c.height !== b) { c.width = a; c.height = b; this.gris = new Uint8Array(a * b); }
    this.k.drawImage(fuente, 0, 0, a, b); const g = aGris(this.k.getImageData(0, 0, a, b).data, a, b, this.gris);
    const marcas = buscarMarcas(g, a, b).map(({ id, p }) => ({ id, p: p.map(([x, y]) => [(x + 0.5 - a / 2) / e, (y + 0.5 - b / 2) / e]) }));
    return { marcas, nitidez: marcas.length ? this.nitidez(marcas, e, a, b) : 0 };
  }
  /** Cuánto salta el gris en el borde de las marcas: baja si la foto salió movida. */
  nitidez(marcas, e, a, b) {
    let [s, n] = [0, 0]; for (const { p } of marcas) for (let i = 0; i < 4; i++) for (let t = 0.2; t < 0.9; t += 0.15) { const x = Math.round((p[i][0] + (p[(i + 1) % 4][0] - p[i][0]) * t) * e + a / 2); const y = Math.round((p[i][1] + (p[(i + 1) % 4][1] - p[i][1]) * t) * e + b / 2); if (x < 2 || y < 2 || x > a - 3 || y > b - 3) continue; const g = (u, v) => this.gris[(y + v) * a + x + u]; s += Math.max(Math.abs(g(1, 0) - g(-1, 0)), Math.abs(g(0, 1) - g(0, -1))); n++; }
    return n ? s / n : 0;
  }
}

/** Fotos guardadas comprimidas: treinta y tantas enteras no caben en la memoria de un teléfono. */
export class Album {
  constructor() { this.fotos = []; this.k = lienzo(LADO, LADO); this.abierta = [-1, null]; }
  async guardar(fuente, w, h, datos) {
    const e = Math.min(1, MAYOR / Math.max(w, h)); const k = lienzo(Math.round(w * e), Math.round(h * e), false); k.drawImage(fuente, 0, 0, k.canvas.width, k.canvas.height);
    const blob = await new Promise((s) => k.canvas.toBlob(s, "image/jpeg", 0.94)); const f = { blob, w: k.canvas.width, h: k.canvas.height, ...datos }; k.canvas.width = 0; this.fotos.push(f); return f;
  }
  async abrir(i) { if (this.abierta[0] !== i) { this.abierta[1]?.close(); this.abierta = [i, await createImageBitmap(this.fotos[i].blob)]; } return this.abierta[1]; }
  /** Un cuadrado de la foto, con las coordenadas contadas desde su centro, a LADO × LADO. */
  async recortar(i, { x0, y0, lado }) { const f = this.fotos[i]; const b = await this.abrir(i); this.k.fillStyle = "#8a8a8a"; this.k.fillRect(0, 0, LADO, LADO); this.k.drawImage(b, x0 + f.w / 2, y0 + f.h / 2, lado, lado, 0, 0, LADO, LADO); return this.k.canvas; }
  pixeles() { return this.k.getImageData(0, 0, LADO, LADO).data; }
  vaciar() { this.abierta[1]?.close(); this.abierta = [-1, null]; this.fotos = []; }
}

/** Separa el objeto del fondo tocando en unos puntos (0-1). */
export async function abrirTijeras() {
  const { InteractiveSegmenter } = await import("/static/vendor/cara/vision_bundle.mjs");
  const ficheros = { wasmLoaderPath: `${CARA}vision_wasm_internal.js`, wasmBinaryPath: `${CARA}vision_wasm_internal.wasm` };
  const abrir = (delegate) => InteractiveSegmenter.createFromOptions(ficheros, { baseOptions: { modelAssetPath: `${CARA}recortar.tflite`, delegate }, outputConfidenceMasks: true, outputCategoryMask: false });
  const s = await abrir("GPU").catch(() => abrir("CPU"));
  return {
    async cortar(imagen, puntos) {
      let m = null; const p = puntos.map(([x, y]) => ({ x, y }));
      s.segment(imagen, p.length > 1 ? { scribble: p } : { keypoint: p[0] }, (r) => { m = Uint8Array.from(r.confidenceMasks.at(-1).getAsFloat32Array(), (x) => Math.round(x * 255)); });
      await respirar(); return m;
    },
    cerrar: () => s.close(),
  };
}

/** Recorre un vídeo o unas fotos: `cada(imagen, ancho, alto)` con cada una, y `avisar(0-1)`. */
export async function recorrer(ficheros, cada, avisar) {
  const videos = ficheros.filter((f) => f.type.startsWith("video/")); const fotos = ficheros.filter((f) => f.type.startsWith("image/")); const total = videos.length * 90 + fotos.length; let n = 0;
  for (const f of videos) {
    const v = document.createElement("video"); v.muted = v.playsInline = true; v.preload = "auto"; v.src = URL.createObjectURL(f);
    try {
      await new Promise((si, no) => { v.onloadeddata = si; v.onerror = () => no(new Error("este navegador no sabe abrir ese vídeo")); });
      // Lo que graba MediaRecorder no dice cuánto dura hasta llegar al final.
      if (!Number.isFinite(v.duration)) { v.currentTime = 1e7; await new Promise((s) => { v.onseeked = s; setTimeout(s, 3000); }); }
      const T = v.duration; const pasos = Math.min(75, Math.max(20, Math.ceil(T * 5)));
      const saltar = (t) => new Promise((si) => { let q = 0; const fin = () => { clearTimeout(q); si(); }; v.onseeked = fin; q = setTimeout(fin, 3000); v.currentTime = t; });
      const uno = async (i) => { const b = await createImageBitmap(v); try { await cada(b, b.width, b.height); } finally { b.close(); } avisar((n + 90 * (i + 1) / pasos) / total); };
      // Saltar de foto en foto es lo más rápido si el vídeo tiene muchas imágenes completas; si no, se
      // reproduce seguido y deprisa, y se mira la imagen que toque.
      let t = performance.now(); await saltar(T * 0.9); await saltar(T * 0.4); t = (performance.now() - t) / 2;
      if (t < 90 || !v.requestVideoFrameCallback) for (let i = 0; i < pasos; i++) { await saltar(T * (i + 0.5) / pasos); await uno(i); }
      else {
        await saltar(0); v.playbackRate = Math.min(4, Math.max(1, T / (pasos * 0.13)));
        await new Promise((si, no) => {
          let i = 0; let vivo = 0; const fin = (e) => { clearInterval(vivo); v.pause(); if (e instanceof Error) no(e); else si(); }; v.onended = () => fin(); let ultimo = performance.now(); vivo = setInterval(() => { if (performance.now() - ultimo > 8000) fin(); }, 1000);
          const mira = async (_, { mediaTime }) => { ultimo = performance.now(); try { if (mediaTime >= T * i / pasos) { i = Math.floor(mediaTime / T * pasos) + 1; await uno(i - 1); } } catch (e) { fin(e); return; } if (v.ended || i >= pasos) fin(); else v.requestVideoFrameCallback(mira); };
          v.requestVideoFrameCallback(mira); v.play().catch(fin);
        });
      }
      n += 90;
    } finally { URL.revokeObjectURL(v.src); v.removeAttribute("src"); v.load(); }
  }
  for (const f of fotos) { const b = await createImageBitmap(f, { imageOrientation: "from-image" }); await cada(b, b.width, b.height); b.close(); avisar(++n / total); }
}
