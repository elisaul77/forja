// Forja — simulación de impresión (ADR 0045), lo que se ve: el plato, el cabezal, el cordón
// de plástico que sale de la boquilla y la pieza a medio hacer con sus líneas de capa.
import * as THREE from "three";

/** Rampa del plástico recién salido, la misma del metal al rojo (ADR 0044). */
const BRILLO = `vec3 brilloCalor(float calor) {
  return vec3(smoothstep(0.0, 0.42, calor) * 1.05, pow(calor, 1.9) * 0.78, pow(calor, 5.0) * 0.5); }`;

/** Medidas que comparten todos los materiales de una simulación. */
export function crearUniformes() {
  return {
    uAlto: { value: 0.2 }, uAncho: { value: 0.42 },   // capa y trazo, en mm
    uPixel: { value: 1e-3 }, uFrente: { value: 1e9 }, uBanda: { value: 1 }, uCalor: { value: 0 },
  };
}

function inyectarPieza(shader) {
  Object.assign(shader.uniforms, this.userData.comunes, this.userData.propios);
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", `#include <common>
      uniform mat4 uPlaca; varying vec3 vPlaca, vNPlaca, vEjeZ, vEjeD;`)
    .replace("#include <project_vertex>", `#include <project_vertex>
      vPlaca = (uPlaca * vec4(transformed, 1.0)).xyz;
      mat3 giro = mat3(uPlaca);
      vNPlaca = giro * objectNormal;
      vEjeZ = normalMatrix * (vec3(0.0, 0.0, 1.0) * giro);
      vEjeD = normalMatrix * (vec3(0.70710678, 0.70710678, 0.0) * giro);`);
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", `#include <common>
      uniform float uAlto, uAncho, uFrente, uBanda, uCalor, uDestello;
      varying vec3 vPlaca, vNPlaca, vEjeZ, vEjeD; ${BRILLO}`)
    // Cada capa es un cordón: la normal se comba dentro de él. De lejos se funde.
    .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
      float llano = abs(normalize(vNPlaca).z);
      float capas = vPlaca.z / uAlto;
      float finas = 1.0 - smoothstep(0.34, 0.8, fwidth(capas));
      normal = normalize(normal + normalize(vEjeZ) * (fract(capas) - 0.5) * 1.05 * finas * (1.0 - smoothstep(0.6, 0.97, llano)));
      float pasadas = (vPlaca.x + vPlaca.y) * 0.70710678 / uAncho;
      float vetas = 1.0 - smoothstep(0.34, 0.8, fwidth(pasadas));
      normal = normalize(normal + normalize(vEjeD) * (fract(pasadas) - 0.5) * 0.5 * vetas * smoothstep(0.97, 0.995, llano));`)
    .replace("#include <opaque_fragment>", `
      // El interior se ve hueco y oscuro: por detrás de una cara siempre hay dentro.
      if (!gl_FrontFacing) outgoingLight = diffuseColor.rgb * 0.07;
      else {
        float calor = max(uCalor * exp(-max(uFrente - vPlaca.z, 0.0) / uBanda), uDestello);
        outgoingLight = mix(outgoingLight, brilloCalor(calor), smoothstep(0.05, 0.6, calor));
      }
      #include <opaque_fragment>`);
}

/** Plástico impreso. `placa` lleva la pieza a su sitio en el plato: ahí viven las capas. */
export function materialImpreso(color, comunes, corte) {
  const material = new THREE.MeshStandardMaterial({
    color, metalness: 0, roughness: 0.46, side: THREE.DoubleSide, clippingPlanes: [corte], clipShadows: true,
  });
  material.userData = { comunes, propios: { uPlaca: { value: new THREE.Matrix4() }, uDestello: { value: 0 } } };
  material.onBeforeCompile = inyectarPieza;
  return material;
}

/** Caja centrada con cantos suaves (el visor no incluye RoundedBoxGeometry). */
function cajaSuave(w, d, h, canto, esquina = canto) {
  const x = w / 2 - canto; const y = d / 2 - canto;
  const r = Math.min(Math.max(esquina - canto, 0.01), x, y);
  const f = new THREE.Shape();
  f.moveTo(-x + r, -y);
  f.lineTo(x - r, -y); f.absarc(x - r, -y + r, r, -Math.PI / 2, 0);
  f.lineTo(x, y - r); f.absarc(x - r, y - r, r, 0, Math.PI / 2);
  f.lineTo(-x + r, y); f.absarc(-x + r, y - r, r, Math.PI / 2, Math.PI);
  f.lineTo(-x, -y + r); f.absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5);
  return new THREE.ExtrudeGeometry(f, { depth: h - 2 * canto, bevelSize: canto, bevelThickness: canto, bevelSegments: 3, curveSegments: 6 })
    .translate(0, 0, -h / 2 + canto);
}

