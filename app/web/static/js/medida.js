// Forja — «A tu medida» en el ordenador (ADR 0053): tu cabeza en el taller, a tamaño real, y encima lo
// que Forja diseña para ella. El teléfono la mide y es el espejo; aquí se ajusta y se forja.
import { dosDedos } from "./dos-dedos.js?v=20261208";
import { esMano } from "./en-mano-core.js?v=20261208";
import * as THREE from "three";
import { aplicarParametros, crearDesdeScript, esCancelacion, listarDocumentos, subirDocumento } from "./api.js?v=20261208";
import { qrTelefono } from "./qr-telefono.js?v=20261208";
import { leerModelo, persona, vertices } from "./cabeza-core.js?v=20261208";
import { entenderCabeza, olvidar, recordada, recordar, resumir } from "./cabeza-guardada.js?v=20261208";
import { crearEnlace, escucharEnlace } from "./enlace.js?v=20261208";
import { geometria, materialDe } from "./espejo.js?v=20261208";
import { aligerarTrazo, ANCHOS, COLORES, colorDe, DISENOS, entenderDiseno, hacer, TRAZOS_MAXIMOS } from "./medida-catalogo.js?v=20261208";
import { aForja, busto, preparar, SITIOS } from "./medida-core.js?v=20261208";
import { sitioPara, vestir } from "./pieza-puesta.js?v=20261208";
import { retrato } from "./retrato.js?v=20261208";
import { movimientoReducido } from "./taller.js?v=20261208";
import { ForjaViewer, cssVarColor } from "./viewer.js?v=20261208";

let abierta = null;
const DE_MUESTRA = { forma: [0.4, -0.6, 0.5, 0.3], escala: 1, sd: 0, error: 0, fina: false, color: null };
const RAD = Math.PI / 180;
const el = (etiqueta, clase = "", texto = null, attrs = {}) => { const n = document.createElement(etiqueta); if (clase) n.className = clase; if (texto !== null) n.textContent = texto; for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
const boton = (texto, clase, al, attrs = {}) => { const b = el("button", clase, texto, { type: "button", ...attrs }); b.addEventListener("click", al); return b; };
/** El agente diseña sobre esta cabeza: son los números de su forma, sin fotos, y solo quedan en la memoria de tu Forja. */
const contarCabeza = ({ forma, escala }, muestra) => { void fetch("/agente/cabeza", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ forma, escala, de_muestra: muestra }) }).catch(() => {}); };
const limpio = (n) => (n ?? "").replace(/\.(stl|step|stp)$/i, "").replaceAll("_", " ");
const cifra = (x, d = 0) => x.toLocaleString("es", { maximumFractionDigits: d, minimumFractionDigits: 0 });

