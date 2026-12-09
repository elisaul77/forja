#!/bin/sh
# Suite hermetica de Forja: el unico camino soportado para correr los tests.
# Lo lanza `scripts/test.sh`, dentro del servicio `test` de docker-compose.yml
# (perfil `test`): contenedor propio, SIN documentos_data ni secretos montados.
#
# Levanta SU backend uvicorn en 127.0.0.1:8001 con datos temporales. Los tests
# en vivo (MCP/HTTP) hablan con ese backend, y la guarda de tests/conftest.py
# se niega a correr contra cualquier otro. Los scripts de usuario corren en los
# sandboxes PROPIOS de la ejecucion (forja-sandbox-tK, volumen staging_pruebas,
# creados por scripts/test.sh con la imagen recien construida): nunca en el
# sandbox vivo.
#
# Paralelo (T3b): FORJA_PRUEBAS_N workers de pytest-xdist (1 = en serie, como
# antes), cada uno con su sandbox (ejecutor-tK), su directorio de datos y su
# copia de la app (conftest.py). Los tests que usan el backend de 127.0.0.1:8001
# llevan la marca `vivo`: solo cabe un cliente a la vez, asi que corren aparte,
# en serie, DESPUES de la fase en paralelo (nunca se saltan). FORJA_TANDA=rapida:
# sin sandboxes; corre `-m "not sandbox and not vivo"` con el ejecutar_script real (la
# marca `sandbox` sale de tests/sandbox_pruebas.txt; ver tests/conftest.py).
#
# Argumentos: rutas y opciones de pytest, relativas a /tests
# (p. ej. `scripts/test.sh test_papelera.py -k algo`). Sin argumentos, toda la suite.
set -eu

N="${FORJA_PRUEBAS_N:-1}"
TANDA="${FORJA_TANDA:-}"

PUERTO=8001
DATOS=/work/datos-backend
TOKEN_BACKEND="forja-hermetico-$(python -c 'import secrets; print(secrets.token_urlsafe(24))')"
export FORJA_NOMBRES=testserver
export FORJA_TOKEN="$TOKEN_BACKEND" FORJA_TOKEN_VIVO="$TOKEN_BACKEND"
export FORJA_TEST_BACKEND=hermetico FORJA_TEST_BACKEND_DATOS="$DATOS"
export FORJA_HTTP_BASE_URL="http://127.0.0.1:$PUERTO"
export FORJA_DATA_DIR="$DATOS" FORJA_SECRET_FILE=/work/sin-secreto/forja_token
export PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=/app
mkdir -p "$DATOS" /work/sin-secreto

# Sandboxes de pruebas: /staging/ejecutor-tK es suyo (65534, 0755) y hay que ver
# su ping antes de empezar; sin sandbox no hay prueba (nunca un skip silencioso).
# El backend y la fase en serie usan el primero (la fase en paralelo ya acabo).
SOCKET=/staging/ejecutor-t1/ejecutor.sock
if [ "$TANDA" = "rapida" ]; then
    export FORJA_SANDBOX_SOCKET=/staging/sin-sandbox/ejecutor.sock
else
    export FORJA_SANDBOX_SOCKET="$SOCKET"
    export FORJA_SANDBOX_SOCKET_PLANTILLA='/staging/ejecutor-t{n}/ejecutor.sock'
fi

esperar_sandbox() {
    python - "$1" <<'PY'
import socket, sys, time
ruta = sys.argv[1]
fin = time.time() + 60
while True:
    try:
        with socket.socket(socket.AF_UNIX) as s:
            s.settimeout(3)
            s.connect(ruta)
            s.sendall(b'{"op": "ping"}\n')
            if b"true" in s.recv(64):
                break
    except OSError:
        pass
    if time.time() > fin:
        print(f"hermetico: el sandbox de pruebas no responde en {ruta}", file=sys.stderr)
        sys.exit(9)
    time.sleep(0.5)
PY
}
if [ "$TANDA" != "rapida" ]; then
    k=1
    while [ "$k" -le "$N" ]; do
        mkdir -p "/staging/ejecutor-t$k"
        chown 65534:65534 "/staging/ejecutor-t$k"
        chmod 0755 "/staging/ejecutor-t$k"
        esperar_sandbox "/staging/ejecutor-t$k/ejecutor.sock"
        k=$((k + 1))
    done
fi

cd /app
uvicorn main:app --host 127.0.0.1 --port "$PUERTO" >/work/uvicorn.log 2>&1 &
BACKEND=$!
trap 'rc=$?; if [ "$rc" -ne 0 ]; then echo "hermetico: fallo (rc=$rc). Ultimas lineas del backend de prueba:" >&2; tail -n 40 /work/uvicorn.log >&2; fi; kill "$BACKEND" 2>/dev/null || true' EXIT

i=0
until python -c "import urllib.request; urllib.request.urlopen('$FORJA_HTTP_BASE_URL/salud', timeout=2)" 2>/dev/null; do
    i=$((i + 1))
    if [ "$i" -gt 60 ] || ! kill -0 "$BACKEND" 2>/dev/null; then
        echo "hermetico: el backend de prueba no arranco. Ultimas lineas del log:" >&2
        tail -n 20 /work/uvicorn.log >&2
        exit 9
    fi
    sleep 1
done

if [ "$#" -eq 0 ]; then
    set -- /tests
fi
cd /tests
PYTEST="python -m pytest -q -p no:cacheprovider"

if [ "$TANDA" = "rapida" ]; then
    exec_rc=0
    $PYTEST -n "$N" --dist loadfile -m "not sandbox and not vivo" "$@" || exec_rc=$?
    exit "$exec_rc"
elif [ "$N" -le 1 ]; then
    exec_rc=0
    $PYTEST "$@" || exec_rc=$?
    exit "$exec_rc"
fi

# Fase 1: todo menos `vivo`, en paralelo (un archivo entero por worker).
# Fase 2: los `vivo`, en serie. Pytest sale con 5 si una fase no selecciona nada
# (p. ej. al pasar un solo archivo): eso es correcto mientras la otra si corra.
rc1=0
$PYTEST -n "$N" --dist loadfile -m "not vivo" "$@" || rc1=$?
rc2=0
$PYTEST -m vivo "$@" || rc2=$?
echo "hermetico: fase paralela rc=$rc1, fase en serie (vivo) rc=$rc2"
for rc in "$rc1" "$rc2"; do
    if [ "$rc" -ne 0 ] && [ "$rc" -ne 5 ]; then exit "$rc"; fi
done
if [ "$rc1" -eq 5 ] && [ "$rc2" -eq 5 ]; then exit 5; fi
exit 0
