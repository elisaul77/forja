---
tipo: bitacora
titulo: La tanda rápida de pruebas convertía fallos en omitidas
estado: vigente
revisado: 2026-12-08
fecha: 2026-12-08
agente: implement
detectado_por: review
severidad: retrabajo
regla_en: prueba
---
# La tanda rápida de pruebas convertía fallos en omitidas

## Qué pasó
La primera implementación de la tanda rápida (la suite sin sandbox) convertía en «omitida» cualquier fallo que tocara la ejecución de scripts. Una prueba rota podía parecer que no se ejecutaba y la tanda salía en verde.

## Causa
Se resolvió que no hay sandbox disponible interceptando el fallo, en lugar de decidir de antemano qué pruebas necesitan sandbox.

## Cómo se detectó
La revisión de la fase.

## Regla que deja
La tanda rápida selecciona pruebas por marca y nunca convierte un fallo en omitida; la lista de pruebas con sandbox se vigila en cada ejecución.

## Evidencia
Commit `af067e8` y [ADR 0036](../../../decisions/0036-sandbox-de-pruebas-y-limites.md). La regla vive en `tests/test_marcas_sandbox.py` y en el fixture `_vigilar_sandbox` de `tests/conftest.py`, que falla a todo test que llega al sandbox sin la marca `sandbox` o que la lleva y ya no llega.
