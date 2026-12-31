#!/bin/sh
# Tu agente, siempre atento (ADR 0055).
#
#   sh scripts/agente.sh        se queda esperando; con cada mensaje que escribes en
#                               «Tu agente» despierta a Claude, que lo hace y contesta.
#                               Ctrl+C para parar.
#
# Mientras espera no gasta nada: solo pregunta a Forja si hay algo. Usa el Claude Code
# de este equipo, con tu cuenta y el servidor `forja-http` que ya tengas registrado; la
# clave de Forja ni la lee ni la necesita. Claude arranca aqui SIN consola, sin archivos
# y sin internet: solo puede usar las herramientas de Forja.
#
# Opcional: FORJA_URL (http://localhost:8710), FORJA_AGENTE_MODELO (opus, sonnet…).
set -u

URL="${FORJA_URL:-http://localhost:8710}"
MCP="${FORJA_MCP:-forja-http}"
MEMORIA="${XDG_STATE_HOME:-$HOME/.local/state}/forja-agente"

decir() { printf '%s  %s\n' "$(date +%H:%M)" "$1"; }

for hace in claude curl; do
    command -v "$hace" >/dev/null 2>&1 || { echo "Falta «$hace» en este equipo." >&2; exit 1; }
done
mkdir -p "$MEMORIA" || exit 1

# `claude mcp add` registra por carpeta si no se le dice otra cosa: se busca donde este. Lo que
# responde lleva la clave, asi que solo se mira de que tipo es y no se guarda ni se ensena.
FUENTES=""
if [ -n "${FORJA_AGENTE_MCP_CONFIG:-}" ]; then
    FUENTES="local"; cd "$MEMORIA" || exit 1
else
    for carpeta in "$PWD" "$HOME"; do
        cd "$carpeta" || continue
        if claude mcp get "$MCP" 2>/dev/null | grep -qi "scope:.*local"; then FUENTES="local"; break; fi
        if claude mcp get "$MCP" >/dev/null 2>&1; then FUENTES="user,project,local"; break; fi
    done
    if [ -z "$FUENTES" ]; then
        echo "Claude no tiene registrada «$MCP». En Forja: Acceso, «Conectar un agente», copia la orden y vuelve a lanzarme." >&2
        exit 1
    fi
fi

COMO='Eres el agente de diseño de Forja y hablas con la persona por la conversación de Forja: solo lee lo que envías con responder_encargo, en su idioma, con frases cortas y sin tecnicismos ni identificadores.
Al empezar un encargo que lleve trabajo, di en una frase qué vas a hacer (responder_encargo con hecho=false). Enseña pronto una primera versión y mejórala sobre el mismo documento: la persona la ve cambiar en directo.
Diseña con ambición: formas trabajadas, proporciones creíbles, un color para cada parte con MATERIALES (que no quede ninguna pieza sin nombrar ahí). Mira el resultado con captura y corrígelo antes de darlo por bueno.
Si es para la cabeza: cabeza(), modela en su sitio y probar_en_cabeza tras cada versión; corrige lo que atraviese la piel. Si es para un objeto escaneado: probar_con_objeto.
Si te piden un cambio, cambia esa misma pieza (documento_id), no hagas otra. Si recibes mensajes_de_la_persona a mitad de trabajo, tenlos en cuenta ya.
Termina siempre con responder_encargo (hecho=true, y el id de la pieza): qué has hecho y qué puede pedirte después. Si algo no sale, dilo con claridad. No borres piezas ni imprimas nada salvo que te lo pidan expresamente.'
AVISO='Hay un mensaje nuevo en la conversación de Forja. Recógelo con esperar_indicacion (espera_s=1), atiéndelo y contesta con responder_encargo. Cuando no quede nada pendiente, termina.'

atender() {
    set -- -p "$AVISO" --append-system-prompt "$COMO" --setting-sources "$FUENTES" --tools "" --allowedTools "mcp__${MCP}" --output-format text "$@"
    [ -n "${FORJA_AGENTE_MODELO:-}" ] && set -- "$@" --model "$FORJA_AGENTE_MODELO"
    # Solo para pruebas: otro servidor MCP en vez del registrado.
    [ -n "${FORJA_AGENTE_MCP_CONFIG:-}" ] && set -- "$@" --mcp-config "$FORJA_AGENTE_MCP_CONFIG" --strict-mcp-config
    claude "$@" </dev/null >"$MEMORIA/ultimo.txt" 2>&1
}
quedan() { curl -fsS -m 60 "$URL/agente/escucha?espera=$1" 2>/dev/null | sed -n 's/.*"pendientes": *\([0-9][0-9]*\).*/\1/p'; }

SESION=""; FALLOS=0; CAIDA=0
trap 'echo; decir "Hasta luego."; exit 0' INT TERM
decir "A la escucha. Escribe en «Tu agente», en Forja."
while :; do
    N="$(quedan 50)"
    if [ -z "$N" ]; then
        [ "$CAIDA" = 0 ] && decir "Forja no contesta en $URL. Sigo probando."
        CAIDA=1; sleep 5; continue
    fi
    [ "$CAIDA" = 1 ] && decir "Forja ha vuelto."
    CAIDA=0
    [ "$N" = 0 ] && continue

    decir "Mensaje nuevo. Trabajando…"
    if [ -n "$SESION" ]; then atender --resume "$SESION"; BIEN=$?; else BIEN=1; fi
    if [ "$BIEN" != 0 ] && [ "$(quedan 0)" != 0 ]; then
        # Conversacion nueva: la primera vez, o si la anterior ya no se puede seguir.
        SESION="$(cat /proc/sys/kernel/random/uuid 2>/dev/null || uuidgen | tr 'A-Z' 'a-z')"
        atender --session-id "$SESION"; BIEN=$?
    fi
    if [ "$BIEN" = 0 ] && [ "$(quedan 0)" = 0 ]; then
        FALLOS=0; decir "Hecho."
    else
        FALLOS=$((FALLOS + 1)); SESION=""
        decir "Claude no ha podido atenderlo:"; tail -n 5 "$MEMORIA/ultimo.txt" | sed 's/^/       /'
        if [ "$FALLOS" -ge 3 ]; then
            echo "Tres intentos seguidos sin suerte. Comprueba con «claude mcp list» que $MCP está conectado y vuelve a lanzarme." >&2
            exit 1
        fi
        sleep $((FALLOS * 10))
    fi
done
