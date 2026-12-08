// Forja — «En mi espacio»: la pieza a escala 1:1 en realidad aumentada (WebXR).
//
// Página propia para el teléfono (`/static/ar.html?doc=<id>`). Sin `doc` lista
// los documentos. Lee solo rutas de lectura sin token (`/documentos`,
// `/documentos/{id}/malla`). WebXR exige contexto seguro: se abre por el
// proxy HTTPS (`forja-https`, puerto 8711), no por el 8710 en claro.
//
// Convenciones: Forja trabaja en milímetros con Z arriba; WebXR en metros con
// Y arriba. `pieza` lleva la malla recentrada (centro XY en el origen, base en
// z=0), escalada 0,001 y girada -90° en X; `ancla` es lo que se posa en el
// mundo real y lo único que se mueve o gira.

import * as THREE from "three";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { alturaDeCorte, anguloPlano, envolverGrados, etiquetaAltura, etiquetaMedidas, filtrarDocumentos, MM_A_M } from "./ar-core.js?v=20261208";

const $ = (id) => document.getElementById(id);
const ui = {
  raiz: $("ui"), nombre: $("nombre"), medidas: $("medidas"), aviso: $("aviso"),
  lista: $("lista"), buscar: $("buscar"), documentos: $("documentos"),
  controles: $("controles"), corte: $("corte"), corteMm: $("corte-mm"),
  giro: $("giro"), giroGrados: $("giro-grados"),
  ctlAltura: $("ctl-altura"), altura: $("altura"), alturaCm: $("altura-cm"), fijar: $("fijar"),
  entrar: $("entrar"), salir: $("salir"), recolocar: $("recolocar"),
};

const docId = new URLSearchParams(location.search).get("doc");

function avisar(texto) { ui.aviso.textContent = texto || ""; }

// ---------------------------------------------------------------- lista
async function mostrarLista() {
  ui.lista.hidden = false;
  $("volver").hidden = true;
  let documentos = [];
  try {
    const r = await fetch("/documentos");
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    documentos = await r.json();
  } catch (e) {
    avisar(`No pude leer los documentos de Forja (${e.message}).`);
    return;
  }
  const pintar = () => {
    ui.documentos.replaceChildren(...filtrarDocumentos(documentos, ui.buscar.value).map((d) => {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = `/static/ar.html?doc=${encodeURIComponent(d.id)}`;
      const nombre = document.createElement("span");
      nombre.textContent = d.nombre;
      const formato = document.createElement("span");
      formato.textContent = d.solidos > 1 ? `${d.solidos} piezas` : (d.formato || "");
      a.append(nombre, formato);
      li.append(a);
      return li;
    }));
  };
  ui.buscar.addEventListener("input", pintar);
  pintar();
}

// ---------------------------------------------------------------- escena
const lienzo = $("lienzo");
const renderer = new THREE.WebGLRenderer({ canvas: lienzo, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.localClippingEnabled = true;
renderer.xr.enabled = true;

const escena = new THREE.Scene();
const camara = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.01, 50);
escena.add(new THREE.HemisphereLight(0xffffff, 0x4a5560, 1.6));
const sol = new THREE.DirectionalLight(0xffffff, 1.4);
sol.position.set(0.6, 1.5, 0.8);
escena.add(sol);

const ancla = new THREE.Group();
escena.add(ancla);

// Plano de corte horizontal en coordenadas de mundo: oculta lo que queda por
// encima de `constant`. Se recalcula cada cuadro porque el ancla se mueve.
const planoCorte = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
const material = new THREE.MeshStandardMaterial({
  color: 0xff7a1a, roughness: 0.55, metalness: 0.05,
  side: THREE.DoubleSide, clippingPlanes: [planoCorte], transparent: true,
});
// Interior visible al cortar: las caras traseras se pintan oscuras.
material.onBeforeCompile = (shader) => {
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <dithering_fragment>",
    "#include <dithering_fragment>\n if (!gl_FrontFacing) gl_FragColor.rgb = vec3(0.16, 0.09, 0.03);",
  );
};

const sombra = new THREE.Mesh(
  new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false }),
);
sombra.position.y = 0.0005;
ancla.add(sombra);

