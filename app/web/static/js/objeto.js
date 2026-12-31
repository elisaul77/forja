// Forja — «Traer algo real» (ADR 0054): rodea un objeto con la cámara, saca su forma a tamaño real y se la
// da a Forja; tu agente le diseña algo y se ve puesto sobre el de verdad. La imagen no sale de esta página.
import { ESPERA_DEL_AGENTE, pedirAlAgente } from "./encargo.js?v=20261208";
import { colorear, esculpir, primerToque, LADO } from "./escaner-core.js?v=20261208";
import { entregar, grabar, sabeGrabar } from "./grabar.js?v=20261208";
import { calibrar, desdeDonde, situar } from "./marcas-core.js?v=20261208";
import { abrirCamaraTrasera, abrirTijeras, Album, Ojo, recorrer } from "./objeto-fotos.js?v=20261208";
import { Mesa, SITIOS, sitioDe } from "./objeto-escena.js?v=20261208";
import { acabadoDe, traerPieza } from "./pieza-puesta.js?v=20261208";
import { aSTL } from "./volumen-core.js?v=20261208";

const $ = (id) => document.getElementById(id);
const paso = (p) => { document.body.dataset.paso = p; };
const decir = (texto, detalle = "") => { const g = $("guia"); if (g.dataset.t === texto + detalle) return; g.dataset.t = texto + detalle; g.replaceChildren(texto); if (detalle) { const s = document.createElement("small"); s.textContent = detalle; g.append(s); } };
const pausa = (ms) => new Promise((s) => setTimeout(s, ms));
const video = $("video"); const k = $("camara").getContext("2d"); const album = new Album(); const ojo = new Ojo(960);
const estado = { cam: null, pose: null, modo: "vuelta", objeto: null, pieza: null, rev: null, tam: null, sala: new URLSearchParams(location.search).get("e") };
document.body.dataset.modo = "vuelta"; let mesa = null; let tijeras = null; let marcha = false;
const IDEAS = [["Un soporte", "Un soporte para que se vea bien en una estantería"], ["Una base", "Una base con su nombre delante"], ["Colgarlo", "Un colgador de pared del que se pueda quitar"], ["Una caja", "Una caja a su medida, con tapa"], ["Un sombrero", "Un sombrero de copa que se le ponga y se le quite"]];

// ------------------------------------------------------------------ ver por la cámara
/** Foco de partida, en píxeles: el de un teléfono corriente. Se afina con las primeras fotos. */
const focoDe = (w, h) => (estado.cam ? estado.cam.f * Math.max(w, h) : 0.76 * Math.max(w, h));
const camaraDe = (w, h) => ({ f: focoDe(w, h), cx: 0, cy: 0, k1: estado.cam?.k1 ?? 0 });

function cadaCuadro() {
  if (marcha) return; marcha = true;
  const uno = () => { if (!marcha) return; try { cuadro(); } catch (e) { console.error(e); } if (video.requestVideoFrameCallback && video.srcObject && enCamara()) { let ya = false; const sigue = () => { if (!ya) { ya = true; uno(); } }; video.requestVideoFrameCallback(sigue); setTimeout(sigue, 250); } else requestAnimationFrame(uno); };
  requestAnimationFrame(uno);
}
const enCamara = () => document.body.dataset.paso === "mirar" || (document.body.dataset.paso === "resultado" && estado.modo === "mesa");
function tamanoDePantalla() { const d = Math.min(2, devicePixelRatio); return [Math.round(innerWidth * d), Math.round(innerHeight * d)]; }

