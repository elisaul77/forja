---
tipo: guia
titulo: Planos técnicos y cotas editables
estado: vigente
revisado: 2026-12-08
fuentes: app/planos.py, app/cotas.py, app/cotas_geometria.py, app/documents.py, app/web/static/js/cotas.js
---
# Planos técnicos y cotas

## Para qué sirve

Sacar una hoja de plano con cotas automáticas y cambiar una medida editando su cota en lugar de reescribir el script.

## Antes de empezar

Un documento abierto. Para editar cotas de un documento creado por script, el script debe declarar `PARAMETROS`.

## Pasos

1. Pide el plano con `exportar(id, "svg" | "pdf" | "dxf")`, o con las anclas **Plano SVG** y **Plano DXF** del visor. La hoja lleva cuatro vistas (frontal, superior, derecha e isométrica), líneas visibles y ocultas (estas solo en STEP), cotas automáticas de tamaño y de agujeros, y cajetín. Opciones: `vistas`, `escala` (por defecto la mayor que cabe), `papel` (A4 o A3), `proyeccion` (tercer ángulo por defecto) y `detalle` (lista las cotas con su id). Las mallas STL solo dibujan contornos y cotas de bbox ([ADR 0021](../../decisions/0021-planos-tecnicos.md)).
2. Edita una cota de un documento por script: en el panel **Parámetros** del visor (sección «Cotas del plano», que abre la acción **Cotas** de la barra) o con `parametros(id, cotas={id: valor})`. Los ids salen de `exportar(id, "svg", detalle=true)`. Cada edición es una revisión nueva y `restaurar` la deshace ([ADR 0023](../../decisions/0023-cotas-vivas.md)).
3. En un STEP o STL importado, cada cota que sale de una característica reconocida también es editable: un grupo de agujeros se retaladra al diámetro nuevo (mismo eje y profundidad), dos caras planas paralelas se estiran o comprimen hasta la distancia pedida y una medida total escala su eje. El panel dice qué hará cada edición y cada cota editable es una etiqueta sobre el modelo: pulsarla enfoca su campo. En un documento importado se edita una cota por petición ([ADR 0025](../../decisions/0025-cotas-importadas.md)).

Cada edición se verifica antes de escribir (volumen, bbox y medida re-medida a ±0,01 mm en los importados): si algo no cuadra, responde 422 y no se guarda nada.

## Qué puede salir mal

- Una cota sale como «Solo lectura» con su motivo: no sale de un `PARAMETROS` ni de una característica reconocida.
- 422 al editar: la verificación no cuadró; la edición no se guardó.
- Pulsar sobre el plano no edita: el plano es una descarga; las cotas se editan en el visor.

## Ver también

- [Ciclo FDM](ciclo-fdm.md)
- [Historial y ramas](historial-y-ramas.md)
- [Herramientas MCP](../referencia/mcp-herramientas.md)
