// Forja — selector «Puesta | Plato» (ADR 0043): las mismas piezas del documento,
// colocadas de otra forma. La primera disposición es la principal, donde viven notas,
// cotas y ediciones; las demás son de solo vista.

/** `plato_1` -> `Plato 1`. */
export function rotuloDisposicion(nombre) {
  const texto = String(nombre).replaceAll("_", " ").trim();
  return texto.charAt(0).toLocaleUpperCase("es") + texto.slice(1);
}

/** Fila del informe para lo que se está viendo (`null` = la principal). */
export function filaDisposicion(informe, actual) {
  const nombre = actual ?? informe?.principal;
  return informe?.disposiciones?.find(fila => fila.nombre === nombre) ?? null;
}

const enumerar = nombres => {
  const visibles = nombres.slice(0, 4);
  const resto = nombres.length - visibles.length;
  return visibles.join(", ") + (resto > 0 ? ` y ${resto} más` : "");
};

/** Frase bajo los botones: qué falta aquí y qué pieza flexible no coincide. */
export function textoDisposicion(informe, actual) {
  const fila = filaDisposicion(informe, actual);
  if (!fila) return { texto: "", aviso: false };
  const frases = [];
  if (fila.ausentes.length) frases.push(`Aquí no está: ${enumerar(fila.ausentes)}`);
  for (const d of informe.desajustes) frases.push(`${d.pieza} no coincide entre disposiciones (${d.motivo})`);
  if (informe.sin_usar.length) frases.push(`Sin colocar en ninguna: ${enumerar(informe.sin_usar)}`);
  if (actual && actual !== informe.principal) frases.push("Solo vista: las notas y los cambios se hacen en " + rotuloDisposicion(informe.principal));
  return { texto: frases.join(" · "), aviso: informe.desajustes.length > 0 };
}

/** Ficha para la barra de estado con las medidas de lo que se ve. */
export function fichaEnDisposicion(ficha, actual) {
  const fila = actual ? filaDisposicion(ficha.disposiciones, actual) : null;
  return fila ? { ...ficha, bbox: fila.bbox, volumen: fila.volumen, solidos: fila.solidos } : ficha;
}

/** Selector flotante del visor. `alElegir(nombre)` recibe la disposición pulsada. */
export function crearSelectorDisposicion(doc, alElegir) {
  const caja = doc.createElement("div");
  caja.className = "fj-disposiciones";
  caja.hidden = true;
  const botones = doc.createElement("div");
  botones.className = "fj-disposiciones__botones";
  botones.setAttribute("role", "group");
  botones.setAttribute("aria-label", "Disposición de las piezas");
  const nota = doc.createElement("p");
  nota.className = "fj-disposiciones__nota";
  nota.setAttribute("role", "status");
  caja.append(botones, nota);
  const actualizar = (ficha, actual, ocupado = false) => {
    const informe = ficha?.disposiciones;
    const suelto = ficha?.aviso_disposiciones ?? "";
    caja.hidden = !informe && !suelto;
    botones.hidden = !informe;
    botones.replaceChildren();
    for (const fila of informe?.disposiciones ?? []) {
      const boton = doc.createElement("button");
      boton.type = "button";
      boton.className = "fj-btn";
      boton.textContent = rotuloDisposicion(fila.nombre);
      boton.setAttribute("aria-pressed", String(fila.nombre === (actual ?? informe.principal)));
      boton.disabled = ocupado;
      boton.addEventListener("click", () => alElegir(fila.nombre));
      botones.append(boton);
    }
    const { texto, aviso } = informe ? textoDisposicion(informe, actual) : { texto: suelto, aviso: true };
    nota.textContent = ocupado ? "Colocando las piezas…" : texto;
    nota.hidden = !nota.textContent;
    nota.classList.toggle("is-aviso", aviso && !ocupado);
  };
  return { caja, actualizar };
}