// ---------------- Cordón ----------------

const PERFIL = 5;
function geometriaCordon() {
  const g = new THREE.InstancedBufferGeometry();
  const p = [];
  const indices = [];
  for (const t of [0, 1]) for (let j = 0; j < PERFIL; j++) {
    const a = Math.PI * j / (PERFIL - 1);
    p.push(t, Math.cos(a), Math.sin(a));
  }
  for (let j = 0; j < PERFIL - 1; j++) indices.push(j, j + 1, PERFIL + j, j + 1, PERFIL + j + 1, PERFIL + j);
  g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
  g.setIndex(indices);
  return g;
}

function inyectarCordon(shader) {
  Object.assign(shader.uniforms, this.userData.comunes, this.userData.propios);
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", `#include <common>
      attribute vec4 aSeg; attribute vec2 aLargo; attribute vec3 aColor;
      uniform float uAvance, uGrueso, uAncho, uCola, uPixel; varying float vEdad; varying vec3 vColorHilo;`)
    .replace("#include <beginnormal_vertex>", `
      vec2 eje = aSeg.zw - aSeg.xy; float l = max(length(eje), 1e-5); eje /= l;
      vec2 lado = vec2(-eje.y, eje.x);
      // Cuando un trazo mide menos de un par de píxeles se aplana y se ensancha: así no hay muaré.
      float lejos = smoothstep(0.25, 0.75, uPixel * length((modelViewMatrix * vec4(aSeg.xy, 0.0, 1.0)).xyz) / uAncho);
      vec3 objectNormal = normalize(mix(vec3(lado * position.y, position.z + 0.12), vec3(0.0, 0.0, 1.0), lejos));`)
    .replace("#include <begin_vertex>", `
      float hecho = clamp((uAvance - aLargo.x) / max(aLargo.y - aLargo.x, 1e-5), 0.0, 1.0);
      float existe = step(aLargo.x, uAvance);
      vec2 punto = aSeg.xy + eje * (position.x * hecho * l + (position.x * 2.0 - 1.0) * uAncho * 0.36);
      vec3 transformed = vec3(punto + lado * position.y * uAncho * mix(0.5, 0.72, lejos), position.z * uGrueso) * existe;
      vEdad = max(uAvance - mix(aLargo.x, aLargo.y, position.x * hecho), 0.0) / uCola;
      vColorHilo = aColor;`);
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", `#include <common>
      uniform float uCalorHilo; varying float vEdad; varying vec3 vColorHilo; ${BRILLO}`)
    .replace("#include <color_fragment>", "diffuseColor.rgb = vColorHilo;")
    .replace("#include <opaque_fragment>", `
      float calor = uCalorHilo * exp(-vEdad);
      outgoingLight = mix(outgoingLight, brilloCalor(calor), smoothstep(0.03, 0.4, calor));
      #include <opaque_fragment>`);
}

/** Los trazos de una capa, dibujados hasta donde ha llegado la boquilla. */
export class Cordon {
  constructor(comunes) {
    this.propios = { uAvance: { value: 0 }, uGrueso: { value: 0.2 }, uCola: { value: 60 }, uCalorHilo: { value: 1 } };
    const material = new THREE.MeshStandardMaterial({ metalness: 0, roughness: 0.42, side: THREE.DoubleSide });
    material.userData = { comunes, propios: this.propios };
    material.onBeforeCompile = inyectarCordon;
    this.malla = new THREE.Mesh(geometriaCordon(), material);
    this.malla.frustumCulled = false;
    this.malla.receiveShadow = true;
    this.malla.visible = false;
  }

