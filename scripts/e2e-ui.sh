#!/bin/sh
# Pruebas de interfaz de extremo a extremo de Forja (Chrome headless por CDP).
#
#   sh scripts/e2e-ui.sh
#
# Requisitos: docker (imagen forja-forja), flatpak com.google.Chrome, node >= 22.
# Si falta alguno, avisa y sale con 0. Levanta un backend DESECHABLE (contenedor
# forja-e2e-<pid>, datos en tmpfs, token aleatorio propio que nunca se imprime ni se
# lee; NO monta documentos_data ni secretos) en 127.0.0.1:$E2E_PORT y Chrome en
# el puerto CDP $E2E_CDP_PORT (por defecto, puertos libres elegidos al correr, asi
# dos ejecuciones simultaneas no chocan). El codigo (app, mcp_server, ejemplos)
# se copia a un directorio temporal propio y se monta de solo lectura: funciona
# desde un clon limpio sin crear nada dentro del repo. Al terminar para solo lo
# que arranco. Fuera de `scripts/test.sh web`: los archivos son *.e2e.mjs.
#
# Diagnostico (opcional): E2E_ARGS="--test-name-pattern=^3\." corre solo ese escenario;
# E2E_COPIA_LOG=<archivo> conserva el log de Chrome y su net-log antes de borrar el temporal.
# E2E_CAPTURAS=<directorio> guarda capturas PNG de cada paso del primer arranque (acceso.e2e.mjs).
set -eu
cd "$(dirname "$0")/.."
REPO=$PWD
NOMBRE="forja-e2e-$$"
puerto_libre() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }

for c in docker flatpak node; do
    command -v "$c" >/dev/null 2>&1 || { echo "e2e-ui: falta '$c'; se omiten las pruebas E2E."; exit 0; }
done
flatpak info com.google.Chrome >/dev/null 2>&1 || { echo "e2e-ui: falta Flatpak com.google.Chrome; se omiten."; exit 0; }
docker image inspect forja-forja:latest >/dev/null 2>&1 || { echo "e2e-ui: falta la imagen forja-forja:latest; se omiten."; exit 0; }

PUERTO=${E2E_PORT:-$(puerto_libre)}
CDP=${E2E_CDP_PORT:-$(puerto_libre)}
if curl -fsS "http://127.0.0.1:$CDP/json/version" >/dev/null 2>&1; then echo "e2e-ui: el puerto CDP $CDP ya esta en uso; define E2E_CDP_PORT." >&2; exit 1; fi

DIR=$(mktemp -d "${TMPDIR:-/tmp}/forja-e2e.XXXXXX")
CHROME_PID=
CONTENEDOR=
CONTENEDOR2=
cleanup() {
    # Cierra SOLO el Chrome que arranco este script: Browser.close por su puerto CDP
    # (matar el PID de `flatpak run` deja huerfano al Chrome del sandbox).
    if [ -n "$CHROME_PID" ]; then node -e 'const u=process.argv[1];fetch(u+"/json/version").then(r=>r.json()).then(v=>{const w=new WebSocket(v.webSocketDebuggerUrl);w.onopen=()=>{w.send(JSON.stringify({id:1,method:"Browser.close"}));setTimeout(()=>process.exit(0),1500)}}).catch(()=>process.exit(0))' "http://127.0.0.1:$CDP" 2>/dev/null || true
        sleep 1; kill "$CHROME_PID" 2>/dev/null || true
        CHROME_PID=
    fi
    # Diagnostico: E2E_COPIA_LOG=<archivo> conserva el log del navegador antes de borrar el directorio temporal.
    if [ -n "${E2E_COPIA_LOG:-}" ] && [ -f "$DIR/chrome.log" ]; then cp "$DIR/chrome.log" "$E2E_COPIA_LOG" 2>/dev/null || true; cp "$DIR/net.json" "$E2E_COPIA_LOG.net.json" 2>/dev/null || true; fi
    if [ -n "$CONTENEDOR" ]; then docker stop "$CONTENEDOR" >/dev/null 2>&1 || true; CONTENEDOR=; fi
    if [ -n "$CONTENEDOR2" ]; then docker stop "$CONTENEDOR2" >/dev/null 2>&1 || true; CONTENEDOR2=; fi
    rm -rf "$DIR"
}
trap 'exit 130' INT
trap 'exit 143' TERM
trap cleanup EXIT

# Copia del codigo bajo prueba (sin cachés) para montarla de solo lectura.
mkdir -p "$DIR/arbol"
cp -r "$REPO/app" "$DIR/arbol/app"
mkdir -p "$DIR/arbol/app/mcp_server" "$DIR/arbol/app/ejemplos"
cp -r "$REPO/mcp_server/." "$DIR/arbol/app/mcp_server/"
cp -r "$REPO/ejemplos/." "$DIR/arbol/app/ejemplos/"
find "$DIR/arbol" -name __pycache__ -type d -prune -exec rm -rf {} +
chmod -R a+rX "$DIR"