function cuadro() {
  if (!enCamara()) { if (document.body.dataset.paso !== "inicio") mesa?.enVueltas(...tamanoDePantalla(), document.body.dataset.paso === "esculpir" ? 0.03 : 0.17); return; }
  const [w, h] = [video.videoWidth, video.videoHeight]; if (!w) return;
  if (k.canvas.width !== w || k.canvas.height !== h) { k.canvas.width = w; k.canvas.height = h; }
  k.drawImage(video, 0, 0); const { marcas, nitidez } = ojo.mirar(k.canvas, w, h); const cam = camaraDe(w, h); const p = situar(marcas, cam, 3, estado.cam ? w / 320 : w / 60); const antes = estado.pose;
  // Quieto, se suaviza; en movimiento, se sigue sin retraso. Un parpadeo no quita la pieza de la mesa.
  if (p) { const d = antes ? Math.hypot(...p.t.map((x, i) => x - antes.t[i])) + 200 * Math.hypot(...p.R.map((x, i) => x - antes.R[i])) : 99; estado.pose = { ...(antes && d < 6 ? mezclar(antes, p, Math.min(1, 0.25 + d / 6)) : p), mueve: d, visto: performance.now() }; }
  else if (antes && performance.now() - antes.visto > 350) estado.pose = null;
  if (document.body.dataset.paso === "mirar") mirar(p, marcas, nitidez, w, h); else { mesa.enMesa(estado.pose, cam.f, w, h); if (!estado.pose) decir("Enfoca la hoja con el objeto encima"); else decir(""); }
  toma.pintar?.();
}
function mezclar(a, b, q) {
  const R = a.R.map((x, i) => x + (b.R[i] - x) * q); const f = (i) => R.slice(i * 3, i * 3 + 3); const n = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); }; const x = n(f(0)); let y = f(1); const d = x.reduce((s, c, i) => s + c * y[i], 0); y = n(y.map((c, i) => c - d * x[i]));
  return { ...b, R: [...x, ...y, x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]], t: a.t.map((c, i) => c + (b.t[i] - c) * q) };
}

// ------------------------------------------------------------------ rodearlo
let vistos = new Map(); let nitidezBuena = 0; let guardando = false;
function empezarAMirar() { album.vaciar(); vistos = new Map(); nitidezBuena = 0; estado.pose = null; mesa.reiniciarCupula(); $("inicio").hidden = true; $("mirando").hidden = false; $("basta").hidden = true; $("enlace").textContent = ""; paso("mirar"); }
const cuantos = (f) => [...vistos.keys()].filter((i) => SITIOS[i].fila === f).length;

function mirar(p, marcas, nitidez, w, h) {
  const d = p && desdeDonde(p); const aqui = d ? sitioDe(d) : -1; mesa.enMesa(estado.pose, focoDe(w, h), w, h, aqui);
  if (!p) { decir("Enfoca la hoja con el objeto en el centro", marcas.length ? "Que se vean más marcas" : ""); return; }
  nitidezBuena = Math.max(nitidezBuena * 0.999, nitidez); const radio = focoDe(w, h) * 78 / d.distancia; const [cx, cy] = [focoDe(w, h) * p.t[0] / p.t[2], focoDe(w, h) * p.t[1] / p.t[2]];
  const [n, bajas] = [vistos.size, cuantos(0)]; $("basta").hidden = !(n >= 14 && bajas >= 6 && n - bajas >= 5); $("enlace").textContent = `${n} de ${SITIOS.length}`;
  if (aqui < 0) { decir("Sube un poco el teléfono", "Casi a ras de la mesa, pero viendo las marcas"); return; }
  if (Math.abs(cx) + radio > w * 0.56 || Math.abs(cy) + radio * 0.8 > h * 0.6) { decir(radio > Math.min(w, h) * 0.5 ? "Aléjate un poco" : "Deja el objeto en el centro"); return; }
  if (radio < Math.min(w, h) * 0.13) { decir("Acércate un poco"); return; }
  if (!vistos.has(aqui) && !guardando) {
    if (estado.pose.mueve < 14 && nitidez > nitidezBuena * 0.55) { guardar(aqui, w, h); return; }
    decir("Más despacio", "Se mueve la imagen"); return;
  }
  if (n >= SITIOS.length - 1) { void terminar(); return; }
  // Lo que falta, fila a fila: la más baja es la que da la altura.
  const fila = [0, 1, 2].find((f) => cuantos(f) < SITIOS.filter((s) => s.fila === f).length); const aLaAltura = SITIOS[aqui].fila;
  decir(fila === aLaAltura || fila === undefined ? "Rodéalo despacio" : fila < aLaAltura ? "Baja el teléfono, casi a ras de la mesa" : "Sube el teléfono y mira desde arriba", n ? "Cada losa que tocas desaparece" : "O gira la hoja, sin mover el objeto de encima");
}
async function guardar(sitio, w, h) {
  guardando = true; vistos.set(sitio, true); mesa.romper(sitio); navigator.vibrate?.(12);
  try { const c = document.createElement("canvas"); c.width = w; c.height = h; c.getContext("2d").drawImage(k.canvas, 0, 0); await album.guardar(c, w, h, { sitio }); c.width = 0; } catch (e) { vistos.delete(sitio); console.error(e); } finally { guardando = false; }
}
$("basta").addEventListener("click", () => void terminar());
$("dejarlo").addEventListener("click", () => { $("mirando").hidden = true; $("inicio").hidden = false; decir(""); paso("inicio"); });

