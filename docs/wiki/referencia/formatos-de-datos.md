---
tipo: referencia
titulo: Formatos de datos: qué guarda Forja y dónde
estado: vigente
revisado: 2026-12-08
fuentes: app/git_store.py, app/migrar_historial.py, app/assemblies.py, app/perfiles.py, app/agente.py, app/notes.py, app/documents.py, app/export.py
---
# Formatos de datos

## Qué es

Los archivos que Forja escribe en su directorio de datos (`FORJA_DATA_DIR`, `/data/documentos` en el contenedor, enlazado a `./documentos_data` en el anfitrión) y los formatos que entrega al exportar.

## Contrato

| Ruta bajo el directorio de datos | Contenido |
|---|---|
| `.repos/{id}.git` | Un repositorio git sin árbol de trabajo por documento ([ADR 0014](../../decisions/0014-git-como-historial.md)). `refs/heads/main` guarda las instantáneas; las ramas viven en `refs/forja/ramas/<nombre>`; la rama activa está en `forja-rama-activa`. Cada paso guarda el estado completo: geometría, `meta.json` (nombre, script, parámetros), `notas.json`, `solidos.json`, `materiales.json` y el ensamble |
| `.historial/` | Instantáneas anteriores al historial en git ([ADR 0006](../../decisions/0006-snapshot-storage.md)) |
| `.ensambles/{id}/` | `state.json` (articulaciones y pose) y `base.step` |
| `.perfiles/{nombre}.json` | Perfiles de tolerancias de la impresora |
| `.taller/memoria.json` | Memoria de taller: lo aprendido al imprimir |
| `.origen/{id}/{sha}.stl` | El STL original, sin tocar, sobre el que un script edita un documento STL de terceros ([guía](../guia/editar-stl.md)). `{sha}` es su SHA-256. **No se regenera**: no es una caché, y si falta, volver a ejecutar el script parte de la malla actual y cambiar sus parámetros se rechaza con 409 |
| `.cache/` | Cachés regenerables: `.cache/mallas` (mallas del visor por revisión), `.cache/comparar` (mallas de pasos para la vista de comparar), `.cache/grafo/` (resúmenes del grafo) y `.cache/miniaturas_pasos/` (miniaturas de pasos) |
| `.historial.migrado/` | El antiguo almacén de instantáneas (`.historial/`), renombrado por `migrar_historial` solo después de verificar byte a byte que todo pasó a git |
| `{id}.notas.json` | Notas y trazos del documento, enlazados a caras por huella geométrica |
| `{id}.design.json` | Estado de Indicaciones: objetivo, roles, requisitos e indicaciones |
| `{id}.materiales.json` | Material, color y extrusor por pieza; sobrevive a las actualizaciones y va en las instantáneas |

Exportaciones: `stl` (sin unidades; se asume mm), `step`, `3mf` (milímetros, un objeto con nombre por sólido, con `basematerials` para el color y `Metadata/model_settings.config` con el `extruder` por objeto) y planos `svg`, `pdf` y `dxf`.

## Límites

- Las referencias a caras se guardan como huella (tipo + centroide + normal o dirección + área o longitud) y se resuelven por la coincidencia más cercana dentro de tolerancia; si ya no hay una cara equivalente, la nota queda con `referencia_perdida: true` y nunca se reasigna a una cara equivocada ([ADR 0003](../../decisions/0003-topological-naming-and-versioning.md)).
- El 3MF no es idéntico byte a byte entre descargas (cambian las marcas de tiempo del zip).
- Las cachés se pueden borrar sin perder datos; los repositorios `.repos` y los originales de `.origen` no.

## Ejemplo

```text
documentos_data/
  .repos/3f2a….git        historial y ramas del documento 3f2a…
  .ensambles/3f2a…/       state.json, base.step
  .perfiles/ender3v3se_pla.json
  3f2a….notas.json
  3f2a….materiales.json
```

## Ver también

- [Historial y ramas](../guia/historial-y-ramas.md)
- [Configuración](configuracion.md)
- [Referencia de la API HTTP](api-http.md)