TOKEN_DESECHABLE="e2e-$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
docker run -d --rm --name "$NOMBRE" --user 1000:1000 --entrypoint "" \
    -p "127.0.0.1:$PUERTO:8000" \
    -e FORJA_TOKEN="$TOKEN_DESECHABLE" -e FORJA_DATA_DIR=/work/datos \
    -e FORJA_SECRET_FILE=/work/sin-secreto/forja_token -e PYTHONPATH=/app \
    -e PYTHONDONTWRITEBYTECODE=1 \
    -v "$DIR/arbol/app:/app:ro" \
    --tmpfs /work:uid=1000,gid=1000,mode=755 -w /app \
    forja-forja:latest sh -c 'mkdir -p /work/datos /work/sin-secreto && exec uvicorn main:app --host 0.0.0.0 --port 8000' >/dev/null
CONTENEDOR=$NOMBRE

# Segundo backend DESECHABLE, SIN clave (ADR 0041): el primer arranque de una instalacion
# nueva. Sin FORJA_TOKEN y con la carpeta de secretos vacia; el codigo de configuracion
# se saca de su log y pasa a la prueba por el entorno (nunca se imprime). Se sirve como
# `localhost` y el otro como `127.0.0.1`: las cookies no distinguen puertos, y con el mismo
# nombre de host cada backend borraria la cookie de sesion del otro (pruebas en paralelo).
PUERTO2=${E2E_PORT_SIN_CONFIGURAR:-$(puerto_libre)}
docker run -d --rm --name "$NOMBRE-nuevo" --user 1000:1000 --entrypoint "" \
    -p "127.0.0.1:$PUERTO2:8000" \
    -e FORJA_DATA_DIR=/work/datos -e FORJA_SECRET_FILE=/work/secretos/forja_token \
    -e FORJA_PUBLIC_URL="http://localhost:$PUERTO2" -e PYTHONPATH=/app -e PYTHONDONTWRITEBYTECODE=1 \
    -v "$DIR/arbol/app:/app:ro" \
    --tmpfs /work:uid=1000,gid=1000,mode=755 -w /app \
    forja-forja:latest sh -c 'mkdir -p /work/datos /work/secretos && chmod 700 /work/secretos && exec uvicorn main:app --host 0.0.0.0 --port 8000' >/dev/null
CONTENEDOR2=$NOMBRE-nuevo

i=0
until curl -fsS "http://127.0.0.1:$PUERTO/salud" >/dev/null 2>&1; do
    i=$((i + 1))
    if [ "$i" -gt 90 ]; then echo "e2e-ui: el backend no arranco:" >&2; docker logs --tail 30 "$NOMBRE" >&2; exit 1; fi
    sleep 1
done

flatpak run --share=network --filesystem="$DIR" com.google.Chrome --headless=new --no-sandbox \
    --use-angle=swiftshader --enable-unsafe-swiftshader --remote-debugging-port="$CDP" \
    --remote-allow-origins='*' ${E2E_COPIA_LOG:+--enable-logging=stderr --v=0 --log-net-log=$DIR/net.json} --user-data-dir="$DIR/prof" --window-size=1440,900 about:blank \
    >"$DIR/chrome.log" 2>&1 &
CHROME_PID=$!
i=0
until curl -fsS "http://127.0.0.1:$CDP/json/version" >/dev/null 2>&1; do
    i=$((i + 1))
    if [ "$i" -gt 40 ]; then echo "e2e-ui: Chrome no arranco:" >&2; tail -n 20 "$DIR/chrome.log" >&2; exit 1; fi
    sleep 1
done

i=0
until curl -fsS "http://127.0.0.1:$PUERTO2/salud" >/dev/null 2>&1; do
    i=$((i + 1))
    if [ "$i" -gt 90 ]; then echo "e2e-ui: el backend sin configurar no arranco." >&2; exit 1; fi
    sleep 1
done
E2E_CODIGO=$(docker logs "$CONTENEDOR2" 2>&1 | sed -n 's/.*\[acceso\] Forja sin configurar\. .*(código \([A-Z0-9-]*\)).*/\1/p' | tail -n 1)
[ -n "$E2E_CODIGO" ] || { echo "e2e-ui: el backend sin configurar no anuncio su codigo." >&2; exit 1; }
export E2E_CODIGO

E2E_BASE_SIN_CONFIGURAR="http://localhost:$PUERTO2" \
E2E_BASE="http://127.0.0.1:$PUERTO" E2E_CDP_PORT="$CDP" E2E_TMP="$DIR" \
    node --test ${E2E_ARGS:-} tests/e2e/*.e2e.mjs
