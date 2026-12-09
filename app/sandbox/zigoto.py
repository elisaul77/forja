"""Warm sandbox template ("zigoto", ADR 0037): imports the geometry stack once
and forks one child per job, so a job no longer pays ~2 s of
``import build123d`` in a fresh interpreter.

Two halves live here:

- **the template** (``python -P -m sandbox.zigoto``, started by the executor
  with ``posix_spawn``: own session, minimal environment, BLAS/OMP at one
  thread, empty signal mask). It marks itself non-dumpable, sets
  ``oom_score_adj`` 900 (the kernel ranks victims by
  ``rss + oom_score_adj * limit / 1000``, so a job process dies before the
  template only if it holds more than ~200 MB RSS; a job holding memory
  outside its RSS, e.g. in memfds, can get the template OOM-killed, and the
  executor then runs the next job cold and rebuilds it; the executor, at 0,
  goes last), ``umask 077``, confines itself with Landlock to writing only
  beneath ``/tmp``, ``staging/trabajos`` and ``/proc`` (so the imports see
  the same refusals a cold child sees, and nothing it does could write
  elsewhere; ``/proc`` so a child can still raise its own
  ``oom_score_adj`` before its own, stricter layer),
  imports the stack, and then checks it is still **one thread** and holds
  **no writable shared mapping** (a job could write through one into the
  template and the next job). If either check fails it says so and exits:
  the executor then runs jobs cold (fail closed). It never executes user
  code and reads nothing but its control socket.

- **the handle** (`Plantilla`, used by the executor). Per job the executor
  passes two pipe ends (the child's stdin, which will carry the job path,
  and its stderr) over a private ``SOCK_SEQPACKET`` socketpair (fd 3 in the
  template; no path, no abstract name, unreachable from a job). The
  template re-checks it is single-threaded, forks an intermediate that
  forks the job child and exits at once, so the child is reparented to the
  executor (PID 1) and reaped by its reaper like a cold child. The child:

  1. ``setsid()`` (own session and process group, the one the watchdog
     kills), then fds 0/1/2 = job stdin pipe, ``/dev/null``, stderr pipe;
  2. reports its pid to the template and closes EVERY other descriptor
     (the control socket included), so it cannot talk to the template;
  3. empty signal mask; environment = ``bootstrap.entorno_minimo(home)``;
     ``tempfile`` cache reset; numpy's global generator reseeded
     (``random`` is reseeded by Python's own at-fork hook);
  4. runs ``bootstrap.main`` -- the very same code a cold child runs:
     non-dumpable, job path from stdin, umask, rlimits, ``oom_score_adj``
     1000, environment, ``chdir`` HOME, Landlock (stacked on the
     template's, so only its ``salida/`` and HOME stay writable), script.

  The job path reaches the child only after the executor registered its
  pid in the set of live jobs (watchdog, sweep), exactly like the cold
  path; a child whose registration failed reads EOF and exits.

What a job can NOT reach: the template's memory (copy-on-write; ptrace is
refused by Landlock and non-dumpability; no writable shared mapping exists,
checked), its sockets (closed), its signals (Landlock ABI >= 6 scoping; on
older kernels a job could kill or stop it: the executor notices, runs the
job cold and builds a new template). What jobs share that fresh
interpreters did not: the template's address-space layout (ASLR) and
Python's hash secret.
"""
from __future__ import annotations

import json
import os
import re
import select
import signal
import socket
import sys
import time
from pathlib import Path

# The handle side (executor) imports only light modules; the template side
# imports bootstrap/protocolo too (also light) and the stack in `_calentar`.
from sandbox import bootstrap, protocolo

FD_CONTROL = 3
OOM_PLANTILLA = 900
HOME_PLANTILLA = "/tmp/forja-plantilla"
PREFIJO_HOME_TRABAJO = "/tmp/forja-trabajo-"
MAX_TRABAJOS_PLANTILLA = 1000  # then a fresh one is built in the background and replaces it
MAX_CRECIMIENTO_RSS_KB = 64 * 1024
MAX_MENSAJE = 4096
# What a job imports anyway (bootstrap's own helpers, the export path, the
# mesh editing path): the heavy part of a cold job.
MODULOS = ("build123d", "perfil_fdm", "fdm_ops", "malla_script", "trimesh", "solids", "kernel.b123d_kernel")


class PlantillaNoValida(Exception):
    """The template cannot be used; the job must run cold."""


# --- shared helpers ----------------------------------------------------------------


def _leer_estado(pid: int) -> str:
    return Path(f"/proc/{pid}/status").read_text()


def _campo(estado: str, nombre: str) -> int | None:
    m = re.search(rf"^{nombre}:\s+(\d+)", estado, re.M)
    return int(m.group(1)) if m else None


