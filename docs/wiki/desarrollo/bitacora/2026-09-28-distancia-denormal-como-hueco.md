---
tipo: bitacora
titulo: `check_colisiones` dio por bueno un solape real porque leyó una distancia denormal como hueco
estado: vigente
revisado: 2026-12-08
fecha: 2026-09-28
agente: implement
detectado_por: review
severidad: retrabajo
regla_en: prueba
---
# `check_colisiones` dio por bueno un solape real porque leyó una distancia denormal como hueco

## Qué pasó
`check_colisiones` respondió `ok: true` ante un solape real de 2261 mm³. La comprobación tomó como separación positiva una distancia numérica residual.

## Causa
La condición comparaba la distancia con `0.0`. OCC devuelve a veces un denormal (del orden de 3e-16) en lugar de cero exacto, y ese valor se leía como hueco.

## Cómo se detectó
Lo detectó la revisión, al comprobar que un solape real de 2261 mm³ salía como `ok: true`.

## Regla que deja
Compara las distancias en coma flotante con una tolerancia con nombre, nunca con `0.0`.

## Evidencia
- `b2d7c19` (fix(colisiones): tratar una distancia denormal de OCC como cero, no como hueco).
- `app/checks/colisiones.py:47` define `TOLERANCIA_DISTANCIA_CERO_MM`, y `:100` compara con ella. Una referencia anterior citaba `:47` para la comparación con `0.0`; hoy esa línea define la constante.
- `tests/test_colisiones_casquillos.py:120`: comentario del caso de contacto con distancia denormal.
