// Forja — la hoja en blanco (ADR 0052): se dibuja en el suelo un contorno y se levanta. La pieza
// nace de un script con PARAMETROS, así que después se ajusta con deslizadores, y se abre lista
// para seguir dibujando encima.
import { dosDedos } from "./dos-dedos.js?v=20261208";
import * as THREE from "three";
import { areaDe } from "./cara-core.js?v=20261208";
import { costumbres } from "./costumbres.js?v=20261208";
import { crearDesdeScript, esCancelacion } from "./api.js?v=20261208";
import { medidaForma, nombreForma } from "./esbozo.js?v=20261208";
import { cifra } from "./futuros-core.js?v=20261208";
import { conAltura, cuerpos, reducir, scriptDe } from "./hoja-core.js?v=20261208";
import { Fantasma } from "./fantasma.js?v=20261208";
import { Renglon } from "./renglon.js?v=20261208";
import { contorno, encajar, entender, medidasDe } from "./trazo-core.js?v=20261208";
import { movimientoReducido } from "./taller.js?v=20261208";
import { ForjaViewer, cssVarColor } from "./viewer.js?v=20261208";

const CAMPO = 60; // medio lado de lo que se ve al empezar, en milímetros
const SUELO = { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], origen: [0, 0, 0], lazos: [], exterior: [], ancho: 400, alto: 400, circulos: [], redonda: null, suelo: true };
let abierta = null;

/** Malla de un cuerpo: secciones apiladas, tapas y, si es hueco, la pared de dentro. */
export function mallaDe(forma, cuerpo) {
  const { alto, pared = 0, taper = 0, giro = 0 } = cuerpo;
  if (cuerpo.id === "cupula") return new THREE.SphereGeometry(forma.d / 2, 64, 24, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).toNonIndexed();
  const tri = [];
  const poner = (...p) => { for (const q of p) tri.push(...q); };
  const seccion = (f, z) => {
    const l = contorno(reducir(f, z * Math.tan(taper * Math.PI / 180)), 72);
    const g = giro * Math.PI / 180 * z / alto;
    const lazo = (areaDe(l) < 0 ? [...l].reverse() : l).map(([x, y]) => [x * Math.cos(g) - y * Math.sin(g), x * Math.sin(g) + y * Math.cos(g), z]);
    return lazo;
  };
  const pared_ = (f, z0, z1, dentro) => {
    const pasos = giro ? 24 : 1;
    let abajo = seccion(f, z0);
    for (let k = 1; k <= pasos; k++) {
      const arriba = seccion(f, z0 + (z1 - z0) * k / pasos);
      abajo.forEach((a, i) => { const j = (i + 1) % abajo.length; const [b, c, d] = [abajo[j], arriba[j], arriba[i]]; if (dentro) poner(a, c, b, a, d, c); else poner(a, b, c, a, c, d); });
      abajo = arriba;
    }
  };
  const tapa = (f, z, haciaArriba, hueco = null) => {
    const fuera = seccion(f, z); const dentro = hueco ? seccion(hueco, z).reverse() : null;
    const v2 = (l) => l.map(([x, y]) => new THREE.Vector2(x, y));
    const todos = dentro ? [...fuera, ...dentro] : fuera;
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(v2(fuera), dentro ? [v2(dentro)] : [])) if (haciaArriba) poner(todos[a], todos[b], todos[c]); else poner(todos[a], todos[c], todos[b]);
  };
  const hueco = pared ? reducir(forma, pared) : null;
  const pasante = cuerpo.id === "marco";
  pared_(forma, 0, alto, false);
  tapa(forma, 0, false, pasante ? hueco : null);
  tapa(forma, alto, true, hueco);
  if (hueco) { pared_(hueco, pasante ? 0 : pared, alto, true); if (!pasante) tapa(hueco, pared, true); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(tri, 3));
  return g;
}

