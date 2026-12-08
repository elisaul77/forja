// Forja — resistencia pensada para FDM (`/static/resistencia.html?doc=<id>`).
// Dos clics sobre la pieza: dónde está sujeta (A) y dónde va la fuerza (P).
// El cálculo (viga por secciones + anisotropía de capas) vive en
// `resistencia-core.js`; aquí solo se pinta. Rutas de lectura sin token.
// Para enlaces y capturas: `?a=x,y,z&p=x,y,z&kg=5&dir=-z&material=PLA&pieza=<nombre>`.

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { cargarPaquete, luces, VISTA_ISO } from "./escena-piezas.js?v=20261208";
import { analizarViga, direccionPorNombre, KG_A_N, MATERIALES, orientaciones, volumenDeMalla } from "./resistencia-core.js?v=20261208";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const docId = params.get("doc");
const ui = {
  estado: $("estado"), titulo: $("titulo"), escenario: $("escenario"), lienzo: $("lienzo"), guia: $("guia"),
  pieza: $("pieza"), marcarA: $("marcar-a"), marcarP: $("marcar-p"), kg: $("kg"), direccion: $("direccion"),
  material: $("material"), resultado: $("resultado"), veredicto: $("veredicto"), orientaciones: $("orientaciones"),
  critica: $("critica"), grafica: $("grafica"),
};

const renderer = new THREE.WebGLRenderer({ canvas: ui.lienzo, antialias: true, preserveDrawingBuffer: true });
renderer.setClearColor(0x12161a);
const escena = new THREE.Scene();
luces(escena);
const camara = new THREE.PerspectiveCamera(38, 1, 0.1, 10000);
camara.up.set(0, 0, 1);
const orbita = new OrbitControls(camara, ui.lienzo);
orbita.enableDamping = true;

const material = new THREE.MeshStandardMaterial({ color: 0x9aa7b4, roughness: 0.65, metalness: 0.05, transparent: true, opacity: 0.92 });
let malla = null;
let piezas = [];
let modo = "a";                       // qué marca el siguiente clic: "a" | "p" | null
const marca = { a: null, p: null, normalP: null };
const adornos = new THREE.Group();   // marcadores, flecha y sección crítica
escena.add(adornos);

function ajustar() {
  const r = ui.escenario.getBoundingClientRect();
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(Math.max(2, r.width), Math.max(2, r.height), false);
  camara.aspect = r.width / Math.max(1, r.height);
  camara.updateProjectionMatrix();
}

function elegirPieza(nombre) {
  const pieza = piezas.find((p) => p.nombre === nombre) ?? piezas[0];
  if (malla) escena.remove(malla);
  malla = new THREE.Mesh(pieza.geometria, material);
  malla.userData.pieza = pieza;
  escena.add(malla);
  const esfera = pieza.caja.getBoundingSphere(new THREE.Sphere());
  orbita.target.copy(esfera.center);
  camara.position.copy(esfera.center).addScaledVector(VISTA_ISO, esfera.radius * 3.4);
  camara.near = esfera.radius / 100;
  camara.far = esfera.radius * 40;
  camara.updateProjectionMatrix();
  marca.a = marca.p = marca.normalP = null;
  ponerModo("a");
  // Aviso si la malla no cierra bien: el cálculo por secciones lo necesita.
  const v = Math.abs(volumenDeMalla(pieza.geometria.getAttribute("position").array));
  const fiable = !Number.isFinite(pieza.volumen) || Math.abs(v - pieza.volumen) <= 0.05 * pieza.volumen;
  ui.estado.textContent = fiable ? "" : "Aviso: la malla de esta pieza no cierra bien; el resultado puede fallar.";
  calcular();
}

function ponerModo(nuevo) {
  modo = nuevo;
  ui.marcarA.setAttribute("aria-pressed", String(modo === "a"));
  ui.marcarP.setAttribute("aria-pressed", String(modo === "p"));
  ui.guia.textContent = modo === "a" ? "Toca la pieza donde está sujeta (atornillada, pegada, apoyada)."
    : modo === "p" ? "Ahora toca donde se aplica la fuerza." : "";
}

const rayo = new THREE.Raycaster();
let abajo = null;
ui.lienzo.addEventListener("pointerdown", (e) => { abajo = [e.clientX, e.clientY]; });
ui.lienzo.addEventListener("pointerup", (e) => {
  if (!abajo || Math.hypot(e.clientX - abajo[0], e.clientY - abajo[1]) > 5 || !modo || !malla) return; // fue un arrastre de cámara
  const r = ui.lienzo.getBoundingClientRect();
  rayo.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camara);
  const golpe = rayo.intersectObject(malla)[0];
  if (!golpe) return;
  if (modo === "a") { marca.a = golpe.point.clone(); ponerModo(marca.p ? null : "p"); }
  else { marca.p = golpe.point.clone(); marca.normalP = golpe.face.normal.clone(); ponerModo(marca.a ? null : "a"); }
  calcular();
});

