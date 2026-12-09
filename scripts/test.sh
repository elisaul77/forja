#!/bin/sh
# Unico camino para correr los tests de Forja (ver AGENTS.md y README).
#
#   scripts/test.sh                          suite Python completa, hermetica
#   scripts/test.sh test_papelera.py -k algo  argumentos de pytest, relativos a /tests
#   scripts/test.sh rapida [args pytest]     tanda rapida (< 3 min): sin sandbox ni backend en vivo
#   scripts/test.sh web [archivo.test.mjs]   tests de la UI (node:22-bookworm-slim)
#
# Sin argumentos y en `rapida`, pytest corre en paralelo (FORJA_PRUEBAS_N workers,
# por defecto 4, maximo 4; cada uno con su sandbox). Con argumentos, en serie
# salvo que se pida FORJA_PRUEBAS_N=<n>.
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

TANDA=""
if [ "${1:-}" = "rapida" ]; then
    TANDA=rapida
    shift
fi

if [ -n "${FORJA_PRUEBAS_N:-}" ]; then
    N="$FORJA_PRUEBAS_N"
elif [ -n "$TANDA" ] || [ "$#" -eq 0 ]; then
    N=4
else
    N=1
fi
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

compose build test
if [ -z "$TANDA" ]; then
    SANDBOXES=""
    k=1
    while [ "$k" -le "$N" ]; do SANDBOXES="$SANDBOXES forja-sandbox-t$k"; k=$((k + 1)); done
    # El primero solo: al montar el volumen vacio docker lo siembra desde la imagen, y
    # cuatro contenedores a la vez chocan ("mkdir ... file exists").
    compose up -d --force-recreate --no-deps forja-sandbox-t1
    if [ "$N" -gt 1 ]; then
        # shellcheck disable=SC2086
        compose up -d --force-recreate --no-deps ${SANDBOXES#" forja-sandbox-t1"}
    fi
fi
compose run --rm --no-deps -e FORJA_PRUEBAS_N="$N" -e FORJA_TANDA="$TANDA" test "$@"
