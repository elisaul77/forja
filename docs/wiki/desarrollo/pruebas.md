---
tipo: producto
titulo: Cómo se ejecutan las pruebas
estado: vigente
revisado: 2026-12-08
---
# Pruebas

## El único camino

Las pruebas se ejecutan con `scripts/test.sh`, nunca con `docker exec forja python -m pytest`: ese contenedor sirve los documentos reales y la guarda de `tests/conftest.py` lo rechaza.

| Comando | Qué hace |
|---|---|
| `scripts/test.sh` | La suite de Python completa, hermética (≈ 2,5 min con 4 workers: ≈ 2 min en paralelo y ≈ 20 s los `vivo` en serie, con el sandbox precalentado de la [ADR 0037](../../decisions/0037-sandbox-precalentado.md); antes eran 8,5 a 9,5 min) |
| `scripts/test.sh rapida` | La tanda rápida (≈ 1,3 min, 4 workers): `-m "not sandbox and not vivo"`, sin sandbox. **Selecciona, no convierte**: un fallo sigue siendo un fallo. No sustituye a la completa (ver abajo) |
| `scripts/test.sh test_papelera.py -k algo` | Argumentos de pytest, relativos a `/tests` (en serie, 1 sandbox) |
| `FORJA_PRUEBAS_N=2 scripts/test.sh ...` | Número de workers y sandboxes (1 a 4). Sin argumentos y en `rapida` son 4 |
| `scripts/test.sh web` | Las pruebas de la interfaz con `node --test` sobre `tests/web/*.test.mjs`, en `node:22-bookworm-slim`, con el repo montado en solo lectura |
| `scripts/test.sh web tests/web/wiki.test.mjs` | Solo un archivo de la interfaz (la ruta es relativa a la raíz del repo); este es el oráculo del [protocolo de documentación](../protocolo.md) |

Para una ejecución larga, redirige la salida a un archivo (`> archivo 2>&1`) y lee el resumen de ahí, en lugar de canalizarla a `tail` ([bitácora](bitacora/2026-12-08-tail-perdio-el-resumen.md)).

## La suite hermética

`scripts/test.sh` crea, en cada ejecución, un proyecto de compose propio (`forja-test-<pid>`) con el perfil `test`, que `docker compose up` no arranca. Construye la imagen (`--build`), recrea su sandbox con ella y lanza el servicio `test`. Al terminar, con éxito, con fallo, con Ctrl-C o con `kill -TERM` (también sin tty), para y borra primero su contenedor (`forja-test-<pid>-run`), luego sus sandboxes y su volumen; sale con 130 (Ctrl-C), 143 (TERM) o el código de pytest. Con `kill -9` no puede limpiar. Dos ejecuciones a la vez no se pisan, y ninguna toca `forja` ni `forja-sandbox` vivos ni su volumen `staging`.

El contenedor `test`:

