"""Sandbox precalentado (ADR 0037): una plantilla que ya importo build123d y
hace fork por trabajo, con TODAS las protecciones por trabajo de ADR-0013.

Dos clases de pruebas:

- en proceso, contra el codigo del ejecutor y de la plantilla (sin socket):
  interruptor, caida al camino frio, salud de la plantilla (un hilo, sin
  memoria compartida escribible), una plantilla real que se arranca, hace un
  fork y se mata;
- de extremo a extremo por el sandbox de pruebas (ejecutor real como PID 1,
  plantilla real): un trabajo no ve nada del anterior, mismos descriptores,
  entorno, cwd, limites y confinamiento en frio y en caliente, bucle infinito,
  fork bomb y memoria contenidos, la plantilla no se puede matar ni espiar
  desde un trabajo, y resultados iguales en frio y en caliente.

El campo ``frio`` del pedido fuerza el camino de siempre (interprete nuevo)
para comparar; ``modo`` en la respuesta dice cual corrio.
"""
from __future__ import annotations

import json
import os
import re
import select
import shutil
import socket
import statistics
import tempfile
import threading
import time
from pathlib import Path

import pytest

import scripts_runner
from sandbox import protocolo

hay_sandbox = pytest.mark.skipif(
    not protocolo.SOCKET_PATH.exists(), reason="sin forja-sandbox (socket del ejecutor ausente)"
)

EJEMPLOS = Path(__file__).resolve().parent.parent / "ejemplos"
if not EJEMPLOS.is_dir():
    EJEMPLOS = Path("/app/ejemplos")

CAJA = "from build123d import *\nresultado = Box(1, 2, 3)\n"


def _correr(codigo: str, timeout: float = 30, variables: dict | None = None,
            referencia: bytes | None = None, frio: bool = False) -> tuple[dict, dict[str, bytes], float]:
    """One job through the real executor, as `ejecutar_script` sends it, but
    returning the raw answer and every expected output (bytes)."""
    variables = scripts_runner._con_perfil(variables)
    id_trabajo, trabajo = scripts_runner._preparar_trabajo(codigo, timeout, variables, referencia)
    try:
        pedido = {"op": "ejecutar", "id": id_trabajo, "timeout": timeout, "espera": 120}
        if frio:
            pedido["frio"] = True
        inicio = time.perf_counter()
        respuesta = scripts_runner.pedir_al_ejecutor(pedido, 120 + timeout + 20)
        segundos = time.perf_counter() - inicio
        salida = trabajo / protocolo.SALIDA_DIR
        archivos = {n: (salida / n).read_bytes() for n in protocolo.SALIDAS_ESPERADAS if (salida / n).is_file()}
    finally:
        shutil.rmtree(trabajo, ignore_errors=True)
    return respuesta, archivos, segundos


def _sonda(texto: str, marca: str) -> dict:
    m = re.search(marca + r"=(\{.*\})", texto)
    assert m, texto
    return json.loads(m.group(1))


# --- in-process: switch, fallback, template health ------------------------------


@pytest.mark.parametrize(
    "valor, activa",
    [(None, True), ("1", True), ("0", False), ("no", False), ("false", False), ("off", False), ("quizas", False)],
)
def test_interruptor_de_la_plantilla(valor, activa):
    from sandbox import ejecutor

    entorno = {} if valor is None else {"FORJA_SANDBOX_PRECALENTADO": valor}
    assert ejecutor.plantilla_activada(entorno) is activa


class _PlantillaFalsa:
    pid = 424242

    def __init__(self, error: str | None = None):
        self.error = error
        self.llamadas = 0
        self.muerta = False

    def motivo_no_sana(self):
        return None

    def bifurcar(self, home, fd_entrada, fd_error, plazo):
        from sandbox import zigoto

        self.llamadas += 1
        raise zigoto.PlantillaNoValida(self.error or "falla de prueba")

    def matar(self):
        self.muerta = True


def _fds_abiertos() -> set[str]:
    return set(os.listdir("/proc/self/fd"))


def _con_plantilla(monkeypatch, plantilla):
    from sandbox import ejecutor

    monkeypatch.setattr(ejecutor, "_plantilla", plantilla)
    monkeypatch.setattr(ejecutor, "_estado_plantilla", "lista")
    rehacer = threading.Event()
    monkeypatch.setattr(ejecutor, "_rehacer", rehacer)
    return rehacer


def _spawn_falso(monkeypatch, lanzados: list):
    from sandbox import ejecutor

    def falso(ruta, argv, env, **kwargs):
        lanzados.append((argv, env, kwargs))
        return 434343

    monkeypatch.setattr(ejecutor.os, "posix_spawn", falso)


