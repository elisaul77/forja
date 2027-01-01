"""ADR 0041 (fase P3): primer arranque, codigo de configuracion y restablecer.

Una instalacion sin clave (``auth.fuente_clave() is None``) ya no la genera sola
(ADR 0039 D-A). En su lugar:

- **Codigo de configuracion.** Al arrancar (``preparar_arranque``, desde el ciclo
  de vida de ``main.py``) Forja crea un codigo de un solo uso: 10 caracteres
  base32 de Crockford, mostrado ``ABCDE-FGHJK``. Al comparar se normaliza
  (mayusculas, sin espacios ni guiones, ``O``->``0``, ``I``/``L``->``1``). En
  disco (``<directorio del secreto>/configuracion.codigo``, 0600, escrito
  atomico) solo queda el sha256 del codigo normalizado; el codigo en claro vive
  en la memoria del proceso y en UNA linea de la salida de errores::

      [acceso] Forja sin configurar. Abre {base}/#configurar={CODIGO} (código {CODIGO}). Deja de valer al configurar.

  ``recordatorio_periodico`` la repite cada 15 min mientras siga sin configurar,
  pero solo con un codigo que haya generado este proceso: tras ``restablecer`` el
  codigo aparece unicamente en la terminal de quien lo pidio.
- **Reclamar** (``POST /acceso/configurar`` en ``app/acceso.py``):
  ``verificar_codigo`` compara primero (un codigo correcto nunca se limita),
  aplica el limitador de acceso y regenera el codigo tras 10 incorrectos, pero
  nunca antes de 15 min desde que se genero (``MIN_INTERVALO_REGENERACION_S``);
  ``configurar`` publica la clave con ``publicar``: un temporal 0400 en el mismo
  directorio y ``os.link``, asi que nunca pisa una clave y solo gana una
  configuracion. Nunca se escribe el archivo legado de ``documentos_data``.
- **Terminal:** ``python -m clave restablecer|codigo`` (ver ``main``).

El archivo del codigo existe si y solo si la instalacion esta sin configurar.
Este modulo nunca lee, registra ni imprime la clave.

La linea de configuracion y las del registro de acceso van por ``registro``: un
logger con su propio manejador hacia ``sys.stderr`` (nivel INFO, sin propagar),
porque uvicorn no configura el logger raiz y un ``log.info`` normal de
``forja.*`` nunca llega a ``docker logs``.
"""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import logging
import os
import re
import secrets
import sys
import tempfile
import threading
import time
from collections import deque
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from starlette.concurrency import run_in_threadpool

import auth
import sesiones
import vinculos
from mcp_server import client as cliente_mcp

NOMBRE_CODIGO = "configuracion.codigo"
ALFABETO = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"  # base32 de Crockford
LARGO_CODIGO = 10
MAX_FALLOS = 10
INTERVALO_RECORDATORIO_S: float = 15 * 60
MIN_INTERVALO_REGENERACION_S: float = 15 * 60
CONFIRMACION = "RESTABLECER"
ORIGEN_SESION = "configuracion"

_RE_PROPIA = re.compile(r"[A-Za-z0-9._~-]{20,128}")
_SEPARADORES = re.compile(r"[\s-]+")
_CONFUSAS = str.maketrans({"O": "0", "I": "1", "L": "1"})

TEXTO_LINEA = (
    "[acceso] Forja sin configurar. Abre {enlace} (código {codigo}). Deja de valer al configurar."
)
TEXTO_LINEA_SIN_CODIGO = (
    "[acceso] Forja sin configurar. Usa el código que mostró el comando de restablecer, "
    "o reinicia Forja para obtener uno nuevo."
)
TEXTO_YA_CONFIGURADA = "Forja ya está configurada."
TEXTO_SIN_TERMINAL = "Este comando necesita una terminal real (entrada y salida). No se ha cambiado nada."
TEXTO_ROOT = (
    "No lo ejecutes como root: usa «sh scripts/clave.sh», que lo corre con el usuario del servidor. "
    "No se ha cambiado nada."
)
TEXTO_CLAVE_FIJA = "La clave la fija FORJA_TOKEN; cámbiala en la configuración del contenedor."
TEXTO_USO = "Uso: python -m clave restablecer|codigo"


# ------------------------------------------------------------ registro visible