- **No monta** `documentos_data` ni el volumen de secretos.
- Ejecuta `tests/hermetico.sh`, que levanta **su propio** backend `uvicorn` en `127.0.0.1:8001` con datos temporales (`/work/datos-backend`) y un token desechable generado al vuelo.
- Usa el volumen `staging_pruebas`, propio de la ejecución, y un sandbox propio (`forja-sandbox-t1`) con el mismo endurecimiento que el vivo (usuario 65534, sin red, raíz de solo lectura, sin capacidades), construido con el código del árbol actual. Reiniciar `forja` en vivo a mitad de una ejecución ya no destruye los trabajos de la prueba. Como el vivo, corre los trabajos desde su plantilla precalentada; `tests/test_sandbox_caliente.py` compara además cada caso con el camino frío (petición `"frio": true`).
- Con N > 1 corre pytest-xdist (`--dist loadfile`): cada worker usa su sandbox (`forja-sandbox-t1..t4`) y su directorio de datos. Los tests que hablan con el backend en `127.0.0.1:8001` (los que piden `token_vivo`, marca `vivo`) son el **grupo en serie**: corren aparte, tras la fase paralela, porque solo cabe un cliente. Decisión: [ADR 0036](../../decisions/0036-sandbox-de-pruebas-y-limites.md).
- Antes de borrar, imprime siempre una línea con cuántas líneas del ejecutor dicen `ocupado tras` y `trabajo inexistente` (si no son 0, el plazo de cola de ADR-0034 se está agotando). Si la ejecución falla o se interrumpe, o con `FORJA_PRUEBAS_LOGS=1`, vuelca antes los logs de los sandboxes de pruebas.
- Para comprobar que la limpieza no deja nada: `scripts/probar-limpieza-test.sh` (≈ 3 min; SIGINT al grupo sin tty, SIGTERM al shell, salida normal y fallo; verifica que no queda contenedor ni volumen `forja-test-*`, que las redes no cambian y que los vivos no se tocan).
- No crea redes de docker. Si una ejecución muere a la fuerza y deja el proyecto `forja-test-<pid>`: `docker compose -p forja-test-<pid> --profile test down -v`.
- Si falta el sandbox de pruebas, `hermetico.sh` falla (código 9) en lugar de saltar tests.
- Si algo falla, imprime las últimas líneas del log de su backend.

## La tanda rápida: qué cubre y qué no

Elige pruebas, no cambia resultados: corre `-m "not sandbox and not vivo"` con el `ejecutar_script` real y sin sandbox (≈ 1280 de ≈ 1775 pruebas). Las excluidas son las que llegan al ejecutor del sandbox (marca `sandbox`, ≈ 438) y las que usan el backend de `127.0.0.1:8001` (marca `vivo`, 57). **No cubre** nada que ejecute un script de usuario de verdad (geometría construida por scripts, exportaciones que dependen de ellos, el propio sandbox): eso solo lo prueba la completa. Lo que sí cubre falla de verdad: si se rompe una ruta, esa prueba falla.

La marca `sandbox` sale de `tests/sandbox_pruebas.txt`, generada por una ejecución completa instrumentada. Un fixture automático de `tests/conftest.py` falla (con el mensaje de qué hacer) a cualquier prueba que llegue al sandbox sin estar en la lista, o que esté en ella y ya no llegue; `tests/test_marcas_sandbox.py` falla si la lista tiene entradas sin prueba. Tras añadir o cambiar pruebas que usen scripts, regenera la lista: `FORJA_REGISTRAR_SANDBOX=1 scripts/test.sh` (completa), ordena `tests/sandbox_registro.raw` con `LC_ALL=C sort -u` en `tests/sandbox_pruebas.txt` y borra el `.raw`.

## Recursos

En el peor caso, durante una ejecución completa corren `test` (4 GB, 4 CPU) y 4 sandboxes (2,5 GB y 1,5 CPU cada uno): 14 GB y 10 CPU de límites, además de la pila viva (6,5 GB y 6 CPU). Son techos, no consumo medido.

## La guarda de `tests/conftest.py`

- Fija `FORJA_DATA_DIR` a un directorio temporal antes de que se importe cualquier módulo de la aplicación, y apunta `FORJA_SECRET_FILE` a una ruta que no existe, de modo que los tests de proceso usan un token de prueba y nunca el real.
- Los tests que hablan con el backend en vivo solo corren si `FORJA_TEST_BACKEND=hermetico`, lo que fija el runner y nunca a mano; el backend debe estar en `127.0.0.1` y con datos distintos de los reales. Si no, el test falla con «ejecuta los tests con scripts/test.sh».
- Un centinela calcula la huella de `/data/documentos` (ruta y sha256 de cada archivo; del archivo del token solo comprueba que existe) antes y después de la sesión, y la suite falla si cambió. Por eso no ejecutes la suite mientras usas Forja en vivo con ese directorio visible.
- Todo token en vivo que se lea se sustituye por `***` en los informes de fallo.

## Ver también

- [Cómo se construye Forja](como-se-construye.md)
- [Configuración](../referencia/configuracion.md)
- [Protocolo de documentación](../protocolo.md)