/** De un vídeo o unas fotos: de cada sitio de la cúpula, la más nítida. */
async function deFicheros(ficheros) {
  album.vaciar(); mesa.ponerObjeto(null); mesa.ponerPieza([]); paso("esculpir"); $("inicio").hidden = true; decir("Mirando lo que grabaste…"); const grande = new Ojo(1280); const mejor = new Map(); let sueltas = 0; let con = 0;
  await recorrer(ficheros, async (img, w, h) => {
    const { marcas, nitidez } = grande.mirar(img, w, h); const p = situar(marcas, camaraDe(w, h), 3, Math.max(w, h) / 40); if (!p) return; con++;
    const s = sitioDe(desdeDonde(p)); const clave = ficheros.length > 1 && s < 0 ? `x${sueltas++}` : s; if (clave === -1) return; const antes = mejor.get(clave); if (antes && antes.nitidez >= nitidez * 0.97) return;
    if (antes) album.fotos.splice(album.fotos.indexOf(antes), 1); mejor.set(clave, await album.guardar(img, w, h, { nitidez, sitio: s }));
  }, (q) => decir("Mirando lo que grabaste…", `${Math.round(q * 100)} %`));
  if (album.fotos.length < 6) throw new Error(con ? `Solo lo veo desde ${album.fotos.length} sitios. Hace falta rodearlo entero, y una vuelta casi a ras de la mesa.` : "No encuentro la hoja de medir en lo que grabaste. Tiene que verse alrededor del objeto.");
  await sacarForma();
}

// ------------------------------------------------------------------ sacar la forma
async function terminar() { if (document.body.dataset.paso !== "mirar") return; $("mirando").hidden = true; mesa.ponerObjeto(null); mesa.ponerPieza([]); paso("esculpir"); navigator.vibrate?.([20, 60, 40]); while (guardando) await pausa(50); try { await sacarForma(); } catch (e) { fallo(e); } }
function fallo(e) { console.error(e); album.vaciar(); decir(""); $("inicio").hidden = false; $("nota").textContent = e.message; $("nota").classList.add("es-aviso"); paso("inicio"); $("empezar").disabled = $("elegir").disabled = false; }

