// Forja — mover el ensamble con la mano (ADR 0048): con el panel Ensamble abierto, se coge una pieza en
// el visor y se mueve por donde su articulación la deja. Solo cambia lo que se ve hasta «Aplicar posición».
import * as THREE from "three";
import { ejeEnPose, poseDeltas } from "./assembly-motion.js?v=20261208";
import { anguloEntre, avanceEnEje, corteConPlano, vaiven } from "./mover-core.js?v=20261208";
import { cssVarColor } from "./viewer.js?v=20261208";
import { movimientoReducido } from "./taller.js?v=20261208";

/** Coloca cada pieza donde dicen los `valores`. `null` = donde están guardadas. */
export function posar(viewer, ensamble, valores) {
  const deltas = valores ? poseDeltas(ensamble, valores) : null;
  for (const [nombre, { mesh }] of viewer.pieces) {
    const m = deltas?.get(nombre);
    if (m) { mesh.matrixAutoUpdate = false; mesh.matrix.fromArray(m); }
    else if (!mesh.matrixAutoUpdate) { mesh.matrixAutoUpdate = true; mesh.updateMatrix(); }
    mesh.updateMatrixWorld(true);
  }
  viewer.taller.sombraSucia();
  viewer.render();
}

export class Mover {
  /** `alMover(valores)`: se ha movido algo a mano; el panel pinta los mandos. */
  constructor(entrada) {
    this.entrada = entrada;
    this.viewer = entrada.viewer;
    this.alMover = null; // lo pone el panel mientras se ve
    this.valores = null;
    this.linea = null;
    this.contenedor = entrada.contenedor;
    this._baja = (ev) => this._coger(ev);
    this._pasa = (ev) => this._mirar(ev);
    this.contenedor.addEventListener("pointerdown", this._baja, true);
    this.contenedor.addEventListener("pointermove", this._pasa);
  }

  get datos() { return this.entrada.ensamble.data; }

  /** ¿Se puede coger algo? Solo con el panel a la vista, en CAD y sin explosión ni escenarios. */
  listo() {
    const { datos, viewer } = this;
    return Boolean(this.alMover) && !datos.obsoleto && datos.articulaciones.length > 0 && !viewer.soloVista && viewer.explosion.factor === 0
      && this.entrada.animation.mode === "cad" && !document.querySelector(".fj-app--vitrina") && !this.pidiendo;
  }

  /** La articulación que mueve esa pieza: la suya, o la del primer antepasado que no esté fijo. */
  articulacionDe(pieza) {
    const porHijo = new Map(this.datos.articulaciones.map((j) => [j.hijo, j]));
    for (let j = porHijo.get(pieza), n = 0; j && n < 64; j = porHijo.get(j.padre), n++) if (j.tipo !== "fijo") return j;
    return null;
  }

  _bajo(ev) {
    if (ev.target !== this.viewer.renderer.domElement) return null;
    const pieza = this.viewer.raycastearMalla(ev.clientX, ev.clientY)?.pieceName;
    return pieza ? this.articulacionDe(pieza) : null;
  }

  _mirar(ev) {
    if (this.arrastre || ev.buttons || this._cuadro) return;
    this._cuadro = requestAnimationFrame(() => {
      this._cuadro = null;
      const j = this.listo() ? this._bajo(ev) : null;
      if (j?.id === this._sobre) return;
      this._sobre = j?.id;
      this.viewer.renderer.domElement.style.cursor = j ? "grab" : "";
      this.mostrarEje(j ? ejeEnPose(this.datos, j, this.valores ?? this.datos.valores) : null);
    });
  }

  _coger(ev) {
    if (ev.button !== 0 || !this.listo()) return;
    const j = this._bajo(ev);
    if (!j) return;
    // Un toque sin mover sigue siendo un clic: se decide al primer movimiento.
    const valores = { ...this.datos.valores, ...(this.valores ?? {}) };
    const { origen, eje } = ejeEnPose(this.datos, j, valores);
    const rayo = this._rayo(ev);
    const canto = j.tipo === "giro" ? !corteConPlano(origen, eje, ...rayo) : avanceEnEje(origen, eje, ...rayo) === null;
    this.arrastre = { j, origen, eje, canto, valor: valores[j.id] ?? 0, x: ev.clientX, y: ev.clientY, movido: false };
    this.arrastre.antes = canto ? null : j.tipo === "giro" ? corteConPlano(origen, eje, ...rayo) : avanceEnEje(origen, eje, ...rayo);
    this.viewer.controls.enabled = false;
    const mover = (e) => this._arrastrar(e);
    const soltar = () => {
      window.removeEventListener("pointermove", mover); window.removeEventListener("pointerup", soltar); window.removeEventListener("pointercancel", soltar);
      const { movido } = this.arrastre;
      this.arrastre = null;
      this.viewer.controls.enabled = true;
      this.viewer.renderer.domElement.style.cursor = "";
      // El clic que sigue al arrastre no señala nada.
      if (movido) { this._sobre = undefined; this.recienMovido = performance.now(); }
    };
    window.addEventListener("pointermove", mover); window.addEventListener("pointerup", soltar); window.addEventListener("pointercancel", soltar);
  }

