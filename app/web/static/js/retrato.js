// Forja — el retrato de una pieza (ADR 0055): una foto pequeña con sus materiales, sola o puesta en la cabeza.
// Un solo lienzo fuera de pantalla, de una en una; se cierra cuando lleva un rato sin usarse.
import * as THREE from "three";
import { leerModelo, persona, vertices } from "./cabeza-core.js?v=20261208";
import { entenderCabeza, recordada } from "./cabeza-guardada.js?v=20261208";
import { materialDe, reflejos } from "./espejo.js?v=20261208";
import { aForja, preparar } from "./medida-core.js?v=20261208";
import { acabadoDe, sitioPara, traerPieza, vestir } from "./pieza-puesta.js?v=20261208";

const ANCHO = 640; const ALTO = 460; const OCIO_MS = 20000;
const DE_MUESTRA = { forma: [0.4, -0.6, 0.5, 0.3], escala: 1 };
const hechos = new Map(); let cola = Promise.resolve(); let estudio = null; let ocio = null; let modelo = null;

function abrir() {
  clearTimeout(ocio); ocio = setTimeout(() => { estudio?.renderer.dispose(); estudio?.renderer.forceContextLoss(); estudio = null; }, OCIO_MS);
  if (estudio) return estudio;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }); renderer.setPixelRatio(1); renderer.setSize(ANCHO, ALTO, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  const escena = new THREE.Scene(); escena.environment = reflejos(renderer, true);
  const sol = new THREE.DirectionalLight(0xfff0e0, 2.1); sol.position.set(-1.2, -2, 2.4); escena.add(sol);
  estudio = { renderer, escena, camara: new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10) }; return estudio;
}
async function cabezaDeAhora() {
  modelo ??= leerModelo(await (await fetch("/static/vendor/cara/cabeza.bin?v=20261208")).arrayBuffer());
  const m = entenderCabeza(recordada(), modelo.n) ?? DE_MUESTRA; const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(aForja(vertices(persona(modelo, m.forma), [], [], m.escala)), 3)); g.setIndex(new THREE.BufferAttribute(modelo.caras, 1)); g.computeVertexNormals();
  return { cabeza: preparar(modelo, vertices(modelo, m.forma, [], m.escala)), geometria: g };
}

/** Encuadra lo que de verdad se ve, no la esfera que lo envuelve: así una pieza alargada no sale diminuta. */
function encajar(camara, mallas, direccion, desde) {
  camara.up.set(0, 0, 1); camara.position.copy(direccion); camara.lookAt(0, 0, 0); camara.updateMatrixWorld(); const m = camara.matrixWorldInverse; const p = new THREE.Vector3(); const c = new THREE.Box3();
  for (const { geometry: g } of mallas) { const a = g.getAttribute("position"); const paso = Math.max(1, Math.floor(a.count / 20000)); for (let i = 0; i < a.count; i += paso) if (a.getZ(i) >= desde) c.expandByPoint(p.fromBufferAttribute(a, i).applyMatrix4(m)); }
  const cx = (c.min.x + c.max.x) / 2; const cy = (c.min.y + c.max.y) / 2; const alto = Math.max(c.max.y - c.min.y, (c.max.x - c.min.x) * ALTO / ANCHO, 1e-3) * 0.57; const ancho = alto * ANCHO / ALTO;
  camara.left = cx - ancho; camara.right = cx + ancho; camara.top = cy + alto; camara.bottom = cy - alto; camara.near = -c.max.z - 1000; camara.far = -c.min.z + 1000; camara.updateProjectionMatrix();
}

const lectura = document.createElement("canvas"); lectura.width = ANCHO; lectura.height = ALTO; const papel = lectura.getContext("2d", { willReadFrequently: true });
const buena = document.createElement("canvas"); buena.width = ANCHO; buena.height = ALTO;
/** Cuántos puntos hay pintados. */
function pintado(lienzo) {
  papel.clearRect(0, 0, ANCHO, ALTO); papel.drawImage(lienzo, 0, 0); const d = papel.getImageData(0, 0, ANCHO, ALTO).data; let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n;
}

async function hacer(doc, rev, puesta, nombre, rama) {
  const mallas = []; let direccion = new THREE.Vector3(0.75, -1, 0.42).normalize(); let desde = -Infinity; const { partes } = await traerPieza(doc, rev, rama);
  if (puesta) {
    const c = await cabezaDeAhora(); const { sitio } = await sitioPara(c.cabeza, doc, rev, nombre);
    for (const { geometria: g, acabado } of await vestir(c.cabeza, { doc, rev, sitio, color: "brasa" })) mallas.push(new THREE.Mesh(g, materialDe(acabado)));
    for (const { geometry: g } of mallas) { g.computeBoundingBox(); desde = Math.min(desde === -Infinity ? Infinity : desde, g.boundingBox.min.z); }
    desde = Math.min(desde, c.cabeza.s.menton[2]) - 25; mallas.push(new THREE.Mesh(c.geometria, new THREE.MeshStandardMaterial({ color: 0xb39a86, roughness: 0.66 }))); direccion = new THREE.Vector3(0.55, -1, 0.1).normalize();
  } else for (const p of partes) mallas.push(new THREE.Mesh(p.geometria, materialDe(acabadoDe(p.material, "brasa"))));
  const url = await posar(mallas, direccion, desde);
  for (const m of mallas) { m.material.dispose(); if (puesta) m.geometry.dispose(); }
  return url;
}
async function posar(mallas, direccion, desde = -Infinity) {
  const { renderer, escena, camara } = abrir(); for (const m of mallas) m.frustumCulled = false; escena.add(...mallas); encajar(camara, mallas, direccion, desde);
  // Hay controladores gráficos que, fuera de pantalla, se dejan piezas en algunas pasadas. Nunca pintan de más:
  // de ocho, vale la más completa.
  await renderer.compileAsync(escena, camara); let mejor = -1;
  for (let i = 0; i < 8; i++) { renderer.render(escena, camara); const n = pintado(renderer.domElement); if (n > mejor) { mejor = n; buena.getContext("2d").putImageData(papel.getImageData(0, 0, ANCHO, ALTO), 0, 0); } }
  const url = buena.toDataURL("image/webp", 0.86); escena.remove(...mallas); return url;
}

/** La de unas piezas que aún no son un documento: `[{ geometria, color }]`. */
export function retratoDe(piezas) {
  const turno = cola.then(async () => {
    const mallas = piezas.map((p) => new THREE.Mesh(p.geometria, materialDe({ color: p.color, metal: 0, brillo: 0.38 })));
    try { return await posar(mallas, new THREE.Vector3(0.75, -1, 0.42).normalize()); } finally { for (const m of mallas) m.material.dispose(); }
  });
  cola = turno.catch(() => {}); return turno;
}

/** La foto, como dirección de imagen. `puesta`: sobre la cabeza que haya medida en este navegador. */
export function retrato(doc, rev = "", { puesta = false, nombre = "", rama = null } = {}) {
  const clave = `${doc}·${rev}·${puesta}·${rama ?? ""}`;
  if (!hechos.has(clave)) {
    const turno = cola.then(() => hacer(doc, rev, puesta, nombre, rama)); cola = turno.catch(() => {}); turno.catch(() => hechos.delete(clave)); hechos.set(clave, turno);
    while (hechos.size > 90) hechos.delete(hechos.keys().next().value);
  }
  return hechos.get(clave);
}