function esfera(posicion, color, radio) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(radio, 20, 14), new THREE.MeshBasicMaterial({ color, depthTest: false }));
  m.position.copy(posicion);
  m.renderOrder = 5;
  return m;
}

const numero = (v, d = 1) => v.toLocaleString("es", { maximumFractionDigits: d, minimumFractionDigits: 0 });

function calcular() {
  adornos.clear();
  ui.resultado.hidden = true;
  if (!malla) return;
  const pieza = malla.userData.pieza;
  const radio = pieza.caja.getBoundingSphere(new THREE.Sphere()).radius;
  if (marca.a) adornos.add(esfera(marca.a, 0x4aa3ff, radio * 0.025));
  if (marca.p) adornos.add(esfera(marca.p, 0xff7a1a, radio * 0.025));
  if (!marca.a || !marca.p) return;

  const kg = Math.min(500, Math.max(0.1, Number(ui.kg.value) || 0));
  const fuerza = kg * KG_A_N;
  let dir = direccionPorNombre(ui.direccion.value);
  if (!dir) dir = marca.normalP ? marca.normalP.clone().negate().toArray() : [0, 0, -1];
  const F = dir.map((c) => c * fuerza);
  const flecha = new THREE.ArrowHelper(new THREE.Vector3(...dir), marca.p.clone().addScaledVector(new THREE.Vector3(...dir), -radio * 0.45),
    radio * 0.45, 0xff7a1a, radio * 0.12, radio * 0.06);
  flecha.line.material.depthTest = false; flecha.cone.material.depthTest = false; flecha.renderOrder = 6;
  adornos.add(flecha);

  const r = analizarViga(pieza.geometria.getAttribute("position").array, marca.a.toArray(), marca.p.toArray(), F);
  if (!r) { ui.guia.textContent = "Los dos puntos están demasiado juntos: sepáralos."; return; }
  const c = r.critica;

  // Contorno de la sección más débil, en rojo, y el punto donde empieza a ceder.
  const s = c.seccion;
  const puntos = new Float32Array((s.bordes.length / 2) * 3);
  for (let i = 0, j = 0; i < s.bordes.length; i += 2, j += 3) {
    puntos[j] = s.centroide[0] + s.e1[0] * s.bordes[i] + s.e2[0] * s.bordes[i + 1];
    puntos[j + 1] = s.centroide[1] + s.e1[1] * s.bordes[i] + s.e2[1] * s.bordes[i + 1];
    puntos[j + 2] = s.centroide[2] + s.e1[2] * s.bordes[i] + s.e2[2] * s.bordes[i + 1];
  }
  const contorno = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(puntos, 3)),
    new THREE.LineBasicMaterial({ color: 0xff5a4f, depthTest: false }));
  contorno.renderOrder = 4;
  adornos.add(contorno, esfera(new THREE.Vector3(...c.puntoCritico), 0xff5a4f, radio * 0.018));

  const orden = orientaciones(c.sigma, r.u, ui.material.value);
  const actual = orden.find((o) => o.id === "z");
  const mejor = orden[0];
  ui.veredicto.className = `veredicto ${actual.factor >= 1.5 ? "bien" : actual.factor < 1 ? "mal" : ""}`;
  const aguanta = (o) => `${numero(kg * o.factor, o.factor * kg >= 10 ? 0 : 1)} kg`;
  let frase = actual.factor < 1
    ? `Impresa como está modelada se rompería: aguanta unos ${aguanta(actual)} y le pides ${numero(kg)} kg.`
    : `Impresa como está modelada aguanta unos ${aguanta(actual)} (${numero(actual.factor)} veces lo que le pides).`;
  if (actual.cedeEntreCapas) frase += " Cedería separándose las capas.";
  if (mejor.id !== "z" && mejor.factor > actual.factor * 1.15) {
    frase += ` ${mejor.nombre.split(":")[0]} ${mejor.nombre.includes(":") ? `(${mejor.nombre.split(": ")[1]})` : ""} aguantaría ${numero(mejor.factor / actual.factor)} veces más.`;
  }
  ui.veredicto.textContent = frase;

  const tope = Math.max(...orden.map((o) => Math.min(o.factor, 20)), 1);
  ui.orientaciones.replaceChildren(...orden.map((o, i) => {
    const li = document.createElement("li");
    if (o.factor < 1) li.className = "falla";
    const nombre = document.createElement("span");
    nombre.textContent = `${i === 0 ? "★ " : ""}${o.nombre}`;
    const cifra = document.createElement("b");
    cifra.textContent = Number.isFinite(o.factor) ? `≈ ${aguanta(o)}` : "sin carga";
    const barra = document.createElement("div");
    barra.className = "barra-factor";
    const relleno = document.createElement("i");
    relleno.style.width = `${Math.min(100, (Math.min(o.factor, 20) / tope) * 100)}%`;
    barra.append(relleno);
    const detalle = document.createElement("small");
    detalle.textContent = o.cedeEntreCapas
      ? `Punto flaco: las capas (${numero(o.entreCapas)} MPa tirando de ellas, aguantan ~${MATERIALES[ui.material.value].capas}).`
      : `Trabaja el hilo (${numero(o.conElHilo)} MPa de ~${MATERIALES[ui.material.value].hilo}); las capas casi no sufren.`;
    li.append(nombre, cifra, barra, detalle);
    return li;
  }));

  const fila = (t, v) => { const dt = document.createElement("dt"); dt.textContent = t; const dd = document.createElement("dd"); dd.textContent = v; return [dt, dd]; };
  ui.critica.replaceChildren(
    ...fila("Dónde", `a ${numero(c.x)} mm de la sujeción`),
    ...fila("Área de material", `${numero(c.area)} mm²`),
    ...fila("Tracción máxima", `${numero(c.sigma)} MPa`),
    ...fila("Palanca hasta la fuerza", `${numero(r.largo - c.x)} mm`),
    ...fila("Fuerza", `${numero(kg)} kg ≈ ${numero(fuerza, 0)} N`),
  );

  // Gráfica: tracción en cada sección, de la sujeción (izquierda) a la fuerza.
  const g = ui.grafica.getContext("2d");
  const { width: W, height: H } = ui.grafica;
  g.clearRect(0, 0, W, H);
  const maximo = Math.max(c.sigma, 1e-9);
  const ancho = W / r.estaciones.length;
  r.estaciones.forEach((e, i) => {
    const alto = (e.sigma / maximo) * (H - 22);
    g.fillStyle = e === c ? "#ff5a4f" : "#5d7286";
    g.fillRect(i * ancho + 1, H - 14 - alto, Math.max(1, ancho - 2), alto);
  });
  g.fillStyle = "#a9b3bd";
  g.font = "11px system-ui, sans-serif";
  g.textBaseline = "bottom";
  g.textAlign = "left"; g.fillText("sujeción", 2, H);
  g.textAlign = "right"; g.fillText("fuerza", W - 2, H);
  ui.resultado.hidden = false;
}

