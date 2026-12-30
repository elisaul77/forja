// La cinta viva (ADR 0047), parte pura: qué se ha señalado, qué se le puede hacer y qué quiere decir una frase.
import assert from "node:assert/strict";
import test from "node:test";
import {
  ajustarValor, aristaBajoCursor, claseDe, describir, futurosDe, giroHacia, iman, interpretar, leerEnsayo, mover,
  textoEncargo, textoVolumen,
} from "../../app/web/static/js/futuros-core.js";
import { ACCIONES } from "../../app/web/static/js/toolbar-actions.js";

const huella = (tipo, subtipo, centroide, direccion, medida) => ({ tipo, subtipo, centroide, direccion, medida });
const recta = (a, b) => {
  const d = b.map((c, i) => c - a[i]); const l = Math.hypot(...d);
  return { huella: huella("arista", "LINE", a.map((c, i) => (c + b[i]) / 2), d.map((c) => c / l), l), puntos: [a, b] };
};
const circulo = (c, radio) => ({
  huella: huella("arista", "CIRCLE", c, [0, 0, 1], 2 * Math.PI * radio), radio,
  puntos: Array.from({ length: 33 }, (_, i) => [c[0] + radio * Math.cos(i * Math.PI / 16), c[1] + radio * Math.sin(i * Math.PI / 16), c[2]]),
});
// Placa de 40 × 20 × 5 con un agujero de Ø 6 centrado en (10, 10).
const topo = {
  aristas: [recta([0, 0, 5], [40, 0, 5]), recta([40, 0, 5], [40, 20, 5]), recta([40, 20, 5], [0, 20, 5]), recta([0, 20, 5], [0, 0, 5]), circulo([10, 10, 5], 3), circulo([10, 10, 0], 3)],
  caras: [
    { huella: huella("cara", "PLANE", [20.4, 10, 5], [0, 0, 1], 771.7), contorno: [0, 1, 2, 3], huecos: [4] },
    { huella: huella("cara", "CYLINDER", [10, 10, 2.5], [0, 0, 1], 94.2), contorno: [4, 5], huecos: [], radio: 3, eje: [0, 0, 1], centro: [10, 10, 2.5], largo: 5, hueco: true, completo: true },
  ],
};
const caja = { min: [0, 0, 0], tam: [40, 20, 5], diagonal: 45 };
const enCara = (punto = [30, 12.34, 5]) => ({ pieza: "placa", topo, cara: topo.caras[0], punto, normal: [0, 0, 1], caja, hondo: 5 });
const enArista = (i) => ({ pieza: "placa", topo, arista: topo.aristas[i], punto: topo.aristas[i].puntos[0], normal: [0, 0, 1], caja });
const enAgujero = { ...enCara([13, 10, 4]), cara: topo.caras[1], normal: [-1, 0, 0] };
const futuro = (sel, id) => futurosDe(sel).find((f) => f.id === id);

test("lo señalado se dice con las medidas que uno buscaría", () => {
  assert.deepEqual(describir(enCara()), { titulo: "Cara plana", detalle: "40 × 20 mm" });
  assert.deepEqual(describir(enArista(0)), { titulo: "Arista", detalle: "40 mm" });
  assert.deepEqual(describir(enArista(4)), { titulo: "Borde redondo", detalle: "Ø 6 mm" });
  assert.equal(describir(enAgujero).titulo, "Agujero");
  assert.equal(claseDe({ normal: [0, 0, 1] }), "malla");
});

test("el imán lleva al centro de un borde redondo o de la cara, y si no redondea a medio milímetro o menos", () => {
  assert.deepEqual(iman(enCara([11, 9, 5])), { punto: [10, 10, 5], centrado: true });
  assert.deepEqual(iman(enCara([21, 10.5, 5])).centrado, true);
  assert.deepEqual(iman(enCara()), { punto: [30, 12.3, 5], centrado: false });
});

test("los útiles entran por la cara, perpendiculares, y sobresalen para no dejar piel", () => {
  assert.deepEqual(giroHacia([0, 0, 1]), [0, 0, 0]);
  assert.deepEqual(giroHacia([1, 0, 0]), [0, 90, 0]);
  assert.deepEqual(giroHacia([0, -1, 0]), [0, 90, -90]);
  const [op] = futuro(enCara(), "agujero").operaciones(5);
  assert.equal(op.kind, "subtract");
  assert.equal(op.size[0], 5);
  const arriba = op.center[2] + op.size[2] / 2;
  assert.ok(arriba > 5 && arriba < 5.2, `${arriba}`);
  assert.ok(op.center[2] - op.size[2] / 2 < 0, "atraviesa la pieza");
  const [paso, cabeza] = futuro(enCara(), "tornillo").operaciones("M3");
  assert.equal(paso.size[0], 3.4);
  assert.equal(cabeza.size[0], 6.5);
});

test("un agujero se agranda quitando y se estrecha poniendo, sin tocar el resto", () => {
  const f = futuro(enAgujero, "diametro");
  assert.equal(f.operaciones(8)[0].kind, "subtract");
  const [tubo] = f.operaciones(4);
  assert.deepEqual([tubo.kind, tubo.primitive, tubo.size], ["union", "tube", [7, 4, 5]]);
  assert.notEqual(ajustarValor(f.valor, 6), 6, "la misma medida no cambia nada");
  assert.deepEqual(futuro(enAgujero, "avellanar").operaciones(12)[0].center, [10, 10, 2]);
  assert.ok(futuro(enArista(4), "tapar"), "desde su borde también se llega al agujero");
});

