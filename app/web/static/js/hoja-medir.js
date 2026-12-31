// Forja — la hoja de medir, lista para imprimir (ADR 0054).
import { svgHoja } from "./marcas-core.js?v=20261208";
const svg = svgHoja();
document.getElementById("hoja").innerHTML = svg; // generado aquí mismo, sin nada de fuera
document.getElementById("bajar").href = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
document.getElementById("imprimir").addEventListener("click", () => window.print());
