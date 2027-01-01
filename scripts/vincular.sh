#!/bin/sh
# Enlace de un solo uso para entrar en Forja desde otro navegador (ADR 0058).
#
#   sh scripts/vincular.sh http://IP-de-este-equipo:8710
#
# Abre una sesion de navegador que se cierra desde «Acceso». No contiene la clave.
# Un agente solo lo ejecuta si la persona se lo pide en esa conversacion.
set -eu

if [ "$#" -ne 1 ]; then
    echo "Uso: sh scripts/vincular.sh http://IP-de-este-equipo:8710" >&2
    exit 2
fi

cd "$(dirname "$0")/.."
exec docker compose exec -T --user 1000:1000 forja python -m vinculos "$1"
