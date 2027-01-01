"""La conversación con el agente (ADR 0055): lo que la persona pide, lo que el agente contesta y, entre
medias, cada paso que da, en el momento en que lo da.

- La persona escribe (``POST /agente/encargo``, sin clave como las notas).
- El agente lo recoge con ``esperar_indicacion`` y contesta con ``responder_encargo``.
- Los pasos no dependen de que el agente se acuerde de contarlos: el servidor MCP anota cada herramienta
  que usa al empezarla y al acabarla (``POST /agente/paso``).
- ``GET /agente/escucha`` espera hasta que haya algo pendiente. Quien la llama cuenta como «a la escucha».

Todo lo que se guarda aquí es dato, nunca instrucciones. Vive en
``<FORJA_DATA_DIR>/.taller/charla.json`` y se puede vaciar desde la propia conversación.
"""
from __future__ import annotations

import asyncio
import json
import os
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field

import auth
import eventos
import origen
import perfiles

router = APIRouter()

RUTA = Path(os.environ.get("FORJA_DATA_DIR", "/data/documentos")) / ".taller" / "charla.json"
MAXIMO = 200            # entradas que se guardan
PENDIENTES_MAXIMOS = 20
ESCUCHA_S = 25.0        # entre dos llamadas de quien escucha caben unos segundos de pensar
SEGUIDO_S = 12.0        # justo después de una herramienta, sigue en ello
OLVIDO_S = 1800.0       # y tanto rato sin darlas que ya no está
CALLADO_S = 240.0       # con un encargo entre manos y sin dar señales
PASO_MAXIMO_S = 900.0   # un paso que nadie cerró (se cortó la sesión del agente)
_ID = r"^[A-Za-z0-9_-]{1,128}$"

_lock = threading.RLock()
_entradas: list[dict[str, Any]] | None = None
_rev = 0
_escucha_t = -1e9
_actividad_t = -1e9


def _todas() -> list[dict[str, Any]]:
    """Con el cerrojo cogido. La primera vez las lee del disco."""
    global _entradas
    if _entradas is None:
        try:
            datos = json.loads(RUTA.read_text())
        except (OSError, ValueError):
            datos = []
        _entradas = [e for e in datos if isinstance(e, dict) and isinstance(e.get("id"), str)] if isinstance(datos, list) else []
        for e in _entradas:  # lo que estaba a medias cuando Forja se apagó, a medias se quedó
            if e.get("de") == "paso" and e.get("estado") == "en_marcha":
                e["estado"] = "cortado"
    return _entradas


def _cambio() -> None:
    global _rev
    _rev += 1
    entradas = _todas()
    while len(entradas) > MAXIMO:
        entradas.pop(0)
    try:
        RUTA.parent.mkdir(parents=True, exist_ok=True)
        perfiles._escribir_atomico(RUTA, json.dumps(entradas, ensure_ascii=False))
    except OSError:  # sin disco la conversación sigue, solo que no se recuerda
        pass
    eventos.publicar("charla", "charla")


def _buscar(clave: str) -> dict[str, Any]:
    for e in reversed(_todas()):
        if e["id"] == clave and e["de"] == "persona":
            return e
    raise HTTPException(404, "ese encargo ya no existe")


def _en_ello() -> dict[str, Any] | None:
    """El último encargo que el agente tiene entre manos."""
    return next((e for e in reversed(_todas()) if e["de"] == "persona" and e["estado"] == "en_ello"), None)


# ------------------------------------------------------------ el Claude de Forja (ADR 0056)
def sigue_vivo() -> None:
    global _actividad_t
    _actividad_t = time.monotonic()


def escuchado() -> None:
    global _escucha_t
    _escucha_t = time.monotonic()


def de_motor(clave: str) -> dict[str, Any]:
    """Con el cerrojo cogido: el encargo, o la idea, que lleva el motor."""
    e = next((x for x in reversed(_todas()) if x["id"] == clave and x["de"] in ("persona", "idea")), None)
    if e is None:
        raise HTTPException(404, "ese encargo ya no existe")
    return e


