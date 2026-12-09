"""Session-scoped test isolation (Phase 4 fix-review, hardened in F0.0).

Running the suite must never write into the user's real, bind-mounted
`documentos_data/` volume. `app/documents.py`, `app/notes.py`,
`app/versioning.py`, and `app/auth.py` all derive their storage paths
(`DOCUMENTOS_DIR`, `HISTORIAL_DIR`, `TOKEN_FILE`) from env `FORJA_DATA_DIR`
at *import time* — so this module sets it, to a throwaway tmp directory,
before any of them get imported by a test file. Pytest always imports every
`conftest.py` in scope before collecting test modules, so doing this at
plain module level (not inside a fixture) is what makes it land in time.

Token (F0.0): every in-process test authenticates with a throwaway **test
token** pinned via env `FORJA_TOKEN` (which `auth.obtener_token()` prefers
over the legacy file; the secret file would win, which is why it points at a
path that does not exist). `auth` never generates a key (ADR 0041): without
this env var the in-process app would be `sin_configurar`. Only the tests that talk to the **live** `uvicorn`
process (a separate OS process this env override can never reach, ADR-0005)
need the real token; they request the `token_vivo` fixture, which swaps
`FORJA_TOKEN` for the duration of that one test only. The real token is
taken from env `FORJA_TOKEN_VIVO` if set, otherwise read lazily — only when
a live test actually runs, never printed — from the real token file path
captured below (F0.2: the server secret `/run/secrets/forja_token`, falling
back to the legacy `documentos_data/.forja_token`). It is never put in
`os.environ` for the whole session, so subprocesses spawned by in-process
tests never inherit it. `FORJA_SECRET_FILE` is pointed at a path that does
not exist, so the in-process app never prefers the real secret over the
test token.

Sentinel (F0.0): a session fixture fingerprints the real documents dir
(`FORJA_CENTINELA_DIR`, default `/data/documentos`) — relative path +
sha256 of every file, except the token file, which is only `stat`-ed for
existence and never read — before the first test and fails the session if
anything changed by the end. It also refuses to run if `FORJA_DATA_DIR`
points at (or inside) that real dir.
Do not run the suite while Forja is being used live: real edits made
meanwhile would change that dir and the sentinel would raise a false alarm.

Masking (F0.0): every live token read by `_leer_token_vivo()` is recorded,
and the `pytest_runtest_makereport` hookwrapper replaces it with `***` in the
report of every phase (setup/call/teardown) — the traceback (`longrepr`,
where pytest shows function arguments such as `headers`) and the captured
stdout/stderr/log sections — so a failing live test never prints it.
`-s`, `--pdb` and `log_cli` do not mask the token (explicit debug modes).
"""
from __future__ import annotations

import hashlib
import importlib
import json
import os
import secrets
import tempfile
import urllib.parse
from pathlib import Path

import httpx
import pytest

# Unico sitio para los ajustes de entorno SOLO de pruebas que la app lee al importarse
# (p. ej. el nombre de equipo que acepta la guarda de mismo origen, cuando exista).
# Se aplican antes de importar la app (cada worker de xdist importa este archivo).
# FORJA_NOMBRES: ajuste documentado, solo de pruebas (sin salto en produccion): el TestClient
# de Starlette envia Host `testserver`, que la guarda de mismo origen (app/origen.py) rechazaria.
ENTORNO_PRUEBAS: dict[str, str] = {"FORJA_NOMBRES": "testserver"}
for _clave, _valor in ENTORNO_PRUEBAS.items():
    os.environ[_clave] = _valor

# Paralelo (T3b, ADR-0036): cada worker de pytest-xdist (gwK) habla con SU sandbox
# de pruebas (ejecutor-t<K+1>), que tests/hermetico.sh crea. `protocolo` lee
# FORJA_SANDBOX_SOCKET al importarse, asi que esto va antes de importar la app.
# Sin xdist o sin plantilla (ejecucion en serie) no cambia nada.
_PLANTILLA_SOCKET = os.environ.get("FORJA_SANDBOX_SOCKET_PLANTILLA")
_WORKER = os.environ.get("PYTEST_XDIST_WORKER", "")
if _PLANTILLA_SOCKET and _WORKER.startswith("gw") and _WORKER[2:].isdigit():
    os.environ["FORJA_SANDBOX_SOCKET"] = _PLANTILLA_SOCKET.format(n=int(_WORKER[2:]) + 1)

