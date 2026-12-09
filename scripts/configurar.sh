#!/bin/sh
# Enlace para configurar Forja la primera vez (ADR 0041).
#
#   docker compose up -d --build && sh scripts/configurar.sh
#
# Espera a que Forja responda (hasta ~120 s) y mira GET /acceso/estado:
# - configurada: lo dice y sale; no lee ni muestra nada del registro.
# - sin configurar: muestra el enlace de la ULTIMA linea
#   «[acceso] Forja sin configurar» de `docker compose logs forja` (abre la
#   pantalla de configuracion con el codigo de un solo uso). Si esa linea no
#   lleva codigo (tras un restablecer) o no hay ninguna, pide uno nuevo con
#   `sh scripts/clave.sh codigo` si hay terminal, o dice que se ejecute.
#
# FORJA_URL cambia la direccion (por defecto http://localhost:8710).
# Nunca `set -x` aqui.
set -eu
cd "$(dirname "$0")/.."

URL="${FORJA_URL:-http://localhost:8710}"
URL="${URL%/}"

intentos=0
until curl -fsS --max-time 3 -o /dev/null "$URL/salud" 2>/dev/null; do
    intentos=$((intentos + 1))
    if [ "$intentos" -ge 60 ]; then
        echo "Forja no responde en $URL tras unos 120 s. Mira «docker compose ps» y «docker compose logs forja»." >&2
        exit 1
    fi
    sleep 2
done

if ! estado=$(curl -fsS --max-time 5 "$URL/acceso/estado"); then
    echo "No se pudo leer $URL/acceso/estado." >&2
    exit 1
fi
case "$estado" in
    *'"estado":"configurada"'*)
        echo "Forja ya está configurada. Inicia sesión con tu clave en $URL"
        exit 0
        ;;
    *'"estado":"sin_configurar"'*) ;;
    *)
        echo "Respuesta inesperada de $URL/acceso/estado." >&2
        exit 1
        ;;
esac

# La ultima linea de acceso cuenta: si Forja se configuro despues de anunciar un
# codigo, ese codigo ya no vale.
linea=$(docker compose logs --no-color forja 2>/dev/null \
    | grep -E '\[acceso\] Forja (sin configurar|configurada)' | tail -n 1) || linea=""
enlace=$(printf '%s\n' "$linea" | sed -n 's/.*\[acceso\] Forja sin configurar\. Abre \([^ ]*#configurar=[0-9A-Z-]*\) .*/\1/p')

if [ -n "$enlace" ]; then
    echo "Abre este enlace en el navegador para configurar Forja:"
    echo
    echo "    $enlace"
    echo
    echo "El código deja de valer al configurar."
    exit 0
fi

if [ -t 0 ] && [ -t 1 ]; then
    echo "El registro de Forja no muestra un código vigente; se pide uno nuevo."
    exec sh scripts/clave.sh codigo
fi
echo "El registro de Forja no muestra un código vigente. Ejecuta en una terminal: sh scripts/clave.sh codigo" >&2
exit 1