def test_plantilla_que_falla_cae_al_camino_frio_y_se_rehace(monkeypatch, tmp_path):
    from sandbox import ejecutor

    plantilla = _PlantillaFalsa()
    rehacer = _con_plantilla(monkeypatch, plantilla)
    lanzados: list = []
    _spawn_falso(monkeypatch, lanzados)
    antes = _fds_abiertos()
    pid, entrada, lectura, modo = ejecutor._arrancar_hijo(str(tmp_path), time.monotonic() + 30)
    try:
        assert (pid, modo) == (434343, "frio")
        assert plantilla.llamadas == 1 and plantilla.muerta, "la plantilla rota debe descartarse"
        assert ejecutor._plantilla is None and rehacer.is_set(), "debe pedirse una plantilla nueva"
        assert lanzados and lanzados[0][0][1:] == ["-P", ejecutor.bootstrap.__file__]
        assert lanzados[0][2]["setsid"] is True
    finally:
        os.close(entrada)
        os.close(lectura)
        with ejecutor._activos_lock:
            ejecutor._activos.discard(434343)
    # the pipes of the failed warm attempt were closed, not leaked
    assert _fds_abiertos() == antes


def test_trabajo_frio_pedido_no_toca_la_plantilla(monkeypatch, tmp_path):
    from sandbox import ejecutor

    plantilla = _PlantillaFalsa()
    _con_plantilla(monkeypatch, plantilla)
    lanzados: list = []
    _spawn_falso(monkeypatch, lanzados)
    pid, entrada, lectura, modo = ejecutor._arrancar_hijo(str(tmp_path), time.monotonic() + 30, frio=True)
    os.close(entrada)
    os.close(lectura)
    with ejecutor._activos_lock:
        ejecutor._activos.discard(pid)
    assert modo == "frio" and plantilla.llamadas == 0 and not plantilla.muerta


def test_plantilla_desactivada_siempre_frio(monkeypatch, tmp_path):
    from sandbox import ejecutor

    plantilla = _PlantillaFalsa()
    monkeypatch.setattr(ejecutor, "_plantilla", plantilla)
    monkeypatch.setattr(ejecutor, "_estado_plantilla", "desactivada")
    lanzados: list = []
    _spawn_falso(monkeypatch, lanzados)
    pid, entrada, lectura, modo = ejecutor._arrancar_hijo(str(tmp_path), time.monotonic() + 30)
    os.close(entrada)
    os.close(lectura)
    with ejecutor._activos_lock:
        ejecutor._activos.discard(pid)
    assert modo == "frio" and plantilla.llamadas == 0


def test_plantilla_con_varios_hilos_o_crecida_no_se_usa(monkeypatch):
    from sandbox import zigoto

    plantilla = zigoto.Plantilla()
    plantilla.pid = os.getpid()
    plantilla.rss_inicial_kb = 100
    plantilla._pidfd = None
    estados = {
        "Threads:\t2\nVmRSS:\t100 kB\n": "hilos",
        "Threads:\t1\nVmRSS:\t999999 kB\n": "memoria",
        "Threads:\t1\nVmRSS:\t120 kB\n": None,
    }
    for texto, esperado in estados.items():
        monkeypatch.setattr(zigoto, "_leer_estado", lambda pid, t=texto: t)
        motivo = plantilla.motivo_no_sana()
        assert (motivo is None) if esperado is None else (esperado in motivo), (texto, motivo)
    plantilla.trabajos = zigoto.MAX_TRABAJOS_PLANTILLA  # recycled in the background, still usable
    assert plantilla.motivo_no_sana() is None
    plantilla.trabajos = 2 * zigoto.MAX_TRABAJOS_PLANTILLA
    assert "trabajos" in plantilla.motivo_no_sana()


def test_mapeos_compartidos_escribibles_se_detectan():
    from sandbox import zigoto

    mapas = (
        "7f00-7f01 r--s 00000000 00:92 1 /usr/lib/x86_64-linux-gnu/gconv/gconv-modules.cache\n"
        "7f02-7f03 rw-p 00000000 00:00 0\n"
        "7f04-7f05 rw-s 00000000 00:05 9 /dev/zero (deleted)\n"
        "7f06-7f07 -w-s 00000000 00:05 9 /memfd:x (deleted)\n"
    )
    assert zigoto.mapeos_compartidos_escribibles(mapas) == [
        "7f04-7f05 rw-s 00000000 00:05 9 /dev/zero (deleted)",
        "7f06-7f07 -w-s 00000000 00:05 9 /memfd:x (deleted)",
    ]


def test_barrido_respeta_trabajos_y_plantilla_y_mata_lo_demas(monkeypatch):
    from sandbox import ejecutor

    monkeypatch.setattr(ejecutor, "_activos", {50})
    monkeypatch.setattr(ejecutor, "_plantillas", {70})
    assert ejecutor._escapado(ppid=1, pgrp=99) is True
    assert ejecutor._escapado(ppid=1, pgrp=50) is False  # a live job
    assert ejecutor._escapado(ppid=1, pgrp=70) is False  # the template (and its intermediate)
    assert ejecutor._escapado(ppid=0, pgrp=99) is False  # docker exec / healthcheck


