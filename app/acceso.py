"""ADR 0039 (fase P2): rutas de acceso del visor.

- ``GET /acceso/estado``: si hay clave configurada y si ESTE navegador tiene sesion.
- ``POST /acceso/sesion``: presenta la clave una vez y recibe la cookie ``forja_sesion``.
- ``DELETE /acceso/sesion``: cierra la sesion de este navegador (siempre 204).
- ``GET /acceso/dispositivos``; ``DELETE /acceso/dispositivos/{id}``;
  ``POST /acceso/dispositivos/cerrar-todas``.

Los cuerpos se validan a mano (sin modelos de Pydantic): el 422 por defecto de
FastAPI repite la entrada, y aqui la entrada es la clave. Los textos de error son
fijos y nunca repiten un valor recibido. Nada de esto toca el historial. En el
registro solo aparecen el id del dispositivo y un prefijo de hash de la IP.
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
from typing import Any

from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

import auth
import origen
import sesiones

router = APIRouter()
log = logging.getLogger("forja.acceso")

LIMITE_CUERPO = 2048
TEXTO_400 = "Solicitud no válida."
TEXTO_415 = "Envía los datos como JSON."
TEXTO_CLAVE = "Clave incorrecta."
TEXTO_SIN_CONFIGURAR = "Forja aún no está configurada."
TEXTO_SIN_SESION = "Ese navegador ya no tiene sesión."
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
    espera = auth.limitador_acceso.espera(ip)
    if espera is not None:
        return _fijo(429, auth.TEXTO_LIMITE.format(n=espera), **{"Retry-After": str(espera)})
    try:
        datos = await _leer_json(request)
    except _Invalido as e:
        return _fijo(e.codigo, e.detalle)
    clave = datos.get("clave")
    nombre = datos.get("nombre_dispositivo")
    if not isinstance(clave, str) or not clave:
        return _fijo(400, TEXTO_400)
    if nombre is not None:
        if not isinstance(nombre, str):
            return _fijo(400, TEXTO_400)
        nombre = sesiones.limpiar_nombre(nombre)
        if len(nombre) > sesiones.NOMBRE_MAX:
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
    log.info("[acceso] %d sesiones cerradas desde el dispositivo %s", cerradas, sesion["id"])
    respuesta = JSONResponse({"cerradas": cerradas}, headers=_SIN_CACHE)
    if incluida:
        respuesta.headers.append("Set-Cookie", sesiones.cabecera_borrar(sesiones.es_https(request)))
    return respuesta
