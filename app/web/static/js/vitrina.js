// Forja — Vitrina (ADR 0044): la pieza sola, a pantalla completa, para enseñarla o grabarla.
// Se forja, gira, se abre en sus piezas y se vuelve a cerrar. Al salir, todo queda como estaba.
import * as THREE from "three";
import { movimientoReducido } from "./taller.js?v=20261208";
import { MAX_PIEZAS } from "./explosion.js?v=20261208";
import { CICLO, aperturaEn, datosDe, suave, tituloDe } from "./vitrina-core.js?v=20261208";

let abierta = null;
export const vitrinaAbierta = () => Boolean(abierta);

export function abrirVitrina(entrada) {
  if (abierta) return;
  const { viewer, ficha, contenedor, ensamble } = entrada;
  const app = document.querySelector(".fj-app");
  const articulaciones = () => ensamble?.data?.articulaciones ?? [];
  const seAbre = viewer.pieces.size > 1 && viewer.pieces.size <= MAX_PIEZAS && !viewer.isolatedPiece;
  const previo = {
    posicion: viewer.camera.position.clone(), objetivo: viewer.controls.target.clone(),
    zoom: viewer.camera.zoom, explosion: viewer.explosion, ejes: viewer.ejes.visible,
    anotaciones: viewer._grupoAnotaciones.visible, pieza: viewer.selectedPiece, foco: document.activeElement,
  };

  const capa = document.createElement("section");
  capa.className = "fj-vitrina";
  capa.setAttribute("aria-label", `Vitrina de ${tituloDe(ficha.nombre)}`);
  const pie = document.createElement("div");
  pie.className = "fj-vitrina__pie";
  const titulo = document.createElement("h2");
  titulo.textContent = tituloDe(ficha.nombre);
  const lista = document.createElement("dl");
  for (const [rotulo, valor] of datosDe(ficha)) {
    const grupo = document.createElement("div");
    const dt = document.createElement("dt"); dt.textContent = rotulo;
    const dd = document.createElement("dd"); dd.textContent = valor;
    grupo.append(dt, dd); lista.append(grupo);
  }
  pie.append(titulo, lista);
  const mandos = document.createElement("div");
  mandos.className = "fj-vitrina__mandos";
  const boton = (texto, alPulsar) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "fj-btn"; b.textContent = texto;
    b.addEventListener("click", alPulsar); mandos.append(b);
    return b;
  };
  const estado = document.createElement("span");
  estado.className = "fj-vitrina__estado"; estado.setAttribute("role", "status");
  mandos.append(estado);
  const grabar = boton("Grabar vídeo", () => (grabadora ? grabadora.stop() : empezarGrabacion()));
  const salir = boton("Salir", cerrar);
  capa.append(pie, mandos);
  contenedor.append(capa);

  app.classList.add("fj-app--vitrina");
  viewer.selectPiece(null);
  viewer.ejes.visible = false;
  viewer._grupoAnotaciones.visible = false;
  viewer.taller.parar("vuelo");
  document.documentElement.requestFullscreen?.().catch(() => {}); // sin permiso, llena la ventana

  // ---------------- Cámara ----------------
  const bola = new THREE.Spherical();
  const aEsferica = () => {
    const d = viewer.camera.position.clone().sub(viewer.controls.target);
    bola.set(d.length(), Math.acos(THREE.MathUtils.clamp(d.z / d.length(), -1, 1)), Math.atan2(d.y, d.x));
  };
  let tocada = false;
  let sujeta = false;
  let anterior = 0;
  let aperturaPrevia = 0;
  let distancia = 1;
  const encuadrar = () => {
    viewer.ajustarVista([1, -1.25, 0.42]);
    distancia = viewer.camera.position.distanceTo(viewer.controls.target) * 0.92;
  };
  const aplicar = () => {
    const s = Math.sin(bola.phi);
    viewer.camera.position.copy(viewer.controls.target)
      .add(new THREE.Vector3(s * Math.cos(bola.theta), s * Math.sin(bola.theta), Math.cos(bola.phi)).multiplyScalar(bola.radius));
    viewer.controls.update();
  };
  // La pieza va un poco más arriba del centro: el pie lleva el título.
  const desplazar = () => {
    const { clientWidth: w, clientHeight: h } = contenedor;
    viewer.camera.setViewOffset(w, h, 0, h * 0.055, w, h);
  };
  const alSujetar = () => { tocada = true; sujeta = true; };
  const alSoltar = () => { sujeta = false; };
  const lienzo = viewer.renderer.domElement;
  viewer.controls.addEventListener("start", alSujetar);
  viewer.controls.addEventListener("end", alSoltar);

  const cuadro = (t) => {
    const dt = Math.min(0.1, t - anterior);
    anterior = t;
    const apertura = seAbre ? aperturaEn(t) : 0;
    if (Math.abs(apertura - viewer.explosion.factor) > 1e-4 || (apertura === 0 && viewer.explosion.factor !== 0)) {
      viewer.setExplosion(apertura, articulaciones);
    }
    if (!sujeta) {
      aEsferica();
      bola.theta += dt * 0.24;
      const abre = 1 + apertura * 0.95;
      if (tocada) bola.radius *= abre / (1 + aperturaPrevia * 0.95);
      else {
        const llegada = 1 + 0.35 * (1 - suave(t / 3.2));
        bola.radius = distancia * abre * llegada;
        bola.phi = Math.PI / 2 - (0.3 + 0.13 * Math.sin(t * 0.314 - 0.9));
      }
      aplicar();
    }
    aperturaPrevia = apertura;
    desplazar();
    return true;
  };

  let pausa;
  const despertar = () => {
    capa.classList.remove("is-quieta");
    clearTimeout(pausa);
    pausa = setTimeout(() => capa.classList.add("is-quieta"), 2200);
  };
  const alTecla = (ev) => {
    if (ev.key === "Escape") { ev.preventDefault(); ev.stopImmediatePropagation(); cerrar(); }
    else if (ev.key !== "Tab" && ev.key !== "Enter" && ev.key !== " ") ev.stopImmediatePropagation(); // los atajos del CAD no actúan aquí
    despertar();
  };
  const alPantalla = () => { if (!document.fullscreenElement) cerrar(); };

  const arrancar = () => {
    anterior = 0; aperturaPrevia = 0; tocada = false; sujeta = false;
    viewer.setExplosion(0, articulaciones);
    encuadrar();
    if (movimientoReducido()) return;
    viewer.forjar(2.4);
    viewer.taller.animar("vitrina", cuadro);
  };

  // ---------------- Grabación: un ciclo entero, desde la forja ----------------
  let grabadora = null;
  let descartar = false;
  let finGrabacion;
  function empezarGrabacion() {
    const tipo = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((t) => window.MediaRecorder?.isTypeSupported(t));
    if (!tipo) { estado.textContent = "Este navegador no puede grabar vídeo."; return; }
    const trozos = [];
    arrancar();
    const flujo = lienzo.captureStream(60);
    grabadora = new MediaRecorder(flujo, { mimeType: tipo, videoBitsPerSecond: 16_000_000 });
    grabadora.addEventListener("dataavailable", (e) => { if (e.data.size) trozos.push(e.data); });
    grabadora.addEventListener("stop", () => {
      clearTimeout(finGrabacion);
      flujo.getTracks().forEach((p) => p.stop());
      grabadora = null;
      grabar.textContent = "Grabar vídeo";
      if (descartar) return;
      const enlace = document.createElement("a");
      enlace.href = URL.createObjectURL(new Blob(trozos, { type: "video/webm" }));
      enlace.download = `${tituloDe(ficha.nombre).replace(/[^\p{L}\p{N}-]+/gu, "_").slice(0, 60)}-vitrina.webm`;
      enlace.click();
      setTimeout(() => URL.revokeObjectURL(enlace.href), 10_000);
      estado.textContent = "Vídeo guardado en tus descargas.";
    });
    grabadora.start(1000);
    finGrabacion = setTimeout(() => grabadora?.stop(), CICLO * 1000);
    grabar.textContent = "Terminar vídeo";
    estado.textContent = `Grabando ${CICLO} s…`;
  }

  function cerrar() {
    if (!abierta) return;
    abierta = null;
    descartar = true;
    grabadora?.stop();
    clearTimeout(pausa);
    viewer.taller.parar("vitrina");
    viewer.taller.asentar();
    viewer.controls.removeEventListener("start", alSujetar);
    viewer.controls.removeEventListener("end", alSoltar);
    window.removeEventListener("keydown", alTecla, true);
    document.removeEventListener("fullscreenchange", alPantalla);
    contenedor.removeEventListener("pointermove", despertar);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    capa.remove();
    app.classList.remove("fj-app--vitrina");
    if (viewer.dispuesto) return; // la pestaña se cerró con la vitrina abierta
    viewer.setExplosion(previo.explosion.factor, previo.explosion.articulaciones);
    viewer.ejes.visible = previo.ejes;
    viewer._grupoAnotaciones.visible = previo.anotaciones;
    viewer.selectPiece(previo.pieza);
    viewer.camera.clearViewOffset();
    viewer.ajustarVista();
    viewer.camera.position.copy(previo.posicion);
    viewer.controls.target.copy(previo.objetivo);
    viewer.camera.zoom = previo.zoom;
    viewer.camera.updateProjectionMatrix();
    viewer.controls.update();
    viewer.render();
    previo.foco?.focus?.();
  }

  abierta = { viewer, cerrar };
  window.addEventListener("keydown", alTecla, true);
  document.addEventListener("fullscreenchange", alPantalla);
  contenedor.addEventListener("pointermove", despertar);
  salir.focus({ preventScroll: true });
  despertar();
  viewer.resize();
  arrancar();
}

export function cerrarVitrina(viewer = null) {
  if (abierta && (!viewer || abierta.viewer === viewer)) abierta.cerrar();
}
