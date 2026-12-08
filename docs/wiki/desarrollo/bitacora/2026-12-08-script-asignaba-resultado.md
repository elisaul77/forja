---
tipo: bitacora
titulo: Un script asignó `resultado = construir(PARAMETROS)` y `parametros` ignoró los valores nuevos sin avisar
estado: vigente
revisado: 2026-12-08
fecha: 2026-12-08
agente: implement
detectado_por: usuario
severidad: retrabajo
regla_en: producto
---
# Un script asignó `resultado = construir(PARAMETROS)` y `parametros` ignoró los valores nuevos sin avisar

## Qué pasó
Un script de prueba asignó `resultado = construir(PARAMETROS)`, con el diccionario por defecto. Al llamar a `parametros` con valores nuevos, la pieza no cambió y Forja no avisó de nada. Lo vio el usuario.

## Causa
El script leía el diccionario por defecto en lugar de los valores que recibía la función, así que construía siempre la misma pieza. Forja no comprobaba si el cambio de valores llegaba a la pieza.

## Cómo se detectó
Lo detectó el usuario al cambiar valores con `parametros` y ver la pieza igual.

## Regla que deja
Un script paramétrico debe devolver `construir(params)` con los valores que recibe, nunca con el diccionario por defecto.

## Evidencia
- `67b411c` (fix(parametros): avisar cuando cambiar valores no cambia la pieza).
- CHANGELOG, versión 0.2.1, sección «Fixed».
- `app/web/static/js/parametros.js:82`: el panel muestra el `aviso` de la respuesta.
