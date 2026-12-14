---
tipo: indice
titulo: Bitácora de errores del agente constructor
estado: vigente
revisado: 2026-12-14
---
# Bitácora de errores del agente constructor

Cada entrada es un error que cometió un agente al construir Forja, con la regla que deja y el lugar donde esa regla vive hoy (`regla_en`). Una regla que solo está en la bitácora no ha cambiado nada: por eso las entradas con `regla_en: solo-bitacora` van en la lista de reglas sin automatizar.

Para añadir una entrada, copia la plantilla `docs/wiki/plantillas/bitacora.md` y nombra el archivo `AAAA-MM-DD-slug.md`.

## Reglas sin automatizar

Estas reglas viven solo aquí. Convertirlas en una prueba, una guarda de script o una línea de `AGENTS.md` es trabajo pendiente.

- [Esc en «Acceso» probado solo con un DOM falso](2026-12-14-cancel-no-cancelable-solo-probado-con-dom-falso.md): el arreglo pasó las pruebas con doble del DOM y falló en Chrome real.
- [filtro e2e cuelga ui-smoke](2026-12-14-filtro-e2e-cuelga-ui-smoke.md): un filtro de nombre en `E2E_ARGS` dejó colgada la ejecución.
- [servidor sin reiniciar tras un cambio de dos mitades](2026-12-08-servidor-sin-reiniciar-tras-cambio-de-dos-mitades.md): el visor usó el JS nuevo mientras el servidor seguía con el código antiguo.
- [pkill mató la shell propia](2026-12-08-pkill-mato-su-propia-shell.md): `pkill -f` coincidió con la línea de comandos de la shell del agente.
- [tail perdió el resumen](2026-12-08-tail-perdio-el-resumen.md): una ejecución larga canalizada a `tail` no dejó nada que releer.
- [clave en la salida del contenedor](2026-12-08-clave-en-salida-del-contenedor.md): se recomendó mostrar la clave donde la salida queda en `docker logs`.
- [encargo más corto que el plan](2026-12-08-encargo-mas-corto-que-el-plan.md): el encargo recortó el alcance del plan aprobado.
- [alcance ampliado en una ronda de corrección](2026-12-08-alcance-ampliado-en-ronda-de-correccion.md): se añadieron mejoras nuevas a una vuelta que solo debía corregir.
- [Premisa falsa sobre el volumen](2026-10-01-premisa-falsa-aviso-volumen.md): un plan dio por medido un dato que se medía después.
- [Evidencia de otra generación](2026-10-02-evidencia-de-otra-generacion.md): una ejecución se atribuyó a un proceso que no era el nuevo.
- [Módulo importado con tres versiones](2026-10-17-modulo-importado-con-tres-versiones.md): `orca.js` se cargó como tres módulos por tres URLs distintas.

## Por agente

- `conductor`: [servidor sin reiniciar tras un cambio de dos mitades](2026-12-08-servidor-sin-reiniciar-tras-cambio-de-dos-mitades.md), [botón ◇ descrito sin leer su etiqueta](2026-12-08-boton-malla-no-es-explosionar.md), [pkill mató la shell propia](2026-12-08-pkill-mato-su-propia-shell.md), [tail perdió el resumen](2026-12-08-tail-perdio-el-resumen.md), [clave en la salida del contenedor](2026-12-08-clave-en-salida-del-contenedor.md), [encargo más corto que el plan](2026-12-08-encargo-mas-corto-que-el-plan.md), [alcance ampliado en una ronda de corrección](2026-12-08-alcance-ampliado-en-ronda-de-correccion.md), [evidencia de otra generación](2026-10-02-evidencia-de-otra-generacion.md).
- `implement`: [Esc en «Acceso» probado solo con un DOM falso](2026-12-14-cancel-no-cancelable-solo-probado-con-dom-falso.md), [filtro e2e cuelga ui-smoke](2026-12-14-filtro-e2e-cuelga-ui-smoke.md), [tanda rápida convertía fallos en omitidas](2026-12-08-tanda-rapida-convertia-fallos-en-omitidas.md), [servidor vivo y pruebas compartían sandbox](2026-12-08-servidor-vivo-y-pruebas-compartian-sandbox.md), [script asignó el resultado](2026-12-08-script-asignaba-resultado.md), [formato rompió las claves compactas](2026-12-08-formato-rompio-claves-compactas.md), [distancia denormal como hueco](2026-09-28-distancia-denormal-como-hueco.md), [pruebas contra el backend vivo](2026-10-24-pruebas-contra-backend-vivo.md), [node test sin glob](2026-10-02-node-test-sin-glob.md), [módulo importado con tres versiones](2026-10-17-modulo-importado-con-tres-versiones.md).
- `planning`: [premisa falsa sobre el volumen](2026-10-01-premisa-falsa-aviso-volumen.md).

## Por severidad

- `riesgo-seguridad`: [clave en la salida del contenedor](2026-12-08-clave-en-salida-del-contenedor.md).
- `riesgo-datos`: [pruebas contra el backend vivo](2026-10-24-pruebas-contra-backend-vivo.md).
- `retrabajo`: [Esc en «Acceso» probado solo con un DOM falso](2026-12-14-cancel-no-cancelable-solo-probado-con-dom-falso.md), [encargo más corto que el plan](2026-12-08-encargo-mas-corto-que-el-plan.md), [alcance ampliado en una ronda de corrección](2026-12-08-alcance-ampliado-en-ronda-de-correccion.md), [tanda rápida convertía fallos en omitidas](2026-12-08-tanda-rapida-convertia-fallos-en-omitidas.md), [servidor vivo y pruebas compartían sandbox](2026-12-08-servidor-vivo-y-pruebas-compartian-sandbox.md), [servidor sin reiniciar tras un cambio de dos mitades](2026-12-08-servidor-sin-reiniciar-tras-cambio-de-dos-mitades.md), [tail perdió el resumen](2026-12-08-tail-perdio-el-resumen.md), [script asignó el resultado](2026-12-08-script-asignaba-resultado.md), [formato rompió las claves compactas](2026-12-08-formato-rompio-claves-compactas.md), [premisa falsa sobre el volumen](2026-10-01-premisa-falsa-aviso-volumen.md), [distancia denormal como hueco](2026-09-28-distancia-denormal-como-hueco.md), [evidencia de otra generación](2026-10-02-evidencia-de-otra-generacion.md), [módulo importado con tres versiones](2026-10-17-modulo-importado-con-tres-versiones.md).
- `molestia`: [filtro e2e cuelga ui-smoke](2026-12-14-filtro-e2e-cuelga-ui-smoke.md), [botón ◇ descrito sin leer su etiqueta](2026-12-08-boton-malla-no-es-explosionar.md), [pkill mató la shell propia](2026-12-08-pkill-mato-su-propia-shell.md), [node test sin glob](2026-10-02-node-test-sin-glob.md).