/** Normales suaves entre triángulos casi coplanarios y vivas en las aristas. */
function suavizar(g) {
  g.computeVertexNormals();
  const p = g.getAttribute("position"); const n = g.getAttribute("normal");
  const grupos = new Map();
  const clave = (i) => `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
  for (let i = 0; i < p.count; i++) { const k = clave(i); if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(new THREE.Vector3().fromBufferAttribute(n, i)); }
  const a = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    a.fromBufferAttribute(n, i);
    const suma = new THREE.Vector3();
    for (const b of grupos.get(clave(i))) if (a.dot(b) > 0.8) suma.add(b);
    suma.normalize(); n.setXYZ(i, suma.x, suma.y, suma.z);
  }
  return g;
}

/** Abre la hoja. `alCrear(id, { camara, objetivo })` abre la pieza recién nacida. */
export function abrirHoja({ app, alCrear }) {
  if (abierta) return abierta;
  const raiz = document.createElement("section");
  raiz.className = "fj-hoja";
  raiz.setAttribute("aria-label", "Pieza nueva: dibuja su contorno");
  const lugar = document.createElement("div");
  lugar.className = "fj-hoja__visor";
  const lema = document.createElement("div");
  lema.className = "fj-hoja__lema";
  const titulo = document.createElement("strong"); titulo.textContent = "Dibuja tu pieza";
  const ayuda = document.createElement("span"); ayuda.textContent = "Traza su contorno en el suelo, a mano alzada. Forja lo endereza y lo levanta.";
  lema.append(titulo, ayuda);
  const cerrarBtn = document.createElement("button");
  cerrarBtn.type = "button"; cerrarBtn.className = "fj-btn fj-hoja__cerrar"; cerrarBtn.textContent = "Cerrar";
  const pie = document.createElement("p");
  pie.className = "fj-hoja__pie";
  raiz.append(lugar, lema, cerrarBtn, pie);
  app.append(raiz);
  const foco = document.activeElement;

  const viewer = new ForjaViewer(lugar);
  viewer.taller.situar(new THREE.Box3(new THREE.Vector3(-CAMPO, -CAMPO, 0), new THREE.Vector3(CAMPO, CAMPO, 6)));
  viewer.ejes.visible = false;
  viewer.camera.position.set(0, -CAMPO * 2.3, CAMPO * 3);
  viewer.controls.target.set(0, 0, 0);
  viewer.camera.near = 1; viewer.camera.far = 8000; viewer.camera.updateProjectionMatrix();
  viewer.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
  viewer.controls.update();
  const paso = viewer.taller.paso;
  pie.textContent = `Cuadro de ${paso} mm · ${matchMedia("(pointer: coarse)").matches ? "Con dos dedos giras y acercas" : "Botón derecho: girar · Rueda: acercar"}`;
  dosDedos(raiz, () => viewer);
  const lienzo = viewer.renderer.domElement;
  const tinta = new Fantasma(viewer, "tinta");
  const material = new THREE.MeshStandardMaterial({ color: cssVarColor("--fj-acero", "#b4b0ab"), metalness: 0.55, roughness: 0.4, emissive: new THREE.Color(cssVarColor("--fj-accent", "#e0813c")), emissiveIntensity: 0 });
  const pieza = new THREE.Mesh(new THREE.BufferGeometry(), material);
  pieza.castShadow = pieza.receiveShadow = true;
  pieza.visible = false;
  viewer.scene.add(pieza);

  let trazo = null; let forma = null; let opciones = []; let i = 0; let tiron = null; let creando = false; let base = null;
  const renglon = new Renglon(lugar, {
    alAceptar: () => void crear(),
    alMover: (d) => { i = (i + d + opciones.length) % opciones.length; levantar(true); },
    alDescartar: () => borrar(),
    admiteNumeros: () => true,
    alTeclear: teclear,
  });

  const enSuelo = (e) => {
    const { x, y } = viewer._ndc(e.clientX, e.clientY);
    const rayo = new THREE.Raycaster();
    rayo.setFromCamera(new THREE.Vector2(x, y), viewer.camera);
    const p = rayo.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), new THREE.Vector3());
    // Cerca del horizonte un píxel son centímetros: ahí no se dibuja.
    return p && rayo.ray.direction.z < -0.12 ? [p.x, p.y] : null;
  };
  const sobrePieza = (e) => {
    if (!pieza.visible) return false;
    const { x, y } = viewer._ndc(e.clientX, e.clientY);
    const rayo = new THREE.Raycaster();
    rayo.setFromCamera(new THREE.Vector2(x, y), viewer.camera);
    return rayo.intersectObject(pieza, false).length > 0;
  };

  function leer(puntos) {
    const lectura = entender(puntos, { libre: true });
    if (!lectura || lectura.forma.tipo === "linea") return null;
    const { forma: f, razones } = encajar(lectura.forma, SUELO, { tol: Math.max(tinta.px([0, 0, 0]) * 9, 1), familiares: costumbres.familiares() });
    return { forma: f, razones };
  }

  lugar.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target !== lienzo || creando) return;
    if (sobrePieza(e) && !opciones[i].fijo) {
      e.stopImmediatePropagation(); lienzo.setPointerCapture(e.pointerId);
      const pantalla = (z) => { const v = new THREE.Vector3(0, 0, z).project(viewer.camera); return [(v.x + 1) / 2 * lienzo.clientWidth, (1 - v.y) / 2 * lienzo.clientHeight]; };
      const [a, b] = [pantalla(0), pantalla(10)];
      let eje = [(b[0] - a[0]) / 10, (b[1] - a[1]) / 10];
      if (Math.hypot(...eje) < 0.4) eje = [0, -1 / tinta.px([0, 0, 0])];
      tiron = { eje, x: e.clientX, y: e.clientY, alto: opciones[i].alto };
      return;
    }
    const p = enSuelo(e);
    if (!p) return;
    e.stopImmediatePropagation();
    lienzo.setPointerCapture(e.pointerId);
    trazo = { puntos: [p], x: e.clientX, y: e.clientY, largo: 0 };
    lema.classList.add("is-fuera");
  }, true);
  let cuadro = null;
  lugar.addEventListener("pointermove", (e) => {
    if (tiron) {
      e.stopImmediatePropagation();
      const { eje, x, y, alto } = tiron;
      const mm = alto + ((e.clientX - x) * eje[0] + (e.clientY - y) * eje[1]) / (eje[0] ** 2 + eje[1] ** 2);
      const p = mm < 10 ? 0.5 : 1;
      opciones[i] = conAltura(opciones[i], Math.round(mm / p) * p);
      levantar(false);
      return;
    }
    if (!trazo) { if (!e.buttons) lienzo.style.cursor = pieza.visible && sobrePieza(e) && !opciones[i]?.fijo ? "ns-resize" : "crosshair"; return; }
    e.stopImmediatePropagation();
    for (const ev of e.getCoalescedEvents?.() ?? [e]) {
      const d = Math.hypot(ev.clientX - trazo.x, ev.clientY - trazo.y);
      const p = d >= 1.5 && enSuelo(ev);
      if (!p) continue;
      trazo.puntos.push(p); trazo.largo += d; trazo.x = ev.clientX; trazo.y = ev.clientY;
    }
    cuadro ??= requestAnimationFrame(() => {
      cuadro = null;
      if (!trazo) return;
      if (trazo.largo > 10 && pieza.visible) { pieza.visible = false; forma = null; }
      const l = trazo.largo > 40 ? leer(trazo.puntos) : null;
      const borde = l && contorno(l.forma);
      tinta.mostrar({ cara: SUELO, trazo: trazo.puntos, aristas: borde ? [[...borde, borde[0]].map(([x, y]) => [x, y, 0.05])] : [], firme: true, entrar: false });
      renglon.mostrar({ texto: l ? nombreForma(l.forma) : "…", medida: l ? medidaForma(l.forma) : "", razon: l?.razones.join(", ") ?? "", soloLeer: true, lugar: null });
    });
  }, true);
  const soltar = (e) => {
    if (tiron) { tiron = null; e.stopImmediatePropagation(); return; }
    if (!trazo) return;
    e.stopImmediatePropagation();
    cancelAnimationFrame(cuadro); cuadro = null;
    const l = trazo.largo > 40 ? leer(trazo.puntos) : null;
    trazo = null;
    tinta.vaciar();
    if (!l) { renglon.mostrar({ texto: "No lo he entendido", razon: "cierra el contorno: un círculo, un rectángulo, una L, lo que quieras", soloLeer: true }); return; }
    forma = l.forma; base = l.forma;
    opciones = cuerpos(forma, (id) => costumbres.peso("hoja", id));
    i = 0;
    levantar(true);
  };
  lugar.addEventListener("pointerup", soltar, true);
  lugar.addEventListener("pointercancel", (e) => { trazo = tiron = null; tinta.vaciar(); e.stopImmediatePropagation(); }, true);

  function levantar(entrar) {
    const c = opciones[i];
    const { x, y } = centroDe(forma);
    pieza.geometry.dispose();
    pieza.geometry = suavizar(mallaDe(enCero(forma), c));
    pieza.position.set(x, y, 0);
    pieza.visible = true;
    viewer.taller.sombraSucia();
    const subir = (k) => { pieza.scale.z = Math.max(0.001, k); };
    viewer.taller.parar("levantar");
    if (entrar && !movimientoReducido()) {
      subir(0);
      viewer.taller.animar("levantar", (t) => {
        const k = Math.min(1, t / 0.45);
        subir(1 - (1 - k) ** 3 * Math.cos(k * 4));
        material.emissiveIntensity = 0.55 * (1 - Math.min(1, t / 1.1));
        viewer.taller.sombraSucia();
        return t < 1.1;
      }, () => { subir(1); material.emissiveIntensity = 0; });
    } else { subir(1); material.emissiveIntensity = 0; viewer.render(); }
    escribir();
  }

  function escribir() {
    const c = opciones[i];
    const medida = c.fijo ? medidaForma(forma) : `${medidaForma(forma) ? `${medidaForma(forma)} × ` : "alto "}${cifra(c.alto)}`;
    renglon.mostrar({ texto: c.texto, medida, razon: c.fijo ? "" : "tira de ella para darle altura", i, n: opciones.length, lugar: enPantalla() });
  }
  function enPantalla() {
    const caja = new THREE.Box3().setFromObject(pieza);
    const r = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
    for (const x of [caja.min.x, caja.max.x]) for (const y of [caja.min.y, caja.max.y]) for (const z of [0, caja.max.z]) {
      const v = new THREE.Vector3(x, y, z).project(viewer.camera);
      const [a, b] = [(v.x + 1) / 2 * lienzo.clientWidth, (1 - v.y) / 2 * lienzo.clientHeight];
      r.x0 = Math.min(r.x0, a); r.x1 = Math.max(r.x1, a); r.y0 = Math.min(r.y0, b); r.y1 = Math.max(r.y1, b);
    }
    return r;
  }
  viewer.controls.addEventListener("change", () => { if (pieza.visible) renglon.situar(enPantalla()); });

  /** «40», «80x50», «80x50x12»: primero las medidas del contorno y luego la altura. */
  function teclear(texto) {
    const numeros = texto.split(/[x×* ]+/i).map((t) => Number(t.replace(",", "."))).filter((n) => n > 0);
    const campos = medidasDe(base);
    const f = { ...base };
    campos.forEach((c, k) => { if (numeros[k]) f[c] = numeros[k]; });
    if (f.tipo === "ranura" && f.l <= f.d) return;
    forma = f;
    if (numeros[campos.length]) opciones[i] = conAltura(opciones[i], numeros[campos.length]);
    levantar(false);
  }

  function borrar() {
    if (!pieza.visible) { cerrar(); return; }
    pieza.visible = false;
    forma = null; opciones = [];
    renglon.ocultar();
    lema.classList.remove("is-fuera");
    viewer.taller.sombraSucia();
    viewer.render();
  }

  async function crear() {
    if (creando || !forma) return;
    creando = true;
    const cuerpo = opciones[i];
    const { codigo, nombre } = scriptDe(enCero(forma), cuerpo);
    renglon.mostrar({ texto: "Forjando…", ocupado: true, lugar: renglon.lugar });
    if (!movimientoReducido()) viewer.taller.animar("ascua", (t) => { material.emissiveIntensity = 0.35 + 0.2 * Math.sin(t * 6); return creando; }, () => { material.emissiveIntensity = 0; });
    try {
      const ficha = await crearDesdeScript(codigo, nombre);
      costumbres.anotar("hoja", cuerpo.id, true);
      for (const m of medidasDe(forma)) if (m === "d") costumbres.usar("d", forma[m]);
      const { x, y } = centroDe(forma);
      const mueve = new THREE.Vector3(x, y, 0);
      await alCrear(ficha.id, { posicion: viewer.camera.position.clone().sub(mueve), objetivo: viewer.controls.target.clone().sub(mueve) });
      creando = false;
      cerrar();
    } catch (error) {
      creando = false;
      renglon.mostrar({ texto: esCancelacion(error) ? error.message : `No se pudo: ${error.message}`, lugar: renglon.lugar });
      viewer.render();
    }
  }

  const tecla = (e) => {
    // Los atajos del banco no actúan sobre la pieza que hay debajo.
    if (!document.querySelector("dialog[open]") && (e.key.length === 1 || e.key.startsWith("Arrow")) && !["INPUT", "TEXTAREA"].includes(e.target.tagName)) e.stopImmediatePropagation();
    if (e.key !== "Escape" || renglon.visible && !renglon.soloLeer || document.querySelector("dialog[open]")) return;
    e.preventDefault(); e.stopImmediatePropagation(); cerrar();
  };
  function cerrar() {
    if (!abierta || creando) return;
    abierta = null;
    window.removeEventListener("keydown", tecla, true);
    renglon.dispose(); tinta.dispose();
    pieza.geometry.dispose(); material.dispose();
    viewer.dispose();
    raiz.remove();
    app.classList.remove("fj-app--hoja");
    if (foco?.isConnected && !document.querySelector(".fj-viewport--esbozo")) foco.focus?.({ preventScroll: true });
  }
  window.addEventListener("keydown", tecla, true);
  cerrarBtn.addEventListener("click", cerrar);
  app.classList.add("fj-app--hoja");
  if (foco?.tagName === "BUTTON") foco.blur();
  abierta = { cerrar, viewer };
  viewer.resize();
  return abierta;
}

/** Centro de la forma en el suelo, y la forma llevada al origen: la pieza nace centrada. */
function centroDe(f) {
  if (!f.puntos) return { x: f.c[0], y: f.c[1] };
  const [x, y] = [0, 1].map((e) => { const l = f.puntos.map((p) => p[e]); return Math.round(Math.min(...l) + Math.max(...l)) / 2; });
  return { x, y };
}
function enCero(f) {
  const { x, y } = centroDe(f);
  return f.puntos ? { ...f, puntos: f.puntos.map((p) => [p[0] - x, p[1] - y]) } : { ...f, c: [0, 0], ang: 0 };
}