  _rayo(ev) {
    const r = this.viewer.renderer.domElement.getBoundingClientRect();
    const rayo = new THREE.Raycaster();
    rayo.setFromCamera(new THREE.Vector2((ev.clientX - r.left) / r.width * 2 - 1, 1 - (ev.clientY - r.top) / r.height * 2), this.viewer.camera);
    return [rayo.ray.origin.toArray(), rayo.ray.direction.toArray()];
  }

  _arrastrar(ev) {
    const a = this.arrastre;
    if (!a.movido && Math.hypot(ev.clientX - a.x, ev.clientY - a.y) < 4) return;
    a.movido = true;
    this.viewer.renderer.domElement.style.cursor = "grabbing";
    let paso = 0;
    if (a.canto) { paso = (ev.clientX - a.x - (ev.clientY - a.y)) * (a.j.tipo === "giro" ? 0.5 : 0.25); a.x = ev.clientX; a.y = ev.clientY; }
    else if (a.j.tipo === "giro") {
      const aqui = corteConPlano(a.origen, a.eje, ...this._rayo(ev));
      if (!aqui) return;
      paso = anguloEntre(a.origen, a.eje, a.antes, aqui);
      a.antes = aqui;
    } else {
      const aqui = avanceEnEje(a.origen, a.eje, ...this._rayo(ev));
      if (aqui === null) return;
      paso = aqui - a.antes;
      a.antes = aqui;
    }
    a.valor += paso;
    const [min, max] = a.j.limites;
    const valor = Number(Math.min(max, Math.max(min, a.valor)).toFixed(a.j.tipo === "giro" ? 1 : 2));
    this.poner({ ...this.datos.valores, ...(this.valores ?? {}), [a.j.id]: valor });
    this.alMover?.(this.valores);
  }

  poner(valores) {
    this.valores = valores;
    posar(this.viewer, this.datos, valores);
  }

  /** Enseña el eje como una línea que atraviesa la pieza. */
  mostrarEje(e) {
    if (this.linea) { this.viewer.scene.remove(this.linea); this.linea.geometry.dispose(); this.linea.material.dispose(); this.linea = null; }
    if (e) {
      const largo = this.viewer.taller.radio * 1.3;
      const g = new THREE.CylinderGeometry(largo * 0.003, largo * 0.003, largo * 2, 8);
      this.linea = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: cssVarColor("--fj-accent", "#e0813c"), depthTest: false, transparent: true, opacity: 0.9, toneMapped: false }));
      this.linea.renderOrder = 6;
      this.linea.position.set(...e.origen);
      this.linea.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...e.eje).normalize());
      this.viewer.scene.add(this.linea);
    }
    this.viewer.render();
  }

  /** Mueve de verdad la articulación que se está definiendo, de un límite al otro, para verla. */
  probar(articulacion) {
    this.mostrarEje(articulacion);
    if (movimientoReducido() || articulacion.tipo === "fijo") return;
    const ensayo = { piezas: this.datos.piezas, articulaciones: [{ ...articulacion, id: "ensayo" }], valores: { ensayo: 0 } };
    this.viewer.taller.animar("ensayo", (t) => {
      const v = vaiven(t, articulacion.limites);
      posar(this.viewer, ensayo, { ensayo: v });
      return t < 2.6;
    }, () => posar(this.viewer, ensayo, null));
  }

  /** Todo donde estaba: al cerrar el panel o cambiar de sitio. */
  soltar() {
    this.alMover = null;
    this.pidiendo = null;
    this.viewer.taller.parar("ensayo");
    if (this.valores) { this.valores = null; posar(this.viewer, this.datos, null); }
    if (this.linea) this.mostrarEje(null);
    this.viewer.renderer.domElement.style.cursor = "";
  }

  dispose() {
    this.contenedor.removeEventListener("pointerdown", this._baja, true);
    this.contenedor.removeEventListener("pointermove", this._pasa);
  }
}
