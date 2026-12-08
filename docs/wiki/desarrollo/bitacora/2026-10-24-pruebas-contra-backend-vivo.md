---
tipo: bitacora
titulo: Las pruebas usaron el backend en marcha y la limpieza borró lo que apareciera en el listado
estado: vigente
revisado: 2026-12-08
fecha: 2026-10-24
agente: implement
detectado_por: usuario
severidad: riesgo-datos
regla_en: guarda-script
---
# Las pruebas usaron el backend en marcha y la limpieza borró lo que apareciera en el listado

## Qué pasó
Las pruebas hablaban con el backend en marcha. Dejaron documentos de captura en los datos reales, y la limpieza borraba cualquier documento que apareciera en el listado, también los que no había creado la prueba.

## Causa
No existía un ejecutor hermético por defecto. La limpieza se decidía por diferencia de listados, no por los ids que creaba cada prueba.

## Cómo se detectó
Lo detectó el usuario al ver documentos de prueba en sus datos reales.

## Regla que deja
Ejecuta las pruebas solo con `scripts/test.sh`, y borra únicamente los ids que creó tu propia prueba, nunca lo que aparezca en un listado.

## Evidencia
- `6447733` (test(infra): suite hermética por defecto y limpieza solo de lo propio).
- `b9d9d95` (test(captura): pruebas herméticas, sin escribir en documentos reales).
- `AGENTS.md`, líneas 7-8: `scripts/test.sh` es la vía de pruebas y `docker exec forja python -m pytest` queda prohibido.
