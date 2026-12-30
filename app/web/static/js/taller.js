// Forja — el taller donde vive la pieza (ADR 0044): entorno de luz, suelo con sombra,
// rejilla a escala y el metal incandescente que marca lo recién forjado.
// Todo es de display: no toca la geometría, ni las notas, ni lo que se exporta.
import * as THREE from "three";
import { pasoRejilla } from "./metal-core.js?v=20261208";

// Khronos PBR Neutral: comprime solo los brillos, así el color de un filamento se ve
// como es. three r160 aún no lo trae; se ocupa el hueco de CustomToneMapping.
THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace(
  "vec3 CustomToneMapping( vec3 color ) { return color; }",
  `vec3 CustomToneMapping( vec3 color ) {
    color *= toneMappingExposure;
    float x = min( color.r, min( color.g, color.b ) );
    color -= x < 0.08 ? x - 6.25 * x * x : 0.04;
    float pico = max( color.r, max( color.g, color.b ) );
    if ( pico < 0.76 ) return color;
    float nuevo = 1.0 - 0.0576 / ( pico - 0.52 );
    color *= nuevo / pico;
    return mix( vec3( nuevo ), color, 1.0 / ( 0.15 * ( pico - nuevo ) + 1.0 ) );
  }`,
);

export const movimientoReducido = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
const LEJOS = 1e9;
const SOMBRA = 0.72;
const suave = (x) => x * x * (3 - 2 * x);

/** Estudio con paneles de luz: da reflejos con forma, no un brillo plano. Z arriba. */
export function crearEntorno(renderer) {
  const escena = new THREE.Scene();
  const cuarto = new THREE.Mesh(new THREE.BoxGeometry(20, 20, 20),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.11, 0.105, 0.1), side: THREE.BackSide }));
  escena.add(cuarto);
  const panel = (x, y, z, ancho, alto, r, g, b) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(ancho, alto),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    escena.add(m);
  };
  panel(0, 0, 9.5, 11, 11, 2.6, 2.55, 2.5);      // techo
  panel(-9, -5, 3, 4, 9, 5.5, 5.6, 6.0);        // tira fría
  panel(9, -4, 2, 3, 8, 5.2, 3.6, 2.4);         // tira cálida
  panel(3, 9.5, 3, 9, 3, 3.4, 3.5, 3.9);        // contraluz
  const pmrem = new THREE.PMREMGenerator(renderer);
  const objetivo = pmrem.fromScene(escena, 0.03);
  pmrem.dispose();
  escena.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
  return objetivo;
}

/** Fondo del taller: penumbra con un resplandor de brasa. El grano evita las bandas. */
function crearFondo(centro, borde) {
  const lienzo = document.createElement("canvas");
  lienzo.width = 960; lienzo.height = 600;
  const c = lienzo.getContext("2d");
  const g = c.createRadialGradient(480, 330, 20, 480, 300, 620);
  g.addColorStop(0, centro); g.addColorStop(1, borde);
  c.fillStyle = g; c.fillRect(0, 0, 960, 600);
  const datos = c.getImageData(0, 0, 960, 600);
  let semilla = 7;
  for (let i = 0; i < datos.data.length; i += 4) {
    semilla = (semilla * 16807) % 2147483647;
    const ruido = (semilla / 2147483647 - 0.5) * 3;
    for (let k = 0; k < 3; k++) datos.data[i + k] += ruido;
  }
  c.putImageData(datos, 0, 0);
  const textura = new THREE.CanvasTexture(lienzo);
  textura.colorSpace = THREE.SRGBColorSpace;
  return textura;
}

