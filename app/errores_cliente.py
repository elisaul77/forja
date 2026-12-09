"""E3 (ADR 0031): registro de errores del navegador en el log del servidor.

``POST /cliente/errores`` NO exige token (ADR-0005 lo exige a toda escritura;
ADR 0031 documenta esta excepcion): solo escribe una linea en el logger
``forja.cliente``, con cuerpo acotado, esquema cerrado, cubos de ritmo por IP
y global, dedup y saneado/redaccion de todo lo que entra. No registra
cabeceras, cookies, cadena de consulta ni la IP (solo un prefijo de hash).
"""
from __future__ import annotations

import hashlib
import json
import logging
import math
import os
import re
import threading
import time
from collections import OrderedDict
from typing import Literal
from urllib.parse import unquote, urlparse

from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, ValidationError

import auth
import origen

router = APIRouter()
log = logging.getLogger("forja.cliente")

LIMITE_CUERPO = 4096
LIMITE_MENSAJE = 300
LIMITE_PILA = 1500
POR_IP_MINUTO = 10
GLOBAL_MINUTO = 60
MAX_IPS = 256
MAX_CLAVES_DEDUP = 128
VENTANA_S = 60.0
_REDACTADO = "[redactado]"
_MAXLINEA = 10_000_000

_reloj = time.monotonic  # inyectable en tests


class Reporte(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tipo: Literal["error", "promesa", "recurso"]
    mensaje: str = Field(max_length=LIMITE_MENSAJE)
    origen: str | None = Field(default=None, max_length=200)
    linea: int | None = Field(default=None, ge=0, le=_MAXLINEA)
    columna: int | None = Field(default=None, ge=0, le=_MAXLINEA)
    pila: str | None = Field(default=None, max_length=LIMITE_PILA)
    pagina: str | None = Field(default=None, max_length=120)
    panel: str | None = Field(default=None, max_length=32)


class _Cubo:
    """Cubo de fichas: ``capacidad`` fichas, se rellena a ``capacidad`` por minuto."""

    def __init__(self, capacidad: int, ahora: float) -> None:
        self.capacidad = float(capacidad)
        self.tokens = float(capacidad)
        self.tasa = capacidad / VENTANA_S
        self.ultimo = ahora

    def tomar(self, ahora: float) -> bool:
        self.tokens = min(self.capacidad, self.tokens + max(0.0, ahora - self.ultimo) * self.tasa)
        self.ultimo = ahora
        if self.tokens >= 1.0:
            self.tokens -= 1.0
            return True
        return False

    def espera(self) -> int:
        return max(1, math.ceil((1.0 - self.tokens) / self.tasa))


_lock = threading.Lock()
_cubos_ip: OrderedDict[str, _Cubo] = OrderedDict()
_global = _Cubo(GLOBAL_MINUTO, _reloj())
_vistos: OrderedDict[tuple, list] = OrderedDict()  # clave -> [primera_vez, suprimidos]
_descartados = 0
_ultimo_resumen: float | None = None


def reiniciar() -> None:
    """Vacia todo el estado en memoria (tests)."""
    global _global, _descartados, _ultimo_resumen
    with _lock:
        _cubos_ip.clear()
        _vistos.clear()
        _global = _Cubo(GLOBAL_MINUTO, _reloj())
        _descartados = 0
        _ultimo_resumen = None


def _permitir(ip: str) -> int | None:
    """None si pasa; si no, segundos de Retry-After. Cuenta el descarte."""
    global _descartados, _ultimo_resumen
    ahora = _reloj()
    with _lock:
        cubo = _cubos_ip.get(ip)
        if cubo is None:
            cubo = _cubos_ip[ip] = _Cubo(POR_IP_MINUTO, ahora)
            while len(_cubos_ip) > MAX_IPS:
                _cubos_ip.popitem(last=False)
        else:
            _cubos_ip.move_to_end(ip)
        if not cubo.tomar(ahora):
            espera = cubo.espera()
        else:
            if _global.tomar(ahora):
                return None
            espera = _global.espera()
        _descartados += 1
        if _ultimo_resumen is None or ahora - _ultimo_resumen >= VENTANA_S:
            n, _descartados, _ultimo_resumen = _descartados, 0, ahora
            log.warning("cliente_error_resumen eventos descartados=%d (limite de ritmo)", n)
        return espera


_CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f  ]")
_ESPACIOS = re.compile(r" {2,}")
_REDACCIONES = (
    re.compile(r"(?i)\bbearer\s+\S+"),
    # cabeceras con valor compuesto: hasta el final (el texto ya no tiene saltos de linea)
    re.compile(r"(?i)\b(?:authorization|cookie)\b.*"),
    re.compile(r"(?i)\b(?:x-forja-token|fj_token|forja_token)\b\s*[:=]?\s*\S*"),
    re.compile(r"(?i)(?:token|secret|password|api[_-]?key|clave)\s*[:=]\s*\S+"),
    re.compile(r"[A-Za-z0-9_-]{32,}"),
)
# ADR 0041: el codigo de configuracion tal como se muestra, sin guion (o con un
# espacio) junto a "codigo"/"configurar", y el fragmento que lo lleva.
_CROCKFORD5 = "[0-9A-HJKMNP-TV-Z]{5}"
_REDACCIONES_CONFIGURACION = (
    (re.compile(rf"(?i)\b{_CROCKFORD5}-{_CROCKFORD5}\b"), _REDACTADO),
    (re.compile(rf"(?i)(\b(?:c[oó]digo|configurar)\b[^0-9A-Za-z]{{1,3}}){_CROCKFORD5} ?{_CROCKFORD5}\b"),
     r"\g<1>" + _REDACTADO),
    (re.compile(r"(?i)configurar=\S+"), _REDACTADO),
)