async function sacarForma() {
  const sinDormir = await navigator.wakeLock?.request("screen").catch(() => null);
  try {
    decir("Midiendo dónde estaba la cámara…"); await pausa(30); const fino = new Ojo(1920); const vistas = [];
    for (let i = 0; i < album.fotos.length; i++) { const f = album.fotos[i]; vistas.push(fino.mirar(await album.abrir(i), f.w, f.h).marcas); await pausa(0); }
    const mayor = Math.max(album.fotos[0].w, album.fotos[0].h); const { cam, poses } = calibrar(vistas, { f: focoDe(mayor, mayor), cx: 0, cy: 0, k1: 0 }); estado.cam = { f: cam.f / mayor, k1: cam.k1 };
    const indices = []; const fotos = []; poses.forEach((p, i) => { if (p) { indices.push(i); fotos.push({ cam, R: p.R, t: p.t, papel: vistas[i].map((m) => [0, 1].map((e) => m.p.reduce((s, q) => s + q[e], 0) / 4)) }); } });
    if (fotos.length < 6) throw new Error("No me cuadran las marcas de la hoja. Revisa que esté plana y que la raya mida 100 mm.");
    tijeras ??= await abrirTijeras();
    const r = await esculpir(fotos, {
      toque: async (i, rec) => { await album.recortar(indices[i], rec); return primerToque(album.pixeles(), LADO, fotos[i].cam, fotos[i], rec); },
      mascara: async (i, rec, puntos) => tijeras.cortar(await album.recortar(indices[i], rec), puntos),
      avisar: (q) => decir("Sacando su forma…", `${Math.round(q * 100)} %`), alVer: (m) => mesa.ponerObjeto(m),
    });
    if (!r) throw new Error("No distingo el objeto. Prueba con más luz y con el objeto centrado en el círculo.");
    decir("Dándole color…"); await pausa(20); const colores = await colorear(r.malla, r.buenas, async (s) => { await album.recortar(indices[s.i], { x0: s.x0, y0: s.y0, lado: s.lado }); return album.pixeles(); }); mesa.ponerObjeto(r.malla, colores);
    decir("Llevándolo a Forja…"); estado.malla = r.malla; estado.objeto = await subir(r.malla); const { min, max } = mesa.caja; estado.tam = [max.x - min.x, max.y - min.y, max.z - min.z]; album.vaciar(); guardarUltimo(); alResultado();
  } finally { void sinDormir?.release(); }
}
/** Para volver a él si se cierra la página: qué objeto era y cómo mira esta cámara. */
function guardarUltimo() { try { localStorage.setItem("forja-objeto", JSON.stringify({ id: estado.objeto, cam: estado.cam })); } catch { /* sin memoria no se ofrece */ } }
function ultimo() { try { const u = JSON.parse(localStorage.getItem("forja-objeto")); return /^[A-Za-z0-9_-]{1,128}$/.test(u?.id) ? u : null; } catch { return null; } }
async function seguirCon({ id, cam = null }) {
  const { partes } = await traerPieza(id, "objeto"); preparar(); const v = []; const t = []; const ya = new Map();
  for (const { geometria } of partes) { const p = (geometria.index ? geometria.toNonIndexed() : geometria).getAttribute("position"); for (let i = 0; i < p.count; i++) { const q = [p.getX(i), p.getY(i), p.getZ(i)]; const c = q.join(); let o = ya.get(c); if (o === undefined) { o = v.length / 3; ya.set(c, o); v.push(...q); } t.push(o); } }
  mesa.ponerObjeto({ v: Float32Array.from(v), t: Uint32Array.from(t) }); const { min, max } = mesa.caja; Object.assign(estado, { objeto: id, pieza: null, tam: [max.x - min.x, max.y - min.y, max.z - min.z], cam: Number.isFinite(cam?.f) ? cam : null }); $("inicio").hidden = true; alResultado();
}
async function subir(malla) {
  const ahora = new Date(); const nombre = `Objeto ${ahora.toLocaleDateString("es", { day: "2-digit", month: "2-digit" }).replace("/", "-")} ${ahora.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" }).replace(":", ".")}.stl`; const d = new FormData(); d.append("file", new File([aSTL(malla, nombre)], nombre, { type: "model/stl" }));
  const r = await fetch("/documentos", { method: "POST", body: d }); if (!r.ok) throw new Error((await r.json().catch(() => null))?.detail ?? `Forja respondió ${r.status}`); const { id } = await r.json();
  await fetch("/agente/objeto", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ documento_id: id }) }).catch(() => {}); return id;
}

