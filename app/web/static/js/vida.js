// Forja — dar vida a un conjunto (ADR 0051): Forja mira cómo encajan las piezas, encuentra sola los
// ejes y las rótulas, y el conjunto se mueve por contacto: se coge con el ratón, se le pone un motor
// o se cuelga. El mundo corre en `vida-worker.js`; aquí está la mano y lo que se ve.
import { asomo } from "./en-mano-core.js?v=20261208";
import * as THREE from "three";
import { movimientoReducido } from "./taller.js?v=20261208";
import { abrirEscenario } from "./escenario.js?v=20261208";
import { calcularEncuadre } from "./viewer-geometria.js?v=20261208";
import { suave } from "./vitrina-core.js?v=20261208";
import { obtenerMovimiento } from "./api.js?v=20261208";
import { piezasVisibles } from "./impresion.js?v=20261208";
import { nombreHumano } from "./mover-core.js?v=20261208";
import { cssVarColor } from "./viewer.js?v=20261208";
import { ejeEnPose } from "./assembly-motion.js?v=20261208";
import { Destellos, Ejes, Ruido, carcasas, colocar, crearCristal, crearPartes, estirar, tonoDe } from "./vida-escena.js?v=20261208";

const MAX_TRIANGULOS = 2_500_000;
const PAPEL = {
  fija: "Se queda quieta: todo se mueve respecto a ella", unida: "Va unida a otra. Tira de ella y se suelta", gira: "Gira en su eje", articulada: "Une dos ejes", motor: "La mueve el motor",
  desliza: "Se desliza", bascula: "Bascula en su rótula", suelta: "Está suelta", resorte: "Resorte",
};
const RPM = 2 * Math.PI / 60;

/** Las articulaciones que el documento ya tenía, vistas desde la pose que enseña el visor. */
function articulacionesDe(entrada) {
  const e = entrada.ensamble?.data;
  if (!e?.articulaciones?.length || e.obsoleto) return [];
  return e.articulaciones.map((j) => {
    const { origen, eje } = j.tipo === "fijo" ? { origen: [0, 0, 0], eje: [0, 0, 1] } : ejeEnPose(e, j, e.valores);
    const ahora = e.valores[j.id] ?? 0; const k = j.tipo === "giro" ? Math.PI / 180 : 1;
    return { padre: j.padre, hijo: j.hijo, tipo: j.tipo, origen, eje, limites: j.limites?.map((l) => (l - ahora) * k) };
  });
}

