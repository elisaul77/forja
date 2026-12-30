// Forja — poner a prueba una pieza (ADR 0046), lo que se ve: el material que se dobla, se pone
// al rojo donde sufre y se parte, y la flecha con la que se tira. Todo lo deforma la GPU a
// partir de las texturas 3D que calcula el worker.
import * as THREE from "three";

const COMUN = `
  uniform highp sampler3D uMover0, uMover1, uMover2;
  uniform highp sampler3D uTrozo;
  uniform vec3 uOrigen, uNodos, uFuerza, uPlanoP, uPlanoN;
  uniform float uPaso, uExagera, uParte, uRugoso;
  uniform highp sampler3D uForma; uniform vec3 uFormaO, uFormaM; uniform float uFormaH, uForjando;
  vec2 forma(vec3 p) { return textureLod(uForma, ((p - uFormaO) / uFormaH + 0.5) / uFormaM, 0.0).rg; }
  vec3 aTextura(vec3 p) { return ((p - uOrigen) / uPaso + 0.5) / uNodos; }
  vec3 desplazar(vec3 p) {
    vec3 t = aTextura(p);
    return (textureLod(uMover0, t, 0.0).xyz * uFuerza.x + textureLod(uMover1, t, 0.0).xyz * uFuerza.y + textureLod(uMover2, t, 0.0).xyz * uFuerza.z) * uExagera;
  }
  float azar3(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
  float grano(vec3 p) {
    vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(azar3(i), azar3(i + vec3(1,0,0)), f.x), mix(azar3(i + vec3(0,1,0)), azar3(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(azar3(i + vec3(0,0,1)), azar3(i + vec3(1,0,1)), f.x), mix(azar3(i + vec3(0,1,1)), azar3(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  // Distancia al corte (>0: lado del trozo suelto). Las dos mitades usan el mismo grano: encajan.
  float alCorte(vec3 p) {
    return dot(p - uPlanoP, uPlanoN) + (grano(p / uRugoso * 0.9) + 0.5 * grano(p / uRugoso * 2.7) - 0.75) * uRugoso;
  }
  bool sobra(vec3 p) {
    if (uForjando > 0.5 && forma(p).r < 0.5) return true; // material que ya se ha quitado (ADR 0050)
    if (uParte < 0.5) return false;
    bool suelto = alCorte(p) > 0.0 && textureLod(uTrozo, aTextura(p), 0.0).r > 0.5;
    return suelto != (uParte > 1.5);
  }`;

const MOVER = `
  vReposo = position;
  vec3 transformed = position + desplazar(position);`;

