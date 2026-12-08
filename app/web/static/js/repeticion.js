// Forja — repetición del diseño (`/static/repeticion.html?doc=<id>`): reproduce
// cómo nació la pieza, paso a paso del historial, con cámara en órbita
// continua y un subtítulo que dice qué cambió. Solo rutas de lectura sin
// token: `/ramas`, `/ramas/{rama}/pasos` y `/comparar/malla?ref=<sha>`.
// «Grabar vídeo» graba el lienzo (con los subtítulos pintados encima) a WebM.
// `?t=<n>` abre parado en el fotograma n (para capturas).

import * as THREE from "three";
import { cargarPaquete, cajaDe, colorDePieza, luces } from "./escena-piezas.js?v=20261208";
import { describirCambio, fotogramas, partirLineas, porque } from "./repeticion-core.js?v=20261208";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const docId = params.get("doc");
const ui = {
  estado: $("estado"), titulo: $("titulo"), escenario: $("escenario"), lienzo: $("lienzo"),
  contador: $("contador"), frase: $("frase"), motivo: $("motivo"),
  reproducir: $("reproducir"), anterior: $("anterior"), siguiente: $("siguiente"),
  linea: $("linea"), velocidad: $("velocidad"), grabar: $("grabar"), formato: $("formato"),
};

const SEGUNDOS_POR_PASO = 2.2;
const MAX_PASOS = 150;

const renderer = new THREE.WebGLRenderer({ canvas: ui.lienzo, antialias: true, alpha: false, preserveDrawingBuffer: true });
renderer.setClearColor(0x12161a);
const escena = new THREE.Scene();
luces(escena);
const camara = new THREE.PerspectiveCamera(38, 16 / 9, 0.1, 10000);
camara.up.set(0, 0, 1);
const grupo = new THREE.Group();
escena.add(grupo);

// Lienzo 2D donde se compone lo que se graba: imagen 3D + subtítulos.
const composicion = document.createElement("canvas");
const pincel = composicion.getContext("2d");

let cuadros = [];          // [{ sha, mensaje, piezas, cambio, caja }]
let actual = -1;
let reproduciendo = false;
let reloj = 0;             // segundos dentro del paso actual
let azimut = -0.9;
const objetivo = new THREE.Vector3();
let distancia = 100;
const objetivoMeta = new THREE.Vector3();
let distanciaMeta = 100;
let grabadora = null;
const colorDe = new Map(); // nombre -> índice estable de color
let destellos = [];        // materiales que se están apagando

function tamanoDeSalida() {
  if (grabadora) {
    const [w, h] = ui.formato.value.split("x").map(Number);
    return { w, h };
  }
  const r = ui.escenario.getBoundingClientRect();
  return { w: Math.max(2, Math.floor(r.width)), h: Math.max(2, Math.floor(r.height)) };
}

function ajustarLienzo() {
  const { w, h } = tamanoDeSalida();
  renderer.setPixelRatio(grabadora ? 1 : Math.min(devicePixelRatio, 2));
  renderer.setSize(w, h, false);
  ui.lienzo.style.aspectRatio = `${w} / ${h}`;
  ui.lienzo.style.width = grabadora ? "auto" : "100%";
  ui.lienzo.style.height = grabadora ? "100%" : "100%";
  camara.aspect = w / h;
  camara.updateProjectionMatrix();
  composicion.width = w;
  composicion.height = h;
}

function nucleo(pieza) {
  return { nombre: pieza.nombre, volumen: pieza.volumen, min: pieza.caja.min.toArray(), max: pieza.caja.max.toArray() };
}

function mostrar(indice, animar = true) {
  if (indice < 0 || indice >= cuadros.length) return;
  actual = indice;
  reloj = 0;
  const cuadro = cuadros[indice];
  for (const hijo of grupo.children) hijo.material.dispose();
  grupo.clear();
  destellos = [];
  const resaltadas = new Set([...cuadro.cambio.nuevas, ...cuadro.cambio.crecen, ...cuadro.cambio.encogen, ...cuadro.cambio.movidas]);
  for (const pieza of cuadro.piezas) {
    if (!colorDe.has(pieza.nombre)) colorDe.set(pieza.nombre, colorDe.size);
    const material = new THREE.MeshStandardMaterial({
      color: colorDePieza(colorDe.get(pieza.nombre)), roughness: 0.6, metalness: 0.05,
      emissive: 0xff7a1a, emissiveIntensity: 0, transparent: true, opacity: 1,
    });
    if (animar && indice > 0 && resaltadas.has(pieza.nombre)) {
      material.emissiveIntensity = 0.9;
      if (cuadro.cambio.nuevas.includes(pieza.nombre)) material.opacity = 0;
      destellos.push(material);
    }
    grupo.add(new THREE.Mesh(pieza.geometria, material));
  }
  const esfera = cuadro.caja.getBoundingSphere(new THREE.Sphere());
  objetivoMeta.copy(esfera.center);
  const vertical = THREE.MathUtils.degToRad(camara.fov / 2);
  const horizontal = Math.atan(Math.tan(vertical) * camara.aspect);
  distanciaMeta = Math.max(esfera.radius, 1) / Math.sin(Math.min(vertical, horizontal)) * 1.12;
  if (!animar) { objetivo.copy(objetivoMeta); distancia = distanciaMeta; }
  ui.contador.textContent = `PASO ${indice + 1} DE ${cuadros.length}`;
  ui.frase.textContent = cuadro.cambio.texto;
  ui.motivo.textContent = cuadro.motivo;
  ui.linea.value = String(indice);
}

