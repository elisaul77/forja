// Forja — visor three.js de una sola malla, con cámara/controles propios.
// Cada instancia de ForjaViewer es independiente: renderer, escena, cámara
// y OrbitControls propios, para que cada pestaña conserve su estado.
import { encuadreLibre } from "./en-mano-core.js?v=20261208";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { decodePieceBundle, nombreIdentificado } from "./piece-data.js?v=20261208";
import { calcularEncuadre, aplicarMarcosOrtograficos, alturaAlRedimensionar, liberarAristas, liberarMalla } from "./viewer-geometria.js?v=20261208";
import { aplicarExplosion } from "./explosion.js?v=20261208";
import { Taller, movimientoReducido } from "./taller.js?v=20261208";
import { piezasTocadas, superficieNueva, textoCambio, triangulosNuevos } from "./metal-core.js?v=20261208";

const loader = new STLLoader();

// Sin filamento asignado la pieza es acero; con filamento, plástico de su color.
const ACERO = { metalness: 0.62, roughness: 0.44 };
const PLASTICO = { metalness: 0, roughness: 0.5 };

// Vistas estándar (barra de herramientas): dirección desde la que mira la cámara.
const VISTAS_ESTANDAR = {
  frontal: [0, -1, 0], posterior: [0, 1, 0], izquierda: [-1, 0, 0],
  derecha: [1, 0, 0], superior: [0, 0, 1], inferior: [0, 0, -1], isometrica: [1, -1, 0.75],
};

/**
 * Resuelve un token CSS (--fj-*) a un color usable por three.js.
 *
 * `getComputedStyle(...).color` no alcanza sola: para colores `oklch()`
 * (usados por varios tokens `--fj-*`, ver `forja-tokens.css`) el navegador
 * puede devolver el `oklch(...)` sin convertir a `rgb()` (queda fuera del
 * gamut sRGB al resolverlo así), y el parser de color de three.js no
 * entiende `oklch()` — cae en blanco en silencio. El canvas 2D sí resuelve
 * `oklch()` a RGB real (`fillStyle` sigue CSS Color 4 completo), así que
 * se usa como conversor final. Nunca se hardcodea un color en JS: todo
 * sale de las custom properties del tema.
 */
export function cssVarColor(nombre, fallback) {
  const sonda = document.createElement("span");
  sonda.style.display = "none";
  sonda.style.color = `var(${nombre})`;
  document.body.appendChild(sonda);
  const resuelto = getComputedStyle(sonda).color;
  document.body.removeChild(sonda);
  return _aRgbPorCanvas(resuelto) || resuelto || fallback;
}

const _lienzoColor = document.createElement("canvas");
_lienzoColor.width = 1;
_lienzoColor.height = 1;
const _ctxColor = _lienzoColor.getContext("2d");

function _aRgbPorCanvas(color) {
  if (!color || !_ctxColor) return null;
  try {
    _ctxColor.fillStyle = "#000000"; // limpia cualquier valor previo por si `color` es inválido
    _ctxColor.fillStyle = color;
    _ctxColor.fillRect(0, 0, 1, 1);
    const [r, g, b] = _ctxColor.getImageData(0, 0, 1, 1).data;
    return `rgb(${r}, ${g}, ${b})`;
  } catch {
    return null;
  }
}

export class ForjaViewer {
  constructor(container) {
    this.container = container;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(window.devicePixelRatio || 1);
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    // ADR 0044: entorno de luz, suelo con sombra, rejilla a escala y metal al rojo.
    this.taller = new Taller({ renderer: this.renderer, scene: this.scene, color: cssVarColor, pintar: () => this.render() });

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1e6);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(150, -150, 120);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = false; // renderizado por evento, no por bucle continuo
    this.controls.target.set(0, 0, 0);
    this.controls.addEventListener("change", () => { if (!this._sinPintar) this.render(); });
    this.controls.addEventListener("start", () => this.taller.parar("vuelo")); // manda la mano

    // The workshop lights the piece; a soft headlight follows the camera so
    // whatever side the user orbits to is lit and no face is left in the dark.
    const linterna = new THREE.DirectionalLight(0xffffff, 0.75);
    linterna.position.set(0.4, 0.6, 0); // a bit up-left of the eye, for relief
    linterna.target.position.set(0, 0, -1);
    this.camera.add(linterna);
    this.camera.add(linterna.target);
    this.scene.add(this.camera);

    this.grid = this.taller.rejilla;
    this.ejes = new THREE.AxesHelper(1); // la escala sigue al modelo (_situarTaller)
    this.ejes.material.toneMapped = false;
    this.scene.add(this.ejes);

    this.mesh = null;
    this.wireframe = false;
    // Estado de la barra de herramientas (fase 24a).
    this.ortogonal = false;
    this.aristas = false;
    this.rayosX = false;
    this.corteActivo = false;
    this.pieces = new Map();
    this.selectedPiece = null;
    this.isolatedPiece = null;
    this.pieceManifest = null;
    // F19 (ADR-0027): vista explosionada de display; `articulaciones` es un getter.
    this.explosion = { factor: 0, articulaciones: () => [] };
    this._piecePointerDown = event => {
      this._piecePointerStart = event.button === 0 ? [event.clientX, event.clientY] : null;
    };
    this._piecePointerUp = event => {
      const start = this._piecePointerStart;
      this._piecePointerStart = null;
      if (!start || event.button !== 0 || Math.hypot(event.clientX - start[0], event.clientY - start[1]) > (event.pointerType === "touch" ? 10 : 4) ||
          (this.canSelectPiece && !this.canSelectPiece())) return;
      const hit = this.raycastearMalla(event.clientX, event.clientY);
      this.onDesignHit?.(hit);
      this.selectPiece(hit?.pieceName ?? null);
      this.onPieceSelection?.();
    };
    this.renderer.domElement.addEventListener("pointerdown", this._piecePointerDown);
    this.renderer.domElement.addEventListener("pointerup", this._piecePointerUp);