class _SalidaDeErrores(logging.StreamHandler):
    """Escribe en el ``sys.stderr`` de cada momento (como el ``lastResort`` de
    logging): llega a la salida del contenedor con uvicorn y a ``capsys`` en las
    pruebas."""

    @property  # type: ignore[override]
    def stream(self):
        return sys.stderr

    @stream.setter
    def stream(self, _valor) -> None:
        pass


def _registro_visible() -> logging.Logger:
    logger = logging.getLogger("forja.acceso.visible")
    if not any(getattr(h, "_forja_visible", False) for h in logger.handlers):
        manejador = _SalidaDeErrores()
        manejador._forja_visible = True  # type: ignore[attr-defined]
        manejador.setFormatter(logging.Formatter("%(message)s"))
        logger.addHandler(manejador)
    logger.setLevel(logging.INFO)
    logger.propagate = False
    return logger


registro = _registro_visible()


# ------------------------------------------------------------------ estado

@dataclass
class _Estado:
    codigo: str | None = None  # codigo normalizado que genero ESTE proceso
    fallos: int = 0
    huella: str | None = None  # huella del codigo vigente que conoce este proceso
    desde: float = 0.0  # ``_reloj()`` al generarlo o al verlo por primera vez


_estado = _Estado()
_reloj = time.monotonic  # las pruebas lo sustituyen
_lock = threading.RLock()


def reiniciar() -> None:
    """Pruebas: olvida el codigo de este proceso y la cuenta de fallos."""
    with _lock:
        _estado.codigo = None
        _estado.fallos = 0
        _estado.huella = None
        limite_rotacion.reiniciar()
        _estado.desde = 0.0


# ------------------------------------------------------------------ codigo

def ruta_codigo() -> Path:
    """Junto al secreto; se deriva en cada llamada de ``auth.SECRET_FILE``."""
    return auth.SECRET_FILE.parent / NOMBRE_CODIGO


def normalizar(codigo: str) -> str:
    return _SEPARADORES.sub("", codigo).upper().translate(_CONFUSAS)


def mostrar(codigo: str) -> str:
    return f"{codigo[:5]}-{codigo[5:]}"


def _huella(codigo_normalizado: str) -> str:
    return hashlib.sha256(codigo_normalizado.encode("utf-8", "surrogatepass")).hexdigest()


def _mismas(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode("utf-8", "surrogatepass"), b.encode("utf-8", "surrogatepass"))


def _escribir_atomico(ruta: Path, contenido: bytes, modo: int) -> None:
    ruta.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd, temporal = tempfile.mkstemp(prefix=".configuracion-", dir=ruta.parent)
    try:
        with os.fdopen(fd, "wb") as f:
            os.fchmod(f.fileno(), modo)
            f.write(contenido)
            f.flush()
            os.fsync(f.fileno())
        os.replace(temporal, ruta)
    except BaseException:
        Path(temporal).unlink(missing_ok=True)
        raise


def _leer_huella() -> str | None:
    try:
        return ruta_codigo().read_text(encoding="utf-8", errors="replace").strip() or None
    except FileNotFoundError:
        return None


def escribir_codigo_nuevo() -> str:
    """Genera un codigo, escribe SOLO su huella y devuelve el codigo normalizado."""
    codigo = "".join(secrets.choice(ALFABETO) for _ in range(LARGO_CODIGO))
    _escribir_atomico(ruta_codigo(), _huella(codigo).encode("ascii"), 0o600)
    return codigo


def base_publica() -> str:
    """``FORJA_PUBLIC_URL`` validada, con la misma regla que los enlaces del MCP."""
    return cliente_mcp._base_publica()


def url_mcp() -> str:
    return base_publica() + "/mcp"


def comando_registro(valor: str) -> str:
    return f'claude mcp add --transport http forja-http {url_mcp()} --header "X-Forja-Token: {valor}"'


def texto_codigo(codigo: str) -> str:
    return TEXTO_LINEA.format(enlace=f"{base_publica()}/#configurar={mostrar(codigo)}", codigo=mostrar(codigo))


def configurada() -> bool:
    return auth.fuente_clave() is not None


def _nuevo_codigo_del_servidor() -> str:
    with _lock:
        codigo = escribir_codigo_nuevo()
        _estado.codigo = codigo
        _estado.fallos = 0
        _estado.huella = _huella(codigo)
        _estado.desde = _reloj()
        registro.info(texto_codigo(codigo))
    return codigo


