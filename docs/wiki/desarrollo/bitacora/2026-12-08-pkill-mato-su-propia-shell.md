---
tipo: bitacora
titulo: El agente mató su propia shell con `pkill -f`
estado: vigente
revisado: 2026-12-08
fecha: 2026-12-08
agente: conductor
detectado_por: el-propio-agente
severidad: molestia
regla_en: solo-bitacora
---
# El agente mató su propia shell con `pkill -f`

## Qué pasó
Para detener el proceso `cdp.py`, el agente ejecutó `pkill -f cdp.py`. El patrón coincidió también con la línea de comandos de la propia shell que había lanzado `pkill` (`bash -c '…cdp.py…'`), y esa shell terminó.

## Causa
`pkill -f` compara el patrón con la línea de comandos completa de cada proceso. La línea de la shell contenía el texto del patrón.

## Cómo se detectó
Lo detectó el propio agente, en la sesión, al notar que su shell había terminado.

## Regla que deja
Detén los procesos por PID (con un pidfile o con `pgrep` y una comprobación previa), o usa un patrón como `[c]dp.py`; nunca uses `pkill -f` con una cadena que aparezca en tu propio comando.

## Evidencia
- Informe de la sesión del 2026-12-08, sin rastro en el repositorio.
