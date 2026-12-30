// Forja — poner a prueba una pieza (ADR 0046): se agarra con el ratón, se tira y la pieza se
// dobla, se pone al rojo donde sufre y, si se pasa de fuerza, se parte. El cálculo es por
// elementos finitos y corre en el navegador (`fem-core.js`, en un worker).
import * as THREE from "three";
import { movimientoReducido } from "./taller.js?v=20261208";
import { abrirEscenario } from "./escenario.js?v=20261208";
import { calcularEncuadre } from "./viewer-geometria.js?v=20261208";
import { suave } from "./vitrina-core.js?v=20261208";
import { piezasVisibles } from "./impresion.js?v=20261208";
import { indices, mandar } from "./fem-core.js?v=20261208";
import { MATERIALES } from "./resistencia-core.js?v=20261208";
import { RIGIDEZ, Trozo, grieta, redondo, textoKilos } from "./rotura-core.js?v=20261208";
import { PiezaViva, crearFlecha } from "./prueba-escena.js?v=20261208";

const EJES = [["De pie", "Z hacia arriba", [0, 0, 1]], ["Tumbada X", "El eje X hacia arriba", [1, 0, 0]], ["Tumbada Y", "El eje Y hacia arriba", [0, 1, 0]]];
const MAX_TRIANGULOS = 600_000;
const mm = (v) => `${v.toLocaleString("es", { maximumFractionDigits: v < 1 ? 2 : v < 10 ? 1 : 0 })} mm`;

/** Un chasquido seco, hecho al vuelo. */
function chasquido(contexto) {
  if (!contexto) return;
  const t = contexto.currentTime;
  const n = Math.floor(contexto.sampleRate * 0.22);
  const ruido = contexto.createBuffer(1, n, contexto.sampleRate);
  const d = ruido.getChannelData(0);
  for (let i = 0; i < n; i++) { const s = i / contexto.sampleRate; d[i] = (Math.random() * 2 - 1) * (Math.exp(-s * 70) + 0.35 * Math.exp(-Math.max(0, s - 0.03) * 45) * (s > 0.03 ? 1 : 0)); }
  const fuente = contexto.createBufferSource(); fuente.buffer = ruido;
  const filtro = contexto.createBiquadFilter(); filtro.type = "bandpass"; filtro.frequency.value = 2300; filtro.Q.value = 0.6;
  const golpe = contexto.createOscillator(); golpe.frequency.setValueAtTime(190, t); golpe.frequency.exponentialRampToValueAtTime(60, t + 0.09);
  const g1 = contexto.createGain(); g1.gain.value = 0.5;
  const g2 = contexto.createGain(); g2.gain.setValueAtTime(0.28, t); g2.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
  fuente.connect(filtro).connect(g1).connect(contexto.destination); golpe.connect(g2).connect(contexto.destination);
  fuente.start(t); golpe.start(t); golpe.stop(t + 0.13);
}

