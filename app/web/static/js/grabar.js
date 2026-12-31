// Forja — grabar lo que se ve en un lienzo, con la voz (ADR 0054). El vídeo se queda en el aparato.
const FORMATOS = ["video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
export const sabeGrabar = () => typeof MediaRecorder !== "undefined" && Boolean(HTMLCanvasElement.prototype.captureStream);

/** Empieza a grabar `lienzo`. Devuelve `{ conVoz, parar() }`; `parar` resuelve con el fichero. */
export async function grabar(lienzo, nombre, { fps = 30, voz = true } = {}) {
  let micro = null;
  if (voz) { try { micro = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } }); } catch { /* sin permiso: sale mudo y se avisa */ } }
  const flujo = lienzo.captureStream(fps); for (const t of micro?.getAudioTracks() ?? []) flujo.addTrack(t);
  const mimeType = FORMATOS.find((f) => MediaRecorder.isTypeSupported(f)); const trozos = [];
  const g = new MediaRecorder(flujo, { mimeType, videoBitsPerSecond: 14e6, audioBitsPerSecond: 192e3 });
  g.ondataavailable = (e) => { if (e.data.size) trozos.push(e.data); }; g.start(1000);
  return {
    conVoz: Boolean(micro),
    parar: () => new Promise((si, no) => {
      g.onstop = () => { for (const t of [...flujo.getTracks(), ...(micro?.getTracks() ?? [])]) t.stop(); const tipo = (mimeType ?? "video/webm").split(";")[0]; if (!trozos.length) { no(new Error("no se grabó nada")); return; } si(new File(trozos, `${nombre}.${tipo === "video/mp4" ? "mp4" : "webm"}`, { type: tipo })); };
      g.stop();
    }),
  };
}

/** Lo comparte donde se pueda, o lo descarga. */
export async function entregar(fichero) {
  if (navigator.canShare?.({ files: [fichero] })) { try { await navigator.share({ files: [fichero] }); return "compartido"; } catch (e) { if (e.name === "AbortError") return "dejado"; } }
  const l = document.createElement("a"); l.href = URL.createObjectURL(fichero); l.download = fichero.name; l.click(); setTimeout(() => URL.revokeObjectURL(l.href), 60000);
  return "descargado";
}
