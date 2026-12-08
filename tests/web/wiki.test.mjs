// Comprobacion de la wiki (docs/wiki/): protocolo en docs/wiki/protocolo.md, seccion 3.
// Sin dependencias; solo lectura (el repo se monta :ro). Corre en `scripts/test.sh web`.
//
// Estructura: funciones puras (parseFrontmatter, requiredSections, extractLinks,
// toolsFromServerPy, ...) probadas con casos de fixture que provocan cada fallo,
// y despues un recorrido del arbol real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, resolve, dirname, relative, basename } from "node:path";

const RAIZ = resolve(import.meta.dirname, "..", "..");
const WIKI = join(RAIZ, "docs", "wiki");

// ---------------------------------------------------------------- vocabulario
const TIPOS = ["indice", "guia", "referencia", "arquitectura", "decision", "operacion",
  "bitacora", "iniciativa", "producto", "protocolo", "redireccion"];
const ESTADOS = ["vigente", "borrador", "obsoleta"];
const ESTADOS_DECISION = ["propuesta", "aceptada", "sustituida"];
const REQUIERE_FUENTES = ["referencia", "arquitectura", "operacion", "guia"];
const CAMPOS_BITACORA = ["fecha", "agente", "detectado_por", "severidad", "regla_en"];
const VOCAB_BITACORA = {
  agente: ["conductor", "planning", "implement", "review", "codex", "docs"],
  detectado_por: ["usuario", "review", "prueba", "el-propio-agente"],
  severidad: ["molestia", "retrabajo", "riesgo-datos", "riesgo-seguridad"],
  regla_en: ["agents-md", "prueba", "guarda-script", "producto", "skill", "protocolo", "solo-bitacora"],
};
const SECCIONES = {
  guia: ["Para qué sirve", "Antes de empezar", "Pasos", "Qué puede salir mal", "Ver también"],
  referencia: ["Qué es", "Contrato", "Límites", "Ejemplo", "Ver también"],
  arquitectura: ["Resumen", "Diagrama", "Piezas y responsabilidades", "Invariantes", "Ver también"],
  decision: ["Contexto", "Decisión", "Alternativas consideradas", "Consecuencias"],
  operacion: ["Síntoma", "Diagnóstico", "Acción", "Comprobación"],
  bitacora: ["Qué pasó", "Causa", "Cómo se detectó", "Regla que deja", "Evidencia"],
  iniciativa: ["Qué se pidió", "Qué se entregó", "Qué se descartó y por qué", "Lecciones"],
};
// Plantillas que existen (una por tipo con secciones obligatorias, mas producto, libre).
const PLANTILLAS = [...Object.keys(SECCIONES), "producto"];

// ------------------------------------------------------------- funciones puras
export function parseFrontmatter(texto) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(texto);
  if (!m) return null;
  const fm = {};
  for (const linea of m[1].split(/\r?\n/)) {
    if (!linea.trim()) continue;
    const kv = /^([a-z_]+):\s*(.*)$/.exec(linea);
    if (!kv) throw new Error(`linea de frontmatter no valida: «${linea}»`);
    fm[kv[1]] = kv[2].trim();
  }
  return { fm, cuerpo: m[2] };
}

export function requiredSections(tipo) {
  return SECCIONES[tipo] ?? [];
}

// Quita bloques de codigo (``` ... ```) y codigo en linea antes de buscar enlaces.
function sinCodigo(md) {
  return md.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
}

export function extractLinks(md) {
  const salida = [];
  const re = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let m;
  const limpio = sinCodigo(md);
  while ((m = re.exec(limpio))) {
    const destino = m[1];
    if (/^[a-z][a-z0-9+.-]*:/i.test(destino) || destino.startsWith("#")) continue;
    salida.push(destino.split("#")[0].split("?")[0]);
  }
  return salida.filter(Boolean);
}

