---
tipo: guia
titulo: Historial, deshacer, ramas, comparar y fusionar
estado: vigente
revisado: 2026-12-30
fuentes: app/ramas.py, app/fusion.py, app/historial_grafo.py, app/git_store.py, app/deshacer.py, app/incorporar.py, app/web/static/js/historial2.js, app/web/static/js/ramas.js
---
# Historial y ramas

## Para qué sirve

Volver atrás cualquier cambio aceptado, probar variantes en ramas de diseño, comparar versiones pieza por pieza en 3D y fusionar lo que funcione, con verificación.

## Antes de empezar

Cada documento es un repositorio git propio ([ADR 0014](../../decisions/0014-git-como-historial.md)). `main` conserva las instantáneas «antes del cambio» de siempre (`leer_historial`, `restaurar`). Cada rama guarda en cada paso el estado completo: geometría, parámetros, notas, sólidos, materiales, ensamble y el texto del script. Las notas siguen a sus caras entre reconstrucciones.

## Pasos

Para ver cómo ha cambiado una pieza, pulsa **Viajar en el tiempo** (barra de abajo o tecla Y): arrastra la línea, usa las flechas o pulsa **Reproducir**. **Comparar con hoy** enfrenta esa versión con la actual y **Volver a esta versión** la recupera como un paso nuevo, sin borrar nada. Para ramas, fusiones y detalles:

1. Abre la pestaña **Historial**: un grafo con carriles de color por rama, tarjetas con miniatura, autor, fecha relativa y chips de cambio. Filtra por pieza (al seleccionarla en el visor), por autor, por rama o con **Solo hitos**.
2. Abre un paso para ver las piezas tocadas (cada una con su botón de restaurar), los parámetros antes y después, y el visor **Antes / después** con vista dividida y deslizador, o superpuesta. Puedes comparar con el actual, restaurar todo, crear una rama o marcar un hito.
3. Deshacer y rehacer crean una revisión nueva y nunca reescriben el historial; si el historial cambió entre tanto, responden 409 ([ADR 0022](../../decisions/0022-deshacer-cursor.md)).
4. Para probar una variante, crea una rama (cajón **Ramas y fusiones**, o `rama(id, accion="crear", nombre=…)` por MCP). Las acciones de `rama` son `listar`, `crear`, `cambiar`, `renombrar`, `borrar`, `pasos`, `comparar`, `fusionar`, `traer_pieza`, `restaurar_pieza`, `hito` e `hitos`.
5. Compara con el modo **Comparar**: verde pieza añadida, rojo quitada, ámbar cambiada, gris igual.
6. **Fusionar en esta rama** hace una fusión a tres vías con el ancestro común (datos, script con `git merge-file` y reconstrucción) y después valida y busca choques contra las dos ramas. Un choque nuevo da `conflicto_geometrico` y no se confirma salvo con `forzar` ([ADR 0015](../../decisions/0015-fusion-verificada-e-hitos.md)). **Traer pieza…** lleva solo una pieza de otra rama.
7. Para meter la geometría de un documento dentro de otro (un soporte diseñado aparte dentro del modelo de un carro) usa `rama(id, accion="incorporar", desde=…, piezas=[…])`: en un destino STL concatena mallas y en un STEP añade sólidos con nombre sin pisar los existentes; deja una instantánea restaurable y el origen no cambia.

## Qué puede salir mal

- Un choque nuevo detiene la fusión (`conflicto_geometrico`): revisa las piezas implicadas o usa `forzar` a sabiendas.
- No se pueden borrar ni `main` ni la rama activa.
- Traer una pieza a un documento con script lo marca `geometria_editada`: el script ya no describe toda la geometría.

## Ver también

- [Planos y cotas](planos-y-cotas.md)
- [Referencia de la API HTTP](../referencia/api-http.md)
- [Formatos de datos](../referencia/formatos-de-datos.md)