function pintarComposicion() {
  const { width: w, height: h } = composicion;
  pincel.drawImage(ui.lienzo, 0, 0, w, h);
  const cuadro = cuadros[actual];
  if (!cuadro) return;
  const base = Math.min(w, h);
  const sombra = pincel.createLinearGradient(0, h * 0.62, 0, h);
  sombra.addColorStop(0, "rgba(0,0,0,0)");
  sombra.addColorStop(1, "rgba(0,0,0,0.72)");
  pincel.fillStyle = sombra;
  pincel.fillRect(0, h * 0.62, w, h * 0.38);
  pincel.textAlign = "center";
  pincel.textBaseline = "alphabetic";
  const cuerpo = Math.round(base * 0.045);
  pincel.font = `650 ${cuerpo}px system-ui, sans-serif`;
  const lineas = partirLineas(cuadro.cambio.texto, Math.max(18, Math.floor(w / (cuerpo * 0.56))));
  const pie = h - base * 0.07 - (cuadro.motivo ? cuerpo * 0.9 : 0);
  let y = pie - (lineas.length - 1) * cuerpo * 1.2;
  pincel.fillStyle = "#ff7a1a";
  pincel.font = `700 ${Math.round(cuerpo * 0.5)}px system-ui, sans-serif`;
  pincel.fillText(`PASO ${actual + 1} DE ${cuadros.length}`, w / 2, y - cuerpo * 1.25);
  pincel.fillStyle = "#f2f4f6";
  pincel.font = `650 ${cuerpo}px system-ui, sans-serif`;
  for (const linea of lineas) { pincel.fillText(linea, w / 2, y); y += cuerpo * 1.2; }
  if (cuadro.motivo) {
    pincel.fillStyle = "#a9b3bd";
    pincel.font = `400 ${Math.round(cuerpo * 0.62)}px system-ui, sans-serif`;
    pincel.fillText(cuadro.motivo, w / 2, y - cuerpo * 0.25);
  }
  pincel.textAlign = "left";
  pincel.fillStyle = "#ff7a1a";
  pincel.font = `700 ${Math.round(cuerpo * 0.7)}px system-ui, sans-serif`;
  pincel.fillText("◈ Forja", base * 0.04, base * 0.07);
}

let ultimo = performance.now();
renderer.setAnimationLoop((ahora) => {
  const dt = Math.min(0.1, (ahora - ultimo) / 1000);
  ultimo = ahora;
  const velocidad = Number(ui.velocidad.value) || 1;
  if (reproduciendo) {
    reloj += dt * velocidad;
    azimut += dt * 0.32 * velocidad;
    if (reloj >= SEGUNDOS_POR_PASO) {
      if (actual + 1 < cuadros.length) mostrar(actual + 1);
      else { pausar(); if (grabadora) grabadora.stop(); }
    }
  }
  const suave = 1 - Math.exp(-dt * 3.2);
  objetivo.lerp(objetivoMeta, suave);
  distancia += (distanciaMeta - distancia) * suave;
  for (const material of destellos) {
    material.emissiveIntensity = Math.max(0, material.emissiveIntensity - dt * 1.1 * velocidad);
    material.opacity = Math.min(1, material.opacity + dt * 2.2 * velocidad);
  }
  const elevacion = 0.52;
  camara.position.set(
    objetivo.x + distancia * Math.cos(elevacion) * Math.cos(azimut),
    objetivo.y + distancia * Math.cos(elevacion) * Math.sin(azimut),
    objetivo.z + distancia * Math.sin(elevacion),
  );
  camara.near = distancia / 200;
  camara.far = distancia * 20;
  camara.updateProjectionMatrix();
  camara.lookAt(objetivo);
  renderer.render(escena, camara);
  if (grabadora) pintarComposicion();
});

function reproducir() {
  if (actual >= cuadros.length - 1) mostrar(0, false);
  reproduciendo = true;
  ui.reproducir.textContent = "Pausa";
}
function pausar() {
  reproduciendo = false;
  ui.reproducir.textContent = "Reproducir";
}

