---
tipo: bitacora
titulo: Una ejecución de la suite completa canalizada a `tail` perdió el resumen de pytest
estado: vigente
revisado: 2026-12-08
fecha: 2026-12-08
agente: conductor
detectado_por: el-propio-agente
severidad: retrabajo
regla_en: solo-bitacora
---
# Una ejecución de la suite completa canalizada a `tail` perdió el resumen de pytest

## Qué pasó
La suite Python completa, que tarda unos 28 minutos, se ejecutó con su salida canalizada a `tail`. Al terminar no quedó el resumen de pytest, y la salida no se podía releer.

## Causa
La salida solo existía dentro de la tubería. La herramienta además limita lo que devuelve, y si la ejecución agota el tiempo o se cae, no queda ningún registro en disco que consultar después.

## Cómo se detectó
Lo detectó el propio agente, al buscar el resumen de la ejecución y no encontrarlo.

## Regla que deja
Redirige las ejecuciones largas a un archivo (`> <archivo> 2>&1`) y lee el resumen desde ese archivo; en el bucle interno usa subconjuntos enfocados de pruebas.

## Evidencia
- Informe de la sesión del 2026-12-08, sin rastro en el repositorio.
- La duración de la suite (unos 28 minutos) figura en `plans/mejoras-ola1-plan.md` (privado; citado como texto).
