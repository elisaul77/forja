---
tipo: guia
titulo: Abrir una pieza en OrcaSlicer o descargarla
estado: vigente
revisado: 2026-12-08
fuentes: app/documents.py, app/web/static/js/orca.js, mcp_server/tools.py, mcp_server/client.py
---
# Abrir en OrcaSlicer

## Para qué sirve

Llevar un documento, o solo la pieza seleccionada, de Forja al laminador con un clic, como en Printables.

## Antes de empezar

Un documento con geometría. OrcaSlicer instalado en el equipo desde el que abres el navegador, y capaz de alcanzar la dirección de Forja.

## Pasos

1. En la barra de herramientas del documento pulsa **Abrir en Orca**. El navegador entrega un enlace `orcaslicer://open?file=…` al sistema y OrcaSlicer descarga el modelo: un 3MF en milímetros con un objeto con nombre por sólido. Con una pieza seleccionada, solo esa pieza.
2. La primera vez, el navegador pregunta con qué aplicación abrir el enlace: elige OrcaSlicer y marca «recordar».
3. Si Orca pregunta **«Objeto multipieza detectado»** (ocurre con ensambles cuyos sólidos no están todos sobre la cama): **Sí** deja un solo objeto con piezas, **No** deja objetos separados.
4. Si no se abre nada, usa **Descargar 3MF** o **Descargar STL**: el mismo archivo por descarga normal (el STL no declara unidades; se asume mm).
5. Por MCP, `exportar(id, "3mf")` devuelve además `descarga`, `url_descarga` y `enlace_orca`. El agente abre el enlace desde la terminal del anfitrión con `xdg-open '<enlace_orca>'`: el contenedor nunca lanza programas.

## Qué puede salir mal

- El enlace solo funciona donde Orca alcance esa dirección: `localhost` vale solo en el equipo que ejecuta Orca. Si Forja corre en otra máquina, define `FORJA_PUBLIC_URL` ([Configuración](../referencia/configuracion.md)).
- El esquema solo lleva `file=`: no se puede precargar ningún perfil de máquina, proceso ni filamento; se eligen en Orca.
- La descarga responde 400 si el documento no tiene geometría, 404 si el id es desconocido o la ruta está mal formada, y 413 si la malla pasa de 1 000 000 de triángulos.
- El 3MF no es idéntico byte a byte entre descargas (cambian las marcas de tiempo del zip, no el contenido), y `valido: true` no detecta pérdida de geometría ([ADR 0011](../../decisions/0011-orca-handoff-and-token-free-download.md)).

## Ver también

- [Ciclo FDM](ciclo-fdm.md)
- [Referencia de la API HTTP](../referencia/api-http.md)
- [ADR 0011](../../decisions/0011-orca-handoff-and-token-free-download.md)
