---
tipo: decision
titulo: Varias disposiciones de las mismas piezas en un documento
estado: aceptada
revisado: 2026-12-28
sustituye:
sustituida_por:
---
# ADR 0043: Varias disposiciones de las mismas piezas en un documento

## Contexto

Una armadura se mira puesta en la muñeca y se imprime repartida en la cama. Hasta ahora eran dos documentos con el mismo núcleo copiado, y nada impedía que uno se quedara atrás: de hecho los dos scripts ya diferían en una línea. Hace falta que las dos vistas salgan de las mismas piezas, sin que notas, historial, ramas, cotas y análisis, que trabajan sobre un único STEP por documento, tengan que aprender a manejar varios.

## Decisión

El script declara las piezas una vez y las coloca varias:

- `construir(p)` devuelve cada pieza en su sistema propio.
- `disposiciones(p, piezas)` devuelve `{"puesta": {...}, "plato": {...}}`. Un valor `Location` (`Pos`, `Rot`) coloca `piezas[nombre]`: la forma no puede diferir entre disposiciones. Un valor con forma propia sirve para piezas flexibles, ya colocadas. Una pieza que no aparece está ausente ahí.

**La primera disposición es la geometría del documento** (su STEP). Todo lo existente sigue trabajando sobre ella sin cambios.

**Las demás son datos derivados** en `.disposiciones/<id>/<clave>.json` (una matriz rígida por pieza respecto a la principal, sólidos medidos e informe) y `<clave>.step.gz` (solo las formas que no se obtienen moviendo la principal). `clave` es el sha256 de ese contenido y **viaja en la cabecera del STEP** (`FILE_DESCRIPTION`). Deshacer, restaurar o cambiar de rama devuelven un STEP que nombra sus propias disposiciones, sin tocar los snapshots. Una geometría editada por otra vía (pose de ensamble, candidato, traer piezas) se reescribe sin la marca: Forja responde `aviso_disposiciones` en vez de emparejarla con un plato viejo.

La clave entra en `revision`, así que un cambio que solo afecta al plato también refresca el visor. Un documento sin disposiciones conserva su revisión.

**Imprimir usa el plato**: la primera disposición cuyo nombre empieza por «plato» es la que leen `/fdm`, `/exportar` en `stl` y `3mf`, `/descarga` (Orca) y la exportación de diseño, que entonces ignora las rotaciones de impresión guardadas porque el plato ya es la postura. `step` y los planos usan la principal.

El servidor no confía en lo que escribe el sandbox: valida nombres, que cada matriz sea rígida, sin reflejo y acotada, y que el número de sólidos coincida. Una pieza flexible que difiere en número de sólidos o más de un 1 % en volumen sale en `desajustes`.

En el visor, las disposiciones que no son la principal son de solo vista, porque los puntos de notas, trazos y cotas pertenecen a la principal.

## Alternativas consideradas

- Vincular dos documentos: exige sincronizar dos historiales y siempre hay un momento en que uno está atrasado.
- Un STEP completo por disposición: duplica cada pieza rígida y deja que difieran, que es el problema de partida.
- Guardar las disposiciones en cada snapshot: hay siete rutas que arman snapshots por su lado, y olvidar una perdería el plato en silencio.

## Consecuencias

- Leer el plato importa la geometría principal y las formas propias; la malla del visor se guarda en caché por revisión y disposición.
- El almacén crece con cada geometría distinta, como el historial, y se borra al purgar el documento. Una fusión simulada puede dejar un par de archivos sin uso.
- El sandbox lleva el código en su imagen: tras cambiar esta parte hay que reconstruir (`docker compose up -d --build`).
- Reutilizar una pieza entre documentos distintos (la muñeca) queda fuera de esta decisión.
- Se comprueba con `tests/test_disposiciones.py` y `tests/web/disposiciones.test.mjs`.
