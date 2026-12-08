// Forja — manual de montaje automático (`/static/manual.html?doc=<id>`).
// Todo se calcula en el navegador con rutas de lectura sin token: el paquete
// de piezas con nombre, las articulaciones del ensamble y el material por
// pieza. El orden y la dirección de entrada salen de `manual-core.js`; las
// imágenes se renderizan aquí y quedan como <img> para que impriman bien.

import * as THREE from "three";
import { cargarPaquete, cajaDe, colorDePieza, crearEstudio, VISTA_ISO } from "./escena-piezas.js?v=20261208";
import {
  agruparIguales, agruparPasos, direccionDeEntrada, esTornilleria, familiaDeMaterial,
  medidas, ordenDeMontaje, pesoMacizo, textoPaso,
} from "./manual-core.js?v=20261208";

const docId = new URLSearchParams(location.search).get("doc");
const raiz = document.getElementById("manual");
const estado = document.getElementById("estado");
const botonImprimir = document.getElementById("imprimir");

function el(etiqueta, attrs = {}, ...hijos) {
  const nodo = document.createElement(etiqueta);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") nodo.className = v; else nodo.setAttribute(k, v);
  }
  nodo.append(...hijos.filter((h) => h !== null && h !== undefined));
  return nodo;
}

async function json(url) {
  try {
    const r = await fetch(url);
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

const GRIS = new THREE.MeshStandardMaterial({ color: 0xc4cad2, roughness: 0.8, metalness: 0 });
const NUEVA = new THREE.MeshStandardMaterial({ color: 0xff7a1a, roughness: 0.55, metalness: 0.05 });
const FLECHA = 0x16191d;

function malla(pieza, material, desplazamiento = null) {
  const m = new THREE.Mesh(pieza.geometria, material);
  if (desplazamiento) m.position.copy(desplazamiento);
  return m;
}

function nucleo(pieza) {
  return { nombre: pieza.nombre, min: pieza.caja.min.toArray(), max: pieza.caja.max.toArray(), volumen: pieza.volumen };
}

function textoMaterial(valor) {
  if (!valor) return "";
  if (typeof valor === "string") return valor;
  return [valor.material, valor.extrusor ? `extrusor ${valor.extrusor}` : null].filter(Boolean).join(" · ");
}

function gramos(g) {
  if (g === null) return "—";
  return `${g >= 10 ? Math.round(g) : g.toFixed(1).replace(".", ",")} g`;
}

async function construir() {
  if (!docId) {
    raiz.append(el("section", { class: "pagina aviso" }, "Falta el documento: abre el manual desde Forja (pestaña Ensamble → Manual de montaje)."));
    estado.textContent = "";
    return;
  }
  const id = encodeURIComponent(docId);
  const [meta, paquete, ensamble, materiales] = await Promise.all([
    json(`/documentos/${id}`),
    cargarPaquete(`/documentos/${id}/malla?componentes=true`),
    json(`/documentos/${id}/ensamble`),
    json(`/documentos/${id}/materiales`),
  ]);
  const nombre = String(meta?.nombre ?? "Modelo").replace(/\.(step|stp|stl)$/i, "");
  document.title = `${nombre} · Manual de montaje`;
  const piezas = paquete.piezas;
  const porNombre = new Map(piezas.map((p) => [p.nombre, p]));
  const indice = new Map(piezas.map((p, i) => [p.nombre, i]));
  const datos = piezas.map(nucleo);
  const datoDe = new Map(datos.map((d) => [d.nombre, d]));
  const materialDe = (n) => textoMaterial(materiales?.materiales?.[n]);

  const pasos = agruparPasos(ordenDeMontaje(datos, ensamble?.articulaciones ?? []), datos);
  const cajaTotal = cajaDe(piezas);
  const radio = cajaTotal.getBoundingSphere(new THREE.Sphere()).radius;
  const estudio = crearEstudio(960, 640);
  const mini = crearEstudio(264, 198);

  // ---------- portada ----------
  estado.textContent = "Dibujando la portada…";
  const colores = piezas.map((p, i) => new THREE.MeshStandardMaterial({ color: colorDePieza(i), roughness: 0.6 }));
  const portada = estudio.foto(piezas.map((p, i) => malla(p, colores[i])), cajaTotal);
  const impresas = datos.filter((d) => !esTornilleria(d.nombre));
  const ferreteria = datos.filter((d) => esTornilleria(d.nombre));
  const pesoTotal = impresas.reduce((s, d) => s + (pesoMacizo(d.volumen, materialDe(d.nombre)) ?? 0), 0);
  const lado = cajaTotal.getSize(new THREE.Vector3());
  raiz.append(el("section", { class: "pagina portada" },
    el("div", { class: "sobretitulo" }, "MANUAL DE MONTAJE"),
    el("h1", {}, nombre),
    el("img", { src: portada, alt: `Vista del modelo ${nombre} montado` }),
    el("ul", { class: "cifras" },
      el("li", {}, el("b", {}, String(impresas.length)), impresas.length === 1 ? "pieza impresa" : "piezas impresas"),
      ferreteria.length ? el("li", {}, el("b", {}, String(ferreteria.length)), "de tornillería") : null,
      el("li", {}, el("b", {}, String(pasos.length)), pasos.length === 1 ? "paso" : "pasos"),
      el("li", {}, el("b", {}, medidas({ min: cajaTotal.min.toArray(), max: cajaTotal.max.toArray() })), "montado"),
      pesoTotal > 0 ? el("li", {}, el("b", {}, `≤ ${gramos(pesoTotal)}`), "de filamento (macizo)") : null,
    ),
  ));
  void lado;

  // ---------- lista de piezas ----------
  estado.textContent = "Dibujando las piezas…";
  const tabla = (titulo, lista, conImpresion) => {
    const cuerpo = el("tbody");
    for (const grupo of agruparIguales(lista)) {
      const pieza = porNombre.get(grupo.pieza.nombre);
      const foto = mini.foto([malla(pieza, colores[indice.get(pieza.nombre)])], pieza.caja);
      const material = materialDe(pieza.nombre);
      const l = [0, 1, 2].map((i) => grupo.pieza.max[i] - grupo.pieza.min[i]).sort((a, b) => b - a);
      cuerpo.append(el("tr", {},
        el("td", { class: "mini" }, el("img", { src: foto, alt: "" })),
        el("td", { class: "cantidad" }, `× ${grupo.nombres.length}`),
        el("td", {}, el("span", { class: "nombres" }, grupo.nombres.join(", ")),
          conImpresion ? el("small", {}, `Apóyala sobre su cara mayor (${l[0].toFixed(0)} × ${l[1].toFixed(0)} mm) al imprimir.`) : null),
        el("td", { class: "num" }, medidas(grupo.pieza)),
        conImpresion ? el("td", {}, material || familiaDeMaterial(""), material ? null : el("small", {}, "sin asignar")) : null,
        conImpresion ? el("td", { class: "num" }, `≤ ${gramos(pesoMacizo(grupo.pieza.volumen, material))}`, el("small", {}, "cada una")) : null,
      ));
    }
    return el("section", { class: "pagina pagina--tabla" }, el("h2", {}, titulo),
      el("table", { class: "piezas" },
        el("thead", {}, el("tr", {}, el("th", {}, ""), el("th", {}, "Cant."), el("th", {}, "Pieza"), el("th", {}, "Medidas"),
          conImpresion ? el("th", {}, "Material") : null, conImpresion ? el("th", {}, "Peso") : null)),
        cuerpo),
      conImpresion ? el("p", { class: "nota" }, "El peso es el de la pieza maciza: con relleno parcial gastarás menos. La orientación es una sugerencia por tamaño de cara; compruébala en el laminador.") : null);
  };
  if (impresas.length) raiz.append(tabla("Piezas para imprimir", impresas, true));
  if (ferreteria.length) raiz.append(tabla("Tornillería y piezas compradas", ferreteria, false));

  // ---------- pasos ----------
  const colocadas = [];
  let numero = 0;
  for (const grupo of pasos) {
    numero += 1;
    estado.textContent = `Dibujando el paso ${numero} de ${pasos.length}…`;
    const nuevas = grupo.piezas.map((n) => porNombre.get(n));
    const objetos = colocadas.map((p) => malla(p, GRIS));
    const caja = cajaTotal.clone();
    if (colocadas.length) {
      const montado = cajaDe(colocadas);
      const datoMontado = { min: montado.min.toArray(), max: montado.max.toArray() };
      for (const pieza of nuevas) {
        const d = new THREE.Vector3(...direccionDeEntrada(datoDe.get(pieza.nombre), datoMontado));
        const tamano = pieza.caja.getSize(new THREE.Vector3());
        const recorrido = Math.max(Math.abs(tamano.dot(d)) * 1.1, radio * 0.28);
        const desplazamiento = d.clone().multiplyScalar(recorrido);
        objetos.push(malla(pieza, NUEVA, desplazamiento));
        const centro = pieza.caja.getCenter(new THREE.Vector3());
        const desde = centro.clone().add(desplazamiento).addScaledVector(d, -Math.abs(tamano.dot(d)) / 2);
        const largo = recorrido * 0.82;
        const flecha = new THREE.ArrowHelper(d.clone().negate(), desde, largo, FLECHA, Math.min(largo * 0.3, radio * 0.09), Math.min(largo * 0.16, radio * 0.045));
        flecha.line.material.depthTest = false;
        flecha.cone.material.depthTest = false;
        flecha.renderOrder = 10;
        objetos.push(flecha);
        caja.union(pieza.caja.clone().translate(desplazamiento));
      }
    } else {
      objetos.push(...nuevas.map((p) => malla(p, NUEVA)));
    }
    const foto = estudio.foto(objetos, caja, VISTA_ISO);
    const frase = textoPaso(grupo, numero);
    raiz.append(el("section", { class: "pagina paso" },
      el("div", { class: "paso__numero", "aria-hidden": "true" }, String(numero)),
      el("p", { class: "paso__texto" }, frase),
      el("img", { src: foto, alt: `Paso ${numero}: ${frase}` }),
    ));
    colocadas.push(...nuevas);
    // Cede el hilo para que el navegador pinte el progreso.
    await new Promise((r) => setTimeout(r));
  }

  raiz.append(el("p", { class: "nota" },
    `Generado por Forja el ${new Date().toLocaleDateString("es")}. El orden y las direcciones se calculan a partir de la geometría${ensamble?.articulaciones?.length ? " y de las uniones del ensamble" : " (este documento no tiene uniones definidas, así que se monta de abajo arriba)"}; revísalos antes de publicarlo.`));
  estudio.cerrar();
  mini.cerrar();
  estado.textContent = `${pasos.length} pasos · ${piezas.length} piezas`;
  botonImprimir.disabled = false;
}

botonImprimir.addEventListener("click", () => window.print());
construir().catch((e) => {
  estado.textContent = "";
  raiz.append(el("section", { class: "pagina aviso" }, `No pude generar el manual: ${e.message}`));
});
