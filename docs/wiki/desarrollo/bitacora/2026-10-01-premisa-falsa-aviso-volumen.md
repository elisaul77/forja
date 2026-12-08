---
tipo: bitacora
titulo: Una premisa de plan sobre dónde se mide el volumen llevó a construir `aviso_volumen` sobre un dato falso
estado: vigente
revisado: 2026-12-08
fecha: 2026-10-01
agente: planning
detectado_por: review
severidad: retrabajo
regla_en: solo-bitacora
---
# Una premisa de plan sobre dónde se mide el volumen llevó a construir `aviso_volumen` sobre un dato falso

## Qué pasó
El plan afirmó que los volúmenes de `solidos.json` se miden antes del viaje de ida y vuelta por STEP. Sobre esa premisa se construyó `aviso_volumen`, que después se retiró.

## Causa
La premisa se tomó de un único punto de llamada. Todos los demás llamadores ya pasaban la forma reimportada tras el viaje por STEP.

## Cómo se detectó
Lo detectó la revisión, después de que `aviso_volumen` estuviera construido sobre la premisa.

## Regla que deja
Un plan que afirme dónde se mide un dato cita y lee cada llamador de ese dato antes de construir sobre la premisa.

## Evidencia
- `2440c09`: añade `aviso_volumen`.
- `6c5fd30`: lo retira.
