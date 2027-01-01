// Forja — carga de un paquete de piezas (FJP1 o STL plano) como geometrías
// three.js separadas, y un «estudio» para sacar imágenes fijas. Lo comparten
// las páginas propias (manual de montaje, repetición del diseño, resistencia).
// Convención de Forja: milímetros, Z arriba.

import * as THREE from "three";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { decodePieceBundle } from "./piece-data.js?v=20261208";

/** Descarga `url` y devuelve `{ piezas: [{nombre, geometria, caja, volumen, triangulos}], revision }`. */
export async function cargarPaquete(url) {
  const respuesta = await fetch(url);
  if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
  return { ...leerPaquete(await respuesta.arrayBuffer()), revision: respuesta.headers.get("X-Forja-Revision") };
}

/** Lo mismo, con el paquete ya en la mano. */
export function leerPaquete(buffer) {
  const { stl, manifest } = decodePieceBundle(buffer);
  const completa = new STLLoader().parse(stl);
  const posiciones = completa.getAttribute("position").array;
  const normales = completa.getAttribute("normal").array;
  const entradas = manifest?.piezas ?? [{ nombre: "Modelo", rangos: [[0, posiciones.length / 9]], volumen: null }];
  const piezas = entradas.map((entrada) => {
    const triangulos = entrada.rangos.reduce((suma, [, cuenta]) => suma + cuenta, 0);
    const p = new Float32Array(triangulos * 9);
    const n = new Float32Array(triangulos * 9);
    let destino = 0;
    for (const [primero, cuenta] of entrada.rangos) {
      p.set(posiciones.subarray(primero * 9, (primero + cuenta) * 9), destino);
      n.set(normales.subarray(primero * 9, (primero + cuenta) * 9), destino);
      destino += cuenta * 9;
    }
    const geometria = new THREE.BufferGeometry();
    geometria.setAttribute("position", new THREE.BufferAttribute(p, 3));
    geometria.setAttribute("normal", new THREE.BufferAttribute(n, 3));
    geometria.computeBoundingBox();
    return {
      nombre: entrada.nombre,
      geometria,
      caja: geometria.boundingBox.clone(),
      volumen: Number.isFinite(entrada.volumen) ? entrada.volumen : null,
      triangulos,
    };
  });
  completa.dispose();
  return { piezas, identificadas: manifest?.identificadas === true };
}

/** Caja que envuelve a todas las piezas dadas. */
export function cajaDe(piezas) {
  const caja = new THREE.Box3();
  for (const pieza of piezas) caja.union(pieza.caja);
  return caja;
}

/** Color estable por posición (ángulo áureo), como en `app/render.py`. */
export function colorDePieza(indice) {
  return new THREE.Color().setHSL((indice * 0.61803398875) % 1, 0.55, 0.56);
}

export function luces(escena) {
  escena.add(new THREE.HemisphereLight(0xffffff, 0x8a8f96, 1.5));
  const sol = new THREE.DirectionalLight(0xffffff, 1.5);
  sol.position.set(0.5, -0.8, 1.6);
  escena.add(sol);
  const relleno = new THREE.DirectionalLight(0xffffff, 0.5);
  relleno.position.set(-1, 0.6, 0.4);
  escena.add(relleno);
}

/** Dirección isométrica habitual de Forja (cámara al frente-derecha, desde arriba). */
export const VISTA_ISO = new THREE.Vector3(1, -1, 0.8).normalize();

/** Coloca una cámara ortográfica mirando a `caja` desde `direccion`, con margen. */
export function encuadrar(camara, caja, direccion = VISTA_ISO, margen = 1.12, aspecto = 1) {
  const esfera = caja.getBoundingSphere(new THREE.Sphere());
  const radio = Math.max(esfera.radius, 1e-3) * margen;
  camara.up.set(0, 0, 1);
  camara.position.copy(esfera.center).addScaledVector(direccion, radio * 4);
  camara.lookAt(esfera.center);
  if (camara.isOrthographicCamera) {
    const ancho = aspecto >= 1 ? radio * aspecto : radio;
    const alto = aspecto >= 1 ? radio : radio / aspecto;
    camara.left = -ancho; camara.right = ancho; camara.top = alto; camara.bottom = -alto;
  }
  camara.near = radio * 0.05;
  camara.far = radio * 12;
  camara.updateProjectionMatrix();
  return esfera;
}

/**
 * Estudio fuera de pantalla: `foto(objetos, caja, direccion)` devuelve un PNG
 * (data URL) con fondo transparente. Un solo renderizador para todas las fotos.
 */
export function crearEstudio(ancho = 720, alto = 540) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(ancho, alto, false);
  const escena = new THREE.Scene();
  luces(escena);
  const camara = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  const grupo = new THREE.Group();
  escena.add(grupo);
  return {
    foto(objetos, caja, direccion = VISTA_ISO) {
      grupo.clear();
      grupo.add(...objetos);
      encuadrar(camara, caja, direccion, 1.08, ancho / alto);
      renderer.render(escena, camara);
      const url = renderer.domElement.toDataURL("image/png");
      grupo.clear();
      return url;
    },
    cerrar() { renderer.dispose(); },
  };
}