function crearRejilla(color, acento) {
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(color) }, uAcento: { value: new THREE.Color(acento) },
      uPaso: { value: 10 }, uRadio: { value: 100 }, uCentro: { value: new THREE.Vector2() },
      uBrasa: { value: 0 },
    },
    vertexShader: `varying vec2 vXY; void main(){ vec4 m = modelMatrix * vec4(position, 1.0); vXY = m.xy;
      gl_Position = projectionMatrix * viewMatrix * m; }`,
    fragmentShader: `varying vec2 vXY; uniform vec3 uColor, uAcento; uniform float uPaso, uRadio, uBrasa; uniform vec2 uCentro;
      float linea(vec2 p, float grosor){ vec2 d = fwidth(p); vec2 g = abs(fract(p - 0.5) - 0.5) / max(d, vec2(1e-6));
        return (1.0 - min(min(g.x, g.y) / grosor, 1.0)) * (1.0 - smoothstep(0.25, 0.6, max(d.x, d.y))); }
      void main(){
        float d = length(vXY - uCentro) / uRadio;
        float borde = 1.0 - smoothstep(0.9, 3.6, d);
        float a = max(linea(vXY / uPaso, 1.0) * 0.17, linea(vXY / (uPaso * 10.0), 1.3) * 0.40) * borde;
        float brasa = uBrasa * exp(-d * d * 2.2);
        vec3 c = mix(uColor, uAcento, clamp(brasa * 1.4, 0.0, 1.0));
        a = max(a * (1.0 + brasa), brasa * 0.32);
        if (a < 0.003) discard;
        gl_FragColor = vec4(c, a);
        #include <colorspace_fragment>
      }`,
  });
  const malla = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  malla.renderOrder = -1;
  return malla;
}

/** Charco de luz bajo la pieza: sin él la sombra se pierde en la penumbra. */
function crearCharco(color) {
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uColor: { value: new THREE.Color(color) } },
    vertexShader: "varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `varying vec2 vUv; uniform vec3 uColor; void main(){ float d = length(vUv);
      gl_FragColor = vec4(uColor, 0.62 * exp(-d * d * 7.0) * smoothstep(1.0, 0.6, d));
      #include <colorspace_fragment>
    }`,
  });
  const malla = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  malla.renderOrder = -3;
  return malla;
}

const CHISPAS = 320;
function crearChispas() {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(CHISPAS * 3), 3));
  g.setAttribute("aAzar", new THREE.BufferAttribute(new Float32Array(CHISPAS * 4), 4));
  g.setAttribute("aNace", new THREE.BufferAttribute(new Float32Array(CHISPAS), 1));
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uT: { value: 0 }, uRadio: { value: 1 }, uPx: { value: 1 } },
    vertexShader: `attribute vec4 aAzar; attribute float aNace; uniform float uT, uRadio, uPx; varying float vVida;
      void main(){
        float edad = uT - aNace; float dura = 0.45 + aAzar.w * 0.75;
        vVida = edad < 0.0 ? 0.0 : clamp(1.0 - edad / dura, 0.0, 1.0);
        float ang = aAzar.x * 6.2831853; float v = uRadio * (0.25 + aAzar.y * 0.75);
        vec3 p = position + vec3(cos(ang) * v, sin(ang) * v, uRadio * (0.35 + aAzar.z * 0.95)) * edad
               - vec3(0.0, 0.0, uRadio * 1.15) * edad * edad;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = vVida > 0.0 ? uPx * (1.6 + aAzar.w * 2.6) * (0.4 + 0.6 * vVida) : 0.0;
        if (vVida <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: `varying float vVida; void main(){ float r = length(gl_PointCoord - 0.5) * 2.0;
      float a = smoothstep(1.0, 0.0, r); vec3 c = mix(vec3(1.0, 0.24, 0.03), vec3(1.0, 0.86, 0.5), vVida * a);
      gl_FragColor = vec4(c * a * min(1.0, vVida * 2.0), 1.0); }`,
  });
  const p = new THREE.Points(g, m);
  p.frustumCulled = false;
  p.visible = false;
  return p;
}