test("solo se proponen tornillos que caben", () => {
  const estrecha = enCara();
  estrecha.topo = { ...topo, aristas: topo.aristas.map((a) => ({ ...a, puntos: a.puntos.map(([x, y, z]) => [x, y * 0.3, z]) })) };
  assert.deepEqual(futuro(estrecha, "tornillo").valor.opciones, ["M2"]);
});

test("las frases se entienden sobre lo señalado", () => {
  const casos = [
    ["hazle un agujero de 5", "agujero", 5], ["un agujero de 6 mm con 3 de fondo", "agujero-ciego", 6], ["Tornillo M4 con cabeza hundida", "tornillo", "M4"],
    ["redondea los bordes 2 mm", "redondear-contorno", 2], ["más alta 1 cm", "alargar", 10], ["quita 3 mm", "rebajar", 3],
    ["vacíala con pared de 1,5", "vaciar", 1.5], ["córtala por la mitad", "partir", 50], ["hazla al 150%", "escalar", 150], ["inserto m3", "inserto", "M3"],
  ];
  for (const [frase, id, valor] of casos) {
    const r = interpretar(frase, enCara());
    assert.deepEqual([r.tipo, r.futuro?.id, r.valor], ["futuro", id, valor], frase);
  }
  assert.equal(interpretar("hazlo de 8", enAgujero).futuro.id, "diametro");
  assert.equal(interpretar("más pequeño", enAgujero).futuro.id, "estrechar");
  const [ciego] = interpretar("agujero de 6 con 3 de fondo", enCara()).futuro.operaciones(6);
  assert.ok(Math.abs(ciego.center[2] - ciego.size[2] / 2 - 2) < 1e-6, "llega a 3 mm de la cara");
});

test("sin saber dónde, pregunta; lo que ya existe lo lanza; y lo demás es para el agente", () => {
  assert.equal(interpretar("agujero de 5").tipo, "senalar");
  assert.equal(interpretar("escala 120 %", null, { pieza: "placa", caja }).futuro.id, "escalar");
  for (const [frase, id] of [["¿cuánto aguanta?", "insp-prueba"], ["hazla más ligera", "insp-aligerar"], ["¿cómo se mueve?", "ens-vida"], ["ponle un motor", "ens-vida"], ["¿funciona el mecanismo?", "ens-vida"], ["quita el material que sobra", "insp-aligerar"], ["quiero verla en mi mesa", "vista-espacio"], ["sácame el pdf", "planos-generar"], ["deshaz eso", "hist-deshacer"]]) {
    assert.deepEqual(interpretar(frase, enCara()), { tipo: "accion", id }, frase);
  }
  assert.equal(interpretar("ponle un gancho para colgarla", enCara()).tipo, "encargo");
  assert.equal(interpretar("  "), null);
  assert.match(textoEncargo("ponle un gancho", enCara()), /^ponle un gancho\n\nSeñalado: cara plana \(40 × 20 mm\)\.$/);
});

test("toda frase hecha lleva a una acción que existe y funciona", () => {
  const frases = ["aguanta", "simular impresion", "orca", "stl", "exportar", "dxf", "plano", "manual", "explosion", "telefono", "seccion", "transparente",
    "vitrina", "como se hizo", "cuanto pesa", "medir", "encaje", "deshacer", "rehacer", "historial"];
  for (const frase of frases) {
    const r = interpretar(frase);
    assert.equal(r.tipo, "accion", frase);
    assert.equal(ACCIONES.find((a) => a.id === r.id)?.estado, "listo", `${frase} -> ${r.id}`);
  }
});

test("un número escrito no se cambia en silencio", () => {
  const r = interpretar("agujero de 900", enCara());
  assert.equal(r.pedido, 900);
  assert.equal(r.valor, r.futuro.valor.max);
});

test("arrastrar mueve por pasos y respeta el tope que midió el servidor", () => {
  const valor = { min: 0.2, max: 10, paso: 0.5 };
  assert.equal(mover(valor, 2, 3), 3.5);
  assert.equal(mover(valor, 2, -9), 0.2);
  assert.equal(mover({ ...valor, tope: 3.2 }, 3, 4), 3.2);
  assert.equal(mover({ opciones: ["M2", "M3", "M4"] }, "M3", 5), "M4");
});

test("el volumen se dice en la unidad que se entiende", () => {
  assert.equal(textoVolumen(1000, 1000), "mismo material");
  assert.equal(textoVolumen(1000, 660), "−340 mm³");
  assert.equal(textoVolumen(0, 1200), "+1,2 cm³");
});

test("la arista bajo el cursor es la más cercana dentro del radio", () => {
  const lineas = [[[0, 0], [100, 0]], [[0, 10], [100, 10]]];
  assert.equal(aristaBajoCursor(50, 7, lineas, 9), 1);
  assert.equal(aristaBajoCursor(50, 40, lineas, 9), -1);
});

test("abre el sobre FJE1 y rechaza cualquier otro", () => {
  const cabecera = Buffer.from(JSON.stringify({ triangulos: 1 }).padEnd(20));
  const datos = Buffer.alloc(8 + 20 + 36 + 1);
  datos.write("FJE1"); datos.writeUInt32LE(20, 4); cabecera.copy(datos, 8);
  datos.writeFloatLE(7, 28); datos[64] = 1;
  const r = leerEnsayo(datos.buffer.slice(datos.byteOffset, datos.byteOffset + datos.length));
  assert.deepEqual([r.cabecera.triangulos, r.posiciones.length, r.posiciones[0], r.nuevos[0]], [1, 9, 7, 1]);
  assert.throws(() => leerEnsayo(new ArrayBuffer(16)));
});
