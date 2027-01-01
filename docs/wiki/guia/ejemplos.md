---
tipo: guia
titulo: Ejemplos para empezar
estado: vigente
revisado: 2026-12-08
fuentes: ejemplos/index.json, app/galeria_ejemplos.py, app/web/static/js/ejemplos.js
---
# Ejemplos para empezar

## Para qué sirve

Ver scripts de referencia ya hechos (con `PARAMETROS` y `construir`) para aprender cómo se construye una pieza, y crear un documento nuevo a partir de cualquiera de ellos.

## Antes de empezar

Forja arriba. El catálogo vive en `ejemplos/index.json` (con un `.py` por ejemplo) y es la fuente de verdad: esta lista se comprueba contra él.

## Pasos

1. En la galería del visor, abre **Ejemplos para empezar** y elige uno. Cada ejemplo se crea como documento nuevo (`POST /ejemplos/{id}/abrir`, con clave); su código se lee con `GET /ejemplos/{id}/codigo`.
2. El agente puede pedirlos con la herramienta `ejemplo`.
3. Un script paramétrico declara `PARAMETROS = {"alto": {"valor": 30, "min": 10, "max": 80, "paso": 1, "unidad": "mm"}}` y una función `construir(params)`. Después se itera cambiando números, con `parametros(id, {"alto": 40})` por MCP o con el panel **Parámetros** del visor, sin reenviar el código.

| Id | Título | Técnicas |
|---|---|---|
| `jarron_olas` | Jarrón de olas | loft entre secciones onduladas, pared constante por sustracción, medidas con mucho recorrido para mezclar |
| `caja_tapa_encaje` | Caja con tapa a presión | cavidad por sustracción, encaje a presión con holgura, piezas separadas para imprimir |
| `soporte_telefono` | Soporte de teléfono | perfil triangular extruido, parámetros de ancho e inclinación, sin voladizos |
| `tornillo_tuerca` | Tornillo y tuerca roscados | barrido helicoidal, resta de rosca con holgura, validación de sólidos |
| `bisagra_articulada` | Bisagra de pasador | nudillos cilíndricos, taladros con holgura, piezas que no se tocan |
| `engranaje_recto` | Par de engranajes rectos | perfil de diente repetido, distancia entre centros, desfase de medio paso |
| `mesa_auxiliar` | Mesa auxiliar con piezas nombradas | piezas nombradas, composición por posición, validación de dimensiones |
| `union_clip` | Unión · Clip en voladizo | snap-fit en voladizo, holgura del perfil calibrado, capas a lo largo del brazo |
| `union_cola_milano` | Unión · Cola de milano | cola de milano deslizante, holgura del perfil calibrado, perfil extruido sin soportes |
| `union_bisagra_integrada` | Unión · Bisagra impresa en sitio | print-in-place, eje integrado, huecos que no se puentean |

## Qué puede salir mal

- Abrir un ejemplo pide la clave de edición: es el mismo cuadro de diálogo de las demás acciones que modifican.
- Un id nuevo en `ejemplos/index.json` que no esté en esta tabla hace fallar la comprobación de la wiki: añádelo aquí.

## Ver también

- [Primeros pasos](primeros-pasos.md)
- [Ciclo FDM](ciclo-fdm.md)
- [Herramientas MCP](../referencia/mcp-herramientas.md)