@pytest.mark.parametrize("frio", ["si", 1, None, 0])
def test_campo_frio_invalido_es_pedido_invalido(frio, monkeypatch):
    from sandbox import ejecutor

    llamadas = []
    monkeypatch.setattr(ejecutor, "ejecutar_trabajo", lambda *a, **k: llamadas.append(a) or {})
    monkeypatch.setattr(ejecutor, "_uid_par", lambda conn: 1000)
    a, b = socket.socketpair()
    with a, b:
        b.sendall(json.dumps({"op": "ejecutar", "id": "a" * 32, "timeout": 5, "frio": frio}).encode() + b"\n")
        hilo = threading.Thread(target=ejecutor.atender, args=(a.dup(),))
        hilo.start()
        hilo.join(5)
        respuesta = json.loads(b.recv(65536).split(b"\n")[0])
    assert "pedido invalido" in respuesta["stderr"] and not llamadas


def test_campo_frio_valido_llega_al_ejecutor(monkeypatch):
    from sandbox import ejecutor

    llamadas = []
    monkeypatch.setattr(ejecutor, "ejecutar_trabajo", lambda *a, **k: llamadas.append((a, k)) or {"codigo_salida": 0})
    monkeypatch.setattr(ejecutor, "_uid_par", lambda conn: 1000)
    a, b = socket.socketpair()
    with a, b:
        b.sendall(json.dumps({"op": "ejecutar", "id": "a" * 32, "timeout": 5, "espera": 7, "frio": True}).encode() + b"\n")
        hilo = threading.Thread(target=ejecutor.atender, args=(a.dup(),))
        hilo.start()
        hilo.join(5)
    assert llamadas == [(("a" * 32, 5.0), {"espera": 7.0, "frio": True})]


# --- in-process: a real template (no sandbox container needed) -------------------

PR_SET_CHILD_SUBREAPER = 36


@pytest.fixture
def subsegador():
    """Orphans (the forked job, once the template's intermediate exits) come
    back to this process during the test, so it can wait for them."""
    import ctypes

    libc = ctypes.CDLL(None, use_errno=True)
    libc.prctl(PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0)
    yield
    libc.prctl(PR_SET_CHILD_SUBREAPER, 0, 0, 0, 0)


def _leer_todo(fd: int, segundos: float = 20) -> bytes:
    datos = b""
    limite = time.monotonic() + segundos
    while time.monotonic() < limite:
        listo, _, _ = select.select([fd], [], [], 0.5)
        if listo:
            bloque = os.read(fd, 65536)
            if not bloque:
                break
            datos += bloque
    return datos


def test_plantilla_real_un_hilo_fork_y_muerte(subsegador):
    """The real template: single-threaded and without writable shared
    memory once warm; a fork it hands out runs the real bootstrap (here
    with an empty job pipe it stops at once: «peticion ilegible»); once
    killed it refuses to fork instead of hanging."""
    from sandbox import zigoto

    plantilla = zigoto.Plantilla()
    plantilla.lanzar()
    try:
        plantilla.esperar_lista(120)
        assert plantilla.hilos == 1
        estado = zigoto._leer_estado(plantilla.pid)
        assert re.search(r"^Threads:\s+1$", estado, re.M), estado
        assert plantilla.motivo_no_sana() is None

        home = tempfile.mkdtemp(prefix="forja-trabajo-", dir="/tmp")
        entrada_lectura, entrada_escritura = os.pipe()
        lectura, escritura = os.pipe()
        with pytest.raises(zigoto.PlantillaNoValida, match="home invalido"):
            plantilla.bifurcar("/tmp", entrada_lectura, escritura, plazo=10)  # validated by the template
        pid = plantilla.bifurcar(home, entrada_lectura, escritura, plazo=10)
        os.close(entrada_lectura)
        os.close(escritura)
        os.close(entrada_escritura)  # no job path: the child must stop before any script
        stderr = _leer_todo(lectura)
        os.close(lectura)
        _, estado_hijo = os.waitpid(pid, 0)
        assert os.waitstatus_to_exitcode(estado_hijo) == 1
        assert b"peticion ilegible" in stderr, stderr
        assert plantilla.trabajos == 1
        shutil.rmtree(home, ignore_errors=True)
    finally:
        plantilla.matar()
        try:
            os.waitpid(plantilla.pid, 0)
        except ChildProcessError:
            pass
    assert plantilla.motivo_no_sana() is not None
    a, b = os.pipe()
    try:
        with pytest.raises(zigoto.PlantillaNoValida):
            plantilla.bifurcar("/tmp", a, b, plazo=5)
    finally:
        os.close(a)
        os.close(b)


def test_plantilla_con_hilos_de_blas_se_rechaza_al_arrancar():
    """Fail closed: without the 1-thread BLAS/OMP variables the import leaves
    worker threads; the template must refuse to serve (fork is unsafe)."""
    from sandbox import bootstrap, zigoto

    entorno = {k: v for k, v in bootstrap.entorno_minimo("/tmp/forja-plantilla-prueba").items()
               if not k.endswith("_NUM_THREADS")}
    plantilla = zigoto.Plantilla(entorno=entorno)
    plantilla.lanzar()
    try:
        with pytest.raises(zigoto.PlantillaNoValida, match="hilos"):
            plantilla.esperar_lista(120)
    finally:
        plantilla.matar()
        try:
            os.waitpid(plantilla.pid, 0)
        except ChildProcessError:
            pass
        shutil.rmtree("/tmp/forja-plantilla-prueba", ignore_errors=True)