import auth as _auth  # imported before FORJA_DATA_DIR is overridden

# Paths only; contents not read here. The secret wins when it exists (F0.2).
_REAL_SECRET_FILE: Path = _auth.SECRET_FILE
_REAL_LEGACY_TOKEN_FILE: Path = _auth.TOKEN_FILE
_TOKEN_NAME = _REAL_LEGACY_TOKEN_FILE.name

CENTINELA_DIR = Path(os.environ.get("FORJA_CENTINELA_DIR", "/data/documentos"))

# Always the throwaway token, even if an external FORJA_TOKEN is set.
TOKEN_PRUEBA = "forja-test-" + secrets.token_urlsafe(16)
os.environ["FORJA_TOKEN"] = TOKEN_PRUEBA

os.environ["FORJA_DATA_DIR"] = tempfile.mkdtemp(prefix="forja-tests-")
os.environ["FORJA_SECRET_FILE"] = str(Path(os.environ["FORJA_DATA_DIR"]) / "sin-secreto" / "forja_token")
importlib.reload(_auth)  # TOKEN_FILE/SECRET_FILE now under the tmp FORJA_DATA_DIR


def ruta_dentro_de(ruta: Path, raiz: Path) -> bool:
    ruta, raiz = ruta.resolve(), raiz.resolve()
    return ruta == raiz or raiz in ruta.parents


def instantanea(raiz: Path) -> dict[str, str]:
    """Relative path -> sha256 for every file under `raiz`. The token file
    is never opened: it is recorded only as present/absent via `stat`."""
    resultado: dict[str, str] = {}
    if not raiz.is_dir():
        return resultado
    for ruta in sorted(raiz.rglob("*")):
        rel = ruta.relative_to(raiz).as_posix()
        if rel == ".cache" or rel.startswith(".cache/"):
            continue  # derived data (mesh cache), regenerated on demand; not user data
        if ruta.name == _TOKEN_NAME:
            resultado[rel] = "existe" if ruta.exists() else "ausente"
            continue
        if not ruta.is_file() or ruta.is_symlink():
            continue
        h = hashlib.sha256()
        with ruta.open("rb") as f:
            for bloque in iter(lambda: f.read(1 << 20), b""):
                h.update(bloque)
        resultado[rel] = h.hexdigest()
    return resultado


def diferencias(antes: dict[str, str], despues: dict[str, str]) -> list[str]:
    cambios = [f"+ {k}" for k in despues.keys() - antes.keys()]
    cambios += [f"- {k}" for k in antes.keys() - despues.keys()]
    cambios += [f"~ {k}" for k in antes.keys() & despues.keys() if antes[k] != despues[k]]
    return sorted(cambios)


# Only these POST routes create a document; their successful response carries its id.
RUTAS_CREACION = frozenset({"/documentos", "/documentos/desde_ruta", "/documentos/script"})
HOST_BACKEND_PRUEBA = "127.0.0.1"


def backend_de_prueba_motivo(env, datos_reales: Path, base_url: str) -> str | None:
    """Why the live backend must NOT be used, or None when it is the hermetic one.

    `FORJA_TEST_BACKEND=hermetico` and `FORJA_TEST_BACKEND_DATOS` are exported only
    by `tests/hermetico.sh` (run through `scripts/test.sh`) for its own uvicorn.
    Anything else (the default `docker exec forja pytest`) is refused."""
    if env.get("FORJA_TEST_BACKEND") != "hermetico":
        return (
            "la suite no es hermetica: ejecuta los tests con scripts/test.sh "
            "(FORJA_TEST_BACKEND=hermetico lo fija el runner, nunca a mano)"
        )
    datos = env.get("FORJA_TEST_BACKEND_DATOS", "")
    if not datos:
        return "falta FORJA_TEST_BACKEND_DATOS: el runner declara el directorio de su backend"
    ruta = Path(datos)
    if ruta_dentro_de(ruta, datos_reales) or ruta_dentro_de(datos_reales, ruta):
        return f"el backend de prueba usa los documentos reales ({datos_reales})"
    if urllib.parse.urlsplit(base_url).hostname != HOST_BACKEND_PRUEBA:
        return f"FORJA_HTTP_BASE_URL ({base_url}) no es el backend local de prueba"
    return None


