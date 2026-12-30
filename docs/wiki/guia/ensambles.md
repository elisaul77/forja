---
tipo: guia
titulo: Ensambles, articulaciones, barrido y vista explosionada
estado: vigente
revisado: 2026-12-30
fuentes: app/assembly_routes.py, app/assemblies.py, app/explosion.py, app/bridges.py, mcp_server/tools.py
---
# Ensambles y piezas móviles

## Para qué sirve

Definir articulaciones entre sólidos con nombre, ponerlas en una pose, comprobar que no chocan al moverse y ver las piezas ocultas con una vista explosionada.

## Antes de empezar

Un documento STEP con sólidos con nombre (un script que devuelve `resultado = {"cuerpo": ..., "tapa": ...}`). Las articulaciones y la pose se guardan junto al documento y viajan con su historial ([ADR 0010](../../decisions/0010-assembly-persistence-and-bridges.md)).

## Pasos

1. Define las articulaciones con `ensamble(id, articulaciones=[…])`. Cada una es `{id, tipo, padre, hijo, origen, eje, limites, valor}` con `tipo` `fijo`, `giro` o `deslizamiento`. `origen` y `eje` van en el sistema de reposo del STEP y el movimiento se hereda de los ancestros.
2. Pon una pose absoluta con `ensamble(id, valores={…})`, o quita las articulaciones conservando la posición con `quitar=true`. Dos modos juntos se rechazan sin tocar el documento. El visor usa el mismo endpoint.
3. Comprueba el recorrido con `ensamble(id, barrido="todas")`: recorre cada articulación sobre su rango con avance conservador hasta el primer contacto (hueco ≤ 0,05 mm o penetración) y bisección a la tolerancia. Informa valor en grados o mm, el par, el volumen de penetración y `garantia: "continua"`. Un par que empieza en contacto (pasador, pieza apoyada) se muestrea por volumen en pasos de hasta 0,2 mm y deja `garantia: "muestreada"`. Las articulaciones fijas se omiten (`omitidas`). Un presupuesto compartido de 2000 evaluaciones o 25 s agotado da `ok: false`, nunca un choque ([ADR 0020](../../decisions/0020-barrido-continuo.md)).
4. Añade `captura_en_choque=True` para recibir una sola imagen de la pose del primer choque, solo el par, encuadrada en su punto de contacto; sin choque confirmado no hay imagen ([ADR 0028](../../decisions/0028-captura-enfocada.md)).
5. Para ver piezas ocultas, usa el botón **Explosionar** del visor (deslizador de 0 a 100 %) o `captura(id, explosion=0.5)`. El `giro` se aleja de su padre perpendicular al eje, el `deslizamiento` va por el eje y el resto se aleja del centro ([ADR 0027](../../decisions/0027-vista-explosionada.md), [ADR 0030](../../decisions/0030-explosion-giro-perpendicular.md)). Es solo visualización y solo para STEP; la animación de un ensamble manda sobre la explosión mientras corre.
6. Para enfocar un punto: `captura(id, foco=[x,y,z], radio=mm)` recorta un cuadrado de `2 × radio` centrado en él (radio entre 0,5 mm y 5 veces la diagonal). Si el punto no ve ninguna pieza, sale el encuadre general con una nota.

En el visor no hace falta escribir coordenadas. Abre la ficha **Ensamble** y arrastra una pieza: se mueve por su eje y no pasa de sus límites. Para crear un movimiento, elige las dos piezas, pulsa **Tocar el eje en la pieza** y toca el borde de un agujero, una arista o una cara; **Probar** lo mueve de lado a lado. Nada se guarda hasta que aplicas ([ADR 0048](../../decisions/0048-la-forja-es-un-lugar.md)).

Los puentes de solo lectura hacia servicios locales: `suspension(subida_mm, cabeceo_deg, articulacion_deg)` devuelve largos y compresiones de los amortiguadores del simulador del mostertruck, y `puentes()` dice qué puentes están encendidos y respondiendo. Solo `suspension` está activo por defecto; los de Blender y kybercore se activan con `FORJA_<SERVICIO>_ENABLED`. Ninguno escribe en el servicio: el puente solo admite rutas de cálculo puro, con URL por variable de entorno, tope de 256 KB y 8 s.

## Qué puede salir mal

- `ok: false` en el barrido: se agotó el presupuesto; acota con `detalle` o prueba articulaciones por separado.
- La explosión no hace nada en un STL: solo vale para documentos STEP.
- Un puente responde «no disponible»: `puentes()` lo explica en `mensaje`; revisa que el servicio local esté encendido.

## Ver también

- [Primeros pasos](primeros-pasos.md)
- [Herramientas MCP](../referencia/mcp-herramientas.md)
- [Realidad aumentada](realidad-aumentada.md)
