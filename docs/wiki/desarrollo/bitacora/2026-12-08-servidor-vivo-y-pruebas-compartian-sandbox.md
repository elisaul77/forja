---
tipo: bitacora
titulo: El servidor en vivo y las pruebas compartían el sandbox
estado: vigente
revisado: 2026-12-08
fecha: 2026-12-08
agente: implement
detectado_por: el-propio-agente
severidad: retrabajo
regla_en: guarda-script
---
# El servidor en vivo y las pruebas compartían el sandbox

## Qué pasó
Las ejecuciones de pruebas usaban el sandbox vivo y su volumen de trabajo. Los reinicios del servidor y las ejecuciones simultáneas produjeron fallos intermitentes durante todo el día («trabajo inexistente», «Failed to write STEP file» y, una vez, 13 fallos sin explicar).

## Causa
El arranque de `forja` borra las carpetas de trabajo del volumen compartido, así que reiniciar a mitad de una ejecución destruía trabajos de prueba. Además el sandbox vivo podía correr una imagen vieja y un único ejecutor serializaba toda la suite.

## Cómo se detectó
Por la repetición de fallos que no se podían atribuir a ningún cambio de código, y por el análisis posterior de sus causas.

## Regla que deja
Cada ejecución de pruebas crea su propio proyecto de compose con su sandbox y su volumen, y los borra al terminar; nunca toca el sandbox ni el volumen vivos.

## Evidencia
Commit `02e6bc6`, [ADR 0036](../../../decisions/0036-sandbox-de-pruebas-y-limites.md) (contexto y decisión) y [ADR 0034](../../../decisions/0034-plazo-desde-que-corre.md) (el rastro «trabajo inexistente»). La regla vive en `scripts/test.sh`, `tests/hermetico.sh` y `docker-compose.yml`. El mensaje «Failed to write STEP file» y el recuento de 13 fallos: sin rastro en el repositorio.