const reticula = new THREE.Mesh(
  new THREE.RingGeometry(0.045, 0.055, 40).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0xffffff }),
);
reticula.visible = false;
escena.add(reticula);

let tamano = new THREE.Vector3(); // mm, en ejes de Forja (x, y, z)
let alturaM = 0;

function montarPieza(geometria) {
  geometria.computeBoundingBox();
  const caja = geometria.boundingBox;
  tamano = caja.getSize(new THREE.Vector3());
  const centro = caja.getCenter(new THREE.Vector3());
  geometria.translate(-centro.x, -centro.y, -caja.min.z);
  geometria.computeVertexNormals();
  const pieza = new THREE.Mesh(geometria, material);
  pieza.scale.setScalar(MM_A_M);
  pieza.rotation.x = -Math.PI / 2;
  ancla.add(pieza);
  alturaM = tamano.z * MM_A_M;
  sombra.scale.setScalar(Math.max(tamano.x, tamano.y) * MM_A_M * 0.62);
  ui.medidas.textContent = `${etiquetaMedidas(tamano)} · tamaño real`;
  encuadrarVistaPrevia();
  pintarCorte();
}

function encuadrarVistaPrevia() {
  const radio = Math.max(tamano.length() * MM_A_M * 0.5, 0.01);
  const d = radio / Math.sin(THREE.MathUtils.degToRad(camara.fov / 2)) * 1.7;
  camara.near = d / 100;
  camara.far = d * 10;
  camara.position.set(d * 0.75, alturaM / 2 + d * 0.5, d * 0.75);
  camara.lookAt(0, alturaM * 0.15, 0);
  camara.updateProjectionMatrix();
}

function pintarCorte() {
  const fraccion = Number(ui.corte.value) / 100;
  const mm = alturaDeCorte(tamano.z, fraccion);
  ui.corteMm.textContent = fraccion >= 1 ? "entera" : `${mm.toFixed(1)} mm`;
}

// ---------------------------------------------------------------- sesión RA
let sesion = null;
let fuenteImpactos = null;
let colocada = false;
let giroManual = 0;
let fijada = false;      // con la pieza fijada, los dedos no la mueven
let elevacionM = 0;      // cuánto se levanta la pieza sobre la superficie tocada
let baseY = 0;           // altura de la superficie donde se posó
// Dedos sobre la pantalla durante la sesión: fuente de entrada -> último punto
// tocado en el plano horizontal de la pieza (null hasta el primer cuadro).
const dedos = new Map();

async function entrar() {
  avisar("");
  try {
    sesion = await navigator.xr.requestSession("immersive-ar", {
      requiredFeatures: ["hit-test"],
      optionalFeatures: ["dom-overlay"],
      domOverlay: { root: ui.raiz },
    });
  } catch (e) {
    avisar(`No se pudo abrir la cámara en realidad aumentada: ${e.message}`);
    return;
  }
  renderer.xr.setReferenceSpaceType("local");
  await renderer.xr.setSession(sesion);
  const visor = await sesion.requestReferenceSpace("viewer");
  fuenteImpactos = await sesion.requestHitTestSource({ space: visor });
  colocada = false;
  fijada = false;
  dedos.clear();
  ancla.visible = false;
  ancla.rotation.set(0, 0, 0);
  material.opacity = 0.55;
  ui.ctlAltura.hidden = false;
  pintarFijar();
  document.body.classList.add("en-ra");
  ui.entrar.hidden = true;
  ui.salir.hidden = false;
  avisar("Mueve el teléfono despacio apuntando a la mesa o al suelo.");
  sesion.addEventListener("select", alTocar);
  sesion.addEventListener("selectstart", (e) => dedos.set(e.inputSource, null));
  sesion.addEventListener("selectend", (e) => {
    dedos.delete(e.inputSource);
    // Al levantar un dedo de dos, el que queda no debe dar un salto.
    for (const fuente of dedos.keys()) dedos.set(fuente, null);
  });
  sesion.addEventListener("end", alSalir, { once: true });
}

function alTocar() {
  if (colocada || !reticula.visible) return;
  colocada = true;
  baseY = ancla.position.y - elevacionM;
  for (const fuente of dedos.keys()) dedos.set(fuente, null);
  material.opacity = 1;
  reticula.visible = false;
  ui.recolocar.hidden = false;
  ui.fijar.hidden = false;
  avisar("Arrástrala con un dedo para moverla; con dos dedos, gírala.");
  setTimeout(() => { if (ui.aviso.textContent.startsWith("Arrástrala")) avisar(""); }, 6000);
}

