// Forja — comparar el tamaño (ADR 0048): junto a la pieza, un objeto conocido a la misma escala.
import * as THREE from "three";
import { cssVarColor } from "./viewer.js?v=20261208";

const metal = (color, metalness = 0.6, roughness = 0.35) => new THREE.MeshStandardMaterial({ color, metalness, roughness });
const cilindro = (r, h, z, material, r2 = r) => {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r2, r, h, 72), material);
  m.rotation.x = Math.PI / 2; m.position.z = z + h / 2;
  return m;
};

const HACER = {
  moneda(t) { return [cilindro(23.25 / 2, 2.33, 0, metal(t.laton)), cilindro(8.2, 2.45, -0.06, metal(t.plata))]; },
  pila(t) {
    return [cilindro(7.25, 34, 0, metal(t.oscuro, 0.3, 0.45)), cilindro(7.25, 15, 34, metal(t.cobre)), cilindro(2.75, 1.5, 49, metal(t.plata))];
  },
  tarjeta(t) {
    const [w, h, r] = [85.6, 53.98, 3.18];
    const f = new THREE.Shape();
    f.moveTo(-w / 2 + r, 0); f.lineTo(w / 2 - r, 0); f.quadraticCurveTo(w / 2, 0, w / 2, r); f.lineTo(w / 2, h - r); f.quadraticCurveTo(w / 2, h, w / 2 - r, h);
    f.lineTo(-w / 2 + r, h); f.quadraticCurveTo(-w / 2, h, -w / 2, h - r); f.lineTo(-w / 2, r); f.quadraticCurveTo(-w / 2, 0, -w / 2 + r, 0);
    const cuerpo = new THREE.Mesh(new THREE.ExtrudeGeometry(f, { depth: 0.76, bevelEnabled: false, curveSegments: 12 }), metal(t.azul, 0.2, 0.5));
    const chip = new THREE.Mesh(new THREE.BoxGeometry(12, 9.5, 0.3), metal(t.laton));
    chip.position.set(-w / 2 + 16, h * 0.56, 0.8);
    const g = new THREE.Group();
    g.add(cuerpo, chip); g.rotation.x = Math.PI / 2 - 0.12; // de pie, un poco recostada
    return [g];
  },
  lata(t) {
    return [cilindro(26, 4, 0, metal(t.plata), 33.1), cilindro(33.1, 100, 4, metal(t.oxido, 0.45, 0.35)), cilindro(33.1, 9, 104, metal(t.plata), 27), cilindro(27, 2.2, 113, metal(t.plata))];
  },
  balon(t) {
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(110, 24), metal(t.claro, 0, 0.6));
    m.position.z = 110;
    // Las costuras de verdad: los doce pentágonos del icosaedro, pintados por cercanía.
    const p = m.geometry.getAttribute("position");
    const centros = [];
    const ico = new THREE.IcosahedronGeometry(1, 0).getAttribute("position");
    for (let i = 0; i < ico.count; i++) { const v = new THREE.Vector3().fromBufferAttribute(ico, i).normalize(); if (!centros.some((c) => c.distanceTo(v) < 0.1)) centros.push(v); }
    const color = new Float32Array(p.count * 3);
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).normalize(); const c = Math.max(...centros.map((x) => x.dot(v))) > 0.936 ? t.oscuro : t.claro; color.set([c.r, c.g, c.b], i * 3); }
    m.geometry.setAttribute("color", new THREE.BufferAttribute(color, 3));
    m.material.color.set(0xffffff); m.material.vertexColors = true;
    return [m];
  },
};

/** Pone (o quita, con `null`) el objeto junto a la pieza, en el mismo suelo. */
export function ponerAlLado(viewer, id) {
  if (viewer.alLado) {
    viewer.scene.remove(viewer.alLado);
    viewer.alLado.traverse((o) => { o.geometry?.dispose(); o.material?.dispose?.(); });
    viewer.alLado = null;
  }
  if (id && HACER[id] && viewer.mesh) {
    const color = (token, reserva) => cssVarColor(token, reserva);
    const g = new THREE.Group();
    g.userData.id = id;
    g.add(...HACER[id]({
      cobre: color("--fj-cobre", "#b87345"), plata: color("--fj-plata", "#cfd0d2"), laton: color("--fj-laton", "#c9a24b"), oxido: color("--fj-oxido", "#8c4a2f"),
      azul: color("--fj-pavonado", "#3d4a63"), oscuro: new THREE.Color("#24262b"), claro: new THREE.Color("#e8e6e2"),
    }));
    g.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
    viewer.scene.add(g);
    viewer.alLado = g;
    situarAlLado(viewer);
  }
  viewer.taller.sombraSucia();
  viewer.render();
}

/** Al cambiar la pieza, el objeto se aparta lo justo. */
export function situarAlLado(viewer) {
  const g = viewer.alLado;
  if (!g) return;
  g.position.set(0, 0, 0);
  const propia = new THREE.Box3().setFromObject(g);
  const caja = viewer.taller.caja;
  const hueco = Math.max(8, viewer.taller.radio * 0.18);
  g.position.set(caja.max.x + hueco - propia.min.x, (caja.min.y + caja.max.y) / 2, Math.min(viewer.taller.suelo.position.z, caja.min.z));
}

/** Esfera que abarca la pieza y lo que tiene al lado, para encuadrar las dos. */
export function esferaConAlLado(viewer) {
  const caja = viewer.taller.caja.clone();
  if (viewer.alLado) caja.union(new THREE.Box3().setFromObject(viewer.alLado));
  return caja.getBoundingSphere(new THREE.Sphere());
}