function inyectar(shader) {
  Object.assign(shader.uniforms, this.userData.comunes, this.userData.propios);
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", `#include <common>
      precision highp sampler3D; attribute float aCara; attribute float aFija;
      varying vec3 vReposo, vNReposo; varying float vCara, vFija; ${COMUN}`)
    // La normal gira con la pieza: gradiente del desplazamiento por diferencias.
    .replace("#include <beginnormal_vertex>", `
      vec3 en = vec3(uPaso, 0.0, 0.0); vec3 du = desplazar(position);
      mat3 grad = mat3(desplazar(position + en.xyy) - du, desplazar(position + en.yxy) - du, desplazar(position + en.yyx) - du) / uPaso;
      vec3 objectNormal = normalize(normal - normal * grad);`)
    .replace("#include <begin_vertex>", `${MOVER} vNReposo = normal; vCara = aCara; vFija = aFija;`);
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", `#include <common>
      precision highp sampler3D;
      uniform highp sampler3D uTension0, uTension1, uTension2, uTension3, uTension4;
      uniform vec3 uEje, uCamara, uMordaza; uniform float uHilo, uCapas, uVeta, uCarga, uFresco, uSenalada, uEligiendo;
      varying vec3 vReposo, vNReposo; varying float vCara, vFija; ${COMUN}
      float indice(vec3 p) {
        vec3 t = aTextura(p);
        vec4 a = textureLod(uTension0, t, 0.0), b = textureLod(uTension1, t, 0.0), c = textureLod(uTension2, t, 0.0), d = textureLod(uTension3, t, 0.0), e = textureLod(uTension4, t, 0.0);
        vec3 n = a.xyz * uFuerza.x + vec3(b.zw, c.x) * uFuerza.y + d.xyz * uFuerza.z;             // xx yy zz
        vec3 s = vec3(a.w, b.xy) * uFuerza.x + c.yzw * uFuerza.y + vec3(d.w, e.xy) * uFuerza.z;   // xy yz zx
        vec3 q = n - n.yzx;
        float vm = sqrt(0.5 * dot(q, q) + 3.0 * dot(s, s));
        vec3 w = vec3(dot(vec3(n.x, s.x, s.z), uEje), dot(vec3(s.x, n.y, s.y), uEje), dot(vec3(s.z, s.y, n.z), uEje));
        float nn = dot(w, uEje);
        float pegado = sqrt(pow(max(nn, 0.0), 2.0) + max(dot(w, w) - nn * nn, 0.0) * 1.8);
        return max(vm / uHilo, pegado / uCapas) * uCarga;
      }
      // Del plástico al rojo, y del rojo al blanco justo antes de romper.
      vec3 sufrir(float i) { return vec3(smoothstep(0.05, 0.6, i) * 1.15, pow(clamp(i, 0.0, 1.0), 2.1) * 0.82, pow(clamp(i, 0.0, 1.0), 6.0) * 0.62); }`)
    .replace("#include <clipping_planes_fragment>", "#include <clipping_planes_fragment>\n if (sobra(vReposo)) discard;")
    .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
      // Las capas se dibujan más gruesas de lo que son: enseñan hacia dónde está impresa.
      float capas = dot(vReposo, uEje) / uVeta;
      float finas = 1.0 - smoothstep(0.3, 0.7, fwidth(capas));
      vec3 ejeV = normalize((viewMatrix * vec4(uEje, 0.0)).xyz);
      vec3 enCorte = vReposo;
      if (gl_FrontFacing) normal = normalize(normal + ejeV * (fract(capas) - 0.5) * 0.5 * finas * (1.0 - smoothstep(0.7, 0.98, abs(dot(normal, ejeV)))));
      else if (uForjando < 0.5) {
        // Por detrás de una cara solo se mira a través del corte: se pinta el plano de la rotura.
        vec3 d = vReposo - uCamara;
        float baja = dot(d, uPlanoN);
        if (abs(baja) > 1e-6) enCorte = uCamara + d * (dot(uPlanoP - uCamara, uPlanoN) / baja);
        vec3 g = vec3(grano(enCorte / uRugoso * 2.7), grano(enCorte.yzx / uRugoso * 2.7), grano(enCorte.zxy / uRugoso * 5.0)) - 0.5;
        vec3 cara = uPlanoN * (dot(uCamara - uPlanoP, uPlanoN) > 0.0 ? 1.0 : -1.0);
        normal = normalize((viewMatrix * vec4(normalize(cara + g * 0.75), 0.0)).xyz);
      }`)
    .replace("#include <opaque_fragment>", `
      if (gl_FrontFacing) {
        // La mordaza: franjas en diagonal donde la pieza está sujeta.
        float raya = fract((vReposo.x + vReposo.y + vReposo.z) / (uVeta * 4.0));
        float ancho = fwidth((vReposo.x + vReposo.y + vReposo.z) / (uVeta * 4.0));
        float franja = smoothstep(0.5 - ancho, 0.5 + ancho, raya) * (1.0 - smoothstep(1.0 - ancho, 1.0, raya));
        outgoingLight = mix(outgoingLight, uMordaza * (0.2 + 0.8 * franja), vFija * 0.6);
        if (uEligiendo > 0.5 && abs(vCara - uSenalada) < 0.5) outgoingLight += uMordaza * 0.35;
        float i = indice(vReposo);
        outgoingLight = mix(outgoingLight, sufrir(i), smoothstep(0.05, 0.42, i));
      } else if (uForjando < 0.5) {
        float beta = fract(dot(enCorte, uEje) / uVeta);
        outgoingLight = outgoingLight * (0.8 + 0.35 * smoothstep(0.1, 0.5, beta)) * 1.25;
      }
      if (uForjando > 0.5) {
        float b = forma(vReposo).g;
        outgoingLight = mix(outgoingLight, sufrir(b), smoothstep(0.05, 0.5, b));
      }
      if (uParte > 0.5) {
        float brasa = uFresco * (gl_FrontFacing ? exp(-abs(alCorte(vReposo)) / (uRugoso * 1.2)) * (1.0 - smoothstep(0.75, 0.95, abs(dot(normalize(vNReposo), uPlanoN)))) : 0.55 + 0.45 * grano(enCorte / uRugoso * 2.0));
        outgoingLight = mix(outgoingLight, sufrir(brasa), smoothstep(0.03, 0.5, brasa));
      }
      #include <opaque_fragment>`);
}

