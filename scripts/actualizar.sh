#!/bin/sh
# Pone esta Forja en la última versión publicada (ADR 0059).
#
#   sh scripts/actualizar.sh               la actualiza ahora
#   sh scripts/actualizar.sh --mirar       dice si hay versión nueva y no toca nada
#   sh scripts/actualizar.sh --volver      vuelve a la versión que había antes
#   sh scripts/actualizar.sh --con-boton   enciende el botón «Actualizar» de la página
#   sh scripts/actualizar.sh --sin-boton   lo apaga
#   sh scripts/actualizar.sh --sin-copia   actualiza sin copiar antes tus documentos
#
# Lo nuevo se construye y se arranca aparte, sin red y sin tus documentos. Solo si funciona se
# cambia, y si al cambiar algo falla vuelve sola la versión de antes. Los archivos de Forja que
# hayas cambiado (por ejemplo, el puerto) se conservan; si chocan con lo nuevo, no se toca nada.
#
# --con-boton deja en tu usuario una unidad de systemd que vigila el archivo del pedido y llama a
# este guion: ningún contenedor recibe el mando de Docker. Del pedido solo importa que exista.
set -eu

# Todo va en funciones: el propio guion cambia mientras se ejecuta y el shell lo lee a trozos.
AQUI=$(cd "$(dirname "$0")/.." && pwd -P)
TABLON="$AQUI/actualizador"
PEDIDO="$AQUI/documentos_data/.actualizar"
COPIAS="$AQUI/respaldos"
UNIDAD="forja-actualizar"
export GIT_TERMINAL_PROMPT=0

DE=""; A=""; PASO=""; OBRA=""; ENSAYO=""; CAMBIADO=""; CERRADO=""; APAGADO=""; PENDIENTE=""; COPIA=1; IMAGEN=""; NUEVA=""; ANTERIOR=""; ANTES=""

contar() {  # fase [motivo]: el tablón que lee la página. Los textos son fijos, sin comillas.
    [ -d "$TABLON" ] || return 0
    tmp=$(mktemp "$TABLON/.estado.XXXXXX") || return 0
    printf '{"fase":"%s","a":"%s","paso":"%s","motivo":"%s","hora":%s}\n' "$1" "${A:-0.0.0}" "$PASO" "${2:-}" "$(date +%s)" > "$tmp"
    chmod 0644 "$tmp"; mv -f "$tmp" "$TABLON/estado.json"
}
paso() { PASO="$1"; contar "$1"; printf '\n\033[1m%s\033[0m\n' "$2"; }
nota() { printf '  %s\n' "$1"; }
fallar() {
    motivo="$1"; shift
    printf '\n\033[1mNo se ha actualizado.\033[0m %s\n' "$motivo" >&2
    for l in "$@"; do printf '  %s\n' "$l" >&2; done
    contar fallo "$motivo"
    exit 1
}

version_en() { git show "$1:app/VERSION" 2>/dev/null | tr -d '[:space:]' || true; }
ultima() {  # la etiqueta vX.Y.Z más alta publicada
    git ls-remote --tags --refs origin 'v*' | sed -n 's#.*refs/tags/\(v[0-9]\{1,4\}\.[0-9]\{1,4\}\.[0-9]\{1,4\}\)$#\1#p' \
        | sort -t. -k1.2,1n -k2,2n -k3,3n | tail -n 1
}

al_dia() {  # DESTINO ya está aquí, o esta copia dice ser esa versión o una posterior
    git merge-base --is-ancestor "$DESTINO" HEAD && return 0
    [ -n "$DE" ] && [ "$(printf '%s\n%s\n' "$DE" "$A" | sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1)" = "$DE" ]
}
completar() {  # un clon con --depth 1 no sabe qué versión viene de cuál
    [ "$(git rev-parse --is-shallow-repository)" = false ] || git fetch --quiet --no-tags --unshallow origin
}

