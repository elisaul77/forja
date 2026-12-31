// Forja — «A tu medida» en el teléfono (ADR 0053): mira una cara desde varios lados, saca su cabeza
// en milímetros y se vuelve un espejo donde uno se prueba lo que Forja diseña. La imagen no sale de aquí.
import { Avatar, FONDOS, PERSONAJES } from "./avatar.js?v=20261208";
import { recorte } from "./avatar-core.js?v=20261208";
import { angulos, escalaTarjeta, leerModelo, persona, posar, suavizarPostura, vertices } from "./cabeza-core.js?v=20261208";
import { entenderCabeza, recordada, recordar, resumir } from "./cabeza-guardada.js?v=20261208";
import { abrirLector, abrirMedidor, luzDe } from "./cara-lector.js?v=20261208";
import { ESPERA_DEL_AGENTE, pedirAlAgente } from "./encargo.js?v=20261208";
import { escucharEnlace } from "./enlace.js?v=20261208";
import { Espejo, geometria } from "./espejo.js?v=20261208";
import { entregar, grabar, sabeGrabar } from "./grabar.js?v=20261208";
import { COLORES, colorDe, DISENOS, entenderDiseno, hacer } from "./medida-catalogo.js?v=20261208";
import { preparar, SITIOS } from "./medida-core.js?v=20261208";
import { vestir } from "./pieza-puesta.js?v=20261208";

const $ = (id) => document.getElementById(id);
const paso = (p) => { document.body.dataset.paso = p; };
const decir = (texto, detalle = "") => { const g = $("guia"); if (g.dataset.t === texto + detalle) return; g.dataset.t = texto + detalle; g.replaceChildren(texto); if (detalle) { const s = document.createElement("small"); s.textContent = detalle; g.append(s); } };
const video = $("video"); const k = $("camara").getContext("2d"); const muestra = Object.assign(document.createElement("canvas"), { width: 16, height: 16 }).getContext("2d", { willReadFrequently: true });
const estado = { modelo: null, media: null, quien: null, cabeza: null, medida: null, f: 0, pose: null, luz: [0.6, 0.6, 0.6], diseno: null, doc: null, modo: "espejo", personaje: "robot", fondo: FONDOS[0], gestos: null, centro: null };
let lector = null; let medidor = null; let espejo = null; let avatar = null; let enlace = null;

// ------------------------------------------------------------------ enlace con el ordenador
const sala = new URLSearchParams(location.search).get("e");
if (sala) {
  enlace = escucharEnlace(sala, "movil", (r) => {
    if (r.tipo === "diseno") { const d = entenderDiseno(r.d); if (d) elegir(d, false); }
    if (r.tipo === "escala" && estado.medida && r.escala > 0.6 && r.escala < 1.6) { Object.assign(estado.medida, { escala: r.escala, sd: r.sd }); recordar(resumir(estado.medida)); estrenar(); }
    if (r.tipo === "pide" && estado.medida) enlace.decir({ tipo: "cabeza", ...resumir(estado.medida) });
  }, (vivo) => { $("enlace").textContent = vivo ? "Enlazado con Forja" : "Sin conexión con Forja"; $("enlace").classList.toggle("es-vivo", vivo); });
}

// ------------------------------------------------------------------ cámara
async function abrirCamara() {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("El navegador solo deja usar la cámara por HTTPS: abre esta página con el código QR de Forja.");
  let flujo;
  try { flujo = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 960 }, frameRate: { ideal: 30 } } }); }
  catch (e) { throw new Error(e.name === "NotAllowedError" ? "Sin permiso para la cámara no puedo medirte. Actívalo en el candado de la barra de direcciones." : `No pude abrir la cámara (${e.message}).`); }
  video.srcObject = flujo; await video.play();
  await new Promise((si) => { if (video.videoWidth) si(); else video.addEventListener("loadedmetadata", si, { once: true }); });
}

