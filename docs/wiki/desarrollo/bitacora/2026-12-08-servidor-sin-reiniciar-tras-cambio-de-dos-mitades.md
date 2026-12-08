---
tipo: bitacora
titulo: Un cambio de servidor y visor quedó a medias porque el servidor no se reinició
estado: vigente
revisado: 2026-12-08
fecha: 2026-12-08
agente: conductor
detectado_por: usuario
severidad: retrabajo
regla_en: solo-bitacora
---
# Un cambio de servidor y visor quedó a medias porque el servidor no se reinició

## Qué pasó
Durante un trabajo en paralelo, un cambio del backend (el detalle del documento empezó a devolver `formato`, y el visor dejó de pedírselo al listado) llegó al disco mientras el servidor en marcha seguía ejecutando el código antiguo. El visor ya usaba el JS nuevo, así que el botón «Explosionar» desapareció para el usuario hasta que se reinició el servidor.

## Causa
El directorio de la aplicación está montado como volumen: el JS se sirve en vivo, pero el proceso de Python no se recarga. Las dos mitades de un mismo cambio, backend y visor, entraron en vigor en momentos distintos.

## Cómo se detectó
Lo detectó el usuario, al ver que el botón no estaba.

## Regla que deja
Cuando un cambio abarca servidor y visor, reinicia el servidor (y recarga la página) antes de darlo por entregado; no dejes llegar la mitad del visor mientras la mitad del servidor no esté en marcha.

## Evidencia
Informe de la sesión del 2026-12-08, sin rastro en el repositorio.