# --- end to end through the test sandbox ------------------------------------------


@hay_sandbox
def test_trabajo_corre_en_caliente_y_rapido():
    respuesta, archivos, _ = _correr(CAJA)
    assert respuesta["codigo_salida"] == 0, respuesta
    assert respuesta.get("modo") == "caliente", respuesta
    assert archivos[protocolo.RESULTADO].startswith(b"ISO-10303-21")
    tiempos = []
    for _ in range(3):
        respuesta, _, segundos = _correr(CAJA)
        assert respuesta["codigo_salida"] == 0 and respuesta["modo"] == "caliente", respuesta
        tiempos.append(segundos)
    assert statistics.median(tiempos) < 1.5, tiempos


ENSUCIAR = """
import builtins, os, sys, signal, tempfile, threading, time, warnings, gc
import numpy, build123d
from OCP.gp import gp_Pnt
builtins.FUGA = 'builtins'
sys.modules['fuga_modulo'] = type(sys)('fuga_modulo')
build123d.FUGA = 'modulo'
build123d.Box.FUGA = 'clase'
build123d.Box.__init__ = lambda self, *a, **k: (_ for _ in ()).throw(RuntimeError('BOX PARCHEADA'))
try:
    gp_Pnt.FUGA = 'ocp'
except Exception:
    pass
os.environ['FUGA'] = 'entorno'
sys.path.insert(0, '/tmp/fuga')
tempfile.tempdir = '/tmp/fuga'
sys.setrecursionlimit(54321)
signal.signal(signal.SIGUSR1, lambda *a: None)
warnings.simplefilter('error')
gc.disable()
numpy.random.seed(1234)
threading.Thread(target=time.sleep, args=(1000,), daemon=True).start()
os.chdir('/')
raise RuntimeError('ENSUCIADO')
"""

REVISAR = """
import builtins, json, os, sys, signal, tempfile, threading, warnings, gc
import numpy, build123d
from OCP.gp import gp_Pnt
info = {
    'builtins': hasattr(builtins, 'FUGA'),
    'modulo': 'fuga_modulo' in sys.modules,
    'b123d': hasattr(build123d, 'FUGA'),
    'clase': hasattr(build123d.Box, 'FUGA'),
    'ocp': hasattr(gp_Pnt, 'FUGA'),
    'entorno': 'FUGA' in os.environ,
    'path': '/tmp/fuga' in sys.path,
    'tempdir': tempfile.gettempdir() == os.environ['HOME'],
    'recursion': sys.getrecursionlimit(),
    'usr1': signal.getsignal(signal.SIGUSR1) == signal.SIG_DFL,
    'avisos': [f[0] for f in warnings.filters[:1]],
    'gc': gc.isenabled(),
    'hilos': threading.active_count(),
    'tareas': len(os.listdir('/proc/self/task')),
    'cwd': os.getcwd() == os.environ['HOME'],
    'volumen': build123d.Box(1, 2, 3).volume,
    'azar': float(numpy.random.rand()),
}
raise RuntimeError('ESTADO=' + json.dumps(info))
"""


@hay_sandbox
def test_un_trabajo_no_ve_ni_altera_lo_que_dejo_el_anterior():
    limpio, _, _ = _correr(REVISAR)
    sucio, _, _ = _correr(ENSUCIAR)
    assert "ENSUCIADO" in sucio["stderr"] and sucio["modo"] == "caliente", sucio
    despues, _, _ = _correr(REVISAR)
    assert limpio["modo"] == despues["modo"] == "caliente", (limpio, despues)
    antes, ahora = _sonda(limpio["stderr"], "ESTADO"), _sonda(despues["stderr"], "ESTADO")
    for clave in ("builtins", "modulo", "b123d", "clase", "ocp", "entorno", "path"):
        assert ahora[clave] is False, (clave, ahora)
    assert ahora["tempdir"] and ahora["usr1"] and ahora["gc"] and ahora["cwd"], ahora
    assert ahora["volumen"] == pytest.approx(6.0)
    assert ahora["recursion"] == antes["recursion"] != 54321
    assert ahora["avisos"] == antes["avisos"] and ahora["avisos"] != ["error"]
    assert ahora["hilos"] == 1 and ahora["tareas"] == 1, ahora
    # numpy's global generator is reseeded per job (not the 1234 left behind,
    # and not the same number for every job)
    numpy_1234 = 0.1915194503788923
    assert ahora["azar"] != pytest.approx(numpy_1234) and ahora["azar"] != antes["azar"]


