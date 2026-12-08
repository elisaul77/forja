---
tipo: bitacora
titulo: Añadir `formato` a `GET /documentos/{id}` rompió las pruebas de claves compactas y se revirtió
estado: vigente
revisado: 2026-12-08
fecha: 2026-12-08
agente: implement
detectado_por: prueba
severidad: retrabajo
regla_en: prueba
---
# Añadir `formato` a `GET /documentos/{id}` rompió las pruebas de claves compactas y se revirtió

## Qué pasó
Al añadir la clave `formato` a la respuesta compacta de `GET /documentos/{id}`, fallaron las pruebas de contrato que fijan el conjunto de claves. El cambio se revirtió.

## Causa
El cambio tocó una respuesta compacta sin leer antes las pruebas que fijan sus claves. El contrato no se amplió de forma deliberada.

## Cómo se detectó
Lo detectaron las pruebas de contrato de claves al ejecutar la suite.

## Regla que deja
Antes de añadir una clave a una respuesta compacta, busca las pruebas que fijan su conjunto de claves y amplía el contrato de forma deliberada, en el mismo cambio.

## Evidencia
- `plans/mejoras-integrales-plan.md`, ronda R2 (privado; citado como texto). El intento no se commiteó.
- `f3e113d` (feat(api): formato en el detalle del documento): la clave llega con `tests/test_api.py` actualizado.
