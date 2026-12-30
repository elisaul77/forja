---
tipo: decision
titulo: La Forja es un lugar
estado: aceptada
revisado: 2026-12-30
sustituye:
sustituida_por:
---
# ADR 0048: La Forja es un lugar

## Contexto

Cada función del visor se había hecho por separado. Los documentos eran una lista de nombres; el mismo mando salía en el riel, en la cinta y en la barra de vista; el historial era un grafo para quien conoce git; y las articulaciones pedían escribir coordenadas. Cada cosa funcionaba, pero había que saber dónde estaba y cómo se llamaba.

## Decisión

**Se entra por el almacén.** Sin `?abrir=`, Forja enseña todas las piezas en baldas, con su geometría real. La búsqueda mira también los nombres de las piezas de dentro. «A escala real» las pone a todas a la misma escala. Al coger una, vuela al banco.

**El banco tiene un sitio para cada cosa.** Abajo, una sola barra con lo que se hace con la pieza. A la derecha, el lomo de un cuaderno: cada ficha abre su panel y, si se pulsa otra vez, lo cierra. Un cubo dice desde dónde se mira y lleva a cualquier cara, arista o esquina.

**Los paneles enseñan la pieza.** Cada sólido lleva su miniatura y su medida. Los nombres internos (`holgura_radial`) se leen como palabras. Pasar por una fila enciende la pieza en el visor.

**El historial se recorre.** «Viajar en el tiempo» (tecla Y) pone las versiones en una línea y transforma una en otra. Volver a una versión usa la restauración de siempre: crea un paso más y no borra nada. El grafo sigue en el panel Historial, para ramas y fusiones.

**Las articulaciones se cogen con la mano.** Con el panel Ensamble abierto, se arrastra la pieza y se mueve por su eje, dentro de sus límites. El eje se define tocando un agujero, una arista o una cara. Mover no guarda: se guarda al aplicar.

**El tamaño se compara con algo conocido:** una moneda, una pila, una tarjeta, una lata o un balón al lado de la pieza.

## Consecuencias

- El almacén pide la malla de cada documento, la aligera en un proceso aparte (hasta 36 000 triángulos) y la guarda en el navegador. La primera visita tarda; las siguientes, no.
- Sin WebGL o con movimiento reducido, el almacén y el banco siguen siendo usables con teclado.
- No hay rutas ni formatos nuevos: todo es del visor.
- «Repetición del diseño» pasa a ser «Viajar en el tiempo»; la página para grabar con rótulos se abre desde dentro.
- El viaje recorre como mucho las últimas versiones que cambian la geometría (`MAX_VERSIONES`); las demás están en el panel Historial.

## Alternativas descartadas

- **Miniaturas hechas en el servidor.** Son una foto fija y pintan cada pieza de un color chillón; con la malla se puede girar, comparar tamaños y hacer que la pieza vuele al banco.
- **Más botones en la cinta.** Es el problema de partida.