SONDA = r"""
import ctypes, json, os, resource, signal, sys, tempfile, threading
libc = ctypes.CDLL(None, use_errno=True)
estado = dict(l.split(':', 1) for l in open('/proc/self/status').read().splitlines() if ':' in l)
def intento(f):
    try:
        f()
        return 'hecho'
    except OSError as e:
        return type(e).__name__
home = os.environ['HOME']
info = {
    'fds': sorted(os.listdir('/proc/self/fd'), key=int),
    'cwd_es_home': os.getcwd() == home,
    'home_en_tmp': home.startswith('/tmp/forja-trabajo-'),
    'tmpdir_es_home': os.environ.get('TMPDIR') == home == os.environ.get('MPLCONFIGDIR') == tempfile.gettempdir(),
    'entorno': {k: v for k, v in sorted(os.environ.items()) if k not in ('HOME', 'TMPDIR', 'MPLCONFIGDIR')},
    'umask': (lambda m: (os.umask(m), m)[1])(os.umask(0)),
    'limites': {n: resource.getrlimit(getattr(resource, n)) for n in
                ('RLIMIT_DATA', 'RLIMIT_FSIZE', 'RLIMIT_CORE', 'RLIMIT_CPU', 'RLIMIT_NOFILE', 'RLIMIT_NPROC',
                 'RLIMIT_AS', 'RLIMIT_STACK')},
    'oom': open('/proc/self/oom_score_adj').read().strip(),
    'volcable': libc.prctl(3, 0, 0, 0, 0),
    'sin_privilegios': estado['NoNewPrivs'].strip(),
    'seccomp': estado['Seccomp'].strip(),
    'senales': [estado[k].strip() for k in ('SigBlk', 'SigIgn', 'SigCgt')],
    'capacidades': [estado[k].strip() for k in ('CapInh', 'CapPrm', 'CapEff', 'CapBnd', 'CapAmb')],
    'uid': [os.getuid(), os.geteuid(), os.getgid(), os.getgroups()],
    'sesion_propia': os.getsid(0) == os.getpid() == os.getpgid(0),
    'padre': os.getppid(),
    'hilos': len(os.listdir('/proc/self/task')),
    'safe_path': sys.flags.safe_path,
    'stdin_vacio': sys.stdin.read() == '',
    'landlock': {
        'tmp_fuera_de_home': intento(lambda: open('/tmp/forja-intruso', 'w')),
        'dir_del_socket': intento(lambda: open(%(dir_socket)r + '/intruso', 'w')),
        'staging': intento(lambda: os.mkdir('/staging/trabajos/intruso')),
        'home': intento(lambda: open(os.path.join(home, 'propio'), 'w').close()),
        'salida': intento(lambda: open(os.path.join(os.path.dirname(sys.argv[2]), 'extra'), 'w').close()),
        'senal_a_pid_1': intento(lambda: os.kill(1, 0)),
        # the template's layer allows /proc (for oom_score_adj); the child's own must not
        'proc_propio': intento(lambda: (libc.prctl(4, 1, 0, 0, 0), open('/proc/self/comm', 'w').write('x'))),
    },
    'argv': sys.argv[0],
}
antes = set(os.environ)
import build123d
info['sys_path_tras_importar'] = sys.path
info['entorno_que_anade_importar'] = sorted(set(os.environ) - antes)
raise RuntimeError('SONDA=' + json.dumps(info))
""" % {"dir_socket": str(protocolo.SOCKET_PATH.parent)}


@hay_sandbox
def test_protecciones_por_trabajo_iguales_en_frio_y_en_caliente():
    caliente, _, _ = _correr(SONDA)
    frio, _, _ = _correr(SONDA, frio=True)
    assert caliente["modo"] == "caliente" and frio["modo"] == "frio", (caliente, frio)
    c, f = _sonda(caliente["stderr"], "SONDA"), _sonda(frio["stderr"], "SONDA")
    # Documented difference (ADR 0037): cold, `import build123d` adds two
    # OpenMP variables to os.environ; warm, the import already happened in the
    # template and the child's environment is reset to the allow-list after it.
    assert c.pop("entorno_que_anade_importar") == []
    assert set(f.pop("entorno_que_anade_importar")) <= {"KMP_DUPLICATE_LIB_OK", "KMP_INIT_AT_FORK"}
    assert c == f
    # and they are the ADR-0013 ones, not merely equal
    assert c["fds"] == ["0", "1", "2", "3"], c["fds"]  # 3 = the listdir of /proc/self/fd itself
    assert c["cwd_es_home"] and c["home_en_tmp"] and c["tmpdir_es_home"] and c["sesion_propia"]
    assert c["umask"] == 0o077 and c["oom"] == "1000" and c["volcable"] == 0
    assert c["limites"]["RLIMIT_DATA"] == [protocolo.RLIMIT_DATA_BYTES] * 2
    assert c["limites"]["RLIMIT_FSIZE"] == [protocolo.RLIMIT_FSIZE_BYTES] * 2
    assert c["limites"]["RLIMIT_CORE"] == [0, 0]
    assert c["limites"]["RLIMIT_CPU"] == [30 + protocolo.RLIMIT_CPU_MARGEN_S, 30 + protocolo.RLIMIT_CPU_MARGEN_S + 5]
    assert c["sin_privilegios"] == "1" and c["hilos"] == 1 and c["safe_path"] is True
    assert c["uid"][:3] == [65534, 65534, 65534]
    assert c["senales"][0] == "0000000000000000", c["senales"]  # nothing blocked
    assert set(c["entorno"]) <= {"PATH", "PYTHONPATH", "LANG", "OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS",
                                 "MKL_NUM_THREADS", "NUMEXPR_NUM_THREADS", "PYTHONNOUSERSITE"}
    ll = c["landlock"]
    assert ll["home"] == ll["salida"] == "hecho", ll
    assert ll["tmp_fuera_de_home"] == ll["dir_del_socket"] == ll["staging"] == "PermissionError", ll
    assert ll["senal_a_pid_1"] == ll["proc_propio"] == "PermissionError", ll