let marcha = false; let ultimo = 0;
function cadaCuadro() {
  const sigue = () => (video.requestVideoFrameCallback ? video.requestVideoFrameCallback(uno) : requestAnimationFrame(uno));
  const uno = () => {
    if (!marcha) return;
    try { cuadro(); } catch (e) { console.error(e); }
    sigue();
  };
  marcha = true; sigue();
}
function cuadro() {
  const [w, h] = [video.videoWidth, video.videoHeight];
  if (!w) return;
  if (k.canvas.width !== w || k.canvas.height !== h) { k.canvas.width = w; k.canvas.height = h; estado.pose = null; if (!estado.medida) estado.f = Math.max(w, h) * 0.86; }
  if (document.body.dataset.paso === "tarjeta" && tarjeta.quieta) return;
  k.drawImage(video, 0, 0);
  const t = Math.max(ultimo + 1, performance.now()); ultimo = t;
  const puntos = lector.leer(k.canvas, t);
  const antes = estado.pose;
  if (puntos) {
    const p = posar(estado.quien ?? estado.media, puntos, { ancho: w, alto: h, f: estado.f, previo: antes });
    // Quieto, se suaviza; en movimiento, se sigue sin retraso.
    const d = antes ? Math.hypot(...antes.t.map((x, i) => x - p.t[i])) + 120 * Math.hypot(...antes.R.map((x, i) => x - p.R[i])) : 99;
    estado.pose = p.error < 25 ? suavizarPostura(antes, p, Math.min(1, 0.32 + d / 22)) : null;
  } else estado.pose = null;
  const en = document.body.dataset.paso;
  if (en === "mirar") mirar(puntos, w, h);
  if (en === "espejo" || en === "tarjeta") {
    if (estado.modo === "avatar" && en === "espejo") pintarAvatar(puntos, t);
    else { luzDe(k.canvas, muestra).forEach((x, i) => { estado.luz[i] += (x - estado.luz[i]) * 0.12; }); espejo.pintar(estado.pose, estado.f, w, h, estado.luz); }
    toma.pintar?.();
    if (en === "espejo") { if (!puntos) decir("Ponte delante de la cámara"); else if (encargo.dicho) decir("", encargo.dicho); else decir(""); }
    if (enlace && estado.pose && t - (cuadro.dicho ?? 0) > 70) { cuadro.dicho = t; const a = angulos(estado.pose.R); enlace.decir({ tipo: "pose", a: [a.lado, a.arriba, a.ladeo].map((x) => Math.round(x * 10) / 10), g: estado.pose.gesto.map((x) => Math.round(x * 100) / 100) }); }
  }
}

/** El avatar hace lo mismo que quien se mira. El centro se ajusta despacio: sentarse de lado no lo saca de cuadro. */
function pintarAvatar(puntos, t) {
  const p = estado.pose; const dt = Math.min(0.1, (t - (pintarAvatar.t ?? t)) / 1000); pintarAvatar.t = t; let postura = {};
  if (p) {
    estado.centro ??= [...p.t]; estado.centro = estado.centro.map((x, i) => x + (p.t[i] - x) * dt * 0.25); const d = p.t.map((x, i) => Math.max(-170, Math.min(170, x - estado.centro[i]))); const a = angulos(p.R);
    postura = { R: p.R, giro: [a.lado, a.arriba, a.ladeo], sitio: [d[0] * 0.8, -d[2] * 0.6, d[1] * 0.7], gestos: puntos?.gestos, gesto: p.gesto };
  }
  // Si el teléfono no llega a los 20 por segundo, se pinta más pequeño; nunca a mitad de una toma.
  const lento = pintarAvatar.lento = (pintarAvatar.lento ?? 0.033) * 0.97 + (performance.now() - t) / 1000 * 0.03; if (lento > 0.05 && !toma.grabadora) pintarAvatar.chico = true;
  const [a, b] = pintarAvatar.chico ? [720, 1280] : [1080, 1920]; const [w, h] = innerHeight >= innerWidth ? [a, b] : [b, a];
  avatar.pintar({ gestos: estado.gestos, ...postura }, w, h, dt); if (puntos?.gestos) estado.gestos = puntos.gestos;
}