def id_creado(metodo: str, ruta: str, estado: int, cuerpo: object, pedido: object = None) -> str | None:
    """Id of the document that a successful creation response just returned, else None.

    Anything that is not one of `RUTAS_CREACION` is not counted as created by the test.
    A request that names an existing document (`documento_id`, also set by the client
    when it reuses one) updates that document: its id is not ours to delete."""
    if metodo.upper() != "POST" or ruta not in RUTAS_CREACION or not 200 <= estado < 300:
        return None
    if isinstance(pedido, dict) and pedido.get("documento_id") is not None:
        return None
    if isinstance(cuerpo, dict) and isinstance(cuerpo.get("id"), str):
        return cuerpo["id"]
    return None


# Marca `sandbox` (ADR-0036): los tests que llegan al ejecutor del sandbox (una conexion
# al socket `ejecutor.sock`, directa o por un fixture de modulo/clase/sesion). La lista
# esta en `tests/sandbox_pruebas.txt` (un nodeid por linea), generada por UNA ejecucion
# completa instrumentada (`FORJA_REGISTRAR_SANDBOX=1 scripts/test.sh`). La tanda rapida
# (`scripts/test.sh rapida`) corre `-m "not sandbox and not vivo"` con el `ejecutar_script`
# REAL: nada se sustituye ni se convierte en omitido. La vigilancia de abajo hace que la
# lista no pueda quedar vieja sin que la suite lo diga a gritos.
LISTA_SANDBOX = Path(__file__).with_name("sandbox_pruebas.txt")
REGISTRO_SANDBOX = Path(__file__).with_name("sandbox_registro.raw")
REGISTRANDO_SANDBOX = bool(os.environ.get("FORJA_REGISTRAR_SANDBOX"))
AYUDA_MARCAS = (
    "actualiza la marca: ejecuta `FORJA_REGISTRAR_SANDBOX=1 scripts/test.sh` (suite completa), "
    "ordena (LC_ALL=C sort -u) tests/sandbox_registro.raw en tests/sandbox_pruebas.txt y borra el .raw"
)


def leer_lista_sandbox(ruta: Path = LISTA_SANDBOX) -> set[str]:
    if not ruta.exists():
        return set()
    return {linea.strip() for linea in ruta.read_text().splitlines() if linea.strip() and not linea.startswith("#")}


# Conexiones al ejecutor contadas en toda la sesion. `directo` excluye las que ocurren
# mientras se prepara un fixture de ambito mayor que `function` (esas se atribuyen a
# los tests que dependen de ese fixture, via `_FIXTURES_SANDBOX`).
_SANDBOX = {"total": 0, "directo": 0, "profundidad": 0}
_FIXTURES_SANDBOX: set = set()


def _contar_conexiones_al_ejecutor() -> None:
    import socket

    original = socket.socket.connect

    def connect(self, direccion):
        if isinstance(direccion, (str, os.PathLike)) and os.fspath(direccion).endswith("ejecutor.sock"):
            _SANDBOX["total"] += 1
            if _SANDBOX["profundidad"] == 0:
                _SANDBOX["directo"] += 1
        return original(self, direccion)

    socket.socket.connect = connect


def pytest_configure(config):
    _contar_conexiones_al_ejecutor()
    config.addinivalue_line(
        "markers",
        "vivo: usa el backend uvicorn de pruebas (puerto fijo, un solo cliente a la vez): "
        "tests/hermetico.sh lo ejecuta aparte, en serie, tras la fase en paralelo",
    )
    config.addinivalue_line(
        "markers",
        "sandbox: llega al ejecutor del sandbox (lista en tests/sandbox_pruebas.txt); "
        "la tanda rapida los excluye",
    )


