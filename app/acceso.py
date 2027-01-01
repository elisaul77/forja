"""ADR 0039 (fase P2): rutas de acceso del visor.

- ``GET /acceso/estado``: si hay clave configurada y si ESTE navegador tiene sesion.
- ``POST /acceso/sesion``: presenta la clave una vez y recibe la cookie ``forja_sesion``.
- ``POST /acceso/configurar`` (ADR 0041, P3): con el codigo de configuracion de un
  solo uso, publica la clave (generada o propia), la devuelve UNA vez con el
  comando de registro y abre sesion en ese navegador.
- ``DELETE /acceso/sesion``: cierra la sesion de este navegador (siempre 204).
- ``GET /acceso/dispositivos``; ``DELETE /acceso/dispositivos/{id}``;
  ``POST /acceso/dispositivos/cerrar-todas``.
- ``POST /acceso/clave/rotar`` (ADR 0042, P4): con sesion abierta y ``confirmar``,
  crea una clave nueva, la devuelve UNA vez y la anterior deja de valer.
- ``POST /acceso/vinculo`` (ADR 0058): con sesion abierta, un codigo de un solo uso para
  entrar desde otro navegador; ``POST /acceso/vinculo/usar`` lo cambia por una sesion.

Los cuerpos se validan a mano (sin modelos de Pydantic): el 422 por defecto de
FastAPI repite la entrada, y aqui la entrada es la clave. Los textos de error son
fijos y nunca repiten un valor recibido. Nada de esto toca el historial. En el
registro solo aparecen el id del dispositivo y un prefijo de hash de la IP; esas
lineas van por ``clave.registro`` (visibles con uvicorn, ADR 0041).
"""
from __future__ import annotations

import hashlib
import json
import os
import secrets
from typing import Any

from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

import auth
import clave as claves
import origen
import sesiones
import vinculos

router = APIRouter()
log = claves.registro  # visible con uvicorn: un log.info de `forja.*` sin manejador se pierde

LIMITE_CUERPO = 2048
TEXTO_400 = "Solicitud no válida."
TEXTO_415 = "Envía los datos como JSON."
TEXTO_CLAVE = "Clave incorrecta."
TEXTO_SIN_CONFIGURAR = "Forja aún no está configurada."
TEXTO_SIN_SESION = "Ese navegador ya no tiene sesión."
TEXTO_CODIGO = "Código de configuración incorrecto."
TEXTO_YA_CONFIGURADA = "Forja ya está configurada. Inicia sesión con tu clave."
TEXTO_CLAVE_PROPIA = "La clave debe tener entre 20 y 128 caracteres: letras sin tilde, números y . _ ~ -"
TEXTO_CONFIRMAR = "Confirma la rotación."
TEXTO_CLAVE_FIJA = "La clave la fija FORJA_TOKEN en la configuración del contenedor; cámbiala allí."
TEXTO_ROTACION_FALLIDA = "No se pudo guardar la clave nueva. La clave anterior sigue valiendo."
TEXTO_VINCULO = "Ese enlace ya se usó o caducó. Pide uno nuevo."
ORIGEN_VINCULO = "vinculo"
_MODOS = ("generar", "propia")
_SIN_CACHE = {"Cache-Control": "no-store", "Pragma": "no-cache"}
_SAL = os.urandom(16)


class _Invalido(Exception):
    def __init__(self, codigo: int, detalle: str) -> None:
        self.codigo, self.detalle = codigo, detalle


def _fijo(codigo: int, detalle: str, **cab: str) -> JSONResponse:
    return JSONResponse({"detail": detalle}, status_code=codigo, headers={**_SIN_CACHE, **cab})


def _huella_ip(ip: str) -> str:
    return hashlib.sha256(_SAL + ip.encode()).hexdigest()[:6]


def _es_json(request: Request) -> bool:
    return request.headers.get("content-type", "").split(";")[0].strip().lower() == "application/json"


async def _leer_json(request: Request) -> dict[str, Any]:
    declarado = request.headers.get("content-length")
    if declarado is not None:
        try:
            if int(declarado) > LIMITE_CUERPO:
                raise _Invalido(400, TEXTO_400)
        except ValueError:
            raise _Invalido(400, TEXTO_400) from None
    partes: list[bytes] = []
    total = 0
    async for trozo in request.stream():
        total += len(trozo)
        if total > LIMITE_CUERPO:
            raise _Invalido(400, TEXTO_400)
        partes.append(trozo)
    try:
        datos = json.loads(b"".join(partes))
    except (ValueError, UnicodeDecodeError, RecursionError):
        raise _Invalido(400, TEXTO_400) from None
    if not isinstance(datos, dict):
        raise _Invalido(400, TEXTO_400)
    return datos


