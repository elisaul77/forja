// Forja — simular la impresión (ADR 0045): las piezas se tumban y reparten en el plato, la
// boquilla recorre los contornos de verdad capa a capa y, al acabar, el conjunto se monta solo.
// Todo se calcula en el navegador con la malla que ya está en el visor.
import { asomo } from "./en-mano-core.js?v=20261208";
import * as THREE from "three";
import { movimientoReducido } from "./taller.js?v=20261208";
import { abrirEscenario } from "./escenario.js?v=20261208";
import { calcularEncuadre } from "./viewer-geometria.js?v=20261208";
import { suave } from "./vitrina-core.js?v=20261208";
import {
  Laminador, acumular, anchoTrazo, cajaDe, capasDeMuestra, costeCapa, giroCompacto, girarZ, guionRapido, haciaAbajo,
  numeroCapas, orientar, puntoEn, recorridoCapa, repartir, resumirRecorrido, textoDuracion, transformar,
} from "./impresion-core.js?v=20261208";
import { Cordon, GRUESO_PLATO, crearCabezal, crearPlatos, crearUniformes, materialImpreso } from "./impresion-escena.js?v=20261208";

const CAMA = { ancho: 220, fondo: 220, alto: 250 }; // la misma que usa la revisión de impresión
const MAX_PIEZAS = 400;
const MAX_PLATOS = 9;
const DENSIDAD = 0.1;
const CAPA_LENTA = 2.4; // segundos por capa en «Capa a capa»
const FILAMENTOS = [["Hueso", "#d3ccc0"], ["Naranja", "#f0772b"], ["Rojo", "#c93a34"], ["Verde", "#4d9a64"], ["Azul", "#3f7fc4"], ["Grafito", "#4b4a4c"]];

/** Lo que se ve en el visor: `[{ nombre, pos, geometria, color }]`. */
export function piezasVisibles(viewer) {
  const base = viewer.mesh.geometry.getAttribute("position").array;
  if (!viewer.pieces.size) return [{ nombre: "", pos: base, geometria: viewer.mesh.geometry, color: null }];
  const salida = [];
  for (const [nombre, { mesh }] of viewer.pieces) {
    if (!mesh.visible) continue;
    const ids = mesh.geometry.index.array;
    const pos = new Float32Array(ids.length * 3);
    for (let i = 0; i < ids.length; i++) for (let k = 0; k < 3; k++) pos[i * 3 + k] = base[ids[i] * 3 + k];
    salida.push({ nombre, pos, geometria: mesh.geometry, color: viewer.pieceColors?.[nombre] ?? null });
  }
  return salida;
}

/** Coloca las piezas: tumbadas y repartidas, o como están si no compensa separarlas. */
function planear(piezas, separar) {
  const poner = (p, giro, mover, plato) => Object.assign(p, { giro, mover, plato });
  const enBloque = () => {
    const c = piezas.map((p) => cajaDe(p.pos)).reduce((a, b) => a.map((v, i) => (i < 3 ? Math.min(v, b[i]) : Math.max(v, b[i]))));
    const mover = [(CAMA.ancho - c[0] - c[3]) / 2, (CAMA.fondo - c[1] - c[4]) / 2, -c[2]];
    for (const p of piezas) poner(p, [1, 0, 0, 0, 1, 0, 0, 0, 1], mover, 0);
    return { platos: 1, separadas: false, cabe: [c[3] - c[0] <= CAMA.ancho && c[4] - c[1] <= CAMA.fondo && c[5] - c[2] <= CAMA.alto] };
  };
  if (!separar) return enBloque();
  const huellas = piezas.map((p) => {
    let giro = haciaAbajo(orientar(p.pos).abajo);
    let puesta = transformar(p.pos, giro);
    const compacto = giroCompacto(puesta);
    if (compacto) { giro = girarZ(giro, compacto); puesta = transformar(p.pos, giro); }
    return { giro, caja: cajaDe(puesta) };
  });
  const { lugares, platos } = repartir(huellas.map(({ caja: c }) => [c[3] - c[0], c[4] - c[1]]), CAMA.ancho, CAMA.fondo);
  if (platos > MAX_PLATOS) return enBloque();
  const cabe = new Array(platos).fill(true);
  piezas.forEach((p, i) => {
    let { giro, caja } = huellas[i];
    const l = lugares[i];
    if (l.girado) { giro = girarZ(giro, Math.PI / 2); caja = cajaDe(transformar(p.pos, giro)); }
    if (!l.cabe || caja[5] - caja[2] > CAMA.alto) cabe[l.plato] = false;
    poner(p, giro, [l.x - caja[0], l.y - caja[1], -caja[2]], l.plato);
  });
  return { platos, separadas: true, cabe };
}