function inyectarSombra(shader) {
  Object.assign(shader.uniforms, this.userData.comunes, this.userData.propios);
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", `#include <common>\n precision highp sampler3D; varying vec3 vReposo; ${COMUN}`)
    .replace("#include <begin_vertex>", MOVER);
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", `#include <common>\n precision highp sampler3D; varying vec3 vReposo; ${COMUN}`)
    .replace("#include <clipping_planes_fragment>", "#include <clipping_planes_fragment>\n if (sobra(vReposo)) discard;");
}

function textura3D(n, datos, tipo = THREE.HalfFloatType, formato = THREE.RGBAFormat) {
  const t = new THREE.Data3DTexture(datos, ...n);
  t.type = tipo; t.format = formato;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

/** La pieza en el banco: una malla entera, y otra igual para el trozo cuando se parte. */
export class PiezaViva {
  constructor({ pos, normales, grupo, rejilla }, { color, mordaza, radio }) {
    const m = rejilla.n.map((v) => v + 1);
    this.m = m;
    const vacia = () => textura3D([1, 1, 1], new Uint16Array(4));
    this.comunes = {
      uOrigen: { value: new THREE.Vector3(...rejilla.origen) }, uNodos: { value: new THREE.Vector3(...m) }, uPaso: { value: rejilla.h },
      uFuerza: { value: new THREE.Vector3() }, uExagera: { value: 0 }, uCarga: { value: 0 },
      uTrozo: { value: textura3D([1, 1, 1], new Uint8Array(1), THREE.UnsignedByteType, THREE.RedFormat) },
      uPlanoP: { value: new THREE.Vector3() }, uPlanoN: { value: new THREE.Vector3(0, 0, 1) }, uRugoso: { value: Math.max(rejilla.h * 0.9, radio * 0.012) },
      uEje: { value: new THREE.Vector3(0, 0, 1) }, uHilo: { value: 50 }, uCapas: { value: 27 }, uVeta: { value: radio / 42 },
      uMordaza: { value: mordaza }, uFresco: { value: 0 }, uSenalada: { value: -1 }, uEligiendo: { value: 0 },
      uForma: { value: textura3D([1, 1, 1], new Uint8Array(2), THREE.UnsignedByteType, THREE.RGFormat) }, uFormaO: { value: new THREE.Vector3() }, uFormaM: { value: new THREE.Vector3(1, 1, 1) }, uFormaH: { value: 1 }, uForjando: { value: 0 },
    };
    for (let i = 0; i < 3; i++) this.comunes[`uMover${i}`] = { value: vacia() };
    for (let i = 0; i < 5; i++) this.comunes[`uTension${i}`] = { value: vacia() };
    this.geometria = new THREE.BufferGeometry();
    this.geometria.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.geometria.setAttribute("normal", new THREE.BufferAttribute(normales, 3));
    this.geometria.setAttribute("aCara", new THREE.BufferAttribute(grupo, 1));
    this.geometria.setAttribute("aFija", new THREE.BufferAttribute(new Float32Array(grupo.length), 1));
    this.geometria.computeBoundingBox(); this.geometria.computeBoundingSphere();
    const hacer = (parte) => {
      const propios = { uParte: { value: parte }, uCamara: { value: new THREE.Vector3() } };
      const material = new THREE.MeshStandardMaterial({ color, metalness: 0, roughness: 0.5, side: THREE.DoubleSide });
      material.userData = { comunes: this.comunes, propios }; material.onBeforeCompile = inyectar;
      const sombra = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
      sombra.userData = { comunes: this.comunes, propios }; sombra.onBeforeCompile = inyectarSombra;
      const malla = new THREE.Mesh(this.geometria, material);
      malla.customDepthMaterial = sombra;
      malla.castShadow = malla.receiveShadow = true;
      malla.frustumCulled = false;
      return malla;
    };
    this.entera = hacer(0);
    this.trozo = hacer(2);
    this.trozo.visible = false;
    this.grupo = new THREE.Group();
    this.grupo.add(this.entera, this.trozo);
  }

  cargarCampo({ texMover, texTension }) {
    const poner = (nombre, datos) => {
      const u = this.comunes[nombre];
      if (u.value.image.width === this.m[0] && u.value.image.data.length === datos.length) { u.value.image.data = datos; u.value.needsUpdate = true; return; }
      u.value.dispose(); u.value = textura3D(this.m, datos);
    };
    texMover.forEach((t, i) => poner(`uMover${i}`, t));
    texTension.forEach((t, i) => poner(`uTension${i}`, t));
  }

  marcarFijas(caras) {
    const cara = this.geometria.getAttribute("aCara").array;
    const fija = this.geometria.getAttribute("aFija");
    for (let i = 0; i < cara.length; i++) fija.array[i] = caras.has(cara[i]) ? 1 : 0;
    fija.needsUpdate = true;
  }

  partir(punto, normal, lado) {
    const c = this.comunes;
    c.uPlanoP.value.set(...punto); c.uPlanoN.value.set(...normal);
    c.uTrozo.value.dispose();
    c.uTrozo.value = textura3D(this.m, lado, THREE.UnsignedByteType, THREE.RedFormat);
    this.entera.material.userData.propios.uParte.value = 1;
    this.trozo.visible = true;
  }

  recomponer() {
    this.entera.material.userData.propios.uParte.value = 0;
    this.trozo.visible = false;
    this.trozo.position.set(0, 0, 0); this.trozo.quaternion.identity();
    this.comunes.uFresco.value = 0;
  }

  /** La cámara en las coordenadas de cada mitad: hace falta para pintar el corte. */
  mirar(camara) {
    for (const m of [this.entera, this.trozo]) { m.updateMatrixWorld(); m.worldToLocal(m.material.userData.propios.uCamara.value.copy(camara.position)); }
  }

  dispose() {
    this.geometria.dispose();
    for (const m of [this.entera, this.trozo]) { m.material.dispose(); m.customDepthMaterial.dispose(); }
    for (const u of Object.values(this.comunes)) u.value?.isTexture && u.value.dispose();
  }
}

/** La flecha de la que se tira: de la pieza a la mano. */
export function crearFlecha(color, radio) {
  const material = new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95, toneMapped: false });
  const vara = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 12).translate(0, 0.5, 0), material);
  const punta = new THREE.Mesh(new THREE.ConeGeometry(1, 1, 20).translate(0, -0.5, 0), material);
  const bola = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), material);
  const grupo = new THREE.Group();
  grupo.add(vara, punta, bola);
  grupo.renderOrder = 5;
  for (const o of grupo.children) o.renderOrder = 5;
  grupo.visible = false;
  const arriba = new THREE.Vector3(0, 1, 0);
  const g = radio * 0.011;
  return {
    grupo,
    tender(desde, hasta) {
      const v = hasta.clone().sub(desde);
      const l = v.length();
      grupo.visible = l > g * 2;
      if (!grupo.visible) return;
      const cabeza = Math.min(g * 7, l * 0.5);
      grupo.position.copy(desde);
      grupo.quaternion.setFromUnitVectors(arriba, v.normalize());
      vara.scale.set(g, l - cabeza, g);
      punta.position.y = l; punta.scale.set(cabeza * 0.36, cabeza, cabeza * 0.36);
      bola.scale.setScalar(g * 2.1);
    },
    dispose() { for (const o of grupo.children) o.geometry.dispose(); material.dispose(); },
  };
}