    // Fase 4: anotaciones (pines + trazos de pizarra) y previsualización del
    // plano de dibujo, en un grupo aparte para poder limpiarlas sin tocar
    // la malla del documento.
    this.raycaster = new THREE.Raycaster();
    this._grupoAnotaciones = new THREE.Group();
    this.scene.add(this._grupoAnotaciones);
    this._planoPizarra = null;

    this._resizeObserver = new ResizeObserver(() => this.resize());
    this._resizeObserver.observe(container);
    this.resize();
  }

  /** Centro de la malla cargada (o el origen si no hay ninguna) — usado
   * para centrar el plano XY/XZ/YZ de la pizarra, igual que `pizarra.py`. */
  centroEscena() {
    if (this.mesh && this.mesh.geometry.boundingSphere) {
      const c = this.mesh.geometry.boundingSphere.center;
      return [c.x, c.y, c.z];
    }
    return [0, 0, 0];
  }

  /** Vector unitario que mira "hacia la cámara" (normal del plano de
   * pizarra en modo "vista actual", igual que `pizarra.py`). */
  direccionHaciaCamara() {
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    dir.negate();
    return [dir.x, dir.y, dir.z];
  }

  /** Coordenadas normalizadas de dispositivo (-1..1) para un evento de mouse/click. */
  _ndc(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * 2 - 1,
      y: -((clientY - rect.top) / rect.height) * 2 + 1,
    };
  }

  /**
   * Lanza un rayo desde la cámara bajo (clientX, clientY) contra la malla
   * cargada. Devuelve `{punto: [x,y,z], indiceTriangulo}` o `null` si no
   * hay malla o el rayo no la toca. `indiceTriangulo` es el índice del
   * triángulo golpeado tal como lo devuelve three.js sobre una geometría
   * sin indexar (mismo orden que `/documentos/{id}/caras_triangulos`,
   * ambos vienen del mismo STL binario servido por `/malla`).
   */
  raycastearMalla(clientX, clientY) {
    if (!this.mesh) return null;
    const { x, y } = this._ndc(clientX, clientY);
    this.raycaster.setFromCamera({ x, y }, this.camera);
    const targets = this.pieces.size ? [...this.pieces.values()].filter(piece => piece.mesh.visible).map(piece => piece.mesh) : [this.mesh];
    const hits = this.raycaster.intersectObjects(targets, false);
    if (hits.length === 0) return null;
    const hit = hits[0];
    return {
      punto: [hit.point.x, hit.point.y, hit.point.z],
      indiceTriangulo: hit.object.userData.triangleIds?.[hit.faceIndex] ?? hit.faceIndex,
      pieceName: hit.object.userData.pieceName ?? null,
      // Normal de la cara en coordenadas del mundo (para «Mirar de frente»).
      normal: hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld).toArray() : null,
    };
  }

  /** Rango [min, max] de la malla proyectada sobre `normal` (para mover el plano de corte). */
  rangoEscena(normal) {
    const caja = new THREE.Box3();
    if (this.mesh) caja.setFromObject(this.mesh);
    if (caja.isEmpty()) return [-50, 50];
    const n = new THREE.Vector3(...normal);
    let min = Infinity;
    let max = -Infinity;
    for (const x of [caja.min.x, caja.max.x])
      for (const y of [caja.min.y, caja.max.y])
        for (const z of [caja.min.z, caja.max.z]) {
          const d = n.dot(new THREE.Vector3(x, y, z));
          min = Math.min(min, d);
          max = Math.max(max, d);
        }
    return [min, max];
  }

  /** Corta la escena por el plano: oculta lo que queda entre el plano y la cámara. */
  activarCorte(origen, normal) {
    this.corteActivo = true;
    const n = new THREE.Vector3(...normal);
    const plano = new THREE.Plane(n.clone().negate(), n.dot(new THREE.Vector3(...origen)));
    // Local clipping: only the model is cut, never the plane or the strokes.
    this.renderer.localClippingEnabled = true;
    const modelos = [this.mesh, ...[...this.pieces.values()].map((p) => p.mesh)].filter(Boolean);
    for (const obj of modelos) {
      if (obj.userData._ladoOriginal === undefined) obj.userData._ladoOriginal = obj.material.side;
      obj.material.side = THREE.DoubleSide; // ver el interior del corte
      obj.material.clippingPlanes = [plano];
      obj.material.needsUpdate = true;
    }
    this.render();
  }

  desactivarCorte() {
    this.corteActivo = false;
    this.scene.traverse((obj) => {
      if (obj.isMesh && obj.userData._ladoOriginal !== undefined) {
        obj.material.side = obj.userData._ladoOriginal;
        obj.material.clippingPlanes = null;
        obj.material.needsUpdate = true;
        delete obj.userData._ladoOriginal;
      }
    });
    this.render();
  }

  /** Guarda la cámara actual y mira de frente al plano (dirección `normal`). */
  mirarDeFrente(normal) {
    this._vistaGuardada = {
      posicion: this.camera.position.clone(),
      objetivo: this.controls.target.clone(),
      near: this.camera.near,
      far: this.camera.far,
    };
    this.ajustarVista(normal);
  }

  restaurarVista() {
    const v = this._vistaGuardada;
    if (!v) return;
    this.camera.position.copy(v.posicion);
    this.controls.target.copy(v.objetivo);
    this.camera.near = v.near;
    this.camera.far = v.far;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this._vistaGuardada = null;
    this.render();
  }

  /** Muestra (o reemplaza) el plano semitransparente de la pizarra. */
  mostrarPlanoPizarra(origen, normal, tamano = 200) {
    this.ocultarPlanoPizarra();
    const geometria = new THREE.PlaneGeometry(tamano, tamano);
    const material = new THREE.MeshBasicMaterial({
      toneMapped: false,
      color: cssVarColor("--fj-warn", "#e0b23c"),
      transparent: true,
      opacity: 0.15,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const plano = new THREE.Mesh(geometria, material);
    plano.position.set(origen[0], origen[1], origen[2]);
    plano.lookAt(origen[0] + normal[0], origen[1] + normal[1], origen[2] + normal[2]);
    this._planoPizarra = { mesh: plano, origen, normal };
    this.scene.add(plano);
    this.render();
  }

  ocultarPlanoPizarra() {
    if (this._planoPizarra) {
      this.scene.remove(this._planoPizarra.mesh);
      this._planoPizarra.mesh.geometry.dispose();
      this._planoPizarra.mesh.material.dispose();
      this._planoPizarra = null;
      this.render();
    }
  }

  /** Proyecta un punto de pantalla sobre el plano de la pizarra ya colocado. */
  proyectarEnPlanoPizarra(clientX, clientY) {
    if (!this._planoPizarra) return null;
    const { x, y } = this._ndc(clientX, clientY);
    this.raycaster.setFromCamera({ x, y }, this.camera);
    const plano = new THREE.Plane().setFromNormalAndCoplanarPoint(
      new THREE.Vector3(...this._planoPizarra.normal),
      new THREE.Vector3(...this._planoPizarra.origen),
    );
    const destino = new THREE.Vector3();
    const golpeo = this.raycaster.ray.intersectPlane(plano, destino);
    return golpeo ? [destino.x, destino.y, destino.z] : null;
  }

  /** Reemplaza las anotaciones visibles (pines + trazos) por las dadas.
   * `notas`: [{n, punto:[x,y,z], visible}]. `trazos`: [{n, puntos, tipo, visible}]. */
  mostrarAnotaciones(notas, trazos) {
    this._limpiarAnotaciones();
    this._anotaciones = [notas, trazos];
    if (this.soloVista) { this.render(); return; }
    const colorPin = cssVarColor("--fj-accent", "#e0813c");
    const colorTrazo = {
      quitar: cssVarColor("--fj-err", "#c0392b"),
      anadir: cssVarColor("--fj-run", "#2ecc71"),
      medida: cssVarColor("--fj-info", "#3f8fd6"),
      comentario: cssVarColor("--fj-ink-2", "#e7e5e4"),
    };
    const geometriaPin = new THREE.SphereGeometry(Math.max(this._escalaPin(), 0.05), 12, 12);
    const materialPin = new THREE.MeshBasicMaterial({ toneMapped: false, color: colorPin });
    for (const nota of notas) {
      if (!nota.visible) continue;
      const esfera = new THREE.Mesh(geometriaPin, materialPin);
      esfera.position.set(nota.punto[0], nota.punto[1], nota.punto[2]);
      this._grupoAnotaciones.add(esfera);
    }
    for (const trazo of trazos) {
      if (!trazo.visible || !trazo.puntos || trazo.puntos.length < 2) continue;
      const puntos = trazo.puntos.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
      const geometria = new THREE.BufferGeometry().setFromPoints(puntos);
      const material = new THREE.LineBasicMaterial({
        toneMapped: false,
        color: colorTrazo[trazo.tipo] || colorPin,
        linewidth: 2,
      });
      this._grupoAnotaciones.add(new THREE.Line(geometria, material));
    }
    this.render();
  }

  /** ADR 0043: en otra disposición las notas y cotas no tienen sitio (sus puntos son
   * de la principal); se guardan y vuelven a salir al regresar. */
  setSoloVista(activa) {
    if (Boolean(this.soloVista) === activa) return;
    this.soloVista = activa;
    this.mostrarAnotaciones(...(this._anotaciones ?? [[], []]));
    this.mostrarEtiquetasCotas(this._cotasPedidas ?? []);
  }

  _escalaPin() {
    if (!this.mesh || !this.mesh.geometry.boundingSphere) return 1;
    return Math.max(this.mesh.geometry.boundingSphere.radius * 0.02, 0.3);
  }

  _limpiarAnotaciones() {
    for (const hijo of [...this._grupoAnotaciones.children]) {
      this._grupoAnotaciones.remove(hijo);
      hijo.geometry.dispose();
      hijo.material.dispose();
    }
  }

  resize() {
    const rect = this.container.getBoundingClientRect();
    const ancho = Math.max(1, Math.round(rect.width));
    const alto = Math.max(1, Math.round(rect.height));
    this.renderer.setSize(ancho, alto, false);
    this._aspecto = ancho / alto;
    if (this.ortogonal) {
      // El zoom de la rueda se conserva al redimensionar (solo el encuadre explícito lo reinicia).
      // La altura del marco es la del último encuadre (no la distancia): así, encuadrar y
      // redimensionar al mismo tamaño deja exactamente el mismo marco.
      this._alturaOrtogonal = alturaAlRedimensionar({
        alturaGuardada: this._alturaOrtogonal,
        distancia: this.camera.position.distanceTo(this.controls.target),
      });
      aplicarMarcosOrtograficos(this.camera, { altura: this._alturaOrtogonal, aspecto: this._aspecto });
    } else {
      this.camera.aspect = this._aspecto;
      this.camera.updateProjectionMatrix();
    }
    this._situarEnLoLibre();
    this.render();
  }

  /** ADR 0057: algo tapa estos px de cada lado; la pieza se centra en lo que queda. `ya`: sin viaje. */
  apartar(hacia, { ya = false } = {}) {
    const lados = ["arriba", "derecha", "abajo", "izquierda"];
    const b = Object.fromEntries(lados.map((l) => [l, hacia?.[l] ?? 0]));
    const a = this._tapado ?? Object.fromEntries(lados.map((l) => [l, 0]));
    if (lados.every((l) => Math.abs((this._destino ?? a)[l] - b[l]) < 0.5)) return;
    this._destino = b;
    const poner = (k) => { this._tapado = Object.fromEntries(lados.map((l) => [l, a[l] + (b[l] - a[l]) * k])); this._situarEnLoLibre(); };
    this.taller.parar("apartar");
    if (ya || movimientoReducido() || document.hidden) { poner(1); this.render(); return; }
    this.taller.animar("apartar", (t) => { const x = Math.min(1, t / 0.34); poner(1 - (1 - x) ** 3); return x < 1; });
  }

  _situarEnLoLibre() {
    // A pantalla completa manda quien la ocupa: cada escenario encuadra lo suyo.
    if (!this._tapado || document.querySelector(".fj-app--vitrina")) return;
    const { clientWidth: W, clientHeight: H } = this.container;
    const v = encuadreLibre(W, H, this._tapado);
    if (v) this.camera.setViewOffset(W, H, v.x, v.y, v.w, v.h);
    else if (this.camera.view?.enabled) this.camera.clearViewOffset();
  }

  /** Carga una malla STL binaria (ArrayBuffer) reemplazando la anterior.
   * `conservarVista` (Fase 5C): al re-calcular por parámetros no se
   * re-encuadra la cámara, para comparar el antes/después. `resaltar` pone al
   * rojo lo que cambió respecto a la malla anterior (ADR 0044). */
  cargarMallaSTL(arrayBuffer, { conservarVista = false, resaltar = true } = {}) {
    this.alRecargar?.(); // la simulación de impresión usa la malla que está a punto de irse
    const { stl, manifest } = decodePieceBundle(arrayBuffer);
    const geometria = loader.parse(stl);
    geometria.computeVertexNormals();
    geometria.computeBoundingSphere();
    const previous = conservarVista ? new Map([...this.pieces].map(([name, piece]) => [name, piece.visible])) : new Map();
    const selected = conservarVista ? this.selectedPiece : null;
    const isolated = conservarVista ? this.isolatedPiece : null;
    const anterior = resaltar && this.mesh ? this.mesh.geometry.getAttribute("position").array : null;
    const nombresAntes = [...this.pieces.keys()];
    this.taller.asentar();
    this._ultimoCambio = null;
    this._clearPieces();

    if (this.mesh) {
      this.scene.remove(this.mesh);
      liberarMalla(this.mesh);
    }

    const cambio = anterior ? triangulosNuevos(anterior, geometria.getAttribute("position").array) : null;
    if (cambio?.nuevos) {
      cambio.caliente = superficieNueva(anterior, geometria.getAttribute("position").array, cambio.marca);
      const calor = new Float32Array(cambio.total * 3);
      for (let t = 0; t < cambio.total; t++) if (cambio.caliente[t]) calor.fill(1, t * 3, t * 3 + 3);
      geometria.setAttribute("aCalor", new THREE.BufferAttribute(calor, 1));
    }
    const material = this.taller.templar(new THREE.MeshStandardMaterial({ ...ACERO, color: cssVarColor("--fj-acero", "#b4b0ab"), wireframe: this.wireframe }));
    this.mesh = new THREE.Mesh(geometria, material);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.scene.add(this.mesh);
    this.pieceManifest = manifest;
    if (manifest) {
      for (const data of manifest.piezas) {
        const count = data.rangos.reduce((sum, range) => sum + range[1], 0);
        const triangleIds = new Uint32Array(count);
        const indices = new Uint32Array(count * 3);
        const bounds = new THREE.Box3();
        const vertex = new THREE.Vector3();
        const positions = geometria.getAttribute("position");
        let cursor = 0;
        for (const [first, length] of data.rangos) {
          for (let triangle = first; triangle < first + length; triangle++, cursor++) {
            triangleIds[cursor] = triangle;
            for (let corner = 0; corner < 3; corner++) {
              const vertexIndex = triangle * 3 + corner;
              indices[cursor * 3 + corner] = vertexIndex;
              bounds.expandByPoint(vertex.fromBufferAttribute(positions, vertexIndex));
            }
          }
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", geometria.getAttribute("position"));
        geometry.setAttribute("normal", geometria.getAttribute("normal"));
        if (cambio?.nuevos) geometry.setAttribute("aCalor", geometria.getAttribute("aCalor"));
        geometry.setIndex(new THREE.BufferAttribute(indices, 1));
        // BufferGeometry.computeBoundingBox scans all shared positions, not
        // just this piece's indices. Accumulate this subset's actual bounds.
        geometry.boundingBox = bounds;
        geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
        const pieceMesh = new THREE.Mesh(geometry, this.taller.templar(material.clone()));
        pieceMesh.castShadow = pieceMesh.receiveShadow = true;
        pieceMesh.userData = { triangleIds, pieceName: nombreIdentificado(manifest, data.nombre) };
        this.scene.add(pieceMesh);
        this.pieces.set(data.nombre, { ...data, mesh: pieceMesh, visible: previous.get(data.nombre) ?? true });
      }
      this.mesh.visible = this.pieces.size === 0;
    }
    this.isolatedPiece = this.pieces.has(isolated) ? isolated : null;
    this._aplicarExplosion();
    this._applyPieceColors();
    this.selectPiece(this.pieces.has(selected) ? selected : null);
    this._applyPieceVisibility();
    // La barra de herramientas conserva aristas y rayos X al recargar la malla.
    if (this.aristas) this.setAristas(true);
    if (this.rayosX) this.setRayosX(true);
    this._situarTaller();
    if (conservarVista) this.render();
    else this.ajustarVista();
    if (cambio) this._contarCambio(cambio, nombresAntes);
  }

  /** Enciende lo que cambió y avisa a la pestaña con una frase (`onCambio`). */
  _contarCambio(cambio, antes) {
    const piezas = [...this.pieces.values()];
    const texto = textoCambio({ antes, ahora: piezas.map((p) => p.nombre), nuevos: cambio.nuevos, tocadas: piezasTocadas(piezas, cambio.marca) });
    if (!texto) return;
    const triangulos = [];
    for (let t = 0; t < cambio.total; t++) if (cambio.caliente?.[t]) triangulos.push(t);
    this._ultimoCambio = triangulos;
    this.repetirCambio();
    this.onCambio?.(texto, triangulos.length > 0);
  }

  /** Vuelve a poner al rojo el último cambio («Ver otra vez»). */
  repetirCambio() {
    if (this._ultimoCambio?.length) this.taller.encender(this.mesh.geometry.getAttribute("position").array, this._ultimoCambio);
  }

  /** La pieza se forja de abajo arriba (al abrirla y en la Vitrina). */
  forjar(duracion) {
    if (this.mesh) this.taller.forjar(this.mesh.geometry.getAttribute("position").array, duracion);
  }

  /** Suelo, sombra y ejes a la medida del modelo, con las piezas donde estén ahora. */
  _situarTaller() {
    if (!this.mesh) return;
    const caja = new THREE.Box3();
    const una = new THREE.Box3();
    for (const { mesh } of this.pieces.values()) {
      if (!mesh.geometry.boundingBox.isEmpty()) caja.union(una.copy(mesh.geometry.boundingBox).translate(mesh.position));
    }
    if (caja.isEmpty()) {
      if (!this.mesh.geometry.boundingBox) this.mesh.geometry.computeBoundingBox();
      caja.copy(this.mesh.geometry.boundingBox);
    }
    this.taller.situar(caja);
    this.ejes.scale.setScalar(this.mesh.geometry.boundingSphere.radius * 0.35);
    this.alSituar?.();
  }

  /** Como `ajustarVista`, pero la cámara viaja hasta allí en vez de saltar. */
  volarA(direction, sphere = null) {
    const foto = () => ({
      posicion: this.camera.position.clone(), objetivo: this.controls.target.clone(),
      near: this.camera.near, far: this.camera.far, altura: this._alturaOrtogonal, zoom: this.camera.zoom,
    });
    this.taller.parar("vuelo");
    if (movimientoReducido() || !this.mesh || document.hidden) { this.ajustarVista(direction, sphere); return; }
    const a = foto();
    this._sinPintar = true;
    this.ajustarVista(direction, sphere);
    this._sinPintar = false;
    const b = foto();
    const esferica = ({ posicion, objetivo }) => {
      const d = posicion.clone().sub(objetivo);
      const r = d.length();
      return { r, phi: Math.acos(Math.min(1, Math.max(-1, d.z / r))), theta: Math.atan2(d.y, d.x) };
    };
    const ea = esferica(a);
    const eb = esferica(b);
    const giro = Math.atan2(Math.sin(eb.theta - ea.theta), Math.cos(eb.theta - ea.theta));
    const colocar = (k) => {
      const mezcla = (x, y) => x + (y - x) * k;
      const r = mezcla(ea.r, eb.r); const phi = mezcla(ea.phi, eb.phi); const theta = ea.theta + giro * k;
      this.controls.target.lerpVectors(a.objetivo, b.objetivo, k);
      this.camera.position.copy(this.controls.target).add(new THREE.Vector3(
        r * Math.sin(phi) * Math.cos(theta), r * Math.sin(phi) * Math.sin(theta), r * Math.cos(phi)));
      this.camera.near = Math.min(a.near, b.near); this.camera.far = Math.max(a.far, b.far);
      if (this.ortogonal) {
        this._alturaOrtogonal = mezcla(a.altura ?? b.altura, b.altura);
        this.camera.zoom = mezcla(a.zoom, b.zoom);
        aplicarMarcosOrtograficos(this.camera, { altura: this._alturaOrtogonal, aspecto: this._aspecto });
      } else this.camera.updateProjectionMatrix();
      this._sinPintar = true; this.controls.update(); this._sinPintar = false;
    };
    const DURA = 0.55;
    colocar(0);
    this.taller.animar("vuelo", (t) => {
      const x = Math.min(1, t / DURA);
      colocar(1 - (1 - x) ** 4);
      if (x < 1) return true;
      this.camera.position.copy(b.posicion); this.controls.target.copy(b.objetivo);
      this.camera.near = b.near; this.camera.far = b.far;
      this.camera.updateProjectionMatrix();
      this._sinPintar = true; this.controls.update(); this._sinPintar = false;
      return false;
    });
  }

  /** Encuadra la cámara sobre la malla cargada (o el origen si no hay ninguna). */
  ajustarVista(direction = [1, -1, 0.75], sphere = null) {
    this.taller.parar("vuelo");
    if (!this.mesh || !this.mesh.geometry.boundingSphere) {
      this.render();
      return;
    }
    const esfera = sphere ?? this.mesh.geometry.boundingSphere;
    const centro = esfera.center.clone();
    const radio = Math.max(esfera.radius, 1);

    this.controls.target.copy(centro);
    // Ortográfica no tiene fov: calcularEncuadre usa la distancia de referencia y la altura del marco.
    const { distancia, altura } = calcularEncuadre({
      ortogonal: this.ortogonal, fov: this.camera.fov, aspecto: this._aspecto, radio,
    });
    this.camera.up.set(0, 0, 1);
    // OrbitControls caches the Z-up frame at construction. Keep it fixed;
    // a tiny offset avoids a degenerate look-at at the exact vertical pole.
    const viewDirection = new THREE.Vector3(...direction);
    if (viewDirection.x === 0 && viewDirection.y === 0) viewDirection.y = -1e-6;
    this.camera.position.copy(centro).add(viewDirection.normalize().multiplyScalar(distancia));
    this.camera.near = Math.max(radio / 100, 0.01);
    this.camera.far = distancia * 50;
    if (this.ortogonal) {
      // Encuadre explícito: el zoom vuelve a 1.
      this._alturaOrtogonal = altura;
      aplicarMarcosOrtograficos(this.camera, { altura, aspecto: this._aspecto, reiniciarZoom: true });
    } else {
      this.camera.updateProjectionMatrix();
    }
    this.controls.update();
    this.render();
  }

  showDesignPreview(buffer) {
    if (this.designPreview) {
      this.scene.remove(this.designPreview);
      this.designPreview.geometry.dispose(); this.designPreview.material.dispose();
      this.designPreview = null;
    }
    if (buffer) {
      const geometry = loader.parse(buffer);
      const material = new THREE.MeshStandardMaterial({color:cssVarColor("--fj-info", "#38bdf8"), transparent:true, opacity:0.45, depthWrite:false, side:THREE.DoubleSide});
      this.designPreview = new THREE.Mesh(geometry,material); this.scene.add(this.designPreview);
    }
    this.render();
  }

  showDesignLines(lines) {
    if (this.designLines) {
      this.scene.remove(this.designLines);
      this.designLines.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});
    }
    this.designLines=new THREE.Group();
    for(const points of lines) {
      const geometry=new THREE.BufferGeometry().setFromPoints(points.map(p=>new THREE.Vector3(...p)));
      this.designLines.add(new THREE.Line(geometry,new THREE.LineBasicMaterial({toneMapped:false,color:cssVarColor("--fj-accent", "#f97316"),depthTest:false})));
    }
    this.scene.add(this.designLines);this.render();
  }

  showDesignPoints(points) {
    this.showDesignLines(points.map(p=>[[p[0]-0.5,p[1],p[2]],[p[0]+0.5,p[1],p[2]]]));
  }

  /** Encuadra la cámara sobre un conjunto de puntos (marcas de una indicación). */
  focusDesignPoints(points) {
    if (!points?.length) return;
    const box = new THREE.Box3().setFromPoints(points.map(p => new THREE.Vector3(...p)));
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    // Radio mínimo: una sola marca no debe dejar la cámara dentro del marcador.
    const modelRadius = this.mesh?.geometry?.boundingSphere?.radius ?? 0;
    sphere.radius = Math.max(sphere.radius, 30, modelRadius * 0.3);
    this.ajustarVista(this.direccionHaciaCamara(), sphere);
  }

  setWireframe(enabled) {
    this.wireframe = enabled;
    if (this.mesh) this.mesh.material.wireframe = enabled;
    for (const piece of this.pieces.values()) piece.mesh.material.wireframe = enabled;
    this.render();
  }

  /** fdm-D: color de material por pieza ({nombre: "#RRGGBB"}); las piezas
   * sin color vuelven al tono neutro del visor. Persiste entre recargas. */
  setPieceColors(colores = {}) {
    this.pieceColors = { ...colores };
    this._applyPieceColors();
    this.render();
  }

  _applyPieceColors() {
    const neutro = cssVarColor("--fj-acero", "#b4b0ab");
    for (const [name, piece] of this.pieces) {
      const filamento = this.pieceColors?.[name];
      Object.assign(piece.mesh.material, filamento ? PLASTICO : ACERO);
      piece.mesh.material.color.set(filamento ?? neutro);
    }
  }

  /** Vista estándar (1-6 y 0 en la barra): la cámara mira desde la cara indicada. */
  setVistaEstandar(nombre) {
    const direccion = VISTAS_ESTANDAR[nombre];
    if (!direccion) throw new Error(`vista estándar desconocida: ${nombre}`);
    this.volarA(direccion);
  }

  /** Ortográfica (true) o perspectiva (false). Mantiene la posición y la luz frontal. */
  setOrtogonal(enabled) {
    if (enabled === this.ortogonal) return;
    const previa = this.camera;
    const nueva = enabled
      ? new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 1e6)
      : new THREE.PerspectiveCamera(45, 1, 0.1, 1e6);
    nueva.up.set(0, 0, 1);
    nueva.position.copy(previa.position);
    nueva.quaternion.copy(previa.quaternion);
    for (const hijo of [...previa.children]) { previa.remove(hijo); nueva.add(hijo); }
    this.scene.remove(previa);
    this.scene.add(nueva);
    this.camera = nueva;
    this.controls.object = nueva;
    this.ortogonal = enabled;
    this.resize();
  }

  _objetosModelo() {
    return [this.mesh, ...[...this.pieces.values()].map((p) => p.mesh)].filter(Boolean);
  }

  /** Aristas vivas: líneas en los bordes con ángulo mayor de 30 grados. */
  setAristas(enabled) {
    this.aristas = enabled;
    for (const objeto of this._objetosModelo()) {
      liberarAristas(objeto);
      if (!enabled) continue;
      const lineas = new THREE.LineSegments(
        new THREE.EdgesGeometry(objeto.geometry, 30),
        new THREE.LineBasicMaterial({ toneMapped: false, color: cssVarColor("--fj-ink-1", "#fafaf9") }),
      );
      lineas.userData.esAristas = true;
      objeto.add(lineas);
    }
    this.render();
  }

  /** Rayos X: el modelo se ve translúcido para revisar el interior. */
  setRayosX(enabled) {
    this.rayosX = enabled;
    for (const objeto of this._objetosModelo()) {
      const material = objeto.material;
      material.transparent = enabled;
      material.opacity = enabled ? 0.3 : 1;
      material.depthWrite = !enabled;
      material.needsUpdate = true;
    }
    this.render();
  }

  setEjes(enabled) {
    this.ejes.visible = enabled;
    this.render();
  }

  /** PNG de la vista actual (para descargar). */
  capturar() {
    this.taller.asentar();
    const vista = this.camera.view?.enabled ? { ...this.camera.view } : null; // la foto es de la pieza, no del hueco que dejan los mandos
    if (vista) this.camera.clearViewOffset();
    this.render();
    const foto = this.renderer.domElement.toDataURL("image/png");
    if (vista) { this.camera.setViewOffset(vista.fullWidth, vista.fullHeight, vista.offsetX, vista.offsetY, vista.width, vista.height); this.render(); }
    return foto;
  }

  setGridVisible(enabled) {
    this.grid.visible = enabled;
    this.render();
  }

  selectPiece(name) {
    this.selectedPiece = this.pieces.has(name) ? name : null;
    if (typeof this.onSeleccion === "function") this.onSeleccion(this.selectedPiece);
    const accent = new THREE.Color(cssVarColor("--fj-accent", "#e0813c"));
    for (const [key, piece] of this.pieces) {
      piece.mesh.material.emissive.copy(key === this.selectedPiece ? accent : new THREE.Color(0));
      piece.mesh.material.emissiveIntensity = key === this.selectedPiece ? 0.4 : 0;
    }
    this.render();
  }

  /** Enciende un poco una pieza sin elegirla (el cursor está sobre su ficha). `null` la apaga. */
  avivarPieza(name) {
    const cuales = [name].flat();
    const tono = new THREE.Color(cssVarColor("--fj-accent", "#e0813c"));
    for (const [key, { mesh }] of this.pieces) {
      if (key === this.selectedPiece) continue;
      mesh.material.emissive.copy(cuales.includes(key) ? tono : new THREE.Color(0));
      mesh.material.emissiveIntensity = cuales.includes(key) ? 0.22 : 0;
    }
    this.render();
  }

  /** Ese color en esa pieza, solo en pantalla: guardar o recargar pone el de verdad. */
  probarColor(name, color) {
    const antes = this.pieceColors;
    this.pieceColors = { ...antes, [name]: color ?? undefined };
    this._applyPieceColors();
    this.pieceColors = antes;
    this.render();
  }

  /** F19: fija el factor (0 a 1) de la vista explosionada. No persiste nada. */
  setExplosion(factor, articulaciones) {
    this.explosion = { factor, articulaciones };
    this._aplicarExplosion();
    this.render();
  }

  _aplicarExplosion() {
    this._moverExplosion();
    this._situarTaller();
  }

  _moverExplosion() {
    const { factor, articulaciones } = this.explosion;
    // Factor 0: todas a su sitio, sin calcular nada (la carga normal no paga coste).
    if (factor === 0) {
      for (const pieza of this.pieces.values()) pieza.mesh.position.set(0, 0, 0);
      return;
    }
    aplicarExplosion(this.pieces, factor, articulaciones());
  }

  setPieceVisible(name, visible) {
    if (this.pieces.has(name)) this.pieces.get(name).visible = visible;
    this._applyPieceVisibility();
  }

  isolatePiece(name) {
    this.isolatedPiece = this.pieces.has(name) ? name : null;
    this._applyPieceVisibility();
  }

  showAllPieces() {
    this.isolatedPiece = null;
    for (const piece of this.pieces.values()) piece.visible = true;
    this._applyPieceVisibility();
  }

  framePiece(name) {
    const piece = this.pieces.get(name);
    if (piece) this.volarA(this.direccionHaciaCamara(), piece.mesh.geometry.boundingSphere);
  }

  _applyPieceVisibility() {
    for (const [name, piece] of this.pieces) {
      piece.mesh.visible = this.isolatedPiece ? name === this.isolatedPiece : piece.visible;
    }
    this.taller.sombraSucia();
    this.render();
  }

  _clearPieces() {
    for (const piece of this.pieces.values()) {
      this.scene.remove(piece.mesh);
      liberarMalla(piece.mesh);
    }
    this.pieces.clear();
    this.selectedPiece = null;
    this.isolatedPiece = null;
  }

  /** G3: vista superpuesta de dos estados. `estados` = {pieza: añadida|
   * quitada|cambiada|igual}. Se dibuja B entero coloreado por estado y, de
   * A, las piezas quitadas en rojo translúcido. La malla normal se oculta
   * hasta `salirComparacion()`. */
  mostrarComparacion(bufferA, bufferB, estados) {
    this.salirComparacion();
    const colores = { "añadida": 0x3fb950, quitada: 0xe5534b, cambiada: 0xe3a008, igual: 0x8b8b8b };
    const grupo = new THREE.Group();
    const agregar = (buffer, filtro, transparente) => {
      const { stl, manifest } = decodePieceBundle(buffer);
      const geom = loader.parse(stl);
      geom.computeVertexNormals();
      const piezas = manifest?.piezas ?? [{ nombre: "documento", rangos: [[0, geom.getAttribute("position").count / 3]] }];
      for (const pieza of piezas) {
        const estado = estados[pieza.nombre] ?? "igual";
        if (!filtro(estado)) continue;
        const indices = [];
        for (const [primero, n] of pieza.rangos) for (let t = primero; t < primero + n; t++) indices.push(t * 3, t * 3 + 1, t * 3 + 2);
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", geom.getAttribute("position"));
        g.setAttribute("normal", geom.getAttribute("normal"));
        g.setIndex(indices);
        const mat = new THREE.MeshStandardMaterial({ color: colores[estado], metalness: 0.1, roughness: 0.7,
          transparent: transparente, opacity: transparente ? 0.35 : 1, depthWrite: !transparente });
        grupo.add(new THREE.Mesh(g, mat));
      }
    };
    agregar(bufferB, () => true, false);
    agregar(bufferA, estado => estado === "quitada", true);
    this._comparacion = grupo;
    this.taller.asentar();
    this.taller.sombraSucia();
    this.scene.add(grupo);
    if (this.mesh) this.mesh.visible = false;
    for (const piece of this.pieces.values()) piece.mesh.visible = false;
    this.render();
  }

  /** Historial 2.0: vista dividida antes/después con deslizador. A la
   * izquierda de `division` (0..1 del ancho) se dibuja el estado A, a la
   * derecha el B; colores por estado de pieza como la superposición. */
  mostrarComparacionDividida(bufferA, bufferB, estados) {
    this.salirComparacion();
    const colores = { "añadida": 0x3fb950, quitada: 0xe5534b, cambiada: 0xe3a008, igual: 0x8b8b8b };
    const crear = buffer => {
      const grupo = new THREE.Group();
      const { stl, manifest } = decodePieceBundle(buffer);
      const geom = loader.parse(stl);
      geom.computeVertexNormals();
      const piezas = manifest?.piezas ?? [{ nombre: "documento", rangos: [[0, geom.getAttribute("position").count / 3]] }];
      for (const pieza of piezas) {
        const estado = estados[pieza.nombre] ?? "igual";
        const indices = [];
        for (const [primero, n] of pieza.rangos) for (let t = primero; t < primero + n; t++) indices.push(t * 3, t * 3 + 1, t * 3 + 2);
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", geom.getAttribute("position"));
        g.setAttribute("normal", geom.getAttribute("normal"));
        g.setIndex(indices);
        grupo.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: colores[estado] ?? colores.igual, metalness: 0.1, roughness: 0.7 })));
      }
      return grupo;
    };
    const grupoA = crear(bufferA);
    const grupoB = crear(bufferB);
    const grupo = new THREE.Group();
    grupo.add(grupoA, grupoB);
    this._comparacion = grupo;
    this.taller.asentar();
    this.taller.sombraSucia();
    this._division = { a: grupoA, b: grupoB, x: 0.5 };
    this.scene.add(grupo);
    if (this.mesh) this.mesh.visible = false;
    for (const piece of this.pieces.values()) piece.mesh.visible = false;
    this.render();
  }

  fijarDivision(fraccion) {
    if (!this._division) return;
    this._division.x = Math.min(1, Math.max(0, fraccion));
    this.render();
  }

  salirComparacion() {
    this._division = null;
    this.renderer.setScissorTest(false);
    if (!this._comparacion) return;
    this.scene.remove(this._comparacion);
    this._comparacion.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
    this._comparacion = null;
    if (this.mesh) this.mesh.visible = this.pieces.size === 0;
    this._applyPieceVisibility();
  }

  /**
   * F23b (ADR-0025): etiquetas de las cotas editables sobre el modelo, `[{id, texto, ancla}]`
   * (ancla en mm del modelo). Pulsar una emite `forja:cota-pulsada` con `{id}`; el panel
   * enfoca el campo numérico de esa cota. Se recolocan en cada render (cámara o malla nueva).
   */
  mostrarEtiquetasCotas(etiquetas) {
    this.ocultarEtiquetasCotas();
    this._cotasPedidas = etiquetas;
    if (!etiquetas.length || this.soloVista) return;
    if (getComputedStyle(this.container).position === "static") this.container.style.position = "relative";
    this._etiquetasCotas = etiquetas.map((e) => {
      const boton = document.createElement("button");
      boton.type = "button";
      boton.textContent = e.texto;
      boton.setAttribute("aria-label", `Editar cota: ${e.texto}`);
      boton.style.cssText = "position:absolute;transform:translate(-50%,-50%);padding:1px 6px;"
        + "font:12px sans-serif;background:#fffbe6;border:1px solid #b08800;border-radius:3px;"
        + "cursor:pointer;white-space:nowrap;z-index:2;";
      boton.addEventListener("click", (evento) => {
        evento.stopPropagation();
        document.dispatchEvent(new CustomEvent("forja:cota-pulsada", { detail: { id: e.id } }));
      });
      this.container.appendChild(boton);
      return { boton, ancla: new THREE.Vector3(...e.ancla) };
    });
    this._situarEtiquetasCotas();
  }

  ocultarEtiquetasCotas() {
    for (const e of this._etiquetasCotas ?? []) e.boton.remove();
    this._etiquetasCotas = [];
  }

  _situarEtiquetasCotas() {
    if (!this._etiquetasCotas?.length) return;
    const tam = new THREE.Vector2();
    this.renderer.getSize(tam);
    for (const e of this._etiquetasCotas) {
      const p = e.ancla.clone().project(this.camera);
      e.boton.hidden = p.z > 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1;
      e.boton.style.left = `${((p.x + 1) / 2) * tam.x}px`;
      e.boton.style.top = `${((1 - p.y) / 2) * tam.y}px`;
    }
  }

  render() {
    this._situarEtiquetasCotas();
    this.alPintar?.(); // el cubo de vistas sigue a la cámara
    const d = this._division;
    if (!d) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    const tam = new THREE.Vector2();
    this.renderer.getSize(tam);
    const corte = Math.round(tam.x * d.x);
    this.renderer.setScissorTest(true);
    d.a.visible = true; d.b.visible = false;
    this.renderer.setScissor(0, 0, corte, tam.y);
    this.renderer.setViewport(0, 0, tam.x, tam.y);
    this.renderer.render(this.scene, this.camera);
    d.a.visible = false; d.b.visible = true;
    this.renderer.setScissor(corte, 0, tam.x - corte, tam.y);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setScissorTest(false);
  }

  dispose() {
    this.dispuesto = true;
    this.taller.dispose();
    this.salirComparacion();
    this.ocultarEtiquetasCotas();
    this._resizeObserver.disconnect();
    this.controls.dispose();
    this.renderer.domElement.removeEventListener("pointerdown", this._piecePointerDown);
    this.renderer.domElement.removeEventListener("pointerup", this._piecePointerUp);
    this._clearPieces();
    this._limpiarAnotaciones();
    this.ocultarPlanoPizarra();
    liberarMalla(this.mesh);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