def _dispositivo(registro: dict[str, Any]) -> dict[str, str]:
    return {"id": registro["id"], "nombre": registro["nombre"]}


def _nombre_dispositivo(datos: dict[str, Any]) -> tuple[bool, str | None]:
    """(valido, nombre limpio o None si no vino)."""
    nombre = datos.get("nombre_dispositivo")
    if nombre is None:
        return True, None
    if not isinstance(nombre, str):
        return False, None
    nombre = sesiones.limpiar_nombre(nombre)
    return len(nombre) <= sesiones.NOMBRE_MAX, nombre


@router.get("/acceso/estado")
def estado(request: Request) -> JSONResponse:
    fuente = auth.fuente_clave()
    registro, invalida = auth.sesion_de(request)
    cuerpo = {
        "estado": "configurada" if fuente else "sin_configurar",
        "clave_fija": fuente == "entorno",
        "sesion": registro is not None,
        "dispositivo": _dispositivo(registro) if registro else None,
    }
    respuesta = JSONResponse(cuerpo, headers=_SIN_CACHE)
    if invalida:
        respuesta.headers.append("Set-Cookie", sesiones.cabecera_borrar(sesiones.es_https(request)))
    return respuesta


@router.post("/acceso/sesion", dependencies=[Depends(origen.solo_desde_forja)])
async def abrir_sesion(request: Request) -> Response:
    if not _es_json(request):
        return _fijo(415, TEXTO_415)
    ip = auth.ip_de(request)
    try:
        datos = await _leer_json(request)
    except _Invalido as e:
        return _fijo(e.codigo, e.detalle)
    clave = datos.get("clave")
    if not isinstance(clave, str) or not clave:
        return _fijo(400, TEXTO_400)
    valido, nombre = _nombre_dispositivo(datos)
    if not valido:
        return _fijo(400, TEXTO_400)
    actual = auth.clave_existente()
    if actual is None:
        return _fijo(409, TEXTO_SIN_CONFIGURAR)
    veredicto = auth.verificar_clave(clave, ip, auth.limitador_acceso, clave=actual)
    if veredicto.espera is not None:
        return _fijo(429, auth.TEXTO_LIMITE.format(n=veredicto.espera), **{"Retry-After": str(veredicto.espera)})
    if not veredicto.ok:
        return _fijo(401, TEXTO_CLAVE)
    nombre = nombre or sesiones.nombre_desde_agente(request.headers.get("user-agent"))
    token, registro = await run_in_threadpool(sesiones.almacen().crear, nombre, "clave")
    log.info("[acceso] sesion abierta (dispositivo %s, ip=%s)", registro["id"], _huella_ip(ip))
    respuesta = JSONResponse({"dispositivo": _dispositivo(registro)}, headers=_SIN_CACHE)
    respuesta.headers.append("Set-Cookie", sesiones.cabecera_cookie(token, sesiones.es_https(request)))
    return respuesta


@router.post("/acceso/configurar", dependencies=[Depends(origen.solo_desde_forja)])
async def configurar(request: Request) -> Response:
    """ADR 0041. Orden: JSON (415) -> cuerpo y forma (400) -> ya configurada (409)
    -> limitador de acceso + codigo, comparando primero (429/403) -> clave propia
    (422, sin gastar el codigo) -> publicar con ``os.link`` (409 si otra gano).
    Un codigo incorrecto se informa antes de mirar la clave; ningun error repite
    un valor recibido, y la clave solo sale en el cuerpo del 200."""
    if not _es_json(request):
        return _fijo(415, TEXTO_415)
    ip = auth.ip_de(request)
    try:
        datos = await _leer_json(request)
    except _Invalido as e:
        return _fijo(e.codigo, e.detalle)
    codigo = datos.get("codigo")
    modo = datos.get("modo")
    if not isinstance(codigo, str) or not codigo or not isinstance(modo, str) or modo not in _MODOS:
        return _fijo(400, TEXTO_400)
    propia = datos.get("clave")
    if modo == "generar" and "clave" in datos:
        return _fijo(400, TEXTO_400)
    if modo == "propia" and not isinstance(propia, str):
        return _fijo(400, TEXTO_400)
    valido, nombre = _nombre_dispositivo(datos)
    if not valido:
        return _fijo(400, TEXTO_400)
    if auth.fuente_clave() is not None:
        return _fijo(409, TEXTO_YA_CONFIGURADA)
    intento = await run_in_threadpool(claves.verificar_codigo, codigo, ip)
    if intento.resultado == "configurada":
        return _fijo(409, TEXTO_YA_CONFIGURADA)
    if intento.resultado == "espera":
        return _fijo(429, auth.TEXTO_LIMITE.format(n=intento.espera), **{"Retry-After": str(intento.espera)})
    if intento.resultado != "ok":
        return _fijo(403, TEXTO_CODIGO)
    if modo == "propia" and not claves.validar_propia(propia):
        return _fijo(422, TEXTO_CLAVE_PROPIA)
    valor = propia if modo == "propia" else secrets.token_urlsafe(32)
    nombre = nombre or sesiones.nombre_desde_agente(request.headers.get("user-agent"))
    hecho = await run_in_threadpool(claves.configurar, valor, nombre)
    if hecho is None:
        return _fijo(409, TEXTO_YA_CONFIGURADA)
    token, registro = hecho
    log.info("[acceso] Forja configurada (dispositivo %s, ip=%s)", registro["id"], _huella_ip(ip))
    cuerpo = {
        "clave": valor,
        "comando_registro": claves.comando_registro(valor),
        "url_mcp": claves.url_mcp(),
        "dispositivo": _dispositivo(registro),
    }
    respuesta = JSONResponse(cuerpo, headers=_SIN_CACHE)
    respuesta.headers.append("Set-Cookie", sesiones.cabecera_cookie(token, sesiones.es_https(request)))
    return respuesta


