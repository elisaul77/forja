---
tipo: indice
titulo: Wiki de Forja
estado: vigente
revisado: 2026-12-08
---
# Wiki de Forja

Forja es un editor CAD 3D pensado para que lo use una IA: el agente crea y modifica piezas paramétricas por MCP, y tú las ves y las marcas en un visor web. Todo corre en Docker en el puerto 8710 y el kernel geométrico es build123d sobre OpenCascade. Esta wiki explica cómo se usa, qué contratos expone y por qué es como es, y se comprueba automáticamente contra el código.

## Mapa

```mermaid
flowchart TD
  R["README.md<br/>portada"] --> P[protocolo.md]
  R --> D[decisiones.md]
  R --> RF[referencia/]
  R --> PR[producto/]
  R --> G[guia/]
  R -.pendiente.-> A[arquitectura/]
  R -.pendiente.-> O[operacion/]
  R --> DV[desarrollo/]
  R -.pendiente.-> I[iniciativas/]
  D -.enlaza.-> ADR["docs/decisions/<br/>ADR inmutables"]
  P --> T[plantillas/]
```

Las secciones con línea punteada («pendiente») todavía no existen; se crean cuando hay contenido verificado contra el código que ponerles.

## Secciones que ya existen

| Sección | Para qué |
|---|---|
| [Protocolo de documentación](protocolo.md) | La norma: frontmatter, tipos de página, cuándo se documenta y cómo se comprueba. |
| [Producto](producto/README.md) | Qué es Forja, un informe de uso real y el estado del arte que informó el diseño. |
| [Guías de uso](guia/README.md) | Tareas paso a paso: primeros pasos, conectar un agente, ciclo FDM, indicaciones, ramas, planos y más. |
| [Referencia](referencia/README.md) | Contratos exactos: herramientas MCP, API HTTP, formatos de datos y configuración. |
| [Decisiones](decisiones.md) | Índice de todos los ADR de `docs/decisions/`, que no se mueven ni se editan. |
| [Desarrollo](desarrollo/README.md) | Notas para quien construye Forja y la bitácora de errores de los agentes constructores. |

## Empieza por aquí

- **Quieres escribir o corregir una página:** lee el [protocolo](protocolo.md) y copia la plantilla de su tipo.
- **Vas a usar Forja:** empieza por [primeros pasos](guia/primeros-pasos.md) y [conectar un agente](guia/conectar-agente.md).
- **Eres un agente que va a usar Forja:** empieza por la [referencia de herramientas MCP](referencia/mcp-herramientas.md).
- **Quieres saber por qué algo es así:** busca en el [índice de decisiones](decisiones.md).
