// Forja — miniaturas de la cinta viva (ADR 0047): cada botón es tu pieza con el cambio ya
// hecho, vista desde donde la miras. Un solo contexto WebGL para todas.
import * as THREE from "three";
import { crearEntorno } from "./taller.js?v=20261208";

const FOV = 26;
let taller = null;

function abrir() {
  if (taller) return taller;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.CustomToneMapping;
  const escena = new THREE.Scene();
  escena.environment = crearEntorno(renderer).texture;
  const camara = new THREE.PerspectiveCamera(FOV, 1, 0.1, 1e5);
  camara.up.set(0, 0, 1);
  const luz = new THREE.DirectionalLight(0xffffff, 1.6);
  luz.position.set(-0.5, 0.9, 0.4);
  luz.target.position.set(0, 0, -1);
  camara.add(luz, luz.target);
  escena.add(camara);
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.5, roughness: 0.42, side: THREE.DoubleSide });
  const malla = new THREE.Mesh(new THREE.BufferGeometry(), material);
  escena.add(malla);
  return (taller = { renderer, escena, camara, malla, ancho: 0, alto: 0 });
}

/** Geometría con lo nuevo del color de acento y el resto del color de la pieza. */
export function geometriaDe({ posiciones, nuevos }, base, acento) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(posiciones, 3));
  g.computeVertexNormals();
  const color = new Float32Array(posiciones.length);
  for (let t = 0; t < nuevos.length; t++) {
    const c = nuevos[t] ? acento : base;
    for (let v = 0; v < 3; v++) color.set([c.r, c.g, c.b], t * 9 + v * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(color, 3));
  // Dónde está lo nuevo: ahí mira la miniatura.
  const caja = new THREE.Box3();
  const p = new THREE.Vector3();
  for (let t = 0; t < nuevos.length; t++) if (nuevos[t]) for (let v = 0; v < 3; v++) caja.expandByPoint(p.fromArray(posiciones, t * 9 + v * 3));
  g.userData.nuevo = caja.isEmpty() ? null : caja.getBoundingSphere(new THREE.Sphere());
  return g;
}

/** Pinta `geometria` en `lienzo` mirando a `centro` desde `direccion` (de la pieza a la cámara). */
export function pintarMini(lienzo, geometria, { direccion, centro, radio }) {
  const t = abrir();
  if (t.ancho !== lienzo.width || t.alto !== lienzo.height) {
    t.ancho = lienzo.width; t.alto = lienzo.height;
    t.renderer.setSize(t.ancho, t.alto, false);
    t.camara.aspect = t.ancho / t.alto;
  }
  const distancia = radio / Math.sin(FOV * Math.PI / 360);
  t.camara.position.copy(centro).addScaledVector(direccion, distancia);
  t.camara.near = distancia / 100;
  t.camara.far = distancia * 40;
  t.camara.lookAt(centro);
  t.camara.updateProjectionMatrix();
  t.malla.geometry = geometria;
  t.renderer.render(t.escena, t.camara);
  const c = lienzo.getContext("2d");
  c.clearRect(0, 0, lienzo.width, lienzo.height);
  c.drawImage(t.renderer.domElement, 0, 0);
}
