# 🔥 Forja — CAD 3D nativo para agentes de IA

![Banner](docs/img/banner.png)

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Python](https://img.shields.io/badge/python-3.12-3776AB.svg?logo=python&logoColor=white)](https://www.python.org/)
[![build123d](https://img.shields.io/badge/kernel-build123d%20%2F%20OpenCascade-f26b21.svg)](https://github.com/gumyr/build123d)
[![MCP](https://img.shields.io/badge/MCP-47%20herramientas-6f42c1.svg)](https://modelcontextprotocol.io/)
[![Docker](https://img.shields.io/badge/runtime-Docker-2496ED.svg?logo=docker&logoColor=white)](https://www.docker.com/)
[![three.js](https://img.shields.io/badge/visor-three.js-000000.svg?logo=threedotjs)](https://threejs.org/)

[![GitHub Sponsors](https://img.shields.io/badge/GitHub-Sponsors-pink?style=for-the-badge&logo=githubsponsors)](https://github.com/sponsors/elisaul77)
[![PayPal](https://img.shields.io/badge/PayPal-Donate-blue?style=for-the-badge&logo=paypal)](https://paypal.me/eflorezp)
[![Buy Me A Coffee](https://img.shields.io/badge/Buy%20Me%20A%20Coffee-Support-yellow?style=for-the-badge&logo=buymeacoffee)](https://buymeacoffee.com/elisaul77)

**Forja es un taller de diseño 3D pensado para que un agente de IA (Claude, por MCP) diseñe contigo.** El agente escribe la pieza en Python con [build123d](https://github.com/gumyr/build123d), Forja la construye con un kernel CAD real (OpenCascade), la verifica y la muestra **en vivo** en el navegador. Tú la ves, la marcas, dibujas indicaciones encima y la mandas a imprimir en OrcaSlicer con un clic.

> Nada de mallas aproximadas ni "text-to-3D": geometría B-rep exacta, sólidos con nombre, historial de versiones y verificaciones medibles — en un solo contenedor Docker.

---

## ✨ Qué puedes hacer

- 🤖 **Diseñar hablando con Claude** — el agente crea y modifica piezas paramétricas por MCP (47 herramientas, respuestas compactas para gastar pocos tokens).
- 👀 **Ver el diseño en vivo** — cuando el agente cambia un documento, el visor se actualiza solo, sin recargar y sin mover tu cámara.
- 🧩 **Ensambles con piezas con nombre** — árbol de piezas, aislar, encuadrar; articulaciones `fijo` / `giro` / `deslizamiento` con poses por números.
- ✏️ **Indicarle al agente qué cambiar** — notas y pizarra sobre la geometría: dibuja sobre lo que ves, sobre una cara o sobre un **plano XY/XZ/YZ movible con corte en vivo**.
- 🧱 **Componer piezas desde la barra** — mover, escalar, alinear, apoyar sobre la cama, y unir o restar primitivas u otras piezas; cada cambio es un candidato que revisas antes de aplicar.
- 🔍 **Verificar antes de imprimir** — colisiones y holguras, imprimibilidad FDM (voladizos, paredes finas, cama), percepción espacial en texto (`percibir`).
- 📏 **Medidas en vivo** — el panel Medidas del visor lista los pares de sólidos más cercanos (contacto, choque, holgura) en mm y se actualiza solo cuando cambia el modelo o un parámetro; las cifras son las mismas que `percibir`.
- 🖨️ **Abrir en OrcaSlicer con un clic** — como en Printables: 3MF en mm con un objeto por pieza; con una pieza seleccionada, solo esa pieza.
- 🕓 **Historial y deshacer** — cada cambio aceptado es una versión restaurable, con grafo de ramas, miniatura por paso, historial por pieza y «restaurar solo esta pieza»; las notas siguen a sus caras entre reconstrucciones.
- 🛡️ **Ejecución aislada** — los scripts corren en un contenedor sandbox sin red, sin secretos y sin acceso a tus documentos.
- 🌿 **Git para diseño** — cada documento es un repo git: ramas de diseño, comparar versiones pieza por pieza en 3D (verde añadida, rojo quitada, ámbar cambiada), fusión verificada con detección de choques, «traer pieza» desde otra rama e hitos.
- 🧩 **Incorporar piezas** — mete la geometría de un documento dentro de otro en su sitio (por ejemplo, un soporte diseñado aparte dentro del modelo de un carro), con paso restaurable en el historial.
- 📐 **Perfil de tolerancias de tu impresora** — imprime una probeta, anota tus medidas y los diseños compensan solos (`agujero(3)`, `ajuste("M3_pasante")`).
- 🧪 **Cupones de prueba** — imprime en minutos solo la zona donde encajan las piezas antes de la impresión larga.
- 🛠️ **Arreglos FDM automáticos** — agujeros en gota sin soporte, chaflán contra pata de elefante, puentes de sacrificio y partir piezas para la cama con pasadores o cola de milano.
- 🎨 **Material por pieza** — filamento, color y extrusor por pieza con nombre, listos en el 3MF para Orca y el MMU.

> 📘 Cómo usar las funciones FDM: [Manual del ciclo FDM](docs/MANUAL-FDM.md).

## 📸 Capturas

| Diseño de un agente (F1 a escala 1:10) | Juego de ajedrez paramétrico |
|:---:|:---:|
| ![F1](docs/img/formula.png) | ![Ajedrez](docs/img/ajedrez.png) |

| Ensamble de 91 piezas con nombre | Árbol de piezas |
|:---:|:---:|
| ![Ensamble](docs/img/ensamble.png) | ![Piezas](docs/img/pieza.png) |

| Pizarra sobre plano con corte en vivo | Galería de documentos |
|:---:|:---:|
| ![Corte](docs/img/corte.png) | ![Galería](docs/img/galeria.png) |

| Tornillo M8 con rosca real y tuerca | Historial: grafo de ramas con miniaturas por paso |
|:---:|:---:|
| ![Tornillo](docs/img/tornillo.png) | ![Historial](docs/img/historial.png) |

## 🚀 Inicio rápido

```bash
git clone https://github.com/elisaul77/forja.git
cd forja
cp .env.example .env          # opcional: carpeta de modelos en solo lectura
docker compose up -d --build
```

Abre **http://localhost:8710**.

### Conectar Claude Code (MCP por HTTP)

Forja genera un token al primer arranque y lo guarda como secreto del contenedor. Regístralo **una sola vez** en Claude Code (cabecera `X-Forja-Token`) apuntando a `http://localhost:8710/mcp`. Nunca lo pegues en chats ni lo pases por la línea de comandos.

## 🧠 Cómo trabaja el agente

```python
# El agente envía un script build123d con ejecutar_script(...)
from build123d import *

caja  = Box(60, 40, 30)
hueco = Cylinder(10, 40)

resultado = {                      # sólidos con nombre
    "cuerpo": caja - hueco,
}
```

1. **`ejecutar_script`** construye la pieza en el sandbox (para editar, pasa `documento_id` o reutiliza el mismo `nombre`).
2. **`percibir`** / **`check_colisiones`** / **`check_fdm`** devuelven números, no imágenes.
3. Tú lo ves en vivo, dejas notas o dibujas indicaciones; el agente las lee con **`leer_notas`**.
4. **`exportar`** devuelve el enlace para **abrir en OrcaSlicer**.

## 🏗️ Arquitectura

```mermaid
flowchart LR
  A[Agente / Claude] -- MCP HTTP --> F
  N[Navegador · visor three.js] -- REST + SSE en vivo --> F
  subgraph Docker
    F[forja · FastAPI uid 1000] -- socket --> S[forja-sandbox<br/>sin red · sin secretos]
    F --> D[(documentos_data<br/>STEP · historial · caché de mallas)]
  end
  N -- orcaslicer:// --> O[OrcaSlicer]
```

Stack: Python 3.12, build123d, cadquery-ocp (OpenCascade), manifold3d, python-fcl, trimesh, FastAPI, three.js (vendorizado), MCP. Decisiones de diseño en [`docs/decisions/`](docs/decisions/).

## 🔁 Flujo: del pedido a la impresora

```mermaid
sequenceDiagram
    autonumber
    actor U as Tú
    participant C as Claude (agente)
    participant F as Forja (API + MCP)
    participant S as Sandbox (sin red)
    participant V as Visor (navegador)
    participant O as OrcaSlicer

    U->>C: "Hazme una caja con tapa para este circuito"
    C->>F: ejecutar_script(codigo, nombre)
    F->>S: corre el script build123d aislado
    S-->>F: STEP + sólidos con nombre
    F->>F: valida, versiona y calcula la revisión
    F-->>V: evento SSE documento_actualizado
    V->>F: GET /malla (caché por revisión)
    F-->>V: malla nueva (la cámara no se mueve)
    F-->>C: {id, volumen, bbox, sólidos} (respuesta compacta)
    C->>F: check_fdm / check_colisiones / percibir
    F-->>C: solo los problemas, con números
    U->>V: dibuja una indicación sobre un plano con corte
    C->>F: leer_notas
    C->>F: ejecutar_script(documento_id) — corrige en el mismo documento
    F-->>V: el visor se actualiza solo
    U->>V: selecciona una pieza → "Abrir en Orca"
    V->>O: orcaslicer://open?file=…/descarga/pieza/x.3mf
    O->>F: descarga el 3MF (solo esa pieza)
```

## 🔬 Estado del arte (referencias)

Forja se diseñó después de revisar la investigación reciente sobre LLM → CAD. La conclusión que más pesó: **las mejoras grandes vienen del bucle de verificación (números del kernel + vistas), no de un modelo más grande**; y preguntar antes de dibujar reduce mucho los errores. Por eso Forja prioriza respuestas medibles (`percibir`, checks) y el canal de notas/pizarra.

| # | Trabajo | Año | DOI |
|---:|---|:---:|---|
| 1 | Query2CAD: Generating CAD models using natural language queries | 2024 | [10.48550/arXiv.2406.00144](https://doi.org/10.48550/arXiv.2406.00144) |
| 2 | Text2CAD: Generating Sequential CAD Models from Beginner-to-Expert Level Text Prompts (NeurIPS 2024) | 2024 | [10.48550/arXiv.2409.17106](https://doi.org/10.48550/arXiv.2409.17106) |
| 3 | Generating CAD Code with Vision-Language Models for 3D Designs — CADCodeVerify (ICLR 2025) | 2024 | [10.48550/arXiv.2410.05340](https://doi.org/10.48550/arXiv.2410.05340) |
| 4 | CAD-Recode: Reverse Engineering CAD Code from Point Clouds (ICCV 2025) | 2024 | [10.48550/arXiv.2412.14042](https://doi.org/10.48550/arXiv.2412.14042) |
| 5 | BlenderLLM: Training Large Language Models for Computer-Aided Design with Self-improvement | 2024 | [10.48550/arXiv.2412.14203](https://doi.org/10.48550/arXiv.2412.14203) |
| 6 | CAD-Coder: Text-to-CAD Generation with Chain-of-Thought and Geometric Reward | 2025 | [10.48550/arXiv.2505.19713](https://doi.org/10.48550/arXiv.2505.19713) |
| 7 | CADmium: Fine-Tuning Code Language Models for Text-Driven Sequential CAD Design | 2025 | [10.48550/arXiv.2507.09792](https://doi.org/10.48550/arXiv.2507.09792) |
| 8 | CADDesigner: Conceptual CAD Model Generation with a General-Purpose Agent | 2025 | [10.48550/arXiv.2508.01031](https://doi.org/10.48550/arXiv.2508.01031) |
| 9 | EvoCAD: Evolutionary CAD Code Generation with Vision Language Models | 2025 | [10.48550/arXiv.2510.11631](https://doi.org/10.48550/arXiv.2510.11631) |
| 10 | Clarify Before You Draw: Proactive Agents for Robust Text-to-CAD Generation (ProCAD) | 2026 | [10.48550/arXiv.2602.03045](https://doi.org/10.48550/arXiv.2602.03045) |
| 11 | CADSmith: Multi-Agent CAD Generation with Programmatic Geometric Validation | 2026 | [10.48550/arXiv.2603.26512](https://doi.org/10.48550/arXiv.2603.26512) |
| 12 | Agent-Aided Design for Dynamic CAD Models (AADvark) | 2026 | [10.48550/arXiv.2604.15184](https://doi.org/10.48550/arXiv.2604.15184) |
| 13 | Zero-to-CAD: Agentic Synthesis of Interpretable CAD Programs at Million-Scale Without Real Data | 2026 | [10.48550/arXiv.2604.24479](https://doi.org/10.48550/arXiv.2604.24479) |
| 14 | Self-Improving CAD Generation Agents with Finite Element Analysis as Feedback | 2026 | [10.48550/arXiv.2605.17448](https://doi.org/10.48550/arXiv.2605.17448) |
| 15 | Text2CAD-Bench: A Benchmark for LLM-based Text-to-Parametric CAD Generation | 2026 | [10.48550/arXiv.2605.18430](https://doi.org/10.48550/arXiv.2605.18430) |
| 16 | Embodied CAD: Solver-Grounded LLM Agents for Parametric B-Rep Assembly Modeling | 2026 | [10.48550/arXiv.2606.31252](https://doi.org/10.48550/arXiv.2606.31252) |
| 17 | MultiView-Bench: A Diagnostic Benchmark for World-Centric Multi-View Integration in VLMs | 2026 | [10.48550/arXiv.2607.08970](https://doi.org/10.48550/arXiv.2607.08970) |
| 18 | CADENA: Stepwise CAD Reverse Engineering | 2026 | [10.48550/arXiv.2608.00799](https://doi.org/10.48550/arXiv.2608.00799) |
| 19 | RA-CAD: Learning Post-Execution Critique for State-Aware Text-to-CAD Generation | 2026 | [10.48550/arXiv.2608.05714](https://doi.org/10.48550/arXiv.2608.05714) |
| 20 | Procedura: Agentic 3D Modeling with Procedural Control | 2026 | [10.48550/arXiv.2608.26238](https://doi.org/10.48550/arXiv.2608.26238) |
| 21 | MIRAGE-CAD: Construction-Mediated Multimodal Generation of Executable CAD Programs | 2026 | [10.48550/arXiv.2608.28669](https://doi.org/10.48550/arXiv.2608.28669) |
| 22 | Vision2CAD: A Visual Agent Harness for Explicit Geometry Referencing and Localization in Parametric CAD | 2026 | [10.48550/arXiv.2609.22688](https://doi.org/10.48550/arXiv.2609.22688) |

Productos revisados: Zoo / KittyCAD (Text-to-CAD, KCL), Adam / CADAM, Onshape, Autodesk Fusion, SolidWorks, Shapr3D, nTop, build123d-mcp y los MCP de OpenSCAD, FreeCAD y Blender.

## ❤️ Apoya el proyecto

Si Forja te sirve, puedes apoyar su desarrollo:

- ⭐ Dale una estrella al repo
- 💖 [GitHub Sponsors](https://github.com/sponsors/elisaul77)
- ☕ [Buy Me A Coffee](https://buymeacoffee.com/elisaul77)
- 💸 [PayPal](https://paypal.me/eflorezp)

---

## 📚 Referencia técnica

### Árbol de piezas

Abre un documento y pulsa **Piezas**. Puedes buscar por nombre, seleccionar
una pieza en la lista o en la vista 3D, cambiar su visibilidad y encuadrarla.
**Aislar selección** muestra solo esa pieza; **Salir de aislamiento** recupera
la visibilidad anterior y **Mostrar todas** vuelve a mostrar el conjunto.
La selección y la visibilidad se conservan por pestaña.

Los STEP con sólidos identificados muestran sus nombres. Si los nombres no
se pueden confirmar, Forja avisa y usa identificadores genéricos. Un STL se
presenta como una malla completa. Estas acciones solo cambian la vista.

### Abrir en OrcaSlicer (Fase 10)

En la barra de herramientas de cada documento hay tres botones:

- **Abrir en Orca**: el navegador entrega un enlace `orcaslicer://open?file=…`
  al sistema y OrcaSlicer descarga el modelo (un 3MF en milímetros, con un
  objeto con nombre por sólido) desde esta misma dirección. La primera vez
  Firefox pregunta con qué aplicación abrir el enlace: elige OrcaSlicer y
  marca «recordar». Si Orca pregunta **«Objeto multipieza detectado»** (lo hace
  con ensambles cuyos sólidos no están todos sobre la cama y deja el modelo en
  espera hasta que respondas): **Sí** = un solo objeto con piezas, **No** =
  objetos separados. Orca guarda el archivo en su propia carpeta de descargas.
- **Descargar 3MF** y **Descargar STL**: el mismo archivo por descarga normal,
  por si no se abre nada (el STL no declara unidades; se asume mm).

Detrás hay una ruta de solo lectura, `GET /documentos/{id}/descarga/{nombre}.{stl|3mf}`,
sin token (Orca no puede enviar cabeceras; misma exposición que `/malla` y
`/exportar`, ver ADR-0011). Se construye en memoria y no escribe nada; un
documento sin geometría responde 400, uno desconocido o una ruta mal formada 404 y
una malla de más de 1 000 000 de triángulos 413.

Por MCP, `exportar(id, "3mf")` (o `"stl"`, sin `por_solido`) devuelve además
`descarga`, `url_descarga` y `enlace_orca`. El agente abre el enlace **desde la
terminal del anfitrión** con `xdg-open '<enlace_orca>'`: el contenedor nunca
lanza programas. `url_descarga` se compone con la variable de entorno
`FORJA_PUBLIC_URL` (por defecto `http://localhost:8710`, definida en
`docker-compose.yml`; solo `http|https://host[:puerto]`, cualquier otro valor
vuelve al predeterminado sin fallar). No hay una herramienta nueva: siguen
siendo 19.

Límites: el enlace solo funciona donde Orca alcance esa dirección (`localhost`
solo en el PC que ejecuta Orca); el esquema solo lleva `file=`, así que **no se
puede precargar ningún perfil** de máquina, proceso ni filamento (se elige en
Orca); el 3MF no es idéntico byte a byte entre descargas (las marcas de tiempo
del zip cambian, el contenido no); y `valido: true` **no detecta pérdida de
geometría** (se probó un aviso de volumen y se descartó, ver ADR-0011).

### Planos técnicos (F22)

`exportar(id, "svg" | "pdf" | "dxf")` escribe una hoja con cuatro vistas (frontal, superior, derecha e isométrica), líneas visibles y ocultas (solo en STEP), cotas automáticas de tamaño y de agujeros, y cajetín. Opciones: `vistas`, `escala` (1:1 por defecto la mayor que cabe), `papel` (A4 o A3), `proyeccion` (tercer ángulo por defecto) y `detalle` (lista las cotas con su id). Las mallas STL se dibujan solo con contornos y cotas de bbox. Solo lectura; el visor tiene las anclas «Plano», «Plano SVG» y «Plano DXF». Decisión en `docs/decisions/0021-planos-tecnicos.md`.

### Cotas vivas importadas (F23b)

En un STEP o una malla STL importados, cada cota de su plano que sale de una característica reconocida es editable (decisión en `docs/decisions/0025-cotas-importadas.md`): un grupo de agujeros se rellena y se retaladra al diámetro nuevo (mismo eje y profundidad); dos caras planas paralelas se estiran o se comprimen por biseccion hasta la distancia pedida; una medida total escala su eje. El panel «Parámetros» dice qué hará cada edición, y cada cota editable es una etiqueta sobre el modelo: pulsarla enfoca su campo. Una edición se verifica antes de escribir (volumen, bbox, medida re-medida a ±0,01 mm): si algo no cuadra, 422 y nada se guarda. Un acierto crea una revisión restaurable con `restaurar`. Por MCP, `parametros(id, cotas={id: valor})` (una cota por petición en un documento importado). Lo que no es una característica reconocida sale como «Solo lectura» con su motivo.

### Cotas vivas (F23a)

En un documento creado por script, cada cota del plano que sale de un `PARAMETROS` se edita con su número: en el panel «Parámetros» del visor («Cotas del plano»; la acción «Cotas» de la barra lo abre) o por MCP con `parametros(id, cotas={id: valor})`. Los ids salen de `exportar(id, "svg", detalle=true)`. Cada edición es una revisión nueva (`restaurar` la deshace). Las cotas sin parámetro salen como «Solo lectura» con su motivo. Cada edición se verifica antes de escribir: si la cota no vuelve a su valor, 422 y nada se guarda. Clic en el overlay 3D: F23b (ADR 0025); clic en el plano: no aplica (el plano es una descarga). Decisión en `docs/decisions/0023-cotas-vivas.md`.

### Transformar, primitivas y booleanas (barra · fase 24b)

En Sólido > Transformar están **Mover / Rotar**, **Escalar** (por eje), **Alinear** (centros o caras por eje, o apilar sobre otra pieza) y **Apoyar sobre cama**. En Sólido > Crear están la caja, el cilindro, la esfera, el cono, el toro, la cuña y el tubo, que se añaden como apoyo. Sólido > Booleanas une, resta o intersecta con una primitiva o con **otra pieza del documento**, que no cambia. Cada acción abre «Preparar una alternativa manual» en Indicaciones: el resultado es un candidato que se compara antes de aplicar. «Pedir cambio con lo seleccionado» (Claude) deja la indicación ligada a la pieza. Decisión en `docs/decisions/0026-transformar-primitivas.md`.

### Ramas, pasos y comparar (Plan G · G2/G3)

Cada documento tiene un repo git (`.repos/{id}.git`). `refs/heads/main` es el
historial de instantáneas «antes del cambio» de siempre (`historial`/`restaurar`).
Las ramas viven en `refs/forja/ramas/<nombre>`: cada cambio aceptado deja un
**paso** con el estado COMPLETO (geometría, `meta.json`, notas, sólidos,
materiales, ensamble y el texto del script aunque venga de `ruta`).

| Ruta | Qué hace |
|---|---|
| `GET /documentos/{id}/ramas` | `{activa, ramas:[{nombre, activa, pasos, ultimo}]}` (crea `main` la primera vez) |
| `POST /documentos/{id}/ramas` 🔑 | `{nombre, desde?}` — rama desde el estado actual o un paso/rama |
| `POST .../ramas/{rama}/activar` 🔑 | materializa la rama en el documento (+ evento en vivo) |
| `POST .../ramas/{rama}/renombrar` 🔑 · `DELETE .../ramas/{rama}` 🔑 | ni `main` ni la activa |
| `GET .../ramas/{rama}/pasos?limite=` | `[{sha_corto, fecha, autor, mensaje, revision}]` |
| `GET /documentos/{id}/comparar?a=&b=` | diff por pieza (añadida/quitada/cambiada/igual), Δvolumen y %, Δbbox, parámetros, materiales |
| `GET /documentos/{id}/comparar/malla?ref=` | malla FJP1 de un paso para la vista superpuesta |

| `POST /documentos/{id}/ramas/fusionar` 🔑 | `{desde, piezas?, estrategia?, forzar?, simular?}` — fusión verificada o traer piezas (G4) |
| `GET /documentos/{id}/hitos` · `POST` 🔑 · `DELETE .../hitos/{nombre}` 🔑 | hitos con nombre sobre pasos (G5) |
| `GET .../ramas/{rama}/pasos_curados?vista=hitos\|visibles\|todos` · `POST .../pasos/ocultar` 🔑 | vista curada sin reescribir la historia |

MCP: `rama(id, accion, nombre?, desde?, a?, piezas?, estrategia?, forzar?, simular?)` con `listar|crear|cambiar|renombrar|borrar|pasos|comparar|fusionar|traer_pieza|hito|hitos`.
Visor: cajón «Ramas y fusiones» de la pestaña Historial y modo «Comparar» (verde añadida, rojo quitada, ámbar cambiada, gris igual); «Fusionar en esta rama», «Traer pieza…», «Solo hitos».

### Historial 2.0 (grafo, miniaturas e historial por pieza)

| Ruta | Qué hace |
|---|---|
| `GET /documentos/{id}/grafo?limite=&pieza=` | todos los pasos de todas las ramas en orden topológico: `padres` (2 en fusiones), `ramas` que lo contienen, `puntas`, `hitos`, autor, fecha, mensaje, revisión, `fusion`, `desde` y `cambios` respecto al primer padre (piezas +/−/~, Δvolumen %, parámetros, materiales, script). Resumen cacheado por sha en `.cache/grafo/`. Con `pieza`, solo los pasos que la tocaron y `padres` reescritos al antepasado conservado más cercano |
| `GET /documentos/{id}/pasos/{sha}/miniatura.png?pieza=` | PNG 256×192 renderizado en el servidor, cacheado por revisión en `.cache/miniaturas_pasos/` (sin token; `sha` = 7–40 hex) |
| `POST /documentos/{id}/piezas/{pieza}/restaurar` 🔑 | `{desde, forzar?, simular?}` — devuelve UNA pieza a ese paso con el motor de «traer pieza» (verificación, todo o nada); `resultado` también `sin_cambios` |
| `POST /documentos/{id}/pasos/{sha}/restaurar` 🔑 | todo el documento a ese paso como paso NUEVO de la rama activa (`restaurado`/`sin_cambios`) |
| `GET /documentos/{id}/deshacer` | cursor de deshacer y rehacer: `puede_deshacer`, `puede_rehacer`, `cabeza`, `destino_deshacer`, `destino_rehacer` (calculado del historial, ADR-0022) |
| `POST /documentos/{id}/deshacer` 🔑 · `POST /documentos/{id}/rehacer` 🔑 | `{esperado}` = `cabeza` leída; 409 si el historial cambió. Crea una revisión nueva; nunca reescribe el historial |

MCP: acción `restaurar_pieza` en `rama` (`desde` + `piezas=[nombre]`).
Visor: pestaña **Historial** = grafo SVG con carriles de color por rama (curvas de
fusión, pastillas de rama/hito, rama activa resaltada), tarjetas con miniatura,
autor (🤖/👤/⚙), fecha relativa, sha y chips de cambio; detalle con piezas tocadas
(↺ restaurar cada una), parámetros antes→después, «Antes / después» en el visor con
**vista dividida y deslizador** (o superpuesta), comparar con el actual, restaurar
todo, crear rama, marcar hito y cambiar de rama. Filtro por pieza (al seleccionarla
en el visor o con ⌕) con tira de miniaturas de esa pieza; búsqueda, autor, «Solo
hitos» y rama. La gestión de ramas/fusiones y las instantáneas clásicas quedan en
los cajones de abajo.

Fusión (ADR-0015): datos a 3 vías con el ancestro común, script con `git merge-file`
y reconstrucción; después validez + colisiones contra las dos ramas. Choques nuevos →
`conflicto_geometrico` (no se confirma salvo `forzar`). Traer una pieza a un documento
con script lo marca `geometria_editada`.

### Incorporar un documento en otro

`POST /documentos/{id}/incorporar` (token) con `{desde, piezas?}` mete en su sitio la geometría del documento `desde` dentro de `id`: destino STL → mallas concatenadas; destino STEP → sólidos con nombre añadidos sin pisar nombres. Deja instantánea restaurable y paso en el historial; el origen no cambia. Por MCP: `rama(id, accion="incorporar", desde=..., piezas=[...])`.

### MCP

Forja expone un servidor MCP (`mcp_server/`, `mcp` 2.2.0) que corre
**dentro** del contenedor `forja`, con dos transportes y las mismas
herramientas. Requiere que el contenedor ya esté arriba (`docker compose up -d`).

**HTTP (preferido, Fase 5D, ver `docs/decisions/0008-mcp-http-transport.md`)**:
Streamable HTTP sin estado en `/mcp`, servido por el mismo backend en el
puerto 8710 — sobrevive a `docker compose restart forja` sin reconectar a
mano. Exige el token compartido como `X-Forja-Token` o
`Authorization: Bearer`; sin él, 401. El registro con token lo hace **el usuario una
sola vez**; un agente **nunca** lee, imprime ni copia `forja_token` (ni el
archivo, ni por `docker exec`, ni por `/proc`): si el MCP cae, consultar
`GET /salud`, esperar el arranque y, si sigue caído, pedir al usuario que reconecte.

```bash
claude mcp add --transport http forja-http http://localhost:8710/mcp --header "X-Forja-Token: <token>"
```

**stdio (respaldo)**: un proceso aparte por sesión (ver
`docs/decisions/0004-mcp-process-model.md`) que muere con cada reinicio del
contenedor:

```bash
claude mcp add -s user forja -- docker exec -i forja python -m mcp_server.server
```

Herramientas: `estado`, `listar_documentos`, `abrir_archivo`,
`resumen_documento`, `ejecutar_script`, `exportar`, `captura` (render
headless real), `check_colisiones`, `percibir`, `parametros`, `check_fdm`,
`leer_notas`, `crear_nota`, `borrar_nota`, `leer_historial`, `restaurar`,
`ensamble`, `suspension`, `puentes` (19).

### Barrido continuo de articulaciones (Fase 18)

`ensamble(id, barrido="todas")` recorre cada articulación sobre su rango sin saltar entre muestras: avance conservador hasta el primer contacto real (hueco ≤ 0,05 mm o penetración), luego bisección a la tolerancia. Reporta el valor en grados o mm, el par, el volumen de penetración y `garantia: "continua"`. Un par que empieza en contacto (pasador, pieza apoyada) se muestrea por volumen en pasos de hasta 0,2 mm, se lista y deja la garantía en `"muestreada"`. Las articulaciones fijas se omiten en «todas» (`omitidas`). Un presupuesto compartido de 2000 evaluaciones o 25 s agotado da `ok: false`, nunca un choque. Solo lectura. Ver `docs/decisions/0020-barrido-continuo.md`.

### Vista explosionada (F19)

`captura(id, explosion=0.5)` (MCP) o `GET /documentos/{id}/captura?explosion=0.5` separa las piezas con nombre (el `giro` se aleja de su padre perpendicular al eje; el `deslizamiento` va por el eje) o alejándolas del centro del conjunto, para ver las piezas ocultas. Es solo de visualización: no cambia la geometría ni el documento, y `explosion=0` (por defecto) es el render de siempre. Solo documentos STEP. En el visor, el botón «Explosionar» (también en la cinta, grupo Vista) abre un deslizador de separación de 0 a 100 %. La animación de un ensamblaje manda sobre la explosión mientras corre. Ver `docs/decisions/0027-vista-explosionada.md` y ADR 0030.

### Rasgos de modificación (fase 24d)

En la pestaña Sólido de la cinta, los grupos Modificar y Patrón abren un formulario por rasgo: filete y chaflán sobre aristas, vaciado y desfase de cara sobre caras, dividir por plano, simetría, matriz lineal o circular, y reparar malla (STL). El formulario elige la pieza, las aristas o caras (por su medida y posición) y los valores, y crea un candidato: nada cambia hasta aplicarlo desde «Indicaciones». Por MCP y HTTP son `kind` del contrato (`fillet`, `chamfer`, `shell`, `push_pull`, `pattern`, `mirror`, `split`, `mesh_repair`); `GET /documentos/{id}/design/referencias?pieza=&tipo=arista` lista las referencias con su huella. Las referencias se resuelven contra la geometría actual: si ya no existen, 422. Decisión en `docs/decisions/0029-rasgos-modificacion.md`. Pendiente: combinar o separar cuerpos, malla a sólido, desmoldeo y sanar caras (siguen «Próximamente · 24d»).

### Captura enfocada y primer choque (F20)

`captura(id, foco=[x,y,z], radio=mm)` (MCP) o `GET /documentos/{id}/captura?foco=x,y,z&radio=` recorta la misma proyección alrededor de un punto: el encuadre es un cuadrado de `2 × radio` centrado en él (radio entre 0,5 mm y 5 veces la diagonal). Si el punto no ve ninguna pieza, sale el encuadre general con una nota. `ensamble(id, barrido="todas", captura_en_choque=True)` añade una sola imagen de la pose del primer choque, solo el par, encuadrada en su punto de contacto, desde la primera vista donde se ven las dos piezas; sin choque confirmado no hay imagen. Solo lectura, sin herramientas nuevas, y sin `foco` la captura es la de siempre. Ver `docs/decisions/0028-captura-enfocada.md`.

### Ensambles y puentes (Fase 6)

`ensamble(id, ...)` es UNA herramienta de MCP con modos excluyentes: sin
argumentos lee `{id, piezas, articulaciones, valores, obsoleto}`,
`articulaciones=[…]` define las articulaciones (`{id, tipo:
"fijo"|"giro"|"deslizamiento", padre, hijo, origen, eje, limites, valor}`,
con `origen`/`eje` en el sistema de reposo del STEP y heredando después el
movimiento de los ancestros), `valores={…}` aplica una pose absoluta en su
sitio (snapshot previo, mismo id) y `quitar=true` las elimina conservando la
posición. Dos modos juntos se rechazan sin tocar el documento; el visor web
(`app/web/static/js/ensamble.js`) usa el mismo endpoint.

`suspension(subida_mm, cabeceo_deg, articulacion_deg)` y `puentes()` exponen
los puentes de solo lectura hacia servicios locales: largos y compresiones
de los amortiguadores del mostertruck (`suspension-sim`, :8683) y qué
puentes están encendidos y respondiendo (solo `suspension` por defecto;
Blender :9877 y kybercore :8100 quedan tras `FORJA_<SERVICIO>_ENABLED`).
Ninguna de las dos escribe en el servicio: el puente solo admite rutas de
cálculo puro, con URL por env, tope de 256 KB y 8 s. Ver ADR-0010.

### Scripts paramétricos, check FDM y 3MF (Fase 5C)

Un script puede declarar `PARAMETROS = {"alto": {"valor": 30, "min": 10,
"max": 80, "paso": 1, "unidad": "mm"}}` y `construir(params)`; después se
itera cambiando números (`parametros(id, {"alto": 40})` por MCP, o el panel
"🎚 Parámetros" del visor, mismo endpoint) sin reenviar el código.
`check_fdm` revisa cama, voladizos, paredes finas y base antes de laminar, y
`exportar(id, "3mf")` entrega un solo 3MF con un objeto con nombre por
pieza, listo para OrcaSlicer. Todas las respuestas son
dicts compactos (ids, números, mensajes cortos en español) — nunca vértices
ni caras crudas; un resumen de un cubo pesa ~200 bytes. Ver
`~/.claude/skills/forja/SKILL.md` para la tabla completa de herramientas y
el flujo de trabajo recomendado.

### Arreglos FDM dentro del script (fdm-C)

`app/fdm_ops.py` (geometría pura build123d, importada por el sandbox) se
inyecta en cada script ligada al `PERFIL` activo: `agujero_gota` (agujero
horizontal con techo a 45°, compensado), `chaflan_base` (pata de elefante;
nunca rompe el script, avisa en `AVISOS_FDM`), `puente_sacrificio`
(contrataladros boca abajo) y `partir_para_cama` (corta por planos lo que
no cabe y une con pasadores compensados —gota si son horizontales— o colas
de milano). `check_fdm` añade `sugerencias` con la función a usar. No hay
"voladizos a 45° automático": reescribir caras arbitrarias no es robusto.

### Material por pieza (fdm-D)

- Declaración en el script: `MATERIALES = {"tapa": "PETG negro", "junta": {"material": "TPU", "color": "#202020", "extrusor": 2}}` (dict literal; forma corta = texto).
- Leer/cambiar sin re-ejecutar: `GET|POST /documentos/{id}/materiales` (POST con token; `null` quita), MCP `parametros(id, materiales={...})`; `resumen_documento` los muestra. Visor: panel Piezas → detalle de la pieza.
- Guardado en `{id}.materiales.json`; sobrevive a actualizaciones (misma declaración = se conservan las ediciones) y va en las instantáneas.
- El 3MF lleva `basematerials` (color estándar) y `Metadata/model_settings.config` con `extruder` por objeto, que OrcaSlicer/Bambu leen como filamento asignado; otros slicers lo ignoran.

### Notas, pizarra, nombrado estable y versionado (Fase 4)

En el visor web, cada pestaña tiene una barra de herramientas propia:
**Añadir nota** (clic en una cara/punto de la pieza → comentario → pin),
**Dibujar indicación** (elegí plano — cara seleccionada, vista actual, XY/XZ/YZ +
desplazamiento — tipo de trazo y dibujá a mano alzada) y **Notas e historial** (lista
de notas/trazos con mostrar/ocultar/borrar, e historial de snapshots con
"Restaurar"). El nombrado de caras/aristas es geométrico y estable entre
reconstrucciones (`app/naming.py`, huella = tipo + centroide + normal/
dirección + área/longitud, re-resuelta por coincidencia más cercana dentro
de tolerancia); si tras una reconstrucción ya no se encuentra una cara/
arista equivalente, la nota se marca `referencia_perdida: true` — nunca se
borra ni se re-enlaza a la cara equivocada. Cada cambio aceptado (crear/
actualizar un documento, alta/baja de notas o trazos) queda como un
snapshot completo en `/data/documentos/.historial/` (ADR-0006), guardado
*antes* de aplicar el cambio; un fallo del kernel revierte automáticamente
al snapshot previo.

### Seguridad

`forja` se expone en toda la LAN (`0.0.0.0:8710`, se abre desde el celular
en `192.168.1.50:8710`), así que `POST /documentos/script` (ejecuta código
Python arbitrario) y `POST /documentos/desde_ruta` (lee una ruta arbitraria
del disco) exigen el header `X-Forja-Token` (ver `app/auth.py`, ADR-0005).
El token es un secreto del servidor (F0.2, ADR-0013): vive en el volumen
`secretos` montado en `/run/secrets` del contenedor `forja`, 0400 y del
uid 1000 de uvicorn; el `entrypoint.sh` lo trasladó allí una sola vez sin
imprimirlo. Prohibido leer, imprimir, copiar a logs o poner en una línea de
comandos `forja_token`; el servidor MCP (`mcp_server/client.py`) lo usa por
dentro y nadie más necesita verlo. El resto de la API (GET, `/salud`, la
subida `POST /documentos` del visor web) sigue abierto sin token.

Los scripts del usuario no corren en `forja`: van al contenedor
`forja-sandbox` (uid 65534, sin red, raíz de solo lectura, sin datos, sin
fuentes y sin secretos), comunicado solo por el volumen `staging`; Forja
trata todo lo que devuelve como dato no confiable.

### Tests

`scripts/test.sh` es el único camino para correr la suite: levanta el servicio
`test` (perfil `test` de `docker-compose.yml`), un contenedor sin
`documentos_data` ni secretos montados, con su propio backend de prueba en
`127.0.0.1:8001` y datos temporales. `scripts/test.sh web` corre los tests de
la UI con `node --test` en `node:22-bookworm-slim`. Nunca `docker exec forja
python -m pytest`: ese contenedor sirve los documentos reales, y la guarda de
`tests/conftest.py` rechaza los tests en vivo si no corren en el backend de
prueba.

### Estado

Proyecto en construcción por fases (ver `plans/forja-plan.md` y
`plans/forja-plan-detail.md`). Fase 5 (5A/5B/5C/5D/5E) completada:
sólidos con nombre, captura/colisiones/exportar por sólido, percibir, MCP
por HTTP, scripts paramétricos, check FDM y 3MF multi-objeto. Fase 6
(ensamblajes y puentes) completada: articulaciones y pose persistidas en
`.ensambles/` y arrastradas por el historial, puente de suspensión de solo
lectura con `host-gateway`, 19 herramientas MCP y ADR-0010. El piloto del
mostertruck quedó reproducido por la propia Forja — y destapó un fallo real
de `check_colisiones` con pares que sí se intersecan (corregido y cubierto
por tests). Fase 10 (abrir en OrcaSlicer desde el navegador) completada: ruta de
descarga sin token, botones en el visor, enlace `enlace_orca` en `exportar`,
`FORJA_PUBLIC_URL` y ADR-0011. `scripts/test.sh` →
977 passed, 59 skipped (fase 24d; la única falla conocida del entorno, `test_ruta_dentro_de_fuentes_permitida`, no se cuenta); `node --test tests/web/*.test.mjs` → 172 passed.

---

## 📄 Licencia

Distribuido bajo la licencia **MIT**. Consulta [LICENSE](LICENSE) para más detalles.

Si te sirvió, considera apoyar:

[![GitHub Sponsors](https://img.shields.io/badge/GitHub-Sponsors-pink?style=for-the-badge&logo=githubsponsors)](https://github.com/sponsors/elisaul77)
[![PayPal](https://img.shields.io/badge/PayPal-Donate-blue?style=for-the-badge&logo=paypal)](https://paypal.me/eflorezp)
[![Buy Me A Coffee](https://img.shields.io/badge/Buy%20Me%20A%20Coffee-Support-yellow?style=for-the-badge&logo=buymeacoffee)](https://buymeacoffee.com/elisaul77)
