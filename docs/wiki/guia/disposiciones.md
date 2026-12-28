---
tipo: guia
titulo: Puesta y plato en un documento
estado: vigente
revisado: 2026-12-28
fuentes: app/disposiciones.py, app/disposiciones_script.py, app/web/static/js/disposiciones.js
---
# Puesta y plato en un documento

## Para qué sirve

Ver las mismas piezas montadas y repartidas en la cama sin tener dos documentos. Cambias una medida y se recalculan las dos, así que nunca se quedan desiguales.

## Antes de empezar

Un documento creado por script, con piezas con nombre. El agente lo escribe por ti: pídele «puesta y plato en el mismo documento».

## Pasos

1. En el script, `construir(p)` devuelve cada pieza una vez y `disposiciones(p, piezas)` dice dónde va:

   ```python
   def construir(p):
       return {"soporte": soporte(p), "peto": peto(p), "falda": falda_plana(p)}

   def disposiciones(p, piezas):
       return {
           "puesta": {"soporte": Pos(0, 0, 0), "peto": Pos(0, -5, 60), "falda": falda_envuelta(p)},
           "plato": {"peto": Pos(-60, 0, 0), "falda": Pos(60, 0, 0)},
       }
   ```

2. En el visor, abajo al centro, elige **Puesta** o **Plato**. Debajo se lee qué pieza no está en esa disposición.
3. Las notas, las cotas y los cambios se hacen en la primera disposición. Las demás son de solo vista.
4. **Abrir en Orca**, **Descargar 3MF** y **Descargar STL** usan el plato: la primera disposición cuyo nombre empieza por «plato».

Una pieza rígida se coloca con `Pos` y `Rot`. Una flexible, como una falda de eslabones, da su forma ya colocada en cada disposición.

## Qué puede salir mal

- «no coincide entre disposiciones»: una pieza flexible tiene otro número de sólidos u otro volumen en cada una. Revisa las dos versiones de esa pieza en el script.
- «el script declara disposiciones, pero esta geometría se cambió después por otra vía»: posaste un ensamble o aplicaste un candidato. Vuelve a aplicar los parámetros para recalcularlas; ese cambio manual se pierde.
- «coloca una pieza que construir() no devuelve»: el nombre no coincide en las dos funciones.

## Ver también

- [Ciclo FDM](ciclo-fdm.md)
- [Abrir en OrcaSlicer](abrir-en-orca.md)
- [ADR 0043](../../decisions/0043-disposiciones.md)
