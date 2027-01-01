// Forja — los mandos del Claude que trae dentro (ADR 0056): quién piensa, cuánto, lo que queda y con qué cuenta.
import { NIVELES, catalogo, consumo, deQuien, enlaceSeguro, nivelValido, nivelesDe, rotulo } from "./claude-core.js?v=20261208";
import { cabecerasConClave } from "./api.js?v=20261208";

const el = (etiqueta, clase = "", texto = null, attrs = {}) => { const n = document.createElement(etiqueta); if (clase) n.className = clase; if (texto !== null) n.textContent = texto; for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
const boton = (texto, clase, al, attrs = {}) => { const b = el("button", clase, texto, { type: "button", ...attrs }); b.addEventListener("click", al); return b; };

/** `alCambiar(claude)`: llegó un estado nuevo. Devuelve el botón, el panel y cómo releer. */
export function mandosClaude({ alCambiar }) {
  let c = null; let leyendo = false; let otra = false; let masModelos = false; let guardando = Promise.resolve();
  const abre = boton("Automático", "fj-quien__abre", () => (panel.hidden ? mostrar() : cerrar()), { "aria-haspopup": "dialog", "aria-expanded": "false" });
  const panel = el("section", "fj-quien", null, { role: "dialog", "aria-label": "Quién piensa y cuánto" }); panel.hidden = true; abre.hidden = true;

  async function leer() {
    if (leyendo) { otra = true; return; } leyendo = true;
    try { const r = await fetch("/agente/claude", { cache: "no-store" }); if (r.ok) poner(await r.json()); } catch { /* ya lo dice la conversación */ } finally { leyendo = false; if (otra) { otra = false; void leer(); } }
  }
  function poner(d) { c = d; abre.hidden = !c.modelos.length; abre.textContent = rotulo(c.ajustes, c.modelos); if (!panel.hidden) pintar(); alCambiar(c); }

  function ajustar(cambio) {
    c.ajustes = { ...c.ajustes, ...cambio }; abre.textContent = rotulo(c.ajustes, c.modelos); pintar();
    const cuerpo = JSON.stringify(c.ajustes);
    guardando = guardando.then(async () => fetch("/agente/claude/ajustes", { method: "PUT", headers: await cabecerasConClave("Vas a cambiar el modelo de tu agente", { "Content-Type": "application/json" }), body: cuerpo })).then((r) => { if (!r.ok) void leer(); }).catch(() => void leer());
  }

  function pintar() {
    const foco = panel.contains(document.activeElement) ? document.activeElement.dataset.foco : null;
    const { auto, modelo, esfuerzo } = c.ajustes; const { ahora, otros } = catalogo(c.modelos); const elegido = c.modelos.find((m) => m.id === modelo); const verOtros = masModelos || (!auto && otros.some((m) => m.id === modelo));
    const lista = el("div", "fj-quien__lista", null, { role: "radiogroup", "aria-label": "Modelo" });
    const fila = (id, nombre, nota, si, al) => { const b = boton("", "fj-quien__fila", al, { role: "radio", "aria-checked": String(si), "data-foco": id }); b.append(el("span", "fj-quien__nombre", nombre)); if (nota) b.append(el("span", "fj-quien__nota", nota)); return b; };
    lista.append(fila("auto", "Automático", "Rápido para un retoque, a fondo para una pieza nueva", auto, () => ajustar({ auto: true })));
    for (const m of [...ahora, ...(verOtros ? otros : [])]) lista.append(fila(m.id, m.nombre, null, !auto && m.id === modelo, () => ajustar({ auto: false, modelo: m.id })));
    if (otros.length && !verOtros) lista.append(boton("Más modelos", "fj-quien__mas", () => { masModelos = true; pintar(); }));
    lista.addEventListener("keydown", (e) => { const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); const l = [...lista.querySelectorAll("[role=radio]")]; const b = l[(l.indexOf(document.activeElement) + d + l.length) % l.length]; b.focus(); });
    const partes = [lista];

    const niveles = nivelesDe(elegido);
    if (!auto && niveles.length > 1) {
      const n = nivelValido(elegido, esfuerzo); const caja = el("label", "fj-quien__esfuerzo"); const alto = el("output", "", NIVELES[n]); const cab = el("span", ""); cab.append(el("span", "", "Cuánto lo piensa"), alto);
      const r = el("input", "", null, { type: "range", min: "0", max: String(niveles.length - 1), step: "1", value: String(niveles.indexOf(n)), "aria-valuetext": NIVELES[n], "data-foco": "esfuerzo" });
      const puntos = el("span", "fj-quien__puntos", null, { "aria-hidden": "true" }); puntos.append(...niveles.map(() => el("i")));
      r.addEventListener("input", () => { const x = niveles[r.valueAsNumber]; alto.textContent = NIVELES[x]; r.setAttribute("aria-valuetext", NIVELES[x]); }); r.addEventListener("change", () => ajustar({ esfuerzo: niveles[r.valueAsNumber] }));
      caja.append(cab, r, puntos); partes.push(caja);
    }

    const gasto = consumo(c.uso, c.ahora);
    if (gasto.length) {
      const g = el("dl", "fj-quien__uso"); for (const x of gasto) { const barra = el("dd", x.justo ? "es-justo" : ""); const b = el("span", "fj-quien__barra"); b.style.setProperty("--parte", x.parte); barra.append(b, el("span", "", x.vuelve)); const t = el("dt"); t.append(el("span", "", x.nombre), el("span", "", x.texto)); g.append(t, barra); } partes.push(g);
    }

    const pie = el("footer"); const dos = el("div"); dos.append(el("span", "", deQuien(c.cuenta)), el("span", "", c.version ? `Claude Code ${c.version}${c.bajando !== null ? ", actualizándose" : ""}` : ""));
    pie.append(dos, c.cuenta?.tipo === "propia" ? boton("Usar la de este equipo", "fj-btn fj-btn--ghost", () => void salir()) : boton("Conectar otra", "fj-btn fj-btn--ghost", () => void conectar())); partes.push(pie);
    panel.replaceChildren(...partes); if (foco) panel.querySelector(`[data-foco="${CSS.escape(foco)}"]`)?.focus();
  }
  function mostrar() { if (!c) return; panel.hidden = false; abre.setAttribute("aria-expanded", "true"); pintar(); panel.querySelector("[aria-checked=true]")?.focus(); void leer(); document.addEventListener("pointerdown", fuera, true); }
  function cerrar() { panel.hidden = true; abre.setAttribute("aria-expanded", "false"); document.removeEventListener("pointerdown", fuera, true); }
  const fuera = (e) => { if (!panel.contains(e.target) && !abre.contains(e.target)) cerrar(); };
  panel.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Escape") { cerrar(); abre.focus(); } });

  // ---------------------------------------------------------------- la cuenta
  async function pedir(cuerpo, motivo) {
    const r = await fetch("/agente/claude/cuenta", { method: "POST", headers: await cabecerasConClave(motivo, { "Content-Type": "application/json" }), body: JSON.stringify(cuerpo) });
    const d = await r.json().catch(() => null); if (!r.ok) throw new Error(typeof d?.detail === "string" ? d.detail : `Forja respondió ${r.status}`); return d;
  }
  async function salir() { cerrar(); try { await pedir({ que: "salir" }, "Vas a quitar la cuenta de Claude de Forja"); } catch { /* cancelado */ } void leer(); }

  /** Sin terminal: una página de Claude para dar permiso, y un código que se pega aquí. */
  async function conectar() {
    cerrar(); const d = el("dialog", "fj-dialogo fj-cuenta", null, { "aria-label": "Conectar tu cuenta de Claude" }); document.body.append(d); let hecho = false;
    d.addEventListener("close", () => { d.remove(); if (!hecho) void pedir({ que: "dejar" }, "").catch(() => {}); void leer(); });
    const f = el("form", "fj-dialogo__form fj-cuenta__form"); const aviso = el("p", "fj-cuenta__aviso", null, { role: "status" }); const abrir = el("a", "fj-btn fj-btn--primary", "Abrir Claude", { target: "_blank", rel: "noopener noreferrer", "aria-disabled": "true" }); const campo = el("input", "fj-input", null, { type: "text", autocomplete: "off", spellcheck: "false", "aria-label": "Código de Claude", placeholder: "Pega aquí el código" });
    const listo = el("button", "fj-btn fj-btn--primary", "Conectar", { type: "submit" }); listo.disabled = true; const pasos = el("ol", "fj-cuenta__pasos"); const paso = (t, n) => { const li = el("li"); li.append(el("span", "", t), n); return li; }; const pie = el("div", "fj-dialogo__acciones"); pie.append(boton("Cerrar", "fj-btn", () => d.close()), listo);
    pasos.append(paso("Da permiso con la cuenta que quieras usar.", abrir), paso("Claude te enseña un código. Cópialo.", campo));
    f.append(el("h2", "", "Conecta tu cuenta de Claude"), el("p", "fj-cuenta__entrada", "Forja tendrá su propia sesión, aparte de la de este equipo, y la renovará sola."), pasos, aviso, pie); d.append(f);
    campo.addEventListener("input", () => { listo.disabled = !campo.value.trim(); });
    f.addEventListener("submit", async (e) => {
      e.preventDefault(); const codigo = campo.value.replace(/\s+/g, ""); if (!codigo) return; listo.disabled = true; aviso.className = "fj-cuenta__aviso"; aviso.textContent = "Comprobando con Claude";
      try { await pedir({ que: "codigo", codigo }, "Vas a conectar tu cuenta de Claude"); hecho = true; d.close(); } catch (error) { aviso.classList.add("es-mal"); aviso.textContent = error.message; campo.value = ""; void enlazar(); }
    });
    async function enlazar() {
      abrir.setAttribute("aria-disabled", "true"); abrir.removeAttribute("href");
      try { const r = await pedir({ que: "entrar" }, "Vas a conectar tu cuenta de Claude"); const url = enlaceSeguro(r.enlace); if (!url) throw new Error("Claude no dio un enlace válido. Prueba de nuevo."); abrir.href = url; abrir.removeAttribute("aria-disabled"); return true; } catch (error) { if (error.cancelado) { d.close(); return false; } aviso.classList.add("es-mal"); aviso.textContent = error.message; return true; }
    }
    if (await enlazar()) { d.showModal(); abrir.focus(); }
  }
  void leer();
  return { abre, panel, leer, conectar, get claude() { return c; } };
}
