---
tipo: decision
titulo: "Hablar con tu agente: una conversación que se ve trabajar"
estado: aceptada
revisado: 2026-12-31
sustituye:
sustituida_por:
---
# ADR 0055: Hablar con tu agente, una conversación que se ve trabajar

## Contexto

Con el ADR 0054 se podía pedir un diseño, pero el encargo «se iba»: no se sabía si alguien lo había recogido ni qué estaba haciendo. En una sesión real el casco se terminó y nunca apareció en la cabeza. Había tres causas:

1. **La conexión en vivo moría en silencio.** Cuando Docker crea o quita una red en Linux, Firefox cierra las conexiones de eventos y no las rehace. La página seguía diciendo que estaba abierta y Forja contestaba «enviada» al agente sin que nadie hubiera recibido nada.
2. **Una pieza ya hecha no se podía probar.** Solo se veía en la cabeza lo que el agente acabara de enseñar.
3. **Medir choques paraba Forja.** Con 14 piezas muy curvas, `check_colisiones` tuvo el servidor minutos sin contestar a nada, tampoco a la conversación.

## Decisión

**Una sola conversación, a la derecha de todo** (`charla.js`, `app/charla.py`): lo que pide la persona, lo que contesta el agente y cada paso que da, mientras lo da. Se guarda en disco. Se puede escribir a mitad de trabajo: el mensaje le llega al agente con el resultado de la herramienta que esté usando.

**Los pasos los cuenta Forja, no el agente.** El servidor MCP envuelve cada herramienta (`mcp_server/pasos.py`) y anota cuándo empieza, cuándo acaba y qué salió, en palabras de la persona. No depende de que el agente se acuerde. El estado que se enseña solo sale de lo que se ha observado: si nadie escucha, se dice.

**Enviada no es vista.** Las señales del agente contestan `vista: true` solo cuando la página la ha recogido. Si no, esperan media hora y la página se entera también al publicar su presencia, que va por otro camino.

**Las conexiones en vivo se rehacen solas** (`corriente.js`): reintentan, vigilan un latido cada 10 s y sueltan la conexión en las pestañas que llevan un rato ocultas, porque el navegador solo da seis por sitio.

**Cualquier pieza se pone en la cabeza con un clic**: desde el almacén, el banco, la conversación o «Tus piezas». Si se modeló sobre una cabeza va en su sitio; si no, el sitio se deduce de su forma. Un casco de figura se lleva «A mi tamaño». Si se hizo para otra cabeza, Forja repite el guion con la de ahora.

**Un atendedor opcional** (`scripts/agente.sh`): espera en `GET /agente/escucha`, sin gastar nada, y despierta a Claude Code con cada mensaje. Claude arranca sin consola, sin archivos y sin internet; solo puede usar las herramientas de Forja. El script no lee la clave.

**`check_colisiones` y `percibir` se calculan aparte cuando la pieza pesa** (desde 300 KB de STEP), como las medidas del ADR 0049. Los choques se miden exactos durante 15 s y el resto con triángulos (`aprox: true`). Si algo queda sin mirar se lista en `sin_comprobar` y la respuesta nunca es `ok`.

## Consecuencias

- Desde el [ADR 0061](0061-una-conversacion-por-diseno.md) hay una conversación por diseño, en `.taller/charlas/`. «Vaciar» borra solo esa.
- Es una sola para toda Forja: dos personas a la vez comparten hilo.
- El atendedor usa la cuenta de Claude de quien lo lanza y gasta con cada mensaje.
- Un choque medido con triángulos solo cuenta si pasa del 1 % de la pieza menor: dos caras curvas que se tocan se solapan un poco al facetarlas.
- `percibir` sobre una pieza muy compleja puede contestar que se pidan menos sólidos.
- Las caras que no son de ningún sólido se pintan con la pieza más cercana y se avisa. Antes, una sola dejaba al modelo entero sin nombres ni colores.
- «Rehacerla a mi medida» vuelve a ejecutar el guion guardado: tarda lo que tarde el guion (unos 40 s en un casco de 21 piezas).

## Alternativas descartadas

- **Pedir al agente que narre lo que hace**: gasta turnos y se le olvida justo cuando más tarda.
- **WebSocket**: no arregla el corte de red y complica el paso por el proxy del teléfono.
- **Lanzar a Claude desde el contenedor**: obligaría a meter las credenciales de la persona dentro de Forja.
