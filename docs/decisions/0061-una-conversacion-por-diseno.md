---
tipo: decision
titulo: Cada diseño tiene su propia conversación
estado: aceptada
revisado: 2027-01-01
sustituye:
sustituida_por:
---
# ADR 0061: Cada diseño tiene su propia conversación

## Contexto

Había una sola conversación con el agente para todos los diseños (ADR 0055). Se mezclaban tres cosas:

- **La memoria.** El Claude de Forja seguía siempre la misma sesión: al pedir un cambio en un barco aún tenía presente el dragón de antes.
- **Los encargos.** Dos mensajes seguidos sobre dos piezas llegaban como uno solo, y una respuesta cerraba los dos.
- **El sitio.** Cabían 200 entradas entre todos, y los pasos del agente echaban lo que la persona había dicho.

## Decisión

**La conversación es del documento.** Se ve la de lo que hay delante y cambia al cambiar de pestaña. No hay una lista de chats que ordenar.

- **Un archivo por conversación**, `.taller/charlas/<documento>.json`, con sus entradas y la sesión de Claude que las recuerda. Guarda 400 mensajes y, aparte, 160 pasos.
- **Lo que aún no tiene pieza** se llama `nuevo-…` y pasa a ser del documento en cuanto nace la pieza. Quien la tenía abierta la sigue viendo.
- **Si de una pieza sale otra**, el encargo se va a la conversación de la nueva y en la de partida queda un enlace. La nueva recuerda de dónde viene en una sesión aparte, así que lo que se hable después no vuelve atrás. Si el encargo cambió las dos, se queda donde estaba.
- **Con «3 ideas»**, la conversación pasa a la elegida.
- **Un encargo a la vez.** Solo se juntan los mensajes de la misma conversación; lo de otros diseños espera su turno y se puede quitar de la cola.
- **Las demás avisan sin apartar a nadie de lo que mira:** un punto en la pestaña, una línea en el Almacén y otra encima de la conversación. La pieza solo se abre sola si se estaba viendo la suya.
- **Si Claude no tiene la sesión**, recibe con el siguiente encargo lo último que se dijo ahí.
- **Borrar un diseño para siempre borra su conversación.** En la papelera se conserva.

## Consecuencias

- La conversación única de antes se reparte sola la primera vez. `charla.json` no se toca, y sirve para volver a la versión anterior.
- Las piezas de antes empiezan con una sesión nueva de Claude.
- `esperar_indicacion` entrega los encargos de una conversación por llamada.
- Con lo que se pide para un objeto escaneado la conversación es de lo diseñado, no del objeto.

## Alternativas descartadas

- **Una lista de conversaciones con nombre**, como en un chat. Obliga a ordenar y a acordarse de en cuál se habló de qué. La pieza ya es ese nombre.
- **Guardarla dentro del documento.** Se copiaría al duplicarlo y deshacer un cambio borraría lo hablado.
- **Trabajar en varios diseños a la vez.** El motor puede, pero gasta la cuenta más deprisa y el tope es de la persona. Se puede añadir después.
