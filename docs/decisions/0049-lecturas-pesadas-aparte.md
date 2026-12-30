---
tipo: decision
titulo: Las lecturas pesadas van en un proceso aparte
estado: aceptada
revisado: 2026-12-30
sustituye:
sustituida_por:
---
# ADR 0049: Las lecturas pesadas van en un proceso aparte

## Contexto

OpenCascade no suelta el intérprete de Python mientras calcula. Con el mostertruck (STEP de 80 MB, 91 sólidos), abrir el panel Medidas dejaba a Forja sin contestar ni a `/salud` durante minutos, porque una sola pareja de piezas puede tardar más de 100 segundos. Reconstruir una versión antigua costaba 34 segundos, y viajar en el tiempo (ADR 0048) las pedía todas.

## Decisión

**Desde 2 MB de STEP, otro proceso.** `aparte.py` arranca un proceso por encargo, con prioridad baja, sin la clave del servidor y con tiempo límite. Al acabar devuelve toda su memoria. Uno a la vez de cada clase. Lo pequeño sigue en el proceso principal, porque arrancar otro cuesta unos 3 segundos.

**Medir da lo que quepa en el tiempo.** Las parejas se miden de la más sencilla a la más compleja y se entregan según salen. A los 40 segundos se responde con lo medido, `completo: false` y cuántas parejas había (`candidatos`). Si acaba a tiempo, el resultado es el mismo que en el proceso principal.

**Una versión se construye una vez.** Se guardan hasta 60 por documento y 400 MB; antes, 8. Dos peticiones iguales esperan a la misma.

**El visor pide solo lo que se mira.** Al viajar en el tiempo, la versión de hoy es la malla que ya estaba cargada. Si una versión tarda más de 1,5 segundos, las demás solo se traen al ir a ellas. En una pieza grande, las cotas del plano se piden con un botón (`GET /cotas?ligera=true` contesta `pesada: true`).

## Consecuencias

- Con el mostertruck, mientras se mide o se reconstruye, `/salud` contesta en 0,1 segundos.
- La primera visita a una versión de una pieza grande sigue tardando lo que tarda OpenCascade en leerla.
- `percibir`, `colisiones` y `captura` siguen en el proceso principal: con un conjunto así pueden ocuparlo un rato.
- `GET /medidas` puede responder 503 si ni la lectura del archivo cabe en el tiempo.

## Alternativas descartadas

- **Hilos.** Ya lo eran: el intérprete no se suelta.
- **Varios procesos de uvicorn.** El registro de documentos, los candados y los eventos viven en memoria de uno solo.
- **Un tiempo límite entre pareja y pareja.** No corta la que se eterniza.
