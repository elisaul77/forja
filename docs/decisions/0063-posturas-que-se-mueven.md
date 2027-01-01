---
tipo: decision
titulo: Un conjunto con posturas se mueve solo
estado: aceptada
revisado: 2027-01-01
sustituye:
sustituida_por:
---
# ADR 0063: Un conjunto con posturas se mueve solo

## Contexto

Un T‑Rex que se cierra en un huevo salía volando a pedazos en «Dar vida»: 83 trozos, hasta 4,3 m/s sin que nadie lo tocara. Había tres causas:

- **Forja ya sabía cómo se movía y no lo usaba.** El documento tiene seis posturas (ADR 0043), cada una con el sitio exacto de cada pieza. «Dar vida» no las miraba.
- **No podía tener articulaciones.** Un nombre con varios sólidos («garras», «dientes») se rechazaba como repetido, así que se caía al motor de contacto (ADR 0051).
- **Ese motor separa lo que se pisa.** En una figura orgánica las piezas se dibujan unas dentro de otras, y separarlas de golpe las lanza.

Y la persona no sabía qué pedirle al agente para arreglarlo.

## Decisión

**Las articulaciones se deducen de las posturas** (`app/movimiento.py`). Lo que nunca cambia de sitio entre sí es un cuerpo. Entre dos cuerpos, si todo lo que cambia es un giro o un deslizamiento sobre una misma recta, hay una articulación, con sus topes. De las posibles se eligen las que se tocan y tienen el eje dentro; un eje en el aire no es una bisagra. No hay que definir nada.

«Dar vida» usa lo primero que tenga, por este orden:

1. Las posturas: va de una a otra sola, camina si hay un paso a cada lado y se puede coger.
2. Las articulaciones definidas (ADR 0060), ahora también con piezas de varios sólidos.
3. Los pasadores cautivos que encuentra en la forma.
4. El contacto (ADR 0051), con una regla nueva: **si nadie empuja, nada gana fuerza**. Lo que sobra es error de cálculo y se quita.

**El agente enseña su plan** (`plan`). Es uno por encargo, se tacha en la conversación y, si se queda a medias, lo dice. Sus instrucciones explican cómo dar movimiento y le piden mirar `se_mueve` antes de terminar.

**El pedido lo escribe Forja.** «Que lo arregle el agente» manda lo que se ve en «Conviene revisar»; «Que el agente le dé vida» aparece cuando no hay posturas.

## Alternativas descartadas

- **Pedir al agente que defina las articulaciones.** Repite a mano lo que las posturas ya dicen, y puede contradecirlas.
- **Solo poner un tope de velocidad.** Las piezas ya no volarían, pero seguirían desarmándose.
- **Interpolar cada pieza de una postura a otra.** Las piezas se separarían de sus ejes por el camino.

## Consecuencias

- En el T‑Rex: 16 cuerpos y 15 articulaciones en menos de 0,1 s, a menos de 0,06 mm de la malla que fabrica el kernel.
- Una postura que no cuadra con un eje por pieza se deja fuera y se dice cuál y por qué. Los «plato» no cuentan.
- Entre dos posturas el camino es el directo. No se busca uno que esquive: lo que se atraviesa se avisa.
- Una rótula no se deduce: hacen falta dos ejes seguidos con una pieza en medio.
