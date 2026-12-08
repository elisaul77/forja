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
  R -.pendiente.-> PR[producto/]
  R -.pendiente.-> G[guia/]
  R -.pendiente.-> A[arquitectura/]
  R -.pendiente.-> O[operacion/]
  R -.pendiente.-> DV[desarrollo/]
  R -.pendiente.-> I[iniciativas/]
  D -.enlaza.-> ADR["docs/decisions/<br/>ADR inmutables"]
  P --> T[plantillas/]
```

Las secciones con línea punteada («pendiente») todavía no existen: se crean cuando se migra el contenido que hoy vive en `README.md` y en `docs/`. Hasta entonces, esas páginas siguen donde están.

## Secciones que ya existen

| Sección | Para qué |
|---|---|
| [Protocolo de documentación](protocolo.md) | La norma: frontmatter, tipos de página, cuándo se documenta y cómo se comprueba. |
| [Referencia](referencia/README.md) | Contratos exactos: las herramientas MCP con sus parámetros y respuestas. |
| [Decisiones](decisiones.md) | Índice de todos los ADR de `docs/decisions/`, que no se mueven ni se editan. |

## Empieza por aquí

- **Quieres escribir o corregir una página:** lee el [protocolo](protocolo.md) y copia la plantilla de su tipo.
- **Eres un agente que va a usar Forja:** empieza por la [referencia de herramientas MCP](referencia/mcp-herramientas.md).
- **Quieres saber por qué algo es así:** busca en el [índice de decisiones](decisiones.md).