for (const control of [ui.kg, ui.direccion, ui.material]) control.addEventListener("input", calcular);
ui.pieza.addEventListener("change", () => elegirPieza(ui.pieza.value));
ui.marcarA.addEventListener("click", () => ponerModo("a"));
ui.marcarP.addEventListener("click", () => ponerModo("p"));
addEventListener("resize", ajustar);
renderer.setAnimationLoop(() => { orbita.update(); renderer.render(escena, camara); });

async function arrancar() {
  ajustar();
  if (!docId) { ui.estado.textContent = "Falta el documento: ábrelo desde Forja (Inspeccionar → Resistencia para FDM)."; return; }
  const id = encodeURIComponent(docId);
  const meta = await fetch(`/documentos/${id}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const nombre = String(meta?.nombre ?? "Pieza").replace(/\.(step|stp|stl)$/i, "");
  ui.titulo.textContent = `Resistencia · ${nombre}`;
  document.title = `${nombre} · Resistencia para FDM`;
  piezas = (await cargarPaquete(`/documentos/${id}/malla?componentes=true`)).piezas;
  // De mayor a menor: lo normal es querer analizar la pieza principal.
  const orden = [...piezas].sort((a, b) => (b.volumen ?? 0) - (a.volumen ?? 0));
  ui.pieza.replaceChildren(...orden.map((p) => { const o = document.createElement("option"); o.value = p.nombre; o.textContent = p.nombre; return o; }));
  ui.pieza.parentElement.hidden = piezas.length < 2;
  if (params.get("material") in MATERIALES) ui.material.value = params.get("material");
  if (Number(params.get("kg")) > 0) ui.kg.value = params.get("kg");
  if (params.get("dir")) ui.direccion.value = params.get("dir");
  const inicial = piezas.some((p) => p.nombre === params.get("pieza")) ? params.get("pieza") : orden[0].nombre;
  ui.pieza.value = inicial;
  elegirPieza(inicial);
  const vector = (clave) => {
    const v = (params.get(clave) ?? "").split(",").map(Number);
    return v.length === 3 && v.every(Number.isFinite) ? new THREE.Vector3(...v) : null;
  };
  if (vector("a") && vector("p")) {
    marca.a = vector("a"); marca.p = vector("p");
    ponerModo(null);
    calcular();
  }
}

arrancar().catch((e) => { ui.estado.textContent = `No pude cargar la pieza: ${e.message}`; });
