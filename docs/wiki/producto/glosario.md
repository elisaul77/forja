---
tipo: producto
titulo: Glosario de los términos que usa la wiki
estado: vigente
revisado: 2026-12-08
---
# Glosario

Cada término tiene una línea y apunta a la página que lo explica. Las entradas van por orden alfabético.

## articulación

Unión móvil entre dos sólidos con nombre, de tipo `fijo`, `giro` o `deslizamiento`, con un padre, un hijo, un origen, un eje y límites. Se define con `ensamble` ([Ensambles](../guia/ensambles.md)).

## aviso

Campo `aviso` (en singular) que añaden las respuestas cuando una operación que modifica salió bien pero el estado observable no cambió, por ejemplo «la pose pedida ya estaba aplicada». No es un error. El plural `avisos` lista notas de otro tipo, como divergencias de un script (`app/avisos.py`).

## borrador

Documento creado por `ejecutar_script` sin `documento_id` ni `permanente=true`. Está oculto de la galería y caduca a las 24 horas de su última modificación (`FORJA_BORRADOR_HORAS`); al caducar va a la papelera, no se borra. `conservar_documento` lo vuelve permanente ([Configuración](../referencia/configuracion.md)).

## candidato

Cambio verificable que el agente prepara con `preparar_candidato` sin alterar el documento. La persona lo ve sobre el modelo y lo acepta o lo descarta ([Indicaciones y candidatos](../guia/indicaciones.md)).

## cupón

Documento nuevo con solo las zonas de encaje de un ensamble, recortadas y puestas sobre la cama, para imprimir en minutos y probar el ajuste antes de la pieza completa ([Ciclo FDM](../guia/ciclo-fdm.md)).

## documento

La unidad que Forja guarda y muestra: una geometría (STEP o STL) con su nombre, notas, materiales, ensamble e historial. Cada documento tiene un id y un repositorio git propio ([Formatos de datos](../referencia/formatos-de-datos.md)).

## hito

Nombre que se pone a un paso del historial para encontrarlo después ([Historial y ramas](../guia/historial-y-ramas.md)).

## indicación

Cada elemento de la lista del panel **Indicaciones**: lo que la persona quiere cambiar, con su texto, sus marcas en el modelo y la conversación con el agente. Solo la persona la marca como resuelta ([Indicaciones y candidatos](../guia/indicaciones.md)).

## paso

Cada instantánea que queda en el historial de un documento tras un cambio aceptado. Guarda el estado completo del documento y se puede restaurar ([Historial y ramas](../guia/historial-y-ramas.md)).

## perfil

Conjunto de compensaciones de tolerancia de tu impresora (agujeros, ejes y ranuras) que se aplica a todos tus diseños ([Ciclo FDM](../guia/ciclo-fdm.md)).

## pieza o sólido con nombre

Cada sólido de un documento que tiene un nombre propio (`cuerpo`, `tapa`). Las herramientas de colisiones, material, ensamble y exportación hablan de piezas por ese nombre ([Ensambles](../guia/ensambles.md)).

## probeta

Documento «Calibración de tolerancias» (74×54×13 mm) que se imprime una vez para medir cómo sale tu impresora y guardar el perfil ([Ciclo FDM](../guia/ciclo-fdm.md)).

## rama

Línea alternativa de pasos de un documento, para probar una variante sin perder la actual. `main` es la rama de partida ([Historial y ramas](../guia/historial-y-ramas.md)).

## revisión

Identidad del contenido geométrico de un documento: un hash corto de lo que dibuja el visor. Ejecutar dos veces el mismo script da la misma revisión, y las notas, el nombre o los parámetros sin efecto geométrico no la cambian (`app/revision.py`). No es lo mismo que un paso.
