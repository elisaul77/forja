---
tipo: bitacora
titulo: El primer arreglo de Esc en «Acceso» pasó con un DOM falso y falló en Chrome real
estado: vigente
revisado: 2026-12-14
fecha: 2026-12-14
agente: implement
detectado_por: el-propio-agente
severidad: retrabajo
regla_en: solo-bitacora
---
# El primer arreglo de Esc en «Acceso» pasó con un DOM falso y falló en Chrome real

## Qué pasó
Al cerrar con Esc el diálogo «Acceso a Forja» mientras la clave nueva estaba en pantalla, la clave se perdía. El primer arreglo cancelaba el evento `cancel`. Las pruebas con un DOM de pega pasaban, pero en Chrome real el diálogo seguía cerrándose.

## Causa
Chrome entrega un `cancel` no cancelable en ciertos casos (Esc sin gesto previo o un segundo Esc seguido), así que `preventDefault()` no tiene efecto. El DOM de pega siempre entregaba un evento cancelable y no podía mostrarlo.

## Cómo se detectó
Al ejecutar el escenario en el navegador real de la prueba e2e.

## Regla que deja
Una conducta de cierre de diálogos se demuestra en la ejecución e2e con navegador real (`scripts/e2e-ui.sh`), no solo con un doble del DOM. Si el navegador cierra el diálogo, hay que volver a abrirlo.

## Evidencia
Commits `4abeb4a` y `9b4ef1f`; `tests/e2e/acceso.e2e.mjs`.