/** Función única: three agrupa programas por su texto, así 1700 piezas comparten uno. */
function inyectarCalor(shader) {
  Object.assign(shader.uniforms, this.userData.calor);
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nattribute float aCalor;\nvarying float vCalor;\nvarying vec3 vMundoF;")
    .replace("#include <project_vertex>", "#include <project_vertex>\nvCalor = aCalor;\nvMundoF = (modelMatrix * vec4(transformed, 1.0)).xyz;");
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", `#include <common>
      uniform float uFrente, uBanda, uCambio; varying float vCalor; varying vec3 vMundoF;`)
    .replace("#include <clipping_planes_fragment>", `#include <clipping_planes_fragment>
      float onda = uBanda * 0.16 * (sin(vMundoF.x / uBanda * 2.1) + sin(vMundoF.y / uBanda * 2.7 + 1.3));
      float bajoFrente = uFrente - vMundoF.z + onda;
      if (bajoFrente < 0.0) discard;`)
    .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
      float calor = max(exp(-bajoFrente / uBanda), vCalor * uCambio);
`)
    // Al rojo, el metal emite: su luz propia tapa a la reflejada (si se sumaran saldría rosa).
    .replace("#include <opaque_fragment>", `
      float relieve = 0.42 + 0.58 * abs(dot(normal, normalize(vViewPosition + vec3(-0.5, -0.7, 0.0) * length(vViewPosition))));
      vec3 brillo = vec3(smoothstep(0.0, 0.42, calor) * 1.05, pow(calor, 1.9) * 0.78, pow(calor, 5.0) * 0.5) * relieve;
      outgoingLight = mix(outgoingLight, brillo, smoothstep(0.03, 0.34, calor));
      #include <opaque_fragment>`);
}

export class Taller {
  /** `color(token, reserva)` resuelve un token CSS; `pintar()` dibuja un fotograma. */
  constructor({ renderer, scene, color, pintar }) {
    this.renderer = renderer;
    this.scene = scene;
    this.pintar = pintar;
    this.tareas = new Map();
    this.caja = new THREE.Box3();
    this.radio = 100;

    renderer.toneMapping = THREE.CustomToneMapping;
    renderer.toneMappingExposure = 1;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    // La luz que proyecta sombra está fija en el taller: solo se recalcula si algo se mueve.
    renderer.shadowMap.autoUpdate = false;

    this.entorno = crearEntorno(renderer);
    scene.environment = this.entorno.texture;
    this.fondo = crearFondo(color("--fj-taller-centro", "#2a231e"), color("--fj-taller-borde", "#0d0b0a"));
    scene.background = this.fondo;

    this.sol = new THREE.DirectionalLight(0xfff1e2, 1.7);
    this.sol.castShadow = true;
    this.sol.shadow.mapSize.set(2048, 2048);
    this.sol.shadow.radius = 5;
    scene.add(this.sol, this.sol.target);
    // Siempre en la escena, aunque apagada: cambiar el número de luces recompila los materiales.
    this.brasa = new THREE.PointLight(0xff6a1f, 0, 0, 0);
    scene.add(this.brasa);

    this.suelo = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
      new THREE.ShadowMaterial({ color: 0x000000, opacity: SOMBRA, depthWrite: false }));
    this.suelo.receiveShadow = true;
    this.suelo.renderOrder = -2;
    this.charco = crearCharco(color("--fj-taller-suelo", "#4a4039"));
    scene.add(this.charco, this.suelo);

    this.rejilla = crearRejilla(color("--fj-rejilla-3d", "#6b625b"), color("--fj-accent", "#f07a2a"));
    scene.add(this.rejilla);
    this.chispas = crearChispas();
    scene.add(this.chispas);