// ------------------------------------------------------------------ medir: de frente y alrededor
const RAYAS = 48; const LADOS = 8;
const rayas = Array.from({ length: RAYAS }, (_, i) => { const a = i / RAYAS * 2 * Math.PI; const l = document.createElementNS("http://www.w3.org/2000/svg", "line"); l.setAttribute("x1", 88 * Math.cos(a)); l.setAttribute("y1", 88 * Math.sin(a)); l.setAttribute("x2", 96 * Math.cos(a)); l.setAttribute("y2", 96 * Math.sin(a)); $("aro").append(l); return l; });
let vistas = []; let anteriores = null; let desde = 0;
function empezarAMirar() { vistas = []; anteriores = null; desde = performance.now(); for (const l of rayas) l.classList.remove("es-hecha"); paso("mirar"); }
function pintarAro() { rayas.forEach((l, i) => l.classList.toggle("es-hecha", vistas.some((v) => v.lado >= 0 && Math.abs(((i / RAYAS * LADOS - v.lado) % LADOS + LADOS * 1.5) % LADOS - LADOS / 2) <= 0.5))); }

function mirar(puntos, w, h) {
  if (!puntos || !estado.pose) { anteriores = null; decir("Ponte delante de la cámara", "La cara entera, dentro del aro"); return; }
  const xs = puntos.map((p) => p[0]); const ys = puntos.map((p) => p[1]); const cara = Math.max(...ys) - Math.min(...ys);
  if (cara < h * 0.26) { decir("Acércate un poco"); return; }
  if (Math.min(...xs) < 2 || Math.max(...xs) > w - 2 || Math.min(...ys) < 2 || Math.max(...ys) > h - 2) { decir("Aléjate un poco"); return; }
  if (Math.max(...estado.luz) < 0.1 && performance.now() - desde < 4000) decir("Busca un poco más de luz");
  luzDe(k.canvas, muestra).forEach((x, i) => { estado.luz[i] = x; });
  const mueve = anteriores ? Math.hypot(puntos[1][0] - anteriores[1][0], puntos[1][1] - anteriores[1][1]) / cara : 1; anteriores = puntos;
  const a = angulos(estado.pose.R); const [x, y] = [a.lado / 19, a.arriba / 12]; const cuanto = Math.hypot(x, y);
  const guardar = (lado) => { vistas.push({ lado, puntos: puntos.map(([p, q, z]) => [p, q, z]), foto: copiar(w, h) }); pintarAro(); navigator.vibrate?.(12); };
  if (!vistas.length) {
    if (cuanto < 0.55 && mueve < 0.012) guardar(-1); else decir("Mira de frente", "y quédate quieto un momento");
    return;
  }
  // En el espejo, mirar a su izquierda lleva la nariz a la izquierda de la pantalla.
  if (cuanto >= 1 && Math.abs(a.lado) < 48 && mueve < 0.03) {
    const lado = Math.round((Math.atan2(-y, -x) / (2 * Math.PI) + 1) * LADOS) % LADOS;
    if (!vistas.some((v) => v.lado === lado)) guardar(lado);
  }
  const hechos = vistas.length - 1; const tiene = (l) => vistas.some((v) => v.lado === l);
  if (hechos >= LADOS - 1 || (hechos >= 5 && (tiene(0) || tiene(1) || tiene(7)) && (tiene(4) || tiene(3) || tiene(5)) && performance.now() - desde > 14000)) { terminarDeMirar(w, h); return; }
  decir("Gira la cabeza en círculo", hechos ? `${hechos} de ${LADOS - 1}` : "despacio, como dibujándolo con la nariz");
}
function copiar(w, h) { const c = document.createElement("canvas"); c.width = w; c.height = h; c.getContext("2d").drawImage(k.canvas, 0, 0); return c; }

async function terminarDeMirar(w, h) {
  paso("midiendo"); decir("Midiendo tu cabeza…");
  navigator.vibrate?.([20, 60, 40]);
  try {
    const fotos = await Promise.all(vistas.map(async (v) => ({ puntos: v.puntos, foto: await createImageBitmap(v.foto) })));
    const r = await medidor.medir(fotos, w, h, (a) => { if (a.tipo === "avance") decir("Afinando", `${Math.round(a.hecho * 100)} %`); });
    vistas = [];
    if (!(r.error < 12)) throw new Error("no me cuadran las medidas");
    estado.medida = r; estado.f = r.f;
    recordar({ ...resumir(r), f: r.f, w, h });
    enlace?.decir({ tipo: "cabeza", ...resumir(r) });
    estrenar(); alEspejo();
  } catch (e) {
    vistas = []; decir("No me ha salido", `${e.message}. Vuelve a empezar con luz de frente.`);
    await new Promise((s) => setTimeout(s, 2600)); empezarAMirar();
  }
}