// ------------------------------------------------------------------ el resultado
function alResultado() {
  paso("resultado"); decir(""); $("resultado").hidden = $("modos").hidden = false; $("modos").hidden = !navigator.mediaDevices?.getUserMedia; $("enlace").textContent = "En Forja"; $("enlace").className = "es-vivo"; $("encargo-dice").textContent = ""; $("toma").hidden = !sabeGrabar(); verModo("vuelta"); medidas();
}
const cm = (x) => (Math.round(x) / 10).toLocaleString("es", { minimumFractionDigits: 1 });
function medidas() { const [a, b, c] = estado.tam; $("mide").textContent = `${cm(a)} × ${cm(b)} × ${cm(c)} cm`; }
function verModo(m) { estado.modo = document.body.dataset.modo = m; for (const b of $("modos").children) b.setAttribute("aria-selected", String(b.dataset.modo === m)); $("fila-mesa").hidden = m !== "mesa"; if (m === "vuelta") decir(""); }
for (const b of $("modos").children) b.addEventListener("click", async () => {
  if (b.dataset.modo === "mesa" && !video.srcObject) { try { await abrirCamaraTrasera(video); } catch (e) { $("encargo-dice").textContent = e.message; return; } }
  verModo(b.dataset.modo);
});
$("ideas").append(...IDEAS.map(([n, texto]) => { const b = document.createElement("button"); b.type = "button"; b.textContent = n; b.addEventListener("click", () => { $("encargo-texto").value = texto; $("encargo-texto").focus(); }); return b; }));
$("encargo-texto").addEventListener("focus", () => document.body.classList.add("es-escribiendo")); $("encargo-texto").addEventListener("blur", () => document.body.classList.remove("es-escribiendo"));

let dejarDeMirar = null;
$("encargo").addEventListener("submit", async (e) => {
  e.preventDefault(); const t = $("encargo-texto"); const texto = t.value.trim(); if (!texto) { t.focus(); return; } t.blur(); const contar = (x) => { $("encargo-dice").textContent = x; }; dejarDeMirar?.(); contar(ESPERA_DEL_AGENTE);
  // Si ya le hizo algo, se le pide sobre eso: el objeto va dicho en el texto del encargo por el servidor.
  try { dejarDeMirar = await pedirAlAgente({ texto, sobre: "objeto", documento: estado.objeto, pieza: estado.pieza }, (r) => { contar(r.dice); if (r.hecho) { t.value = ""; if (r.documento && r.documento !== estado.objeto) void ponerse(r.documento); } }); } catch (error) { contar(`No pude dejar el encargo: ${error.message}`); }
});
$("otra").addEventListener("click", () => { dejarDeMirar?.(); estado.pieza = estado.objeto = null; $("resultado").hidden = $("modos").hidden = true; $("enlace").textContent = ""; $("enlace").className = ""; $("inicio").hidden = false; $("empezar").disabled = $("elegir").disabled = false; mesa.ponerObjeto(null); mesa.ponerPieza([]); paso("inicio"); });

/** Trae lo diseñado y lo pone en su sitio, junto al objeto. */
async function ponerse(doc, rev = "") {
  estado.pieza = doc; try { const { partes } = await traerPieza(doc, rev); if (estado.pieza !== doc) return; mesa.ponerPieza(partes.map((p) => ({ geometria: p.geometria.clone(), acabado: acabadoDe(p.material, "brasa") }))); navigator.vibrate?.(20); } catch (e) { $("encargo-dice").textContent = `No pude traer la pieza: ${e.message}`; }
}
// Lo que el agente enseña, y cada cambio que le hace, llega solo.
const directo = new EventSource("/eventos"); let senal = null;
directo.addEventListener("senal_agente", async () => { if (!estado.objeto) return; try { const s = await (await fetch("/agente/senal", { cache: "no-store" })).json(); if (s.n && s.n !== senal && s.probar === "objeto" && s.objeto_id === estado.objeto) { senal = s.n; if (s.mensaje) $("encargo-dice").textContent = s.mensaje; await ponerse(s.documento_id, s.n); } } catch { /* ya llegará la siguiente */ } });
directo.addEventListener("documento_actualizado", (e) => { try { const d = JSON.parse(e.data); if (d.id === estado.pieza) void ponerse(d.id, d.revision ?? String(Date.now())); } catch { /* un aviso roto no estropea nada */ } });