export function ponerAPrueba(entrada, { avisar } = {}) {
  const { viewer, contenedor } = entrada;
  if (!viewer.mesh) return;
  const piezas = piezasVisibles(viewer);
  if (!piezas.length) { avisar?.("Muestra al menos una pieza para ponerla a prueba."); return; }
  const elegida = viewer.selectedPiece;
  const escenario = abrirEscenario(entrada, { etiqueta: "Prueba de resistencia", clase: "fj-impresion fj-prueba", alCerrar: soltarTodo, alTecla: atajo });
  if (!escenario) return;
  const { taller, scene, camera, controls } = viewer;
  const lienzo = viewer.renderer.domElement;
  const estilo = getComputedStyle(document.documentElement);
  const color = (token, reserva) => new THREE.Color(estilo.getPropertyValue(token).trim() || reserva);

  // ---------------- Estado ----------------
  let vivo = true;
  let activa = -1;
  let viva = null;            // PiezaViva
  let datos = null;           // lo que mandó el worker al prepararla
  let fijas = new Set();
  let sujeta = false;
  let campo = null;           // última respuesta: tensiones críticas, punta…
  let pedido = 0;
  let agarre = null;          // punto agarrado, en reposo
  let mano = null;            // { plano, hasta } mientras se tira
  let muestra = null;         // la demostración: { t, hasta }
  let fraccion = 0;           // 0..1 de la rotura
  let direccion = new THREE.Vector3(0, 0, -1);
  let aguanta = Infinity;     // N que rompen en esa dirección
  let exagera = 1;            // lo que se amplía el movimiento para que se vea
  let muelle = null;          // rebote al soltar
  let rota = null;            // { trozo, reloj }
  let eligiendo = false;
  let material = "PLA";
  let eje = 0;
  let radio = 50;
  let audio = null;
  let rompiendo = false;

  const grupo = new THREE.Group();
  scene.add(grupo);
  const fantasma = new THREE.MeshStandardMaterial({ color: 0x8d8984, transparent: true, opacity: 0.07, depthWrite: false, roughness: 0.6 });
  const fantasmas = piezas.map((p) => { const m = new THREE.Mesh(p.geometria, fantasma); grupo.add(m); return m; });
  let flecha = null;
  const cubos = (navigator.hardwareConcurrency ?? 4) <= 4 ? 4000 : 9000;
  const obrero = new Worker(new URL("./prueba-worker.js?v=20261208", import.meta.url), { type: "module" });
  obrero.addEventListener("message", ({ data }) => { if (vivo) alRecibir[data.tipo](data); });
  obrero.addEventListener("error", () => decir("No se pudo calcular esta pieza.", true));

  // ---------------- Mandos ----------------
  const pie = document.createElement("div");
  pie.className = "fj-impresion__pie";
  const lista = document.createElement("dl");
  const dato = (rotulo) => {
    const g = document.createElement("div");
    const dt = document.createElement("dt"); dt.textContent = rotulo;
    const dd = document.createElement("dd"); dd.textContent = "…";
    g.append(dt, dd); lista.append(g);
    return dd;
  };
  const dFuerza = dato("Fuerza");
  const dRompe = dato("Se rompe con");
  const dFlecha = dato("Cede");
  const medidor = document.createElement("div");
  medidor.className = "fj-prueba__medidor";
  medidor.setAttribute("role", "meter"); medidor.setAttribute("aria-label", "Cerca de romper");
  medidor.setAttribute("aria-valuemin", "0"); medidor.setAttribute("aria-valuemax", "100");
  const fila = document.createElement("div");
  fila.className = "fj-impresion__fila";
  const bRomper = escenario.boton("Romper", () => (rota ? reparar() : demostrar(1)), fila);
  bRomper.classList.add("fj-impresion__marcha", "fj-prueba__romper");
  const bSujetar = escenario.boton("Cambiar sujeción", () => elegirCara(!eligiendo), fila);
  bSujetar.setAttribute("aria-pressed", "false");
  const capas = document.createElement("div");
  capas.className = "fj-prueba__capas";
  capas.setAttribute("role", "group"); capas.setAttribute("aria-label", "Cómo se imprime");
  const bEjes = EJES.map(([nombre, ayuda], i) => {
    const b = escenario.boton("", () => { eje = i; alCambiarMaterial(); }, capas);
    b.title = `${ayuda} al imprimir`;
    const n = document.createElement("span"); n.textContent = nombre;
    const v = document.createElement("strong");
    b.append(n, v);
    return b;
  });
  const selector = document.createElement("select");
  selector.className = "fj-prueba__material"; selector.setAttribute("aria-label", "Material");
  for (const m of Object.keys(MATERIALES)) selector.add(new Option(m, m));
  selector.addEventListener("change", () => { material = selector.value; alCambiarMaterial(); });
  const nota = document.createElement("p");
  nota.className = "fj-impresion__nota"; nota.setAttribute("role", "status");
  fila.append(capas, selector, nota);
  pie.append(lista, medidor, fila);
  escenario.capa.prepend(pie);
  const cartel = document.createElement("output");
  cartel.className = "fj-prueba__cartel"; cartel.hidden = true;
  escenario.capa.append(cartel);

  function decir(texto, aviso = false) { nota.textContent = texto; nota.classList.toggle("is-aviso", aviso); }
  const consejo = () => decir(piezas.length > 1 ? "Agarra la pieza y tira. Toca otra para cambiar" : "Agarra la pieza y tira");

  // ---------------- Cuentas ----------------
  /** N que rompen tirando hacia `dir` con las capas en `e`, y dónde. */
  function rotura(dir, e) {
    const i = indices(campo.critT, [dir.x, dir.y, dir.z], EJES[e][2], MATERIALES[material], campo.indice ??= new Float32Array(campo.critT.length / 18));
    const m = mandar(i, campo.todos ??= new Uint8Array(i.length).fill(1));
    return { N: m.valor > 0 ? 1 / m.valor : Infinity, donde: m.donde };
  }

  function recalcular() {
    if (!campo || !viva) return;
    aguanta = rotura(direccion, eje).N;
    const E = RIGIDEZ[material];
    // Se exagera hasta que, a punto de romper, la pieza se mueva una sexta parte de su talla.
    const total = campo.tope * aguanta / E;
    exagera = total > 0 ? 0.3 * radio / total : 1;
    exagera = exagera >= 0.95 ? Math.max(1, redondo(exagera)) : exagera;
    const c = viva.comunes;
    c.uFuerza.value.copy(direccion);
    c.uEje.value.set(...EJES[eje][2]); c.uHilo.value = MATERIALES[material].hilo; c.uCapas.value = MATERIALES[material].capas;
    pintarFuerza();
    pintarCapas();
  }

  function pintarFuerza() {
    if (!campo || !viva) return;
    const c = viva.comunes;
    const N = Number.isFinite(aguanta) ? aguanta * fraccion : 0;
    c.uExagera.value = campo.kMover * N / RIGIDEZ[material] * exagera;
    c.uCarga.value = campo.kTension * Math.abs(N);
  }

  function pintarCapas() {
    const kilos = EJES.map((_, i) => rotura(direccion, i).N);
    const mejor = kilos.indexOf(Math.max(...kilos));
    const gana = kilos[mejor] > Math.min(...kilos) * 1.05;
    bEjes.forEach((b, i) => {
      b.setAttribute("aria-pressed", String(i === eje));
      b.classList.toggle("is-mejor", gana && i === mejor);
      b.lastChild.textContent = textoKilos(kilos[i]);
    });
  }

  let ultimoTexto = 0;
  function pintarDatos(ahora = Infinity) {
    if (ahora - ultimoTexto < 0.06) return;
    ultimoTexto = ahora === Infinity ? 0 : ahora;
    const f = Math.min(1, Math.max(0, fraccion));
    medidor.style.setProperty("--carga", String(f));
    medidor.setAttribute("aria-valuenow", String(Math.round(f * 100)));
    if (!campo) { for (const d of [dFuerza, dRompe, dFlecha]) d.textContent = "…"; return; }
    dFuerza.textContent = textoKilos(aguanta * f);
    dRompe.textContent = textoKilos(aguanta);
    const p = campo.punta;
    const mueve = Math.hypot(...[0, 1, 2].map((k) => p[k * 3] * direccion.x + p[k * 3 + 1] * direccion.y + p[k * 3 + 2] * direccion.z)) * aguanta * f / RIGIDEZ[material];
    dFlecha.textContent = exagera === 1 ? mm(mueve) : `${mm(mueve)} (se ve ×${exagera.toLocaleString("es", { maximumFractionDigits: exagera < 1 ? 2 : 0 })})`;
  }

  function alCambiarMaterial() {
    if (rota) reparar();
    if (campo) { recalcular(); pintarDatos(); }
    taller.pintar();
  }

  // ---------------- Elegir pieza y sujeción ----------------
  function elegirPieza(i) {
    if (i === activa) return;
    if (piezas[i].pos.length / 9 > MAX_TRIANGULOS) { decir("Esta pieza tiene demasiados triángulos para probarla.", true); return; }
    activa = i; pedido++;
    viva?.grupo.removeFromParent(); viva?.dispose(); viva = null;
    campo = datos = rota = agarre = mano = muestra = null; sujeta = false; fraccion = 0;
    fantasmas.forEach((f, k) => { f.visible = true; f.material = fantasma; f.userData.indice = k; });
    decir("Preparando la pieza…"); pintarDatos();
    obrero.postMessage({ tipo: "preparar", pos: piezas[i].pos, cubos });
  }

  const alRecibir = {
    imposible() { decir("Esta malla no encierra material: no se puede probar.", true); },
    lista(d) {
      datos = d;
      const caja = new THREE.Box3().setFromBufferAttribute(new THREE.BufferAttribute(d.pos, 3));
      radio = Math.max(caja.getSize(new THREE.Vector3()).length() / 2, 1);
      viva = new PiezaViva(d, { color: piezas[activa].color ? new THREE.Color(piezas[activa].color) : color("--fj-prueba", "#77736f"), mordaza: color("--fj-mordaza", "#5b8fb0"), radio });
      grupo.add(viva.grupo);
      fantasmas[activa].visible = false;
      flecha?.dispose(); flecha?.grupo.removeFromParent();
      flecha = crearFlecha(color("--fj-ink-1", "#f3eee8"), radio); grupo.add(flecha.grupo);
      const vista = caja.clone().expandByScalar(radio * 0.12);
      taller.situar(vista.isEmpty() ? caja : vista);
      encuadrar(caja);
      sujetar(new Set([d.sujecion.cara]));
      void viewer.renderer.compileAsync?.(scene, camera);
    },
    sujeta({ vale }) {
      sujeta = vale;
      if (!vale) { decir("Esa sujeción no deja nada libre. Elige otra cara.", true); return; }
      if (!eligiendo) { consejo(); demostrar(movimientoReducido() ? 0.6 : 0.8, true); }
    },
    campo(d) {
      if (d.id !== pedido) return;
      if (d.vacio) { decir("Ahí está la mordaza: agarra otra parte.", true); terminarMuestra(); return; }
      const primero = !campo;
      campo = d;
      viva.cargarCampo(d);
      if (primero && muestra) direccion = masDebil();
      recalcular(); pintarDatos();
    },
    rota(d) {
      if (d.id !== pedido || !rompiendo) return;
      rompiendo = false;
      partirse(d);
    },
  };

  function sujetar(caras) {
    fijas = caras; sujeta = false; campo = null; pedido++;
    viva.marcarFijas(fijas);
    fraccion = 0; pintarDatos();
    if (fijas.size) obrero.postMessage({ tipo: "sujetar", grupos: [...fijas] });
    else decir("Toca una cara para sujetarla");
  }

  function elegirCara(si) {
    if (!viva) return;
    if (rota) reparar();
    terminarMuestra();
    eligiendo = si;
    escenario.capa.classList.toggle("is-eligiendo", si);
    bSujetar.setAttribute("aria-pressed", String(si));
    bSujetar.textContent = si ? "Listo" : "Cambiar sujeción";
    viva.comunes.uEligiendo.value = si ? 1 : 0;
    if (si) decir("Toca las caras o los agujeros por donde está sujeta");
    else if (!fijas.size) sujetar(new Set([datos.sujecion.cara]));
    else if (sujeta) { consejo(); demostrar(0.8, true); }
    taller.pintar();
  }

  /** La dirección en que antes cede, mirando a cámara o hacia abajo: por ahí se enseña. */
  function masDebil() {
    let mejor = null;
    const n = new THREE.Vector3(...datos.sujecion.normal);
    for (let i = 0; i < 12; i++) {
      const u = new THREE.Vector3().crossVectors(n, Math.abs(n.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0)).normalize();
      const v = new THREE.Vector3().crossVectors(n, u);
      const d = u.multiplyScalar(Math.cos(i * Math.PI / 12)).addScaledVector(v, Math.sin(i * Math.PI / 12));
      const { N } = rotura(d, eje);
      if (!mejor || N < mejor.N) mejor = { N, d };
    }
    const mira = camera.position.clone().sub(controls.target).normalize();
    if (mejor.d.z > 0.3 || (mejor.d.z > -0.3 && mejor.d.dot(mira) < 0)) mejor.d.negate();
    return mejor.d;
  }

  // ---------------- Tirar ----------------
  const rayo = new THREE.Raycaster();
  function apuntar(ev, dx = 0, dy = 0) {
    const r = lienzo.getBoundingClientRect();
    const p = new THREE.Vector2((ev.clientX + dx - r.left) / r.width * 2 - 1, 1 - (ev.clientY + dy - r.top) / r.height * 2);
    rayo.setFromCamera(p, camera);
    return rayo;
  }
  function tocar(ev) {
    const objetos = fantasmas.filter((f) => f.visible);
    if (viva) objetos.push(viva.entera);
    const directo = apuntar(ev).intersectObjects(objetos, false)[0];
    if (directo?.object === viva?.entera || !viva || eligiendo) return directo ?? null;
    // Se perdona no acertar por poco: un canto fino, un agujero, un dedo.
    const margen = ev.pointerType === "touch" ? 26 : 12;
    for (let i = 0; i < 8; i++) {
      const cerca = apuntar(ev, Math.cos(i * Math.PI / 4) * margen, Math.sin(i * Math.PI / 4) * margen).intersectObject(viva.entera, false)[0];
      if (cerca) return cerca;
    }
    return directo ?? null;
  }

  function agarrar(punto) {
    if (muelle) { muelle = null; fraccion = 0; }
    agarre = punto.clone(); campo = null; pedido++;
    viva.comunes.uExagera.value = viva.comunes.uCarga.value = 0;
    obrero.postMessage({ tipo: "agarrar", punto: agarre.toArray(), id: pedido });
  }

  function alBajar(ev) {
    if (ev.button !== 0 || !ev.isPrimary || !viva) return;
    audio ??= window.AudioContext ? new AudioContext() : null;
    const toque = tocar(ev);
    if (!toque) return;
    if (toque.object !== viva.entera) {
      if (viva.entera.visible && !eligiendo) { ev.stopImmediatePropagation(); elegirPieza(toque.object.userData.indice); }
      return;
    }
    ev.stopImmediatePropagation(); ev.preventDefault();
    if (eligiendo) {
      const cara = datos.grupo[toque.faceIndex * 3];
      const nuevas = new Set(fijas);
      if (nuevas.has(cara)) nuevas.delete(cara); else nuevas.add(cara);
      sujetar(nuevas); taller.pintar();
      return;
    }
    if (rota) { reparar(); return; }
    if (!sujeta || rompiendo) return;
    muestra = null; tocada = true;
    fraccion = 0;
    agarrar(toque.point);
    mano = { id: ev.pointerId, plano: new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), toque.point), hasta: toque.point.clone() };
    lienzo.setPointerCapture(ev.pointerId);
    lienzo.style.cursor = "grabbing";
  }

  let movido = -Infinity; // con el ratón en marcha la cámara no gira sola: movería el blanco
  function alMover(ev) {
    movido = performance.now();
    if (!mano) {
      if (!viva || ev.buttons) return;
      const toque = tocar(ev);
      const encima = toque?.object === viva.entera;
      lienzo.style.cursor = encima ? (eligiendo ? "pointer" : "grab") : toque ? "pointer" : "";
      const cara = encima && eligiendo ? datos.grupo[toque.faceIndex * 3] : -1;
      if (viva.comunes.uSenalada.value !== cara) { viva.comunes.uSenalada.value = cara; }
      return;
    }
    if (ev.pointerId !== mano.id) return;
    apuntar(ev).ray.intersectPlane(mano.plano, mano.hasta);
  }

  function alSoltar(ev) {
    if (!mano || ev.pointerId !== mano.id) return;
    mano = null;
    lienzo.style.cursor = "grab";
    if (!rompiendo) rebotar();
  }

  function rebotar() {
    if (fraccion > 0.01 && !movimientoReducido()) muelle = { de: fraccion, t: 0 };
    else fraccion = 0;
    flecha?.tender(agarre, agarre);
    cartel.hidden = true;
  }

  // ---------------- Demostración, y «Romper» ----------------
  /** Tira sola de la punta. `hasta` 1 = hasta partirla; `bucle` = enseñar una y otra vez. */
  function demostrar(hasta, bucle = false) {
    if (!sujeta || eligiendo) return;
    if (rota) reparar(false);
    mano = null; muelle = null; fraccion = 0;
    const punto = tocada && agarre ? agarre.clone() : new THREE.Vector3(...datos.agarre);
    const previa = tocada && campo ? direccion.clone() : null;
    muestra = { t: 0, hasta, bucle };
    if (!campo || !agarre || !agarre.equals(punto)) agarrar(punto);
    if (previa) direccion = previa; else if (campo) { direccion = masDebil(); recalcular(); }
    pintarMandos();
  }
  function terminarMuestra() { if (muestra) { muestra = null; rebotar(); pintarMandos(); } }

  function pasoMuestra(dt) {
    if (!campo) return;
    muestra.t += dt;
    const { t, hasta, bucle } = muestra;
    if (movimientoReducido()) { fraccion = hasta; if (hasta >= 1 && campo.final) romper(); return; }
    if (bucle) { const c = t % 5.2; fraccion = hasta * (c < 2.6 ? suave(c / 2.6) : c < 3 ? 1 : suave(1 - (c - 3) / 1.4)); return; }
    fraccion = Math.min(hasta, 0.02 + 0.98 * Math.pow(t / 3.4, 1.4));
    if (hasta >= 1 && fraccion >= 1 && campo.final) romper();
  }

  // ---------------- Partirse ----------------
  function romper() {
    if (rompiendo || rota) return;
    rompiendo = true;
    const { donde } = rotura(direccion, eje);
    const s = [0, 1, 2, 3, 4, 5].map((k) => campo.critT[donde * 18 + k] * direccion.x + campo.critT[donde * 18 + 6 + k] * direccion.y + campo.critT[donde * 18 + 12 + k] * direccion.z);
    const punto = [...campo.critP.subarray(donde * 3, donde * 3 + 3)];
    const g = grieta(s, EJES[eje][2], MATERIALES[material]);
    campo.causa = { ...g, punto };
    obrero.postMessage({ tipo: "romper", agarre: agarre.toArray(), punto, normal: g.normal, id: pedido });
  }

  function partirse(d) {
    const { causa } = campo;
    const kilos = textoKilos(aguanta);
    mano = null; muestra = null; cartel.hidden = true;
    flecha.tender(agarre, agarre);
    lienzo.style.cursor = "";
    if (!d.separa) {
      decir(`Cede con ${kilos}, pero la grieta no llega a partirla.`, true);
      rebotar(); pintarMandos();
      return;
    }
    const n = d.normal.map((v) => v * d.signo); // hacia el trozo suelto
    viva.partir(causa.punto, n, d.lado);
    const c = new THREE.Vector3(...d.centro);
    const trozo = new Trozo(d, taller.suelo.position.z + radio * 0.002, radio);
    // Sale disparado con la energía que guardaba: hacia donde se tiraba y separándose del corte.
    const empuje = direccion.clone().multiplyScalar(0.75).addScaledVector(new THREE.Vector3(...n), 0.45).normalize().multiplyScalar(radio * 1.7);
    trozo.v = empuje.toArray();
    const brazo = agarre.clone().sub(c);
    trozo.w = brazo.cross(empuje).multiplyScalar(1 / (d.giro2 * 1.6)).clampLength(0, 6).toArray();
    rota = { trozo, centro: c, t: 0, temblor: 1 };
    muelle = { de: Math.min(1, fraccion), t: 0 };
    viva.comunes.uFresco.value = 1;
    chispear(causa.punto);
    chasquido(audio);
    decir(causa.entreCapas ? `Se despegó entre capas con ${kilos}` : `Se rompió con ${kilos}`);
    if (movimientoReducido()) { for (let i = 0; i < 400 && !trozo.quieto; i++) trozo.paso(0.02); situarTrozo(); muelle = null; fraccion = 0; viva.comunes.uFresco.value = 0; pintarFuerza(); }
    pintarMandos();
  }

  /** Chispas del taller en los triángulos junto a la grieta. */
  function chispear(p) {
    const cerca = [];
    const { pos } = datos;
    for (let t = 0; t < pos.length; t += 9) if (Math.hypot(pos[t] - p[0], pos[t + 1] - p[1], pos[t + 2] - p[2]) < radio * 0.12) cerca.push(t / 9);
    if (cerca.length) taller.encender(pos, cerca, 1.6);
  }

  function situarTrozo() {
    const { trozo, centro } = rota;
    const m = viva.trozo;
    m.quaternion.set(...trozo.q);
    m.position.copy(centro).applyQuaternion(m.quaternion).negate().add(new THREE.Vector3(...trozo.p));
  }

  function reparar(conMuestra = true) {
    if (!rota) return;
    rota = null; rompiendo = false; muelle = null; fraccion = 0;
    viva.recomponer(); taller.asentar(); taller.brasa.intensity = 0;
    pintarFuerza(); pintarDatos(); consejo(); pintarMandos();
    taller.sombraSucia();
    if (conMuestra) taller.pintar();
  }

  function pintarMandos() { bRomper.textContent = rota ? "Reparar" : "Romper"; }

  // ---------------- Cámara y bucle ----------------
  let tocada = false;  // ya se ha tirado a mano
  let girada = false;
  const alGirar = () => { girada = true; };
  controls.addEventListener("start", alGirar);
  function encuadrar(caja) {
    const { clientWidth: w, clientHeight: h } = contenedor;
    const { distancia } = calcularEncuadre({ fov: camera.fov, aspecto: w / h, radio: radio * (w < h ? 1.35 : 1.04) });
    const centro = caja.getCenter(new THREE.Vector3());
    // Se mira de lado a la mordaza: así se ve doblar.
    const n = datos.sujecion.normal;
    const theta = Math.hypot(n[0], n[1]) > 0.5 ? Math.atan2(n[1], n[0]) + (n[1] > 0 ? -1 : 1) * 1.15 : -Math.PI / 2 - 0.6;
    const phi = n[2] > 0.5 ? 1.5 : 1.2; // si cuelga, se mira de frente: desde arriba solo se vería la mordaza
    controls.target.copy(centro);
    camera.position.set(Math.sin(phi) * Math.cos(theta), Math.sin(phi) * Math.sin(theta), Math.cos(phi)).multiplyScalar(distancia).add(centro);
    camera.near = Math.max(distancia / 200, 0.02); camera.far = distancia * 60;
    camera.setViewOffset(w, h, 0, h * 0.07, w, h);
    controls.update();
  }

  const puntaViva = () => {
    const p = campo.punta;
    const k = aguanta * fraccion / RIGIDEZ[material] * exagera;
    return agarre.clone().add(new THREE.Vector3(...[0, 1, 2].map((c) => (p[c * 3] * direccion.x + p[c * 3 + 1] * direccion.y + p[c * 3 + 2] * direccion.z) * k)));
  };

  let previo = null;
  function cuadro(t) {
    const dt = previo === null ? 0 : Math.min(0.05, t - previo);
    previo = t;
    if (!viva) return true;
    if (muestra) pasoMuestra(dt);
    else if (mano && !rompiendo) {
      const v = mano.hasta.clone().sub(agarre);
      const largo = v.length();
      if (campo && largo > radio * 0.01) {
        const d = v.divideScalar(largo);
        if (d.distanceToSquared(direccion) > 1e-6) { direccion.copy(d); recalcular(); }
        const quiere = Math.min(1.02, largo / (radio * 0.95));
        fraccion += (quiere - fraccion) * (1 - Math.exp(-dt / 0.05));
        if (fraccion >= 1 && campo.final) romper();
      } else if (campo) fraccion *= Math.exp(-dt / 0.05);
    } else if (muelle) {
      muelle.t += dt;
      const ritmo = rota ? 34 : 26;
      fraccion = muelle.de * Math.cos(muelle.t * ritmo) * Math.exp(-muelle.t * 6);
      if (muelle.t > 0.95) { muelle = null; fraccion = 0; }
    }
    if (campo) {
      pintarFuerza();
      if ((mano || muestra) && !rota) {
        const desde = puntaViva();
        const hasta = mano ? mano.hasta : desde.clone().addScaledVector(direccion, radio * (0.12 + 0.5 * Math.max(0, fraccion)));
        flecha.tender(desde, hasta);
        rotular(hasta, desde);
      }
    }
    if (rota) {
      rota.t += dt;
      // El primer instante va despacio: es cuando se parte.
      rota.trozo.paso(dt * (rota.t < 0.7 ? 0.22 : Math.min(1, 0.22 + (rota.t - 0.7) * 2.2)));
      situarTrozo();
      viva.comunes.uFresco.value = Math.exp(-rota.t / 0.9);
      taller.brasa.position.set(...campo.causa.punto);
      taller.brasa.intensity = 2.4 * Math.exp(-rota.t / 0.35);
      if (rota.t > 4.6 && escenario.grabando()) escenario.terminarGrabacion();
    }
    if (!girada && performance.now() - movido > 2500 && !mano && !eligiendo && !movimientoReducido()) girar(dt * (rota ? 0.16 : 0.07));
    viva.mirar(camera);
    taller.sombraSucia();
    pintarDatos(t);
    return true;
  }

  function girar(angulo) {
    const v = camera.position.clone().sub(controls.target).applyAxisAngle(new THREE.Vector3(0, 0, 1), angulo);
    camera.position.copy(controls.target).add(v);
    controls.update();
  }

  function rotular(en, desde) {
    const p = en.clone().project(camera);
    const izquierda = p.x < desde.clone().project(camera).x; // el rótulo, del lado al que apunta la flecha
    cartel.hidden = false;
    cartel.value = textoKilos(aguanta * Math.min(1, Math.max(0, fraccion)));
    cartel.style.transform = `translate(${((p.x + 1) / 2 * contenedor.clientWidth + (izquierda ? -16 : 16)).toFixed(1)}px, ${((1 - p.y) / 2 * contenedor.clientHeight - 14).toFixed(1)}px)${izquierda ? " translateX(-100%)" : ""}`;
  }

  function atajo(ev) {
    if (ev.target?.closest?.("button, select")) return false;
    if (ev.key === " " || ev.key === "Enter") { if (rota) reparar(); else demostrar(1); return true; }
    return false;
  }

  // ---------------- Abrir y soltar ----------------
  const antes = { ortogonal: viewer.ortogonal };
  if (viewer.ortogonal) viewer.setOrtogonal(false);
  viewer.mesh.visible = false;
  for (const { mesh } of viewer.pieces.values()) mesh.visible = false;
  taller.asentar();
  viewer.alRecargar = () => escenario.cerrar();
  // En captura: si se agarra la pieza, la cámara no se entera.
  contenedor.addEventListener("pointerdown", bajar, true);
  lienzo.addEventListener("pointermove", alMover);
  lienzo.addEventListener("pointerup", alSoltar);
  lienzo.addEventListener("pointercancel", alSoltar);
  function bajar(ev) { if (ev.target === lienzo) alBajar(ev); }

  function soltarTodo() {
    vivo = false;
    viewer.alRecargar = null;
    obrero.terminate();
    taller.parar("prueba");
    controls.removeEventListener("start", alGirar);
    contenedor.removeEventListener("pointerdown", bajar, true);
    lienzo.removeEventListener("pointermove", alMover);
    lienzo.removeEventListener("pointerup", alSoltar);
    lienzo.removeEventListener("pointercancel", alSoltar);
    lienzo.style.cursor = "";
    scene.remove(grupo);
    viva?.dispose(); flecha?.dispose(); fantasma.dispose();
    void audio?.close();
    taller.brasa.intensity = 0;
    if (viewer.dispuesto) return;
    if (antes.ortogonal) viewer.setOrtogonal(true);
    viewer.mesh.visible = viewer.pieces.size === 0;
    viewer._applyPieceVisibility();
  }

  escenario.permitirGrabar({ sufijo: "prueba", empezar: () => { girada = false; demostrar(1); return 0; } });
  escenario.listo();
  pintarMandos(); pintarDatos();
  const volumen = (p) => { const b = new THREE.Box3().setFromBufferAttribute(new THREE.BufferAttribute(p.pos, 3)).getSize(new THREE.Vector3()); return b.length(); };
  const inicial = piezas.findIndex((p) => p.nombre && p.nombre === elegida);
  elegirPieza(inicial >= 0 ? inicial : piezas.reduce((m, p, i) => (volumen(p) > volumen(piezas[m]) ? i : m), 0));
  taller.animar("prueba", cuadro);
}