ui.reproducir.addEventListener("click", () => (reproduciendo ? pausar() : reproducir()));
ui.anterior.addEventListener("click", () => { pausar(); mostrar(Math.max(0, actual - 1)); });
ui.siguiente.addEventListener("click", () => { pausar(); mostrar(Math.min(cuadros.length - 1, actual + 1)); });
ui.linea.addEventListener("input", () => { pausar(); mostrar(Number(ui.linea.value)); });
addEventListener("resize", () => { if (!grabadora) ajustarLienzo(); });
addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) return;
  if (e.key === " ") { e.preventDefault(); ui.reproducir.click(); }
  if (e.key === "ArrowLeft") ui.anterior.click();
  if (e.key === "ArrowRight") ui.siguiente.click();
});

ui.grabar.addEventListener("click", () => {
  if (grabadora) { grabadora.stop(); return; }
  const tipo = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((t) => window.MediaRecorder?.isTypeSupported(t));
  if (!tipo) { ui.estado.textContent = "Este navegador no puede grabar vídeo del lienzo."; return; }
  const trozos = [];
  grabadora = new MediaRecorder(composicion.captureStream(30), { mimeType: tipo, videoBitsPerSecond: 8_000_000 });
  ajustarLienzo();
  grabadora.addEventListener("dataavailable", (e) => { if (e.data.size) trozos.push(e.data); });
  grabadora.addEventListener("stop", () => {
    const enlace = document.createElement("a");
    enlace.href = URL.createObjectURL(new Blob(trozos, { type: "video/webm" }));
    enlace.download = `${(ui.titulo.textContent || "diseno").replace(/[^\w-]+/g, "_").slice(0, 60)}-repeticion.webm`;
    enlace.click();
    setTimeout(() => URL.revokeObjectURL(enlace.href), 10_000);
    grabadora = null;
    ui.grabar.textContent = "Grabar vídeo";
    ui.formato.disabled = false;
    ui.estado.textContent = "Vídeo guardado en tus descargas (WebM).";
    ajustarLienzo();
  });
  ui.grabar.textContent = "Detener";
  ui.formato.disabled = true;
  ui.estado.textContent = "Grabando: se guarda solo al llegar al último paso.";
  mostrar(0, false);
  grabadora.start();
  reproducir();
});

async function json(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

async function arrancar() {
  ajustarLienzo();
  if (!docId) { ui.estado.textContent = "Falta el documento: abre la repetición desde Forja (Vista → Repetición del diseño)."; return; }
  const id = encodeURIComponent(docId);
  const meta = await json(`/documentos/${id}`).catch(() => null);
  const nombre = String(meta?.nombre ?? "Diseño").replace(/\.(step|stp|stl)$/i, "");
  ui.titulo.textContent = nombre;
  document.title = `${nombre} · Repetición del diseño`;
  const ramas = await json(`/documentos/${id}/ramas`);
  const rama = ramas.activa || "main";
  const { pasos } = await json(`/documentos/${id}/ramas/${encodeURIComponent(rama)}/pasos?limite=200`);
  const lista = fotogramas(pasos).slice(-MAX_PASOS);
  if (!lista.length) { ui.estado.textContent = "Este documento todavía no tiene historial que reproducir."; return; }
  let previo = null;
  for (const [i, paso] of lista.entries()) {
    ui.estado.textContent = `Preparando el paso ${i + 1} de ${lista.length}…`;
    let paquete;
    try {
      paquete = await cargarPaquete(`/documentos/${id}/comparar/malla?ref=${encodeURIComponent(paso.sha)}`);
    } catch { continue; } // un paso sin geometría legible se salta
    const datos = paquete.piezas.map(nucleo);
    cuadros.push({
      sha: paso.sha, piezas: paquete.piezas, caja: cajaDe(paquete.piezas),
      cambio: describirCambio(previo, datos), motivo: porque(paso.mensaje),
    });
    previo = datos;
    if (cuadros.length === 1) mostrar(0, false);
  }
  if (!cuadros.length) { ui.estado.textContent = "No pude leer la geometría de ningún paso."; return; }
  ui.linea.max = String(cuadros.length - 1);
  ui.reproducir.disabled = false;
  ui.grabar.disabled = false;
  ui.estado.textContent = `${cuadros.length} pasos con cambio de forma · rama ${rama}`;
  const t = Number(params.get("t"));
  if (params.has("t") && Number.isInteger(t)) mostrar(Math.min(cuadros.length - 1, Math.max(0, t)), false);
  else { mostrar(0, false); reproducir(); }
}

arrancar().catch((e) => { ui.estado.textContent = `No pude preparar la repetición: ${e.message}`; });
