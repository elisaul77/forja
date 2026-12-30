// Forja — soltar archivos en cualquier parte de la ventana (ADR 0048).

const VALIDO = /\.(step|stp|stl)$/i;

/** `alSoltar(archivos)` recibe solo los STEP y STL. */
export function montarSoltar({ alSoltar }) {
  const capa = document.createElement("div");
  capa.className = "fj-soltar";
  capa.hidden = true;
  const texto = document.createElement("p");
  capa.append(texto);
  document.body.append(capa);
  const conArchivos = (ev) => [...(ev.dataTransfer?.types ?? [])].includes("Files");
  let dentro = 0;
  const quitar = () => { dentro = 0; capa.hidden = true; capa.classList.remove("is-error"); };

  window.addEventListener("dragenter", (ev) => {
    if (!conArchivos(ev) || document.querySelector("dialog[open]")) return;
    ev.preventDefault();
    dentro++;
    const cuantos = ev.dataTransfer.items?.length ?? 1;
    texto.textContent = cuantos > 1 ? `Suelta para poner ${cuantos} piezas en el banco` : "Suelta para ponerla en el banco";
    capa.hidden = false;
  });
  window.addEventListener("dragover", (ev) => { if (!capa.hidden) { ev.preventDefault(); ev.dataTransfer.dropEffect = "copy"; } });
  window.addEventListener("dragleave", () => { if (!capa.hidden && --dentro <= 0) quitar(); });
  window.addEventListener("drop", (ev) => {
    if (capa.hidden) return;
    ev.preventDefault();
    const buenos = [...ev.dataTransfer.files].filter((f) => VALIDO.test(f.name));
    quitar();
    if (buenos.length) { alSoltar(buenos); return; }
    texto.textContent = "La Forja solo abre archivos STEP y STL";
    capa.classList.add("is-error");
    capa.hidden = false;
    setTimeout(quitar, 1800);
  });
}
