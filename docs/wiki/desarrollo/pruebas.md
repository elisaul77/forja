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
| `scripts/test.sh` | La suite de Python completa, hermética |
| `scripts/test.sh rapida` | La tanda rápida (< 3 min, 4 workers): sin sandbox ni backend en vivo; lo que los necesita se **salta con motivo y se cuenta**. No sustituye a la completa |
| `scripts/test.sh test_papelera.py -k algo` | Argumentos de pytest, relativos a `/tests` (en serie, 1 sandbox) |
| `FORJA_PRUEBAS_N=2 scripts/test.sh ...` | Número de workers y sandboxes (1 a 4). Sin argumentos y en `rapida` son 4 |
| `scripts/test.sh web` | Las pruebas de la interfaz con `node --test` sobre `tests/web/*.test.mjs`, en `node:22-bookworm-slim`, con el repo montado en solo lectura |
| `scripts/test.sh web tests/web/wiki.test.mjs` | Solo un archivo de la interfaz (la ruta es relativa a la raíz del repo); este es el oráculo del [protocolo de documentación](../protocolo.md) |

Para una ejecución larga, redirige la salida a un archivo (`> archivo 2>&1`) y lee el resumen de ahí, en lugar de canalizarla a `tail` ([bitácora](bitacora/2026-12-08-tail-perdio-el-resumen.md)).

## La suite hermética

`scripts/test.sh` crea, en cada ejecución, un proyecto de compose propio (`forja-test-<pid>`) con el perfil `test`, que `docker compose up` no arranca. Construye la imagen (`--build`), recrea su sandbox con ella y lanza el servicio `test`. Al terminar, con éxito, con fallo o con Ctrl-C, borra contenedores, red y volumen de esa ejecución. Dos ejecuciones a la vez no se pisan, y ninguna toca `forja` ni `forja-sandbox` vivos ni su volumen `staging`.

El contenedor `test`:

- **No monta** `documentos_data` ni el volumen de secretos.
- Ejecuta `tests/hermetico.sh`, que levanta **su propio** backend `uvicorn` en `127.0.0.1:8001` con datos temporales (`/work/datos-backend`) y un token desechable generado al vuelo.
- Usa el volumen `staging_pruebas`, propio de la ejecución, y un sandbox propio (`forja-sandbox-t1`) con el mismo endurecimiento que el vivo (usuario 65534, sin red, raíz de solo lectura, sin capacidades), construido con el código del árbol actual. Reiniciar `forja` en vivo a mitad de una ejecución ya no destruye los trabajos de la prueba.
- Con N > 1 corre pytest-xdist (`--dist loadfile`): cada worker usa su sandbox (`forja-sandbox-t1..t4`) y su directorio de datos. Los tests que hablan con el backend en `127.0.0.1:8001` (los que piden `token_vivo`, marca `vivo`) son el **grupo en serie**: corren aparte, tras la fase paralela, porque solo cabe un cliente. Decisión: [ADR 0036](../../decisions/0036-sandbox-de-pruebas-y-limites.md).
- No crea redes de docker. Si una ejecución muere a la fuerza y deja el proyecto `forja-test-<pid>`: `docker compose -p forja-test-<pid> --profile test down -v`.
- Si falta el sandbox de pruebas, `hermetico.sh` falla (código 9) en lugar de saltar tests.
- Si algo falla, imprime las últimas líneas del log de su backend.

## La guarda de `tests/conftest.py`

- Fija `FORJA_DATA_DIR` a un directorio temporal antes de que se importe cualquier módulo de la aplicación, y apunta `FORJA_SECRET_FILE` a una ruta que no existe, de modo que los tests de proceso usan un token de prueba y nunca el real.
- Los tests que hablan con el backend en vivo solo corren si `FORJA_TEST_BACKEND=hermetico`, lo que fija el runner y nunca a mano; el backend debe estar en `127.0.0.1` y con datos distintos de los reales. Si no, el test falla con «ejecuta los tests con scripts/test.sh».
- Un centinela calcula la huella de `/data/documentos` (ruta y sha256 de cada archivo; del archivo del token solo comprueba que existe) antes y después de la sesión, y la suite falla si cambió. Por eso no ejecutes la suite mientras usas Forja en vivo con ese directorio visible.
- Todo token en vivo que se lea se sustituye por `***` en los informes de fallo.

## Ver también

- [Cómo se construye Forja](como-se-construye.md)
- [Configuración](../referencia/configuracion.md)
- [Protocolo de documentación](../protocolo.md)