def pytest_collection_modifyitems(config, items):
    """Mark the tests that talk to the live backend (they request `token_vivo`,
    directly or through `docs_propios`): only one process may use that backend,
    so the runner runs them as a serial group (`-m vivo`), never skipped. Mark
    `sandbox` the ones in the recorded list (tests/sandbox_pruebas.txt)."""
    vivo = pytest.mark.vivo
    sandbox = pytest.mark.sandbox
    lista = set() if REGISTRANDO_SANDBOX else leer_lista_sandbox()
    for item in items:
        if "token_vivo" in getattr(item, "fixturenames", ()):
            item.add_marker(vivo)
        if item.nodeid in lista:
            item.add_marker(sandbox)


@pytest.hookimpl(hookwrapper=True)
def pytest_fixture_setup(fixturedef, request):
    """A fixture wider than `function` that reaches the sandbox taints every test using it."""
    ancho = fixturedef.scope != "function"
    antes = _SANDBOX["total"]
    if ancho:
        _SANDBOX["profundidad"] += 1
    yield
    if ancho:
        _SANDBOX["profundidad"] -= 1
        if _SANDBOX["total"] > antes:
            _FIXTURES_SANDBOX.add(fixturedef)


@pytest.fixture(autouse=True)
def _vigilar_sandbox(request):
    """Fails the test that reaches the sandbox without the `sandbox` mark (it would
    leak into the fast tier) or that carries the mark without reaching it (stale list).
    In recording mode it appends the node id to the raw record instead."""
    item = request.node
    antes = _SANDBOX["directo"]
    yield
    if item.get_closest_marker("vivo") is not None:
        return  # their sandbox use happens in the backend process; not observable here
    alcanza = _SANDBOX["directo"] > antes or any(
        d in _FIXTURES_SANDBOX for defs in item._fixtureinfo.name2fixturedefs.values() for d in defs
    )
    if REGISTRANDO_SANDBOX:
        if alcanza:
            fd = os.open(REGISTRO_SANDBOX, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o644)
            try:
                os.write(fd, (item.nodeid + "\n").encode())
            finally:
                os.close(fd)
        return
    marcado = item.get_closest_marker("sandbox") is not None
    if alcanza and not marcado:
        pytest.fail(
            f"{item.nodeid} llega al sandbox y no lleva la marca `sandbox` (la tanda rapida lo correria sin sandbox): "
            + AYUDA_MARCAS,
            pytrace=False,
        )
    if marcado and not alcanza and getattr(item, "_forja_paso", False):
        pytest.fail(
            f"{item.nodeid} lleva la marca `sandbox` pero ya no llega al sandbox (lista vieja): " + AYUDA_MARCAS,
            pytrace=False,
        )


def pytest_report_header(config):
    if os.environ.get("FORJA_TEST_BACKEND") != "hermetico":
        return "forja: suite NO hermetica; los tests en vivo se negaran. Usa scripts/test.sh"
    return "forja: suite hermetica (backend de prueba propio, datos temporales)"


@pytest.fixture(scope="session", autouse=True)
def centinela_documentos():
    datos = Path(os.environ["FORJA_DATA_DIR"])
    if ruta_dentro_de(datos, CENTINELA_DIR) or ruta_dentro_de(CENTINELA_DIR, datos):
        pytest.exit(f"FORJA_DATA_DIR ({datos}) apunta a los documentos reales ({CENTINELA_DIR})", returncode=3)
    antes = instantanea(CENTINELA_DIR)
    try:
        yield antes
    finally:
        cambios = diferencias(antes, instantanea(CENTINELA_DIR))
        if cambios:
            pytest.fail(
                f"centinela: la suite modificó {CENTINELA_DIR} ({len(cambios)} cambios): {cambios[:20]}",
                pytrace=False,
            )


_TOKENS_VIVOS: set[str] = set()
_MASCARA = "***"