/** El probador, si está abierto. */
export const medidaAbierta = () => abierta;
/** Abre el probador. `doc` y `nombre`: una pieza que ya existe, para probársela en `sitio`. */
export function abrirMedida({ app, doc = null, nombre = null, sitio = null, alCrear, hablar, alCambiar = () => {} }) {
  if (abierta) return abierta;
  const raiz = el("section", "fj-medida", null, { "aria-label": "A tu medida" });
  const lugar = el("div", "fj-medida__visor"); const mesa = el("aside", "fj-medida__mesa"); const aviso = el("p", "fj-medida__aviso", null, { role: "status" });
  const cerrarBtn = boton("Cerrar", "fj-btn fj-medida__cerrar", () => cerrar());
  raiz.append(lugar, aviso, mesa, cerrarBtn); app.append(raiz);
  const foco = document.activeElement;

  // ---------------------------------------------------------------- el taller
  const viewer = new ForjaViewer(lugar);
  viewer.taller.situar(new THREE.Box3(new THREE.Vector3(-110, -140, 0), new THREE.Vector3(110, 110, 330)));
  viewer.ejes.visible = false;
  viewer.camera.near = 5; viewer.camera.far = 9000; viewer.camera.position.set(170, -610, 285); viewer.camera.updateProjectionMatrix();
  viewer.controls.target.set(0, -20, 188); viewer.controls.update();
  viewer.renderer.localClippingEnabled = true;
  const relleno = new THREE.DirectionalLight(0xfff1e2, 1.5); relleno.position.set(-260, -600, 380); viewer.scene.add(relleno); // la cara, sin media sombra
  const lienzo = viewer.renderer.domElement;
  const corte = new THREE.Plane(new THREE.Vector3(0, 0, -1), 1e6); // la cabeza aparece de abajo arriba
  const cuerpo = new THREE.Group(); viewer.scene.add(cuerpo);
  const barro = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, metalness: 0, vertexColors: true, clippingPlanes: [corte] });
  const cabezaMalla = new THREE.Mesh(new THREE.BufferGeometry(), barro); cabezaMalla.castShadow = cabezaMalla.receiveShadow = true; cabezaMalla.frustumCulled = false;
  const puesto = new THREE.Group();
  const filo = new THREE.Mesh(new THREE.RingGeometry(95, 175, 72), new THREE.MeshBasicMaterial({ color: new THREE.Color(cssVarColor("--fj-accent", "#e0813c")), transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
  const raya = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: cssVarColor("--fj-accent", "#e0813c"), depthTest: false }));
  raya.renderOrder = 9; raya.frustumCulled = false;
  cuerpo.add(cabezaMalla, puesto, raya); viewer.scene.add(filo);
  // Mientras no hay ninguna cabeza, una de puntos espera girando.
  const espera = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: cssVarColor("--fj-accent", "#e0813c"), size: 1.5, transparent: true, opacity: 0.75, depthWrite: false }));
  espera.visible = false; viewer.scene.add(espera);
  const refrescar = () => { viewer.taller.sombraSucia(); viewer.render(); };

  // ---------------------------------------------------------------- estado
  let modelo = null; let medida = null; let quien = null; let cabeza = null; let deMuestra = false;
  // «auto» se resuelve al traer la pieza: en su sitio si se modeló sobre una cabeza, y si no por su forma.
  let hechaPara = null; let ropero = false;
  let diseno = doc ? { doc, sitio: sitio ?? "auto", color: "brasa", rev: "" } : entenderDiseno({ que: "gafas" });
  let pieza = null; let enlace = null; let sala = null; let conectado = false; let forjando = false; let vista = "elegir"; let cerrada = false;
  const vivo = { pose: null, a: [0, 0, 0], hasta: 0 };

  const cargarModelo = async () => { modelo ??= leerModelo(await (await fetch("/static/vendor/cara/cabeza.bin?v=20261208")).arrayBuffer()); return modelo; };
  const decir = (texto) => { aviso.textContent = texto; };

  function esperar() {
    if (medida || !modelo || cerrada) return;
    if (!espera.geometry.getAttribute("position")) espera.geometry.setAttribute("position", new THREE.BufferAttribute(aForja(modelo.base), 3));
    espera.visible = true;
    if (movimientoReducido()) { viewer.render(); return; }
    viewer.taller.animar("espera", (t) => { espera.rotation.z = 0.55 * Math.sin(t * 0.5); return espera.visible; });
  }

  // ---------------------------------------------------------------- la cabeza
  function pintarCabeza(gesto = []) {
    const { escala } = medida; const v = aForja(vertices(quien, [], gesto, escala));
    const g = cabezaMalla.geometry; g.getAttribute("position").array.set(v); g.getAttribute("position").needsUpdate = true; g.computeVertexNormals();
  }
  async function ponerCabeza(m, { muestra = false, entrar = true } = {}) {
    await cargarModelo(); if (cerrada) return;
    medida = m; deMuestra = muestra; espera.visible = false; viewer.taller.parar("espera");
    quien = persona(modelo, m.forma); cabeza = preparar(modelo, vertices(modelo, m.forma, [], m.escala));
    const g = new THREE.BufferGeometry(); const color = new Float32Array(modelo.n * 3); const barroLiso = new THREE.Color(0xb39a86);
    if (m.color) { const c = new THREE.Color(); for (let i = 0; i < modelo.n; i++) { c.setRGB(m.color[i * 3] / 255, m.color[i * 3 + 1] / 255, m.color[i * 3 + 2] / 255, THREE.SRGBColorSpace).toArray(color, i * 3); } }
    else for (let i = 0; i < modelo.n; i++) barroLiso.toArray(color, i * 3);
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(modelo.n * 3), 3)); g.setAttribute("color", new THREE.BufferAttribute(color, 3)); g.setIndex(new THREE.BufferAttribute(modelo.caras, 1));
    cabezaMalla.geometry.dispose(); cabezaMalla.geometry = g;
    contarCabeza(m, muestra);
    pintarCabeza(); vista = "disenar"; await ponerse(); pintarMesa();
    if (entrar) aparecer(); else refrescar();
  }
  /** Una línea de brasa sube y deja la cabeza hecha. */
  function aparecer() {
    if (movimientoReducido()) { corte.constant = 1e6; refrescar(); return; }
    const alto = 345;
    viewer.taller.animar("aparecer", (t) => {
      const k = Math.min(1, t / 1.5); const z = alto * (1 - (1 - k) ** 2);
      corte.constant = z; filo.position.set(0, -15, z); filo.material.opacity = 0.5 * (1 - k ** 4); filo.scale.setScalar(0.72 + 0.1 * Math.sin(t * 9));
      viewer.taller.sombraSucia();
      return t < 1.5;
    }, () => { corte.constant = 1e6; filo.material.opacity = 0; refrescar(); });
  }

  // ---------------------------------------------------------------- lo que se lleva puesto
  let puestaAntes = null;
  async function ponerse() {
    if (!cabeza) return;
    const d = diseno; let l = []; pieza = null;
    if (d.doc) {
      try {
        if (d.sitio === "auto" || !hechaPara || hechaPara.de !== `${d.doc}·${d.rev}`) {
          const r = await sitioPara(cabeza, d.doc, d.rev, nombre ?? ""); if (d !== diseno || cerrada) return;
          hechaPara = { de: `${d.doc}·${d.rev}`, cabeza: r.cabeza }; if (d.sitio === "auto") { d.sitio = r.sitio; enlace?.decir({ tipo: "diseno", d }); } pintarMesa();
        }
        l = await vestir(cabeza, d);
        if (d === diseno && rehaciendo && hechaPara?.de !== rehaciendo) { rehaciendo = null; decir("Hecha a tu medida."); pintarMesa(); }
      } catch (error) { rehaciendo = null; decir(`No pude traer esa pieza: ${error.message}`); return; }
      if (d !== diseno || cerrada) return;
    } else { pieza = hacer(cabeza, d); if (pieza) l = [{ geometria: geometria(pieza.malla()), acabado: colorDe(d.color) }]; }
    for (const h of [...puesto.children]) { puesto.remove(h); h.geometry.dispose(); h.material.dispose(); }
    for (const { geometria: g, acabado } of l) { const h = new THREE.Mesh(g, materialDe(acabado, { envMapIntensity: 1.7 })); h.castShadow = h.receiveShadow = true; h.frustumCulled = false; puesto.add(h); }
    // Una pieza que llega nueva se la pone; una que se edita solo cambia.
    if (d.doc) alejar();
    if (d.doc && d.doc !== puestaAntes) bajar(); else refrescar();
    puestaAntes = d.doc ?? null;
  }
  /** Unos cuernos o una cresta se salen del cuadro: la cámara da los pasos atrás justos. Nunca se acerca sola. */
  function alejar() {
    const { camera, controls } = viewer; camera.updateMatrixWorld(); const p = new THREE.Vector3(); let k = 0;
    const eje = new THREE.Vector3().subVectors(camera.position, controls.target); const lejos = eje.length(); eje.normalize(); const alto = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)); const vista3 = camera.matrixWorldInverse;
    for (const h of puesto.children) { const a = h.geometry.getAttribute("position"); const paso = Math.max(1, Math.floor(a.count / 4000)); for (let i = 0; i < a.count; i += paso) { p.fromBufferAttribute(a, i).applyMatrix4(vista3); k = Math.max(k, Math.max(Math.abs(p.y) / alto, Math.abs(p.x) / (alto * camera.aspect)) / 0.9 + p.z + lejos); } }
    if (!(k > lejos * 1.01)) return; const hasta = Math.min(k, 3000); const poner = (d) => { camera.position.copy(controls.target).addScaledVector(eje, d); controls.update(); };
    if (movimientoReducido()) { poner(hasta); return; }
    viewer.taller.animar("alejar", (t) => { const q = Math.min(1, t / 0.7); poner(lejos + (hasta - lejos) * (1 - (1 - q) ** 3)); return q < 1; }, refrescar);
  }
  /** Se la pone: baja hasta su sitio. */
  function bajar() {
    if (movimientoReducido()) { refrescar(); return; }
    viewer.taller.animar("bajar", (t) => { const k = Math.min(1, t / 0.9); puesto.position.z = 150 * (1 - k) ** 3; viewer.taller.sombraSucia(); return k < 1; }, () => { puesto.position.z = 0; refrescar(); });
  }
  let turno = null;
  function cambiar(d, { propio = true, mesaNueva = true } = {}) {
    diseno = d; ropero = false; alCambiar();
    if (mesaNueva) pintarMesa();
    // Un mandado por fotograma: arrastrar un mando no hace cola.
    turno ??= requestAnimationFrame(() => { turno = null; void ponerse(); if (propio) enlace?.decir({ tipo: "diseno", d: diseno }); });
  }

  // ---------------------------------------------------------------- el teléfono, en vivo
  function alRecibir(r) {
    if (r.tipo === "cabeza") { const c = entenderCabeza(r, modelo?.n); if (c) { recordar(resumir({ ...c, color: c.color })); const nueva = !medida || deMuestra || c.forma.some((x, i) => x !== medida.forma[i]); void ponerCabeza(c, { entrar: nueva }); enlace.decir({ tipo: "diseno", d: diseno }); } }
    if (r.tipo === "diseno") { const d = entenderDiseno(r.d); if (d && JSON.stringify(d) !== JSON.stringify(diseno)) cambiar(d, { propio: false }); }
    if (r.tipo === "pose" && Array.isArray(r.a) && r.a.every(Number.isFinite) && Array.isArray(r.g) && r.g.length <= 64 && r.g.every(Number.isFinite)) seguir(r);
  }
  /** El busto hace lo mismo que quien se mira en el teléfono. */
  function seguir(r) {
    if (!quien || deMuestra || trazo || diseno.que === "mano" || movimientoReducido()) return;
    vivo.pose = r; vivo.hasta = performance.now() + 900;
    if (vivo.anda) return;
    vivo.anda = true; let g = r.g.map(() => 0);
    viewer.taller.animar("espejo", () => {
      const quieto = performance.now() > vivo.hasta; const meta = quieto ? [0, 0, 0] : vivo.pose.a; const gm = quieto ? g.map(() => 0) : vivo.pose.g;
      vivo.a = vivo.a.map((x, i) => x + (Math.max(-50, Math.min(50, meta[i])) - x) * 0.3); g = gm.map((x, i) => (g[i] ?? 0) + (x - (g[i] ?? 0)) * 0.35);
      girar(vivo.a); pintarCabeza(g); viewer.taller.sombraSucia();
      return !quieto || Math.hypot(...vivo.a) > 0.2;
    }, () => { vivo.anda = false; vivo.a = [0, 0, 0]; girar(vivo.a); if (medida) pintarCabeza(); refrescar(); });
  }
  const giro = new THREE.Matrix4(); const cuello = new THREE.Vector3(0, 10, 95);
  function girar([lado, arriba, ladeo]) {
    // En el espejo, la izquierda es la izquierda: el busto se mueve como un reflejo.
    giro.makeRotationFromEuler(new THREE.Euler(-arriba * RAD, -ladeo * RAD * 0, lado * RAD, "ZYX")).multiply(new THREE.Matrix4().makeRotationY(-ladeo * RAD));
    cuerpo.quaternion.setFromRotationMatrix(giro); cuerpo.position.copy(cuello).sub(cuello.clone().applyQuaternion(cuerpo.quaternion));
  }

  // ---------------------------------------------------------------- dibujar encima, a mano
  let trazo = null; const rayo = new THREE.Raycaster();
  dosDedos(raiz, () => (vista === "disenar" && diseno.que === "mano" ? viewer : null));
  const lapiz = { que: "zona", quita: false, espejo: true, ancho: ANCHOS.base }; let deshechos = [];
  const enCara = (e) => { const { x, y } = viewer._ndc(e.clientX, e.clientY); rayo.setFromCamera(new THREE.Vector2(x, y), viewer.camera); const [h] = rayo.intersectObject(cabezaMalla, false); return h && h.face.normal.y < 0.25 ? h.point : null; };
  const estarQuieta = () => { vivo.hasta = 0; if (vivo.anda) viewer.taller.parar("espejo"); };
  lugar.addEventListener("pointerdown", (e) => {
    if (vista !== "disenar" || diseno.que !== "mano" || e.button !== 0 || e.target !== lienzo) return;
    estarQuieta(); cuerpo.updateMatrixWorld(true); // si imitaba a quien se mira, vuelve a su sitio antes del primer punto
    const p = enCara(e); if (!p) return; // fuera de la cara se sigue girando la vista
    e.stopImmediatePropagation(); lienzo.setPointerCapture(e.pointerId);
    trazo = [p]; raya.visible = true; raya.material.color.set(lapiz.quita ? 0xffffff : cssVarColor("--fj-accent", "#e0813c"));
  }, true);
  lugar.addEventListener("pointermove", (e) => {
    if (!trazo) { if (!e.buttons) lienzo.style.cursor = vista === "disenar" && diseno.que === "mano" && enCara(e) ? "crosshair" : ""; return; }
    e.stopImmediatePropagation();
    for (const ev of e.getCoalescedEvents?.() ?? [e]) { const p = enCara(ev); if (p && p.distanceTo(trazo.at(-1)) > 1.2) trazo.push(p); }
    raya.geometry.dispose(); raya.geometry = new THREE.BufferGeometry().setFromPoints(trazo.map((p) => new THREE.Vector3(p.x, p.y - 1.5, p.z))); viewer.render();
  }, true);
  const dibujar = (trazos) => cambiar({ ...diseno, p: { ...diseno.p, trazos } });
  const deshacer = () => { const t = diseno.p.trazos; if (!t.length) return; deshechos.push(t.at(-1)); dibujar(t.slice(0, -1)); };
  const rehacer = () => { const t = deshechos.pop(); if (t) dibujar([...diseno.p.trazos, t]); };
  const soltar = (e) => {
    if (!trazo) return;
    e.stopImmediatePropagation(); const l = trazo; trazo = null; raya.visible = false;
    const nuevo = { ...lapiz, p: aligerarTrazo(l.map((p) => [p.x, p.z])) }; const antes = diseno.p.trazos;
    if (!lapiz.quita && !hacer(cabeza, { ...diseno, p: { ...diseno.p, trazos: [nuevo] } })) { decir(lapiz.que === "zona" ? "Eso es muy pequeño: rodea la zona que quieras cubrir." : "Alarga un poco más la línea."); viewer.render(); return; }
    if (lapiz.quita && !antes.length) { decir("Todavía no hay nada que quitar."); viewer.render(); return; }
    deshechos = []; decir(antes.length >= TRAZOS_MAXIMOS ? "Has llegado al tope de trazos: se va el primero." : ""); dibujar([...antes, nuevo].slice(-TRAZOS_MAXIMOS));
  };
  lugar.addEventListener("pointerup", soltar, true);
  lugar.addEventListener("pointercancel", (e) => { if (trazo) { trazo = null; raya.visible = false; e.stopImmediatePropagation(); viewer.render(); } }, true);

  // ---------------------------------------------------------------- la mesa de la derecha
  function pintarMesa() {
    const arriba = mesa.scrollTop; mesa.replaceChildren(...(vista === "elegir" ? mesaElegir() : mesaDisenar())); mesa.scrollTop = arriba;
    raiz.classList.toggle("es-disenar", vista === "disenar");
  }
  const qr = () => qrTelefono({ ruta: () => (sala ? `/static/cara.html?e=${sala}` : ""), etiqueta: "Código QR para medir tu cabeza con el teléfono", espera: () => (sala === null ? "Preparando el enlace…" : "No hay enlace con el teléfono.") });
  function mesaElegir() {
    const l = [el("h2", "", "A tu medida"), el("p", "fj-medida__entrada", doc ? `Pruébate «${nombre ?? "esta pieza"}» sobre tu propia cabeza, a tamaño real.` : "Forja mide tu cabeza con la cámara del teléfono y diseña sobre ella. Te pruebas cada pieza en el espejo antes de imprimirla.")];
    l.push(qr());
    const otras = el("div", "fj-medida__otras");
    const fichero = el("input", "", null, { type: "file", accept: "image/*", hidden: "" }); fichero.addEventListener("change", () => fichero.files[0] && void conFoto(fichero.files[0]));
    otras.append(boton("Usar una foto", "fj-btn", () => fichero.click()), boton("Cabeza de muestra", "fj-btn", () => void ponerCabeza(DE_MUESTRA, { muestra: true })), fichero);
    if (navigator.mediaDevices?.getUserMedia && sala && !esMano()) otras.append(boton("La cámara de este equipo", "fj-btn", () => window.open(`/static/cara.html?e=${sala}`, "_blank", "noopener")));
    l.push(otras);
    return l;
  }
  function mesaDisenar() {
    const l = []; const cinta = el("div", "fj-medida__que", null, { role: "tablist", "aria-label": "Qué hacer" });
    for (const [q, x] of Object.entries(DISENOS)) cinta.append(boton(x.nombre, "", () => { if (diseno.que !== q || ropero) cambiar(entenderDiseno({ que: q })); }, { role: "tab", "aria-selected": String(!ropero && diseno.que === q) }));
    cinta.append(boton("Tus piezas", "", () => { if (doc && !diseno.doc) cambiar({ doc, sitio: sitio ?? "auto", color: diseno.color, rev }); else { ropero = !diseno.doc || !ropero; pintarMesa(); } }, { role: "tab", "aria-selected": String(ropero || Boolean(diseno.doc)) }));
    l.push(cinta); if (ropero) { l.push(mesaRopero()); return l; }
    const x = DISENOS[diseno.que];
    l.push(el("p", "fj-medida__entrada", diseno.doc ? `«${limpio(nombre) || "Tu pieza"}»${diseno.sitio === "casco" ? ", agrandada o encogida hasta tu tamaño." : ", a tamaño real."}` : x.dice));
    const estilos = el("div", "fj-medida__estilos");
    if (diseno.doc) for (const [s, n] of SITIOS) estilos.append(boton(n, "fj-btn", () => cambiar({ ...diseno, sitio: s }), { "aria-pressed": String(diseno.sitio === s) }));
    else for (const [n, p] of x.estilos) { const todo = { ...x.base, ...p }; estilos.append(boton(n, "fj-btn", () => cambiar({ ...diseno, p: todo }), { "aria-pressed": String(Object.entries(todo).every(([k, v]) => diseno.p[k] === v)) })); }
    if (estilos.children.length) l.push(estilos);
    if (diseno.que === "mano") l.push(...mesaLapiz());
    if (!diseno.doc) {
      const mandos = el("div", "fj-medida__mandos");
      for (const m of x.mandos) {
        const fila = el("label", "", null); const valor = el("output");
        const poner = (v) => { valor.textContent = m.unidad ? `${cifra(v, 1)} ${m.unidad}` : m.max <= 1.2 ? `${Math.round(v * 100)} %` : cifra(v); };
        const r = el("input", "", null, { type: "range", min: m.min, max: m.max, step: m.paso }); r.value = diseno.p[m.id]; poner(diseno.p[m.id]);
        r.addEventListener("input", () => { poner(Number(r.value)); cambiar({ ...diseno, p: { ...diseno.p, [m.id]: Number(r.value) } }, { mesaNueva: false }); });
        r.addEventListener("change", () => pintarMesa());
        fila.append(el("span", "", m.nombre), valor, r); mandos.append(fila);
      }
      l.push(mandos);
    }
    const colores = el("div", "fj-medida__colores", null, { role: "radiogroup", "aria-label": "Color" });
    for (const c of COLORES) { const b = boton("", "", () => cambiar({ ...diseno, color: c.id }), { role: "radio", "aria-checked": String(diseno.color === c.id), "aria-label": c.nombre, title: c.nombre }); b.style.setProperty("--c", c.color); colores.append(b); }
    l.push(colores);
    if (!diseno.doc) {
      const vacia = diseno.que === "mano" && !diseno.p.trazos.length;
      const f = boton(forjando ? "Forjando…" : vacia ? "Dibuja sobre la cara" : "Forjar la pieza", "fj-btn fj-btn--primary fj-medida__forjar", () => void forjar()); f.disabled = forjando || vacia; l.push(f);
    }
    if (diseno.doc) l.push(...mesaPieza());
    l.push(...(document.documentElement.classList.contains("con-charla") ? [] : [mesaAgente()]), mesaCabeza());
    return l;
  }
  function mesaLapiz() {
    const elegir = (clase, opciones) => { const c = el("div", clase); for (const [texto, si, al] of opciones) c.append(boton(texto, "fj-btn", () => { al(); pintarMesa(); }, { "aria-pressed": String(si) })); return c; };
    const l = [elegir("fj-medida__estilos", [
      ["Rodear", lapiz.que === "zona" && !lapiz.quita, () => Object.assign(lapiz, { que: "zona", quita: false })],
      ["Línea", lapiz.que === "linea" && !lapiz.quita, () => Object.assign(lapiz, { que: "linea", quita: false })],
      ["Goma", lapiz.quita, () => Object.assign(lapiz, { que: "linea", quita: true })],
      ["Simétrico", lapiz.espejo, () => { lapiz.espejo = !lapiz.espejo; }],
    ])];
    if (lapiz.que === "linea") {
      const caja = el("div", "fj-medida__mandos"); const fila = el("label"); const valor = el("output", "", `${lapiz.ancho} mm`); const r = el("input", "", null, { type: "range", min: ANCHOS.min, max: ANCHOS.max, step: ANCHOS.paso }); r.value = lapiz.ancho;
      r.addEventListener("input", () => { lapiz.ancho = Number(r.value); valor.textContent = `${lapiz.ancho} mm`; }); fila.append(el("span", "", lapiz.quita ? "Ancho de la goma" : "Ancho de la línea"), valor, r); caja.append(fila); l.push(caja);
    }
    const n = diseno.p.trazos.length;
    if (n || deshechos.length) {
      const pie = el("div", "fj-medida__estilos"); const d = boton("Deshacer", "fj-btn", deshacer, { title: "Ctrl+Z" }); d.disabled = !n; const h = boton("Rehacer", "fj-btn", rehacer, { title: "Ctrl+Mayús+Z" }); h.disabled = !deshechos.length;
      const b = boton("Borrar todo", "fj-btn", () => { deshechos = [...diseno.p.trazos].reverse(); dibujar([]); }); b.disabled = !n; pie.append(d, h, b); l.push(pie);
    }
    return l;
  }
  // ---------------------------------------------------------------- cualquiera de tus piezas
  /** Otra cabeza que la suya: el guion se puede rehacer con esta. */
  const esDeOtra = () => { const c = hechaPara?.cabeza; return Boolean(c && !deMuestra && (c.de_muestra || Math.abs((c.medidas?.pupilas ?? 0) - cabeza.medidas.pupilas) > 0.4)); };
  /** Mientras se rehace, lo que se llevaba: el botón vuelve cuando llega otra cosa, no antes. */
  let rehaciendo = null;
  function mesaPieza() {
    const l = [];
    if (rehaciendo || esDeOtra()) {
      const caja = el("section", "fj-medida__ajuste"); const b = boton(rehaciendo ? "Rehaciéndola…" : "Rehacerla a mi medida", "fj-btn fj-btn--primary fj-medida__forjar", () => void aMiMedida()); b.disabled = Boolean(rehaciendo);
      caja.append(el("p", "", hechaPara?.cabeza?.de_muestra ? "Está hecha para una cabeza media. Forja puede repetirla con la tuya." : "Está hecha para otra cabeza. Forja puede repetirla con esta."), b); l.push(caja);
    }
    const pie = el("div", "fj-medida__pie"); pie.append(boton("Probarme otra", "fj-btn", () => { ropero = true; pintarMesa(); }), boton("Abrirla en el banco", "fj-btn", () => { cerrar(); void alCrear(doc); })); l.push(pie); return l;
  }
  async function aMiMedida() {
    rehaciendo = hechaPara.de; pintarMesa(); decir("Repitiendo la pieza sobre tu cabeza…");
    try { const f = await aplicarParametros(diseno.doc, {}, { a_mi_cabeza: true, motivo: "A mi medida" }); if (rehaciendo) { rehaciendo = "·"; hechaPara = null; } cambiado(f.id ?? doc, f.revision); }
    catch (error) { rehaciendo = null; decir(esCancelacion(error) ? error.message : `No se pudo: ${error.message}`); } if (!cerrada) pintarMesa();
  }
  let piezas = null; let filtro = "";
  function mesaRopero() {
    const caja = el("section", "fj-ropero"); const buscar = el("input", "fj-input", null, { type: "search", placeholder: "Busca una pieza", "aria-label": "Buscar entre tus piezas" }); buscar.value = filtro; const rejilla = el("div", "fj-ropero__rejilla");
    const mirar = new IntersectionObserver((l) => { for (const x of l) if (x.isIntersecting) { mirar.unobserve(x.target); const { doc: id, rev: r } = x.target.dataset; void retrato(id, r).then((url) => { const i = x.target.querySelector("img"); i.src = url; i.classList.add("es-lista"); }).catch(() => x.target.classList.add("sin-foto")); } }, { root: mesa, rootMargin: "120px" });
    const pintar = () => {
      const q = filtro.trim().toLowerCase(); const l = (piezas ?? []).filter((d) => !q || limpio(d.nombre).toLowerCase().includes(q)); rejilla.replaceChildren(...l.map((d) => { const b = boton("", "fj-ropero__pieza", () => ponerseOtra(d), { "aria-pressed": String(d.id === diseno.doc) }); b.dataset.doc = d.id; b.dataset.rev = d.revision ?? d.actualizado ?? ""; b.append(el("img", "", null, { alt: "", width: 640, height: 460 }), el("span", "", limpio(d.nombre))); mirar.observe(b); return b; }));
      if (piezas && !l.length) rejilla.append(el("p", "fj-medida__nota", piezas.length ? `Nada se llama «${filtro.trim()}».` : "Aún no tienes piezas."));
    };
    buscar.addEventListener("input", () => { filtro = buscar.value; pintar(); }); caja.append(buscar, rejilla); pintar();
    if (!piezas) void listarDocumentos({ borradores: true }).then((l) => { piezas = l.sort((a, b) => String(b.actualizado ?? "").localeCompare(String(a.actualizado ?? ""))); pintar(); }).catch((error) => decir(`No pude traer tus piezas: ${error.message}`));
    return caja;
  }
  function ponerseOtra(d) { doc = d.id; nombre = d.nombre; sitio = null; rev = ""; decir(""); cambiar({ doc, sitio: "auto", color: diseno.color, rev }); }

  // ---------------------------------------------------------------- lo que se le pide al agente
  let borrador = "";
  function mesaAgente() {
    const caja = el("form", "fj-medida__agente"); caja.append(el("h3", "", "Pídeselo a tu agente"));
    const t = el("textarea", "fj-input", null, { rows: 3, maxlength: 2000, "aria-label": "Qué quieres que diseñe", placeholder: diseno.doc ? "«Hazle unos cuernos más grandes»" : "«Un casco de vikingo con cuernos y nasal»" });
    t.value = borrador; t.addEventListener("input", () => { borrador = t.value; });
    t.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); caja.requestSubmit(); } });
    caja.append(t, el("button", "fj-btn", "Pedir", { type: "submit" }), el("p", "fj-medida__nota", "Lo ves crecer puesto en tu cabeza.", { role: "status" }));
    caja.addEventListener("submit", (e) => { e.preventDefault(); const texto = borrador.trim(); if (!texto) { t.focus(); return; } borrador = t.value = ""; void hablar(texto); });
    return caja;
  }
  /** Lo que el agente enseña: la pieza, ya puesta. */
  let rev = "";
  function probar(p) {
    nombre = p.nombre ?? (p.doc === doc ? nombre : null); doc = p.doc; sitio = p.sitio ?? null; rev = p.rev ?? String(Date.now()); if (vista === "elegir" && medida) vista = "disenar";
    if (!medida) void cargarModelo().then(() => { if (!medida) return ponerCabeza(DE_MUESTRA, { muestra: true }); });
    decir(p.mensaje ?? "");
    cambiar({ doc, sitio: sitio ?? (diseno.doc === doc ? diseno.sitio : "auto"), color: diseno.color, rev });
  }
  /** Alguien ha editado un documento: si es el que se lleva puesto, cambia aquí y en el teléfono. */
  function cambiado(id, revision) {
    if (id !== doc) return; rev = revision || String(Date.now());
    if (diseno.doc === id) cambiar({ ...diseno, rev }, { mesaNueva: false });
  }
  function mesaCabeza() {
    const caja = el("section", "fj-medida__cabeza"); const { pupilas, ancho, contorno } = cabeza.medidas; const mas = medida.sd * 100;
    caja.append(el("h3", "", deMuestra ? "Cabeza de muestra" : "Tu cabeza"));
    const tabla = el("dl"); const dato = (n, v) => tabla.append(el("dt", "", n), el("dd", "", v));
    dato("Ancho", `${cifra(ancho)} mm`); dato("Contorno", `${cifra(contorno / 10, 1)} cm`); caja.append(tabla);
    const dp = el("label", "fj-medida__dp"); const i = el("input", "fj-input", null, { type: "number", min: 48, max: 76, step: 0.5, inputmode: "decimal" }); i.value = pupilas.toFixed(1);
    i.addEventListener("change", () => {
      const v = Number(i.value); if (!(v >= 48 && v <= 76)) { i.value = pupilas.toFixed(1); return; }
      const m = { ...medida, escala: medida.escala * v / pupilas, sd: 0.01 };
      if (!deMuestra) recordar({ ...(recordada() ?? {}), ...resumir(m) }); enlace?.decir({ tipo: "escala", escala: m.escala, sd: m.sd }); void ponerCabeza(m, { muestra: deMuestra, entrar: false });
    });
    dp.append(el("span", "", "Entre pupilas (mm)"), i); caja.append(dp);
    if (!deMuestra) caja.append(el("p", "fj-medida__nota", mas > 1.2 ? `El tamaño puede variar un ${cifra(mas, 1)} %. Para clavarlo, escribe la distancia entre pupilas de tu receta de gafas o pulsa «Afinar» en el teléfono.` : "Tamaño afinado."));
    const pie = el("div", "fj-medida__pie");
    if (!conectado && sala) pie.append(boton("Verme en el teléfono", "fj-btn", () => { vista = "elegir"; pintarMesa(); }));
    pie.append(boton("Mi cabeza en 3D", "fj-btn", () => void llevarBusto(), { title: "Guarda el busto como pieza, listo para imprimir a media escala" }), boton(deMuestra ? "Medir la mía" : "Medir otra", "fj-btn", () => { vista = "elegir"; pintarMesa(); }));
    if (!deMuestra) pie.append(boton("Olvidar mi cabeza", "fj-btn", () => { olvidar(); void fetch("/agente/cabeza/olvidar", { method: "POST" }).catch(() => {}); medida = quien = cabeza = null; for (const h of [...puesto.children]) { puesto.remove(h); h.geometry.dispose(); } cabezaMalla.geometry.dispose(); cabezaMalla.geometry = new THREE.BufferGeometry(); vista = "elegir"; pintarMesa(); refrescar(); esperar(); decir("Olvidada. No queda nada tuyo en este navegador."); }));
    caja.append(pie);
    return caja;
  }

  // ---------------------------------------------------------------- hacerla de verdad
  async function forjar() {
    if (forjando || !pieza) return;
    forjando = true; pintarMesa(); decir("Forjando el sólido…");
    if (!movimientoReducido()) viewer.taller.animar("ascua", (t) => { for (const { material: m } of puesto.children) { m.emissive.set(0xff5a14); m.emissiveIntensity = forjando ? 0.35 + 0.25 * Math.sin(t * 6) : 0; } return forjando; });
    try { const ficha = await crearDesdeScript(pieza.codigo(), pieza.nombre); forjando = false; cerrar(); await alCrear(ficha.id); }
    catch (error) { forjando = false; if (!cerrada) { decir(esCancelacion(error) ? error.message : `No se pudo: ${error.message}`); pintarMesa(); refrescar(); } }
  }
  async function llevarBusto() {
    const t = busto(cabeza, { tamano: 0.5 }).malla(); const n = t.length / 9; const b = new DataView(new ArrayBuffer(84 + 50 * n)); b.setUint32(80, n, true);
    for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) b.setFloat32(84 + i * 50 + 12 + k * 4, t[i * 9 + k], true);
    decir("Guardando el busto…");
    try { const ficha = await subirDocumento(new File([b.buffer], deMuestra ? "cabeza-de-muestra.stl" : "mi-cabeza.stl", { type: "model/stl" })); cerrar(); await alCrear(ficha.id); }
    catch (error) { decir(`No se pudo: ${error.message}`); }
  }

  // ---------------------------------------------------------------- una foto suelta
  async function conFoto(fichero) {
    decir("Mirando la foto…"); let medidor = null; let lector = null;
    try {
      const { abrirLector, abrirMedidor } = await import("./cara-lector.js?v=20261208");
      const cruda = await createImageBitmap(fichero, { imageOrientation: "from-image" }); const e = Math.min(1, 1600 / Math.max(cruda.width, cruda.height));
      const foto = await createImageBitmap(cruda, { resizeWidth: Math.round(cruda.width * e), resizeHeight: Math.round(cruda.height * e), resizeQuality: "high" }); cruda.close();
      lector = await abrirLector(); const puntos = lector.leer(foto);
      if (!puntos) throw new Error("no encuentro una cara de frente");
      medidor = abrirMedidor(); const { width: w, height: h } = foto;
      const r = await medidor.medir([{ puntos, foto }], w, h, (a) => { if (a.tipo === "avance") decir(`Midiendo… ${Math.round(a.hecho * 100)} %`); });
      if (!(r.error < 15)) throw new Error("no me cuadran las medidas");
      if (cerrada) return;
      recordar(resumir(r)); await ponerCabeza(r); decir("Con una sola foto el perfil es aproximado. Con el teléfono sale mejor.");
    } catch (error) { decir(`No se pudo con esa foto: ${error.message}.`); }
    finally { lector?.cerrar(); medidor?.cerrar(); }
  }
  raiz.addEventListener("dragover", (e) => { if ([...e.dataTransfer.items].some((i) => i.type.startsWith("image/"))) { e.preventDefault(); e.stopPropagation(); } });
  raiz.addEventListener("drop", (e) => { const f = [...e.dataTransfer.files].find((x) => x.type.startsWith("image/")); if (f) { e.preventDefault(); e.stopPropagation(); void conFoto(f); } });

  // ---------------------------------------------------------------- entrar y salir
  const tecla = (e) => {
    if (document.querySelector("dialog[open]")) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.target.closest?.("textarea, input:not([type=range])")) { e.preventDefault(); e.stopImmediatePropagation(); if (diseno.que === "mano") (e.shiftKey ? rehacer : deshacer)(); return; }
    // Los atajos del banco no actúan sobre la pieza que hay debajo.
    if ((e.key.length === 1 || e.key.startsWith("Arrow")) && !e.target.closest?.("input, textarea, [role=tablist]")) e.stopImmediatePropagation();
    if (e.key !== "Escape") return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (vista === "elegir" && medida) { vista = "disenar"; pintarMesa(); } else cerrar();
  };
  function cerrar() {
    if (cerrada || forjando) return;
    cerrada = true; abierta = null; window.removeEventListener("keydown", tecla, true); document.removeEventListener("forja:charla", alHablar); alCambiar(); enlace?.cerrar(); cancelAnimationFrame(turno);
    for (const n of ["espejo", "aparecer", "ascua", "espera", "bajar"]) viewer.taller.parar(n);
    for (const h of puesto.children) h.material.dispose(); for (const m of [cabezaMalla, filo, raya, espera, ...puesto.children]) m.geometry.dispose();
    for (const m of [barro, filo.material, raya.material, espera.material]) m.dispose();
    viewer.dispose(); raiz.remove(); app.classList.remove("fj-app--hoja");
    if (foco?.isConnected) foco.focus?.({ preventScroll: true });
  }
  window.addEventListener("keydown", tecla, true); const alHablar = () => { if (vista === "disenar") pintarMesa(); }; document.addEventListener("forja:charla", alHablar);
  app.classList.add("fj-app--hoja"); abierta = { cerrar, viewer, probar, cambiado, get estado() { return { vista, medida, diseno, conectado }; } };
  viewer.resize(); pintarMesa();
  void cargarModelo().then(async (m) => { const c = entenderCabeza(recordada(), m.n); if (medida || cerrada) return; if (c) await ponerCabeza(c); else if (doc) await ponerCabeza(DE_MUESTRA, { muestra: true }); else esperar(); }).catch((error) => decir(`No pude cargar el modelo de cabeza: ${error.message}`));
  void crearEnlace().then((id) => {
    if (cerrada) return;
    sala = id; enlace = escucharEnlace(id, "mesa", (r) => { if (!conectado) { conectado = true; if (vista === "disenar") pintarMesa(); } void cargarModelo().then(() => alRecibir(r)); });
    if (vista === "elegir") pintarMesa();
  }).catch((error) => { sala = false; decir(error.message); if (vista === "elegir") pintarMesa(); });
  return abierta;
}