const matriz = (g, m) => new THREE.Matrix4().set(g[0], g[1], g[2], m[0], g[3], g[4], g[5], m[1], g[6], g[7], g[8], m[2], 0, 0, 0, 1);

export function simularImpresion(entrada, { avisar } = {}) {
  const { viewer, contenedor } = entrada;
  if (!viewer.mesh) return;
  const piezas = piezasVisibles(viewer);
  if (!piezas.length) { avisar?.("Muestra al menos una pieza para simular su impresión."); return; }
  const yaEnPlato = /^plato/i.test(entrada.disposicion ?? "");
  const escenario = abrirEscenario(entrada, { etiqueta: "Simulación de impresión", clase: "fj-impresion", alCerrar: soltar, alTecla: atajo });
  if (!escenario) return;
  const { taller, scene } = viewer;
  const color = (token, reserva) => {
    const c = new THREE.Color();
    const sonda = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    sonda.fillStyle = reserva;
    sonda.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(token).trim() || reserva;
    sonda.fillRect(0, 0, 1, 1);
    const [r, g, b] = sonda.getImageData(0, 0, 1, 1).data;
    return c.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
  };

  // ---------------- Preparar el trabajo ----------------
  const perfil = { boquilla: 0.4, capa: 0.2 };
  const alto = perfil.capa;
  const ancho = anchoTrazo(perfil.boquilla);
  const plan = planear(piezas, piezas.length <= MAX_PIEZAS && !yaEnPlato);
  const cajaModelo = new THREE.Box3();
  for (const p of piezas) { const c = cajaDe(p.pos); cajaModelo.union(new THREE.Box3(new THREE.Vector3(c[0], c[1], c[2]), new THREE.Vector3(c[3], c[4], c[5]))); }
  const centro = cajaModelo.getCenter(new THREE.Vector3());
  const suelo = cajaModelo.min.z;
  // Los platos van en cuadrícula alrededor del sitio donde luego se monta el conjunto.
  const columnas = Math.ceil(Math.sqrt(plan.platos));
  const filas = Math.ceil(plan.platos / columnas);
  const paso = { x: CAMA.ancho + 34, y: CAMA.fondo + 34 };
  const origen = Array.from({ length: plan.platos }, (_, i) => {
    const fila = Math.floor(i / columnas);
    const enFila = Math.min(columnas, plan.platos - fila * columnas);
    return new THREE.Vector3(centro.x + (i % columnas - (enFila - 1) / 2) * paso.x - CAMA.ancho / 2,
      centro.y + (fila - (filas - 1) / 2) * paso.y - CAMA.fondo / 2, suelo + GRUESO_PLATO);
  });
  const comunes = crearUniformes();
  comunes.uAlto.value = alto; comunes.uAncho.value = ancho;
  const corte = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);
  const grupo = new THREE.Group();
  scene.add(grupo);

  let filamento = 0;
  const colorDe = (p) => new THREE.Color(p.color ?? FILAMENTOS[filamento][1]);
  for (const p of piezas) {
    const placa = matriz(p.giro, p.mover);
    const material = materialImpreso(colorDe(p), comunes, corte);
    material.userData.propios.uPlaca.value.copy(placa);
    p.malla = new THREE.Mesh(p.geometria, material);
    p.malla.castShadow = p.malla.receiveShadow = true;
    p.enPlato = placa.clone().premultiply(new THREE.Matrix4().makeTranslation(origen[p.plato]));
    p.q0 = new THREE.Quaternion(); p.p0 = new THREE.Vector3();
    p.enPlato.decompose(p.p0, p.q0, new THREE.Vector3());
    if (!p.geometria.boundingBox) p.geometria.computeBoundingBox();
    p.centro = p.geometria.boundingBox.getCenter(new THREE.Vector3());
    p.c0 = p.centro.clone().applyMatrix4(p.enPlato); // el vuelo gira la pieza alrededor de su centro
    grupo.add(p.malla);
  }
  const fabrica = crearPlatos(CAMA.ancho, CAMA.fondo, {
    base: getComputedStyle(contenedor).getPropertyValue("--fj-plato").trim() || "#2c2a2b",
    linea: getComputedStyle(contenedor).getPropertyValue("--fj-plato-linea").trim() || "#cfc6bd",
    letra: getComputedStyle(contenedor).getPropertyValue("--fj-plato-letra").trim() || "#f0772b",
    canto: color("--fj-plato-canto", "#6d6a69"), aviso: color("--fj-err", "#e5534b"),
  });
  const trabajos = origen.map((donde, i) => {
    const suyas = piezas.filter((p) => p.plato === i);
    // Un laminador por color: sus piezas se funden si se tocan.
    const porColor = new Map();
    for (const p of suyas) porColor.set(p.color, [...(porColor.get(p.color) ?? []), p]);
    const laminadores = [...porColor].map(([tono, lista]) => {
      const pos = new Float32Array(lista.reduce((n, p) => n + p.pos.length, 0));
      let o = 0;
      for (const p of lista) { transformar(p.pos, p.giro, p.mover, pos, o); o += p.pos.length; }
      const laminador = new Laminador(pos);
      laminador.base = Math.max(laminador.base, 0); // el ruido del giro no crea una capa -1
      return { tono, laminador, desde: Math.round(laminador.base / alto), capas: Math.round(laminador.base / alto) + numeroCapas(laminador, alto) };
    });
    const plato = fabrica.crear(plan.cabe[i]);
    plato.position.copy(donde);
    const cabezal = crearCabezal({
      laton: color("--fj-laton", "#c9a24b"), metal: color("--fj-acero", "#b9b5b0"), carcasa: color("--fj-carcasa", "#242122"), acento: color("--fj-accent", "#f07a2a"),
    });
    cabezal.guia.scale.x = CAMA.ancho + 46;
    const cordones = [0, 1, 2].map(() => new Cordon(comunes)); // la capa en curso y dos ya hechas
    for (const c of cordones) { plato.add(c.malla); }
    grupo.add(plato, cabezal.cabeza, cabezal.guia);
    return { donde, plato, cabezal, cordones, laminadores, capas: Math.max(...laminadores.map((l) => l.capas)), boquilla: new THREE.Vector3(CAMA.ancho / 2, CAMA.fondo / 2, 0), turno: 0 };
  });
  const capas = Math.max(...trabajos.map((t) => t.capas));
  const guion = guionRapido(capas);
  const altoTotal = capas * alto;

  /** Recorrido de una capa del plato, juntando sus colores uno tras otro. */
  function recorrer(trabajo, capa) {
    const partes = trabajo.laminadores.filter((l) => capa >= l.desde && capa < l.capas).map((l) => ({
      ...recorridoCapa(l.laminador, capa - l.desde, { alto, ancho, densidad: DENSIDAD }), tono: colorDe({ color: l.tono }),
    }));
    const n = partes.reduce((s, p) => s + p.tipos.length, 0);
    const r = { segs: new Float32Array(n * 4), tipos: new Uint8Array(n), largo: new Float32Array(n + 1), colores: new Float32Array(n * 3) };
    let o = 0;
    for (const p of partes) {
      r.segs.set(p.segs, o * 4); r.tipos.set(p.tipos, o);
      for (let i = 0; i < p.tipos.length; i++) {
        r.largo[o + i + 1] = r.largo[o] + p.largo[i + 1];
        p.tono.toArray(r.colores, (o + i) * 3);
      }
      o += p.tipos.length;
    }
    r.total = r.largo[n];
    return r;
  }

  // ---------------- Estado de la máquina ----------------
  let fase = "imprimir"; // imprimir | montar | lucir
  let rapido = true;
  let marcha = !movimientoReducido();
  let indice = 0;        // paso del guion (rápido) o capa (lento)
  let avance = 0;        // 0..1 dentro del paso
  let cargado = null;
  let relojFase = 0;
  let relojTotal = 0;
  const pasoActual = () => (rapido ? guion[indice] : { capa: indice, grupo: 1, dura: CAPA_LENTA });
  const pasosTotales = () => (rapido ? guion.length : capas);

  function cargarPaso() {
    const { capa, grupo: g } = pasoActual();
    const clave = `${capa}/${g}`;
    if (cargado === clave) return;
    const seguido = cargado !== null && Number(cargado.split("/")[0]) < capa;
    cargado = clave;
    for (const t of trabajos) {
      const ultima = Math.min(capa + g, t.capas) - 1;
      const acabado = capa >= t.capas;
      if (!seguido) {
        // Salto: hay que rehacer también las dos capas de debajo.
        for (let k = 2; k >= 1; k--) {
          const c = t.cordones[(t.turno + 3 - k) % 3];
          const previa = capa - (k - 1) * g - 1;
          if (acabado || previa < 0) { c.malla.visible = false; continue; }
          const r = recorrer(t, previa);
          c.cargar(r, Math.max(0, previa + 1 - g) * alto, alto * Math.min(g, previa + 1));
          c.propios.uAvance.value = 1e9; c.propios.uCalorHilo.value = 0;
        }
      }
      if (acabado) { for (const c of t.cordones) c.malla.visible = false; t.recorrido = null; continue; }
      const previo = t.cordones[(t.turno + 2) % 3];
      previo.propios.uAvance.value = 1e9;
      const cordon = t.cordones[t.turno];
      t.recorrido = recorrer(t, ultima);
      cordon.cargar(t.recorrido, capa * alto, alto * (ultima - capa + 1));
      cordon.propios.uCalorHilo.value = 1;
      cordon.propios.uCola.value = Math.max(t.recorrido.total * (rapido ? 0.16 : 0.05), 8);
      t.actual = cordon;
      t.turno = (t.turno + 1) % 3;
    }
    const z = suelo + GRUESO_PLATO + capa * alto;
    corte.constant = z + (capa ? 1e-3 : -1e-3); // antes de la primera capa no hay nada, ni la cara de abajo
    comunes.uFrente.value = capa * alto;
    comunes.uBanda.value = Math.max(alto * g * 1.6, altoTotal * 0.012);
    taller.sombraSucia();
    pintarDatos();
  }

  function mover(dt) {
    const { capa, grupo: g } = pasoActual();
    comunes.uCalor.value = rapido ? 0.5 : 0.22;
    trabajos.forEach((t) => {
      const c = t.cabezal;
      let destino;
      if (t.recorrido?.total) {
        const s = t.recorrido.total * avance;
        t.actual.propios.uAvance.value = s;
        const p = puntoEn(t.recorrido, s);
        destino = new THREE.Vector3(p.x, p.y, (capa + g) * alto);
      } else destino = new THREE.Vector3(CAMA.ancho / 2, CAMA.fondo + 6, Math.max(t.capas * alto + 30, 40));
      // En rápido la boquilla va más deprisa que la pantalla: se suaviza para que se lea.
      const k = !dt || !rapido ? 1 : 1 - Math.exp(-dt / 0.045);
      t.boquilla.lerp(destino, t.recorrido ? k : 1 - Math.exp(-dt / 0.35));
      situarCabezal(t);
      c.aspas.rotation.y += dt * 26;
    });
    const viva = trabajos.find((t) => t.recorrido);
    if (viva) {
      taller.brasa.position.copy(viva.boquilla).add(viva.donde);
      taller.brasa.position.z += 4;
      taller.brasa.intensity = 0.9;
    } else taller.brasa.intensity = 0;
  }

  function situarCabezal(t) {
    const p = t.boquilla.clone().add(t.donde);
    t.cabezal.cabeza.position.copy(p);
    t.cabezal.guia.position.set(t.donde.x + CAMA.ancho / 2, p.y + 15, p.z + 31);
    if (fase === "montar") return;
    // De cerca, el cabezal se vuelve translúcido: lo que importa es lo que deja debajo.
    const cerca = THREE.MathUtils.smoothstep(viewer.camera.position.distanceTo(p), 90, 230);
    for (const m of t.cabezal.velo) m.opacity = 0.22 + 0.78 * cerca;
  }

  // ---------------- Al acabar: las piezas se levantan y se montan ----------------
  const conMontaje = plan.separadas && piezas.length > 1;
  const orden = piezas.map((p, i) => [i, p.geometria.boundingBox.min.z]).sort((a, b) => a[1] - b[1]).map(([i]) => i);
  const VUELO = 1.15;
  const SALIDA = 1.1;
  const reparto = Math.min(5, 0.35 * piezas.length);
  const duraMontaje = SALIDA + reparto + VUELO + 0.6;
  const altura = Math.max(cajaModelo.max.z - suelo, 60);

  function velar(opacidad) {
    for (const m of [...fabrica.materiales, ...trabajos.flatMap((t) => t.cabezal.materiales)]) m.opacity = opacidad;
    for (const t of trabajos) {
      t.plato.visible = opacidad > 0.01;
      t.cabezal.cabeza.visible = t.cabezal.guia.visible = opacidad > 0.01;
      t.plato.traverse((o) => { if (o.isMesh) o.castShadow = opacidad > 0.5 && !(o.geometry.isInstancedBufferGeometry); });
    }
  }

  function enSuPlato() {
    for (const p of piezas) {
      p.malla.position.copy(p.p0); p.malla.quaternion.copy(p.q0);
      p.malla.material.userData.propios.uDestello.value = 0;
    }
    trabajos.forEach((t) => t.plato.position.copy(t.donde));
  }

  function montar(t) {
    const fuera = suave(t / SALIDA);
    velar(1 - fuera);
    trabajos.forEach((w) => { w.boquilla.z += 1.2; situarCabezal(w); w.plato.position.z = w.donde.z - fuera * GRUESO_PLATO; });
    const uno = new THREE.Quaternion();
    const v = new THREE.Vector3();
    orden.forEach((i, lugar) => {
      const p = piezas[i];
      const sale = SALIDA * 0.7 + (piezas.length > 1 ? lugar / (piezas.length - 1) : 0) * reparto;
      const x = Math.min(1, Math.max(0, (t - sale) / VUELO));
      const k = suave(x);
      p.malla.quaternion.slerpQuaternions(p.q0, uno, k);
      v.lerpVectors(p.c0, p.centro, k);
      v.z += Math.sin(Math.PI * k) * altura * 0.55 + (1 - k) * fuera * 10;
      p.malla.position.copy(p.centro).applyQuaternion(p.malla.quaternion).negate().add(v);
      const posada = t - sale - VUELO;
      p.malla.material.userData.propios.uDestello.value = posada > -0.12 && posada < 0.7 ? 0.42 * (1 - Math.max(0, posada) / 0.7) : 0;
    });
    taller.sombraSucia();
    return t < duraMontaje;
  }

  function terminarImpresion() {
    fase = conMontaje ? "montar" : "lucir";
    relojFase = 0;
    cargado = null;
    corte.constant = 1e9;
    comunes.uFrente.value = 1e9; comunes.uCalor.value = 0;
    taller.brasa.intensity = 0;
    for (const t of trabajos) { for (const c of t.cordones) c.malla.visible = false; t.recorrido = null; }
    taller.sombraSucia();
    pintarDatos();
  }

  // ---------------- Cámara ----------------
  let tocada = false;
  const alSujetar = () => { tocada = true; };
  viewer.controls.addEventListener("start", alSujetar);
  const radioDe = (caja) => Math.max(caja.getSize(new THREE.Vector3()).length() / 2, 8);
  const cajaObra = new THREE.Box3();
  for (const p of piezas) cajaObra.union(p.geometria.boundingBox.clone().applyMatrix4(p.enPlato));
  const cajaPrimera = new THREE.Box3();
  for (const p of piezas) if (p.plato === 0) cajaPrimera.union(p.geometria.boundingBox.clone().applyMatrix4(p.enPlato));
  cajaPrimera.max.z = Math.min(cajaPrimera.max.z, cajaPrimera.min.z + 2);
  const plano = (caja, cerca, phi) => ({ objetivo: caja.getCenter(new THREE.Vector3()), radio: radioDe(caja) * cerca, phi });
  const vistas = {
    inicio: plano(cajaPrimera, 0.5, 1.22),
    obra: plano(cajaObra, plan.platos > 1 ? 0.74 : 0.98, 1.1),
    final: plano(cajaModelo, 0.84, 1.2),
  };
  const mezcla = (a, b, k) => ({ objetivo: a.objetivo.clone().lerp(b.objetivo, k), radio: a.radio + (b.radio - a.radio) * k, phi: a.phi + (b.phi - a.phi) * k });
  let theta = -Math.PI / 2 - 0.5;

  function encuadrar(dt) {
    if (!rapido && fase === "imprimir") return; // en «Capa a capa» manda la mano
    theta += dt * (fase === "lucir" ? 0.3 : 0.11);
    if (tocada) return;
    let v;
    if (fase === "imprimir") v = mezcla(vistas.inicio, vistas.obra, suave((relojTotal - 2) / 5.5));
    else if (fase === "montar") v = mezcla(vistas.obra, vistas.final, suave((relojFase - 0.4) / (duraMontaje - 0.8)));
    else v = conMontaje ? vistas.final : mezcla(vistas.obra, vistas.final, 0);
    colocarCamara(v);
  }

  /** Tamaño de un píxel a 1 mm de la cámara: de lejos los cordones se funden en vez de parpadear. */
  function medirPixel() {
    comunes.uPixel.value = 2 * Math.tan(viewer.camera.fov * Math.PI / 360) / contenedor.clientHeight;
  }

  function colocarCamara(v) {
    const { clientWidth: w, clientHeight: h } = contenedor;
    // En vertical manda el ancho: ahí el conjunto no puede acercarse tanto.
    const { distancia } = calcularEncuadre({ fov: viewer.camera.fov, aspecto: w / h, radio: v.radio * (w < h ? 1.2 : 1) });
    viewer.controls.target.copy(v.objetivo);
    viewer.camera.position.set(Math.sin(v.phi) * Math.cos(theta), Math.sin(v.phi) * Math.sin(theta), Math.cos(v.phi)).multiplyScalar(distancia).add(v.objetivo);
    viewer.camera.near = Math.max(distancia / 200, 0.05);
    viewer.camera.far = distancia * 60;
    viewer.camera.setViewOffset(w, h, 0, asomo(contenedor, h, 0.06), w, h);
    viewer.controls.update();
  }

  // ---------------- Mandos ----------------
  const pie = document.createElement("div");
  pie.className = "fj-impresion__pie";
  const lista = document.createElement("dl");
  const dato = (rotulo) => {
    const g = document.createElement("div");
    const dt = document.createElement("dt"); dt.textContent = rotulo;
    const dd = document.createElement("dd");
    g.append(dt, dd); lista.append(g);
    return dd;
  };
  const dCapa = dato("Capa");
  const dAltura = dato("Altura");
  const dTiempo = dato("Tiempo");
  const dMaterial = dato("Filamento");
  if (plan.platos > 1) dato("Platos").textContent = String(plan.platos);
  const barra = document.createElement("input");
  barra.type = "range"; barra.min = "0"; barra.max = "1000"; barra.step = "1"; barra.value = "0";
  barra.className = "fj-impresion__barra";
  barra.setAttribute("aria-label", "Avance de la impresión");
  const fila = document.createElement("div");
  fila.className = "fj-impresion__fila";
  const bMarcha = escenario.boton("Pausa", () => alternar(), fila);
  bMarcha.classList.add("fj-impresion__marcha");
  const bLento = escenario.boton("Capa a capa", () => cambiarRitmo(!rapido), fila);
  bLento.setAttribute("aria-pressed", "false");
  const muestras = document.createElement("div");
  muestras.className = "fj-impresion__filamentos";
  muestras.setAttribute("role", "group");
  muestras.setAttribute("aria-label", "Color del filamento");
  FILAMENTOS.forEach(([nombre, tono], i) => {
    const b = escenario.boton("", () => elegirFilamento(i), muestras);
    b.className = "fj-impresion__filamento";
    b.style.setProperty("--filamento", tono);
    b.setAttribute("aria-label", nombre); b.title = nombre;
    b.setAttribute("aria-pressed", String(i === filamento));
  });
  muestras.hidden = piezas.every((p) => p.color);
  const nota = document.createElement("p");
  nota.className = "fj-impresion__nota";
  const sinSitio = plan.cabe.filter((c) => !c).length;
  if (sinSitio) {
    nota.classList.add("is-aviso");
    nota.textContent = plan.platos === 1 ? `No cabe en ${CAMA.ancho} × ${CAMA.fondo} × ${CAMA.alto} mm` : `${sinSitio === 1 ? "Un plato lleva una pieza que no cabe" : `${sinSitio} platos llevan una pieza que no cabe`} en ${CAMA.ancho} × ${CAMA.fondo} × ${CAMA.alto} mm`;
  } else nota.textContent = `Capa ${String(alto).replace(".", ",")} mm, 2 paredes, relleno ${DENSIDAD * 100} %. Tiempo aproximado, sin soportes`;
  fila.append(muestras, nota);
  pie.append(lista, barra, fila);
  escenario.capa.prepend(pie);

  let coste = null;
  function pintarDatos() {
    const hechas = fase === "imprimir" ? Math.min(capas, pasoActual().capa + pasoActual().grupo) : capas;
    dCapa.textContent = `${hechas} de ${capas}`;
    dAltura.textContent = `${(hechas * alto).toLocaleString("es", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} mm`;
    if (coste) {
      const g = (v) => v.toLocaleString("es", { maximumFractionDigits: v < 10 ? 1 : 0 });
      dTiempo.textContent = hechas === capas ? textoDuracion(coste.segundos[capas]) : `${textoDuracion(coste.segundos[hechas])} de ${textoDuracion(coste.segundos[capas])}`;
      dMaterial.textContent = hechas === capas ? `${g(coste.gramos[capas])} g` : `${g(coste.gramos[hechas])} de ${g(coste.gramos[capas])} g`;
    } else dTiempo.textContent = dMaterial.textContent = "…";
    if (document.activeElement !== barra || marcha) barra.value = String(Math.round(1000 * (hechas === capas && fase !== "imprimir" ? 1 : pasoActual().capa / capas)));
    barra.setAttribute("aria-valuetext", `Capa ${hechas} de ${capas}`);
    barra.style.setProperty("--hecho", `${barra.value / 10}%`);
  }

  /** Mide unas capas de muestra sin parar la imagen y calcula tiempo y material. */
  let vivo = true;
  async function calcularCoste() {
    const total = { segundos: new Float64Array(capas + 1), gramos: new Float64Array(capas + 1) };
    for (const t of trabajos) {
      const tomas = [];
      for (const n of capasDeMuestra(t.capas)) {
        const r = recorrer(t, n);
        tomas.push([n, costeCapa(resumirRecorrido(r), { alto, ancho })]);
        await new Promise((ok) => setTimeout(ok, 0));
        if (!vivo) return;
      }
      const suma = acumular(tomas, t.capas);
      for (let n = 0; n <= capas; n++) for (const k of ["segundos", "gramos"]) total[k][n] += suma[k][Math.min(n, t.capas)];
    }
    coste = total;
    // El ritmo sigue al trabajo: las capas con poco que trazar pasan más deprisa.
    const costes = guion.map((p) => Math.sqrt(total.segundos[Math.min(capas, p.capa + p.grupo)] - total.segundos[p.capa]));
    const medio = costes.reduce((a, b) => a + b, 0) / costes.length || 1;
    guion.forEach((p, i) => { if (i > 3) p.dura *= Math.min(1.5, Math.max(0.35, costes[i] / medio)); });
    pintarDatos();
    if (!marcha) viewer.render();
  }

  // ---------------- Reproducción ----------------
  let previo = null;
  function cuadro(t) {
    const dt = previo === null ? 0 : Math.min(0.08, t - previo);
    previo = t;
    if (!marcha) return true;
    if (fase === "imprimir") {
      relojTotal += dt;
      avance += dt / pasoActual().dura;
      if (avance >= 1) {
        if (indice >= pasosTotales() - 1) { terminarImpresion(); return true; }
        avance = Math.min(0.5, (avance - 1) * pasoActual().dura / (rapido ? guion[indice + 1].dura : CAPA_LENTA));
        indice++;
        cargarPaso();
      }
      mover(dt);
    } else {
      relojFase += dt;
      if (fase === "montar" && !montar(relojFase)) { fase = "lucir"; relojFase = 0; montar(1e6); }
      else if (fase === "lucir") {
        if (!conMontaje) trabajos.forEach((w) => { w.boquilla.z = Math.min(w.boquilla.z + dt * 60, w.capas * alto + 90); situarCabezal(w); });
        if (relojFase > 6 && escenario.grabando()) escenario.terminarGrabacion();
      }
    }
    encuadrar(dt);
    medirPixel();
    return true;
  }

  function pintarMarcha() {
    bMarcha.textContent = marcha ? "Pausa" : "Seguir";
    if (fase !== "imprimir") bMarcha.textContent = "Repetir";
  }

  function alternar() {
    if (fase !== "imprimir") { rebobinar(); return; }
    marcha = !marcha;
    pintarMarcha();
  }

  function rebobinar() {
    fase = "imprimir"; indice = 0; avance = 0; relojTotal = 0; relojFase = 0; cargado = null; tocada = false; marcha = true;
    theta = -Math.PI / 2 - 0.5;
    velar(1); enSuPlato();
    trabajos.forEach((t) => t.boquilla.set(CAMA.ancho / 2, CAMA.fondo / 2, 40));
    cargarPaso(); mover(0); pintarMarcha();
  }

  /** Va a la capa `n` (del ratón o del teclado). */
  function irA(n) {
    if (fase !== "imprimir") { fase = "imprimir"; velar(1); enSuPlato(); }
    const capa = Math.min(capas - 1, Math.max(0, n));
    if (rapido) { indice = guion.findIndex((p) => capa < p.capa + p.grupo); } else indice = capa;
    avance = marcha ? 0 : 0.6;
    relojTotal = Math.max(relojTotal, 8);
    cargarPaso(); mover(0); encuadrar(0); pintarMarcha();
    taller.pintar();
  }

  function cambiarRitmo(aRapido) {
    if (fase !== "imprimir") rebobinar();
    const { capa } = pasoActual();
    rapido = aRapido;
    bLento.setAttribute("aria-pressed", String(!rapido));
    marcha = true;
    cargado = null;
    irA(capa);
    if (!rapido) acercar();
  }

  /** «Capa a capa»: la cámara baja a la altura de la boquilla. */
  function acercar() {
    if (tocada) return;
    const t = trabajos.find((w) => w.recorrido);
    if (!t) return;
    const caja = new THREE.Box3();
    const { segs } = t.recorrido;
    const z = pasoActual().capa * alto;
    for (let i = 0; i < segs.length; i += 2) caja.expandByPoint(new THREE.Vector3(segs[i], segs[i + 1], z).add(t.donde));
    if (caja.isEmpty()) return;
    const v = plano(caja, 0.8, 0.95);
    colocarCamara(v);
  }

  function elegirFilamento(i) {
    filamento = i;
    [...muestras.children].forEach((b, k) => b.setAttribute("aria-pressed", String(k === i)));
    for (const p of piezas) p.malla.material.color.copy(colorDe(p));
    if (fase === "imprimir") { cargado = null; cargarPaso(); mover(0); }
    taller.pintar();
  }

  function atajo(ev) {
    if (ev.target?.closest?.("button, input") && ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return false;
    if (ev.key === " ") { alternar(); return true; }
    if (ev.key === "ArrowRight" || ev.key === "ArrowLeft") {
      const { capa, grupo: g } = pasoActual();
      marcha = false; pintarMarcha();
      irA(ev.key === "ArrowRight" ? capa + g : capa - 1);
      return true;
    }
    return false;
  }

  let seguia = false;
  barra.addEventListener("pointerdown", () => { seguia = marcha && fase === "imprimir"; marcha = false; });
  barra.addEventListener("input", () => { marcha = false; irA(Math.round(barra.value / 1000 * (capas - 1))); });
  barra.addEventListener("pointerup", () => { if (seguia) { marcha = true; pintarMarcha(); } });

  // ---------------- Montaje de la escena y salida ----------------
  const luces = { rejilla: taller.rejilla.visible, recorte: viewer.renderer.localClippingEnabled, ortogonal: viewer.ortogonal };
  viewer.renderer.localClippingEnabled = true;
  if (viewer.ortogonal) viewer.setOrtogonal(false);
  viewer.mesh.visible = false;
  for (const { mesh } of viewer.pieces.values()) mesh.visible = false;
  const cajaTaller = cajaModelo.clone();
  for (const o of origen) cajaTaller.union(new THREE.Box3(new THREE.Vector3(o.x, o.y, suelo), new THREE.Vector3(o.x + CAMA.ancho, o.y + CAMA.fondo, suelo + GRUESO_PLATO)));
  cajaTaller.union(cajaObra);
  taller.situar(cajaTaller);
  taller.rejilla.material.uniforms.uPaso.value = 100; // el plato ya lleva sus cuadros de 10 mm
  taller.asentar(); // sin chispas de la forja sobre el plato
  viewer.alRecargar = () => escenario.cerrar();

  function soltar() {
    vivo = false;
    viewer.alRecargar = null;
    taller.parar("impresion");
    viewer.controls.removeEventListener("start", alSujetar);
    scene.remove(grupo);
    for (const p of piezas) p.malla.material.dispose();
    for (const t of trabajos) { t.cabezal.dispose(); t.cordones.forEach((c) => c.dispose()); }
    fabrica.dispose();
    taller.brasa.intensity = 0;
    if (viewer.dispuesto) return;
    viewer.renderer.localClippingEnabled = luces.recorte;
    if (luces.ortogonal) viewer.setOrtogonal(true);
    viewer.mesh.visible = viewer.pieces.size === 0;
    viewer._applyPieceVisibility();
  }

  escenario.permitirGrabar({ sufijo: "impresion", empezar: () => { rapido = true; bLento.setAttribute("aria-pressed", "false"); rebobinar(); return 0; } });
  escenario.listo();
  medirPixel();
  rebobinar();
  if (movimientoReducido()) { marcha = false; irA(Math.round(capas * 0.6)); }
  encuadrar(0);
  void calcularCoste();
  taller.animar("impresion", cuadro);
}
