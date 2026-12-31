// Forja — el avatar (ADR 0054), parte pura: de los 52 gestos con nombre (los de ARKit, que MediaPipe da
// por cada fotograma) a lo que hace una cara de robot. Sin DOM ni three.js.
const a = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const tramo = (x, de, hasta) => a((x - de) / (hasta - de), 0, 1);

/** Lo que muestra la cara. `i` es el lado izquierdo de la persona y `d`, el derecho. */
export function expresion(g = {}) {
  const v = (n) => g[n] ?? 0; const los = (n) => ({ i: v(`${n}Left`), d: v(`${n}Right`) });
  const [parpado, abre, sonrie, triste, ceño, ceja, aprieta] = ["eyeBlink", "eyeWide", "mouthSmile", "mouthFrown", "browDown", "browOuterUp", "eyeSquint"].map(los);
  const ojo = (l) => {
    // Un guiño se cierra del todo; los dos ojos nunca quedan a medias por el ruido de la cámara.
    const cerrado = tramo(parpado[l], 0.25, 0.62);
    return { abierto: (1 - cerrado) * (1 + 0.35 * tramo(abre[l], 0.1, 0.6)), feliz: tramo(sonrie[l], 0.45, 0.8) * tramo(aprieta[l], 0.2, 0.6), ceja: 0.6 * v("browInnerUp") + 0.7 * ceja[l] - ceño[l], enfado: tramo(ceño[l], 0.15, 0.6) };
  };
  const mira = [
    (v("eyeLookOutLeft") - v("eyeLookInLeft") + v("eyeLookInRight") - v("eyeLookOutRight")) / 2,
    (v("eyeLookUpLeft") - v("eyeLookDownLeft") + v("eyeLookUpRight") - v("eyeLookDownRight")) / 2,
  ].map((x) => a(x * 1.3, -1, 1));
  const redonda = tramo(v("mouthPucker"), 0.3, 0.85) * (1 - 0.5 * tramo(v("jawOpen"), 0.2, 0.6)) + 0.6 * tramo(v("mouthFunnel"), 0.15, 0.5);
  return {
    i: ojo("i"), d: ojo("d"), mira,
    boca: { abre: a(tramo(v("jawOpen"), 0.03, 0.62) - 0.6 * tramo(v("mouthClose"), 0.1, 0.4), 0, 1), curva: a(((sonrie.i + sonrie.d) - 1.4 * (triste.i + triste.d)) / 1.4, -1, 1), lado: a((sonrie.i - sonrie.d) + (v("mouthLeft") - v("mouthRight")), -1, 1), redonda: a(redonda, 0, 1) },
    mofletes: tramo((sonrie.i + sonrie.d) / 2, 0.4, 0.85),
  };
}

/** Suaviza de un fotograma a otro: los párpados, casi nada; lo demás, lo justo para que no tiemble. */
export function suavizar(antes, ahora, k = 0.45) {
  if (!antes) return ahora;
  const mezcla = (x, y, w, clave) => (typeof y === "number" ? x + (y - x) * (clave === "abierto" || clave === "abre" ? 0.8 : w) : Array.isArray(y) ? y.map((q, i) => mezcla(x[i], q, w)) : Object.fromEntries(Object.entries(y).map(([c, q]) => [c, mezcla(x[c], q, w, c)])));
  return mezcla(antes, ahora, k);
}

/** Un muelle con freno: la antena sigue a la cabeza y se queda temblando. */
export function muelle(rigidez = 150, freno = 9) {
  let [x, y, vx, vy] = [0, 0, 0, 0];
  return (mx, my, dt) => {
    let t = a(dt, 0, 0.1);
    while (t > 0) { const h = Math.min(t, 1 / 240); t -= h; vx += ((mx - x) * rigidez - vx * freno) * h; vy += ((my - y) * rigidez - vy * freno) * h; x += vx * h; y += vy * h; }
    return [x, y];
  };
}

/** Recorte centrado de `w`×`h` con la proporción de `W`×`H`: [x, y, ancho, alto]. */
export function recorte(w, h, W, H) {
  const e = Math.min(w / W, h / H); const [cw, ch] = [W * e, H * e];
  return [(w - cw) / 2, (h - ch) / 2, cw, ch];
}
