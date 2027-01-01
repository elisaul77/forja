// Forja — mezclar versiones (ADR 0062): tu pieza en el centro y sus versiones alrededor. Mueves el punto y la
// pieza se transforma bajo la mano; al parar, el kernel la forja de verdad. Mientras, Forja recorre el mapa
// y va pintando qué sale, cuánto material lleva y dónde no hay pieza posible.
import * as THREE from "three";
import { cabecerasConClave } from "./api.js?v=20261208";
import { esMano } from "./en-mano-core.js?v=20261208";
import { leerPaquete } from "./escena-piezas.js?v=20261208";
import { abrirEscenario } from "./escenario.js?v=20261208";
import { geometria } from "./espejo.js?v=20261208";
import { abrirSobre, cambios, claveDe, conUnidad, esquina, medidasEn, paseo, pesos, receta, saber, siguiente, tono } from "./mezcla-core.js?v=20261208";
import { activarRama } from "./ramas.js?v=20261208";
import { retratoDe } from "./retrato.js?v=20261208";
import { movimientoReducido } from "./taller.js?v=20261208";
import { calcularEncuadre } from "./viewer-geometria.js?v=20261208";

const MAX_TRIANGULOS = 420000; const LADO = 128; const QUIETO_S = 0.28;
const crear = (tag, clase = "", texto) => { const n = document.createElement(tag); if (clase) n.className = clase; if (texto !== undefined) n.textContent = texto; return n; };
const cifra = (x, d = 1) => Number(x).toLocaleString("es", { maximumFractionDigits: d });
/** Cuántas veces seguidas se reintenta si Forja está ocupada. */
const pausa = (ms) => new Promise((si) => setTimeout(si, ms));