_URL = re.compile(r"[A-Za-z][A-Za-z0-9+.-]*://[^\s)]+|(?<![^\s(])/[^\s)]+")
_CONSULTA = re.compile(r"[?#][^:\s)]*")


def _sin_consulta(m: re.Match) -> str:
    return _CONSULTA.sub("", m.group(0))


def _limpio(valor: str | None, tope: int) -> str:
    if not valor:
        return ""
    # decodifica %XX antes de redactar (`%74oken=...`) y quita caracteres de control
    texto = _ESPACIOS.sub(" ", _CONTROL.sub(" ", unquote(valor))).strip()
    # La clave exacta, sea cual sea su longitud, ANTES que todo lo demas (ADR 0041):
    # una propia de 20-31 caracteres escapa al patron generico, y si el generico o
    # el recorte de URLs se comen antes un trozo, el resto ya no es la clave exacta.
    actual = auth.obtener_token()
    if actual:
        texto = texto.replace(actual, _REDACTADO)
    texto = _URL.sub(_sin_consulta, texto)
    for patron in _REDACCIONES:
        texto = patron.sub(_REDACTADO, texto)
    for patron, reemplazo in _REDACCIONES_CONFIGURACION:
        texto = patron.sub(reemplazo, texto)
    return texto[:tope]


def _ruta(valor: str | None, tope: int) -> str:
    """Solo la ruta: sin esquema, host, consulta ni fragmento."""
    if not valor:
        return ""
    try:
        ruta = urlparse(_CONTROL.sub(" ", valor)).path
    except ValueError:
        return ""
    return _limpio(ruta, tope)


_SAL = os.urandom(16)  # por proceso: basta para correlacionar dentro de una ejecucion


def _huella_ip(ip: str) -> str:
    return hashlib.sha256(_SAL + ip.encode()).hexdigest()[:6]


def _q(texto: str) -> str:
    return json.dumps(texto, ensure_ascii=True)


def _registrar(rep: Reporte, ip: str) -> None:
    ahora = _reloj()
    tipo = rep.tipo
    mensaje = _limpio(rep.mensaje, LIMITE_MENSAJE)
    origen = _ruta(rep.origen, 200)
    pila = _limpio(rep.pila, LIMITE_PILA)
    pagina = _ruta(rep.pagina, 120)
    panel = _limpio(rep.panel, 32)
    clave = (tipo, mensaje, origen, rep.linea)
    repeticiones = 0
    with _lock:
        previo = _vistos.get(clave)
        if previo is not None and ahora - previo[0] < VENTANA_S:
            previo[1] += 1
            return
        if previo is not None:
            repeticiones = previo[1]
        _vistos[clave] = [ahora, 0]
        _vistos.move_to_end(clave)
        while len(_vistos) > MAX_CLAVES_DEDUP:
            _vistos.popitem(last=False)
    lugar = origen
    if origen and rep.linea is not None:
        lugar += f":{rep.linea}" + (f":{rep.columna}" if rep.columna is not None else "")
    log.warning(
        "cliente_error tipo=%s pagina=%s panel=%s origen=%s ip=%s repeticiones=%d mensaje=%s pila=%s",
        tipo, _q(pagina) if pagina else "-", _q(panel) if panel else "-", _q(lugar) if lugar else "-", _huella_ip(ip), repeticiones, _q(mensaje), _q(pila),
    )


def _fijo(codigo: int, detalle: str, **cab: str) -> JSONResponse:
    return JSONResponse({"detail": detalle}, status_code=codigo, headers=cab)


@router.post("/cliente/errores", include_in_schema=False)
async def registrar_error(request: Request) -> Response:
    # No usa requiere_token a proposito (ADR 0031). Regla compartida con el resto de
    # rutas abiertas que modifican (ADR 0040); no se registra ninguna cabecera.
    motivo = origen.motivo_rechazo_peticion(request)
    if motivo is not None:
        return _fijo(403, motivo)
    ip = request.client.host if request.client else "?"
    espera = _permitir(ip)
    if espera is not None:
        return _fijo(429, "demasiados reportes", **{"Retry-After": str(espera)})
    tipo_cont = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if tipo_cont not in ("application/json", "text/plain"):
        return _fijo(400, "tipo de contenido no admitido")
    declarado = request.headers.get("content-length")
    if declarado is not None:
        try:
            if int(declarado) > LIMITE_CUERPO:
                return _fijo(413, "cuerpo demasiado grande")
        except ValueError:
            return _fijo(400, "solicitud no valida")
    partes: list[bytes] = []
    total = 0
    async for trozo in request.stream():
        total += len(trozo)
        if total > LIMITE_CUERPO:
            return _fijo(413, "cuerpo demasiado grande")
        partes.append(trozo)
    try:
        datos = json.loads(b"".join(partes))
    except (ValueError, UnicodeDecodeError, RecursionError):
        return _fijo(400, "JSON no valido")
    try:
        rep = Reporte.model_validate(datos)
    except ValidationError:
        return _fijo(422, "reporte no valido")
    _registrar(rep, ip)
    return Response(status_code=204)
