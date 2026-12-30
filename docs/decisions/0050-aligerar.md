---
tipo: decision
titulo: "Aligerar: quitar de la pieza lo que no trabaja"
estado: aceptada
revisado: 2026-12-30
sustituye:
sustituida_por:
---
# ADR 0050: Aligerar, quitar de la pieza lo que no trabaja

## Contexto

«Poner a prueba» (ADR 0046) ya sabe cómo se dobla una pieza y dónde sufre, con el cálculo en el navegador. Con eso mismo se puede responder a la pregunta siguiente: qué parte del material no hace nada. En otros CAD es un módulo de pago, con el cálculo en la nube y sin verlo ocurrir.

## Decisión

**En el mismo escenario que la prueba.** Se sujeta y se tira igual. «Aligerar» quita material y, al acabar, la pieza cortada vuelve a la prueba: el resultado se comprueba con el mismo cálculo con el que se midió la original.

**Optimización topológica sobre los cubos de `fem-core.js`** (`aligerar-core.js`, en un worker). SIMP con criterio de optimalidad y tres filtros: grosor mínimo de 1,6 mm, decisión lleno o vacío y, con «Evitar soportes», voladizos de hasta 45° (Langelaar). El encargo se cambia sin empezar de cero.

**Hay cosas que no se tocan:** la sujeción, donde se tira, los agujeros redondos y las caras protegidas. El porcentaje a quitar se aplica a lo demás. Si algo respetado se queda sin unir, se le tiende un puente por el camino más corto y ese material queda fijo.

**Lo que se ve es el cálculo.** El visor pasa de una vuelta a la siguiente cuadro a cuadro. La piel nueva se saca del campo en cada cuadro (`aligerar-malla.js`) y solo se dibuja dentro de la pieza de partida.

**El corte es exacto.** `POST /mallas/recortar` cruza la pieza con el molde calculado: las caras que se conservan son las suyas. Si la malla de ver no cierra (una rosca), busca la misma pieza en la de exportar. No guarda nada; guardar es subir el STL como documento nuevo.

**Antes y después se comparan con la misma fuerza.** Si no se tira del mismo punto, no se muestra el «antes».

## Consecuencias

- Tarda de 10 a 30 segundos según la pieza y el equipo. Con unos 9000 cubos, un detalle más fino que un cubo no se distingue.
- El resultado es una malla, no un sólido con parámetros.
- Una malla hueca de pared más fina que un cubo puede partirse al cortarla. Entonces se avisa y no se entrega.
- Las cifras son orientativas, como en el ADR 0046: material uniforme y macizo, y una carga que no se repite.
- «Evitar soportes» no cuenta los agujeros respetados ni los puentes.

## Alternativas descartadas

- **Calcular en el servidor.** Pararía a los demás y no se vería en vivo.
- **Reforzar a ciegas lo que se queda suelto.** Se probó: a base de subir su peso, la pieza perdía casi toda la rigidez.
- **Calcular con 32 bits para ir más rápido.** El redondeo falseaba las piezas esbeltas: un brazo salía 2,4 veces más blando de lo que es.
- **Guardar la forma de la rejilla sin cortar.** Redondearía los agujeros y las aristas de la pieza.
