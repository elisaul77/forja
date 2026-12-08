# ADR 0034 - El plazo del trabajo cuenta desde que corre, no desde que llega

Date: 2026-12-08. Status: Accepted. Sustituye solo la frase de la ADR 0013 que dice que la espera en cola se descuenta del `timeout` del propio trabajo (la 0013 no se edita); el resto sigue vigente.

## Contexto

El ejecutor fijaba `limite = llegada + timeout` antes de esperar el cerrojo de un-trabajo-a-la-vez. Con varios procesos usando el sandbox, un script correcto podia esperar turno, quedarse con menos plazo del que necesita y morir a mitad de una exportacion. Ademas la rama «trabajo inexistente» no dejaba rastro, y no se podia distinguir su causa.

## Decision

1. La peticion `ejecutar` admite un campo opcional `espera` (numero, 0 < espera <= `MAX_ESPERA_COLA_S` = 300 s; booleanos, cadenas, `null`, NaN, infinito o fuera de rango dan «pedido invalido», con la misma forma de respuesta de siempre). `timeout` sigue limitado a 600 s.
2. Con `espera`: el ejecutor espera el cerrojo como maximo `espera`; si no lo consigue responde `{"codigo_salida":1,"tiempo_agotado":true,"ocupado":true,"stderr":"sandbox ocupado"}` sin ejecutar el script, y si lo consigue el plazo es `momento_de_adquirir + timeout`. La cota total sigue existiendo: `espera + timeout` <= 900 s. El control de uid del par (`SO_PEERCRED`) se aplica antes de leer el campo.
3. Sin `espera`: semantica identica a la de hoy (`limite = llegada + timeout`).
4. `scripts_runner` manda `espera = MAX_ESPERA_COLA_S` menos lo gastado en su propia cola (minimo 1 s) y pone el plazo del socket en `espera + timeout + MARGEN_SOCKET_S`. `ocupado` se traduce en `ScriptError("sandbox ocupado; reintentar en unos segundos")`.
5. La rama «trabajo inexistente» escribe en el registro del ejecutor `<8 primeros caracteres del id> trabajo inexistente` (sin script, sin variables, sin ruta completa).

## Compatibilidad

| cliente | ejecutor | resultado |
|---|---|---|
| viejo (sin `espera`) | nuevo | plazo desde la llegada, como hoy |
| nuevo | viejo (imagen sin reconstruir) | el ejecutor ignora la clave desconocida: plazo desde la llegada; el cliente da plazo de socket de sobra; un «sandbox ocupado» viejo (`tiempo_agotado` sin `ocupado`) sigue dando `ScriptTimeoutError` |
| nuevo | nuevo | plazo de ejecucion completo tras la cola; `ocupado` limpio |

## Consecuencias

El ejecutor solo cambia al reconstruir la imagen de `forja-sandbox`. No hay cambio de superficie de seguridad: mismos limites, mismo control de uid, una espera acotada en vez de un plazo que se agota en cola.