# shellcheck disable=SC2329  # la llama el trap
salir() {
    rc=$?
    trap - EXIT; trap '' INT TERM
    [ -z "$ENSAYO" ] || docker rm -f "$ENSAYO" >/dev/null 2>&1 || true
    if [ -n "$CAMBIADO" ]; then  # se cortó a mitad del cambio
        deshacer || true
        contar fallo "Se interrumpió y volvió la versión de antes."
    elif [ "$rc" -gt 128 ]; then contar fallo "Se interrumpió. Tu Forja sigue como estaba."; fi
    [ -z "$APAGADO" ] || docker compose start forja >/dev/null 2>&1 || true
    if [ -n "$OBRA" ]; then
        git worktree remove --force "$OBRA/forja" >/dev/null 2>&1 || true
        rm -rf "$OBRA"
    fi
    [ -z "$CERRADO" ] || rm -rf "$TABLON/.cerrojo"
    exit "$rc"
}

preparar() {
    for hace in git docker; do
        command -v "$hace" >/dev/null 2>&1 || { echo "Falta «$hace» en este equipo." >&2; exit 1; }
    done
    docker compose version >/dev/null 2>&1 || { echo "Falta «docker compose»." >&2; exit 1; }
    git rev-parse --git-dir >/dev/null 2>&1 || { echo "Esta carpeta no se clonó con git: sigue docs/wiki/guia/actualizar.md." >&2; exit 1; }
    mkdir -p "$TABLON"
    IMAGEN=$(docker compose config --images forja 2>/dev/null | head -n 1)
    [ -n "$IMAGEN" ] || { echo "docker-compose.yml no se entiende: mira «docker compose config»." >&2; exit 1; }
    NUEVA="${IMAGEN%:*}:nueva"; ANTERIOR="${IMAGEN%:*}:anterior"
    DE=$(tr -d '[:space:]' < app/VERSION 2>/dev/null || true)
}

cerrar_paso() {  # una actualización a la vez
    if ! mkdir "$TABLON/.cerrojo" 2>/dev/null; then
        otro=$(cat "$TABLON/.cerrojo/pid" 2>/dev/null || true)
        if [ -n "$otro" ] && kill -0 "$otro" 2>/dev/null; then echo "Ya hay una actualización en marcha." >&2; exit 1; fi
        rm -rf "$TABLON/.cerrojo"; mkdir "$TABLON/.cerrojo"
    fi
    echo "$$" > "$TABLON/.cerrojo/pid"
    CERRADO=1
    trap salir EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM HUP
}

# Cambia los archivos a otra versión sin perder lo que la persona haya tocado.
mover_codigo() {  # cómo destino
    guardado=""
    if ! git diff --quiet HEAD; then
        git stash push --quiet --message "forja: tus cambios al actualizar" || return 1
        guardado=1
    fi
    if [ "$1" = avanzar ]; then git merge --quiet --ff-only "$2" || { [ -z "$guardado" ] || git stash pop --quiet; return 1; }
    else git reset --quiet --keep "$2" || { [ -z "$guardado" ] || git stash pop --quiet; return 1; }; fi
    [ -n "$guardado$PENDIENTE" ] || return 0
    PENDIENTE=""
    git stash pop --quiet && return 0
    # Chocan: lo de la persona sigue entero en el stash y se pone al volver a la versión de antes.
    git reset --quiet --hard; PENDIENTE=1
    return 1
}

