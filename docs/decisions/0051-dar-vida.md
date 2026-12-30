---
tipo: decision
titulo: "Dar vida: el conjunto se mueve por contacto, sin definir articulaciones"
estado: aceptada
revisado: 2026-12-30
sustituye:
sustituida_por:
---
# ADR 0051: Dar vida, el conjunto se mueve por contacto

## Contexto

Para ver moverse un conjunto, Forja pedía lo mismo que los demás CAD: definir cada articulación a mano, con su eje y su pieza de apoyo. Casi nadie lo hace, y lo que se mueve entonces es lo que se ha declarado, no lo que la geometría permite. Un eje que no llega a su rodamiento o un engranaje que se traba no se ven hasta imprimirlos.

## Decisión

**Forja entiende el conjunto mirando la forma** (`vida-malla.js`, `vida-core.js`). Busca cilindros y esferas en las mallas y los empareja: un eje en un agujero gira, una bola en un cuenco bascula, dos caras que se tocan van pegadas, un eje sin holgura va apretado. El nombre de la pieza solo se usa para lo que la forma no dice: motor, rodamiento, rueda libre y resorte. Si el documento tiene articulaciones declaradas, esas mandan.

**El movimiento sale del contacto.** Cada pieza es un sólido rígido con su campo de distancias, que se calcula por bloques y solo donde hace falta. El resolutor es XPBD con muchos pasos pequeños. Los engranajes no llevan la relación escrita: giran porque un diente empuja al otro.

**Una malla con varias piezas sueltas se separa sola.** Un STL de un dragón articulado se mueve eslabón a eslabón.

**Máquina o juguete.** Si hay motor, piezas apretadas o pegadas, o articulaciones declaradas, la pieza mayor se queda quieta y no hay gravedad. Si solo hay eslabones sueltos, pesan y caen. Los dos se pueden cambiar.

**También dice lo que conviene revisar:** ejes que no entran en su apoyo o que entran sin holgura en algo fijo, piezas que bailan, que se pisan o que no se unen a nada. Cada aviso lleva al sitio.

**Todo corre en el navegador y fuera del hilo que dibuja.** `vida-worker.js` lleva el mundo y reparte la preparación entre `vida-obrero.js`. No se guarda nada: el documento no cambia.

## Consecuencias

- Preparar un conjunto de 38 piezas tarda unos 7 segundos; uno de 12, menos de dos. El tope es de 260 piezas.
- Si un conjunto es muy pesado va más lento que el tiempo real, pero no a saltos. Las vueltas por minuto se cuentan en el tiempo simulado.
- Las piezas no se doblan ni se rompen, y el rozamiento y las fuerzas son orientativos. Para la resistencia está el ADR 0046.
- La distancia se mide con una rejilla de 0,2 mm: una holgura menor se detecta al analizar, pero al mover puede haber algo de juego. Una unión fina a la que se tira muy fuerte puede solaparse unas décimas.
- Una rosca no se reconoce: el tornillo se queda pegado o gira sin avanzar.
- Los resortes se dibujan estirados entre sus dos apoyos y empujan en línea recta.

## Alternativas descartadas

- **Pedir las articulaciones primero.** Es lo que ya había.
- **Un motor de física general con cascos convexos.** Tapa los agujeros y redondea los dientes, justo lo que aquí importa.
- **Calcular la relación de los engranajes contando dientes.** Se vería girar aunque los dientes no se tocaran.