export function headings2(md) {
  return [...sinCodigo(md).matchAll(/^##\s+(.+?)\s*$/gm)].map((m) => m[1]);
}

// "Contrato (tabla)" cuenta como "Contrato": se compara por prefijo de la etiqueta.
function normalizaSeccion(h) {
  return h.replace(/\s*[(—-].*$/, "").trim();
}

export function toolsFromServerPy(src) {
  const nombres = new Set();
  for (const m of src.matchAll(/servidor\.tool\(\s*name="([a-z_]+)"/g)) nombres.add(m[1]);
  for (const bloque of src.matchAll(/for name in \(([^)]*)\):/g)) {
    for (const n of bloque[1].matchAll(/"([a-z_]+)"/g)) nombres.add(n[1]);
  }
  return nombres;
}

export function toolsFromHttpTest(src) {
  const m = /_TOOLS\s*=\s*\{([\s\S]*?)\n\}/.exec(src);
  if (!m) throw new Error("no encuentro _TOOLS en tests/test_mcp_http.py");
  return new Set([...m[1].matchAll(/"([a-z_]+)"/g)].map((x) => x[1]));
}

export function toolsFromTable(md) {
  const nombres = new Set();
  for (const linea of md.split(/\r?\n/)) {
    const m = /^\|\s*`([a-z_]+)`\s*\|/.exec(linea);
    if (m) nombres.add(m[1]);
  }
  return nombres;
}

export function diffSets(esperado, real) {
  return {
    sobran: [...real].filter((x) => !esperado.has(x)).sort(),
    faltan: [...esperado].filter((x) => !real.has(x)).sort(),
  };
}

export function toolCountMentions(md) {
  return [...sinCodigo(md).matchAll(/(\d+)(?:\s|%20)+herramientas/g)].map((m) => Number(m[1]));
}

export function hoy() {
  return new Date().toISOString().slice(0, 10);
}

function fechaValida(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Valida una pagina. `existe(rutaRelativaARaiz)` se inyecta para poder usar fixtures. */
export function checkPage(nombre, texto, { esPlantilla = false, existe = () => true, dirPagina = "" } = {}) {
  const errores = [];
  let pf;
  try {
    pf = parseFrontmatter(texto);
  } catch (e) {
    return [`${nombre}: ${e.message}`];
  }
  if (!pf) return [`${nombre}: falta el frontmatter (--- ... ---)`];
  const { fm, cuerpo } = pf;
  for (const c of ["tipo", "titulo", "estado"]) {
    if (!fm[c]) errores.push(`${nombre}: falta el campo «${c}»`);
  }
  if (fm.tipo && !TIPOS.includes(fm.tipo)) errores.push(`${nombre}: tipo «${fm.tipo}» fuera del vocabulario`);
  if (fm.estado) {
    const validos = fm.tipo === "decision" ? ESTADOS_DECISION : ESTADOS;
    if (!validos.includes(fm.estado)) errores.push(`${nombre}: estado «${fm.estado}» fuera del vocabulario (${validos.join(" | ")})`);
  }
  if (fm.tipo !== "redireccion") {
    if (!fm.revisado) errores.push(`${nombre}: falta el campo «revisado»`);
    else if (!esPlantilla) {
      if (!fechaValida(fm.revisado)) errores.push(`${nombre}: revisado «${fm.revisado}» no es una fecha AAAA-MM-DD valida`);
      else if (fm.revisado > hoy()) errores.push(`${nombre}: revisado «${fm.revisado}» esta en el futuro`);
    }
  }
  if (REQUIERE_FUENTES.includes(fm.tipo)) {
    if (!fm.fuentes) errores.push(`${nombre}: el tipo «${fm.tipo}» requiere «fuentes»`);
    else if (!esPlantilla) {
      for (const f of fm.fuentes.split(",").map((s) => s.trim()).filter(Boolean)) {
        if (!existe(f)) errores.push(`${nombre}: la fuente «${f}» no existe`);
      }
    }
  }
  if (fm.tipo === "redireccion") {
    if (!fm.destino) errores.push(`${nombre}: la redireccion no tiene «destino»`);
    else if (!esPlantilla && !existe(join(dirPagina, fm.destino))) errores.push(`${nombre}: el destino «${fm.destino}» no existe`);
  }
  if (fm.tipo === "bitacora") {
    for (const c of CAMPOS_BITACORA) {
      if (!fm[c]) errores.push(`${nombre}: la bitacora requiere el campo «${c}»`);
      else if (!esPlantilla && VOCAB_BITACORA[c] && !VOCAB_BITACORA[c].includes(fm[c])) {
        errores.push(`${nombre}: ${c} «${fm[c]}» fuera del vocabulario`);
      }
    }
  }
  const req = requiredSections(fm.tipo);
  if (req.length) {
    const presentes = headings2(cuerpo).map(normalizaSeccion);
    for (const s of req) {
      if (!presentes.includes(s)) errores.push(`${nombre}: falta la seccion «## ${s}»`);
    }
    if (esPlantilla) {
      for (const p of presentes) {
        if (!req.includes(p)) errores.push(`${nombre}: la plantilla tiene una seccion que no es obligatoria: «## ${p}»`);
      }
    }
  }
  if (fm.tipo === "arquitectura" && !esPlantilla && !/```mermaid/.test(cuerpo)) {
    errores.push(`${nombre}: una pagina de arquitectura necesita al menos un bloque Mermaid`);
  }
  return errores;
}

/** Comprueba los enlaces relativos de un archivo. */
export function checkLinks(nombre, texto, dirArchivo, existe) {
  const errores = [];
  for (const destino of extractLinks(texto)) {
    const ruta = join(dirArchivo, destino);
    if (/(^|\/)plans(\/|$)/.test(ruta) || /^plans(\/|$)/.test(destino)) {
      errores.push(`${nombre}: enlace a plans/ (privado): ${destino}`);
    } else if (!existe(ruta)) {
      errores.push(`${nombre}: enlace roto: ${destino}`);
    }
  }
  return errores;
}

export function checkAdrIndex(textoIndice, adrs) {
  const enlaces = new Set(extractLinks(textoIndice).map((l) => basename(l)));
  return adrs.filter((a) => !enlaces.has(a)).map((a) => `decisiones.md: falta el ADR ${a}`);
}

export function checkToolSets(tabla, servidor, pruebaHttp) {
  const errores = [];
  const a = diffSets(servidor, tabla);
  if (a.sobran.length) errores.push(`mcp-herramientas.md: sobran respecto a server.py: ${a.sobran.join(", ")}`);
  if (a.faltan.length) errores.push(`mcp-herramientas.md: faltan respecto a server.py: ${a.faltan.join(", ")}`);
  const b = diffSets(pruebaHttp, servidor);
  if (b.sobran.length) errores.push(`server.py registra herramientas que tests/test_mcp_http.py no fija: ${b.sobran.join(", ")}`);
  if (b.faltan.length) errores.push(`tests/test_mcp_http.py fija herramientas que server.py no registra: ${b.faltan.join(", ")}`);
  return errores;
}

export function checkToolCount(nombre, texto, cuenta) {
  return toolCountMentions(texto)
    .filter((n) => n !== cuenta)
    .map((n) => `${nombre}: dice «${n} herramientas» pero Forja registra ${cuenta}`);
}

// -------------------------------------------------------- utilidades del arbol
function recorre(dir, salida = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) recorre(p, salida);
    else if (e.name.endsWith(".md")) salida.push(p);
  }
  return salida;
}
const rel = (p) => relative(RAIZ, p);
const leer = (p) => readFileSync(p, "utf8");
const existeEnRepo = (r) => existsSync(join(RAIZ, r));

// Indice de seccion: README.md mas cercano (en el mismo directorio o por encima).
function indiceDe(pagina) {
  let dir = dirname(pagina);
  if (basename(pagina) === "README.md") dir = dirname(dir);
  while (dir.startsWith(WIKI)) {
    const candidato = join(dir, "README.md");
    if (existsSync(candidato) && candidato !== pagina) return candidato;
    dir = dirname(dir);
  }
  return null;
}

// Cosas que el protocolo exige pero que F3 todavia no ha migrado. Cada una tiene su
// propio test `todo` mas abajo: se ejecuta y se ve en la salida, pero no rompe la suite.
const PENDIENTE_F3 = {
  "README.md": "F3 reescribe el README: cuenta de herramientas desactualizada y secciones por fase",
};

// =========================================================== casos de fixture
test("fixture: pagina sin «revisado» falla nombrando el archivo", () => {
  const md = "---\ntipo: producto\ntitulo: X\nestado: vigente\n---\ncuerpo\n";
  const e = checkPage("docs/wiki/x.md", md);
  assert.deepEqual(e, ["docs/wiki/x.md: falta el campo «revisado»"]);
});

test("fixture: tipo y estado fuera de vocabulario fallan", () => {
  const md = "---\ntipo: cosa\ntitulo: X\nestado: listo\nrevisado: 2026-01-01\n---\n";
  const e = checkPage("p.md", md);
  assert.ok(e.some((x) => x.includes("tipo «cosa»")));
  assert.ok(e.some((x) => x.includes("estado «listo»")));
});

test("fixture: sin frontmatter y revisado futuro o invalido", () => {
  assert.match(checkPage("p.md", "# hola")[0], /falta el frontmatter/);
  const fut = "---\ntipo: producto\ntitulo: X\nestado: vigente\nrevisado: 2999-01-01\n---\n";
  assert.match(checkPage("p.md", fut)[0], /futuro/);
  const mal = "---\ntipo: producto\ntitulo: X\nestado: vigente\nrevisado: 2026-13-45\n---\n";
  assert.match(checkPage("p.md", mal)[0], /no es una fecha/);
});

test("fixture: faltan secciones obligatorias y fuentes inexistentes", () => {
  const md = "---\ntipo: referencia\ntitulo: X\nestado: vigente\nrevisado: 2026-01-01\nfuentes: no/existe.py\n---\n## Qué es\n";
  const e = checkPage("r.md", md, { existe: () => false });
  assert.ok(e.some((x) => x.includes("fuente «no/existe.py»")));
  assert.ok(e.some((x) => x.includes("falta la seccion «## Contrato»")));
  assert.ok(!e.some((x) => x.includes("«## Qué es»")));
});

test("fixture: una pagina de arquitectura sin Mermaid falla", () => {
  const md = "---\ntipo: arquitectura\ntitulo: X\nestado: vigente\nrevisado: 2026-01-01\nfuentes: a\n---\n" +
    SECCIONES.arquitectura.map((s) => `## ${s}\n`).join("");
  assert.ok(checkPage("a.md", md).some((x) => x.includes("Mermaid")));
});

test("fixture: redireccion con destino inexistente", () => {
  const md = "---\ntipo: redireccion\ntitulo: X\nestado: vigente\ndestino: nuevo.md\n---\nEsta página se movió a [nuevo](nuevo.md).\n";
  assert.ok(checkPage("viejo.md", md, { existe: () => false }).some((x) => x.includes("destino «nuevo.md»")));
  assert.deepEqual(checkPage("viejo.md", md, { existe: () => true }), []);
});

test("fixture: bitacora sin campos extra o con vocabulario malo", () => {
  const md = "---\ntipo: bitacora\ntitulo: X\nestado: vigente\nrevisado: 2026-01-01\nfecha: 2026-01-01\nseveridad: grave\n---\n";
  const e = checkPage("b.md", md);
  assert.ok(e.some((x) => x.includes("campo «agente»")));
  assert.ok(e.some((x) => x.includes("severidad «grave»")));
  assert.ok(e.some((x) => x.includes("falta la seccion «## Evidencia»")));
});

test("fixture: enlace roto y enlace a plans/", () => {
  const md = "[a](bueno.md) [b](roto.md) [c](../../plans/x.md) [d](https://x.y) [e](#ancla) `[f](no.md)`";
  const existe = (r) => r.endsWith("bueno.md");
  const e = checkLinks("w/p.md", md, "docs/wiki", existe);
  assert.equal(e.length, 2);
  assert.ok(e.some((x) => x.includes("enlace roto: roto.md")));
  assert.ok(e.some((x) => x.includes("plans/ (privado)")));
});

test("fixture: falta un ADR en decisiones.md", () => {
  const e = checkAdrIndex("[0001](../decisions/0001-a.md)", ["0001-a.md", "0002-b.md"]);
  assert.deepEqual(e, ["decisiones.md: falta el ADR 0002-b.md"]);
});

test("fixture: conjunto de herramientas sin `taller`", () => {
  const src = 'servidor.tool(name="estado")(t.estado)\nfor name in ("taller", "ejemplo"):\n    pass\n' +
    'servidor = MCPServer(name="forja")\n';
  const servidor = toolsFromServerPy(src);
  assert.deepEqual([...servidor].sort(), ["ejemplo", "estado", "taller"]);
  const tabla = toolsFromTable("| `estado` | x |\n| `ejemplo` | y |\n");
  const e = checkToolSets(tabla, servidor, servidor);
  assert.deepEqual(e, ["mcp-herramientas.md: faltan respecto a server.py: taller"]);
  const e2 = checkToolSets(servidor, servidor, new Set(["estado"]));
  assert.ok(e2.some((x) => x.includes("no fija: ejemplo, taller")));
});

test("fixture: cuenta de herramientas distinta", () => {
  assert.deepEqual(checkToolCount("R.md", "tiene 19 herramientas MCP y `5 herramientas`", 47),
    ["R.md: dice «19 herramientas» pero Forja registra 47"]);
  assert.deepEqual(checkToolCount("R.md", "[x](https://i/MCP-47%20herramientas-6f42c1.svg)", 47), []);
});

test("fixture: plantilla con seccion de mas", () => {
  const md = "---\ntipo: operacion\ntitulo: X\nestado: borrador\nrevisado: AAAA-MM-DD\nfuentes: a\n---\n" +
    SECCIONES.operacion.map((s) => `## ${s}\n`).join("") + "## Extra\n";
  assert.ok(checkPage("plantillas/operacion.md", md, { esPlantilla: true }).some((x) => x.includes("«## Extra»")));
});

// =============================================================== arbol real
const paginas = existsSync(WIKI) ? recorre(WIKI) : [];

test("docs/wiki existe y tiene portada, protocolo e indice de decisiones", () => {
  for (const f of ["README.md", "protocolo.md", "decisiones.md", "referencia/README.md",
    "referencia/mcp-herramientas.md"]) {
    assert.ok(existsSync(join(WIKI, f)), `falta docs/wiki/${f}`);
  }
});

test("frontmatter y secciones de cada pagina de docs/wiki", () => {
  const errores = [];
  for (const p of paginas) {
    const esPlantilla = rel(p).startsWith("docs/wiki/plantillas/");
    errores.push(...checkPage(rel(p), leer(p), { esPlantilla, existe: existeEnRepo, dirPagina: rel(dirname(p)) }));
    const lineas = leer(p).split("\n").length;
    if (lineas > 250) console.warn(`AVISO: ${rel(p)} tiene ${lineas} lineas (guia: 250 como maximo)`);
  }
  assert.deepEqual(errores, []);
});

test("las plantillas existen, una por tipo, con tipo igual al nombre", () => {
  const errores = [];
  for (const t of PLANTILLAS) {
    const p = join(WIKI, "plantillas", `${t}.md`);
    if (!existsSync(p)) { errores.push(`falta docs/wiki/plantillas/${t}.md`); continue; }
    const pf = parseFrontmatter(leer(p));
    if (!pf || pf.fm.tipo !== t) errores.push(`plantillas/${t}.md: tipo debe ser «${t}»`);
  }
  assert.deepEqual(errores, []);
});

test("enlaces de docs/wiki, README.md y AGENTS.md resuelven y no apuntan a plans/", () => {
  const errores = [];
  const archivos = [...paginas, ...["AGENTS.md"].map((f) => join(RAIZ, f))];
  for (const p of archivos) {
    errores.push(...checkLinks(rel(p), leer(p), rel(dirname(p)), existeEnRepo));
  }
  // README.md queda aparte: ver el test `todo` de PENDIENTE_F3 (sus enlaces si se comprueban aqui).
  errores.push(...checkLinks("README.md", leer(join(RAIZ, "README.md")), "", existeEnRepo));
  assert.deepEqual(errores, []);
});

test("huerfanas: cada pagina esta enlazada desde el README.md de su seccion", () => {
  const errores = [];
  for (const p of paginas) {
    if (rel(p).startsWith("docs/wiki/plantillas/")) continue; // fuera del indice por diseno
    if (rel(p) === "docs/wiki/README.md") continue;
    const idx = indiceDe(p);
    if (!idx) { errores.push(`${rel(p)}: no tiene README.md de seccion`); continue; }
    const destinos = extractLinks(leer(idx)).map((l) => resolve(dirname(idx), l));
    if (!destinos.includes(p)) errores.push(`${rel(p)}: no esta enlazada desde ${rel(idx)}`);
  }
  assert.deepEqual(errores, []);
});

test("las plantillas estan enlazadas desde el protocolo", () => {
  const destinos = extractLinks(leer(join(WIKI, "protocolo.md"))).map((l) => resolve(WIKI, l));
  const errores = PLANTILLAS.filter((t) => !destinos.includes(join(WIKI, "plantillas", `${t}.md`)))
    .map((t) => `protocolo.md: no enlaza plantillas/${t}.md`);
  assert.deepEqual(errores, []);
});

test("decisiones.md lista cada archivo de docs/decisions/", () => {
  const adrs = readdirSync(join(RAIZ, "docs", "decisions")).filter((f) => /^\d{4}-.*\.md$/.test(f));
  assert.ok(adrs.length >= 30, "esperaba al menos 30 ADR");
  assert.deepEqual(checkAdrIndex(leer(join(WIKI, "decisiones.md")), adrs), []);
});

test("deriva de contrato: herramientas MCP de la wiki = server.py = test_mcp_http.py", () => {
  const servidor = toolsFromServerPy(leer(join(RAIZ, "mcp_server", "server.py")));
  const http = toolsFromHttpTest(leer(join(RAIZ, "tests", "test_mcp_http.py")));
  const tabla = toolsFromTable(leer(join(WIKI, "referencia", "mcp-herramientas.md")));
  assert.ok(servidor.size > 0, "no se pudo leer ninguna herramienta de server.py");
  assert.deepEqual(checkToolSets(tabla, servidor, http), []);
});

test("deriva de contrato: «N herramientas» en la wiki coincide con las registradas", () => {
  const cuenta = toolsFromServerPy(leer(join(RAIZ, "mcp_server", "server.py"))).size;
  const errores = [];
  for (const p of paginas) {
    const r = rel(p);
    if (r.includes("/iniciativas/") || r.includes("/bitacora/") || r.includes("/plantillas/")) continue;
    errores.push(...checkToolCount(r, leer(p), cuenta));
  }
  assert.deepEqual(errores, []);
});

test("bitacora: cada entrada tiene los 5 campos y las 5 secciones", () => {
  const dir = join(WIKI, "desarrollo", "bitacora");
  const entradas = existsSync(dir) ? readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}-.*\.md$/.test(f)) : [];
  const errores = [];
  for (const f of entradas) {
    const p = join(dir, f);
    const pf = parseFrontmatter(leer(p));
    if (!pf || pf.fm.tipo !== "bitacora") errores.push(`${rel(p)}: debe ser tipo bitacora`);
    // checkPage ya exige los campos y las secciones de la bitacora
  }
  assert.deepEqual(errores, []);
});

// ------------------------------------------------------------ pendiente de F3
// Estos tests estan marcados `todo` a proposito: corren y se ven en la salida, pero un
// fallo no rompe la suite hasta que F3 migre el contenido. Al migrarlo, quitar `todo`.
test("PENDIENTE F3: README.md sin cuenta de herramientas obsoleta", { todo: PENDIENTE_F3["README.md"] }, () => {
  const cuenta = toolsFromServerPy(leer(join(RAIZ, "mcp_server", "server.py"))).size;
  assert.deepEqual(checkToolCount("README.md", leer(join(RAIZ, "README.md")), cuenta), []);
});

test("PENDIENTE F3: README.md sin encabezados rotulados por fase", { todo: PENDIENTE_F3["README.md"] }, () => {
  const md = leer(join(RAIZ, "README.md"));
  const malos = md.split("\n").filter((l) => /^#+ .*\((Fase|F|fase)\s?[0-9]/.test(l));
  assert.deepEqual(malos, []);
});

const ejemplosGuia = join(WIKI, "guia", "ejemplos.md");
test("PENDIENTE F3: cada id de ejemplos/index.json aparece en guia/ejemplos.md",
  { todo: existsSync(ejemplosGuia) ? false : "F3 crea guia/ejemplos.md" }, () => {
    const ids = JSON.parse(leer(join(RAIZ, "ejemplos", "index.json"))).ejemplos.map((e) => e.id);
    const texto = leer(ejemplosGuia);
    assert.deepEqual(ids.filter((id) => !texto.includes(id)), []);
  });

test("los ADR de docs/decisions/ siguen en su sitio (no se mueven)", () => {
  assert.ok(statSync(join(RAIZ, "docs", "decisions")).isDirectory());
});
