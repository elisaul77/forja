#!/bin/sh
# Unico camino para correr los tests de Forja (ver AGENTS.md y README).
#
#   scripts/test.sh                          suite Python completa, hermetica
#   scripts/test.sh test_papelera.py -k algo  argumentos de pytest, relativos a /tests
#   scripts/test.sh web [archivo.test.mjs]   tests de la UI (node:22-bookworm-slim)
#
# Cada ejecucion tiene su PROPIO proyecto de compose (forja-test-<pid>): su
# contenedor de pruebas, sus sandboxes (forja-sandbox-tK) y su volumen
# staging_pruebas, construidos con la imagen recien hecha. No toca forja ni
# forja-sandbox vivos ni su volumen `staging`, y se borra todo al terminar
# (exito, fallo o Ctrl-C). Dos ejecuciones a la vez no se pisan.
#
# NUNCA `docker exec forja python -m pytest`: ese contenedor sirve datos reales
# y la guarda de tests/conftest.py lo rechaza.
set -eu
cd "$(dirname "$0")/.."

if [ "${1:-}" = "web" ]; then
    shift
    [ "$#" -eq 0 ] && set -- tests/web/*.test.mjs
    exec docker run --rm -v "$PWD:/repo:ro" -w /repo node:22-bookworm-slim \
        node --test "$@"
fi

N="${FORJA_PRUEBAS_N:-1}"
case "$N" in 1|2|3|4) ;; *) echo "FORJA_PRUEBAS_N debe ser 1, 2, 3 o 4 (hay $N)" >&2; exit 2 ;; esac

PROYECTO="forja-test-$$"
compose() { docker compose -p "$PROYECTO" --profile test "$@"; }

limpiar() {
    # Contenedores, red y volumen de ESTA ejecucion; el proyecto vivo ni se nombra.
    compose down --volumes --remove-orphans --timeout 5 >/dev/null 2>&1 || \
        echo "test.sh: no se pudo limpiar el proyecto $PROYECTO (docker compose -p $PROYECTO --profile test down -v)" >&2
}
trap limpiar EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

SANDBOXES=""
k=1
while [ "$k" -le "$N" ]; do SANDBOXES="$SANDBOXES forja-sandbox-t$k"; k=$((k + 1)); done

compose build test
# shellcheck disable=SC2086
compose up -d --force-recreate --no-deps $SANDBOXES
compose run --rm --no-deps -e FORJA_PRUEBAS_N="$N" test "$@"