def mapeos_compartidos_escribibles(mapas: str) -> list[str]:
    """Lines of a ``/proc/<pid>/maps`` text that are shared AND writable: a
    forked job could write through them into the template (and the next job)."""
    salida = []
    for linea in mapas.splitlines():
        campos = linea.split()
        if len(campos) >= 2 and len(campos[1]) == 4 and campos[1][1] == "w" and campos[1][3] == "s":
            salida.append(linea.strip())
    return salida


# --- the template process ------------------------------------------------------------


def _enviar(ctl: socket.socket, mensaje: dict) -> None:
    ctl.send(json.dumps(mensaje).encode())


def _hilos_propios() -> int:
    return len(os.listdir("/proc/self/task"))


def _preparar_plantilla() -> None:
    bootstrap.no_volcable()
    os.umask(0o077)
    try:
        bootstrap.subir_oom_score_adj(OOM_PLANTILLA)
    except OSError as exc:
        print(f"[plantilla] aviso: oom_score_adj no aplicado: {exc}", file=sys.stderr, flush=True)
    # /proc: a forked child must still write its own oom_score_adj before it
    # confines itself (bootstrap.aplicar_limites), as a cold child does; its
    # own Landlock layer then takes that away again.
    escribibles = [r for r in ("/tmp", str(protocolo.TRABAJOS_DIR), "/proc") if os.path.isdir(r)]
    bootstrap.confinar(escribibles, [os.devnull])


def _calentar() -> None:
    import importlib

    for nombre in MODULOS:
        importlib.import_module(nombre)


def _recibir_orden(ctl: socket.socket) -> tuple[str, int, int] | None:
    """One fork order: (home, fd_entrada, fd_error); None on EOF. Invalid
    orders close what came with them and raise."""
    mensaje, fds, _flags, _dir = socket.recv_fds(ctl, MAX_MENSAJE, 4)
    if not mensaje and not fds:
        return None
    try:
        if len(fds) != 2:
            raise ValueError(f"orden con {len(fds)} descriptores")
        home = json.loads(mensaje)["home"]
        if (not isinstance(home, str) or not home.startswith(PREFIJO_HOME_TRABAJO)
                or "/" in home[len(PREFIJO_HOME_TRABAJO):] or not os.path.isdir(home)):
            raise ValueError("home invalido")
    except (ValueError, KeyError, TypeError):
        for fd in fds:
            os.close(fd)
        raise
    return home, fds[0], fds[1]


def _bifurcar(ctl: socket.socket, home: str, fd_entrada: int, fd_error: int):
    """Fork the job child through a short-lived intermediate. Returns the
    child's work in the child (it must unwind to the module's top level and
    never come back to the loop), None in the template."""
    aviso_lectura, aviso_escritura = os.pipe()
    sys.stdout.flush()
    sys.stderr.flush()
    intermedio = os.fork()
    if intermedio == 0:
        try:
            hijo = os.fork()
        except BaseException:  # noqa: BLE001 - the intermediate never returns
            os._exit(1)
        if hijo == 0:
            os.close(aviso_lectura)
            return (home, fd_entrada, fd_error, aviso_escritura, ctl)
        os._exit(0)
    os.close(aviso_escritura)
    os.close(fd_entrada)
    os.close(fd_error)
    try:
        os.waitpid(intermedio, 0)
        listo, _, _ = select.select([aviso_lectura], [], [], 10)
        datos = os.read(aviso_lectura, 32) if listo else b""
        pid = int(datos.decode("ascii")) if datos.strip() else 0
        if pid <= 1:
            raise ValueError("el hijo no informo su pid")
        _enviar(ctl, {"pid": pid})
    except (OSError, ValueError) as exc:
        _enviar(ctl, {"error": f"fork fallido: {exc}"})
    finally:
        os.close(aviso_lectura)
    return None


def _bucle(ctl: socket.socket):
    while True:
        try:
            orden = _recibir_orden(ctl)
        except (ValueError, KeyError, TypeError) as exc:
            _enviar(ctl, {"error": f"orden invalida: {exc}"})
            continue
        if orden is None:
            return None
        hilos = _hilos_propios()
        if hilos != 1:
            for fd in orden[1:]:
                os.close(fd)
            _enviar(ctl, {"error": f"plantilla con {hilos} hilos"})
            return None
        hijo = _bifurcar(ctl, *orden)
        if hijo is not None:
            return hijo