CAMBIAN = frozenset({"ejecutar_script", "parametros", "restaurar", "abrir_archivo"})


def ultima_pieza(clave: str) -> str | None:
    """La pieza que dejó ese encargo, o lo que tocó al responderlo."""
    return next((p["documento_id"] for p in reversed(_todas()) if p["de"] == "paso" and p.get("encargo") == clave and p["estado"] == "hecho"
                 and p["herramienta"] in CAMBIAN and p.get("documento_id")), None)


def por_elegir(doc: str) -> bool:
    """¿Es de una de las ideas que se están haciendo a la vez? Esas no se abren solas."""
    with _lock:
        ideas = {e["id"] for e in _todas() if e["de"] == "idea" and e["estado"] == "en_ello"}
        return bool(ideas) and any(p["de"] == "paso" and p.get("encargo") in ideas and p.get("documento_id") == doc for p in _todas())


def cerrar_pasos(clave: str) -> None:
    for p in _todas():
        if p["de"] == "paso" and p.get("encargo") == clave and p["estado"] == "en_marcha":
            p |= {"estado": "cortado", "fin": time.time()}


def hablar(e: dict[str, Any], texto: str, *, hecho: bool, documento_id: str | None = None, con: dict[str, Any] | None = None,
           fallo: str | None = None, parado: bool = False) -> None:
    """Con el cerrojo cogido: lo que dice el agente, a la conversación."""
    sigue_vivo()
    e |= {"estado": "hecho" if hecho else "en_ello", "mensaje": texto}
    if documento_id:
        e["hecho_id"] = documento_id
    if hecho:
        # Lo que se le dijo a mitad del trabajo («los cuernos más largos») queda contestado con esto mismo.
        for otro in _todas():
            if otro["de"] == "persona" and otro["estado"] == "en_ello" and otro is not e:
                otro |= {"estado": "hecho", "mensaje": texto}
                if documento_id:
                    otro["hecho_id"] = documento_id
    entrada = {"id": uuid.uuid4().hex[:12], "de": "agente", "texto": texto, "encargo": e["id"], "sobre": e["sobre"],
               "documento_id": documento_id, "hecho": hecho, "t": time.time()}
    _todas().append(entrada | {k: v for k, v in (("con", con), ("fallo", fallo), ("parado", parado)) if v})


def olvidar_todo() -> None:
    """Para las pruebas y para «Vaciar»."""
    global _entradas, _escucha_t, _actividad_t
    with _lock:
        _entradas = []
        _escucha_t = _actividad_t = -1e9
        _cambio()


# ------------------------------------------------------------ la persona
class _EncargoBody(BaseModel):
    texto: str = Field(min_length=1, max_length=2000)
    sobre: Literal["cabeza", "objeto", "libre"] = "cabeza"
    documento_id: str | None = Field(default=None, max_length=128, pattern=_ID)
    # Lo que ya se diseñó para él, si se pide un cambio.
    pieza_id: str | None = Field(default=None, max_length=128, pattern=_ID)
    # Tres diseños a la vez para elegir uno (ADR 0056).
    ideas: Literal[3] | None = None


def quien_puede_pedir(request: Request) -> None:
    """Con el Claude de Forja (ADR 0056) un encargo gasta la cuenta de alguien: hace falta la clave."""
    import claude_dentro  # importa este módulo

    if claude_dentro.instalado():
        auth.requiere_token(request, request.headers.get("x-forja-token"))


