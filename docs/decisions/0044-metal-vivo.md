---
tipo: decision
titulo: Metal vivo, el visor muestra lo recién forjado
estado: aceptada
revisado: 2026-12-29
sustituye:
sustituida_por:
---
# ADR 0044: Metal vivo, el visor muestra lo recién forjado

## Contexto

Cuando el agente cambia una pieza, el visor sustituía una malla por otra en un cuadro. En un ensamble de cien piezas no había forma de saber qué se movió sin abrir el historial. Además el visor pintaba todo con un gris mate y luz plana, sin suelo ni sombra, y la rejilla medía siempre 400 mm: enorme para un tornillo, pequeña para un coche.

## Decisión

**Lo que cambia se pone al rojo y se enfría.** Al llegar una malla nueva el navegador compara sus triángulos con los de la anterior (huella de 32 bits por triángulo, redondeo a 1/200 mm) y enciende solo los que no estaban. Un aviso nombra las piezas nuevas, cambiadas y quitadas y ofrece «Ver otra vez». Al abrir un documento, la pieza se forja de abajo arriba.

**El visor es un taller** (`taller.js`): entorno de luz generado al vuelo, una luz fija que proyecta sombra, suelo y rejilla a la escala del modelo. Una pieza sin filamento asignado se ve de acero; con filamento, de plástico de su color.

**La Vitrina** (`vitrina.js`, tecla V) enseña la pieza sola, a pantalla completa, y puede grabarla en vídeo. Al salir restaura cámara, explosión y selección.

Reglas que se mantienen:

- Todo es de display. No cambia la geometría, las notas ni lo que se exporta, y no hay llamadas nuevas al servidor.
- El visor sigue pintando por evento. `Taller.animar` solo tiene bucle mientras dura una animación, y la sombra se recalcula solo si algo se mueve.
- Con `prefers-reduced-motion` no hay forja, ni brillo, ni vuelo de cámara: el aviso de texto queda.
- Las capturas terminan los efectos antes de leer el lienzo.

## Alternativas consideradas

- Calcular las piezas cambiadas en el servidor: ya existe para comparar revisiones, pero añade una petición por cambio y no dice qué caras cambiaron dentro de una pieza.
- Posprocesado (oclusión ambiental, resplandor): dobla el coste por cuadro y hay que incluir más módulos de three.js.

## Consecuencias

- Una cara plana que recibe un agujero se vuelve a triangular y brilla entera, no solo el borde del agujero.
- Dos mallas de más de 1,5 millones de triángulos no se comparan: cambian sin aviso.
- `taller.js` rellena el hueco `CustomToneMapping` de three r160 con el mapeo neutro de Khronos. Al actualizar three.js conviene usar el que ya trae.
- Se comprueba con `tests/web/metal-core.test.mjs` y el escenario 14 de `tests/e2e/ui-smoke.e2e.mjs`.