  /** `recorrido` de impresion-core más `colores` (rgb lineal por trazo). */
  cargar(recorrido, z, grueso) {
    const n = recorrido.tipos.length;
    const g = this.malla.geometry;
    if (!this.capacidad || this.capacidad < n) {
      this.capacidad = Math.max(1024, Math.ceil(n * 1.3));
      g.dispose(); // three no redimensiona un buffer ya subido
      g.setAttribute("aSeg", new THREE.InstancedBufferAttribute(new Float32Array(this.capacidad * 4), 4));
      g.setAttribute("aLargo", new THREE.InstancedBufferAttribute(new Float32Array(this.capacidad * 2), 2));
      g.setAttribute("aColor", new THREE.InstancedBufferAttribute(new Float32Array(this.capacidad * 3), 3));
    }
    const largo = g.getAttribute("aLargo");
    for (let i = 0; i < n; i++) { largo.array[i * 2] = recorrido.largo[i]; largo.array[i * 2 + 1] = recorrido.largo[i + 1]; }
    g.getAttribute("aSeg").array.set(recorrido.segs);
    g.getAttribute("aColor").array.set(recorrido.colores);
    for (const nombre of ["aSeg", "aLargo", "aColor"]) g.getAttribute(nombre).needsUpdate = true;
    g.instanceCount = n;
    this.malla.position.z = z;
    this.propios.uGrueso.value = grueso;
    this.malla.visible = n > 0;
  }

  dispose() { this.malla.geometry.dispose(); this.malla.material.dispose(); }
}

// ---------------- Plato ----------------