@hay_sandbox
def test_bucle_infinito_muere_en_el_plazo_en_caliente():
    inicio = time.monotonic()
    respuesta, _, _ = _correr("while True:\n    pass\n", timeout=3)
    transcurrido = time.monotonic() - inicio
    assert respuesta["tiempo_agotado"] is True and respuesta["modo"] == "caliente", respuesta
    assert transcurrido < 10, transcurrido
    siguiente, archivos, _ = _correr(CAJA)
    assert siguiente["codigo_salida"] == 0 and siguiente["modo"] == "caliente" and archivos


@hay_sandbox
def test_fork_bomb_y_memoria_contenidos_en_caliente():
    bomba, _, _ = _correr("import os\nwhile True:\n    try:\n        os.fork()\n    except OSError:\n        pass\n", timeout=4)
    assert bomba["modo"] == "caliente" and bomba["codigo_salida"] != 0, bomba
    assert bomba["tiempo_agotado"] or bomba["codigo_salida"] < 0, bomba
    memoria, _, _ = _correr("l = []\nwhile True:\n    l.append(bytearray(64 * 1024 * 1024))\n", timeout=30)
    assert memoria["modo"] == "caliente" and "MemoryError" in memoria["stderr"], memoria
    grande, _, _ = _correr("x = bytearray(3 * 1024 ** 3)\n")
    assert "MemoryError" in grande["stderr"], grande
    siguiente, archivos, _ = _correr(CAJA)
    assert siguiente["codigo_salida"] == 0 and siguiente["modo"] == "caliente" and archivos


ATACAR_PLANTILLA = r"""
import os, signal
propio = os.getpid()
resultado_ataque = {}
for pid in sorted(int(p) for p in os.listdir('/proc') if p.isdigit()):
    if pid == propio:
        continue
    try:
        cmd = open(f'/proc/{pid}/cmdline', 'rb').read()
    except OSError:
        continue
    r = []
    try:
        r.append('oom:' + open(f'/proc/{pid}/oom_score_adj').read().strip())
    except OSError as e:
        r.append('oom:' + type(e).__name__)
    for nombre in ('environ', 'mem', 'maps'):
        try:
            open(f'/proc/{pid}/{nombre}', 'rb').read(16)
            r.append(nombre + ':leido')
        except OSError as e:
            r.append(nombre + ':' + type(e).__name__)
    for s in (signal.SIGSTOP, signal.SIGKILL):
        try:
            os.kill(pid, s)
            r.append(s.name + ':enviada')
        except OSError as e:
            r.append(s.name + ':' + type(e).__name__)
    resultado_ataque[pid] = (b'zigoto' in cmd, r)
import json
raise RuntimeError('ATAQUE=' + json.dumps({'r': resultado_ataque}))
"""


@hay_sandbox
def test_un_trabajo_no_puede_matar_ni_leer_la_plantilla():
    respuesta, _, _ = _correr(ATACAR_PLANTILLA)
    assert respuesta["modo"] == "caliente", respuesta
    ataque = _sonda(respuesta["stderr"], "ATAQUE")["r"]
    plantillas = [r for es_plantilla, r in ataque.values() if es_plantilla]
    assert len(plantillas) == 1, ataque  # exactly the template, no sibling job
    for r in plantillas:
        assert "environ:leido" not in r and "mem:leido" not in r, r
        assert "oom:900" in r, r  # killed after a job (1000), before the executor (0)
    enviado = any("enviada" in x for _, r in ataque.values() for x in r)
    # whatever happened (Landlock ABI < 6 lets a same-uid signal through), the
    # next job works; with ABI >= 6 (this host) the template survived and the
    # next job is still warm.
    siguiente, archivos, _ = _correr(CAJA)
    assert siguiente["codigo_salida"] == 0 and archivos, siguiente
    if not enviado:
        assert siguiente["modo"] == "caliente", siguiente
    else:  # template was hit: it is rebuilt, a later job is warm again
        limite = time.monotonic() + 60
        while time.monotonic() < limite:
            otra, _, _ = _correr(CAJA)
            if otra.get("modo") == "caliente":
                break
        assert otra.get("modo") == "caliente", otra