/** `encargar(texto)`: pedírselo al agente, si se puede. */
export function darVida(entrada, { avisar, encargar = null } = {}) {
  const { viewer, contenedor } = entrada;
  if (!viewer.mesh) return;
  const piezas = piezasVisibles(viewer);
  if (!piezas.length) { avisar?.("Muestra al menos una pieza para darle vida."); return; }
  if (piezas.reduce((s, p) => s + p.pos.length / 9, 0) > MAX_TRIANGULOS) { avisar?.("El conjunto tiene demasiados triángulos para moverlo. Oculta algunas piezas."); return; }
  const escenario = abrirEscenario(entrada, { etiqueta: "Dar vida", clase: "fj-impresion fj-prueba fj-vida", alCerrar: soltarTodo, alTecla: atajo });
  if (!escenario) return;
  const { taller, scene, camera, controls } = viewer; const lienzo = viewer.renderer.domElement;
  const token = (t, r) => cssVarColor(t, r);
  const quieto = movimientoReducido();

  // ---------------- Estado ----------------
  let vivo = true;
  let lista = null;            // lo que mandó el mundo al montarse
  let mallas = [];
  let est = null;              // papeles, ejes, motores…
  let ultimo = null;           // último cuadro del mundo
  let pendiente = false;       // hay un cuadro pedido
  let acumulado = 0;
  let mano = null;             // { id, pieza, plano, hasta, desde, movida }
  let guion = null;            // la demostración: { t, … }
  let encima = -1;
  let elegida = -1;
  let senaladas = null;        // { piezas, t } de un aviso
  let lento = false;
  let revelar = -1;            // reloj de la luz de los ejes
  let rpm = 30;
  let atasco = null;
  let cristales = true; let cubren = [];
  let plan = null; let despliegue = 0; // cómo se abre el conjunto y por dónde va
  let girada = false; let movido = -Infinity;
  const grupo = new THREE.Group(); scene.add(grupo);
  const ejes = new Ejes(token("--fj-accent", "#f0772b")); grupo.add(ejes.grupo);
  const destellos = new Destellos(viewer.renderer.getPixelRatio()); grupo.add(destellos.puntos);
  const ruido = new Ruido();
  const previas = piezas.map((p) => { const m = new THREE.Mesh(p.geometria, new THREE.MeshStandardMaterial({ color: p.color ?? tonoDe("fija"), metalness: 0.32, roughness: 0.46 })); m.castShadow = m.receiveShadow = true; grupo.add(m); return m; });
  const mundo = new Worker(new URL("./vida-worker.js?v=20261208", import.meta.url), { type: "module" });
  mundo.addEventListener("message", ({ data }) => { if (vivo) alRecibir[data.tipo]?.(data); });
  mundo.addEventListener("error", (e) => { console.error("vida:", e.message); decir("No se pudo mover este conjunto.", true); });
  const pedir = (tipo, d = {}, llevar = []) => mundo.postMessage({ tipo, ...d }, llevar);

  // ---------------- Mandos ----------------
  const crear = (tag, clase, texto) => { const n = document.createElement(tag); if (clase) n.className = clase; if (texto !== undefined) n.textContent = texto; return n; };
  const pie = crear("div", "fj-impresion__pie"); const datos = crear("dl");
  const dato = (rotulo) => { const g = crear("div"); const dd = crear("dd", "", "…"); g.append(crear("dt", "", rotulo), dd); datos.append(g); return dd; };
  const dPiezas = dato("Piezas"); const dEjes = dato("Ejes encontrados"); const dRotulas = dato("Rótulas"); const dMotor = dato("Motor");
  const fila = crear("div", "fj-impresion__fila");
  const bMotor = escenario.boton("Arrancar el motor", () => alternarMotor(), fila); bMotor.classList.add("fj-prueba__acepta");
  const bInvertir = escenario.boton("Invertir", () => { pedir("invertir"); atasco = null; }, fila); bInvertir.title = "Que el motor gire al revés";
  const ritmo = crear("label", "fj-prueba__cuanto"); const rRitmo = crear("span", "", ""); const barra = crear("input", "fj-impresion__barra");
  Object.assign(barra, { type: "range", min: "5", max: "120", step: "5", value: String(rpm) });
  barra.addEventListener("input", () => { rpm = Number(barra.value); pintarRitmo(); pedir("ritmo", { factor: rpm * RPM }); });
  ritmo.append(rRitmo, barra);
  const pintarRitmo = () => { rRitmo.textContent = `${rpm} vueltas/min`; barra.setAttribute("aria-valuetext", rRitmo.textContent); barra.style.setProperty("--hecho", `${(rpm - 5) / 1.15}%`); };
  pintarRitmo(); fila.append(ritmo);
  const conmutar = (texto, ayuda, alCambiar) => { const b = escenario.boton(texto, () => { const si = b.getAttribute("aria-pressed") !== "true"; b.setAttribute("aria-pressed", String(si)); alCambiar(si); }, fila); b.title = ayuda; b.setAttribute("aria-pressed", "false"); return b; };
  // Un conjunto con articulaciones se despliega y se recoge solo, o con la barra.
  const bAbrir = escenario.boton("Desplegar", () => abrir(despliegue < 0.5 ? 1 : 0), fila); bAbrir.classList.add("fj-prueba__acepta"); bAbrir.title = "Mover todas las articulaciones hasta su tope (espacio)";
  const cuanto = crear("label", "fj-prueba__cuanto"); const rCuanto = crear("span", "", ""); const pliegue = crear("input", "fj-impresion__barra");
  Object.assign(pliegue, { type: "range", min: "0", max: "1000", step: "1", value: "0" });
  pliegue.addEventListener("input", () => { terminarGuion(); pedir("desplegar", { meta: null, en: Number(pliegue.value) / 1000 }); }); cuanto.append(rCuanto, pliegue); fila.append(cuanto);
  // Un conjunto con posturas va de una a otra (ADR 0063).
  const posturas = crear("div", "fj-vida__posturas"); posturas.setAttribute("role", "group"); posturas.setAttribute("aria-label", "Posturas"); posturas.hidden = true; fila.prepend(posturas);
  posturas.tabIndex = -1; let conTab = false; let bSolo = null; let bPosturas = []; let bParejas = []; let va = null;
  const bGravedad = conmutar("Gravedad", "Que las piezas pesen (tecla G)", (si) => { terminarGuion(); pedir("gravedad", { si }); });
  const bLento = conmutar("Cámara lenta", "Verlo a la cuarta parte de velocidad", (si) => { lento = si; });
  const bDentro = conmutar("Ver dentro", "Que la carcasa deje ver lo que se mueve", (si) => { cristales = si; pintarCristales(); });
  const bRehacer = escenario.boton("Volver a montar", () => rehacer(), fila); bRehacer.title = "Cada pieza a su sitio (tecla R)";
  const bRuido = conmutar("Sonido", "El ruido de las piezas al tocarse", (si) => { ruido.callado = !si; if (si) ruido.despertar(); });
  bRuido.setAttribute("aria-pressed", "true");
  const nota = crear("p", "fj-impresion__nota"); nota.setAttribute("role", "status"); fila.append(nota);
  const carga = crear("div", "fj-prueba__medidor"); carga.setAttribute("role", "progressbar"); carga.setAttribute("aria-label", "Preparando las piezas");
  pie.append(datos, carga, fila); escenario.capa.prepend(pie);
  const cartel = crear("div", "fj-vida__cartel"); cartel.hidden = true;
  const cNombre = crear("strong"); const cPapel = crear("span"); const cBotones = crear("div", "fj-vida__acciones"); cartel.append(cNombre, cPapel, cBotones);
  const bEje = escenario.boton("Ponerle motor", () => motorEn(elegida), cBotones); const bFijar = escenario.boton("Fijar", () => { pedir("fijar", { pieza: elegida, si: !est.fijos[est.cuerpoDe[elegida]] }); }, cBotones);
  const bSacar = escenario.boton("Despegar", () => pedir("despegar", { pieza: elegida }), cBotones);
  const lado = crear("aside", "fj-vida__lado"); lado.hidden = true; lado.setAttribute("aria-label", "Lo que Forja ha visto");
  escenario.capa.append(cartel, lado);
  const mueve = crear("div", "fj-vida__marchas"); const revisa = crear("div", "fj-vida__avisos"); lado.append(revisa, mueve);

  function decir(texto, aviso = false) { nota.textContent = texto; nota.classList.toggle("is-aviso", aviso); }
  const consejo = () => decir(est?.maquina ? "Coge una pieza y muévela" : "Coge una pieza y levántala");
  const NOMBRES = (i) => nombreHumano(lista.partes[i].nombre) || "Pieza";

  // ---------------- Lo que cuenta el mundo ----------------
  const alRecibir = {
    avance({ hechas, total }) { carga.style.setProperty("--carga", String(hechas / total)); carga.setAttribute("aria-valuenow", String(Math.round(hechas / total * 100))); decir(total > 1 ? `Mirando cómo encajan las piezas: ${hechas} de ${total}` : "Mirando la pieza"); },
    imposible({ texto, detalle }) { if (detalle) console.error(detalle); carga.hidden = true; decir(texto, true); },
    lista(d) {
      lista = d; est = d; carga.hidden = true;
      mallas = crearPartes(d.partes, piezas); for (const m of mallas) grupo.add(m);
      for (const m of previas) { m.removeFromParent(); m.material.dispose(); }
      destellos.junto = d.talla * 0.012;
      situarSuelo(); pintarColores(true); ejes.poner(d.ejes, d.rotulas); revelar = quieto ? 99 : 0;
      if (d.articulado) { dEjes.previousSibling.textContent = "Articulaciones"; cristales = false; pintarCristales(); }
      dPiezas.textContent = String(d.partes.length); dEjes.textContent = String(d.ejes.length); dEjes.parentElement.hidden = !d.ejes.length && d.rotulas.length > 0; dRotulas.textContent = String(d.rotulas.length); dRotulas.parentElement.hidden = !d.rotulas.length;
      lado.hidden = false; pintarAvisos(d.avisos); pintarEstado(); encuadrar();
      if (d.partes.length === 1) decir("Es una sola pieza: no hay nada que se mueva dentro. Enciende la gravedad y lánzala");
      else if (d.posturas) { alcanzar(); pintarPosturas(); decir(`Sabe ponerse de ${d.posturas.length} maneras`); }
      else if (!d.ejes.length && !d.rotulas.length && d.maquina) decir("No he visto ejes. Tira de una pieza y se suelta de las demás");
      else consejo();
      if (quieto) { if (est.maquina) acercar(); } else empezarGuion();
    },
    plan(d) {
      plan = d; lista.alcance = d.caja; pintarAvisos(d.avisos); pintarEstado(); if (guion?.tipo === "desplegar" || quieto) alcanzar(); else if (!guion) consejo();
    },
    avisos(d) { pintarAvisos(d.avisos); },
    estado(d) { est = { ...est, ...d }; ejes.poner(d.ejes, d.rotulas); pintarColores(); pintarEstado(); },
    despegada({ pieza }) { ruido.clac(); destello(pieza); if (mano) mano.libre = true; decir(`${NOMBRES(pieza)} se ha soltado. Con «Volver a montar» regresa a su sitio`); },
    sinEje({ pieza }) { decir(`${NOMBRES(pieza)} no tiene un eje en el que girar`, true); },
    cuadro(d) {
      pendiente = false; const viejo = ultimo; ultimo = d; colocar(mallas, d.poses); viejo?.poses && (libres = viejo.poses);
      if (d.despliegue !== null) { despliegue = d.sigue ?? d.despliegue; pintarPliegue(d.despliegue); }
      if (d.posturas) marcarPostura(d.posturas);
      for (const r of d.resortes) estirar(mallas[r.pieza], lista.partes[r.pieza].caja, r);
      for (const c of d.contactos) { if (c.fuerza > 0.08) destellos.saltar(c.donde, Math.min(1, 0.25 + c.fuerza)); if (c.nuevo && c.fuerza > 0.05) ruido.tic(c.fuerza, c.talla); }
      if (d.atasco && !atasco) trabarse(d.atasco);
      if (mano && d.bloqueada && !mano.libre) mano.tira = true;
    },
  };
  let libres = null;

  function trabarse(a) {
    atasco = a; const [x, y] = a.con ?? []; senaladas = { piezas: a.con ?? [a.a, a.b], t: 0, dura: 1e9 };
    decir(x === undefined ? "Se ha trabado" : `Se traba: ${NOMBRES(x)} choca con ${NOMBRES(y)}`, true); pedir("pararMotores");
  }

  // ---------------- Colores, datos y avisos ----------------
  function pintarColores(primera = false) {
    const motor = est.ejes.find((e) => e.tipo === "motor"); const conMotor = new Set(est.motores.flatMap((m) => [est.cuerpoDe[m.a], est.cuerpoDe[m.b]]));
    if (motor) for (const p of [motor.a, motor.b]) conMotor.add(est.cuerpoDe[p]);
    const n = est.fijos.length;
    mallas.forEach((m, i) => {
      const c = est.cuerpoDe[i]; let papel = est.papeles[i]; if (conMotor.has(c) && !est.fijos[c]) papel = "motor";
      m.userData.papel = papel;
      const tono = new THREE.Color(m.userData.color ?? tonoDe(papel));
      // En un juguete todos los eslabones hacen lo mismo: se distinguen por un degradado de brasa a latón.
      if (!m.userData.color && !est.maquina && n > 1) tono.setHSL(0.045 + 0.085 * (c / (n - 1)), 0.62, 0.5 - 0.05 * (c % 2));
      m.userData.tono = tono; if (primera && !m.userData.color) m.material.color.set(tonoDe("fija"));
    });
  }

  /** Las piezas quietas que tapan algo se vuelven de cristal: si no, no se vería moverse nada. */
  function pintarCristales() {
    cubren = est.maquina ? carcasas(lista.partes, (i) => est.fijos[est.cuerpoDe[i]]) : [];
    bDentro.hidden = !cubren.length; bDentro.setAttribute("aria-pressed", String(cristales));
    mallas.forEach((m, i) => {
      const vidrio = cristales && cubren.includes(i); const u = m.userData; if (vidrio === Boolean(u.cristal && m.material === u.cristal)) return;
      u.solido ??= m.material; if (vidrio) { u.cristal ??= crearCristal(u.tono); u.cristal.uniforms.uA.value = quieto ? 1 : 0; }
      m.material = vidrio ? u.cristal : u.solido; m.castShadow = !vidrio; m.renderOrder = vidrio ? 5 : 0;
    });
  }

  function pintarEstado() {
    pintarCristales();
    const andando = est.motores.length > 0; const hay = andando || est.ejes.some((e) => e.tipo === "motor");
    for (const b of [bMotor, bInvertir, ritmo]) b.hidden = !hay; bInvertir.hidden = ritmo.hidden = !andando; dMotor.parentElement.hidden = !hay;
    bMotor.textContent = andando ? "Parar el motor" : "Arrancar el motor"; bMotor.classList.toggle("fj-prueba__acepta", !andando);
    bAbrir.hidden = cuanto.hidden = !plan || andando;
    bGravedad.setAttribute("aria-pressed", String(est.gravedad)); pintarCartel();
  }
  let pintado = -1;
  function pintarPliegue(s) {
    const v = Math.round(s * 1000); bAbrir.textContent = despliegue < 0.5 ? "Desplegar" : "Recoger"; if (v === pintado) return; pintado = v;
    if (document.activeElement !== pliegue || !pliegue.matches(":active")) pliegue.value = String(v);
    rCuanto.textContent = v < 5 ? "Recogido" : v > 995 ? "Desplegado" : `Abierto al ${Math.round(v / 10)} %`; pliegue.setAttribute("aria-valuetext", rCuanto.textContent); pliegue.style.setProperty("--hecho", `${v / 10}%`);
  }
  function abrir(meta) { if (!plan) return; ruido.despertar(); terminarGuion(); atasco = null; if (senaladas?.dura > 100) senaladas = null; pedir("desplegar", { meta, en: null }); consejo(); }

  // ---------------- Posturas ----------------
  function pintarPosturas() {
    const boton = (texto, ayuda, al) => { const b = escenario.boton(texto, al, posturas); b.title = ayuda; b.setAttribute("aria-pressed", "false"); return b; };
    bSolo = boton("Que se mueva solo", "Todas las posturas, una detrás de otra (espacio)", () => solo(!va?.solo)); bSolo.classList.add("fj-prueba__acepta");
    const andan = new Set(lista.parejas.flatMap(([i, j]) => [i, j]));
    bPosturas = lista.posturas.map((n, i) => { const b = boton(nombreHumano(n), `Ponerse así${i < 9 ? ` (tecla ${i + 1})` : ""}`, () => posar(i)); b.classList.toggle("es-paso", andan.has(i)); return b; });
    bParejas = lista.parejas.map(([, , t], p) => boton(/paso|camin|zancad|anda|walk|step/i.test(t) || !t ? "Que camine" : `${nombreHumano(t)} a los dos lados`, "Un lado y otro, sin parar", () => { libre(); pedir("alternar", { p }); }));
    posturas.hidden = false;
  }
  function libre() { ruido.despertar(); terminarGuion(); atasco = null; if (senaladas?.dura > 100) senaladas = null; }
  function posar(i) { libre(); pedir("posar", { i }); consejo(); }
  function solo(si) { libre(); pedir("solo", { si }); decir(si ? "Va solo. Elige una postura, o coge una pieza y muévela" : ""); if (!si) consejo(); }
  function marcarPostura(p) {
    if (va && va.en === p.en && va.va === p.va && va.solo === p.solo && va.ciclo === p.ciclo) return; va = p;
    bPosturas.forEach((b, i) => { b.setAttribute("aria-pressed", String(p.en === i || p.va === i)); b.classList.toggle("es-camino", p.va === i); });
    bParejas.forEach((b, i) => b.setAttribute("aria-pressed", String(p.ciclo === i))); if (bSolo) { const t = p.solo ? "Parar" : "Que se mueva solo"; if (bSolo.textContent !== t) bSolo.textContent = t; bSolo.classList.toggle("fj-prueba__acepta", !p.solo); }
  }

  /** Lo que se le pediría al agente con estas palabras, sin tener que saber decirlo. */
  function pedidoDe(avisos) {
    if (avisos.length) return `En «Dar vida» he visto esto:\n${avisos.map((a) => `- ${a.texto}`).join("\n")}\nCorrígelo sin cambiar el aspecto de la pieza, y comprueba que sigue moviéndose entera.`;
    return "Dale vida a esta pieza: piensa en qué posturas tienen sentido para lo que es, créalas, y que «Dar vida» la mueva sola de una a otra.";
  }
  function pintarAvisos(avisos) {
    revisa.replaceChildren(); const sinVida = encargar && !lista.posturas && !articulacionesDe(entrada).length && lista.partes.length > 1 && est.maquina && !est.ejes.some((e) => e.tipo === "motor");
    revisa.hidden = !avisos.length && !sinVida; if (revisa.hidden) return;
    const pide = (texto, al) => { const b = crear("button", "fj-vida__pide", texto); b.type = "button"; b.addEventListener("click", () => { escenario.cerrar(); void encargar(al); }); return b; };
    if (!avisos.length) { revisa.append(crear("h3", "", "¿Quieres que se mueva sola?"), pide("Que el agente le dé vida", pedidoDe([]))); return; }
    // En un teléfono, los avisos se pliegan en una línea: lo primero es verlo moverse.
    const ver = crear("button", "fj-vida__ver", avisos.length === 1 ? "1 cosa por revisar" : `${avisos.length} cosas por revisar`); ver.type = "button"; ver.setAttribute("aria-expanded", String(revisa.classList.contains("es-abierta")));
    ver.addEventListener("click", () => ver.setAttribute("aria-expanded", String(revisa.classList.toggle("es-abierta"))));
    revisa.append(ver, crear("h3", "", "Conviene revisar"));
    const ul = crear("ul");
    for (const a of avisos) {
      const li = crear("li"); const b = crear("button", "", a.texto.replace(/«([^»]+)»/g, (_, n) => nombreHumano(n))); b.type = "button";
      b.addEventListener("click", () => { senaladas = { piezas: a.piezas, t: 0, dura: 4 }; if (a.donde) volarA(new THREE.Vector3(...a.donde), Math.max(lista.talla * 0.1, Math.min(...a.piezas.map((p) => lista.partes[p].talla)) * 0.9)); });
      li.append(b); ul.append(li);
    }
    revisa.append(ul); if (encargar) revisa.append(pide("Que lo arregle el agente", pedidoDe(avisos))); if (sinVida) revisa.append(pide("Que el agente le dé vida", pedidoDe([])));
  }

  let pintadas = 0;
  function pintarMarchas(t) {
    if (t - pintadas < 0.25 || !ultimo || !est) return; pintadas = t;
    const w = ultimo.marchas; const motor = est.motores[0]; const vueltas = (i) => w[i * 2] * 60;
    const vMotor = motor ? Math.max(...[motor.a, motor.b].map((i) => Math.abs(vueltas(i)))) : 0;
    dMotor.textContent = motor ? `${Math.round(vMotor)} vueltas/min` : "Parado";
    const vistos = new Set(); const filas = [];
    lista.partes.map((_, i) => i).sort((a, b) => lista.partes[b].talla - lista.partes[a].talla).forEach((i) => { const c = est.cuerpoDe[i]; if (vistos.has(c) || est.fijos[c]) return; vistos.add(c); filas.push([i, vueltas(i)]); });
    const giran = filas.filter(([, v2]) => Math.abs(v2) > 1.2).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 7);
    mueve.hidden = !giran.length || !motor; if (mueve.hidden) return;
    if (mueve.childElementCount === 0) mueve.append(crear("h3", "", "Se mueven con el motor"), crear("dl"));
    mueve.lastChild.replaceChildren(...giran.map(([i, v2]) => { const g = crear("div"); g.append(crear("dt", "", NOMBRES(i)), crear("dd", "", vMotor > 1 ? `${v2 < 0 ? "↺" : "↻"} ${Math.round(Math.abs(v2))}  ×${(Math.abs(v2) / vMotor).toLocaleString("es", { maximumFractionDigits: 2 })}` : `${Math.round(Math.abs(v2))}`)); return g; }));
  }

  // ---------------- Motor ----------------
  function alternarMotor() {
    ruido.despertar(); terminarGuion(); atasco = null; if (senaladas?.dura > 100) senaladas = null;
    if (est.motores.length) { pedir("pararMotores"); return; }
    if (est.ejes.some((e) => e.tipo === "motor")) { pedir("todos", { velocidad: rpm * RPM }); consejo(); return; }
    const m = est.ejes.find((e) => [e.a, e.b].includes(elegida)); if (!m) return;
    motorEn(est.fijos[est.cuerpoDe[m.a]] ? m.b : m.a); consejo();
  }
  function motorEn(pieza) {
    if (pieza < 0) return; atasco = null; if (senaladas?.dura > 100) senaladas = null; terminarGuion();
    const ya = est.motores.find((m) => est.cuerpoDe[m.a] === est.cuerpoDe[pieza] || est.cuerpoDe[m.b] === est.cuerpoDe[pieza]);
    pedir("motor", { pieza, velocidad: ya ? null : rpm * RPM });
  }
  function rehacer() { terminarGuion(); atasco = null; senaladas = null; elegir(-1); pedir("rehacer"); consejo(); taller.sombraSucia(); }

  // ---------------- La demostración de entrada ----------------
  function empezarGuion() {
    if (lista.posturas) { guion = { t: 0, tipo: "posturas" }; return; }
    if (est.articulado) { guion = { t: 0, tipo: "desplegar" }; return; }
    if (est.maquina) { if (est.ejes.some((e) => e.tipo === "motor")) guion = { t: 0, tipo: "motor" }; return; }
    if (mallas.length < 2) return;
    // Se coge por la punta: la pieza más alejada del centro.
    const c = new THREE.Vector3(...[0, 1, 2].map((k) => (lista.caja[k] + lista.caja[k + 3]) / 2));
    const lejos = lista.partes.map((p, i) => [i, new THREE.Vector3(...p.centro).distanceTo(c) * (0.6 + 0.4 * Math.min(1, p.talla / (lista.talla * 0.2)))]).sort((a, b) => b[1] - a[1])[0][0];
    guion = { t: 0, tipo: "colgar", pieza: lejos, desde: new THREE.Vector3(...lista.partes[lejos].centro), cogida: false };
  }
  function pasoGuion(dt) {
    guion.t += dt; const { t } = guion;
    if (guion.tipo === "posturas") { if (t > 1.6) { guion = null; pedir("solo", { si: true }); decir("Va solo. Elige una postura, o coge una pieza y muévela"); } return null; }
    if (guion.tipo === "desplegar") {
      if (!plan) { if (t > 1.6) decir("Buscando cómo se abre sin que nada choque…"); guion.t = Math.min(t, 2.2); return null; }
      if (t > 1.6 && !guion.abierto) { guion.abierto = true; pedir("desplegar", { meta: 1, en: null }); decir(plan.avance > 0.985 ? "Así se abre, sin que nada se atraviese" : "Así se abre hasta donde puede"); }
      if (t > 1.6 + plan.dura + 2.5) { terminarGuion(); consejo(); }
      return null;
    }
    if (guion.tipo === "motor") {
      if (t > 1.5 && !guion.cerca) { guion.cerca = true; acercar(); }
      if (t > 2.4) { guion = null; pedir("todos", { velocidad: rpm * RPM }); }
      return null;
    }
    if (t < 1.8) return null;
    if (!guion.cogida) { guion.cogida = true; pedir("agarrar", { pieza: guion.pieza, punto: guion.desde.toArray() }); }
    const s = t - 1.8; const L = lista.talla; const c = [0, 1].map((k) => (lista.caja[k] + lista.caja[k + 3]) / 2);
    if (s > 9) { terminarGuion(); return null; }
    const alza = suave(Math.min(1, s / 2.6)); const vaiven = s > 3.2 ? Math.sin((s - 3.2) * 2.6) * 0.2 * L * suave(Math.min(1, (s - 3.2) / 1.5)) : 0;
    return [THREE.MathUtils.lerp(guion.desde.x, c[0], alza) + vaiven, THREE.MathUtils.lerp(guion.desde.y, c[1], alza), guion.desde.z + alza * L * (1.02 - 0.5 * Math.min(1, lista.partes[guion.pieza].talla / L))];
  }
  function terminarGuion() { if (!guion) return; if (guion.cogida) pedir("soltar"); guion = null; }

  // ---------------- La mano ----------------
  const rayo = new THREE.Raycaster();
  function apuntar(ev, dx = 0, dy = 0) { const r = lienzo.getBoundingClientRect(); rayo.setFromCamera(new THREE.Vector2((ev.clientX + dx - r.left) / r.width * 2 - 1, 1 - (ev.clientY + dy - r.top) / r.height * 2), camera); return rayo; }
  function tocar(ev) {
    const directo = apuntar(ev).intersectObjects(mallas, false)[0]; if (directo) return directo;
    const margen = ev.pointerType === "touch" ? 24 : 9;
    for (let i = 0; i < 8; i++) { const c = apuntar(ev, Math.cos(i * Math.PI / 4) * margen, Math.sin(i * Math.PI / 4) * margen).intersectObjects(mallas, false)[0]; if (c) return c; }
    return null;
  }
  function alBajar(ev) {
    if (ev.target !== lienzo || ev.button !== 0 || !ev.isPrimary || !lista) return;
    ruido.despertar(); const toque = tocar(ev);
    if (!toque) { elegir(-1); return; }
    const pieza = toque.object.userData.indice;
    if (["fija", "resorte"].includes(est.papeles[pieza])) { mano = { id: ev.pointerId, pieza, quieta: true, x: ev.clientX, y: ev.clientY }; return; } // de la base se tira para girar la vista
    ev.stopImmediatePropagation(); ev.preventDefault(); terminarGuion();
    mano = { id: ev.pointerId, pieza, x: ev.clientX, y: ev.clientY, desde: toque.point.clone(), hasta: toque.point.clone(), plano: new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), toque.point), local: toque.point.clone().applyMatrix4(toque.object.matrix.clone().invert()) };
    if (va?.solo) decir(""); pedir("agarrar", { pieza, punto: toque.point.toArray() }); lienzo.setPointerCapture(ev.pointerId); lienzo.style.cursor = "grabbing";
  }
  function alMover(ev) {
    movido = performance.now();
    if (!mano) { if (!lista || ev.buttons) return; const t = tocar(ev); const i = t ? t.object.userData.indice : -1; if (i !== encima) { encima = i; lienzo.style.cursor = i < 0 || est.papeles[i] === "resorte" ? "" : est.papeles[i] === "fija" ? "pointer" : "grab"; pintarCartel(); } return; }
    if (ev.pointerId !== mano.id) return;
    if (Math.hypot(ev.clientX - mano.x, ev.clientY - mano.y) > 5) mano.movida = true;
    if (mano.quieta) return;
    apuntar(ev).ray.intersectPlane(mano.plano, mano.hasta);
    if (mano.tira && !mano.libre && mano.hasta.distanceTo(mano.desde) > lista.talla * 0.055) { mano.libre = true; pedir("despegar", { pieza: mano.pieza }); }
  }
  function alSoltar(ev) {
    if (!mano || ev.pointerId !== mano.id) return;
    const { pieza, movida, quieta } = mano; mano = null; if (!quieta) { pedir("soltar"); lienzo.style.cursor = "grab"; }
    if (!movida) elegir(pieza === elegida ? -1 : pieza);
  }
  function elegir(i) { elegida = i; pintarCartel(); }

  function pintarCartel() {
    const i = elegida >= 0 ? elegida : encima; cartel.hidden = i < 0 || !est; if (cartel.hidden) return;
    const papel = mallas[i].userData.papel ?? est.papeles[i]; cNombre.textContent = NOMBRES(i); cPapel.textContent = PAPEL[papel] ?? "";
    const con = est.unidas.filter(([a, b]) => a === i || b === i).map(([a, b]) => (a === i ? b : a)); if (papel === "unida" && con.length === 1) cPapel.textContent = `Va unida a ${NOMBRES(con[0])}. Tira de ella y se suelta`;
    cBotones.hidden = elegida < 0; cartel.classList.toggle("is-elegida", elegida >= 0);
    const c = est.cuerpoDe[i]; const eje = est.ejes.some((e) => est.cuerpoDe[e.a] === c || est.cuerpoDe[e.b] === c); const ya = est.motores.some((m) => est.cuerpoDe[m.a] === c || est.cuerpoDe[m.b] === c);
    bEje.hidden = !eje || est.fijos[c]; bEje.textContent = ya ? "Quitar el motor" : "Ponerle motor"; bFijar.textContent = est.fijos[c] ? "Liberar" : "Fijar"; bFijar.hidden = Boolean(lista.posturas) || (est.articulado && est.fijos[c]); bSacar.hidden = papel !== "unida";
  }
  function situarCartel() {
    const i = elegida >= 0 ? elegida : encima; if (cartel.hidden || i < 0) return;
    const p = new THREE.Vector3(...lista.partes[i].centro).applyMatrix4(mallas[i].matrix).project(camera); const w = contenedor.clientWidth; const h = contenedor.clientHeight;
    const x = Math.min(w - cartel.offsetWidth - 12, Math.max(12, (p.x + 1) / 2 * w + 22)); const y = Math.min(h - 210, Math.max(60, (1 - p.y) / 2 * h - cartel.offsetHeight - 14));
    cartel.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  }
  function destello(i) { mallas[i].userData.brillo = 1; }

  // ---------------- Cámara y suelo ----------------
  const alGirar = () => { girada = true; vuelo = null; }; controls.addEventListener("start", alGirar);
  let vuelo = null;
  function situarSuelo() {
    const b = new THREE.Box3(new THREE.Vector3(...lista.caja.slice(0, 3)), new THREE.Vector3(...lista.caja.slice(3))); taller.situar(b);
    const r = b.getSize(new THREE.Vector3()).length() / 2; const z = lista.suelo; taller.suelo.position.z = z - r * 0.002; taller.charco.position.z = z - r * 0.003; taller.rejilla.position.z = z - r * 0.001;
    if (!est.maquina) { const c = taller.sol.shadow.camera; for (const k of ["left", "bottom"]) c[k] *= 1.6; for (const k of ["right", "top"]) c[k] *= 1.6; c.far *= 1.4; c.updateProjectionMatrix(); }
  }
  function encuadrar() {
    const { clientWidth: w, clientHeight: h } = contenedor; const c = lista.caja; const r = lista.talla / 2; const juguete = !est.maquina && mallas.length > 1;
    const { distancia } = calcularEncuadre({ fov: camera.fov, aspecto: w / h, radio: r * (juguete ? 1.5 : 1.02) * (w < h ? 1.3 : 1) });
    const centro = new THREE.Vector3((c[0] + c[3]) / 2, (c[1] + c[4]) / 2, (c[2] + c[5]) / 2 + (juguete ? r * 0.95 : 0));
    const v = camera.position.clone().sub(controls.target); const theta = Math.atan2(v.y, v.x); const phi = juguete ? 1.36 : THREE.MathUtils.clamp(Math.acos(v.z / v.length()), 0.7, 1.3);
    controls.target.copy(centro); camera.position.set(Math.sin(phi) * Math.cos(theta), Math.sin(phi) * Math.sin(theta), Math.cos(phi)).multiplyScalar(distancia).add(centro);
    camera.near = Math.max(distancia / 400, 0.02); camera.far = distancia * 60; camera.setViewOffset(w, h, w > 900 && !lado.hidden && !revisa.hidden ? w * 0.06 : 0, asomo(contenedor, h, 0.06), w, h); controls.update();
  }
  /** Se aleja lo justo para que quepa todo lo que va a ocupar al abrirse. */
  function alcanzar() {
    if (girada) return; const [a, b] = [lista.caja, lista.alcance]; const c = new THREE.Box3(new THREE.Vector3(...[0, 1, 2].map((k) => Math.min(a[k], b[k]))), new THREE.Vector3(...[3, 4, 5].map((k) => Math.max(a[k], b[k])))); const r = c.getSize(new THREE.Vector3()).length() / 2;
    const s = taller.sol.shadow.camera; const f = Math.max(1, r * 2 / lista.talla) * 1.15; for (const k of ["left", "right", "top", "bottom"]) s[k] *= f; s.far *= f; s.updateProjectionMatrix();
    volarA(c.getCenter(new THREE.Vector3()), r * (contenedor.clientWidth < contenedor.clientHeight ? 1.12 : 1.04), 1.8); girada = false;
  }
  /** Se acerca a lo que se mueve, si es una parte pequeña del conjunto. */
  function acercar() {
    if (girada) return; const b = new THREE.Box3(); const v = new THREE.Vector3();
    lista.partes.forEach((p, i) => { if (!est.fijos[est.cuerpoDe[i]] && est.papeles[i] !== "suelta") { b.expandByPoint(v.set(...p.caja.slice(0, 3))); b.expandByPoint(v.set(...p.caja.slice(3))); } });
    if (b.isEmpty()) return; const r = b.getSize(v).length() / 2; if (r > lista.talla * 0.36) return;
    volarA(b.getCenter(new THREE.Vector3()), r * 1.12, 2.2); girada = false;
  }
  function volarA(donde, radio, dura = 0.9) {
    girada = true; const v = camera.position.clone().sub(controls.target).normalize(); const { distancia } = calcularEncuadre({ fov: camera.fov, aspecto: contenedor.clientWidth / contenedor.clientHeight, radio });
    vuelo = { t: 0, dura, de: camera.position.clone(), deM: controls.target.clone(), a: donde.clone().addScaledVector(v, distancia), aM: donde };
    if (quieto) { camera.position.copy(vuelo.a); controls.target.copy(vuelo.aM); controls.update(); vuelo = null; }
  }

  // ---------------- Bucle ----------------
  const negro = new THREE.Color(0); const acento = new THREE.Color(token("--fj-accent", "#f0772b")); const alarma = new THREE.Color("#ff3b1f");
  let previo = null;
  function cuadro(t) {
    const dt = previo === null ? 0 : Math.min(0.05, t - previo); previo = t;
    if (!lista) return true;
    if (revelar < 90) revelar += dt;
    acumulado = Math.min(1 / 24, acumulado + dt);
    if (!pendiente) {
      let hasta = guion ? pasoGuion(acumulado) : null; if (mano && !mano.quieta) hasta = mano.hasta.toArray();
      pendiente = true; const poses = libres; libres = null; const paso = acumulado * (lento ? 0.25 : 1); acumulado = 0;
      pedir("cuadro", { dt: paso, hasta, poses }, poses ? [poses.buffer] : []);
    }
    destellos.enfriar(dt);
    // Los ejes se encienden uno tras otro al abrir, y luego solo el de la pieza señalada.
    const n = Math.max(1, ejes.lista.length); const foco = mano?.pieza ?? (elegida >= 0 ? elegida : encima); const cFoco = foco >= 0 ? est.cuerpoDe[foco] : -1;
    ejes.pintar(mallas, lista.talla, (d, i) => { const s = revelar - 0.25 - 1.1 * (i / n); const nace = s <= 0 ? 0 : Math.min(1, s / 0.25) * Math.exp(-Math.max(0, s - 0.7) * 2.2); return Math.max(nace, cFoco >= 0 && !est.fijos[cFoco] && (est.cuerpoDe[d.a] === cFoco || est.cuerpoDe[d.b] === cFoco) ? 0.5 : 0); });
    if (senaladas) { senaladas.t += dt; if (senaladas.t > senaladas.dura) senaladas = null; }
    const tinta = quieto ? 1 : suave(Math.min(1, Math.max(0, (revelar - 0.5) / 1.4)));
    mallas.forEach((m, i) => {
      const u = m.userData;
      if (m.material === u.cristal) { const { uA, uBrillo } = u.cristal.uniforms; uA.value += (1 - uA.value) * (1 - Math.exp(-dt * 2.2)) * (revelar > 0.9 ? 1 : 0); uBrillo.value.copy(negro); if (senaladas?.piezas.includes(i)) uBrillo.value.copy(senaladas.dura > 100 ? alarma : acento).multiplyScalar(0.3 + 0.18 * Math.sin(senaladas.t * 7)); return; }
      if (!u.color) m.material.color.lerp(u.tono, tinta >= 1 ? 1 - Math.exp(-dt * 7) : tinta * 0.12); if (quieto && !u.color) m.material.color.copy(u.tono);
      u.brillo = (u.brillo ?? 0) * Math.exp(-dt * 4); const e = m.material.emissive;
      if (senaladas?.piezas.includes(i)) e.copy(senaladas.dura > 100 ? alarma : acento).multiplyScalar(0.3 + 0.18 * Math.sin(senaladas.t * 7));
      else e.copy(negro).lerp(acento, Math.min(1, u.brillo * 0.8 + (i === foco && u.papel !== "fija" ? 0.13 : 0)));
    });
    if (vuelo) { vuelo.t += dt / vuelo.dura; const k = suave(Math.min(1, vuelo.t)); camera.position.lerpVectors(vuelo.de, vuelo.a, k); controls.target.lerpVectors(vuelo.deM, vuelo.aM, k); controls.update(); if (vuelo.t >= 1) vuelo = null; }
    else if (!girada && !mano && elegida < 0 && !quieto && performance.now() - movido > 2500) { const v = camera.position.clone().sub(controls.target).applyAxisAngle(new THREE.Vector3(0, 0, 1), dt * 0.1); camera.position.copy(controls.target).add(v); controls.update(); }
    pintarMarchas(t); situarCartel(); taller.sombraSucia();
    return true;
  }

  function atajo(ev) {
    const k = ev.key.toLowerCase(); if (k === "tab") conTab = true;
    if (ev.target?.closest?.("input")) { if (k !== "g" && k !== "r") return false; }
    else if (ev.target?.closest?.("button") && (k === "enter" || (k === " " && (conTab || !lista?.posturas)))) return false; // quien va con el tabulador pulsa el botón en el que está
    if (k === " " && lista?.posturas) posturas.focus({ preventScroll: true }); // el espacio no pulsa el botón que se tocó antes
    if (k === " ") { if (lista?.posturas) solo(!va?.solo); else if (!bMotor.hidden) alternarMotor(); else if (!bAbrir.hidden) abrir(despliegue < 0.5 ? 1 : 0); return true; }
    if (lista?.posturas && k >= "1" && k <= "9" && Number(k) <= lista.posturas.length) { posar(Number(k) - 1); return true; }
    if (k === "g") { bGravedad.click(); return true; }
    if (k === "r") { rehacer(); return true; }
    return false;
  }

  // ---------------- Abrir y soltar ----------------
  const antes = { ortogonal: viewer.ortogonal };
  if (viewer.ortogonal) viewer.setOrtogonal(false);
  viewer.mesh.visible = false; for (const { mesh } of viewer.pieces.values()) mesh.visible = false;
  taller.asentar(); viewer.alRecargar = () => escenario.cerrar();
  contenedor.addEventListener("pointerdown", alBajar, true); lienzo.addEventListener("pointermove", alMover); lienzo.addEventListener("pointerup", alSoltar); lienzo.addEventListener("pointercancel", alSoltar);

  function soltarTodo() {
    vivo = false; viewer.alRecargar = null; mundo.terminate(); taller.parar("vida"); ruido.cerrar();
    controls.removeEventListener("start", alGirar); contenedor.removeEventListener("pointerdown", alBajar, true);
    lienzo.removeEventListener("pointermove", alMover); lienzo.removeEventListener("pointerup", alSoltar); lienzo.removeEventListener("pointercancel", alSoltar); lienzo.style.cursor = "";
    scene.remove(grupo); ejes.dispose(); destellos.dispose(); for (const m of previas) m.material.dispose();
    for (const m of mallas) { (m.userData.solido ?? m.material).dispose(); m.userData.cristal?.dispose(); if (m.userData.propia) m.geometry.dispose(); }
    if (viewer.dispuesto) return;
    if (antes.ortogonal) viewer.setOrtogonal(true);
    viewer.mesh.visible = viewer.pieces.size === 0; viewer._applyPieceVisibility();
  }

  escenario.permitirGrabar({ sufijo: "vida", empezar: () => { girada = false; rehacer(); revelar = 0; empezarGuion(); return lista?.posturas ? Math.ceil(lista.dura + 2) : plan ? Math.ceil(plan.dura + 4) : 14; } });
  escenario.listo(); for (const b of [bMotor, bInvertir, ritmo, bAbrir, cuanto]) b.hidden = true; dRotulas.parentElement.hidden = dMotor.parentElement.hidden = true;
  decir("Mirando cómo encajan las piezas…");
  const declaradas = articulacionesDe(entrada); const mueven = declaradas.filter((d) => d.tipo !== "fijo").length;
  void obtenerMovimiento(entrada.ficha.id, { disposicion: entrada.disposicion }).catch(() => null).then((m) => { // un Forja sin esa ruta, o una malla sin documento: se mira lo que se toca
    if (!vivo) return; const movimiento = m && m.articulaciones.length >= mueven ? m : null;
    pedir("montar", { piezas: piezas.map((p) => ({ nombre: p.nombre, pos: p.pos })), declaradas, movimiento, nucleos: Math.max(2, Math.min(10, (navigator.hardwareConcurrency ?? 4) - 2)) });
  });
  taller.animar("vida", cuadro);
}