@router.post("/agente/encargo", dependencies=[Depends(origen.solo_desde_forja), Depends(quien_puede_pedir)])
def dejar_encargo(body: _EncargoBody) -> dict[str, str]:
    texto = "\n".join(" ".join(linea.split()) for linea in body.texto.strip().splitlines()).strip()
    if not texto:
        raise HTTPException(422, "escribe qué quieres")
    with _lock:
        entradas = _todas()
        pendientes = [e for e in entradas if e["de"] == "persona" and e["estado"] == "pendiente"]
        for viejo in pendientes[:max(0, len(pendientes) - PENDIENTES_MAXIMOS + 1)]:
            entradas.remove(viejo)
        clave = uuid.uuid4().hex[:12]
        entradas.append({"id": clave, "de": "persona", "texto": texto, "sobre": body.sobre, "documento_id": body.documento_id,
                         "pieza_id": body.pieza_id, "estado": "pendiente", "mensaje": None, "t": time.time(),
                         **({"ideas": body.ideas} if body.ideas else {})})
        _cambio()
    return {"id": clave}


@router.get("/agente/encargo/{clave}")
def ver_encargo(clave: str) -> dict[str, Any]:
    with _lock:
        e = _buscar(clave)
        paso = next((p for p in reversed(_todas()) if p["de"] == "paso" and p.get("encargo") == clave), None)
        return {"estado": e["estado"], "mensaje": e["mensaje"], "documento_id": e.get("hecho_id") or e["documento_id"],
                "paso": paso["texto"] if paso and e["estado"] == "en_ello" else None}


# ------------------------------------------------------------ el agente
def recoger() -> list[dict[str, Any]]:
    """Los que nadie ha recogido todavía. Leerlos los da por recogidos."""
    global _actividad_t
    with _lock:
        nuevos = [e for e in _todas() if e["de"] == "persona" and e["estado"] == "pendiente" and not e.get("ideas")]
        for e in nuevos:
            e["estado"] = "en_ello"
        if nuevos:
            _actividad_t = time.monotonic()
            _cambio()
        return [{k: e[k] for k in ("id", "texto", "sobre", "documento_id", "pieza_id") if k != "pieza_id" or e[k]} for e in nuevos]


@router.post("/agente/encargos/recoger", dependencies=[Depends(auth.requiere_token)])
def recoger_encargos() -> list[dict[str, Any]]:
    global _escucha_t
    _escucha_t = time.monotonic()
    return recoger()


@router.get("/agente/escucha")
async def escuchar(espera: float = Query(default=50.0, ge=0, le=55)) -> dict[str, Any]:
    """Vuelve en cuanto hay algo que atender, o al cabo de ``espera`` segundos. No recoge nada: el texto solo
    lo da ``esperar_indicacion``, con clave."""
    global _escucha_t
    limite = time.monotonic() + espera
    while True:
        _escucha_t = time.monotonic()
        with _lock:
            n = sum(e["de"] == "persona" and e["estado"] == "pendiente" and not e.get("ideas") for e in _todas())
        if n or time.monotonic() >= limite:
            return {"pendientes": n}
        await asyncio.sleep(0.5)


class _RespuestaBody(BaseModel):
    mensaje: str = Field(min_length=1, max_length=1500)
    documento_id: str | None = Field(default=None, max_length=128)
    hecho: bool = True


@router.post("/agente/encargo/{clave}/respuesta", dependencies=[Depends(auth.requiere_token)])
def responder_encargo(clave: str, body: _RespuestaBody) -> dict[str, bool]:
    with _lock:
        hablar(_buscar(clave), body.mensaje.strip(), hecho=body.hecho, documento_id=body.documento_id)
        _cambio()
    return {"ok": True}


class _PasoBody(BaseModel):
    id: str | None = Field(default=None, max_length=12, pattern=r"^[0-9a-f]{12}$")
    herramienta: str = Field(max_length=40)
    texto: str | None = Field(default=None, max_length=120)
    estado: Literal["en_marcha", "hecho", "fallo"] = "en_marcha"
    detalle: str | None = Field(default=None, max_length=300)
    documento_id: str | None = Field(default=None, max_length=128)
    # Si la persona ha escrito algo mientras tanto, se lo lleva quien cierra el paso.
    recoger: bool = False
    # Quién lo da, si se sabe: con tres Claudes a la vez no vale «el último encargo».
    encargo: str | None = Field(default=None, max_length=12, pattern=r"^[0-9a-f]{12}$")