def _olvidar_codigo() -> None:
    """Ya configurada: fuera el codigo en memoria y el archivo (sin crear directorios)."""
    _estado.codigo = None
    _estado.fallos = 0
    _estado.huella = None
    try:
        ruta_codigo().unlink(missing_ok=True)
    except OSError as exc:
        registro.warning("[acceso] no se pudo borrar el código de configuración viejo (%s); "
                         "ya no vale porque Forja está configurada", type(exc).__name__)


def preparar_arranque() -> str | None:
    """Ciclo de vida: sin configurar, codigo nuevo (sustituye a cualquiera) y su
    linea; devuelve el codigo. Configurada: borra un codigo viejo y nada mas."""
    with _lock:
        if configurada():
            _olvidar_codigo()
            return None
        return _nuevo_codigo_del_servidor()


def recordar() -> None:
    """Recordatorio periodico, solo mientras siga sin configurar."""
    with _lock:
        if configurada():
            _olvidar_codigo()
            return
        guardada = _leer_huella()
        if guardada is None:
            _nuevo_codigo_del_servidor()
        elif _estado.codigo is not None and _mismas(_huella(_estado.codigo), guardada):
            registro.info(texto_codigo(_estado.codigo))
        else:
            registro.info(TEXTO_LINEA_SIN_CODIGO)


async def recordatorio_periodico() -> None:
    while True:
        await asyncio.sleep(INTERVALO_RECORDATORIO_S)
        try:
            await run_in_threadpool(recordar)
        except Exception:  # noqa: BLE001 - registrado; el bucle sigue
            registro.exception("[acceso] fallo el recordatorio de configuración; se reintenta en el próximo ciclo")


# ------------------------------------------------------------------ reclamar

@dataclass(frozen=True)
class Intento:
    resultado: str  # "ok" | "incorrecto" | "espera" | "configurada"
    espera: int | None = None


def verificar_codigo(candidato: str, ip: str) -> Intento:
    """Compara PRIMERO (sobre huellas): un codigo correcto nunca se limita. Uno
    incorrecto con el cubo vacio da ``espera`` sin evaluarse ni contar; si no,
    cuenta solo si gasta una ficha del limitador (un valor repetido no). Se
    regenera en un fallo que cuenta cuando ya van ``MAX_FALLOS`` Y han pasado
    ``MIN_INTERVALO_REGENERACION_S`` desde que se genero el codigo: antes del
    plazo la cuenta sigue subiendo sin regenerar, y el primer fallo que cuenta
    tras el plazo regenera (una vez; la cuenta vuelve a 0). Asi un codigo vale
    al menos 15 min aunque lleguen fallos de muchas IP. Un codigo que este
    proceso no genero (``python -m clave``) empieza su plazo y su cuenta cuando
    se ve por primera vez. Sin archivo de codigo (borrado a mano con Forja en
    marcha) se genera y anuncia uno nuevo y el intento no vale."""
    normalizado = normalizar(candidato)
    with _lock:
        if configurada():
            return Intento("configurada")
        guardada = _leer_huella()
        if guardada is None:
            _nuevo_codigo_del_servidor()
            return Intento("incorrecto")
        if _mismas(_huella(normalizado), guardada):
            return Intento("ok")
        if _estado.huella is None or not _mismas(_estado.huella, guardada):
            _estado.huella = guardada
            _estado.desde = _reloj()
            _estado.fallos = 0
        espera = auth.limitador_acceso.espera(ip)
        if espera is not None:
            return Intento("espera", espera)
        if auth.limitador_acceso.fallo(ip, normalizado):
            _estado.fallos += 1
            if (_estado.fallos >= MAX_FALLOS
                    and _reloj() - _estado.desde >= MIN_INTERVALO_REGENERACION_S):
                _nuevo_codigo_del_servidor()
        return Intento("incorrecto")


def validar_propia(valor: object) -> bool:
    """Clave escrita por la persona: 20-128 de ``A-Z a-z 0-9 . _ ~ -``."""
    return isinstance(valor, str) and _RE_PROPIA.fullmatch(valor) is not None


def _escribir_temporal(valor: str) -> Path:
    """Escribe ``valor`` en un temporal 0400 junto a ``auth.SECRET_FILE`` (mismo
    directorio, ``fsync``) y devuelve su ruta; quien llama debe borrarlo. Crea el
    directorio (0700) si falta."""
    destino = auth.SECRET_FILE
    destino.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd, temporal = tempfile.mkstemp(prefix=".forja_token-", dir=destino.parent)
    try:
        with os.fdopen(fd, "wb") as f:
            os.fchmod(f.fileno(), 0o400)
            f.write(valor.encode("ascii"))
            f.flush()
            os.fsync(f.fileno())
    except BaseException:
        Path(temporal).unlink(missing_ok=True)
        raise
    return Path(temporal)


