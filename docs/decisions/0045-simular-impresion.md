---
tipo: decision
titulo: Simular la impresión en el visor
estado: aceptada
revisado: 2026-12-29
sustituye:
sustituida_por:
---
# ADR 0045: Simular la impresión en el visor

## Contexto

Forja diseña para imprimir, pero entre el modelo y la máquina no se veía nada: para saber cómo se tumba una pieza, si cabe o cuánto tarda había que abrir OrcaSlicer. En un ensamble, además, había que separar y colocar las piezas a mano antes de poder mirarlo.

## Decisión

«Simular impresión» (riel del visor, bloque Imprimir, o tecla L) imprime delante del usuario lo que se ve en el visor:

1. Cada pieza se apoya en su mejor cara y se reparte en tantos platos de 220 × 220 mm como hagan falta. Si se está viendo una disposición «plato», se respeta tal cual.
2. La boquilla recorre los contornos reales de cada capa: dos paredes, relleno en rejilla al 10 % y macizo donde faltan pocas capas para el aire.
3. Al acabar, las piezas salen del plato y se montan solas en su sitio.

**Se lamina en el navegador** (`impresion-core.js`, puro y con pruebas) con la malla que el visor ya tiene. No hay rutas nuevas ni trabajo para el servidor. La malla se indexa por altura, así que cortar una capa cuesta unos milisegundos y la barra se puede arrastrar.

**Solo se laminan las capas que se ven.** El modo rápido agrupa capas (como mucho 72 grupos) y dura unos 30 s; «Capa a capa» las recorre todas. Tiempo y material salen de unas 40 capas de muestra por plato.

**El tiempo es una estimación** ajustada con 23 trabajos de OrcaSlicer para la Ender-3 V3 SE del autor: 4,5 s por capa, paredes a 40 mm/s y relleno a 200 mm/s efectivos. Sobre los recorridos de esos trabajos, el error medio es del 12 %. Laminadas de punta a punta tres piezas con OrcaSlicer y los mismos ajustes (6 min, 1 h 07 y 1 h 43), Forja dio 6, 55 y 122 min, y entre un 6 y un 9 % menos de filamento. La pantalla dice que es aproximado y que no cuenta soportes.

`escenario.js` reúne lo que comparten la simulación y la Vitrina: pantalla completa, grabación de vídeo, teclado y vuelta a la vista anterior.

Se mantienen las reglas del ADR 0044: todo es de display, solo hay bucle mientras el modo está abierto y con `prefers-reduced-motion` se abre en pausa.

## Alternativas consideradas

- Llamar a OrcaSlicer en el servidor y pintar su G-code: exacto, pero añade una dependencia pesada, tarda en cada cambio y no sabe montar el conjunto al final.
- Un plano de corte sin recorrido: mucho más simple, pero no enseña el relleno, los contornos ni el tiempo.

## Consecuencias

- No sustituye al laminador: no genera soportes, falda, puentes ni G-code.
- La orientación mira apoyo y voladizo, no resistencia ni acabado.
- Por encima de 400 piezas, o de 9 platos, el conjunto se imprime como está, en un bloque.
- Si el documento cambia con la simulación abierta, se cierra y el visor enseña el cambio.
- Se comprueba con `tests/web/impresion-core.test.mjs` y el escenario 15 de `tests/e2e/ui-smoke.e2e.mjs`.