/** `ocupado()`: si el agente está trabajando, no se explora: la forja es una y va primero lo suyo. */
export async function mezclar(entrada, { avisar, ocupado = () => false, alQuedarse } = {}) {
  const { viewer, contenedor, ficha } = entrada; if (!viewer.mesh) return;
  const ruta = `/documentos/${encodeURIComponent(ficha.id)}/mezcla`;
  let mapa; let cabeceras;
  try {
    mapa = await (await fetch(ruta, { cache: "no-store" })).json(); if (!mapa.sirve) { avisar?.(mapa.porque ?? "Esta pieza no se puede mezclar."); return; }
    cabeceras = await cabecerasConClave("Vas a forjar mezclas de esta pieza", { "Content-Type": "application/json" });
  } catch (error) { avisar?.(error.cancelado ? "Para mezclar hace falta la clave de Forja." : "No se pudo abrir el mapa de versiones."); return; }
  if (viewer.dispuesto || !viewer.mesh) return;
  const escenario = abrirEscenario(entrada, { etiqueta: "Mezclar", clase: "fj-impresion fj-mezcla", alCerrar: soltar, alTecla: tecla }); if (!escenario) return;
  const { taller, scene, camera, controls } = viewer; const quieto = movimientoReducido(); const corte = new AbortController();
  const { medidas, valores } = mapa; const esquinas = mapa.esquinas.map((e) => ({ ...e, intentos: 0, malla: null, porcentaje: 0 })); const n = esquinas.length;
  const rotular = (e) => { if (e.mueve) e.titulo = `${medidas[e.mueve].rotulo} ${conUnidad(e.valores[e.mueve], medidas[e.mueve].unidad).replace(" ", "\u00a0")}`; }; esquinas.forEach(rotular);

  // ---------------- Estado ----------------
  let vivo = true; let base = null; let real = null;
  const punto = { x: 0, y: 0 }; const destino = { x: 0, y: 0 }; let p = pesos(punto, n); let ahora = { ...valores };
  let tirando = false; let quietoDesde = 0; let tocado = -Infinity; let reloj = 0; let marcha = null; let guardando = false; let brillo = 0; let vuelo = null;
  const forjadas = new Map(); const medida = viewer.mesh.geometry.boundingBox ?? (viewer.mesh.geometry.computeBoundingBox(), viewer.mesh.geometry.boundingBox);
  const original = { ok: true, volumen: Number(ficha.volumen) || 0, medidas: medida.getSize(new THREE.Vector3()).toArray() }; forjadas.set(claveDe(valores), original);
  const recta = (q) => { const r = pesos(q, n); return original.volumen + r.w.reduce((s, c, i) => s + (c ? c * ((forjadas.get(claveDe(esquinas[i].valores))?.volumen ?? original.volumen) - original.volumen) : 0), 0); };
  let muestras = [{ x: 0, y: 0, ok: true, volumen: original.volumen }];
  const grupo = new THREE.Group(); scene.add(grupo); const caja = medida.clone();
  const materiales = new Map(); const acento = new THREE.Color("#f0772b");
  const material = (nombre) => {
    if (!materiales.has(nombre)) { const suyo = viewer.pieces.get(nombre)?.mesh.material ?? viewer.mesh.material; materiales.set(nombre, new THREE.MeshStandardMaterial({ color: suyo.color?.clone() ?? new THREE.Color("#b9b5b0"), metalness: 0.28, roughness: 0.46, emissive: acento, emissiveIntensity: 0 })); }
    return materiales.get(nombre);
  };

  // ---------------- Mandos ----------------
  const pie = crear("div", "fj-impresion__pie"); const datos = crear("dl"); const fila = crear("div", "fj-impresion__fila"); const que = crear("p", "fj-mezcla__cambios");
  const dato = (rotulo) => { const g = crear("div"); const dd = crear("dd", "", "…"); g.append(crear("dt", "", rotulo), dd); datos.append(g); return dd; };
  const dLados = [dato("Ancho"), dato("Fondo"), dato("Alto")]; const dMaterial = dato("Material");
  const bQuedar = escenario.boton("Quedarme con esta", () => void quedarse(), fila); bQuedar.classList.add("fj-prueba__acepta");
  const bCentro = escenario.boton("Volver a la mía", () => ir({ x: 0, y: 0 }), fila);
  const bLigera = escenario.boton("La más ligera", () => { const m = ligera(); if (m) ir(m); }, fila); bLigera.hidden = true; bLigera.title = "El punto con menos material de los que ya se han forjado";
  const bPaseo = escenario.boton("Pasear", () => { marcha = marcha === null ? 0 : null; pintarPaseo(); }, fila); bPaseo.title = "Recorrer todas las versiones (espacio)";
  const pintarPaseo = () => { bPaseo.textContent = marcha === null ? "Pasear" : "Parar"; };
  pie.append(datos, que, fila); escenario.capa.append(pie);

  const panel = crear("section", "fj-mezcla__panel"); panel.setAttribute("aria-label", "Mapa de versiones");
  const lienzo = crear("canvas", "fj-mezcla__mapa"); const campo = crear("div", "fj-mezcla__campo"); const bola = crear("button", "fj-mezcla__punto"); bola.type = "button"; bola.setAttribute("aria-label", "Punto de mezcla. Muévelo con las flechas");
  const leyenda = crear("p", "fj-mezcla__leyenda"); const tira = crear("i"); const lDe = crear("span", "", "Ligera"); const lA = crear("span", "", "Pesada"); leyenda.append(lDe, tira, lA); const pista = crear("p", "fj-mezcla__pista", esMano() ? "Arrastra el punto entre tus versiones" : "Arrastra el punto entre tus versiones, o pulsa una");
  const fichas = esquinas.map((e, i) => {
    const b = crear("button", "fj-mezcla__ficha"); b.type = "button"; const foto = crear("span", "fj-mezcla__foto"); const img = crear("img"); img.alt = ""; foto.append(img); const t = crear("span", "fj-mezcla__titulo", e.titulo); const c = crear("b"); b.append(foto, t, c);
    const s = esquina(i, n); b.style.setProperty("--x", s.x.toFixed(4)); b.style.setProperty("--y", s.y.toFixed(4)); b.title = e.porque ?? e.titulo; b.addEventListener("click", () => ir(s)); campo.append(b); return { b, img, t, c };
  });
  campo.append(lienzo, bola); panel.append(campo, leyenda, pista); escenario.capa.append(panel);
  if (mapa.distintas.length) { pista.textContent = `${mapa.distintas.slice(0, 2).join(" y ")} ${mapa.distintas.length === 1 ? "tiene" : "tienen"} otra forma y no se ${mapa.distintas.length === 1 ? "mezcla" : "mezclan"}: ${mapa.distintas.length === 1 ? "está" : "están"} en Ramas`; }
  const decir = (texto, tonoDe = "") => { if (escenario.grabando()) return; if (escenario.estado.textContent !== texto) escenario.estado.textContent = texto; escenario.estado.dataset.tono = tonoDe; };

  // ---------------- El mapa ----------------
  const tinta = lienzo.getContext("2d"); const calor = crear("canvas"); calor.width = calor.height = LADO; let sucio = true;
  function pintarCalor() {
    sucio = false; const c = calor.getContext("2d"); const im = c.createImageData(LADO, LADO); const vs = muestras.filter((m) => m.ok).map((m) => m.volumen); const lo = Math.min(...vs); const hi = Math.max(...vs);
    for (let j = 0; j < LADO; j++) for (let i = 0; i < LADO; i++) {
      const q = { x: (i + 0.5) / LADO * 2 - 1, y: (j + 0.5) / LADO * 2 - 1 }; const r = pesos(q, n); if (Math.hypot(r.x - q.x, r.y - q.y) > 0.012) continue;
      const s = saber(q, muestras, recta); const k = (j * LADO + i) * 4; const col = s.volumen === null ? [40, 36, 33] : tono(hi > lo ? (s.volumen - lo) / (hi - lo) : 0.5); const no = s.sale < 0.5; const raya = no && (i + j) % 7 < 2;
      for (let e = 0; e < 3; e++) im.data[k + e] = no ? (raya ? 92 : 30) - e * 4 : col[e]; im.data[k + 3] = 255 * (0.42 + 0.5 * s.cerca);
    }
    c.putImageData(im, 0, 0);
    lDe.textContent = vs.length > 1 ? `${cifra(lo / 1000)} cm³` : "Ligera"; lA.textContent = vs.length > 1 ? `${cifra(hi / 1000)} cm³` : "Pesada"; bLigera.hidden = vs.length < 6 || !(ligera()?.volumen < original.volumen * 0.995);
  }
  function pintarMapa() {
    const d = Math.min(2, devicePixelRatio || 1); const lado = lienzo.clientWidth; if (!lado) return; if (lienzo.width !== Math.round(lado * d)) lienzo.width = lienzo.height = Math.round(lado * d); if (sucio) pintarCalor();
    const W = lienzo.width; const r = W / 2; const X = (q) => r + q.x * r; const Y = (q) => r + q.y * r; tinta.clearRect(0, 0, W, W); tinta.imageSmoothingEnabled = true; tinta.drawImage(calor, 0, 0, W, W);
    tinta.lineWidth = d; tinta.strokeStyle = "rgba(255,255,255,.16)"; tinta.beginPath(); esquinas.forEach((_, i) => { const a = esquina(i, n); const b = esquina((i + 1) % n, n); tinta.moveTo(r, r); tinta.lineTo(X(a), Y(a)); tinta.lineTo(X(b), Y(b)); }); tinta.stroke();
    for (const m of muestras) { tinta.fillStyle = m.ok ? "rgba(255,255,255,.5)" : "rgba(255,120,90,.75)"; tinta.beginPath(); tinta.arc(X(m), Y(m), 1.5 * d, 0, 7); tinta.fill(); }
    tinta.lineCap = "round"; for (let i = 0; i < n; i++) if (p.w[i] > 0.01) { const a = esquina(i, n); tinta.strokeStyle = `rgba(255,255,255,${0.25 + 0.65 * p.w[i]})`; tinta.lineWidth = (1 + 3 * p.w[i]) * d; tinta.beginPath(); tinta.moveTo(X(p), Y(p)); tinta.lineTo(X(a), Y(a)); tinta.stroke(); }
    bola.style.left = `${(p.x + 1) * 50}%`; bola.style.top = `${(p.y + 1) * 50}%`;
  }
  const ligera = () => muestras.filter((m) => m.ok).sort((a, b) => a.volumen - b.volumen)[0];
  function ir(q) { tocado = reloj; marcha = null; pintarPaseo(); const r = pesos(q, n); destino.x = r.x; destino.y = r.y; if (quieto) Object.assign(punto, destino); mostrarMezcla(); }
  const alPunto = (ev) => { const c = lienzo.getBoundingClientRect(); return { x: (ev.clientX - c.left) / c.width * 2 - 1, y: (ev.clientY - c.top) / c.height * 2 - 1 }; };
  for (const nodo of [lienzo, bola]) {
    nodo.addEventListener("pointerdown", (ev) => { ev.preventDefault(); nodo.setPointerCapture(ev.pointerId); tirando = true; panel.classList.add("is-tirando"); ir(alPunto(ev)); bola.focus({ preventScroll: true }); });
    nodo.addEventListener("pointermove", (ev) => { if (tirando) ir(alPunto(ev)); });
    for (const fin of ["pointerup", "pointercancel"]) nodo.addEventListener(fin, () => { tirando = false; panel.classList.remove("is-tirando"); });
  }
  function tecla(ev) {
    const f = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key]; if (f) { ir({ x: destino.x + f[0] * 0.07, y: destino.y + f[1] * 0.07 }); return true; }
    if (ev.key === " " && !ev.target.closest?.("button:not(.fj-mezcla__punto)")) { bPaseo.click(); return true; } return false;
  }

  // ---------------- La pieza que se transforma ----------------
  const obrero = new Worker(new URL("./mezcla-worker.js?v=20261208", import.meta.url), { type: "module" });
  obrero.addEventListener("error", (e) => console.error("mezcla:", e.message));
  obrero.addEventListener("message", ({ data: d }) => {
    if (!vivo) return;
    if (d.tipo === "base") for (const q of d.piezas) base.find((b) => b.nombre === q.nombre).nor = q.nor;
    else { esquinas[d.i].destinos = new Map(d.piezas.map((q) => [q.nombre, q])); montar(); }
  });
  /** Cada versión que llega es un destino más para los puntos de la pieza: mezclarlos lo hace la gráfica. */
  function montar() {
    for (const b of base) {
      const listos = esquinas.map((e, i) => [i, e.destinos?.get(b.nombre)]).filter(([, q]) => q); const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(b.pos, 3)); g.setAttribute("normal", new THREE.BufferAttribute(b.nor, 3)); g.morphTargetsRelative = true;
      if (listos.length) { g.morphAttributes.position = listos.map(([, q]) => new THREE.BufferAttribute(q.pos, 3)); g.morphAttributes.normal = listos.map(([, q]) => new THREE.BufferAttribute(q.nor, 3)); }
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity); b.malla?.geometry.dispose(); if (b.malla) grupo.remove(b.malla);
      b.malla = new THREE.Mesh(g, material(b.nombre)); b.malla.frustumCulled = false; b.malla.castShadow = b.malla.receiveShadow = true; b.orden = listos.map(([i]) => i); grupo.add(b.malla);
    }
    mostrarMezcla(); mezclarMalla();
  }
  function mezclarMalla() { if (base) for (const b of base) b.orden?.forEach((i, k) => { b.malla.morphTargetInfluences[k] = p.w[i]; }); taller.sombraSucia(); }
  function mostrarMezcla() { if (!base?.[0]?.malla) return; if (real) real.visible = false; for (const b of base) b.malla.visible = true; real = null; quietoDesde = reloj; }
  /** La de verdad, en lugar de la aproximada. */
  function mostrarReal(f) {
    if (!f.grupo) { f.grupo = new THREE.Group(); for (const q of f.piezas) { const m = new THREE.Mesh(q.geometria, material(q.nombre)); m.castShadow = m.receiveShadow = true; f.grupo.add(m); } f.grupo.visible = false; grupo.add(f.grupo); }
    for (const b of base) if (b.malla) b.malla.visible = false; if (real) real.visible = false; real = f.grupo; real.visible = true; brillo = quieto ? 0 : 1; taller.sombraSucia();
  }

  // ---------------- La forja: de una en una ----------------
  async function forjar(suyos, malla) {
    const clave = claveDe(suyos); const hecha = forjadas.get(clave); if (hecha && (!malla || hecha.piezas || !hecha.ok && !hecha.conMalla)) return hecha;
    for (let i = 0; vivo; i++) {
      const r = await fetch(`${ruta}/ensayo`, { method: "POST", headers: cabeceras, body: JSON.stringify({ valores: suyos, malla }), signal: corte.signal });
      if (r.status === 503 && i < 20) { await pausa(900); continue; }
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.detail ?? `Forja respondió ${r.status}`);
      const { datos: d, piezas, sueltas } = abrirSobre(await r.arrayBuffer()); const f = { ...d, conMalla: Boolean(d.medidas), piezas: null };
      const suyas = sueltas ?? (piezas ? leerPaquete(piezas).piezas.map((q) => ({ nombre: q.nombre, casa: false, pos: q.geometria.getAttribute("position").array })) : null);
      if (suyas) { f.piezas = suyas.map(({ nombre, casa, pos }) => ({ nombre, casa, geometria: geometria(pos) })); guardarPoco(); }
      forjadas.set(clave, f); return f;
    }
    return null;
  }
  /** Las mallas pesan: se quedan las últimas; lo que miden, todas. */
  function guardarPoco() {
    const con = [...forjadas].filter(([, f]) => f.piezas && !f.esquina); for (const [, f] of con.slice(0, Math.max(0, con.length - 8))) { if (f.grupo && f.grupo === real) continue; for (const q of f.piezas) q.geometria.dispose(); if (f.grupo) grupo.remove(f.grupo); f.grupo = f.piezas = null; }
  }
  const apuntar = (q, f) => { if (!muestras.some((m) => Math.hypot(m.x - q.x, m.y - q.y) < 0.02)) { muestras.push({ x: q.x, y: q.y, ok: f.ok, volumen: f.volumen ?? 0, porque: f.porque }); sucio = true; } };
  async function hacerEsquina(e, i) {
    const f = await forjar(e.valores, true); if (!vivo || !f) return;
    if (!f.ok && e.mueve && e.intentos < 3) { // tan lejos no sale: se acerca hasta que salga
      e.intentos++; const v0 = valores[e.mueve]; const v = v0 + (e.valores[e.mueve] - v0) * 0.55; e.valores = { ...e.valores, [e.mueve]: medidas[e.mueve].entero ? Math.round(v) : Number(v.toFixed(2)) }; rotular(e); fichas[i].t.textContent = fichas[i].b.title = e.titulo; return;
    }
    e.hecha = true; f.esquina = true; apuntar(esquina(i, n), f); fichas[i].b.classList.toggle("es-imposible", !f.ok); if (!f.ok) fichas[i].b.title = `${e.titulo}: ${f.porque}`;
    if (!f.piezas) return;
    for (const q of f.piezas) { q.geometria.computeBoundingBox(); caja.union(q.geometria.boundingBox); } situarEscena(); encuadrar(1.1);
    obrero.postMessage({ tipo: "esquina", i, piezas: f.piezas.map((q) => ({ nombre: q.nombre, pos: q.geometria.getAttribute("position").array, casa: q.casa })) });
    void retratoDe(f.piezas.map((q) => ({ geometria: q.geometria, color: material(q.nombre).color }))).then((url) => { fichas[i].img.src = url; fichas[i].b.classList.add("es-lista"); }).catch(() => {});
  }
  const enSuSitio = () => Math.hypot(destino.x - punto.x, destino.y - punto.y) < 0.002 && reloj - quietoDesde > QUIETO_S && marcha === null;
  async function trabajar() {
    let fallos = 0;
    while (vivo) {
      try {
        const aqui = forjadas.get(claveDe(ahora)); const enCasa = claveDe(ahora) === claveDe(valores); const i = esquinas.findIndex((e) => !e.hecha);
        if (!guardando && enSuSitio() && !enCasa && !real && !(aqui && !aqui.ok && !aqui.conMalla)) {
          const pedidos = ahora; const donde = { x: p.x, y: p.y }; if (!aqui?.piezas) decir("Forjando esta mezcla", "vivo"); const f = await forjar(pedidos, true); if (!vivo || !f) continue; apuntar(donde, f); if (claveDe(pedidos) === claveDe(ahora) && !tirando && f.piezas) mostrarReal(f); pintarDatos();
        } else if (i >= 0 && !guardando) await hacerEsquina(esquinas[i], i);
        else {
          const sigue = reloj - tocado < 4; // mientras decides, la forja está libre para lo que elijas
          const q = tirando || sigue || marcha !== null || guardando || document.hidden || ocupado() ? null : siguiente(muestras, n); if (!q) { await pausa(160); continue; }
          const r = pesos(q, n); const f = await forjar(medidasEn(r.w, valores, esquinas, medidas), false); if (vivo && f) { if (muestras.some((m) => Math.hypot(m.x - q.x, m.y - q.y) < 0.02)) await pausa(50); else { muestras.push({ x: q.x, y: q.y, ok: f.ok, volumen: f.volumen ?? 0, porque: f.porque }); sucio = true; } }
        }
        fallos = 0;
      } catch (error) { if (!vivo || error.name === "AbortError") return; if (++fallos > 3) { decir(`No se pudo forjar: ${error.message}`, "aviso"); await pausa(4000); } else await pausa(600); }
    }
  }

  async function quedarse() {
    if (guardando) return; guardando = true; bQuedar.disabled = true; marcha = null; pintarPaseo(); decir("Guardando esta versión", "vivo");
    const i = p.w.findIndex((c) => c > 0.999); const suya = i >= 0 && esquinas[i].rama; const dice = receta(p.w, p.centro, esquinas, mapa.titulo);
    try {
      let rama = suya;
      if (suya) await activarRama(ficha.id, suya);
      else { const r = await fetch(ruta, { method: "POST", headers: cabeceras, body: JSON.stringify({ valores: ahora, porque: `Mezcla: ${dice}`.slice(0, 160) }) }); const d = await r.json().catch(() => null); if (!r.ok) throw new Error(d?.detail?.mensaje ?? d?.detail ?? `Forja respondió ${r.status}`); rama = d.rama; }
      if (vivo) escenario.cerrar(); avisar?.(`Ya la tienes puesta, en la rama «${rama}» (${dice}). ${mapa.titulo} sigue como estaba.`); alQuedarse?.(rama);
    } catch (error) { guardando = false; if (vivo) { bQuedar.disabled = false; decir(`No se guardó: ${error.message}`, "aviso"); } else avisar?.(`No se guardó: ${error.message}`); }
  }

  // ---------------- Lo que se lee ----------------
  function pintarDatos() {
    const f = forjadas.get(claveDe(ahora)); const exacta = Boolean(f?.medidas); let lados = f?.medidas; let volumen = f?.volumen;
    if (!exacta) { // entre lo ya forjado, lo que toca
      const de = (e) => forjadas.get(claveDe(e.valores)); lados = [0, 1, 2].map((k) => original.medidas[k] + p.w.reduce((s, c, i) => s + (c ? c * ((de(esquinas[i])?.medidas?.[k] ?? original.medidas[k]) - original.medidas[k]) : 0), 0)); volumen = saber(p, muestras, recta).volumen;
    }
    const casi = exacta ? "" : "≈ "; lados.forEach((l, k) => { dLados[k].textContent = `${casi}${cifra(l)} mm`; }); dMaterial.textContent = volumen ? `${casi}${cifra(volumen / 1000)} cm³` : "…";
    const l = cambios(valores, ahora, medidas, esMano() ? 2 : 4); que.replaceChildren(...l.map((c) => { const s = crear("span", "", `${c.rotulo} `); s.append(crear("s", "", c.antes), crear("b", "", c.ahora)); return s; })); if (!l.length) que.append(crear("span", "", mapa.titulo === "La principal" ? "Tu pieza, tal como está" : `${mapa.titulo}, tal como está`));
    esquinas.forEach((e, i) => { const c = Math.round(p.w[i] * 100); if (e.porcentaje !== c) { e.porcentaje = c; fichas[i].c.textContent = c ? `${c} %` : ""; fichas[i].b.style.setProperty("--peso", p.w[i].toFixed(3)); } });
    const enCasa = !l.length; const mal = f && !f.ok; panel.classList.toggle("is-imposible", Boolean(mal)); bQuedar.disabled = guardando || enCasa || !exacta || mal; bCentro.disabled = enCasa; if (guardando) return;
    const pendientes = esquinas.filter((e) => !e.hecha).length;
    if (mal) decir(`Aquí no: ${f.porque.charAt(0).toLowerCase()}${f.porque.slice(1)}`, "aviso"); else if (enCasa) decir(pendientes ? `Forjando las versiones, ${n - pendientes} de ${n}` : "Mueve el punto hacia la versión que te guste"); else if (exacta) decir(f.ms ? `Forjada de verdad en ${cifra(f.ms / 1000)} s` : "Forjada de verdad", "listo"); else if (!enSuSitio()) decir("Así quedaría. Al parar se forja de verdad");
  }

  // ---------------- Cámara ----------------
  function situarEscena() { taller.situar(caja); const c = taller.sol.shadow.camera; for (const k of ["left", "bottom", "right", "top"]) c[k] *= 1.15; c.updateProjectionMatrix(); }
  function encuadrar(dura = 0.9) {
    const { clientWidth: w, clientHeight: h } = contenedor; if (!w || !h) return; const de = contenedor.getBoundingClientRect(); const pa = panel.getBoundingClientRect(); const alto = pie.getBoundingClientRect(); const estrecha = w < 900 && h > w * 0.9;
    const libre = estrecha ? { x0: 0, x1: w, y0: 60, y1: Math.min(pa.top, alto.top) - de.top } : { x0: 0, x1: pa.left - de.left, y0: 50, y1: alto.top - de.top + 20 }; const lw = Math.max(120, libre.x1 - libre.x0); const lh = Math.max(120, libre.y1 - libre.y0);
    const radio = caja.getSize(new THREE.Vector3()).length() / 2; const { distancia } = calcularEncuadre({ fov: camera.fov, aspecto: w / h, radio }); const entero = Math.min(w, h) ; const lejosDe = distancia * entero / Math.min(lw, lh) * (estrecha ? 0.86 : 0.76);
    camera.setViewOffset(w, h, w / 2 - (libre.x0 + libre.x1) / 2, h / 2 - (libre.y0 + libre.y1) / 2, w, h);
    const v = camera.position.clone().sub(controls.target).normalize(); if (v.z < 0.22) { v.z = 0.3; v.normalize(); } const centro = caja.getCenter(new THREE.Vector3());
    vuelo = { t: 0, dura: quieto ? 0 : dura, de: camera.position.clone(), deM: controls.target.clone(), a: centro.clone().addScaledVector(v, lejosDe), aM: centro }; camera.near = Math.max(lejosDe / 400, 0.02); camera.far = lejosDe * 60; camera.updateProjectionMatrix();
  }
  const alGirar = () => { vuelo = null; }; controls.addEventListener("start", alGirar); const alMedir = () => encuadrar(0.3); addEventListener("resize", alMedir);

  // ---------------- Bucle ----------------
  let previo = null;
  function cuadro(t) {
    const dt = previo === null ? 0 : Math.min(0.05, t - previo); previo = t; reloj = t;
    if (vuelo) { vuelo.t += dt; const k = vuelo.dura ? Math.min(1, vuelo.t / vuelo.dura) : 1; const s = k * k * (3 - 2 * k); camera.position.lerpVectors(vuelo.de, vuelo.a, s); controls.target.lerpVectors(vuelo.deM, vuelo.aM, s); controls.update(); if (k >= 1) vuelo = null; }
    if (marcha !== null) { const q = paseo(marcha, n); marcha += dt; if (q) { const r = pesos(q, n); destino.x = r.x; destino.y = r.y; if (real) mostrarMezcla(); quietoDesde = t; } else { marcha = null; destino.x = destino.y = 0; pintarPaseo(); } }
    const k = quieto ? 1 : 1 - Math.exp(-dt * (marcha === null ? 16 : 30)); const dx = destino.x - punto.x; const dy = destino.y - punto.y;
    if (Math.hypot(dx, dy) > 0.0005) { punto.x += dx * k; punto.y += dy * k; if (Math.hypot(destino.x - punto.x, destino.y - punto.y) < 0.002) Object.assign(punto, destino); quietoDesde = t; p = pesos(punto, n); ahora = medidasEn(p.w, valores, esquinas, medidas); mezclarMalla(); }
    if (brillo > 0) { brillo = Math.max(0, brillo - dt * 1.7); for (const m of materiales.values()) m.emissiveIntensity = brillo * brillo * 0.55; }
    pintarDatos(); pintarMapa(); return true;
  }

  // ---------------- Abrir y soltar ----------------
  const ortogonal = viewer.ortogonal; if (ortogonal) viewer.setOrtogonal(false); taller.asentar(); viewer.alRecargar = () => escenario.cerrar();
  function soltar() {
    vivo = false; corte.abort(); obrero.terminate(); viewer.alRecargar = null; taller.parar("mezcla"); controls.removeEventListener("start", alGirar); removeEventListener("resize", alMedir); scene.remove(grupo);
    grupo.traverse((o) => o.geometry?.dispose()); for (const f of forjadas.values()) for (const q of f.piezas ?? []) q.geometria.dispose(); for (const m of materiales.values()) m.dispose();
    if (viewer.dispuesto) return; if (ortogonal) viewer.setOrtogonal(true); viewer.mesh.visible = viewer.pieces.size === 0; viewer._applyPieceVisibility();
  }
  escenario.permitirGrabar({ sufijo: "mezcla", empezar: () => { marcha = 0; pintarPaseo(); return Math.ceil(n * 2.6 + 3); } });
  escenario.listo(); pintarDatos(); situarEscena(); encuadrar(0.9); taller.animar("mezcla", cuadro);
  try {
    const { piezas } = leerPaquete(await (await fetch(`/documentos/${encodeURIComponent(ficha.id)}/malla?componentes=true`, { signal: corte.signal })).arrayBuffer()); if (!vivo) return;
    if (piezas.reduce((s, q) => s + q.triangulos, 0) > MAX_TRIANGULOS) { avisar?.("La pieza tiene demasiado detalle para transformarla en vivo."); escenario.cerrar(); return; }
    base = piezas.map((q) => ({ nombre: q.nombre, pos: q.geometria.getAttribute("position").array, nor: q.geometria.getAttribute("normal").array }));
    viewer.mesh.visible = false; for (const { mesh } of viewer.pieces.values()) mesh.visible = false; montar(); obrero.postMessage({ tipo: "base", piezas: base.map(({ nombre, pos }) => ({ nombre, pos })) });
  } catch (error) { if (vivo) { avisar?.("No se pudo leer la pieza."); escenario.cerrar(); } return; }
  void trabajar();
}