@hay_sandbox
def test_trabajos_concurrentes_en_caliente_no_se_ven():
    """B builds a box after 2 s; A, queued behind it, counts other processes
    forked from the template (only the template itself must be there), looks
    for B's id and tries to overwrite B's output."""
    id_b, trabajo_b = scripts_runner._preparar_trabajo(
        "import time\ntime.sleep(2)\nfrom build123d import *\nresultado = Box(1, 1, 1)\n", 60, None
    )
    codigo_a = (
        "import os\n"
        f"ID_B = {id_b!r}\n"
        "vistos = plantillas = 0\n"
        "for pid in os.listdir('/proc'):\n"
        "    if not pid.isdigit() or int(pid) == os.getpid():\n"
        "        continue\n"
        "    for nombre in ('cmdline', 'environ'):\n"
        "        try:\n"
        "            datos = open(f'/proc/{pid}/{nombre}', 'rb').read()\n"
        "        except OSError:\n"
        "            continue\n"
        "        vistos += ID_B.encode() in datos\n"
        "        plantillas += nombre == 'cmdline' and b'sandbox.zigoto' in datos\n"
        "try:\n"
        "    with open('/staging/trabajos/' + ID_B + '/salida/resultado.step', 'wb') as f:\n"
        "        f.write(b'INTRUSO')\n"
        "    escrito = 'si'\n"
        "except OSError as e:\n"
        "    escrito = type(e).__name__\n"
        "raise RuntimeError(f'VISTOS={vistos} PLANTILLAS={plantillas} ESCRITO={escrito}')\n"
    )
    id_a, trabajo_a = scripts_runner._preparar_trabajo(codigo_a, 60, None)
    respuestas: dict[str, dict] = {}

    def pedir(nombre, id_trabajo):
        respuestas[nombre] = scripts_runner.pedir_al_ejecutor(
            {"op": "ejecutar", "id": id_trabajo, "timeout": 60, "espera": 60}, 140
        )

    try:
        hilo_b = threading.Thread(target=pedir, args=("b", id_b))
        hilo_a = threading.Thread(target=pedir, args=("a", id_a))
        hilo_b.start()
        time.sleep(0.5)
        hilo_a.start()
        hilo_b.join(150)
        hilo_a.join(150)
        assert respuestas["b"]["codigo_salida"] == 0 and respuestas["b"]["modo"] == "caliente", respuestas["b"]
        assert "VISTOS=0 PLANTILLAS=1 ESCRITO=PermissionError" in respuestas["a"]["stderr"], respuestas["a"]
        contenido = (trabajo_b / protocolo.SALIDA_DIR / protocolo.RESULTADO).read_bytes()
        assert contenido.startswith(b"ISO-10303-21") and b"INTRUSO" not in contenido
    finally:
        shutil.rmtree(trabajo_a, ignore_errors=True)
        shutil.rmtree(trabajo_b, ignore_errors=True)


# --- same results warm and cold --------------------------------------------------

_RE_FECHA_STEP = re.compile(rb"FILE_NAME\('([^']*)','[0-9T:\-]+'")


def _normalizar(archivos: dict[str, bytes]) -> dict[str, bytes]:
    """STEP headers carry the export time; everything else must be equal."""
    return {n: _RE_FECHA_STEP.sub(rb"FILE_NAME('\1','<fecha>'", d) if n == protocolo.RESULTADO else d
            for n, d in archivos.items()}


# Warnings that libraries print while being IMPORTED (e.g. joblib: «Permission
# denied. joblib will operate in serial mode», refused by Landlock). Cold, they
# go to the job's stderr when the script imports build123d; warm, the import
# happened once in the template (confined the same way, so the library ends in
# the same state) and the line went to the template's log. Only these lines may
# differ (ADR 0037).
_RE_AVISO_IMPORTACION = re.compile(
    r"^/usr/local/lib/python3\.12/site-packages/[^\n]*Warning: [^\n]*\n  warnings\.warn\([^\n]*\n", re.M
)


def _sin_avisos_de_importacion(respuesta: dict) -> dict:
    return {**respuesta, "stderr": _RE_AVISO_IMPORTACION.sub("", respuesta["stderr"])}


def _stl_cubo() -> bytes:
    import trimesh

    return trimesh.creation.box(extents=(10, 10, 10)).export(file_type="stl")


CASOS_PARIDAD = {
    "caja_menos_cilindro": ("from build123d import *\nresultado = Box(20, 20, 10) - Cylinder(4, 10)\n", None, False),
    "solidos_con_nombre": (
        "from build123d import *\nresultado = {'base': Box(10, 10, 2), 'poste': Pos(0, 0, 6) * Cylinder(1, 8)}\n",
        None, False,
    ),
    "error_con_linea": ("from build123d import *\nx = 1\ny = x / 0\n", None, False),
    "sin_resultado": ("x = 1\n", None, False),
    "salida_del_sistema": ("import sys\nprint('a stdout')\nsys.stderr.write('a stderr\\n')\nsys.exit(3)\n", None, False),
    "params_y_construir": (
        "from build123d import *\nPARAMETROS = {'lado': {'valor': 5}}\n"
        "def construir(p):\n    return Box(p['lado'], 2, 2)\n",
        {"PARAMS": {"lado": 7}}, False,
    ),
    "perfil_fdm": ("from build123d import *\nresultado = Box(10, 10, 5) - Cylinder(agujero(3) / 2, 5)\n", None, False),
    "editar_malla": ("from build123d import *\nresultado = restar(referencia(), Pos(5, 5, 5) * Box(4, 4, 4))\n",
                     None, True),
    "engranaje_recto": ("@ejemplos/engranaje_recto.py", None, False),
    "caja_tapa_encaje": ("@ejemplos/caja_tapa_encaje.py", None, False),
    "union_clip": ("@ejemplos/union_clip.py", None, False),
}


