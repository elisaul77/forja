// Forja — Vitrina (ADR 0044): la pieza sola, a pantalla completa, para enseñarla o grabarla.
// Se forja, gira, se abre en sus piezas y se vuelve a cerrar. Al salir, todo queda como estaba.
import * as THREE from "three";
import { movimientoReducido } from "./taller.js?v=20261208";
import { abrirEscenario } from "./escenario.js?v=20261208";
import { MAX_PIEZAS } from "./explosion.js?v=20261208";
import { CICLO, aperturaEn, datosDe, suave, tituloDe } from "./vitrina-core.js?v=20261208";

export function abrirVitrina(entrada) {
  const { viewer, ficha, contenedor, ensamble } = entrada;
  const articulaciones = () => ensamble?.data?.articulaciones ?? [];
  const seAbre = viewer.pieces.size > 1 && viewer.pieces.size <= MAX_PIEZAS && !viewer.isolatedPiece;
  const escenario = abrirEscenario(entrada, { etiqueta: "Vitrina", alCerrar: soltar });
  if (!escenario) return;

  const pie = document.createElement("div");
  pie.className = "fj-vitrina__pie";
  const titulo = document.createElement("h2");
  titulo.textContent = tituloDe(ficha.nombre);
  const lista = document.createElement("dl");
  for (const [rotulo, valor] of datosDe(ficha)) {
    const grupo = document.createElement("div");
    const dt = document.createElement("dt"); dt.textContent = rotulo;
    const dd = document.createElement("dd"); dd.textContent = valor;
    grupo.append(dt, dd); lista.append(grupo);
  }
  pie.append(titulo, lista);
  escenario.capa.prepend(pie);

  // ---------------- Cámara ----------------
  const bola = new THREE.Spherical();
  const aEsferica = () => {
    const d = viewer.camera.position.clone().sub(viewer.controls.target);
    bola.set(d.length(), Math.acos(THREE.MathUtils.clamp(d.z / d.length(), -1, 1)), Math.atan2(d.y, d.x));
  };
  let tocada = false;
  let sujeta = false;
  let anterior = 0;
  let aperturaPrevia = 0;
  let distancia = 1;
  const encuadrar = () => {
    viewer.ajustarVista([1, -1.25, 0.42]);
    distancia = viewer.camera.position.distanceTo(viewer.controls.target) * 0.92;
  };
  const aplicar = () => {
    const s = Math.sin(bola.phi);
    viewer.camera.position.copy(viewer.controls.target)
      .add(new THREE.Vector3(s * Math.cos(bola.theta), s * Math.sin(bola.theta), Math.cos(bola.phi)).multiplyScalar(bola.radius));
    viewer.controls.update();
  };
  // La pieza va un poco más arriba del centro: el pie lleva el título.
  const desplazar = () => {
    const { clientWidth: w, clientHeight: h } = contenedor;
    viewer.camera.setViewOffset(w, h, 0, h * 0.055, w, h);
  };
  const alSujetar = () => { tocada = true; sujeta = true; };
  const alSoltar = () => { sujeta = false; };
  viewer.controls.addEventListener("start", alSujetar);
  viewer.controls.addEventListener("end", alSoltar);

  const cuadro = (t) => {
    const dt = Math.min(0.1, t - anterior);
    anterior = t;
    const apertura = seAbre ? aperturaEn(t) : 0;
    if (Math.abs(apertura - viewer.explosion.factor) > 1e-4 || (apertura === 0 && viewer.explosion.factor !== 0)) {
      viewer.setExplosion(apertura, articulaciones);
    }
    if (!sujeta) {
      aEsferica();
      bola.theta += dt * 0.24;
      const abre = 1 + apertura * 0.95;
      if (tocada) bola.radius *= abre / (1 + aperturaPrevia * 0.95);
      else {
        const llegada = 1 + 0.35 * (1 - suave(t / 3.2));
        bola.radius = distancia * abre * llegada;
        bola.phi = Math.PI / 2 - (0.3 + 0.13 * Math.sin(t * 0.314 - 0.9));
      }
      aplicar();
    }
    aperturaPrevia = apertura;
    desplazar();
    return true;
  };

  const arrancar = () => {
    anterior = 0; aperturaPrevia = 0; tocada = false; sujeta = false;
    viewer.setExplosion(0, articulaciones);
    encuadrar();
    if (movimientoReducido()) return;
    viewer.forjar(2.4);
    viewer.taller.animar("vitrina", cuadro);
  };

  function soltar() {
    viewer.taller.parar("vitrina");
    viewer.controls.removeEventListener("start", alSujetar);
    viewer.controls.removeEventListener("end", alSoltar);
  }

  escenario.permitirGrabar({ sufijo: "vitrina", empezar: () => { arrancar(); return CICLO; } });
  escenario.listo();
  arrancar();
}