def main_plantilla():
    """Template entry point. Returns None in the template (it exits) and the
    child's work tuple in a forked job child."""
    ctl = socket.socket(fileno=FD_CONTROL)
    try:
        _preparar_plantilla()
        inicio = time.monotonic()
        _calentar()
        segundos = time.monotonic() - inicio
        hilos = _hilos_propios()
        compartidos = mapeos_compartidos_escribibles(Path("/proc/self/maps").read_text())
    except Exception as exc:  # noqa: BLE001 - reported to the executor, then exit
        _enviar(ctl, {"listo": False, "motivo": f"{type(exc).__name__}: {exc}"})
        raise
    if hilos != 1 or compartidos:
        _enviar(ctl, {"listo": False, "motivo": f"hilos={hilos} compartidos={compartidos[:3]}"})
        return None
    rss = _campo(_leer_estado(os.getpid()), "VmRSS") or 0
    _enviar(ctl, {"listo": True, "hilos": hilos, "rss_kb": rss, "segundos": round(segundos, 3)})
    return _bucle(ctl)


def preparar_hijo(home: str, fd_entrada: int, fd_error: int, fd_aviso: int, ctl: socket.socket) -> None:
    """In the forked job child, before `bootstrap.main`: the state a cold
    child gets from ``posix_spawn`` (own session, fds 0/1/2 only, empty
    signal mask, minimal environment) plus per-process caches reset."""
    os.setsid()
    nulo = os.open(os.devnull, os.O_WRONLY)
    os.dup2(fd_entrada, 0)
    os.dup2(nulo, 1)
    os.dup2(fd_error, 2)
    os.write(fd_aviso, str(os.getpid()).encode())
    ctl.detach()  # the Python object must not close a reused fd number later
    os.closerange(3, 1 << 20)
    signal.pthread_sigmask(signal.SIG_SETMASK, [])
    os.environ.clear()
    os.environ.update(bootstrap.entorno_minimo(home))
    import tempfile

    tempfile.tempdir = None
    numpy = sys.modules.get("numpy.random")
    if numpy is not None:
        numpy.seed()


def _codigo_system_exit(exc: SystemExit) -> int:
    """The exit status the interpreter gives an uncaught ``SystemExit``."""
    codigo = exc.code
    if codigo is None:
        return 0
    if isinstance(codigo, int):
        return codigo & 0xFF
    try:
        print(codigo, file=sys.stderr)
    except Exception:  # noqa: BLE001 - as the interpreter: nothing else to report it on
        pass
    return 1


def terminar_como_script(principal) -> None:
    """``sys.exit(principal())`` at a script's top level, then the part of
    interpreter shutdown a script can observe, in CPython's order (wait for
    non-daemon threads, ``atexit`` callbacks, flush stdio), then
    ``os._exit``. Skipped: tearing down the ~2600 modules inherited from the
    template (~0.9 s, measured), which only runs ``__del__`` of objects
    still alive at exit. Never returns."""
    import atexit
    import threading

    interrumpido = False
    try:
        codigo = _codigo_system_exit(SystemExit(principal()))
    except SystemExit as exc:
        codigo = _codigo_system_exit(exc)
    except BaseException as exc:  # noqa: BLE001 - printed like an uncaught exception
        interrumpido = isinstance(exc, KeyboardInterrupt)
        sys.excepthook(type(exc), exc, exc.__traceback__)
        codigo = 1
    try:
        threading._shutdown()
    except BaseException as exc:  # noqa: BLE001
        sys.excepthook(type(exc), exc, exc.__traceback__)
    atexit._run_exitfuncs()
    for flujo in (sys.stdout, sys.stderr):
        try:
            if flujo is not None:
                flujo.flush()
        except Exception:  # noqa: BLE001 - CPython exits 120 when flushing fails
            codigo = 120
    if interrumpido:  # CPython re-raises an unhandled Ctrl-C as the signal itself
        signal.signal(signal.SIGINT, signal.SIG_DFL)
        os.kill(os.getpid(), signal.SIGINT)
    os._exit(codigo)


# --- the executor's handle ---------------------------------------------------------------