// ------------------------------------------------------------------ espejo
function estrenar() {
  const { forma, escala } = estado.medida;
  estado.quien = persona(estado.modelo, forma); estado.pose = null;
  estado.cabeza = preparar(estado.modelo, vertices(estado.modelo, forma, [], escala));
  espejo.ponerCabeza(estado.quien, escala); avatar.ponerCabeza(estado.cabeza, estado.quien, escala, estado.medida.color ?? null);
  if (estado.diseno) ponerse();
}
function alEspejo() {
  paso("espejo"); decir(""); $("mandos").hidden = $("modos").hidden = false; $("inicio").hidden = true; $("toma").hidden = !sabeGrabar();
  if (!estado.diseno) elegir(entenderDiseno({ que: "gafas" }), true);
}
/** Cambia lo que se lleva puesto. `propio`: lo eligió aquí, así que se cuenta al ordenador. */
function elegir(d, propio) {
  estado.diseno = d;
  if (propio) enlace?.decir({ tipo: "diseno", d });
  if (estado.cabeza) ponerse();
  pintarMandos();
}
async function ponerse() {
  const d = estado.diseno; let partes = [];
  if (d.doc) {
    try { partes = await vestir(estado.cabeza, d); } catch (e) { decir("No pude traer esa pieza", e.message); return; }
    if (estado.diseno !== d) return;
  } else if (d.que) { const p = hacer(estado.cabeza, d); if (p) partes = [{ geometria: geometria(p.malla()), acabado: colorDe(d.color) }]; }
  espejo.poner(partes); avatar.poner(partes.map(({ geometria: g, acabado }) => ({ geometria: g.clone(), acabado })));
}
function boton(texto, marca, al) { const b = document.createElement("button"); b.type = "button"; b.textContent = texto; for (const [q, v] of Object.entries(marca)) b.setAttribute(q, v); b.addEventListener("click", al); return b; }
const mismoEstilo = (d, p) => Object.entries({ ...DISENOS[d.que].base, ...p }).every(([q, v]) => d.p[q] === v);
function pintarMandos() {
  const d = estado.diseno; const deAvatar = estado.modo === "avatar";
  if (d.doc) { estado.doc = d.doc; estado.rev = d.rev; }
  const fichas = Object.entries(DISENOS).filter(([q]) => q !== "mano" || d.que === "mano").map(([q, x]) => boton(x.nombre, { role: "tab", "aria-selected": String(d.que === q) }, () => { if (estado.diseno.que !== q) elegir(entenderDiseno({ que: q }), true); }));
  if (deAvatar) fichas.unshift(boton("Nada", { role: "tab", "aria-selected": String(!d.que && !d.doc) }, () => elegir({ color: d.color }, false)));
  if (estado.doc) fichas.push(boton("Mi pieza", { role: "tab", "aria-selected": String(Boolean(d.doc)) }, () => elegir({ doc: estado.doc, rev: estado.rev, sitio: d.sitio ?? estado.sitio ?? "encima", color: d.color }, true)));
  $("disenos").replaceChildren(...fichas);
  if (d.sitio) estado.sitio = d.sitio;
  if (deAvatar) {
    $("estilos").replaceChildren(...PERSONAJES.map(([q, n]) => boton(n, { "aria-pressed": String(estado.personaje === q) }, () => { estado.personaje = q; avatar.elegir(q); pintarMandos(); })));
    $("colores").replaceChildren(...FONDOS.map((f) => { const b = boton("", { role: "radio", "aria-checked": String(estado.fondo === f), "aria-label": `Fondo: ${f.nombre}` }, () => { estado.fondo = f; avatar.fondo(f); pintarMandos(); }); b.style.setProperty("--c", f.color); return b; }));
    return;
  }
  $("estilos").replaceChildren(...(!d.que && !d.doc ? [] : d.doc
    ? SITIOS.map(([s, n]) => boton(n, { "aria-pressed": String(d.sitio === s) }, () => elegir({ ...estado.diseno, sitio: s }, true)))
    : DISENOS[d.que].estilos.map(([n, p]) => boton(n, { "aria-pressed": String(mismoEstilo(d, p)) }, () => elegir({ ...estado.diseno, p: { ...DISENOS[d.que].base, ...p } }, true)))));
  $("colores").replaceChildren(...COLORES.map((c) => { const b = boton("", { role: "radio", "aria-checked": String(d.color === c.id), "aria-label": c.nombre }, () => elegir({ ...estado.diseno, color: c.id }, true)); b.style.setProperty("--c", c.color); return b; }));
}