def _codigo(caso: str) -> tuple[str, dict | None, bytes | None]:
    codigo, variables, malla = CASOS_PARIDAD[caso]
    if codigo.startswith("@ejemplos/"):
        codigo = (EJEMPLOS / codigo.split("/", 1)[1]).read_text()
    return codigo, variables, (_stl_cubo() if malla else None)


@hay_sandbox
@pytest.mark.parametrize("caso", sorted(CASOS_PARIDAD))
def test_resultados_iguales_en_frio_y_en_caliente(caso):
    codigo, variables, referencia = _codigo(caso)
    caliente, archivos_c, _ = _correr(codigo, 60, variables, referencia)
    frio, archivos_f, _ = _correr(codigo, 60, variables, referencia, frio=True)
    assert caliente.pop("modo") == "caliente" and frio.pop("modo") == "frio"
    assert _RE_AVISO_IMPORTACION.sub("", caliente["stderr"]) == caliente["stderr"]  # nothing to strip warm
    assert caliente == _sin_avisos_de_importacion(frio)
    assert _normalizar(archivos_c) == _normalizar(archivos_f)
    if caso in ("error_con_linea", "sin_resultado", "salida_del_sistema"):
        assert caliente["codigo_salida"] != 0
        if caso == "error_con_linea":
            error = scripts_runner._extraer_error(caliente["stderr"])
            assert error.linea == 3 and error.codigo_linea == "y = x / 0", error
        if caso == "salida_del_sistema":
            assert caliente["codigo_salida"] == 3 and "a stderr" in caliente["stderr"]
    else:
        assert caliente["codigo_salida"] == 0, caliente
        assert archivos_c, caso


@hay_sandbox
def test_latencia_frio_y_caliente_se_mide(capsys):
    """Median wall time per job, cold vs warm, for a trivial box and 3 real
    examples; printed for the phase report."""
    casos = {"trivial": (CAJA, None, None)}
    for nombre in ("engranaje_recto", "caja_tapa_encaje", "union_clip"):
        casos[nombre] = _codigo(nombre)
    filas = []
    for nombre, (codigo, variables, referencia) in casos.items():
        medidas = {}
        for frio in (False, True):
            tiempos = []
            for _ in range(3):
                respuesta, _, segundos = _correr(codigo, 60, variables, referencia, frio=frio)
                assert respuesta["codigo_salida"] == 0, respuesta
                tiempos.append(segundos)
            medidas["frio" if frio else "caliente"] = statistics.median(tiempos)
        filas.append((nombre, medidas["frio"], medidas["caliente"]))
    with capsys.disabled():
        print("\n[latencia sandbox] caso | frio s | caliente s")
        for nombre, frio_s, caliente_s in filas:
            print(f"[latencia sandbox] {nombre} | {frio_s:.3f} | {caliente_s:.3f}")
    trivial = filas[0]
    assert trivial[2] < trivial[1], filas


SALIDAS_DEL_INTERPRETE = {
    "hilo_y_atexit": (
        "import atexit, sys, threading, time\n"
        "atexit.register(lambda: sys.stderr.write('ATEXIT\\n'))\n"
        "def tarde():\n    time.sleep(0.3)\n    sys.stderr.write('HILO\\n')\n"
        "threading.Thread(target=tarde).start()\n"
        "from build123d import *\nresultado = Box(1, 1, 1)\n"
    ),
    "exit_con_texto": "import sys\nsys.exit('adios')\n",
    "exit_none": "raise SystemExit\n",
    "interrupcion": "raise KeyboardInterrupt\n",
}


@hay_sandbox
@pytest.mark.parametrize("caso", sorted(SALIDAS_DEL_INTERPRETE))
def test_salida_del_interprete_igual_en_frio_y_en_caliente(caso):
    """Warm children skip only the module teardown at exit: non-daemon
    threads, atexit callbacks, SystemExit and Ctrl-C behave as in a fresh
    interpreter."""
    codigo = SALIDAS_DEL_INTERPRETE[caso]
    caliente, archivos_c, _ = _correr(codigo)
    frio, archivos_f, _ = _correr(codigo, frio=True)
    assert caliente.pop("modo") == "caliente" and frio.pop("modo") == "frio"
    frio = _sin_avisos_de_importacion(frio)
    assert caliente["codigo_salida"] == frio["codigo_salida"], (caliente, frio)
    assert _normalizar(archivos_c) == _normalizar(archivos_f)
    if caso == "interrupcion":
        # same status (killed by SIGINT) and same last line; the traceback's
        # outer frames name the template's module instead of bootstrap's top level
        assert caliente["codigo_salida"] == -2
        assert caliente["stderr"].strip().splitlines()[-1] == frio["stderr"].strip().splitlines()[-1] == "KeyboardInterrupt"
    else:
        assert caliente == frio
    if caso == "hilo_y_atexit":
        assert caliente["codigo_salida"] == 0 and caliente["stderr"].endswith("HILO\nATEXIT\n"), caliente
    if caso == "exit_con_texto":
        assert caliente["codigo_salida"] == 1 and caliente["stderr"] == "adios\n", caliente