@router.delete("/acceso/sesion", dependencies=[Depends(origen.solo_desde_forja)])
def cerrar_sesion(request: Request) -> Response:
    almacen = sesiones.almacen()
    registro = almacen.buscar(request.cookies.get(sesiones.COOKIE))
    if registro is not None and almacen.revocar(registro["id"]):
        log.info("[acceso] sesion cerrada (dispositivo %s)", registro["id"])
    respuesta = Response(status_code=204, headers=_SIN_CACHE)
    respuesta.headers.append("Set-Cookie", sesiones.cabecera_borrar(sesiones.es_https(request)))
    return respuesta


@router.get("/acceso/dispositivos", dependencies=[Depends(auth.requiere_token)])
def listar_dispositivos(request: Request) -> JSONResponse:
    actual = getattr(request.state, "forja_sesion", None)
    actual_id = actual["id"] if actual else None
    lista = [
        {"id": s["id"], "nombre": s["nombre"], "origen": s["origen"], "creada": sesiones.iso(s["creada"]),
         "ultimo_uso": sesiones.iso(s["ultimo_uso"]), "actual": s["id"] == actual_id}
        for s in sesiones.almacen().listar()
    ]
    return JSONResponse({"dispositivos": lista}, headers=_SIN_CACHE)


@router.delete(
    "/acceso/dispositivos/{dispositivo_id}",
    dependencies=[Depends(origen.host_permitido), Depends(auth.requiere_token)],
)
def cerrar_dispositivo(dispositivo_id: str, request: Request) -> Response:
    if not sesiones.id_con_forma(dispositivo_id) or not sesiones.almacen().revocar(dispositivo_id):
        return _fijo(404, TEXTO_SIN_SESION)
    log.info("[acceso] sesion cerrada (dispositivo %s)", dispositivo_id)
    respuesta = Response(status_code=204, headers=_SIN_CACHE)
    actual = getattr(request.state, "forja_sesion", None)
    if actual and actual["id"] == dispositivo_id:
        respuesta.headers.append("Set-Cookie", sesiones.cabecera_borrar(sesiones.es_https(request)))
    return respuesta


@router.post("/acceso/dispositivos/cerrar-todas", dependencies=[Depends(origen.host_permitido)])
async def cerrar_todas(request: Request, sesion: dict = Depends(auth.requiere_sesion)) -> Response:
    if not _es_json(request):
        return _fijo(415, TEXTO_415)
    try:
        datos = await _leer_json(request)
    except _Invalido as e:
        return _fijo(e.codigo, e.detalle)
    incluida = datos.get("incluida_esta", False)
    if not isinstance(incluida, bool):
        return _fijo(400, TEXTO_400)
    cerradas = await run_in_threadpool(
        sesiones.almacen().revocar_todas, None if incluida else sesion["id"]
    )
    await run_in_threadpool(vinculos.olvidar)
    log.info("[acceso] %d sesiones cerradas desde el dispositivo %s", cerradas, sesion["id"])
    respuesta = JSONResponse({"cerradas": cerradas}, headers=_SIN_CACHE)
    if incluida:
        respuesta.headers.append("Set-Cookie", sesiones.cabecera_borrar(sesiones.es_https(request)))
    return respuesta


