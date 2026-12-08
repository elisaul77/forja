---
tipo: bitacora
titulo: Una ejecución dada por posterior al arreglo la sirvió un proceso que arrancó antes de los bytes nuevos
estado: vigente
revisado: 2026-12-08
fecha: 2026-10-02
agente: conductor
detectado_por: review
severidad: retrabajo
regla_en: solo-bitacora
---
# Una ejecución dada por posterior al arreglo la sirvió un proceso que arrancó antes de los bytes nuevos

## Qué pasó
Una ejecución se registró como posterior al arreglo, pero la atendió un proceso arrancado antes de que existieran los bytes nuevos. La evidencia no correspondía a la versión que se quería validar.

## Causa
La evidencia no se fechó frente a la hora de arranque del contenedor (`StartedAt`) ni frente a la fecha de modificación del archivo cambiado.

## Cómo se detectó
Lo detectó la revisión de la fase 10.1, al comparar las fechas.

## Regla que deja
Antes de afirmar que un arreglo está probado en ejecución, compara la fecha de la evidencia con `StartedAt` del contenedor y con la fecha de modificación del archivo cambiado.

## Evidencia
- `plans/forja-state.md`, fase 10.1, rondas de revisión del 2026-10-02 (privado; citado como texto, sin enlace).
