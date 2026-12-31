// Forja — el avatar (ADR 0054): un robot de papel, o tu propio busto, que hace lo que haces tú y lleva
// puesto lo que diseñas. Tiene el tamaño de tu cabeza, así que todo le queda como a ti.
import * as THREE from "three";
import { expresion, muelle, suavizar } from "./avatar-core.js?v=20261208";
import { vertices } from "./cabeza-core.js?v=20261208";
import { materialDe, reflejos } from "./espejo.js?v=20261208";
import { suave } from "./medida-core.js?v=20261208";

export const PERSONAJES = [["robot", "Robot"], ["busto", "Tu busto"]];
/** Fondo, disco y si es para recortar luego en el editor. */
export const FONDOS = [
  { id: "kraft", nombre: "Papel", color: "#e7dcc6", disco: "#f4a24c" },
  { id: "brasa", nombre: "Brasa", color: "#e0632c", disco: "#f7c25a" },
  { id: "cielo", nombre: "Cielo", color: "#8fc7dd", disco: "#fbf3df" },
  { id: "bosque", nombre: "Bosque", color: "#1f6b4c", disco: "#f2c94c" },
  { id: "verde", nombre: "Verde para recortar", color: "#00b140", disco: null },
];
const RAD = Math.PI / 180;
// Lo cuadrada que es la cabeza del robot, a lo ancho y a lo alto: redonda como para que le entre un casco.
const [ANCHA, ALTA] = [2.5, 2.35];

/** Caja de cantos redondos: una esfera a la que se le da forma de almohada. `n`, lo cuadrada que es. */
function almohada(ancho, fondo, alto, n = 5, ny = n) {
  const g = new THREE.SphereGeometry(1, 72, 48); const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const k = (Math.abs(x) ** n + Math.abs(z) ** n) ** (1 / n) || 1; const r = Math.hypot(x, z); const [cx, cz] = r > 1e-6 ? [x / k, z / k] : [0, 0];
    const s = (r ** ny + Math.abs(y) ** ny) ** (1 / ny) || 1;
    p.setXYZ(i, cx * r / s * ancho / 2, cz * r / s * fondo / 2, y / s * alto / 2);
  }
  g.index.array.reverse(); g.computeVertexNormals();
  return g;
}
const papel = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.82, metalness: 0, envMapIntensity: 0.7, ...extra });