def publicar(valor: str) -> None:
    """Publica ``valor`` en ``auth.SECRET_FILE`` sin pisar nunca una clave:
    temporal 0400 (``_escribir_temporal``) y ``os.link``, que falla con
    ``FileExistsError`` si ya hay una. El nombre final nunca se ve vacio ni a
    medias. Nunca escribe el archivo legado. Crea el directorio (0700) si falta."""
    temporal = _escribir_temporal(valor)
    try:
        os.link(temporal, auth.SECRET_FILE)
    finally:
        temporal.unlink(missing_ok=True)


# ------------------------------------------------------------------ rotacion (ADR 0042)

ROTACIONES_POR_SESION = 5
ROTACIONES_GLOBAL = 10
VENTANA_ROTACION_S = 3600
MAX_SESIONES_LIMITADAS = 64


class ErrorRotacion(Exception):
    """Base de los fallos de ``rotar``; nunca lleva la clave en su texto."""


class ClaveFija(ErrorRotacion):
    """``FORJA_TOKEN`` fija la clave: no se rota desde el visor."""


class SinConfigurar(ErrorRotacion):
    """No hay clave que rotar."""


class DemasiadasRotaciones(ErrorRotacion):
    def __init__(self, espera: int) -> None:
        super().__init__("demasiadas rotaciones")
        self.espera = espera


class ErrorDeEscritura(ErrorRotacion):
    """No se pudo guardar la clave nueva; la anterior sigue valiendo."""


class _LimiteRotacion:
    """Ventana deslizante en memoria: por id de sesion y global (no por IP)."""

    def __init__(self) -> None:
        self.por_sesion: dict[str, deque[float]] = {}
        self.global_: deque[float] = deque()

    @staticmethod
    def _podar(cola: deque[float], ahora: float) -> None:
        while cola and ahora - cola[0] >= VENTANA_ROTACION_S:
            cola.popleft()

    def espera(self, sesion_id: str) -> int | None:
        ahora = _reloj()
        self._podar(self.global_, ahora)
        cola = self.por_sesion.get(sesion_id)
        if cola is not None:
            self._podar(cola, ahora)
        esperas = []
        if len(self.global_) >= ROTACIONES_GLOBAL:
            esperas.append(self.global_[0] + VENTANA_ROTACION_S - ahora)
        if cola is not None and len(cola) >= ROTACIONES_POR_SESION:
            esperas.append(cola[0] + VENTANA_ROTACION_S - ahora)
        if not esperas:
            return None
        return max(1, int(max(esperas)) + 1)

    def cobrar(self, sesion_id: str) -> None:
        ahora = _reloj()
        self.global_.append(ahora)
        if sesion_id not in self.por_sesion and len(self.por_sesion) >= MAX_SESIONES_LIMITADAS:
            for k in [k for k, c in self.por_sesion.items() if not c or ahora - c[-1] >= VENTANA_ROTACION_S]:
                del self.por_sesion[k]
            if len(self.por_sesion) >= MAX_SESIONES_LIMITADAS:  # el tope global acota el resto
                del self.por_sesion[min(self.por_sesion, key=lambda k: self.por_sesion[k][-1])]
        self.por_sesion.setdefault(sesion_id, deque()).append(ahora)

    def reiniciar(self) -> None:
        self.por_sesion.clear()
        self.global_.clear()


limite_rotacion = _LimiteRotacion()


def comando_quitar() -> str:
    return "claude mcp remove forja-http"


