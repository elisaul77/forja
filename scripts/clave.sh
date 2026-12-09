#!/bin/sh
# Clave de Forja desde una terminal real (ADR 0041).
#
#   sh scripts/clave.sh              = restablecer: BORRA la clave del agente y
#                                      cierra todas las sesiones; muestra un codigo
#                                      de configuracion nuevo solo en esta terminal.
#   sh scripts/clave.sh codigo       sin configurar: un codigo nuevo en esta terminal.
#
# Corre `python -m clave` dentro del contenedor `forja` con el usuario del
# servidor (1000:1000), para no dejar archivos de root en el volumen de secretos.
# Se niega sin una terminal en la entrada y en la salida: nunca desde un script,
# una tuberia ni un agente. `restablecer` pide escribir RESTABLECER.
#
# Nunca `set -x` aqui: esto toca la clave.
set -eu

ACCION="${1:-restablecer}"
case "$ACCION" in
    restablecer|codigo) ;;
    *)
        echo "Uso: sh scripts/clave.sh [restablecer|codigo]" >&2
        exit 2
        ;;
esac

if ! [ -t 0 ] || ! [ -t 1 ]; then
    echo "scripts/clave.sh necesita una terminal real (entrada y salida). No se ha cambiado nada." >&2
    exit 1
fi

cd "$(dirname "$0")/.."
exec docker compose exec --user 1000:1000 forja python -m clave "$ACCION"
