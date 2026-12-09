#!/bin/sh
# Comprobacion manual (tarda ~3 min, usa docker de verdad) de que scripts/test.sh deja el
# host limpio: tras cada escenario no queda NINGUN contenedor ni volumen forja-test-<pid>,
# el numero de redes no cambia y los contenedores vivos (forja, forja-sandbox, forja-https)
# ni se tocan (mismo StartedAt). No crea redes y no arranca ni para nada vivo.
#
#   scripts/probar-limpieza-test.sh
#
# Escenarios: (a) SIGINT al grupo de procesos sin tty, (b) SIGTERM solo al shell,
# (c) salida normal, (d) ejecucion con fallo (pytest sale con 5: ningun test seleccionado).
set -u
cd "$(dirname "$0")/.."
TMP=$(mktemp -d)
FALLOS=0

redes() { docker network ls | wc -l; }
vivos() {
    for c in forja forja-sandbox forja-https; do
        docker inspect -f '{{.Name}} {{.State.Status}} {{.State.StartedAt}}' "$c" 2>/dev/null || echo "/$c ausente"
    done
}
ok() { echo "  ok   $*"; }
mal() { echo "  FALLA $*"; FALLOS=$((FALLOS + 1)); }

escenario() {
    nombre=$1 modo=$2 esperado=$3
    shift 3
    echo "== $nombre"
    redes_antes=$(redes)
    vivos_antes=$(vivos)
    : >"$TMP/pid"
    # Sesion propia y sin tty: el caso de un agente o de CI. exec: el pid es el de test.sh.
    setsid sh -c 'echo $$ >"$1"; shift; exec scripts/test.sh "$@"' sh "$TMP/pid" "$@" >"$TMP/salida" 2>&1 </dev/null &
    hijo=$!
    sleep 1
    pid=$(cat "$TMP/pid")
    if [ "$modo" != "normal" ]; then
        n=0
        until docker ps --filter "name=^forja-test-$pid-run$" --format '{{.Names}}' | grep -q .; do
            n=$((n + 1)); [ "$n" -gt 180 ] && { mal "el contenedor de la ejecucion no aparecio"; break; }
            sleep 1
        done
        sleep 10 # pytest ya esta corriendo dentro
        case "$modo" in
            grupo) /bin/kill -INT -- "-$pid" ;;
            shell) kill -TERM "$pid" ;;
        esac
    fi
    wait "$hijo"
    rc=$?
    [ "$rc" -eq "$esperado" ] && ok "codigo de salida $rc" || mal "codigo de salida $rc (esperado $esperado)"
    [ -z "$(docker ps -a --filter "name=^forja-test-$pid-" --format '{{.Names}}')" ] \
        && ok "ningun contenedor forja-test-$pid-*" || mal "quedan contenedores: $(docker ps -a --filter "name=^forja-test-$pid-" --format '{{.Names}}')"
    [ -z "$(docker volume ls -q | grep "^forja-test-${pid}_")" ] \
        && ok "ningun volumen forja-test-${pid}_*" || mal "quedan volumenes forja-test-${pid}_*"
    [ "$(redes)" = "$redes_antes" ] && ok "redes: $redes_antes" || mal "redes: antes $redes_antes, ahora $(redes)"
    [ "$(vivos)" = "$vivos_antes" ] && ok "contenedores vivos intactos" || mal "los vivos cambiaron: $(vivos)"
    grep -q "lineas del ejecutor" "$TMP/salida" && ok "cuenta de lineas del ejecutor impresa" || mal "falta la cuenta de lineas del ejecutor"
}

escenario "(a) SIGINT al grupo de procesos, sin tty" grupo 130 test_sandbox.py
escenario "(b) SIGTERM solo al shell" shell 143 test_sandbox.py
escenario "(c) salida normal" normal 0 test_hermetico.py -k test_token_de_prueba
escenario "(d) ejecucion con fallo" normal 5 test_hermetico.py -k no_existe_ninguna_prueba
rm -rf "$TMP"
[ "$FALLOS" -eq 0 ] && echo "TODO BIEN" || { echo "$FALLOS comprobaciones fallaron"; exit 1; }
