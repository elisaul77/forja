// Forja — viajar en el tiempo (ADR 0048): la pieza recorre sus versiones en el propio banco. Entre una
// y la siguiente pasa un frente al rojo: por delante está lo que se va y por detrás lo que nace.
import { asomo } from "./en-mano-core.js?v=20261208";
import * as THREE from "three";
import { abrirEscenario } from "./escenario.js?v=20261208";
import { cajaDe, cargarPaquete } from "./escena-piezas.js?v=20261208";
import { describirCambio, fotogramas } from "./repeticion-core.js?v=20261208";
import { autor, fechaAbsoluta, fechaRelativa } from "./historial-grafo.js?v=20261208";
import { geometriaDe, pintarMini } from "./minis.js?v=20261208";
import { movimientoReducido } from "./taller.js?v=20261208";
import { calcularEncuadre } from "./viewer-geometria.js?v=20261208";
import { cssVarColor } from "./viewer.js?v=20261208";
import { mensajeFallo } from "./api.js?v=20261208";
import { MAX_VERSIONES, conMiniatura, motivo, paso, puntoEn, tramo } from "./tiempo-core.js?v=20261208";

const MAX_MEMORIA = 400e6; // bytes de mallas guardadas; al pasarse se sueltan las más lejanas
const FORJA = 1.6;
const PAUSA = 1.1;
const LENTA_MS = 1500; // a partir de aquí no se piden versiones que nadie ha pedido ver
const RUIDO = `
  uniform float uK, uLado, uBase, uAltura; varying vec3 vMundoT;
  float azar(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float ruido(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(azar(i), azar(i + vec3(1,0,0)), f.x), mix(azar(i + vec3(0,1,0)), azar(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(azar(i + vec3(0,0,1)), azar(i + vec3(1,0,1)), f.x), mix(azar(i + vec3(0,1,1)), azar(i + vec3(1,1,1)), f.x), f.y), f.z); }
  // Lo nuevo existe por debajo del frente; lo viejo, por encima. Con el mismo campo no queda hueco.
  float pasado() { return uK * 1.5 - 0.12 - (vMundoT.z - uBase) / uAltura * 0.8 - 0.26 * ruido(vMundoT / uAltura * 9.0); }`;

function frente(shader, uniformes, conLuz) {
  Object.assign(shader.uniforms, uniformes);
  shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vMundoT;")
    .replace("#include <project_vertex>", "#include <project_vertex>\nvMundoT = (modelMatrix * vec4(transformed, 1.0)).xyz;");
  shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>\n${RUIDO}`)
    .replace("#include <clipping_planes_fragment>", "#include <clipping_planes_fragment>\nfloat tras = pasado();\nif (uLado * tras < 0.0) discard;");
  if (!conLuz) return;
  shader.fragmentShader = shader.fragmentShader.replace("#include <opaque_fragment>", `
    float calor = uLado > 0.0 ? exp(-tras * 9.0) : exp(tras * 26.0) * 0.8;
    calor *= smoothstep(0.0, 0.05, uK) * (1.0 - smoothstep(0.9, 1.0, uK));
    float relieve = 0.42 + 0.58 * abs(dot(normal, normalize(vViewPosition)));
    vec3 brillo = vec3(smoothstep(0.0, 0.42, calor) * 1.05, pow(calor, 1.9) * 0.78, pow(calor, 5.0) * 0.5) * relieve;
    outgoingLight = mix(outgoingLight, brillo, smoothstep(0.03, 0.34, calor));
    #include <opaque_fragment>`);
}

const pedir = async (url) => {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
};

/** Las versiones con forma distinta de la rama activa, de la más vieja a la de hoy. */
async function versionesDe(id) {
  const base = `/documentos/${encodeURIComponent(id)}/ramas`;
  const rama = (await pedir(base)).activa || "main";
  return fotogramas((await pedir(`${base}/${encodeURIComponent(rama)}/pasos?limite=200`)).pasos).slice(-MAX_VERSIONES);
}

let preparando = false;