function alSalir() {
  fuenteImpactos?.cancel?.();
  fuenteImpactos = null;
  sesion = null;
  colocada = false;
  reticula.visible = false;
  ancla.visible = true;
  ancla.position.set(0, 0, 0);
  material.opacity = 1;
  document.body.classList.remove("en-ra");
  ui.entrar.hidden = false;
  ui.salir.hidden = true;
  ui.recolocar.hidden = true;
  ui.fijar.hidden = true;
  ui.ctlAltura.hidden = true;
  dedos.clear();
  elevacionM = 0;
  ui.altura.value = "0";
  pintarAltura();
  sombra.position.y = 0.0005;
  renderer.setSize(innerWidth, innerHeight);
  encuadrarVistaPrevia();
}

// Un toque sobre los controles no debe contar como «colocar».
ui.raiz.addEventListener("beforexrselect", (e) => {
  if (e.target !== ui.raiz) e.preventDefault();
});
ui.entrar.addEventListener("click", entrar);
ui.salir.addEventListener("click", () => sesion?.end());
ui.recolocar.addEventListener("click", () => {
  colocada = false;
  fijada = false;
  pintarFijar();
  material.opacity = 0.55;
  ui.recolocar.hidden = true;
  ui.fijar.hidden = true;
  avisar("Apunta al nuevo sitio y toca la pantalla.");
});
ui.fijar.addEventListener("click", () => {
  fijada = !fijada;
  pintarFijar();
  avisar(fijada ? "Fijada: ya no se mueve al tocar la pantalla." : "");
});
ui.altura.addEventListener("input", pintarAltura);

function pintarFijar() {
  ui.fijar.textContent = fijada ? "Soltar" : "Fijar";
  ui.fijar.setAttribute("aria-pressed", String(fijada));
}

function pintarAltura() {
  elevacionM = Number(ui.altura.value) / 100;
  ui.alturaCm.textContent = etiquetaAltura(Number(ui.altura.value));
}

// Punto donde el rayo de un dedo corta el plano horizontal de la base de la
// pieza, o null si apunta por encima del horizonte o demasiado lejos.
const origenRayo = new THREE.Vector3();
const direccionRayo = new THREE.Vector3();
const giroRayo = new THREE.Quaternion();
function puntoEnPlano(cuadro, fuente, alturaPlano) {
  const pose = cuadro.getPose(fuente.targetRaySpace, renderer.xr.getReferenceSpace());
  if (!pose) return null;
  const { position: o, orientation: q } = pose.transform;
  origenRayo.set(o.x, o.y, o.z);
  direccionRayo.set(0, 0, -1).applyQuaternion(giroRayo.set(q.x, q.y, q.z, q.w));
  if (Math.abs(direccionRayo.y) < 0.05) return null;
  const t = (alturaPlano - origenRayo.y) / direccionRayo.y;
  if (t <= 0 || t > 8) return null;
  return origenRayo.clone().addScaledVector(direccionRayo, t);
}

