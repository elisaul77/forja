#!/bin/sh
# Pruebas de interfaz de extremo a extremo de Forja (Chrome headless por CDP).
#
#   sh scripts/e2e-ui.sh
#
# Requisitos: docker (imagen forja-forja), flatpak com.google.Chrome, node >= 22.
# Si falta alguno, avisa y sale con 0. Levanta un backend DESECHABLE (contenedor
# forja-e2e, datos en tmpfs, token aleatorio propio que nunca se imprime ni se
# lee; NO monta documentos_data ni secretos) en 127.0.0.1:$E2E_PORT (18711) y
# Chrome en el puerto CDP $E2E_CDP_PORT (9355). Al terminar para solo lo que
# arranco. Fuera de `scripts/test.sh web`: los archivos son *.e2e.mjs.
set -eu
cd "$(dirname "$0")/.."
REPO=$PWD
PUERTO=${E2E_PORT:-18711}
CDP=${E2E_CDP_PORT:-9355}
NOMBRE=forja-e2e

for c in docker flatpak node; do
    command -v "$c" >/dev/null 2>&1 || { echo "e2e-ui: falta '$c'; se omiten las pruebas E2E."; exit 0; }
done
flatpak info com.google.Chrome >/dev/null 2>&1 || { echo "e2e-ui: falta Flatpak com.google.Chrome; se omiten."; exit 0; }
docker image inspect forja-forja:latest >/dev/null 2>&1 || { echo "e2e-ui: falta la imagen forja-forja:latest; se omiten."; exit 0; }

if curl -fsS "http://127.0.0.1:$CDP/json/version" >/dev/null 2>&1; then echo "e2e-ui: el puerto CDP $CDP ya esta en uso; define E2E_CDP_PORT." >&2; exit 1; fi

DIR=$(mktemp -d "${TMPDIR:-/tmp}/forja-e2e.XXXXXX")
CHROME_PID=
cleanup() {
    # Cierra SOLO el Chrome que arranco este script: Browser.close por su puerto CDP
    # (matar el PID de `flatpak run` deja huerfano al Chrome del sandbox).
    node -e 'const u=process.argv[1];fetch(u+"/json/version").then(r=>r.json()).then(v=>{const w=new WebSocket(v.webSocketDebuggerUrl);w.onopen=()=>{w.send(JSON.stringify({id:1,method:"Browser.close"}));setTimeout(()=>process.exit(0),1500)}}).catch(()=>process.exit(0))' "http://127.0.0.1:$CDP" 2>/dev/null || true
    [ -n "$CHROME_PID" ] && { sleep 1; kill "$CHROME_PID" 2>/dev/null || true; }
    docker stop "$NOMBRE" >/dev/null 2>&1 || true
    rm -rf "$DIR"
}
trap cleanup EXIT INT TERM

TOKEN_DESECHABLE="e2e-$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
docker run -d --rm --name "$NOMBRE" --user 1000:1000 --entrypoint "" \
    -p "127.0.0.1:$PUERTO:8000" \
    -e FORJA_TOKEN="$TOKEN_DESECHABLE" -e FORJA_DATA_DIR=/work/datos \
    -e FORJA_SECRET_FILE=/work/sin-secreto/forja_token -e PYTHONPATH=/app \
    -e PYTHONDONTWRITEBYTECODE=1 \
    -v "$REPO/app:/app:ro" -v "$REPO/mcp_server:/app/mcp_server:ro" -v "$REPO/ejemplos:/app/ejemplos:ro" \
    --tmpfs /work:uid=1000,gid=1000,mode=755 -w /app \
    forja-forja:latest sh -c 'mkdir -p /work/datos /work/sin-secreto && exec uvicorn main:app --host 0.0.0.0 --port 8000' >/dev/null

i=0
until curl -fsS "http://127.0.0.1:$PUERTO/salud" >/dev/null 2>&1; do
    i=$((i + 1))
    if [ "$i" -gt 90 ]; then echo "e2e-ui: el backend no arranco:" >&2; docker logs --tail 30 "$NOMBRE" >&2; exit 1; fi
    sleep 1
done

flatpak run --share=network --filesystem="$DIR" com.google.Chrome --headless=new --no-sandbox \
    --use-angle=swiftshader --enable-unsafe-swiftshader --remote-debugging-port="$CDP" \
    --remote-allow-origins='*' --user-data-dir="$DIR/prof" --window-size=1440,900 about:blank \
    >"$DIR/chrome.log" 2>&1 &
CHROME_PID=$!
i=0
until curl -fsS "http://127.0.0.1:$CDP/json/version" >/dev/null 2>&1; do
    i=$((i + 1))
    if [ "$i" -gt 40 ]; then echo "e2e-ui: Chrome no arranco:" >&2; tail -n 20 "$DIR/chrome.log" >&2; exit 1; fi
    sleep 1
done

E2E_BASE="http://127.0.0.1:$PUERTO" E2E_CDP_PORT="$CDP" E2E_TMP="$DIR" \
    node --test tests/e2e/*.e2e.mjs