export class Avatar {
  /** Dibuja en `renderer`, el mismo del espejo: un teléfono no está para dos. */
  constructor(renderer) {
    this.renderer = renderer; this.escena = new THREE.Scene(); this.escena.environment = reflejos(renderer);
    this.camara = new THREE.PerspectiveCamera(24, 1, 50, 6000);
    this.sol = new THREE.DirectionalLight(0xfff4e6, 2.4); this.sol.castShadow = true; this.sol.shadow.mapSize.set(2048, 2048); this.sol.shadow.radius = 7; this.sol.shadow.bias = -0.0015; this.sol.shadow.normalBias = 1.5;
    Object.assign(this.sol.shadow.camera, { left: -420, right: 420, top: 420, bottom: -420, near: 100, far: 2400 }); this.sol.position.set(-420, -900, 860); this.sol.target.position.set(0, 0, 200);
    const contra = new THREE.DirectionalLight(0xffd2a8, 1.2); contra.position.set(520, 380, 520);
    this.telon = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.MeshBasicMaterial({ toneMapped: false })); this.telon.position.set(0, 520, 0); this.telon.rotation.x = Math.PI / 2;
    this.disco = new THREE.Mesh(new THREE.CircleGeometry(235, 96), new THREE.MeshBasicMaterial({ toneMapped: false })); this.disco.position.set(0, 500, 262); this.disco.rotation.x = Math.PI / 2;
    this.caida = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), new THREE.ShadowMaterial({ opacity: 0.16 })); this.caida.position.set(0, 490, 0); this.caida.rotation.x = Math.PI / 2; this.caida.receiveShadow = true;
    this.raiz = new THREE.Group(); this.cabeza = new THREE.Group(); this.cuerpo = new THREE.Group(); this.puesto = new THREE.Group();
    this.raiz.add(this.cabeza, this.cuerpo); this.escena.add(this.sol, this.sol.target, contra, new THREE.HemisphereLight(0xffffff, 0xd9b998, 0.9), this.telon, this.disco, this.caida, this.raiz);
    this.antena = muelle(); this.fondo(FONDOS[0]); this.personaje = "robot"; this.giro = [0, 0, 0]; this.sitio = [0, 0, 0]; this.cara = null; this.t = 0; this.meta = new THREE.Quaternion(); this.m4 = new THREE.Matrix4();
  }
  fondo(f) { this.telon.material.color.set(f.color); this.disco.visible = this.caida.visible = Boolean(f.disco); if (f.disco) this.disco.material.color.set(f.disco); }

  /** De quién es: su cabeza preparada (`medida-core`), su `persona()`, su escala y el color de su piel. */
  ponerCabeza(cabeza, quien, escala, color = null) {
    this.medidas = cabeza; this.quien = quien; this.escala = escala;
    const { s, v } = cabeza; let cima = -Infinity; for (let i = 2; i < v.length; i += 3) cima = Math.max(cima, v[i]);
    this.cuello = new THREE.Vector3(0, 10, s.menton[2] - 28); this.centro = new THREE.Vector3(0, (s.frente[1] + s.nuca[1]) / 2, (cima + s.menton[2]) / 2 + 6);
    this.hacerRobot(cabeza, cima); this.hacerBusto(color); this.elegir(this.personaje); this.encuadrar();
  }
  elegir(personaje) { this.personaje = personaje; if (!this.robot) return; this.robot.visible = this.cuerpoRobot.visible = personaje === "robot"; this.busto.visible = this.cuerpoBusto.visible = personaje === "busto"; }
  poner(partes) {
    for (const h of [...this.puesto.children]) { this.puesto.remove(h); h.geometry.dispose(); h.material.dispose(); }
    for (const { geometria, acabado } of partes) { const m = new THREE.Mesh(geometria, materialDe(acabado)); m.castShadow = m.receiveShadow = true; this.puesto.add(m); }
    this.encuadrar();
  }
  /** Que quepa lo que se lleva, y sin antena si algo la tapa. */
  encuadrar() {
    const caja = new THREE.Box3(); let tapada = false; const b = this.palo?.position;
    for (const { geometry: g } of this.puesto.children) {
      g.computeBoundingBox(); caja.union(g.boundingBox); const p = g.getAttribute("position").array;
      for (let i = 0; b && i < p.length && !tapada; i += 3) tapada = p[i + 2] > b.z - 12 && Math.hypot(p[i] - b.x, p[i + 1] - b.y) < 26;
    }
    if (this.palo) this.palo.visible = !tapada;
    this.cabe = caja.isEmpty() ? null : { ancho: 2 * Math.max(Math.abs(caja.min.x), Math.abs(caja.max.x)) + 70, techo: caja.max.z + 40 };
  }

  hacerRobot({ medidas, s }, cima) {
    for (const g of [this.robot, this.cuerpoRobot]) if (g) { g.removeFromParent(); g.traverse((o) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); }); }
    const g = this.robot = new THREE.Group(); const malla = (geo, mat, x, y, z, en = g) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; en.add(m); return m; };
    // Un poco menor que la cabeza de verdad: lo que se diseña para ella le entra.
    const ancho = medidas.ancho - 7; const fondo = s.nuca[1] - s.frente[1] - 4; const alto = cima - s.menton[2] + 2; const { y: cy, z: cz } = this.centro;
    const naranja = papel("#f08a3c"); const crema = papel("#fbf1dc"); const oscuro = papel("#3a2f2a");
    malla(almohada(ancho, fondo, alto, ANCHA, ALTA), naranja, 0, cy, cz);
    // La pantalla: una lámina que sigue la curva de la frente.
    const lienzo = document.createElement("canvas"); lienzo.width = 640; lienzo.height = 560; this.k = lienzo.getContext("2d"); this.mapa = new THREE.CanvasTexture(lienzo); this.mapa.colorSpace = THREE.SRGBColorSpace; this.mapa.anisotropy = 4;
    const [pw, ph] = [ancho * 0.8, alto * 0.58]; const pz = cz - alto * 0.06;
    const lamina = (w, h, n, sale) => { // cuadrado redondo pegado al frente
      const f = new THREE.PlaneGeometry(1, 1, 40, 36); const p = f.getAttribute("position"); const uv = f.getAttribute("uv");
      for (let i = 0; i < p.count; i++) {
        const [a, b] = [p.getX(i) * 2, p.getY(i) * 2]; const m = Math.max(Math.abs(a), Math.abs(b)); const q = (Math.abs(a) ** n + Math.abs(b) ** n) ** (1 / n) || 1; const [x, z] = [a * m / q * w / 2, b * m / q * h / 2];
        // El frente de la cabeza en ese punto: primero cuánto se ha estrechado a esa altura, luego la curva a lo ancho.
        const cerca = Math.max(0, 1 - Math.min(1, Math.abs(z + pz - cz) / (alto / 2)) ** ALTA) ** (1 / ALTA); const lado = Math.min(1, Math.abs(x) / (ancho / 2 * Math.max(cerca, 0.05)));
        p.setXYZ(i, x, -fondo / 2 * cerca * Math.max(0, 1 - lado ** ANCHA) ** (1 / ANCHA) - sale, z); uv.setXY(i, x / w + 0.5, z / h + 0.5);
      }
      f.computeVertexNormals(); return f;
    };
    malla(lamina(pw + 13, ph + 13, 5, 1.6), crema, 0, cy, pz);
    malla(lamina(pw, ph, 5, 3.4), new THREE.MeshStandardMaterial({ color: 0x0b0b10, roughness: 0.16, emissive: 0xffffff, emissiveMap: this.mapa, emissiveIntensity: 1 }), 0, cy, pz).castShadow = false;
    // Orejas: dos discos de cartón con su tornillo.
    for (const lado of [1, -1]) {
      const x = lado * (ancho / 2); const y = s.oreja[1]; const z = s.oreja[2] - 4; const o = new THREE.Group(); o.position.set(x, y, z); o.rotation.z = Math.PI / 2; g.add(o);
      const rueda = (r, h, mat, d) => { const m = malla(new THREE.CylinderGeometry(r, r, h, 48), mat, 0, -lado * d, 0, o); return m; };
      rueda(25, 9, crema, 3); rueda(17, 8, oscuro, 8); rueda(7, 6, naranja, 13);
    }
    // La antena: sale de atrás para dejar sitio a lo que se ponga encima.
    const base = new THREE.Group(); base.position.set(ancho * 0.2, cy + fondo * 0.22, cima - alto * 0.045); g.add(base); this.palo = base;
    malla(new THREE.CylinderGeometry(9, 12, 12, 32).rotateX(Math.PI / 2), oscuro, 0, 0, 0, base);
    malla(new THREE.CylinderGeometry(2.6, 2.6, 62, 16).rotateX(Math.PI / 2), crema, 0, 0, 34, base);
    this.bola = malla(new THREE.SphereGeometry(11, 32, 24), papel("#ffd25e", { emissive: 0xffa51f, emissiveIntensity: 0.55 }), 0, 0, 70, base);
    this.cabeza.add(g, this.puesto);
    const c = this.cuerpoRobot = new THREE.Group(); const cuello = s.menton[2] - 14;
    for (let i = 0; i < 5; i++) malla(new THREE.CylinderGeometry(33 + (i % 2) * 6, 33 + (i % 2) * 6, 9, 48).rotateX(Math.PI / 2), i % 2 ? crema : oscuro, 0, 14, cuello - i * 9, c);
    malla(almohada(270, 150, 330, 3.4, 3.6), naranja, 0, 18, cuello - 206, c);
    malla(almohada(122, 26, 96, 5, 5), crema, 0, -52, cuello - 150, c); this.luces = [0, 1, 2].map((i) => malla(new THREE.SphereGeometry(8, 24, 16), papel(["#e0632c", "#ffd25e", "#2f9a83"][i]), (i - 1) * 30, -66, cuello - 140, c));
    for (const lado of [1, -1]) malla(new THREE.SphereGeometry(40, 40, 28), crema, lado * 142, 18, cuello - 108, c);
    this.cuerpo.add(c);
  }
  hacerBusto(color) {
    for (const g of [this.busto, this.cuerpoBusto]) if (g) { g.removeFromParent(); g.geometry?.dispose(); g.material?.dispose(); }
    const q = this.quien; const g = new THREE.BufferGeometry(); this.piel = new Float32Array(q.n * 3); const c = new Float32Array(q.n * 3); const k = new THREE.Color("#c9a184");
    for (let i = 0; i < q.n; i++) { if (color) k.setRGB(color[i * 3] / 255, color[i * 3 + 1] / 255, color[i * 3 + 2] / 255, THREE.SRGBColorSpace); k.toArray(c, i * 3); }
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(q.n * 3), 3)); g.setAttribute("color", new THREE.BufferAttribute(c, 3)); g.setIndex(new THREE.BufferAttribute(q.caras, 1));
    this.busto = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 })); this.busto.castShadow = this.busto.receiveShadow = true; this.busto.frustumCulled = false; this.cabeza.add(this.busto);
    // Por dentro es oscuro: la boca y la nariz no dejan ver el fondo.
    const dentro = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x2a100c, side: THREE.BackSide })); dentro.frustumCulled = false; this.busto.add(dentro);
    let suelo = Infinity; for (let i = 1; i < q.base.length; i += 3) suelo = Math.min(suelo, q.base[i]); this.suelo = suelo;
    // Una peana: el busto acaba en el cuello.
    const perfil = suave([[0, 62], [46, 60], [58, 30], [66, 0], [118, -34], [132, -80], [140, -330], [0, -330]].map(([x, y]) => [x, y]), 1).map(([x, y]) => new THREE.Vector2(Math.max(0, x), y));
    this.cuerpoBusto = new THREE.Mesh(new THREE.LatheGeometry(perfil, 96).rotateX(Math.PI / 2), papel("#fbf1dc")); this.cuerpoBusto.position.set(0, 18, 24); this.cuerpoBusto.castShadow = this.cuerpoBusto.receiveShadow = true; this.cuerpo.add(this.cuerpoBusto);
  }
  posarBusto(gesto) {
    const q = this.quien; vertices(q, [], gesto, this.escala, this.piel); const p = this.busto.geometry.getAttribute("position");
    for (let i = 0; i < this.piel.length; i += 3) { p.array[i] = this.piel[i]; p.array[i + 1] = -this.piel[i + 2]; p.array[i + 2] = this.piel[i + 1] - this.suelo * this.escala; }
    p.needsUpdate = true; this.busto.geometry.computeVertexNormals();
  }

  /** La cara del robot: dos ojos de luz y una boca, dibujados según la expresión. */
  dibujarCara(e) {
    const k = this.k; const [W, H] = [k.canvas.width, k.canvas.height]; k.fillStyle = "#0b0b10"; k.fillRect(0, 0, W, H);
    const luz = "#ffe9c2"; k.fillStyle = k.strokeStyle = luz; k.lineCap = "round"; k.lineJoin = "round";
    for (const [lado, o] of [[1, e.i], [-1, e.d]]) {
      const x = W / 2 + lado * 136 + e.mira[0] * 34; const y = H * 0.37 - e.mira[1] * 26 - Math.max(0, o.ceja) * 14; const [w, h] = [84, 132 * o.abierto];
      if (o.feliz > 0.5 || h < 16) { // cerrado: contento, hacia arriba; guiño, una raya
        k.lineWidth = 20; k.beginPath(); const c = o.feliz > 0.5 ? 46 : 8; k.moveTo(x - 46, y + c / 2); k.quadraticCurveTo(x, y - c, x + 46, y + c / 2); k.stroke();
      } else {
        k.beginPath(); k.roundRect(x - w / 2, y - h / 2, w, h, Math.min(w, h) / 2); k.fill();
        k.fillStyle = "#0b0b10"; k.beginPath(); k.arc(x + e.mira[0] * 14 + 14, y - h * 0.2 - e.mira[1] * 10, Math.min(13, h * 0.16), 0, 7); k.fill(); k.fillStyle = luz;
      }
      const c = o.ceja; if (Math.abs(c) > 0.16 || o.enfado > 0.2) { k.lineWidth = 17; const cy = y - 94 - Math.max(0, c) * 34 + o.enfado * 22; k.save(); if (o.enfado > 0.2) k.strokeStyle = "#ff8a4c"; k.beginPath(); k.moveTo(x - lado * 48, cy + o.enfado * 30); k.quadraticCurveTo(x, cy - Math.max(0, c) * 24, x + lado * 48, cy - o.enfado * 14); k.stroke(); k.restore(); }
    }
    if (e.mofletes > 0.05) { k.fillStyle = `rgba(255, 122, 92, ${0.75 * e.mofletes})`; for (const l of [1, -1]) { k.beginPath(); k.ellipse(W / 2 + l * 232, H * 0.62, 40, 24, 0, 0, 7); k.fill(); } k.fillStyle = luz; }
    const b = e.boca; const [x, y] = [W / 2 + b.lado * 26, H * 0.745]; const w = 98 * (1 - 0.62 * b.redonda) * (1 + 0.28 * Math.max(0, b.curva)); const c = b.curva * 40; const abre = 6 + b.abre * 112 + b.redonda * 34;
    if (b.abre < 0.07 && b.redonda < 0.3) { k.lineWidth = 19; k.beginPath(); k.moveTo(x - w, y - c * 0.5); k.quadraticCurveTo(x, y + c * 1.3 + 2, x + w, y - c * 0.5); k.stroke(); }
    else {
      k.beginPath(); k.moveTo(x - w, y - c * 0.5); k.bezierCurveTo(x - w * 0.6, y - c * 0.5 - abre * 0.32, x + w * 0.6, y - c * 0.5 - abre * 0.32, x + w, y - c * 0.5); k.bezierCurveTo(x + w * 0.9, y + abre * 0.95, x - w * 0.9, y + abre * 0.95, x - w, y - c * 0.5); k.closePath(); k.lineWidth = 14; k.stroke(); k.fill();
      k.save(); k.clip(); k.fillStyle = "#e0532c"; k.beginPath(); k.ellipse(x, y + abre * 0.72, w * 0.62, abre * 0.4, 0, 0, 7); k.fill(); k.restore();
    }
    this.mapa.needsUpdate = true;
  }

  /** Un fotograma: `R`, el giro de la cabeza en los ejes del modelo; `giro`, sus grados (lado, arriba, ladeo); `sitio`, en mm. */
  pintar({ R, giro, sitio, gestos, gesto }, ancho, alto, dt) {
    const r = this.renderer; if (r.domElement.width !== ancho || r.domElement.height !== alto) r.setSize(ancho, alto, false);
    this.t += dt; const k = 1 - 0.5 ** (dt / 0.045);
    const q = this.cabeza.quaternion;
    if (giro) {
      this.giro = this.giro.map((x, i) => x + (giro[i] - x) * k); this.sitio = this.sitio.map((x, i) => x + (sitio[i] - x) * k * 0.6);
      // Del modelo (Y arriba, Z al frente) a Forja (Z arriba, -Y al frente).
      this.meta.setFromRotationMatrix(this.m4.set(R[0], -R[2], R[1], 0, -R[6], R[8], -R[7], 0, R[3], -R[5], R[4], 0, 0, 0, 0, 1)); q.slerp(this.meta, k);
    }
    const [lado, arriba, ladeo] = this.giro;
    this.cabeza.position.copy(this.cuello).sub(this.cuello.clone().applyQuaternion(q));
    const respira = Math.sin(this.t * 1.7) * 1.6; this.cuerpo.position.z = respira * 0.6; this.cabeza.position.z += respira; this.cuerpo.rotation.set(0, -ladeo * RAD * 0.12, lado * RAD * 0.22);
    this.raiz.position.set(this.sitio[0], this.sitio[1], this.sitio[2]);
    if (this.personaje === "robot") {
      this.cara = suavizar(this.cara, expresion(gestos ?? {}), 0.5); this.dibujarCara(this.cara);
      const [ax, ay] = this.antena(-lado * 0.9 - ladeo * 0.7, arriba * 0.9, dt); this.palo.rotation.set(-ay * RAD * 0.9 + 0.1, ax * RAD * 0.7 + 0.12, 0);
      this.bola.material.emissiveIntensity = 0.45 + 0.9 * this.cara.boca.abre;
    } else if (gesto) this.posarBusto(gesto);
    // De pie se ve hasta el pecho; tumbado, un poco más cerca.
    const c = this.camara; const a = ancho / alto; const base = a < 1 ? 610 : 440; const medio = this.centro.z - (a < 1 ? 26 : 8); const abajo = medio - base / 2;
    const alta = Math.max(base, (this.cabe?.ancho ?? 0) / a, (this.cabe?.techo ?? 0) - abajo); this.alta = this.alta ? this.alta + (alta - this.alta) * Math.min(1, dt * 4) : alta;
    const z = medio + (this.alta - base) * (a < 1 ? 0.12 : 0.4); c.aspect = a; c.position.set(0, -this.alta / 2 / Math.tan(c.fov / 2 * RAD), z + 30); c.up.set(0, 0, 1); c.lookAt(0, 0, z); c.updateProjectionMatrix();
    r.toneMappingExposure = 0.95; r.render(this.escena, c);
  }
}
