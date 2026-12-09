#!/bin/sh
# Unico camino para correr los tests de Forja (ver AGENTS.md y README).
#
#   scripts/test.sh                          suite Python completa, hermetica
#   scripts/test.sh test_papelera.py -k algo  argumentos de pytest, relativos a /tests
#   scripts/test.sh rapida [args pytest]     tanda rapida (~3 min): `-m "not sandbox and not vivo"`, sin sandbox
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
# (exito, fallo, Ctrl-C o TERM). Dos ejecuciones a la vez no se pisan.
#
# Limpieza ante senales: todo lo largo (build, up, run) corre en segundo plano y el
# shell espera con `wait`, asi INT/TERM se atienden al instante (sin tty tambien).
# Primero se para y borra el contenedor de la ejecucion (forja-test-<pid>-run, nombre
# conocido), luego se vuelcan/cuentan los logs de los sandboxes y por ultimo
# `down --volumes --remove-orphans` de ESTE proyecto. Salida: 130 (INT), 143 (TERM),
# o el codigo de pytest. FORJA_PRUEBAS_LOGS=1 vuelca los logs de los sandboxes aunque
# la ejecucion vaya bien; si falla o se interrumpe se vuelcan siempre.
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
CONTENEDOR="$PROYECTO-run"
compose() { docker compose -p "$PROYECTO" --profile test "$@"; }

HIJO=""
LIMPIO=""
RC=0
SANDBOXES=""

# Ejecuta el comando en segundo plano y espera: el trap de INT/TERM salta ya, sin
# esperar a que acabe el comando en primer plano.
esperar() {
    "$@" &
    HIJO=$!
    wait "$HIJO" || { RC=$?; return "$RC"; }
    HIJO=""
}

limpiar() {
    # Idempotente. Solo nombra recursos de ESTA ejecucion (proyecto y contenedor propios);
    # nunca forja, forja-sandbox, forja-https ni sus volumenes.
    [ -n "$LIMPIO" ] && return 0
    LIMPIO=1
    trap '' INT TERM
    docker rm -f "$CONTENEDOR" >/dev/null 2>&1 || true
    if [ -n "$HIJO" ]; then
        kill "$HIJO" 2>/dev/null || true
        wait "$HIJO" 2>/dev/null || true
    fi
    if [ -n "$SANDBOXES" ]; then
        registro=$(mktemp)
        # shellcheck disable=SC2086
        compose logs --no-color $SANDBOXES >"$registro" 2>&1 || true
        if [ "$RC" -ne 0 ] || [ "${FORJA_PRUEBAS_LOGS:-}" = "1" ]; then
            echo "=== logs de los sandboxes de pruebas ($PROYECTO) ===" >&2
            cat "$registro" >&2
            echo "=== fin de los logs de los sandboxes ===" >&2
        fi
        echo "test.sh: lineas del ejecutor: 'ocupado tras'=$(grep -c 'ocupado tras' "$registro" || true)," \
            "'trabajo inexistente'=$(grep -c 'trabajo inexistente' "$registro" || true)" >&2
        rm -f "$registro"
    fi
    compose down --volumes --remove-orphans --timeout 5 >/dev/null 2>&1 || \
        echo "test.sh: no se pudo limpiar el proyecto $PROYECTO (docker compose -p $PROYECTO --profile test down -v)" >&2
    return 0
}
trap limpiar EXIT
trap 'RC=130; exit 130' INT
trap 'RC=143; exit 143' TERM

esperar compose build test
if [ -z "$TANDA" ]; then
    k=1
    while [ "$k" -le "$N" ]; do SANDBOXES="$SANDBOXES forja-sandbox-t$k"; k=$((k + 1)); done
    # El primero solo: al montar el volumen vacio docker lo siembra desde la imagen, y
    # cuatro contenedores a la vez chocan ("mkdir ... file exists").
    esperar compose up -d --force-recreate --no-deps forja-sandbox-t1
    if [ "$N" -gt 1 ]; then
        # shellcheck disable=SC2086
        esperar compose up -d --force-recreate --no-deps ${SANDBOXES#" forja-sandbox-t1"}
    fi
fi
# -T: sin tty (la salida es la misma con y sin terminal); --name: contenedor conocido.
compose run --rm -T --no-deps --name "$CONTENEDOR" -e FORJA_PRUEBAS_N="$N" -e FORJA_TANDA="$TANDA" \
    -e FORJA_REGISTRAR_SANDBOX="${FORJA_REGISTRAR_SANDBOX:-}" test "$@" &
HIJO=$!
wait "$HIJO" || RC=$?
HIJO=""
exit "$RC"
