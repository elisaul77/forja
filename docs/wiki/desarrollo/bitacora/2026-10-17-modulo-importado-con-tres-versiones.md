---
tipo: bitacora
titulo: `orca.js` se importó con tres URLs `?v=` distintas y el navegador cargó tres módulos
estado: vigente
revisado: 2026-12-08
fecha: 2026-10-17
agente: implement
detectado_por: review
severidad: retrabajo
regla_en: solo-bitacora
---
# `orca.js` se importó con tres URLs `?v=` distintas y el navegador cargó tres módulos

## Qué pasó
`orca.js` se importó desde varios archivos con tres valores distintos de `?v=`. El navegador trató cada URL como un módulo distinto, con su propia instancia.

## Causa
Las cadenas de versión de caché se escribían a mano en cada importador y se desalinearon.

## Cómo se detectó
Lo detectó la revisión de la fase 24a, que lo dejó anotado como limpieza pendiente.

## Regla que deja
Importa cada módulo con una única versión `?v=` en todos sus importadores, y cambia esa versión en todos a la vez.

## Evidencia
- `plans/anatomy-ideas-state.md`, nota de la fase 24a (privado; citado como texto, sin enlace).
- Estado actual: `app/web/static/js/tabs.js:17`, `app/web/static/js/cupon.js:6` y `app/web/static/js/toolbar-ui.js:12` importan `orca.js?v=4`. La coincidencia se mantiene a mano; no encontré ninguna comprobación automática que la verifique.
