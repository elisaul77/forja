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
  construye la imagen, recrea los sandboxes con ella, corre `test` y lo borra todo (también
  con fallo o Ctrl-C). No crea redes de docker (`test` usa el bridge por defecto; los
  sandboxes, ninguna). No toca `forja`, `forja-sandbox` ni `staging`.
- **Paralelo**: `pytest-xdist` (`requirements.txt`), `--dist loadfile`, un sandbox por worker
  (`conftest.py` elige `ejecutor-t<K+1>` según `PYTEST_XDIST_WORKER`). N por defecto 4 sin
  argumentos, 1 con argumentos (`FORJA_PRUEBAS_N`). Los tests que piden `token_vivo`
  (backend uvicorn de puerto fijo) llevan la marca `vivo` y corren en serie tras la fase
  paralela; no se saltan.
- **Tanda rápida** (`scripts/test.sh rapida`): sin sandbox; lo que necesita `ejecutar_script`
  o el backend en vivo se informa como saltado con motivo y se cuenta. No sustituye a la completa.

## Consequences

Las ejecuciones simultáneas no se pisan. La suite completa baja de unos 30 min a unos 10.
Un cambio en `app/sandbox/` se prueba sin reconstruir el sandbox vivo. `pytest-xdist` entra
en la imagen de producción (dependencia solo de pruebas). Las ejecuciones abortadas con
`kill -9` pueden dejar el proyecto `forja-test-<pid>`: `docker compose -p <nombre> --profile test down -v`.