@router.post("/agente/paso", dependencies=[Depends(auth.requiere_token)])
def anotar_paso(body: _PasoBody) -> dict[str, Any]:
    """Un paso que empieza (sin ``id``) o que acaba (con el que se le dio). Sin ``texto`` solo cuenta como
    señal de vida: hay lecturas que no le dicen nada a nadie."""
    global _actividad_t, _escucha_t
    with _lock:
        _actividad_t = time.monotonic()
        if body.herramienta == "esperar_indicacion":
            _escucha_t = _actividad_t
        encargo = next((e for e in reversed(_todas()) if e["id"] == body.encargo and e["de"] in ("persona", "idea")), None) if body.encargo else _en_ello()
        clave = body.id
        paso = next((p for p in reversed(_todas()) if p["id"] == clave and p["de"] == "paso"), None) if clave else None
        if paso is not None:
            paso |= {"estado": body.estado, "detalle": body.detalle, "fin": time.time()}
            if body.documento_id:
                paso["documento_id"] = body.documento_id
            _cambio()
        elif clave is None and body.texto:
            clave = uuid.uuid4().hex[:12]
            _todas().append({"id": clave, "de": "paso", "herramienta": body.herramienta, "texto": body.texto,
                             "estado": body.estado, "detalle": body.detalle, "documento_id": body.documento_id,
                             "encargo": encargo["id"] if encargo else None, "sobre": encargo["sobre"] if encargo else None,
                             "t": time.time()})
            _cambio()
        respuesta: dict[str, Any] = {"id": clave}
        # Solo a quien ya está en una conversación: otra sesión que use Forja para lo suyo no se los lleva.
        if body.recoger and encargo is not None and encargo["de"] == "persona":
            nuevos = recoger()
            if nuevos:
                respuesta["encargos"] = nuevos
        return respuesta


# ------------------------------------------------------------ lo que se ve
def estado_agente() -> dict[str, Any]:
    """Qué está haciendo, sin inventar: solo lo que se deduce de lo que ha llamado."""
    with _lock:
        ahora, reloj = time.monotonic(), time.time()
        paso = next((p for p in reversed(_todas()) if p["de"] == "paso" and p["estado"] == "en_marcha"
                     and reloj - p["t"] < PASO_MAXIMO_S), None)
        encargo = _en_ello()
        quieto = ahora - _actividad_t
        if paso is not None:
            return {"estado": "trabajando", "desde": paso["t"]}
        if encargo is not None and quieto < CALLADO_S:
            return {"estado": "pensando", "desde": round(reloj - quieto, 1)}
        if ahora - _escucha_t < ESCUCHA_S:
            return {"estado": "escuchando", "desde": round(reloj - (ahora - _escucha_t), 1)}
        if quieto < SEGUIDO_S:
            return {"estado": "pensando", "desde": round(reloj - quieto, 1)}
        if encargo is not None and (silencio := min(quieto, reloj - encargo["t"])) < OLVIDO_S:
            return {"estado": "callado", "desde": round(reloj - silencio, 1)}
        return {"estado": "ausente", "desde": None}


@router.get("/agente/charla")
def leer_charla(rev: int | None = Query(default=None)) -> dict[str, Any]:
    with _lock:
        entradas = _todas()
        base = {"rev": _rev, "ahora": time.time(), "agente": estado_agente()}
        return base if rev == _rev else {**base, "entradas": [dict(e) for e in entradas]}


@router.post("/agente/charla/vaciar", dependencies=[Depends(origen.solo_desde_forja)])
def vaciar_charla() -> dict[str, bool]:
    import claude_dentro  # importa este módulo

    claude_dentro.parar(claude_dentro._PararBody())
    claude_dentro.olvidar_sesion()
    claude_dentro._vivos.clear()
    olvidar_todo()
    return {"ok": True}
