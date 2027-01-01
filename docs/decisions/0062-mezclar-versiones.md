---
tipo: decision
titulo: Mezclar las versiones de un diseño
estado: aceptada
revisado: 2027-01-01
sustituye:
sustituida_por:
---
# ADR 0062: Mezclar las versiones de un diseño

## Contexto

El agente sabe hacer variantes, una por rama. Elegir obligaba a quedarse con una entera: «la altura de esta y la boca de aquella» era otro encargo. Además:

- **Las variantes no se veían.** Salían en Inspeccionar > Ramas, no en la conversación donde se pidieron.
- **«3 variantes» y «Revisar» no llegaban a nadie.** Dejaban una indicación que el Claude de Forja no lee.
- **El agente no tenía dicho cuándo abrir una rama**, así que probaba los cambios arriesgados sobre la pieza buena.

## Decisión

**Dos versiones del mismo guion son dos juegos de medidas, y entre ellos hay infinitas piezas.** «Mezclar» (tecla K) pone la pieza en el centro de un mapa y sus versiones alrededor. Al arrastrar el punto la pieza se transforma; al soltarlo, el kernel la fabrica con esas medidas exactas.

- **Las esquinas** son las ramas con el mismo guion y otras medidas, hasta seis. Con menos de tres se completan con las medidas de la pieza que más se notan, llevadas casi a su tope.
- **Los pesos** de un punto son los de su triángulo: el centro y las dos versiones vecinas. Lo que cuenta cosas (dientes, vértebras) salta de entero en entero.
- **A dónde va cada punto lo dice el kernel.** Dos versiones del mismo guion suelen tener las mismas caras en el mismo orden, así que cada punto de la malla se pregunta en la cara o el canto equivalente (`app/mezcla_caras.py`). Se acepta solo si coinciden la superficie y la caja. La pieza que no casa se malla aparte y el visor la empareja por cercanía.
- **Lo que se ve al arrastrar es una aproximación** entre esas mallas y se marca con «≈». Solo la pieza forjada enseña cifras sin esa marca y se puede guardar.
- **El mapa se colorea solo.** Con la forja libre, Forja hace puntos sueltos y pinta cuánto material lleva cada zona y dónde la pieza no sale, se parte o choca. Cede el turno si la persona mueve el punto o el agente trabaja.
- **Quedarse con una mezcla crea una rama nueva** (`mezcla-1`, …). Si el punto está justo en una versión, se cambia a ella. La de partida no se toca nunca.

**Las variantes aparecen en la conversación**, cada una con su foto, en qué destaca, «Quedarme con esta» y «Mezclarlas». El agente puede darlas con otras medidas o con otro guion. Una que falla no deja una rama a medias.

**«3 variantes» y «Revisar» escriben en la conversación de la pieza.** Las instrucciones del agente dicen que abra una rama cuando el cambio sea grande o pueda salir mal, y que no fusione ni borre sin que se lo pidan.

## Alternativas descartadas

- **Mezclar las mallas y guardar eso.** Sería inmediato, pero lo guardado no tendría medidas ni STEP.
- **Forjar en cada movimiento.** Un punto cuesta de 0,1 a 10 s según la pieza.
- **Emparejar siempre por cercanía.** En paredes finas la cara de dentro y la de fuera se cruzan al sumar versiones.
- **Mezclar versiones con guiones distintos.** No hay medidas comunes que recorrer. Se listan aparte.

## Consecuencias

- Llevar la malla es mucho más rápido que mallar: en un jarrón ondulado, 0,2 s en vez de 9. Lo que tarda un punto es ya casi solo su guion.
- Forjar un punto no escribe en el documento ni en su historial. Ocupa la forja, que hace un trabajo a la vez.
- Los choques se comprueban sobre mallas: el cálculo exacto pasaba del minuto en formas orgánicas. Sirve para avisar; «Comprobar» da el volumen exacto.
- Para comparar variantes, la revisión de impresión toma 250 muestras por pieza en vez de 1500. Antes de imprimir, la elegida se revisa a fondo.
- Una pieza sin medidas declaradas, o con la forma cambiada a mano, no se puede mezclar y se explica por qué.
- «Simular impresión» deja la rueda del dedo para hacer sitio a «Mezclar». Sigue en la barra y en la cinta.