    this.calor = { uFrente: { value: LEJOS }, uBanda: { value: 1 }, uCambio: { value: 0 } };
  }

  get paso() { return this.rejilla.material.uniforms.uPaso.value; }

  /** Prepara un material para que pueda ponerse al rojo. Hay que llamarlo también en los clones. */
  templar(material) {
    material.userData.calor = this.calor;
    material.onBeforeCompile = inyectarCalor;
    return material;
  }

  sombraSucia() { this.renderer.shadowMap.needsUpdate = true; }

  /** Ajusta suelo, sombra y rejilla a la caja del modelo (la explosionada también). */
  situar(caja) {
    if (caja.isEmpty()) return;
    this.caja.copy(caja);
    const centro = caja.getCenter(new THREE.Vector3());
    const radio = Math.max(caja.getSize(new THREE.Vector3()).length() / 2, 0.5);
    this.radio = radio;
    const base = caja.min.z > radio * 2 ? caja.min.z : Math.min(0, caja.min.z);
    this.suelo.position.set(centro.x, centro.y, base - radio * 0.002);
    this.suelo.scale.setScalar(radio * 9);
    this.charco.position.copy(this.suelo.position);
    this.charco.position.z -= radio * 0.001;
    this.charco.scale.setScalar(radio * 8);
    this.rejilla.position.set(centro.x, centro.y, base - radio * 0.001);
    this.rejilla.scale.setScalar(radio * 9);
    const u = this.rejilla.material.uniforms;
    u.uRadio.value = radio; u.uPaso.value = pasoRejilla(radio); u.uCentro.value.set(centro.x, centro.y);

    this.sol.position.copy(centro).add(new THREE.Vector3(-0.45, -0.5, 1).normalize().multiplyScalar(radio * 4));
    this.sol.target.position.copy(centro);
    const s = this.sol.shadow;
    const alcance = radio * 1.5;
    Object.assign(s.camera, { left: -alcance, right: alcance, top: alcance, bottom: -alcance, near: radio * 0.5, far: radio * 9 });
    s.camera.updateProjectionMatrix();
    s.bias = -0.0004;
    s.normalBias = radio * 0.0022;
    this.sombraSucia();
  }

  /** Una animación por nombre. `fn(segundos)` devuelve false al acabar. Sin tareas no hay bucle. */
  animar(nombre, fn, alAcabar = null) {
    this.parar(nombre);
    this.tareas.set(nombre, { fn, alAcabar, inicio: null });
    this._cuadro ??= requestAnimationFrame((t) => this._tic(t));
  }

  parar(nombre) {
    const tarea = this.tareas.get(nombre);
    if (!tarea) return;
    this.tareas.delete(nombre);
    tarea.alAcabar?.();
  }

  _tic(ahora) {
    this._cuadro = null;
    for (const [nombre, tarea] of [...this.tareas]) {
      if (this.tareas.get(nombre) !== tarea) continue;
      tarea.inicio ??= ahora;
      if (tarea.fn((ahora - tarea.inicio) / 1000) === false && this.tareas.get(nombre) === tarea) this.parar(nombre);
    }
    this.pintar();
    if (this.tareas.size) this._cuadro ??= requestAnimationFrame((t) => this._tic(t));
  }

  /** Siembra chispas en vértices de la malla. `nace(z)` da el segundo en que salta cada una. */
  _sembrar(posiciones, candidatos, nace) {
    const g = this.chispas.geometry;
    const p = g.getAttribute("position");
    const azar = g.getAttribute("aAzar");
    const n = g.getAttribute("aNace");
    const cuantos = candidatos ? candidatos.length : posiciones.length / 9;
    for (let i = 0; i < CHISPAS; i++) {
      const k = Math.floor(Math.random() * cuantos);
      const o = (candidatos ? candidatos[k] : k) * 9;
      p.setXYZ(i, posiciones[o], posiciones[o + 1], posiciones[o + 2]);
      azar.setXYZW(i, Math.random(), Math.random(), Math.random(), Math.random());
      n.setX(i, nace(posiciones[o + 2]));
    }
    p.needsUpdate = azar.needsUpdate = n.needsUpdate = true;
    const u = this.chispas.material.uniforms;
    u.uRadio.value = this.radio;
    u.uPx.value = this.renderer.getPixelRatio() * 1.5;
    u.uT.value = 0;
    this.chispas.visible = true;
  }

  /** La pieza nace de abajo arriba, al rojo, y se enfría. */
  forjar(posiciones, duracion = 1.7) {
    if (movimientoReducido() || !posiciones?.length || this.caja.isEmpty()) return;
    const { min, max } = this.caja;
    const alto = Math.max(max.z - min.z, this.radio * 0.05);
    const banda = Math.max(alto * 0.09, this.radio * 0.02);
    // El frente sigue subiendo tras coronar: así se apaga la última capa.
    const recorrido = alto + banda * 7;
    const enfriar = duracion * (banda * 6 / alto);
    const total = duracion + Math.min(enfriar, 1.4);
    const altura = (t) => min.z - banda * 0.4 + (t < duracion
      ? (alto + banda * 0.6) * (0.35 * (t / duracion) + 0.65 * suave(t / duracion))
      : alto + banda * 0.2 + (recorrido - alto) * suave(Math.min(1, (t - duracion) / (total - duracion))));
    const tiempoDe = (z) => {
      let a = 0; let b = duracion;
      for (let i = 0; i < 14; i++) { const m = (a + b) / 2; if (altura(m) < z) a = m; else b = m; }
      return a;
    };
    this.parar("cambio");
    this.calor.uBanda.value = banda;
    this._sembrar(posiciones, null, (z) => tiempoDe(z) + Math.random() * 0.06);
    const centro = this.caja.getCenter(new THREE.Vector3());
    const brasaSuelo = this.rejilla.material.uniforms.uBrasa;
    const paso = (t) => {
      const z = altura(t);
      const vivo = Math.max(0, 1 - Math.max(0, t - duracion * 0.8) / (total - duracion * 0.8));
      this.calor.uFrente.value = z;
      this.chispas.material.uniforms.uT.value = t;
      this.brasa.position.set(centro.x, centro.y, Math.min(z, max.z));
      this.brasa.intensity = 2.2 * vivo;
      brasaSuelo.value = vivo * Math.max(0.25, 1 - t / duracion);
      this.suelo.material.opacity = SOMBRA * Math.min(1, t / duracion);
      return t < total + 0.5;
    };
    paso(0);
    this.animar("forja", paso, () => {
      this.calor.uFrente.value = LEJOS;
      this.brasa.intensity = 0; brasaSuelo.value = 0;
      this.suelo.material.opacity = SOMBRA;
      this.chispas.visible = false;
    });
  }

  /** Lo que cambió (`aCalor` = 1) se pone al rojo y se enfría hasta su color. */
  encender(posiciones, triangulos, duracion = 3.2) {
    if (movimientoReducido() || !triangulos.length) return;
    this.parar("forja");
    this.calor.uBanda.value = this.radio * 0.05;
    this._sembrar(posiciones, triangulos, () => Math.random() * 0.35);
    const paso = (t) => {
      const subida = Math.min(1, t / 0.12);
      this.calor.uCambio.value = 0.92 * subida * Math.pow(Math.max(0, 1 - t / duracion), 1.5);
      this.chispas.material.uniforms.uT.value = t;
      return t < duracion;
    };
    paso(0);
    this.animar("cambio", paso, () => { this.calor.uCambio.value = 0; this.chispas.visible = false; });
  }

  /** Termina los efectos al instante (capturas, comparaciones). */
  asentar() { this.parar("forja"); this.parar("cambio"); }

  dispose() {
    if (this._cuadro) cancelAnimationFrame(this._cuadro);
    this._cuadro = null;
    this.tareas.clear();
    this.entorno.dispose();
    this.fondo.dispose();
    this.sol.shadow.dispose();
    for (const o of [this.suelo, this.charco, this.rejilla, this.chispas]) { o.geometry.dispose(); o.material.dispose(); }
  }
}
