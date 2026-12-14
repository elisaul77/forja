---
tipo: bitacora
titulo: Un filtro de nombre en `E2E_ARGS` dejó colgado `ui-smoke.e2e.mjs`
estado: vigente
revisado: 2026-12-14
fecha: 2026-12-14
agente: implement
detectado_por: el-propio-agente
severidad: molestia
regla_en: solo-bitacora
---
# Un filtro de nombre en `E2E_ARGS` dejó colgado `ui-smoke.e2e.mjs`

## Qué pasó
Se ejecutó `scripts/e2e-ui.sh` con un filtro de nombre en `E2E_ARGS` para correr un solo escenario. La ejecución se quedó colgada en `ui-smoke.e2e.mjs`.

## Causa
Con el filtro, `ui-smoke.e2e.mjs` no corre como espera y la ejecución no termina. No se investigó la causa interna.

## Cómo se detectó
La ejecución no terminó y hubo que interrumpirla.

## Regla que deja
Ejecuta `scripts/e2e-ui.sh` sin filtrar `E2E_ARGS`.

## Evidencia
`scripts/e2e-ui.sh` (variable `E2E_ARGS`) y `tests/e2e/ui-smoke.e2e.mjs`.
