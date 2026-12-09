---
tipo: bitacora
titulo: Se recomendó mostrar la clave de acceso en la salida del contenedor
estado: vigente
revisado: 2026-12-08
fecha: 2026-12-08
agente: conductor
detectado_por: review
severidad: riesgo-seguridad
regla_en: solo-bitacora
---
# Se recomendó mostrar la clave de acceso en la salida del contenedor

## Qué pasó
Al proponer a la persona propietaria cómo entregar la clave de acceso en el primer arranque, el conductor recomendó mostrarla una sola vez en la salida del contenedor. Un agente de planificación señaló después que esa salida se conserva en `docker logs`, que puede leer cualquier agente con acceso a Docker. La recomendación se retiró antes de construir nada.

## Causa
Se evaluó la comodidad de «verla una sola vez» sin enumerar los lugares donde se guarda la salida de un contenedor.

## Cómo se detectó
Lo señaló el agente de planificación al revisar la propuesta, antes de que hubiera código.

## Regla que deja
Antes de recomendar dónde se muestra un secreto, enumera todos los lugares donde persiste esa salida (registros del contenedor, archivos de log, historial de la terminal) y descarta los que lee un agente.

## Evidencia
Sin rastro en el repositorio: la recomendación y su retirada ocurrieron en la conversación del 2026-12-08 y no llegó a ningún commit.