def rotar(solicitante_id: str) -> str:
    """Sustituye la clave por una nueva y la devuelve. Serializada con ``_lock``;
    ``os.replace`` en el mismo directorio: ninguna lectura ve la clave vacia o a
    medias y la anterior deja de valer al volver. Si falla la escritura, la clave
    anterior sigue intacta. Solo una rotacion ejecutada cobra el limitador. Nunca
    registra ni pone la clave en un mensaje de error."""
    with _lock:
        fuente = auth.fuente_clave()
        if fuente == "entorno":
            raise ClaveFija("clave fija")
        if fuente is None:
            raise SinConfigurar("sin configurar")
        espera = limite_rotacion.espera(solicitante_id)
        if espera is not None:
            raise DemasiadasRotaciones(espera)
        valor = secrets.token_urlsafe(32)
        temporal: Path | None = None
        try:
            temporal = _escribir_temporal(valor)
            os.replace(temporal, auth.SECRET_FILE)
            temporal = None
        except OSError as exc:
            raise ErrorDeEscritura(type(exc).__name__) from None
        finally:
            if temporal is not None:
                temporal.unlink(missing_ok=True)
        if fuente == "legado":
            try:
                auth.TOKEN_FILE.unlink(missing_ok=True)
            except OSError as exc:
                registro.warning("[acceso] no se pudo borrar el archivo de clave legado (%s)", type(exc).__name__)
        limite_rotacion.cobrar(solicitante_id)
        return valor


def configurar(valor: str, nombre: str) -> tuple[str, dict[str, Any]] | None:
    """Publica la clave y abre la sesion ``configuracion``; None si otra
    configuracion gano antes (409). Si la sesion no se puede crear, la clave se
    retira y el codigo sigue valiendo: nunca queda una clave que nadie vio."""
    with _lock:
        if configurada():
            return None
        try:
            publicar(valor)
        except FileExistsError:
            return None
        try:
            hecho = sesiones.almacen().crear(nombre, ORIGEN_SESION)
        except BaseException:
            try:
                auth.SECRET_FILE.unlink(missing_ok=True)
            except OSError as exc:
                registro.error("[acceso] no se pudo retirar la clave tras fallar la sesión (%s)", type(exc).__name__)
            raise
        _olvidar_codigo()
        return hecho


# ------------------------------------------------------------------ terminal

def _terminal() -> bool:
    return os.isatty(0) and os.isatty(1)


def _negar(texto: str) -> int:
    print(texto, file=sys.stderr, flush=True)
    return 1


def _a_la_terminal(texto: str) -> None:
    sys.stdout.write(texto + "\n")
    sys.stdout.flush()


def _restablecer() -> int:
    if not _terminal():
        return _negar(TEXTO_SIN_TERMINAL)
    if os.geteuid() == 0:
        return _negar(TEXTO_ROOT)
    if os.environ.get("FORJA_TOKEN"):
        return _negar(TEXTO_CLAVE_FIJA + " No se ha cambiado nada.")
    _a_la_terminal("Esto borra la clave del agente y cierra la sesión de todos los navegadores. "
                   "Después configurarás Forja de nuevo y volverás a registrar el agente.")
    sys.stdout.write(f"Escribe {CONFIRMACION} para continuar: ")
    sys.stdout.flush()
    respuesta = sys.stdin.readline()
    if respuesta.rstrip("\r\n") != CONFIRMACION:
        return _negar("Confirmación incorrecta. No se ha cambiado nada.")
    for ruta in (auth.SECRET_FILE, auth.TOKEN_FILE, sesiones.ruta_por_defecto()):
        ruta.unlink(missing_ok=True)
    vinculos.olvidar()
    codigo = escribir_codigo_nuevo()
    _a_la_terminal("Clave y sesiones borradas.")
    _a_la_terminal(texto_codigo(codigo))
    return 0


def _codigo() -> int:
    if configurada():
        print(TEXTO_YA_CONFIGURADA, flush=True)
        return 0
    if not _terminal():
        return _negar(TEXTO_SIN_TERMINAL)
    if os.geteuid() == 0:
        return _negar(TEXTO_ROOT)
    _a_la_terminal(texto_codigo(escribir_codigo_nuevo()))
    return 0


def main(argv: list[str] | None = None) -> int:
    """``restablecer``: borra la clave, el archivo legado y las sesiones y muestra
    un codigo nuevo solo en esta terminal. Se niega sin terminal real en la
    entrada y la salida, como root, con ``FORJA_TOKEN`` fijado o sin escribir
    exactamente ``RESTABLECER``. Nunca lee ni imprime la clave.
    ``codigo``: sin configurar, un codigo nuevo en esta terminal (mismas
    comprobaciones de terminal y root); configurada, lo dice y sale con 0."""
    args = sys.argv[1:] if argv is None else argv
    if args == ["restablecer"]:
        return _restablecer()
    if args == ["codigo"]:
        return _codigo()
    print(TEXTO_USO, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