def registrar_token_vivo(token: str) -> str:
    """Record a secret so every test report masks it; returns it unchanged."""
    if token:
        _TOKENS_VIVOS.add(token)
    return token


def enmascarar(texto: str) -> str:
    for token in sorted(_TOKENS_VIVOS, key=len, reverse=True):
        texto = texto.replace(token, _MASCARA)
    return texto


def _enmascarar_informe(rep: pytest.TestReport) -> None:
    if not _TOKENS_VIVOS:
        return
    longrepr = rep.longrepr
    if isinstance(longrepr, tuple):  # skip: (path, lineno, message)
        rep.longrepr = tuple(enmascarar(x) if isinstance(x, str) else x for x in longrepr)
    elif longrepr is not None:
        texto = str(longrepr)
        enmascarado = enmascarar(texto)
        if enmascarado != texto:
            rep.longrepr = enmascarado  # plain text; pytest prints str longreprs as-is
    rep.sections = [(titulo, enmascarar(contenido)) for titulo, contenido in rep.sections]


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item, call):
    resultado = yield
    informe = resultado.get_result()
    _enmascarar_informe(informe)
    if informe.when == "call":
        item._forja_paso = informe.passed  # lo lee _vigilar_sandbox: solo exige "llega" a un test que paso


def _leer_token_vivo() -> str:
    env = os.environ.get("FORJA_TOKEN_VIVO")
    if env:
        return registrar_token_vivo(env)
    for ruta in (_REAL_SECRET_FILE, _REAL_LEGACY_TOKEN_FILE):
        if ruta.exists():
            return registrar_token_vivo(ruta.read_text().strip())
    pytest.skip("sin token del backend en vivo")


def exigir_backend_de_prueba() -> None:
    """Refuse the live tests unless the backend under test is the hermetic one."""
    from mcp_server import client  # lazy: only the live tests need the MCP client

    motivo = backend_de_prueba_motivo(os.environ, CENTINELA_DIR, client.BASE_URL)
    if motivo is not None:
        pytest.fail(f"test en vivo bloqueado: {motivo}", pytrace=False)


@pytest.fixture
def token_vivo():
    """Real token for tests that hit the live backend; restored afterwards.
    Plain env swap (not `monkeypatch`) so requesting fixtures don't change
    the teardown order of a test's own `monkeypatch` mocks. Every live test
    goes through here, so the guard covers all of them."""
    exigir_backend_de_prueba()
    token = _leer_token_vivo()
    os.environ["FORJA_TOKEN"] = token
    try:
        yield token
    finally:
        os.environ["FORJA_TOKEN"] = TOKEN_PRUEBA


@pytest.fixture
def docs_propios(token_vivo, monkeypatch):
    """Ids of the documents THIS test creates, read from the creation responses
    (`id_creado`). Never from a listing: a document that merely appears during
    the test is not ours and is never returned here."""
    ids: list[str] = []
    original = httpx.Client

    def _registrar(respuesta: httpx.Response) -> None:
        peticion = respuesta.request
        if peticion.method != "POST" or peticion.url.path not in RUTAS_CREACION:
            return
        respuesta.read()
        try:
            cuerpo = respuesta.json()
        except ValueError:
            return  # not JSON: cannot be a creation answer, so it is not ours
        # Only JSON bodies are read: a multipart upload is a stream httpx has not read
        # (reading it would raise inside the hook), and it never names a documento_id.
        pedido = None
        if peticion.headers.get("content-type", "").startswith("application/json"):
            pedido = json.loads(peticion.content)  # a malformed request fails the test loudly
        doc_id = id_creado(peticion.method, peticion.url.path, respuesta.status_code, cuerpo, pedido)
        if doc_id is not None and doc_id not in ids:
            ids.append(doc_id)

    class _ClienteRegistrado(original):
        def __init__(self, *args, **kwargs):
            hooks = dict(kwargs.pop("event_hooks", None) or {})
            hooks["response"] = [*hooks.get("response", []), _registrar]
            super().__init__(*args, event_hooks=hooks, **kwargs)

    monkeypatch.setattr(httpx, "Client", _ClienteRegistrado)
    yield ids