contesta() {  # contenedor versión segundos
    fin=$(($(date +%s) + $3))
    while [ "$(date +%s)" -lt "$fin" ]; do
        if docker exec "$1" python -c 'import json, sys, urllib.request
d = json.load(urllib.request.urlopen("http://127.0.0.1:8000/salud", timeout=5))
sys.exit(0 if d["ok"] and (sys.argv[1] in ("", d.get("forja"))) else 1)' "$2" >/dev/null 2>&1; then return 0; fi
        # Parado, o volviendo a arrancar una y otra vez: no hace falta agotar el plazo.
        case "$(docker inspect --format '{{.State.Running}}/{{.State.Restarting}}/{{.RestartCount}}' "$1" 2>/dev/null)" in
            false/false/*|*/*/[3-9]|*/*/[1-9][0-9]*) return 1 ;;
        esac
        sleep 1
    done
    return 1
}
contenedor() { docker compose ps --all --quiet forja 2>/dev/null | head -n 1; }

deshacer() {  # tras un cambio que no salió: archivos, imagen y contenedores de antes
    CAMBIADO=""
    nota "Vuelvo a la versión de antes…"
    mover_codigo volver "$ANTES" || { echo "  No pude devolver los archivos: «git reset --keep $ANTES»." >&2; return 1; }
    ! docker image inspect "$ANTERIOR" >/dev/null 2>&1 || docker tag "$ANTERIOR" "$IMAGEN"
    docker compose up --detach --no-build --quiet-pull >/dev/null 2>&1 || true
    c=$(contenedor)
    if [ -n "$c" ] && contesta "$c" "" 180; then nota "Ya está en marcha otra vez."; else echo "  La versión de antes tampoco contesta: mira «docker compose logs forja»." >&2; return 1; fi
}

espacio() {  # KB libres en la ruta
    df -Pk "$1" 2>/dev/null | awk 'NR == 2 { print $4 }'
}

copiar_documentos() {
    datos="$AQUI/documentos_data"
    [ -d "$datos" ] || return 0
    # La medida se hace dentro: los documentos son del usuario 1000, que puede no ser quien actualiza.
    ocupa=$(docker run --rm --network none --volume "$datos:/de:ro" --entrypoint sh "$IMAGEN" -c 'du -sk --exclude=.cache /de' | awk '{ print $1 }')
    hay=$(espacio "$AQUI")
    if [ -n "$hay" ] && [ "$hay" -lt $((ocupa + 1048576)) ]; then
        fallar "No hay sitio para copiar tus documentos antes de cambiar." \
            "Ocupan $((ocupa / 1024)) MB. Haz sitio, o actualiza sin copia: sh scripts/actualizar.sh --sin-copia"
    fi
    mkdir -p "$COPIAS"; chmod 0700 "$COPIAS"
    copia="documentos-antes-de-$A.tar"
    docker run --rm --network none --volume "$datos:/de:ro" --volume "$COPIAS:/copias" --entrypoint sh "$IMAGEN" \
        -c 'umask 077; tar --exclude=./.cache --exclude=./.actualizar -cf "/copias/$1.medias" -C /de . && chown "$2" "/copias/$1.medias" && mv -f "/copias/$1.medias" "/copias/$1"' \
        sh "$copia" "$(id -u):$(id -g)" || fallar "No pude copiar tus documentos." "Mira el espacio en disco."
    # Se queda solo la última: cada copia pesa lo que tus documentos.
    for vieja in "$COPIAS"/documentos-antes-de-*.tar; do
        [ "$vieja" = "$COPIAS/$copia" ] || rm -f "$vieja"
    done
    nota "Copia en respaldos/$copia"
}

mirar() {
    etiqueta=$(ultima) || { echo "No pude preguntar a GitHub. Comprueba la conexión." >&2; exit 1; }
    [ -n "$etiqueta" ] || { echo "No hay ninguna versión publicada." >&2; exit 1; }
    completar || { echo "No pude preguntar a GitHub. Comprueba la conexión." >&2; exit 1; }
    git fetch --quiet --no-tags origin "refs/tags/$etiqueta:refs/tags/$etiqueta" || { echo "No pude traer $etiqueta." >&2; exit 1; }
    DESTINO=$(git rev-parse --verify --quiet "refs/tags/$etiqueta^{commit}")
    A="${etiqueta#v}"
}

actualizar() {
    cerrar_paso
    A="${DE:-0.0.0}"
    paso bajar "Busco la última versión"
    etiqueta=$(ultima) || fallar "No pude preguntar a GitHub. Comprueba la conexión."
    [ -n "$etiqueta" ] || fallar "No hay ninguna versión publicada."
    A="${etiqueta#v}"; contar bajar
    completar || fallar "No pude preguntar a GitHub. Comprueba la conexión."
    git fetch --quiet --no-tags origin "refs/tags/$etiqueta:refs/tags/$etiqueta" || fallar "No pude traer la versión nueva." "Si ya tenías una etiqueta $etiqueta distinta, bórrala: git tag -d $etiqueta"
    DESTINO=$(git rev-parse --verify --quiet "refs/tags/$etiqueta^{commit}")
    ANTES=$(git rev-parse HEAD)
    if al_dia; then
        contar lista; echo "  Forja ya está al día (${DE:-$A})."; return 0
    fi
    git merge-base --is-ancestor HEAD "$DESTINO" || fallar "Esta copia tiene cambios propios guardados en git." \
        "Únelos tú a $etiqueta (git merge $etiqueta) y después: docker compose up -d --build"
    [ "$(version_en "$DESTINO")" = "$A" ] || fallar "La versión publicada no dice ser la $A."
    nota "De ${DE:-una versión sin número} a $A"

    paso construir "Construyo la $A aparte"
    OBRA=$(mktemp -d)
    git worktree add --quiet --detach "$OBRA/forja" "$DESTINO" || fallar "No pude preparar la versión nueva."
    if ! git diff --quiet HEAD; then
        git diff --binary HEAD > "$OBRA/tuyos.diff"
        git -C "$OBRA/forja" apply --3way "$OBRA/tuyos.diff" >/dev/null 2>&1 || fallar "Cambiaste archivos que la versión nueva también cambia." \
            "$(git diff --name-only HEAD | tr '\n' ' ')" "Deshaz tus cambios (git stash) y vuelve a probar."
        nota "Conservo los archivos que cambiaste."
    fi
    raiz=$(docker info --format '{{.DockerRootDir}}' 2>/dev/null || true)
    hace_falta=1048576
    git diff --quiet "$ANTES" "$DESTINO" -- Dockerfile requirements.txt || hace_falta=5242880
    hay=$(espacio "${raiz:-/}")
    [ -z "$hay" ] || [ "$hay" -ge "$hace_falta" ] || fallar "Falta espacio en disco para construirla." "Hacen falta unos $((hace_falta / 1048576)) GB libres."
    docker build --network host --tag "$NUEVA" "$OBRA/forja" || fallar "No se pudo construir la versión nueva."

    paso ensayar "La arranco sin tus documentos para ver que funciona"
    ENSAYO="forja-ensayo-$$"
    docker run --detach --name "$ENSAYO" --network none --memory 4g --tmpfs /data/documentos \
        --env FORJA_TOKEN=solo-para-el-ensayo --env FORJA_AVISAR_VERSION=0 "$NUEVA" >/dev/null || fallar "La versión nueva no arranca."
    contesta "$ENSAYO" "$A" 180 || { docker logs --tail 20 "$ENSAYO" >&2 || true; fallar "La versión nueva no contesta."; }
    docker rm -f "$ENSAYO" >/dev/null; ENSAYO=""
    nota "Funciona."

    c=$(contenedor)
    if [ -n "$COPIA" ]; then
        paso respaldar "Copio tus documentos"
        # Apagada, para que la copia no pille un documento a medio guardar. Si falla, `salir` la enciende.
        [ -z "$c" ] || { APAGADO=1; docker compose stop forja >/dev/null 2>&1 || true; }
        copiar_documentos
    fi

    paso cambiar "Cambio a la $A"
    if docker image inspect "$IMAGEN" >/dev/null 2>&1; then
        docker rmi "$ANTERIOR" >/dev/null 2>&1 || true
        docker tag "$IMAGEN" "$ANTERIOR"
    fi
    CAMBIADO=1; APAGADO=""
    mover_codigo avanzar "$DESTINO" || { deshacer || true; fallar "No pude cambiar los archivos de Forja."; }
    docker tag "$NUEVA" "$IMAGEN"; docker rmi "$NUEVA" >/dev/null 2>&1 || true
    docker compose up --detach --no-build || { deshacer || true; fallar "No pude arrancar la versión nueva. Sigue la de antes."; }

    paso comprobar "Compruebo que contesta"
    c=$(contenedor)
    if [ -z "$c" ] || ! contesta "$c" "$A" 180; then
        [ -z "$c" ] || docker logs --tail 20 "$c" >&2 || true
        deshacer || true
        fallar "La versión nueva no contestó con tus documentos. Sigue la de antes."
    fi
    CAMBIADO=""
    printf '%s\n' "$ANTES" > "$TABLON/anterior"
    contar lista
    printf '\n\033[1mForja %s está en marcha.\033[0m\n  Para volver a la de antes: sh scripts/actualizar.sh --volver\n' "$A"
}

volver() {
    ANTES=$(cat "$TABLON/anterior" 2>/dev/null || true)
    case "$ANTES" in ''|*[!0-9a-f]*) echo "No hay una versión anterior guardada." >&2; exit 1 ;; esac
    docker image inspect "$ANTERIOR" >/dev/null 2>&1 || { echo "Falta la imagen de la versión anterior." >&2; exit 1; }
    git merge-base --is-ancestor "$ANTES" HEAD || { echo "Los archivos ya no vienen de aquella versión." >&2; exit 1; }
    cerrar_paso
    A=$(version_en "$ANTES"); A="${A:-0.0.0}"
    deshacer || exit 1
    rm -f "$TABLON/anterior" "$TABLON/estado.json"
    echo "Hecho. Tus documentos no han cambiado."
}

unidades() { printf '%s/systemd/user' "${XDG_CONFIG_HOME:-$HOME/.config}"; }

con_boton() {
    if ! command -v systemctl >/dev/null 2>&1 || ! systemctl --user show-environment >/dev/null 2>&1; then
        echo "El botón necesita systemd en este equipo. Aquí se actualiza con: sh scripts/actualizar.sh" >&2; exit 1
    fi
    case "$AQUI" in *[\"\\%\$]*) echo "La carpeta de Forja tiene caracteres que systemd no admite." >&2; exit 1 ;; esac
    donde=$(unidades); mkdir -p "$donde" "$AQUI/documentos_data"
    [ -w "$AQUI/documentos_data" ] || { echo "La carpeta documentos_data es de otro usuario: enciende el botón con ese usuario." >&2; exit 1; }
    cat > "$donde/$UNIDAD.service" <<FIN
[Unit]
Description=Actualiza Forja cuando se pulsa el boton de su pagina

[Service]
Type=oneshot
TimeoutStartSec=infinity
ExecStart=/bin/sh "$AQUI/scripts/actualizar.sh" --pedido
FIN
    cat > "$donde/$UNIDAD.path" <<FIN
[Unit]
Description=Espera el boton Actualizar de Forja

[Path]
PathExists=$PEDIDO
Unit=$UNIDAD.service

[Install]
WantedBy=default.target
FIN
    rm -f "$PEDIDO"  # un pedido viejo no se cumple al encenderlo
    systemctl --user daemon-reload
    systemctl --user enable "$UNIDAD.path"
    systemctl --user restart "$UNIDAD.path"
    : > "$TABLON/boton"
    echo "Listo: el aviso de versión nueva trae el botón «Actualizar»."
    echo "Lo que haga queda en: journalctl --user -u $UNIDAD"
}

sin_boton() {
    rm -f "$TABLON/boton"
    donde=$(unidades)
    systemctl --user disable --now "$UNIDAD.path" >/dev/null 2>&1 || true
    rm -f "$donde/$UNIDAD.path" "$donde/$UNIDAD.service"
    systemctl --user daemon-reload >/dev/null 2>&1 || true
    echo "Listo: el botón ya no está."
}

principal() {
    cd "$AQUI"
    case "${1:-}" in
        '') preparar; actualizar ;;
        --sin-copia) COPIA=""; preparar; actualizar ;;
        --pedido) rm -f "$PEDIDO"; preparar; actualizar ;;
        --mirar)
            preparar; mirar
            if al_dia; then echo "Forja está al día (${DE:-$A})."
            else echo "Hay versión nueva: $A (tienes ${DE:-una sin número}). Para ponerla: sh scripts/actualizar.sh"; fi ;;
        --volver) preparar; volver ;;
        --con-boton) preparar; con_boton ;;
        --sin-boton) sin_boton ;;
        *) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2 ;;
    esac
}

principal "$@"; exit
