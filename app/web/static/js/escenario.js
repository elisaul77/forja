// Forja — escenario a pantalla completa (ADR 0044 y 0045): lo que comparten la Vitrina y la
// simulación de impresión. Tapa los mandos del CAD, graba vídeo y al salir deja todo como estaba.
import { tituloDe } from "./vitrina-core.js?v=20261208";

let abierto = null;

export function cerrarEscenario(viewer = null) {
  if (abierto && (!viewer || abierto.viewer === viewer)) abierto.cerrar();
}

/**
 * Abre el escenario sobre una pestaña. `alCerrar()` suelta lo propio antes de restaurar la vista;
 * `alTecla(ev)` recibe las teclas que no son del escenario. Devuelve `null` si ya hay uno abierto.
 */
export function abrirEscenario(entrada, { etiqueta, clase = "", alCerrar, alTecla }) {
  if (abierto) return null;
  const { viewer, ficha, contenedor } = entrada;
  const app = document.querySelector(".fj-app");
  entrada.esbozo?.salir();
  entrada.adivino?.quitar();
  const previo = {
    posicion: viewer.camera.position.clone(), objetivo: viewer.controls.target.clone(),
    zoom: viewer.camera.zoom, explosion: viewer.explosion, ejes: viewer.ejes.visible,
    anotaciones: viewer._grupoAnotaciones.visible, pieza: viewer.selectedPiece, foco: document.activeElement,
  };

  const capa = document.createElement("section");
  capa.className = `fj-vitrina ${clase}`.trim();
  capa.setAttribute("aria-label", `${etiqueta} de ${tituloDe(ficha.nombre)}`);
  const mandos = document.createElement("div");
  mandos.className = "fj-vitrina__mandos";
  const boton = (texto, alPulsar, destino = mandos) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "fj-btn"; b.textContent = texto;
    b.addEventListener("click", alPulsar); destino.append(b);
    return b;
  };
  const estado = document.createElement("span");
  estado.className = "fj-vitrina__estado"; estado.setAttribute("role", "status");
  mandos.append(estado);
  capa.append(mandos);
  contenedor.append(capa);

  app.classList.add("fj-app--vitrina");
  viewer.selectPiece(null);
  viewer.ejes.visible = false;
  viewer._grupoAnotaciones.visible = false;
  if (viewer.alLado) viewer.alLado.visible = false;
  viewer.taller.parar("vuelo");
  document.documentElement.requestFullscreen?.().catch(() => {}); // sin permiso, llena la ventana

  let pausa;
  const despertar = () => {
    capa.classList.remove("is-quieta");
    clearTimeout(pausa);
    pausa = setTimeout(() => capa.classList.add("is-quieta"), 2200);
  };
  const tecla = (ev) => {
    if (ev.key === "Escape") { ev.preventDefault(); ev.stopImmediatePropagation(); cerrar(); }
    else if (alTecla?.(ev)) { ev.preventDefault(); ev.stopImmediatePropagation(); }
    else if (ev.key !== "Tab" && ev.key !== "Enter" && ev.key !== " " && !ev.target.closest?.("input")) ev.stopImmediatePropagation(); // los atajos del CAD no actúan aquí
    despertar();
  };
  const alPantalla = () => { if (!document.fullscreenElement) cerrar(); };

  // ---------------- Grabación ----------------
  let grabadora = null;
  let descartar = false;
  let botonGrabar = null;
  /** Botón «Grabar vídeo». `empezar()` rebobina y devuelve los segundos que dura (0 = hasta `terminar`). */
  function permitirGrabar({ sufijo, empezar }) {
    botonGrabar = boton("Grabar vídeo", () => (grabadora ? grabadora.stop() : iniciar()));
    function iniciar() {
      const tipo = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((t) => window.MediaRecorder?.isTypeSupported(t));
      if (!tipo) { estado.textContent = "Este navegador no puede grabar vídeo."; return; }
      const trozos = [];
      const segundos = empezar();
      let fin;
      const flujo = viewer.renderer.domElement.captureStream(60);
      grabadora = new MediaRecorder(flujo, { mimeType: tipo, videoBitsPerSecond: 16_000_000 });
      grabadora.addEventListener("dataavailable", (e) => { if (e.data.size) trozos.push(e.data); });
      grabadora.addEventListener("stop", () => {
        clearTimeout(fin);
        flujo.getTracks().forEach((p) => p.stop());
        grabadora = null;
        botonGrabar.textContent = "Grabar vídeo";
        if (descartar) return;
        const enlace = document.createElement("a");
        enlace.href = URL.createObjectURL(new Blob(trozos, { type: "video/webm" }));
        enlace.download = `${tituloDe(ficha.nombre).replace(/[^\p{L}\p{N}-]+/gu, "_").slice(0, 60)}-${sufijo}.webm`;
        enlace.click();
        setTimeout(() => URL.revokeObjectURL(enlace.href), 10_000);
        estado.textContent = "Vídeo guardado en tus descargas.";
      });
      grabadora.start(1000);
      if (segundos) fin = setTimeout(() => grabadora?.stop(), segundos * 1000);
      botonGrabar.textContent = "Terminar vídeo";
      estado.textContent = segundos ? `Grabando ${segundos} s…` : "Grabando hasta el final…";
    }
  }

  function cerrar() {
    if (abierto !== escenario) return;
    abierto = null;
    descartar = true;
    grabadora?.stop();
    clearTimeout(pausa);
    window.removeEventListener("keydown", tecla, true);
    document.removeEventListener("fullscreenchange", alPantalla);
    contenedor.removeEventListener("pointermove", despertar);
    alCerrar?.();
    viewer.taller.asentar();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    capa.remove();
    app.classList.remove("fj-app--vitrina");
    if (viewer.dispuesto) return; // la pestaña se cerró con el escenario abierto
    viewer.setExplosion(previo.explosion.factor, previo.explosion.articulaciones);
    viewer.ejes.visible = previo.ejes;
    viewer._grupoAnotaciones.visible = previo.anotaciones;
    if (viewer.alLado) viewer.alLado.visible = true;
    viewer.selectPiece(previo.pieza);
    viewer.camera.clearViewOffset();
    viewer._situarEnLoLibre();
    viewer.ajustarVista();
    viewer.camera.position.copy(previo.posicion);
    viewer.controls.target.copy(previo.objetivo);
    viewer.camera.zoom = previo.zoom;
    viewer.camera.updateProjectionMatrix();
    viewer.controls.update();
    viewer.render();
    previo.foco?.focus?.();
  }

  const escenario = {
    viewer, capa, mandos, estado, boton, cerrar, permitirGrabar,
    grabando: () => Boolean(grabadora),
    terminarGrabacion: () => grabadora?.stop(),
    /** Botón «Salir» y foco: se llama cuando ya están los demás mandos. */
    listo() {
      const salir = boton("Salir", cerrar);
      window.addEventListener("keydown", tecla, true);
      document.addEventListener("fullscreenchange", alPantalla);
      contenedor.addEventListener("pointermove", despertar);
      salir.focus({ preventScroll: true });
      despertar();
      viewer.resize();
    },
  };
  abierto = escenario;
  return escenario;
}