@router.post("/acceso/vinculo", dependencies=[Depends(origen.host_permitido)])
def crear_vinculo(sesion: dict = Depends(auth.requiere_sesion)) -> Response:
    """ADR 0058. Solo una sesion del visor invita a otro navegador; la clave del agente, no."""
    if auth.fuente_clave() is None:
        return _fijo(409, TEXTO_SIN_CONFIGURAR)
    codigo = vinculos.crear()
    log.info("[acceso] enlace de un solo uso creado (dispositivo %s)", sesion["id"])
    return JSONResponse({"codigo": codigo, "caduca_s": vinculos.CADUCA_S}, headers=_SIN_CACHE)


@router.post("/acceso/vinculo/usar", dependencies=[Depends(origen.solo_desde_forja)])
async def usar_vinculo(request: Request) -> Response:
    """Cambia el codigo por una sesion. Un codigo vigente nunca se limita; uno que no
    vale gasta el limitador de acceso, igual que una clave incorrecta."""
    if not _es_json(request):
        return _fijo(415, TEXTO_415)
    ip = auth.ip_de(request)
    try:
        datos = await _leer_json(request)
    except _Invalido as e:
        return _fijo(e.codigo, e.detalle)
    codigo = datos.get("codigo")
    if not isinstance(codigo, str) or not codigo:
        return _fijo(400, TEXTO_400)
    if auth.fuente_clave() is None:
        return _fijo(409, TEXTO_SIN_CONFIGURAR)
    if not await run_in_threadpool(vinculos.gastar, codigo):
        espera = auth.limitador_acceso.espera(ip)
        if espera is not None:
            return _fijo(429, auth.TEXTO_LIMITE.format(n=espera), **{"Retry-After": str(espera)})
        auth.limitador_acceso.fallo(ip, codigo)
        return _fijo(403, TEXTO_VINCULO)
    nombre = sesiones.nombre_desde_agente(request.headers.get("user-agent"))
    token, registro = await run_in_threadpool(sesiones.almacen().crear, nombre, ORIGEN_VINCULO)
    log.info("[acceso] sesion abierta con un enlace (dispositivo %s, ip=%s)", registro["id"], _huella_ip(ip))
    respuesta = JSONResponse({"dispositivo": _dispositivo(registro)}, headers=_SIN_CACHE)
    respuesta.headers.append("Set-Cookie", sesiones.cabecera_cookie(token, sesiones.es_https(request)))
    return respuesta


@router.post("/acceso/clave/rotar", dependencies=[Depends(origen.host_permitido)])
async def rotar_clave(request: Request, sesion: dict = Depends(auth.requiere_sesion_visor)) -> Response:
    """ADR 0042. Orden: sesion (403/401) -> 415 -> cuerpo 400 -> confirmar 400 ->
    409 (sin configurar, clave fija) -> 429 -> rotar. Solo una rotacion ejecutada
    cobra el limitador; la clave solo sale en el cuerpo del 200."""
    if not _es_json(request):
        return _fijo(415, TEXTO_415)
    try:
        datos = await _leer_json(request)
    except _Invalido as e:
        return _fijo(e.codigo, e.detalle)
    if datos.get("confirmar") is not True:
        return _fijo(400, TEXTO_CONFIRMAR)
    fuente = auth.fuente_clave()
    if fuente is None:
        return _fijo(409, TEXTO_SIN_CONFIGURAR)
    if fuente == "entorno":
        return _fijo(409, TEXTO_CLAVE_FIJA)
    try:
        valor = await run_in_threadpool(claves.rotar, sesion["id"])
    except claves.ClaveFija:
        return _fijo(409, TEXTO_CLAVE_FIJA)
    except claves.SinConfigurar:
        return _fijo(409, TEXTO_SIN_CONFIGURAR)
    except claves.DemasiadasRotaciones as e:
        return _fijo(429, auth.TEXTO_LIMITE.format(n=e.espera), **{"Retry-After": str(e.espera)})
    except claves.ErrorDeEscritura as e:
        log.error("[acceso] no se pudo rotar la clave (%s)", e)
        return _fijo(500, TEXTO_ROTACION_FALLIDA)
    await run_in_threadpool(vinculos.olvidar)
    log.info("[acceso] clave rotada (dispositivo %s)", sesion["id"])
    return JSONResponse(
        {
            "clave": valor,
            "comando_registro": claves.comando_registro(valor),
            "comando_quitar": claves.comando_quitar(),
            "url_mcp": claves.url_mcp(),
        },
        headers=_SIN_CACHE,
    )