function moverConDedos(cuadro) {
  const fuentes = [...dedos.keys()].slice(0, 2);
  const puntos = fuentes.map((f) => puntoEnPlano(cuadro, f, ancla.position.y));
  if (puntos.some((p) => p === null)) {
    for (const f of fuentes) dedos.set(f, null);
    return;
  }
  const previos = fuentes.map((f) => dedos.get(f));
  if (previos.every((p) => p)) {
    if (fuentes.length === 1) {
      ancla.position.x += puntos[0].x - previos[0].x;
      ancla.position.z += puntos[0].z - previos[0].z;
    } else {
      // Dos dedos: el punto medio arrastra y el ángulo entre ellos gira.
      ancla.position.x += (puntos[0].x + puntos[1].x - previos[0].x - previos[1].x) / 2;
      ancla.position.z += (puntos[0].z + puntos[1].z - previos[0].z - previos[1].z) / 2;
      const delta = anguloPlano(puntos[0], puntos[1]) - anguloPlano(previos[0], previos[1]);
      const grados = envolverGrados(THREE.MathUtils.radToDeg(giroManual + delta));
      giroManual = THREE.MathUtils.degToRad(grados);
      ui.giro.value = String(Math.round(grados));
      ui.giroGrados.textContent = `${Math.round(grados)}°`;
    }
  }
  fuentes.forEach((f, i) => dedos.set(f, puntos[i]));
}
// Modos de la hoja inferior: Posar (colocar la pieza) y Probar (mirar si encaja).
const modos = [[$("modo-posar"), $("panel-posar")], [$("modo-probar"), $("panel-probar")]];
for (const [pestana, panel] of modos) {
  pestana.addEventListener("click", () => {
    for (const [p, q] of modos) {
      p.setAttribute("aria-selected", String(p === pestana));
      q.hidden = q !== panel;
    }
  });
}
ui.corte.addEventListener("input", pintarCorte);
ui.giro.addEventListener("input", () => {
  giroManual = THREE.MathUtils.degToRad(Number(ui.giro.value));
  ui.giroGrados.textContent = `${ui.giro.value}°`;
});

const posicion = new THREE.Vector3();
const orientacion = new THREE.Quaternion();
const escala = new THREE.Vector3();
const matriz = new THREE.Matrix4();

renderer.setAnimationLoop((tiempo, cuadro) => {
  if (sesion && cuadro && fuenteImpactos && !colocada) {
    const impactos = cuadro.getHitTestResults(fuenteImpactos);
    const pose = impactos.length ? impactos[0].getPose(renderer.xr.getReferenceSpace()) : null;
    if (pose) {
      matriz.fromArray(pose.transform.matrix).decompose(posicion, orientacion, escala);
      reticula.position.copy(posicion);
      reticula.quaternion.copy(orientacion);
      reticula.visible = true;
      ancla.position.copy(posicion);
      ancla.position.y += elevacionM;
      ancla.visible = true;
      if (ui.aviso.textContent.startsWith("Mueve")) avisar("Toca la pantalla para dejar la pieza aquí.");
    } else {
      reticula.visible = false;
    }
  }
  if (sesion && cuadro && colocada) {
    if (!fijada && dedos.size) moverConDedos(cuadro);
    ancla.position.y = baseY + elevacionM;
    sombra.position.y = 0.0005 - elevacionM; // la sombra se queda en la superficie
  }
  // Fuera de la sesión la pieza gira sola, como vista previa.
  ancla.rotation.y = giroManual + (sesion ? 0 : tiempo * 0.0004);
  const fraccion = Number(ui.corte.value) / 100;
  planoCorte.constant = fraccion >= 1 ? 1e6 : ancla.position.y + alturaM * fraccion;
  renderer.render(escena, camara);
});

addEventListener("resize", () => {
  if (sesion) return;
  camara.aspect = innerWidth / innerHeight;
  camara.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ---------------------------------------------------------------- arranque
async function comprobarRA() {
  if (!isSecureContext) {
    return "La realidad aumentada necesita HTTPS: abre esta página por el puerto 8711 (https://…:8711).";
  }
  if (!navigator.xr || !(await navigator.xr.isSessionSupported("immersive-ar").catch(() => false))) {
    return "Este navegador no ofrece realidad aumentada. Ábrelo en Chrome de un Android con ARCore.";
  }
  return null;
}

async function mostrarPieza() {
  ui.controles.hidden = false;
  ui.entrar.disabled = true;
  avisar("Cargando la pieza…");
  try {
    const [meta, malla] = await Promise.all([
      fetch(`/documentos/${encodeURIComponent(docId)}`).then((r) => (r.ok ? r.json() : null)),
      fetch(`/documentos/${encodeURIComponent(docId)}/malla`).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.arrayBuffer();
      }),
    ]);
    if (meta?.nombre) {
      ui.nombre.textContent = meta.nombre;
      document.title = `${meta.nombre} · Forja`;
    }
    montarPieza(new STLLoader().parse(malla));
  } catch (e) {
    avisar(`No pude cargar la pieza (${e.message}).`);
    return;
  }
  const impedimento = await comprobarRA();
  ui.entrar.disabled = Boolean(impedimento);
  avisar(impedimento || "");
}

if (docId) mostrarPieza(); else mostrarLista();