class Plantilla:
    """Executor side of one template process."""

    def __init__(self, entorno: dict[str, str] | None = None):
        self.entorno = entorno if entorno is not None else bootstrap.entorno_minimo(HOME_PLANTILLA)
        self.pid = 0
        self.hilos = 0
        self.rss_inicial_kb = 0
        self.trabajos = 0
        self._ctl: socket.socket | None = None
        self._pidfd: int | None = None

    def lanzar(self) -> int:
        """Start the template process (returns at once; see `esperar_lista`).
        The caller registers ``pid`` (= its process group) as protected."""
        propio, suyo = socket.socketpair(socket.AF_UNIX, socket.SOCK_SEQPACKET)
        try:
            acciones = [
                (os.POSIX_SPAWN_OPEN, 0, os.devnull, os.O_RDONLY, 0),
                (os.POSIX_SPAWN_OPEN, 1, os.devnull, os.O_WRONLY, 0),
                (os.POSIX_SPAWN_DUP2, suyo.fileno(), FD_CONTROL),
            ]
            self.pid = os.posix_spawn(
                sys.executable, [sys.executable, "-P", "-m", "sandbox.zigoto"], self.entorno,
                file_actions=acciones, setsid=True, setsigmask=(),
            )
        except BaseException:
            propio.close()
            raise
        finally:
            suyo.close()
        self._ctl = propio
        try:
            self._pidfd = os.pidfd_open(self.pid)
        except OSError:
            self._pidfd = None  # already gone: motivo_no_sana says so
        return self.pid

    def _recibir(self, plazo: float) -> dict:
        if self._ctl is None:
            raise PlantillaNoValida("plantilla sin canal")
        self._ctl.settimeout(plazo)
        try:
            datos = self._ctl.recv(MAX_MENSAJE)
        except (OSError, TimeoutError) as exc:
            raise PlantillaNoValida(f"sin respuesta de la plantilla: {exc}") from exc
        if not datos:
            raise PlantillaNoValida("la plantilla cerro su canal")
        try:
            mensaje = json.loads(datos)
        except ValueError as exc:
            raise PlantillaNoValida("respuesta ilegible de la plantilla") from exc
        if not isinstance(mensaje, dict):
            raise PlantillaNoValida("respuesta ilegible de la plantilla")
        return mensaje

    def esperar_lista(self, plazo: float) -> None:
        mensaje = self._recibir(plazo)
        if mensaje.get("listo") is not True:
            raise PlantillaNoValida(f"plantilla no valida: {mensaje.get('motivo')}")
        estado = _leer_estado(self.pid)
        hilos = _campo(estado, "Threads")
        if hilos != 1 or mensaje.get("hilos") != 1:
            raise PlantillaNoValida(f"plantilla con {hilos} hilos")
        self.hilos = hilos
        self.rss_inicial_kb = _campo(estado, "VmRSS") or 0

    def motivo_no_sana(self) -> str | None:
        """Why this template must not fork a job (None = healthy)."""
        if not self.pid:
            return "plantilla sin arrancar"
        if self._pidfd is not None:
            listo, _, _ = select.select([self._pidfd], [], [], 0)
            if listo:
                return "plantilla muerta"
        try:
            estado = _leer_estado(self.pid)
        except OSError:
            return "plantilla muerta"
        if re.search(r"^State:\s+[ZXtT]", estado, re.M):
            return "plantilla detenida o muerta"
        hilos = _campo(estado, "Threads")
        if hilos != 1:
            return f"plantilla con {hilos} hilos"
        rss = _campo(estado, "VmRSS") or 0
        if rss > self.rss_inicial_kb + MAX_CRECIMIENTO_RSS_KB:
            return f"plantilla crecio en memoria ({rss} kB)"
        if self.trabajos >= 2 * MAX_TRABAJOS_PLANTILLA:  # recycling (at MAX) never happened
            return f"plantilla con {self.trabajos} trabajos"
        return None

    def bifurcar(self, home: str, fd_entrada: int, fd_error: int, plazo: float) -> int:
        """Fork a job child with these stdin/stderr pipe ends; its pid (its
        own process group). Any problem raises `PlantillaNoValida`."""
        motivo = self.motivo_no_sana()
        if motivo:
            raise PlantillaNoValida(motivo)
        try:
            socket.send_fds(self._ctl, [json.dumps({"home": home}).encode()], [fd_entrada, fd_error])
        except (OSError, AttributeError) as exc:
            raise PlantillaNoValida(f"no se pudo pedir el fork: {exc}") from exc
        mensaje = self._recibir(plazo)
        pid = mensaje.get("pid")
        if not isinstance(pid, int) or isinstance(pid, bool) or pid <= 1:
            raise PlantillaNoValida(f"fork rechazado: {mensaje.get('error')}")
        self.trabajos += 1
        try:
            texto = Path(f"/proc/{pid}/stat").read_text()
            pgrp = int(texto[texto.rfind(")") + 2:].split()[2])
        except (OSError, ValueError, IndexError) as exc:
            raise PlantillaNoValida(f"hijo {pid} ilegible: {exc}") from exc
        if pgrp != pid:
            raise PlantillaNoValida(f"hijo {pid} sin grupo propio")
        return pid

    def matar(self) -> None:
        """SIGKILL to the template's process group (template, intermediate,
        and a child that had not yet left it). Reaping is the caller's."""
        if self.pid:
            try:
                os.killpg(self.pid, signal.SIGKILL)
            except (ProcessLookupError, PermissionError):
                pass
        if self._ctl is not None:
            self._ctl.close()
            self._ctl = None
        if self._pidfd is not None:
            os.close(self._pidfd)
            self._pidfd = None


if __name__ == "__main__":
    trabajo = main_plantilla()
    if trabajo is None:
        sys.exit(0)
    # A forked job child: from here on it is `python -P bootstrap.py`
    # (whose top level is `sys.exit(main(sys.argv))`).
    preparar_hijo(*trabajo)
    del trabajo
    terminar_como_script(lambda: bootstrap.main(sys.argv))
