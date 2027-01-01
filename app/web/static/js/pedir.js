// Forja — «Pedir un diseño» (ADR 0054): di qué quieres y lo hace tu agente. Una pieza suelta, algo para tu
// cabeza o algo para un objeto de verdad, que el teléfono escanea.
import { esMano } from "./en-mano-core.js?v=20261208";
import { qrTelefono } from "./qr-telefono.js?v=20261208";

const el = (etiqueta, clase, texto = null, attrs = {}) => { const n = document.createElement(etiqueta); if (clase) n.className = clase; if (texto) n.textContent = texto; for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
const boton = (texto, clase, al) => { const b = el("button", clase, texto, { type: "button" }); b.addEventListener("click", al); return b; };
const PARA = [["libre", "Una pieza nueva"], ["objeto", "Para algo que tengo"], ["cabeza", "Para mi cabeza"]];
const IDEAS = {
  libre: ["Un soporte de móvil que se pliega", "Una caja con tapa para 20 tornillos M3", "Un gancho para colgar auriculares de la mesa"],
  objeto: ["Un soporte para que se vea bien", "Un colgador de pared del que se pueda quitar", "Una caja a su medida, con tapa"],
};
let dialogo = null; let ahora = null;

/** `objeto`: `{ id, nombre }` de algo ya escaneado (o de cualquier pieza abierta) al que hacerle algo. */
export function pedirDiseno({ para = "libre", objeto = null, aMedida, hablar, tresIdeas = false }) {
  dialogo ??= document.body.appendChild(el("dialog", "fj-dialogo fj-pedir", null, { "aria-label": "Pedir un diseño" }));
  let texto = "";
  const cerrar = () => dialogo.close(); dialogo.onclose = () => { ahora = null; }; dialogo.onclick = (e) => { if (e.target === dialogo) cerrar(); };

  function pintar() {
    const cuerpo = el("div", "fj-pedir__cuerpo"); const conObjeto = para === "objeto" && objeto;
    cuerpo.append(el("h2", "", conObjeto ? "¿Qué le hacemos?" : "¿Qué te diseña tu agente?"));
    if (conObjeto) cuerpo.append(el("p", "fj-pedir__entrada", `Para «${objeto.nombre.replace(/\.(stl|step|stp)$/i, "")}», a tamaño real. Antes de enseñártelo, tu agente comprueba que encaja, que se puede quitar y que no vuelca.`));
    else {
      const l = el("div", "fj-medida__que", null, { role: "tablist", "aria-label": "Para qué es" });
      for (const [q, n] of PARA) { const b = boton(n, "", () => { if (q === "cabeza") { cerrar(); aMedida(); return; } para = q; pintar(); }); b.setAttribute("role", "tab"); b.setAttribute("aria-selected", String(q === para)); l.append(b); } cuerpo.append(l);
    }
    if (para === "objeto" && !objeto) cuerpo.append(traer()); else cuerpo.append(formulario());
    dialogo.replaceChildren(cuerpo);
  }

  function traer() {
    const caja = el("div", "fj-pedir__traer"); const paso = (t, d, ...mas) => { const li = el("li"); li.append(el("strong", "", t), el("span", "", d), ...mas); return li; }; const l = el("ol", "fj-espacio__pasos");
    l.append(
      paso("Imprime la hoja de medir", "En A4 y al 100 %. Sus marcas le dicen a Forja dónde está la cámara y cuánto mide todo.", boton("Abrir la hoja", "fj-btn", () => window.open("/static/hoja-medir.html", "_blank", "noopener"))),
      paso("Pon el objeto en el círculo", "Un juguete, una taza, un mando: lo que apoye dentro."),
      paso(esMano() ? "Abre la cámara y rodéalo" : "Apunta el teléfono al código y rodéalo", "O deja el teléfono quieto y gira la hoja. En cuanto esté, aparece aquí."),
    );
    const guia = el("div", "fj-espacio__guia"); guia.append(l, boton("Usar un vídeo o fotos de este equipo", "fj-btn", () => window.open("/static/objeto.html", "_blank", "noopener")));
    caja.append(qrTelefono({ ruta: () => "/static/objeto.html", etiqueta: "Código QR para escanear un objeto con el teléfono" }), guia); return caja;
  }

  function formulario() {
    const f = el("form", "fj-pedir__form"); const campo = el("textarea", "fj-input", null, { rows: "3", maxlength: "600", "aria-label": "Qué quieres", placeholder: IDEAS[para][0] }); campo.value = texto; campo.addEventListener("input", () => { texto = campo.value; });
    const ideas = el("div", "fj-pedir__ideas"); ideas.append(...IDEAS[para].map((x) => boton(x, "fj-btn", () => { texto = campo.value = x; campo.focus(); })));
    const nota = el("p", "fj-medida__nota", "Se abre la conversación con tu agente: ves cada paso y la pieza según la hace."); const pie = el("div", "fj-dialogo__acciones"); const enviar = el("button", "fj-btn fj-btn--primary", "Pedir", { type: "submit" }); pie.append(boton("Cerrar", "fj-btn", cerrar)); let ideasDe = 1; if (tresIdeas) { const tres = el("button", "fj-btn", "Ver tres ideas", { type: "submit", title: "Tres diseños a la vez, para que elijas. Gasta como tres encargos." }); tres.addEventListener("click", () => { ideasDe = 3; }); pie.append(tres); } enviar.addEventListener("click", () => { ideasDe = 1; }); pie.append(enviar); f.append(campo, ideas, nota, pie);
    f.addEventListener("submit", (e) => {
      e.preventDefault(); const dicho = campo.value.trim(); if (!dicho) { campo.focus(); return; } cerrar();
      void hablar(dicho, para === "objeto" ? { sobre: "objeto", documento: objeto.id, etiqueta: `Para «${objeto.nombre.replace(/\.(stl|step|stp)$/i, "")}»` } : { sobre: "libre", etiqueta: "Una pieza nueva" }, { ideas: ideasDe === 3 });
    });
    if (!esMano()) queueMicrotask(() => campo.focus()); return f;
  }
  pintar(); if (!dialogo.open) dialogo.showModal();
  ahora = { esperaObjeto: () => para === "objeto" && !objeto, conObjeto(o) { objeto = o; para = "objeto"; pintar(); } }; return ahora;
}
/** Lo que haya abierto ahora, o null. */
export const pidiendo = () => ahora;