function cambiarModo(modo) {
  estado.modo = document.body.dataset.modo = modo; estado.centro = null; for (const b of $("modos").children) b.setAttribute("aria-selected", String(b.dataset.modo === modo));
  if (modo === "espejo" && !estado.diseno.que && !estado.diseno.doc) elegir(entenderDiseno({ que: "gafas" }), true); else pintarMandos();
}
for (const b of $("modos").children) b.addEventListener("click", () => cambiarModo(b.dataset.modo));

// ------------------------------------------------------------------ foto y vídeo
/** Lo que se ve, recortado para una historia (de pie) o para un vídeo (tumbado), y en espejo como en la pantalla. */
const toma = {
  que: "foto", lienzo: document.createElement("canvas"), grabadora: null, pintar: null,
  montar() {
    const c = this.lienzo; const de = estado.modo === "avatar" ? $("escena") : $("camara"); const dePie = innerHeight >= innerWidth; const [W, H] = dePie ? [9, 16] : [16, 9];
    const [x, y, w, h] = recorte(de.width, de.height, W, H); const alto = estado.modo === "avatar" ? h : Math.max(h, dePie ? 1280 : 720); const [cw, ch] = [Math.round(alto * W / H / 2) * 2, Math.round(alto / 2) * 2];
    if (c.width !== cw || c.height !== ch) { if (this.grabadora) { /* a mitad de una toma el tamaño no cambia */ } else { c.width = cw; c.height = ch; } }
    const q = c.getContext("2d"); q.setTransform(-1, 0, 0, 1, c.width, 0); if (estado.modo !== "avatar") q.drawImage($("camara"), x, y, w, h, 0, 0, c.width, c.height);
    const e = $("escena"); const [ex, ey] = [e.width / de.width, e.height / de.height]; q.drawImage(e, x * ex, y * ey, w * ex, h * ey, 0, 0, c.width, c.height);
  },
};
async function hacerFoto() {
  toma.montar(); const luz = document.createElement("div"); luz.className = "destello"; document.body.append(luz); setTimeout(() => luz.remove(), 500);
  const blob = await new Promise((s) => toma.lienzo.toBlob(s, "image/jpeg", 0.93)); await entregar(new File([blob], "a-tu-medida.jpg", { type: "image/jpeg" }));
}
async function empezarVideo() {
  const b = $("foto"); b.disabled = true; toma.montar();
  try { toma.grabadora = await grabar(toma.lienzo, estado.modo === "avatar" ? "avatar" : "a-tu-medida"); } catch (e) { decir("No pude grabar", e.message); return; } finally { b.disabled = false; }
  toma.pintar = () => toma.montar(); document.body.classList.add("es-grabando"); b.setAttribute("aria-label", "Parar"); navigator.vibrate?.(30);
  const marca = $("enlace"); toma.antes = [marca.textContent, marca.className]; const desde = performance.now(); marca.className = "es-rojo";
  const contar = () => { const s = Math.floor((performance.now() - desde) / 1000); marca.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}${toma.grabadora?.conVoz ? "" : " · sin voz"}`; }; contar(); toma.reloj = setInterval(contar, 250);
  toma.sinDormir = await navigator.wakeLock?.request("screen").catch(() => null);
}
async function pararVideo() {
  const g = toma.grabadora; if (!g || toma.parando) return; toma.parando = true; clearInterval(toma.reloj); void toma.sinDormir?.release();
  try { const f = await g.parar(); toma.fichero = f; } catch (e) { decir("No pude guardar el vídeo", e.message); }
  toma.grabadora = toma.pintar = null; toma.parando = false; document.body.classList.remove("es-grabando"); [$("enlace").textContent, $("enlace").className] = toma.antes; $("foto").setAttribute("aria-label", "Empezar a grabar");
  if (toma.fichero) { const f = toma.fichero; toma.fichero = null; await entregar(f); }
}
$("foto").addEventListener("click", () => void (toma.que === "foto" ? hacerFoto() : toma.grabadora ? pararVideo() : empezarVideo()));
for (const b of $("toma").children) b.addEventListener("click", () => { toma.que = document.body.dataset.toma = b.dataset.toma; for (const x of $("toma").children) x.setAttribute("aria-checked", String(x === b)); $("foto").setAttribute("aria-label", toma.que === "foto" ? "Hacer una foto" : "Empezar a grabar"); });

// ------------------------------------------------------------------ pedírselo al agente
const encargo = $("encargo"); let dejarDeMirar = null;
const verEncargo = (si) => { encargo.hidden = !si; $("mandos").hidden = si; if (si) $("encargo-texto").focus(); };
$("pedir").addEventListener("click", () => verEncargo(true)); $("encargo-no").addEventListener("click", () => verEncargo(false));
encargo.addEventListener("submit", async (e) => {
  e.preventDefault(); const t = $("encargo-texto"); const texto = t.value.trim(); if (!texto) { t.focus(); return; }
  const contar = (dice) => { $("encargo-dice").textContent = dice; }; dejarDeMirar?.(); contar(ESPERA_DEL_AGENTE);
  try { dejarDeMirar = await pedirAlAgente({ texto, sobre: "cabeza", documento: estado.diseno?.doc ?? null }, (r) => { contar(r.dice); if (r.hecho) { t.value = ""; verEncargo(false); decir("", r.dice); encargo.dicho = r.dice; setTimeout(() => { encargo.dicho = null; }, 6000); } else if (!encargo.hidden && r.dice !== ESPERA_DEL_AGENTE) setTimeout(() => verEncargo(false), 1600); }); }
  catch (error) { contar(`No pude dejar el encargo: ${error.message}`); }
});

// ------------------------------------------------------------------ afinar con una tarjeta
const tarjeta = { quieta: false, a: 0, b: 0, y: 0, pose: null };
/** De píxeles de la cámara a la pantalla (en espejo y recortada para llenarla), y al revés. */
function marco() { const [w, h] = [k.canvas.width, k.canvas.height]; const e = Math.max(innerWidth / w, innerHeight / h); const [ox, oy] = [(innerWidth - w * e) / 2, (innerHeight - h * e) / 2]; return { aPantalla: (x) => innerWidth - (ox + x * e), aCamara: (X) => (innerWidth - X - ox) / e, yAPantalla: (y) => oy + y * e }; }
function abrirTarjeta() {
  tarjeta.quieta = false; $("mandos").hidden = true; $("tarjeta").hidden = false; $("topes").hidden = $("lupa").hidden = true;
  $("tarjeta-si").textContent = "Ya"; $("tarjeta-dice").textContent = "Apoya una tarjeta de banco en la frente, tumbada y centrada, y pulsa «Ya».";
  paso("tarjeta"); decir(""); espejo.puesto.visible = false;
}
function cerrarTarjeta() { tarjeta.quieta = false; espejo.puesto.visible = true; $("tarjeta").hidden = true; $("mandos").hidden = false; paso("espejo"); }
function pintarTopes(cual = null) {
  const m = marco(); $("tope-a").style.left = `${m.aPantalla(tarjeta.a)}px`; $("tope-b").style.left = `${m.aPantalla(tarjeta.b)}px`;
  $("lupa").hidden = !cual;
  if (cual) { const l = $("lupa").getContext("2d"); l.save(); l.translate(240, 0); l.scale(-1, 1); l.drawImage(k.canvas, tarjeta[cual] - 30, tarjeta.y - 15, 60, 30, 0, 0, 240, 120); l.restore(); l.fillStyle = "#e0632c"; l.fillRect(119, 0, 2, 120); }
}
for (const cual of ["a", "b"]) {
  const t = $(`tope-${cual}`);
  t.addEventListener("pointerdown", (e) => { t.setPointerCapture(e.pointerId); const { aCamara, aPantalla } = marco(); const salto = aPantalla(tarjeta[cual]) - e.clientX; const mover = (x) => { tarjeta[cual] = aCamara(x.clientX + salto); pintarTopes(cual); }; mover(e); t.onpointermove = mover; t.onpointerup = t.onpointercancel = () => { t.onpointermove = null; pintarTopes(); }; });
}
$("mas").addEventListener("click", abrirTarjeta);
$("tarjeta-no").addEventListener("click", cerrarTarjeta);
$("tarjeta-si").addEventListener("click", () => {
  const s = estado.modelo.sitios.frente * 3; const frente = [0, 1, 2].map((i) => estado.quien.base[s + i]);
  if (!tarjeta.quieta) {
    if (!estado.pose) { $("tarjeta-dice").textContent = "No te veo la cara: que la tarjeta no tape los ojos."; return; }
    const p = estado.pose; const [X, Y, Z] = [0, 1, 2].map((i) => p.R[i * 3] * frente[0] + p.R[i * 3 + 1] * frente[1] + p.R[i * 3 + 2] * frente[2] + p.t[i]);
    const [u, v] = [k.canvas.width / 2 - estado.f * X / Z, k.canvas.height / 2 + estado.f * Y / Z]; const medio = 42.8 / estado.medida.escala * estado.f / -Z;
    Object.assign(tarjeta, { quieta: true, pose: p, a: u + medio, b: u - medio, y: v });
    $("topes").hidden = false; pintarTopes(); $("tarjeta-si").textContent = "Así mide";
    $("tarjeta-dice").textContent = "Lleva cada raya a un borde de la tarjeta.";
    return;
  }
  const r = escalaTarjeta([tarjeta.b, tarjeta.y], [tarjeta.a, tarjeta.y], tarjeta.pose, estado.f, frente);
  if (r.escala < 0.8 || r.escala > 1.25) { $("tarjeta-dice").textContent = "Eso no cuadra con una cabeza: revisa que las rayas estén en los bordes."; return; }
  Object.assign(estado.medida, r); recordar({ ...recordada(), ...resumir(estado.medida) });
  enlace?.decir({ tipo: "cabeza", ...resumir(estado.medida) });
  cerrarTarjeta(); estrenar();
});

// ------------------------------------------------------------------ arranque
const guardada = recordada();
if (guardada?.f && entenderCabeza(guardada)) $("repetir-antes").hidden = false;
async function arrancar(usarGuardada, sinMedir = false) {
  const b = $(sinMedir ? "sin-medir" : usarGuardada ? "repetir-antes" : "empezar"); const texto = b.textContent; b.disabled = true; b.textContent = "Preparando…";
  try {
    await abrirCamara();
    if (!estado.modelo) {
      [lector, estado.modelo] = await Promise.all([abrirLector({ video: true }), fetch("/static/vendor/cara/cabeza.bin?v=20261208").then((r) => r.arrayBuffer()).then(leerModelo)]);
      estado.media = persona(estado.modelo, []); espejo = new Espejo($("escena")); avatar = new Avatar(espejo.renderer);
      medidor = abrirMedidor();
    }
    $("inicio").hidden = true;
    const c = usarGuardada && entenderCabeza(guardada, estado.modelo.n);
    if (sinMedir) {
      // Una cabeza corriente basta para mover un avatar; nada de esto se guarda ni se manda.
      estado.medida = { forma: [], escala: 1, sd: 0.05, error: 0, fina: false, color: null }; estado.f = Math.max(video.videoWidth, video.videoHeight) * 0.86;
      estrenar(); cadaCuadro(); alEspejo(); cambiarModo("avatar"); elegir({ color: "brasa" }, false);
    } else if (c) {
      // El foco se midió con otro tamaño de imagen si se giró el teléfono: va con el lado mayor.
      estado.medida = c; estado.f = guardada.f * Math.max(video.videoWidth, video.videoHeight) / Math.max(guardada.w, guardada.h);
      enlace?.decir({ tipo: "cabeza", ...resumir(c) }); estrenar(); cadaCuadro(); alEspejo();
    } else { cadaCuadro(); empezarAMirar(); }
  } catch (e) { b.disabled = false; b.textContent = texto; decir("", e.message); paso("inicio"); $("inicio").querySelector("p").textContent = e.message; }
}
$("empezar").addEventListener("click", () => arrancar(false));
$("repetir-antes").addEventListener("click", () => arrancar(true));
$("sin-medir").addEventListener("click", () => arrancar(false, true));
document.addEventListener("visibilitychange", () => { if (document.hidden) { marcha = false; void pararVideo(); } else if (estado.modelo && video.srcObject && !marcha) { video.play().catch(() => {}); cadaCuadro(); } });
