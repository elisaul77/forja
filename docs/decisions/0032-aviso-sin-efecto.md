# ADR 0032 - `aviso` cuando una operacion no cambia nada

Date: 2026-12-08. Status: Accepted. Extiende el aviso de `parametros` de la 0.2.1 (valores que cambian pero pieza identica); no sustituye ningun ADR.

## Decision

Una operacion que muta, termina bien (2xx) y deja el estado observable igual devuelve ademas `aviso`: una frase en español (tuteo) que dice que paso y que hacer. Con cambio real, el campo no existe (las respuestas compactas siguen compactas). Es singular y distinto de la lista `avisos` (divergencia de script, notas de fusion) y de `resultado: sin_cambios`, que conservan su significado; solo se anade una clave, nunca se cambia un codigo de estado ni otra clave. Las frases viven en `app/avisos.py` y `sin_efecto(respuesta, mensaje)` nunca pisa un `aviso` existente.

## Como se detecta

Siempre con un antes y un despues leidos bajo el mismo cerrojo (`parametros.bloqueo`, no reentrante: las lecturas van dentro de las secciones ya bloqueadas), nunca con una heuristica. Tres clases: (a) ya era asi (la peticion iguala el estado), (b) sin efecto geometrico (cambia un valor guardado pero la `revision` es la misma), (c) ya estaba aplicado.

La `revision` no recoge notas, nombre ni valores de parametros, asi que "revision igual" no significa "nada se guardo". Ademas, volver a exportar un STEP no es estable byte a byte: una revision distinta NO prueba un cambio. Por eso una revision igual solo se usa para AVISAR (un falso "no cambio nada" es peor que un aviso que falta) y, donde la revision no es fiable, el aviso sale de las entradas.

| Operacion | Aviso cuando | Senal |
|---|---|---|
| `parametros` / `cotas/aplicar` | valores iguales a los guardados y misma revision: «los valores ya eran esos»; valores distintos y misma revision: el texto de la 0.2.1 | valores y revision |
| `ejecutar_script` con `documento_id` (no `ensayo`) | misma revision tras el re-calculo | revision |
| `restaurar` / `deshacer` / `rehacer` | cada archivo del paso es igual byte a byte al estado actual (se compara antes de escribir: mismas claves, tamaños, luego bytes) | bytes |
| `materiales` | los materiales antes y despues son iguales (el snapshot previo se sigue tomando) | materiales |
| pose, articulaciones, candidatos, diseño, ramas, `conservar` | ver `app/avisos.py` | entradas / estado |

## No cubierto por una prueba

- Pose con valores distintos que deja la misma revision, y candidato aplicado cuya `applied_revision` iguala la revision: ramas implementadas, pero no hay prueba determinista porque re-exportar el STEP no es estable byte a byte (la revision puede variar sin que cambie la pieza, y a la inversa no se puede forzar).
- La deteccion por misma revision (parametros y script) puede dejar de avisar si una reconstruccion cambia la revision sin cambiar la pieza; falla hacia no avisar, nunca hacia avisar de mas.
- Los paneles de ensamble, historial y ramas aun no muestran `aviso` (el de parametros ya lo hace).

## MCP

`aviso` llega al agente tal cual en `ejecutar_script`, `parametros` (tambien el de `materiales`, que se une al otro con « · »), `restaurar`, `ensamble`, `conservar_documento` y las herramientas de diseño (`candidato_diseno`, `preparar_candidato`, `guardar_diseno`); `rama(accion="cambiar")` lo perdia por su lista blanca y ahora la incluye.