// ------------------------------------------------------------------ foto y vídeo
const toma = { que: "foto", lienzo: document.createElement("canvas"), grabadora: null, pintar: null, montar() { const c = this.lienzo; const de = k.canvas; if (!this.grabadora) { c.width = de.width; c.height = de.height; } const q = c.getContext("2d"); q.drawImage(de, 0, 0, c.width, c.height); q.drawImage($("escena"), 0, 0, c.width, c.height); } };
async function empezarVideo() { toma.montar(); try { toma.grabadora = await grabar(toma.lienzo, "en-mi-mesa"); } catch (e) { $("encargo-dice").textContent = `No pude grabar: ${e.message}`; return; } toma.pintar = () => toma.montar(); document.body.classList.add("es-grabando"); $("enlace").className = "es-rojo"; const desde = performance.now(); toma.reloj = setInterval(() => { const s = Math.floor((performance.now() - desde) / 1000); $("enlace").textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; }, 250); }
async function pararVideo() { const g = toma.grabadora; if (!g) return; clearInterval(toma.reloj); toma.pintar = null; const f = await g.parar().catch(() => null); toma.grabadora = null; document.body.classList.remove("es-grabando"); $("enlace").textContent = "En Forja"; $("enlace").className = "es-vivo"; if (f) await entregar(f); }
$("foto").addEventListener("click", async () => { if (toma.que === "video") { void (toma.grabadora ? pararVideo() : empezarVideo()); return; } toma.montar(); const luz = document.createElement("div"); luz.className = "destello"; document.body.append(luz); setTimeout(() => luz.remove(), 500); const b = await new Promise((s) => toma.lienzo.toBlob(s, "image/jpeg", 0.93)); await entregar(new File([b], "en-mi-mesa.jpg", { type: "image/jpeg" })); });
for (const b of $("toma").children) b.addEventListener("click", () => { toma.que = document.body.dataset.toma = b.dataset.toma; for (const x of $("toma").children) x.setAttribute("aria-checked", String(x === b)); });

// ------------------------------------------------------------------ arranque
const pedido = new URLSearchParams(location.search).get("doc");
if (pedido && /^[A-Za-z0-9_-]{1,128}$/.test(pedido)) void seguirCon({ id: pedido, cam: ultimo()?.cam }).catch(fallo);
else if (ultimo()) { $("seguir").hidden = false; $("seguir").addEventListener("click", () => void seguirCon(ultimo()).catch(fallo)); }
function preparar() { mesa ??= new Mesa($("escena")); cadaCuadro(); }
$("hoja").addEventListener("click", () => window.open("/static/hoja-medir.html", "_blank", "noopener"));
$("empezar").addEventListener("click", async () => {
  const b = $("empezar"); const antes = b.textContent; b.disabled = true; b.textContent = "Preparando…";
  try { if (!video.srcObject) await abrirCamaraTrasera(video); preparar(); empezarAMirar(); void abrirTijeras().then((t) => { tijeras ??= t; }).catch(() => {}); } catch (e) { $("nota").textContent = e.message; $("nota").classList.add("es-aviso"); } finally { b.disabled = false; b.textContent = antes; }
});
$("elegir").addEventListener("click", () => $("ficheros").click());
$("ficheros").addEventListener("change", async () => { const l = [...$("ficheros").files]; $("ficheros").value = ""; if (!l.length) return; try { preparar(); await deFicheros(l); } catch (e) { fallo(e); } });
document.addEventListener("visibilitychange", () => { if (document.hidden) { marcha = false; void pararVideo(); } else if (mesa) { if (video.srcObject) video.play().catch(() => {}); cadaCuadro(); } });