export async function viajar(entrada, { avisar } = {}) {
  if (!entrada?.viewer.mesh || preparando) return;
  const { viewer, contenedor, ficha } = entrada;
  let versiones;
  preparando = true;
  try { versiones = await versionesDe(ficha.id); }
  catch (err) { avisar?.(`No se pudo leer el historial: ${mensajeFallo(err)}`); return; }
  finally { preparando = false; }
  if (versiones.length < 2) { avisar?.("Esta pieza solo tiene una versión. En cuanto la cambies, podrás volver atrás desde aquí."); return; }
  if (viewer.dispuesto || !contenedor.isConnected) return;

  const escenario = abrirEscenario(entrada, { etiqueta: "Viaje en el tiempo", clase: "fj-impresion fj-tiempo", alCerrar: soltar, alTecla: atajo });
  if (!escenario) return;
  const { taller, scene } = viewer;
  const total = versiones.length;
  const ruta = `/documentos/${encodeURIComponent(ficha.id)}`;
  // La de hoy es la que ya se estaba viendo: no hay que reconstruirla.
  const url = (i) => (i === total - 1 ? `${ruta}/malla?componentes=true` : `${ruta}/comparar/malla?ref=${encodeURIComponent(versiones[i].sha)}`);
  let lenta = false; // la última versión tardó: las demás, solo cuando se vaya a ellas
  let vivo = true;

  // ---------------- Mallas ----------------
  const acero = new THREE.Color(cssVarColor("--fj-acero", "#b4b0ab"));
  const colorDe = (nombre) => { const c = viewer.pieces.get(nombre)?.mesh.material.color; return c ? c : acero; };
  const guardadas = new Map(); // índice → Promise<{ posiciones, colores, caja, piezas }>
  const listas = new Map();
  const esperas = new Map(); // índice → cuándo se pidió
  const cargar = (i) => {
    if (!guardadas.has(i)) {
      const empezo = performance.now();
      esperas.set(i, empezo);
      const p = cargarPaquete(url(i)).then(({ piezas }) => {
        if (i !== total - 1) lenta = performance.now() - empezo > LENTA_MS;
        const n = piezas.reduce((s, x) => s + x.triangulos, 0);
        const posiciones = new Float32Array(n * 9);
        const colores = new Float32Array(n * 3); // uno por triángulo
        let t = 0;
        for (const pieza of piezas) {
          posiciones.set(pieza.geometria.getAttribute("position").array, t * 9);
          const c = colorDe(pieza.nombre);
          for (let k = 0; k < pieza.triangulos; k++, t++) { colores[t * 3] = c.r; colores[t * 3 + 1] = c.g; colores[t * 3 + 2] = c.b; }
          pieza.geometria.dispose();
        }
        const lista = { posiciones, colores, caja: cajaDe(piezas), piezas: piezas.map((x) => ({ nombre: x.nombre, volumen: x.volumen, min: x.caja.min.toArray(), max: x.caja.max.toArray() })) };
        listas.set(i, lista);
        aligerarMemoria(i);
        if (vivo) { retratar(i, lista); if (Math.abs(i - punto) <= 1) pintar(); }
        return lista;
      });
      p.catch(() => guardadas.delete(i)).finally(() => esperas.delete(i));
      guardadas.set(i, p);
    }
    return guardadas.get(i);
  };
  function aligerarMemoria(cerca) {
    const pesa = () => [...listas.values()].reduce((s, l) => s + l.posiciones.byteLength + l.colores.byteLength, 0);
    while (listas.size > 3 && pesa() > MAX_MEMORIA) {
      const lejana = [...listas.keys()].filter((i) => i !== total - 1).sort((a, b) => Math.abs(b - cerca) - Math.abs(a - cerca))[0];
      listas.delete(lejana); guardadas.delete(lejana);
    }
  }

  const uniformes = (lado) => ({ uK: comun.uK, uBase: comun.uBase, uAltura: comun.uAltura, uLado: { value: lado } });
  const comun = { uK: { value: 1 }, uBase: { value: 0 }, uAltura: { value: 1 } };
  const grupo = new THREE.Group();
  const base = { vertexColors: true, metalness: viewer.mesh.material.metalness, roughness: viewer.mesh.material.roughness };
  const mallas = ["quedan", "nacen", "mueren"].map((cual) => {
    const lado = cual === "nacen" ? 1 : -1;
    const material = new THREE.MeshStandardMaterial(base);
    const m = new THREE.Mesh(new THREE.BufferGeometry(), material);
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false;
    if (cual !== "quedan") {
      material.onBeforeCompile = (s) => frente(s, uniformes(lado), true);
      material.customProgramCacheKey = () => "forja-tiempo";
      m.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
      m.customDepthMaterial.onBeforeCompile = (s) => frente(s, uniformes(lado), false);
      m.customDepthMaterial.customProgramCacheKey = () => "forja-tiempo-sombra";
    }
    m.userData.cual = cual;
    grupo.add(m);
    return m;
  });
  grupo.visible = false;
  scene.add(grupo);

  const normales = (g) => { g.computeVertexNormals(); return g; };
  function vestir(malla, { posiciones, de }, colores) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(posiciones, 3));
    const c = new Float32Array(posiciones.length);
    for (let t = 0; t < de.length; t++) for (let v = 0; v < 9; v++) c[t * 9 + v] = colores[de[t] * 3 + v % 3];
    g.setAttribute("color", new THREE.BufferAttribute(c, 3));
    malla.geometry.dispose();
    malla.geometry = normales(g);
    malla.visible = de.length > 0;
  }

  /** Una versión sola, sin esperar a la de al lado. */
  async function ponerSola(i) {
    const clave = `=${i}`;
    pedido = clave;
    if (clave === puesto) return true;
    const lista = listas.get(i) ?? await esperando(cargar(i), clave);
    if (!vivo || pedido !== clave) return false;
    const n = lista.posiciones.length / 9;
    vestir(mallas[0], { posiciones: lista.posiciones, de: Uint32Array.from({ length: n }, (_, t) => t) }, lista.colores);
    mallas[1].visible = mallas[2].visible = false;
    puesto = clave;
    return true;
  }

  async function esperando(promesa, clave) {
    escenario.capa.classList.add("is-cargando");
    try { return await promesa; }
    finally { if (pedido === clave) escenario.capa.classList.remove("is-cargando"); }
  }

  /** Deja puesto el tramo entre dos versiones. Devuelve false si se pidió otro mientras tanto. */
  let puesto = "";
  let pedido = "";
  async function poner(desde, hasta) {
    const clave = `${desde}>${hasta}`;
    pedido = clave;
    if (clave === puesto) return true;
    const dos = Promise.all([cargar(desde), cargar(hasta)]);
    const [a, b] = listas.has(desde) && listas.has(hasta) ? await dos : await esperando(dos, clave);
    if (!vivo || pedido !== clave) return false;
    const cambio = paso(a.posiciones, b.posiciones);
    vestir(mallas[0], cambio.quedan, b.colores);
    vestir(mallas[1], cambio.nacen, b.colores);
    vestir(mallas[2], cambio.mueren, a.colores);
    const zona = new THREE.Box3();
    for (const m of mallas.slice(1)) if (m.visible) { m.geometry.computeBoundingBox(); zona.union(m.geometry.boundingBox); }
    if (zona.isEmpty()) zona.copy(b.caja);
    comun.uBase.value = zona.min.z;
    comun.uAltura.value = Math.max(zona.max.z - zona.min.z, zona.getSize(new THREE.Vector3()).length() * 0.12, 0.1);
    puesto = clave;
    return true;
  }

  // ---------------- Dónde se está ----------------
  let punto = total - 1;
  let hoy = null; // comparando con la de hoy: { desde, k, hacia }
  let marcha = false;
  let reloj = 0;
  let meta = null;
  let salto = null; // de una versión a otra cualquiera, sin pasar por las de en medio: { de, a, k, listo }
  let enPie = total - 1; // la última que se ha visto entera
  const cerca = () => (hoy ? hoy.desde : Math.round(punto));

  async function situar(p) {
    punto = Math.min(total - 1, Math.max(0, p));
    pintar();
    const { desde, hasta, k } = tramo(punto, total);
    const sola = k > 1 - 1e-6 && !listas.has(desde) ? hasta : k < 1e-6 && !listas.has(hasta) ? desde : null;
    try { if (!await (sola === null ? poner(desde, hasta) : ponerSola(sola))) return; }
    catch (err) { noLlego(err); parar(); return; }
    if (hoy || salto) return;
    const ahora = tramo(punto, total); // pudo moverse mientras llegaba
    comun.uK.value = ahora.desde === desde && ahora.hasta === hasta ? ahora.k : k;
    if (Math.abs(punto - Math.round(punto)) < 1e-6) enPie = Math.round(punto);
    encajar(comun.uK.value < 0.5 ? desde : hasta);
    taller.sombraSucia();
    if (!animando()) taller.pintar();
  }

  // ---------------- Cámara ----------------
  let tocada = false;
  let theta = Math.atan2(viewer.camera.position.y - viewer.controls.target.y, viewer.camera.position.x - viewer.controls.target.x);
  const alSujetar = () => { tocada = true; };
  viewer.controls.addEventListener("start", alSujetar);
  const mira = { centro: new THREE.Vector3(), radio: 1 };
  const quiere = { centro: new THREE.Vector3(), radio: 1 };
  const vista = new THREE.Box3();
  function encajar(i) {
    const caja = listas.get(i)?.caja;
    if (!caja) return;
    vista.union(caja);
    vista.getCenter(quiere.centro);
    quiere.radio = Math.max(vista.getSize(new THREE.Vector3()).length() / 2, 1);
  }
  function camara(dt, seca = false) {
    if (tocada) return;
    const k = seca ? 1 : 1 - Math.exp(-dt / 0.6);
    mira.centro.lerp(quiere.centro, k);
    mira.radio += (quiere.radio - mira.radio) * k;
    if (!seca) theta += dt * 0.16;
    const { clientWidth: w, clientHeight: h } = contenedor;
    const { distancia } = calcularEncuadre({ fov: viewer.camera.fov, aspecto: w / h, radio: mira.radio * (w < h ? 0.86 : 1) });
    const phi = 1.12;
    viewer.controls.target.copy(mira.centro);
    viewer.camera.position.set(Math.sin(phi) * Math.cos(theta), Math.sin(phi) * Math.sin(theta), Math.cos(phi)).multiplyScalar(distancia).add(mira.centro);
    viewer.camera.near = Math.max(distancia / 200, 0.05);
    viewer.camera.far = distancia * 60;
    viewer.camera.setViewOffset(w, h, 0, asomo(contenedor, h, 0.1), w, h);
    viewer.controls.update();
  }

  // ---------------- Mandos ----------------
  const crear = (etiqueta, clase, texto = "") => { const n = document.createElement(etiqueta); n.className = clase; n.textContent = texto; return n; };
  const pie = crear("div", "fj-impresion__pie");
  const relato = crear("div", "fj-tiempo__relato");
  const titular = crear("h2", "fj-tiempo__que");
  const cuando = crear("p", "fj-tiempo__cuando");
  relato.append(titular, cuando);
  const linea = crear("div", "fj-tiempo__linea");
  const barra = crear("input", "fj-impresion__barra");
  Object.assign(barra, { type: "range", min: "0", max: String(total - 1), step: "0.01", value: String(punto) });
  barra.setAttribute("aria-label", "Versión de la pieza");
  const paradas = crear("div", "fj-tiempo__paradas");
  linea.append(paradas, barra);
  const fila = crear("div", "fj-impresion__fila");
  const bMarcha = escenario.boton("Reproducir", () => (marcha ? parar() : reproducir()), fila);
  bMarcha.classList.add("fj-impresion__marcha");
  const bHoy = escenario.boton("Comparar con hoy", () => compararConHoy(), fila);
  bHoy.setAttribute("aria-pressed", "false");
  const bVolver = escenario.boton("Volver a esta versión", () => volver(), fila);
  bVolver.classList.add("fj-btn--primary");
  const nota = crear("p", "fj-impresion__nota");
  fila.append(nota);
  pie.append(relato, linea, fila);
  escenario.capa.prepend(pie);

  function montarParadas() {
    const con = new Set(conMiniatura(total, Math.floor((linea.clientWidth || 900) / 104)));
    paradas.replaceChildren(...versiones.map((v, i) => {
      const b = crear("button", "fj-tiempo__parada");
      b.type = "button";
      b.style.setProperty("--donde", String(i / (total - 1)));
      b.setAttribute("aria-label", `Versión ${i + 1}, ${fechaRelativa(v.fecha)}`);
      if (con.has(i)) {
        const lienzo = document.createElement("canvas");
        lienzo.width = 180; lienzo.height = 132;
        lienzo.setAttribute("aria-hidden", "true");
        b.append(lienzo);
      }
      b.addEventListener("click", () => void ir(i));
      return b;
    }));
  }

  /** La miniatura de cada parada es la propia malla de esa versión, con el metal del banco. */
  function retratar(i, lista) {
    const lienzo = paradas.children[i]?.querySelector("canvas");
    if (!lienzo || lienzo.dataset.hecha) return;
    lienzo.dataset.hecha = "1";
    const g = geometriaDe({ posiciones: lista.posiciones, nuevos: new Uint8Array(lista.posiciones.length / 9) }, acero, acero);
    pintarMini(lienzo, g, {
      direccion: new THREE.Vector3(1, -1, 0.7).normalize(), centro: lista.caja.getCenter(new THREE.Vector3()),
      radio: Math.max(lista.caja.getSize(new THREE.Vector3()).length() / 2, 0.5) * 0.9,
    });
    g.dispose();
  }

  // Mientras se reconstruye la que se ha pedido, se dice cuánto lleva: medio minuto en silencio parece un fallo.
  const avisoEspera = setInterval(() => {
    const desde = esperas.get(cerca());
    const s = desde === undefined ? 0 : Math.round((performance.now() - desde) / 1000);
    if (s < 1 || !escenario.capa.classList.contains("is-cargando")) return;
    pintada = null;
    nota.classList.remove("is-aviso");
    nota.textContent = `Reconstruyendo la versión ${cerca() + 1}, ${s} s. Solo tarda la primera vez: después queda guardada`;
  }, 1000);

  let pintada = -1;
  function pintar() {
    const i = cerca();
    if (document.activeElement !== barra || marcha || meta !== null) barra.value = String(punto);
    barra.style.setProperty("--hecho", `${100 * punto / (total - 1)}%`);
    const antes = listas.get(i - 1); const esta = listas.get(i);
    const clave = `${i}/${Boolean(esta)}/${Boolean(antes)}`;
    if (clave === pintada) return;
    pintada = clave;
    const v = versiones[i];
    barra.setAttribute("aria-valuetext", `Versión ${i + 1} de ${total}, ${fechaRelativa(v.fecha)}`);
    [...paradas.children].forEach((b, k) => b.setAttribute("aria-pressed", String(k === i)));
    if (esta && (antes || i === 0)) titular.textContent = describirCambio(i === 0 ? null : antes.piezas, esta.piezas).texto.replace(/\.$/, "");
    const razon = motivo(v.mensaje).replace(/\.+$/, "");
    const sinComparar = !(esta && (antes || i === 0));
    // Sin la anterior delante no se sabe qué cambió: habla lo que se escribió al guardarla.
    if (sinComparar) titular.textContent = razon || `Versión ${i + 1}`;
    cuando.textContent = [sinComparar ? "" : razon, `${autor(v.autor).texto}, ${fechaRelativa(v.fecha) || "sin fecha"}`].filter(Boolean).join(". ");
    cuando.title = fechaAbsoluta(v.fecha);
    const ultima = i === total - 1;
    bVolver.disabled = bHoy.disabled = ultima;
    nota.classList.remove("is-aviso");
    nota.textContent = ultima ? `Versión ${total} de ${total}, la de hoy` : `Versión ${i + 1} de ${total}. Volver no borra nada: se guarda como una versión más`;
  }

  // ---------------- Movimiento ----------------
  let previo = null;
  const animando = () => taller.tareas.has("tiempo");
  function cuadro(t) {
    const dt = previo === null ? 0 : Math.min(0.08, t - previo);
    previo = t;
    if (hoy) {
      hoy.k = Math.min(1, Math.max(0, hoy.k + Math.sign(hoy.hacia - 0.5) * dt / FORJA));
      if (puesto === `${hoy.desde}>${total - 1}`) { comun.uK.value = hoy.k; taller.sombraSucia(); }
      if (hoy.k === 0 && hoy.hacia === 0) { hoy = null; void situar(punto); }
    } else if (salto) {
      if (salto.listo) {
        salto.k = Math.min(1, salto.k + dt / FORJA);
        comun.uK.value = salto.a > salto.de ? salto.k : 1 - salto.k;
        taller.sombraSucia();
        if (salto.k === 1) { const { a } = salto; salto = null; void situar(a); }
      }
    } else if (marcha) {
      const { desde, hasta } = tramo(puntoEn(reloj + dt, total, FORJA, PAUSA), total);
      if (listas.has(desde) && listas.has(hasta)) { // si la siguiente no ha llegado, espera
        reloj += dt;
        if (hasta + 1 < total) void cargar(hasta + 1).catch(() => {});
      }
      else { void cargar(desde).catch(() => {}); void cargar(hasta).catch(() => {}); }
      const p = puntoEn(reloj, total, FORJA, PAUSA);
      if (p !== punto) void situar(p);
      if (p >= total - 1 && reloj > (total - 1) * (FORJA + PAUSA) + 2.5) { parar(); escenario.terminarGrabacion(); }
    } else if (meta !== null) {
      const falta = meta - punto;
      const salto = Math.sign(falta) * Math.min(Math.abs(falta), dt * Math.max(1 / FORJA, Math.abs(falta) * 2.4));
      if (Math.abs(falta) < 1e-3) { const m = meta; meta = null; void situar(m); }
      else void situar(punto + salto);
    }
    camara(dt);
    return true;
  }

  /** De la que se ve a la `i`: solo hace falta traer esa. Hacia atrás, el frente se recoge. */
  async function ir(i) {
    parar();
    const de = hoy && hoy.k > 0.5 ? total - 1 : enPie;
    dejarHoy();
    meta = null;
    if (movimientoReducido()) { void situar(i); return; }
    if (de === i) { salto = null; void situar(i); return; }
    const este = salto = { de, a: i, k: 0, listo: false };
    punto = i;
    pintar();
    try { if (!await poner(Math.min(de, i), Math.max(de, i)) || salto !== este) return; }
    catch (err) { if (salto === este) { salto = null; punto = de; pintar(); noLlego(err); } return; }
    comun.uK.value = i > de ? 0 : 1;
    encajar(i);
    este.listo = true;
    if (listas.has(i)) pintar();
  }
  function noLlego(err) { nota.classList.add("is-aviso"); nota.textContent = `No se pudo traer esa versión: ${mensajeFallo(err)}`; }
  function dejarHoy() { hoy = null; bHoy.setAttribute("aria-pressed", "false"); bHoy.textContent = "Comparar con hoy"; }
  function parar() { marcha = false; bMarcha.textContent = "Reproducir"; }
  function reproducir() {
    dejarHoy();
    meta = salto = null;
    if (punto >= total - 1.01) { punto = 0; reloj = 0; void situar(0); }
    else { reloj = Math.round(punto) * (FORJA + PAUSA); void situar(Math.round(punto)); }
    marcha = true;
    bMarcha.textContent = "Pausa";
  }

  async function compararConHoy() {
    const i = cerca();
    if (hoy) {
      hoy.hacia = hoy.hacia ? 0 : 1;
      bHoy.setAttribute("aria-pressed", String(hoy.hacia === 1));
      bHoy.textContent = hoy.hacia ? `Ver la versión ${i + 1}` : "Comparar con hoy";
      if (movimientoReducido()) { comun.uK.value = hoy.k = hoy.hacia; if (!hoy.k) hoy = null; taller.sombraSucia(); taller.pintar(); }
      return;
    }
    if (i === total - 1) return;
    parar(); meta = salto = null; punto = i;
    hoy = { desde: i, k: 0, hacia: 1 };
    bHoy.setAttribute("aria-pressed", "true");
    bHoy.textContent = `Ver la versión ${i + 1}`;
    pintar();
    try { if (!await poner(i, total - 1) || !hoy) return; } catch { dejarHoy(); return; }
    encajar(total - 1);
    if (movimientoReducido()) hoy.k = 1;
    comun.uK.value = hoy.k;
    taller.sombraSucia(); taller.pintar();
  }

  async function volver() {
    const i = cerca();
    if (i === total - 1) return;
    const { sha } = versiones[i];
    escenario.cerrar();
    try {
      await entrada.h2.restaurarTodo(sha);
      avisar?.(`Has vuelto a la versión ${i + 1}. La de antes sigue guardada: puedes viajar a ella cuando quieras.`);
    } catch (err) { avisar?.(`No se pudo volver a esa versión: ${mensajeFallo(err)}`); }
  }

  function atajo(ev) {
    const enControl = ev.target?.closest?.("button");
    if (ev.key === " " && !enControl) { if (marcha) parar(); else reproducir(); return true; }
    if (ev.key === "ArrowRight" || ev.key === "ArrowLeft") {
      const de = meta ?? salto?.a ?? cerca();
      void ir(Math.min(total - 1, Math.max(0, de + (ev.key === "ArrowRight" ? 1 : -1))));
      return true;
    }
    if (ev.key === "Home" || ev.key === "End") { void ir(ev.key === "Home" ? 0 : total - 1); return true; }
    return false;
  }

  barra.addEventListener("input", () => {
    parar(); dejarHoy(); meta = salto = null;
    const p = Number(barra.value);
    const { desde, hasta } = tramo(p, total);
    if (lenta && !(listas.has(desde) && listas.has(hasta))) { punto = p; pintar(); } // se trae al soltar
    else void situar(p);
  });
  // Al soltar, la pieza termina de forjarse en la versión más cercana.
  barra.addEventListener("change", () => { const i = Math.round(Number(barra.value)); if (movimientoReducido()) void situar(i); else if (listas.has(i)) { salto = null; meta = i; } else void ir(i); });

  // ---------------- Entrada y salida ----------------
  const eraOrtogonal = viewer.ortogonal;
  if (eraOrtogonal) viewer.setOrtogonal(false);
  taller.asentar();
  viewer.alRecargar = () => escenario.cerrar();

  function soltar() {
    vivo = false;
    viewer.alRecargar = null;
    clearInterval(avisoEspera);
    taller.parar("tiempo");
    viewer.controls.removeEventListener("start", alSujetar);
    scene.remove(grupo);
    for (const m of mallas) { m.geometry.dispose(); m.material.dispose(); m.customDepthMaterial?.dispose(); }
    guardadas.clear(); listas.clear();
    if (viewer.dispuesto) return;
    if (eraOrtogonal) viewer.setOrtogonal(true);
    viewer.mesh.visible = viewer.pieces.size === 0;
    viewer._applyPieceVisibility();
    viewer._situarTaller();
  }

  escenario.permitirGrabar({ sufijo: "historia", empezar: () => { punto = total - 1; tocada = false; reproducir(); return 0; } });
  // La página con rótulos y formato vertical sigue siendo la buena para publicar.
  escenario.boton("Vídeo con rótulos", () => window.open(`/static/repeticion.html?doc=${encodeURIComponent(ficha.id)}`, "_blank", "noopener"));
  escenario.listo();
  montarParadas();
  vista.copy(viewer.mesh.geometry.boundingBox ?? (viewer.mesh.geometry.computeBoundingBox(), viewer.mesh.geometry.boundingBox));
  vista.getCenter(quiere.centro); quiere.radio = Math.max(vista.getSize(new THREE.Vector3()).length() / 2, 1);
  camara(0, true);
  await situar(total - 1);
  if (!vivo) return;
  // La pieza del banco se queda a la vista hasta que hay otra igual en su sitio.
  viewer.mesh.visible = false;
  for (const { mesh } of viewer.pieces.values()) mesh.visible = false;
  grupo.visible = true;
  taller.sombraSucia(); taller.pintar();
  if (!movimientoReducido()) taller.animar("tiempo", cuadro);
  // Las demás van llegando, de la más nueva a la más vieja, mientras no cueste. En una pieza grande
  // cada versión tarda medio minuto: ahí solo se trae la que se quiera ver.
  for (let i = total - 1; i >= 0 && vivo && !lenta; i--) {
    try { const l = await cargar(i); if (!vivo) return; retratar(i, l); if (vivo && total <= 24) { vista.union(l.caja); encajar(i); } } catch { /* se avisa si se va a ella */ }
    if (!vivo) return;
    pintar();
    if (listas.size < guardadas.size || [...listas.values()].reduce((s, l) => s + l.posiciones.byteLength, 0) > MAX_MEMORIA * 0.7) break;
  }
  if (vivo && movimientoReducido()) { camara(0, true); taller.pintar(); }
}
