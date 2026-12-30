---
tipo: decision
titulo: Poner a prueba una pieza en el visor
estado: aceptada
revisado: 2026-12-29
sustituye:
sustituida_por:
---
# ADR 0046: Poner a prueba una pieza en el visor

## Contexto

«Resistencia para FDM» responde con números a una pregunta bien planteada: hay que marcar dónde se sujeta y dónde se carga, y trata la pieza como una viga. No sirve para explorar («¿por dónde se rompería esto?») ni para piezas que no son una viga, con agujeros, codos o nervios.

## Decisión

«Poner a prueba» (riel del visor, bloque Imprimir, o tecla T) deja agarrar la pieza por cualquier punto y tirar. La pieza se dobla, se pone al rojo donde sufre y, al llegar a su límite, se parte y el trozo cae.

**Elementos finitos en el navegador** (`fem-core.js`, puro y con pruebas), en un worker. La malla se convierte en unos 9000 cubos (hexaedros de 8 nodos con modos incompatibles) que pesan según el material que contienen. Se resuelve con gradiente conjugado y multimalla, en torno a un segundo por agarre, y se enseñan las soluciones intermedias.

**Un agarre, todas las direcciones.** El problema es lineal: se resuelve 1 N en X, Y y Z a la vez y cualquier otra fuerza en ese punto es una suma. Por eso la respuesta sigue a la mano y cambiar de material u orientación es inmediato. Los campos viajan a la GPU como texturas 3D; el sombreado deforma y colorea.

**Cuándo rompe.** Von Mises contra la resistencia del hilo y, entre capas, tracción y cortante contra su unión. Las resistencias son las mismas de `resistencia-core.js`. La grieta nace en el punto que manda, con la normal de las capas o la de la tensión principal. El camino que sigue después es un plano rugoso: ilustra, no se calcula.

**Lo que se ve está exagerado, y se dice.** La deformación se amplía hasta que se aprecie y el rótulo muestra el factor junto a los milímetros reales. La distancia que se arrastra es una fracción de la rotura, no una fuerza fija: así cualquier pieza se puede romper con el mismo gesto.

## Comprobación

Contra la teoría de vigas (Timoshenko), en barras y chapas de 100 mm con esbeltez entre 10 y 67, la flecha se queda entre un 2,6 % por debajo y un 1,5 % por encima, y la tensión a media barra a menos del 2,5 %.

El resguardo numérico de la diagonal va solo en el precondicionador. Sumado a la matriz actuaba como un muelle a tierra en cada nodo y quitaba el 19 % de la flecha a una tira esbelta, más cuanto más fina la malla. Hay una prueba que lo vigila.

No se ha contrastado con piezas impresas y rotas de verdad.

## Alternativas consideradas

- Ampliar el modelo de viga: no vale para codos, placas con agujeros ni nervios.
- Resolver en el servidor con CalculiX o similar: más completo, pero añade una dependencia pesada y no sigue a la mano.
- Una deformación solo visual, sin cálculo: parecería una respuesta sin serlo.

## Consecuencias

- Es orientativo. Trata la pieza como maciza: con poco relleno aguanta menos. Es lineal, sin plasticidad, fatiga, pandeo ni holguras, y por debajo del tamaño del cubo no ve los detalles.
- Se prueba una pieza cada vez. Las demás se ven en transparente y se eligen tocándolas.
- No sustituye a «Resistencia para FDM», que sigue siendo la que usa el agente.
- Por encima de 600 000 triángulos no se prueba, y lo avisa.
- Si el documento cambia con la prueba abierta, se cierra y el visor enseña el cambio.
- Con `prefers-reduced-motion` no hay demostración en bucle, giro de cámara ni caída animada.
- Se comprueba con `tests/web/fem-core.test.mjs` y el escenario 16 de `tests/e2e/ui-smoke.e2e.mjs`.