/** Lámina de impresión: grano, cuadros de 10 mm y sus medidas en el borde. */
function texturaPlato(ancho, fondo, { base, linea, letra }) {
  const px = 5;
  const lienzo = document.createElement("canvas");
  lienzo.width = ancho * px; lienzo.height = fondo * px;
  const c = lienzo.getContext("2d");
  c.fillStyle = base; c.fillRect(0, 0, lienzo.width, lienzo.height);
  const d = c.getImageData(0, 0, lienzo.width, lienzo.height);
  let s = 11;
  for (let i = 0; i < d.data.length; i += 4) {
    s = (s * 16807) % 2147483647;
    const r = s / 2147483647;
    const g = (r - 0.5) * 16 + (r > 0.985 ? 26 : 0);
    d.data[i] += g; d.data[i + 1] += g; d.data[i + 2] += g;
  }
  c.putImageData(d, 0, 0);
  c.strokeStyle = linea;
  for (let x = 10; x < ancho; x += 10) {
    c.globalAlpha = x % 50 ? 0.16 : 0.42; c.lineWidth = x % 50 ? 1 : 1.6;
    c.beginPath(); c.moveTo(x * px, 8 * px); c.lineTo(x * px, (fondo - 14) * px); c.stroke();
  }
  for (let y = 10; y < fondo - 10; y += 10) {
    c.globalAlpha = y % 50 ? 0.16 : 0.42; c.lineWidth = y % 50 ? 1 : 1.6;
    c.beginPath(); c.moveTo(8 * px, y * px); c.lineTo((ancho - 8) * px, y * px); c.stroke();
  }
  c.globalAlpha = 0.85; c.fillStyle = letra; c.textBaseline = "alphabetic";
  c.font = `600 ${6 * px}px "Inter Tight", sans-serif`;
  c.fillText("Forja", 9 * px, (fondo - 5) * px);
  c.font = `500 ${4.4 * px}px "Inter Tight", sans-serif`; c.textAlign = "right"; c.globalAlpha = 0.6;
  c.fillText(`${ancho} × ${fondo} mm`, (ancho - 9) * px, (fondo - 5) * px);
  const t = new THREE.CanvasTexture(lienzo);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export const GRUESO_PLATO = 14;

/** Plato con su base. El origen está en la esquina de la superficie de impresión. */
export function crearPlatos(ancho, fondo, colores) {
  const textura = texturaPlato(ancho, fondo, colores);
  const lamina = new THREE.MeshStandardMaterial({ map: textura, metalness: 0.15, roughness: 0.62, transparent: true });
  const canto = new THREE.MeshStandardMaterial({ color: colores.canto, metalness: 0.75, roughness: 0.4, transparent: true });
  const gLamina = new THREE.PlaneGeometry(ancho, fondo);
  const gBase = cajaSuave(ancho + 5, fondo + 5, 4, 0.8, 6);
  const gPie = cajaSuave(ancho * 0.82, fondo * 0.82, GRUESO_PLATO - 5, 1.2, 8);
  const avisoG = new THREE.BufferGeometry().setFromPoints([[0, 0], [ancho, 0], [ancho, fondo], [0, fondo], [0, 0]].map(([x, y]) => new THREE.Vector3(x, y, 0.15)));
  const aviso = new THREE.LineBasicMaterial({ color: colores.aviso, toneMapped: false, transparent: true });
  return {
    materiales: [lamina, canto, aviso],
    crear(cabe) {
      const grupo = new THREE.Group();
      const m = new THREE.Mesh(gLamina, lamina);
      m.position.set(ancho / 2, fondo / 2, -0.02);
      m.receiveShadow = true;
      const b = new THREE.Mesh(gBase, canto);
      b.position.set(ancho / 2, fondo / 2, -2.1);
      const p = new THREE.Mesh(gPie, canto);
      p.position.set(ancho / 2, fondo / 2, -4 - (GRUESO_PLATO - 5) / 2);
      b.castShadow = p.castShadow = b.receiveShadow = true;
      grupo.add(m, b, p);
      if (!cabe) grupo.add(new THREE.Line(avisoG, aviso));
      return grupo;
    },
    dispose() { for (const o of [textura, lamina, canto, aviso, gLamina, gBase, gPie, avisoG]) o.dispose(); },
  };
}

// ---------------- Cabezal ----------------

/** Cabezal con la punta de la boquilla en el origen, y su guía. */
export function crearCabezal(colores) {
  const usados = [];
  const mat = (o) => { const m = new THREE.MeshStandardMaterial({ transparent: true, ...o }); usados.push(m); return m; };
  const laton = mat({ color: colores.laton, metalness: 0.9, roughness: 0.28 });
  const metal = mat({ color: colores.metal, metalness: 0.85, roughness: 0.32 });
  const oscuro = mat({ color: colores.carcasa, metalness: 0.1, roughness: 0.5 });
  const acento = mat({ color: colores.acento, metalness: 0, roughness: 0.45 });
  const punta = mat({ color: 0x000000, emissive: colores.acento, emissiveIntensity: 2.4 });
  const cabeza = new THREE.Group();
  const poner = (g, m, x, y, z, destino = cabeza) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.castShadow = true; destino.add(o); usados.push(g); return o; };
  const giro = (g) => g.rotateX(Math.PI / 2); // los cilindros nacen a lo largo de Y
  poner(giro(new THREE.CylinderGeometry(1.1, 0.45, 1.2, 20)), punta, 0, 0, 0.6);
  poner(giro(new THREE.CylinderGeometry(3.6, 1.1, 3.4, 24)), laton, 0, 0, 2.9);
  poner(giro(new THREE.CylinderGeometry(4, 4, 2.6, 6)), laton, 0, 0, 5.9);
  poner(cajaSuave(20, 14, 9, 1, 1.6), metal, 1, 0, 11.6);
  poner(giro(new THREE.CylinderGeometry(3, 3, 5, 20)), metal, 0, 0, 18);
  poner(cajaSuave(34, 26, 38, 2.4, 6), oscuro, 0, 2, 39);
  const aro = poner(new THREE.TorusGeometry(11, 1.1, 14, 48).rotateX(Math.PI / 2), acento, 0, -13.2, 39);
  aro.castShadow = false;
  const aspas = new THREE.Group();
  aspas.position.set(0, -13, 39);
  const aspa = new THREE.BoxGeometry(3.4, 0.6, 8.4).translate(0, 0, 5.6).rotateY(0.18);
  for (let i = 0; i < 7; i++) { const a = new THREE.Mesh(aspa, metal); a.rotation.y = i * Math.PI * 2 / 7; aspas.add(a); }
  usados.push(aspa);
  cabeza.add(aspas);
  // Hilo que entra por arriba.
  const hilo = poner(giro(new THREE.CylinderGeometry(0.9, 0.9, 120, 10)), acento, 0, 2, 116);
  hilo.castShadow = false;
  const guia = new THREE.Mesh(new THREE.BoxGeometry(1, 7, 10), oscuro);
  usados.push(guia.geometry);
  guia.castShadow = true;
  cabeza.scale.setScalar(0.78);
  return {
    cabeza, guia, aspas, materiales: usados.filter((o) => o.isMaterial), velo: [oscuro, acento, metal],
    dispose() { for (const o of usados) o.dispose(); },
  };
}
