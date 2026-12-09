# ADR 0036: Sandbox propio para las pruebas, suite en paralelo y límites de recursos

Date: 2026-12-08
Status: Aceptado

## Context

Las pruebas hablaban con el `forja-sandbox` vivo por el volumen `staging` compartido. El
`entrypoint.sh` de `forja` borra las carpetas de trabajo de `staging` al arrancar, así que
reiniciar el servidor a mitad de una ejecución destruía trabajos de prueba; el sandbox vivo
puede correr una imagen vieja (las pruebas no ejercitaban el código del árbol); y como el
ejecutor serializa los trabajos con un cerrojo, la suite (~1340 pruebas, 27–38 min) quedaba
limitada por un único sandbox. ADR-0013 dejó sin `mem_limit` ni CPU a los contenedores.

## Decision

- **Límites** (perfil moderado), con `mem_limit`, `memswap_limit` igual (sin swap) y `cpus`:
  `forja` 4 GB / 4 CPU, `forja-sandbox` 2560 MB / 2 CPU, `test` 4 GB / 4 CPU, cada sandbox
  de pruebas 2560 MB / 1,5 CPU.
- **Sandbox de pruebas**: el ancla `x-sandbox` reúne el endurecimiento de ADR-0013 (usuario
  65534, `network_mode: none`, raíz de solo lectura, tmpfs, `pids_limit`, `cap_drop ALL`,
  `no-new-privileges`) y lo usan `forja-sandbox` y `forja-sandbox-t1..t4` (perfil `test`).
  Cada uno monta solo `staging_pruebas` y escucha en `/staging/ejecutor-tK`.
- **Una ejecución, un proyecto**: `scripts/test.sh` usa `docker compose -p forja-test-<pid>`:
  construye la imagen, recrea los sandboxes con ella, corre `test` (contenedor con nombre
  conocido, `forja-test-<pid>-run`) y lo borra todo. Ante Ctrl-C o `kill -TERM` (también sin
  tty y aunque la señal solo llegue al shell) el script atiende la señal al instante, porque
  espera con `wait` los comandos que lanza en segundo plano: primero para y borra ese
  contenedor, luego vuelca los logs de los sandboxes (si la ejecución falla, se interrumpe o
  `FORJA_PRUEBAS_LOGS=1`) y por último hace `down --volumes --remove-orphans` de ESTE proyecto.
  Sale con 130 (INT), 143 (TERM) o el código de pytest. Siempre imprime cuántas líneas del
  ejecutor dicen `ocupado tras` y `trabajo inexistente` (señal de que el plazo de cola de
  ADR-0034 se está agotando). `scripts/probar-limpieza-test.sh` comprueba los cuatro
  escenarios (SIGINT al grupo sin tty, SIGTERM solo al shell, salida normal, fallo). No crea redes de docker (`test` usa el bridge por defecto; los
  sandboxes, ninguna). No toca `forja`, `forja-sandbox` ni `staging`.
- **Paralelo**: `pytest-xdist` (`requirements.txt`), `--dist loadfile`, un sandbox por worker
  (`conftest.py` elige `ejecutor-t<K+1>` según `PYTEST_XDIST_WORKER`). N por defecto 4 sin
  argumentos, 1 con argumentos (`FORJA_PRUEBAS_N`). Los tests que piden `token_vivo`
  (backend uvicorn de puerto fijo) llevan la marca `vivo` y corren en serie tras la fase
  paralela; no se saltan.
- **Tanda rápida** (`scripts/test.sh rapida`): selecciona, no convierte. Corre
  `-m "not sandbox and not vivo"` con el `ejecutar_script` REAL (sin sandbox: el socket no
  existe), sin sustituir nada ni reescribir informes: un fallo sigue siendo un fallo. La marca
  `sandbox` sale de `tests/sandbox_pruebas.txt`, lista de nodeids generada por una ejecución
  completa instrumentada (`FORJA_REGISTRAR_SANDBOX=1 scripts/test.sh`), que cuenta las
  conexiones a `ejecutor.sock` por test (y por fixtures de módulo o sesión que lleguen).
  En cada ejecución un fixture automático falla (con el mensaje de cómo actualizar la lista)
  a todo test que llegue al sandbox sin la marca, o que la lleve y ya no llegue; así la lista no
  puede quedar vieja sin que se note, ni siquiera en la tanda rápida. No sustituye a la
  completa: no ejercita nada de lo que pase por el sandbox (~415 pruebas) ni lo `vivo` (57).

## Consequences

Las ejecuciones simultáneas no se pisan. La suite completa baja de unos 30 min a unos 8,5 a 9,5 (con N=4: fase 1 paralela 7 a 8 min, fase 2
`vivo` en serie ≈ 1 min; 1520 pasadas y 1 omitida cuando se midió); la tanda rápida tarda
≈ 1,3 min (1051 pruebas).

Techo de recursos en el peor caso durante una ejecución completa: `test` 4 GB + 4 × 2,5 GB
de sandboxes = 14 GB y 4 + 4 × 1,5 = 10 CPU de límite, además de la pila viva (`forja` 4 GB /
4 CPU + `forja-sandbox` 2,5 GB / 2 CPU = 6,5 GB y 6 CPU). Son límites, no consumo medido.
Un cambio en `app/sandbox/` se prueba sin reconstruir el sandbox vivo. `pytest-xdist` entra
en la imagen de producción (dependencia solo de pruebas). Una ejecución abortada con
`kill -9` (que no se puede atender) puede dejar el proyecto `forja-test-<pid>`: `docker compose -p <nombre> --profile test down -v`.
