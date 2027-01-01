"""El Claude que trae Forja (ADR 0056): el lado de Forja.

El Claude corre en otro contenedor (`app/claude_motor/motor.py`) y no abre puertos: pregunta aquí
(``POST /motor/latido``, espera larga) y se lleva los encargos con el modelo y el esfuerzo que les tocan.
Cuenta lo que hace en directo (``/motor/vivo``), lo que va diciendo (``/motor/dice``) y cómo acaba
(``/motor/fin``).

Su llave es otra que la de Forja: se crea sola, vive en un volumen que solo ven los dos contenedores y abre
``/mcp`` y ``/motor/*``, nada más. La página usa ``/agente/claude*``.
"""
from __future__ import annotations

import asyncio
import hmac
import json
import logging
import os
import re
import secrets
import tempfile
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field

import auth
import charla
import eventos
import modelo_auto
import perfiles

logger = logging.getLogger(__name__)
router = APIRouter()

# Solo la pone docker-compose.yml, junto al contenedor del agente. Sin ella no hay Claude dentro.
LLAVE = Path(os.environ["FORJA_LLAVE_MOTOR"]) if os.environ.get("FORJA_LLAVE_MOTOR") else None
LATIDO_S = 45.0          # sin latir más que esto, no está
HUERFANO_S = 25.0        # entregado y el motor no lo lleva: se perdió por el camino
ORDEN_S = 30.0
_ENCARGO = re.compile(r"^[0-9a-f]{12}$")

# «Tres ideas»: cada Claude recibe el mismo encargo y una mirada distinta.
MIRADAS = (
    ("Fiel a lo que pides", "Haz exactamente lo que se pide, con las proporciones muy cuidadas y los detalles que se esperarían."),
    ("Atrevida", "Sorprende: busca una silueta poco vista y un detalle memorable, sin dejar de ser lo que se pide."),
    ("Fácil de imprimir", "Que se imprima sin soportes o casi: bases planas, voladizos suaves, paredes de sobra y piezas que quepan en 22 × 22 × 25 cm."),
)

_lock = threading.RLock()
_motor: dict[str, Any] = {}
_latido_t = -1e9
_vivos: dict[str, dict[str, Any]] = {}
_vivo_rev = 0
_parar: set[str] = set()
_orden: dict[str, Any] | None = None
_ajustes: dict[str, Any] | None = None
_llave: str | None = None


# ------------------------------------------------------------ la llave del motor
def preparar_llave() -> None:
    """Al arrancar: si el volumen está montado y no hay llave, se crea. Nunca se imprime."""
    global _llave
    _llave = None
    try:
        if LLAVE is None or not LLAVE.parent.is_dir():
            return
        if not LLAVE.is_file():
            fd, tmp = tempfile.mkstemp(dir=LLAVE.parent)
            with os.fdopen(fd, "w") as f:
                f.write(secrets.token_urlsafe(32))
            os.chmod(tmp, 0o400)
            os.replace(tmp, LLAVE)
        _llave = LLAVE.read_text().strip() or None
    except OSError as error:
        logger.warning("sin llave para el Claude de Forja: %s", error.__class__.__name__)


def es_su_llave(candidata: str | None) -> bool:
    return bool(candidata) and _llave is not None and hmac.compare_digest(auth._huella(candidata), auth._huella(_llave))


def solo_el_motor(x_forja_motor: str | None = Header(default=None, alias="X-Forja-Motor")) -> None:
    if not es_su_llave(x_forja_motor):
        raise HTTPException(401, "llave requerida")


# ------------------------------------------------------------ los ajustes
def _ruta_ajustes() -> Path:
    return charla.RUTA.with_name("claude.json")


def ajustes() -> dict[str, Any]:
    global _ajustes
    with _lock:
        if _ajustes is None:
            try:
                d = json.loads(_ruta_ajustes().read_text())
            except (OSError, ValueError):
                d = {}
            d = d if isinstance(d, dict) else {}
            _ajustes = {"auto": d.get("auto") is not False, "modelo": d.get("modelo") or "opus", "esfuerzo": d.get("esfuerzo") or "high"}
        return _ajustes


def _guardar(**cambios: Any) -> None:
    with _lock:
        a = ajustes()
        a.update(cambios)
        try:
            _ruta_ajustes().parent.mkdir(parents=True, exist_ok=True)
            perfiles._escribir_atomico(_ruta_ajustes(), json.dumps(a, ensure_ascii=False))
        except OSError:
            pass


def instalado() -> bool:
    return _llave is not None


def conectado() -> bool:
    return time.monotonic() - _latido_t < LATIDO_S


def listo() -> bool:
    """Puede atender ya: está, tiene programa y tiene cuenta."""
    return conectado() and bool(_motor.get("version")) and bool((_motor.get("cuenta") or {}).get("vale"))


def nombre_de(modelo: str | None) -> str | None:
    """«claude-opus-5-6» → «Opus 5.6», con los nombres que da el propio Claude Code."""
    fichas = _motor.get("modelos") or []
    f = next((m for m in fichas if m.get("real") == modelo and m.get("id") != "default"), None) or next((m for m in fichas if m.get("id") == modelo), None)
    return f["nombre"] if f else modelo


# ------------------------------------------------------------ repartir
def _con_que(texto: str, tiene_pieza: bool, fallo_antes: bool) -> dict[str, Any]:
    a = ajustes()
    plan = modelo_auto.decidir(texto, tiene_pieza=tiene_pieza, fallo_antes=fallo_antes) if a["auto"] else \
        {"modelo": a["modelo"], "esfuerzo": a["esfuerzo"], "porque": None}
    modelo, esfuerzo = modelo_auto.encajar(plan["modelo"], plan["esfuerzo"], _motor.get("modelos") or [])
    return {"modelo": modelo, "esfuerzo": esfuerzo, "porque": plan["porque"]}


_SOBRE = {"cabeza": "Es para llevarlo en la cabeza.", "objeto": "Es para el objeto escaneado.", "libre": ""}


def _redactar(encargos: list[dict[str, Any]], mirada: str | None = None, recuerdo: str | None = None) -> str:
    """Lo que lee Claude: las palabras de la persona y, aparte, de qué se habla."""
    partes = [f"[Datos de Forja] Lo que ya hablasteis de este diseño, para que lo tengas presente:\n{recuerdo}"] if recuerdo else []
    for e in encargos:
        doc = e.get("pieza_id") or e.get("documento_id")
        datos = [_SOBRE.get(e.get("sobre") or "libre", ""), f"La persona tiene delante la pieza con documento_id {doc}; si habla de un cambio, es sobre esa." if doc else ""]
        partes.append("\n".join(x for x in ("[Datos de Forja] " + " ".join(d for d in datos if d) if any(datos) else "", e["texto"]) if x))
    if mirada:
        partes.append(f"[Datos de Forja] Hay otros dos diseñadores con este mismo encargo y la persona elegirá uno. Tu enfoque: {mirada} "
                      "Haz siempre una pieza nueva, sin tocar las que ya existen, y ponle un nombre corto y propio.")
    return "\n\n".join(partes)


def _repartir(en_marcha: set[str]) -> list[dict[str, Any]]:
    """Con el cerrojo de la charla cogido: lo que toca hacer ahora."""
    if not listo():
        return []
    entradas = charla._todas()
    ahora = time.time()
    trabajos: list[dict[str, Any]] = []
    for e in list(entradas):  # lo que se entregó y nadie lleva (se cortó la red, se reinició el motor): una segunda vez, no más
        if e.get("motor") and e.get("estado") == "en_ello" and not e.get("ideas") and not e.get("con_otro") and e["id"] not in en_marcha and ahora - e["motor"] > HUERFANO_S:
            if e.get("repetido"):
                _acabar(e, ok=False, error={"tipo": "otro", "texto": "Se cortó antes de acabar."})
            else:
                e |= {"repetido": True, "motor": ahora}
                trabajos.append(_orden_de(e))
                charla._cambio(e["hilo"])
    ocupado = en_marcha or any(e.get("motor") and e.get("estado") == "en_ello" for e in entradas)
    if trabajos or ocupado:
        return trabajos
    pendientes = [e for e in entradas if e["de"] == "persona" and e["estado"] == "pendiente"]
    if not pendientes:
        return []
    primero = pendientes[0]
    if primero.get("ideas"):
        primero |= {"estado": "en_ello", "motor": ahora}
        for titulo, mirada in MIRADAS[:primero["ideas"]]:
            entradas.append({"id": uuid.uuid4().hex[:12], "de": "idea", "padre": primero["id"], "titulo": titulo, "mirada": mirada, "texto": primero["texto"],
                             "sobre": primero["sobre"], "documento_id": None, "estado": "en_ello", "mensaje": None, "motor": ahora, "hilo": primero["hilo"], "t": ahora})
            trabajos.append(_orden_de(entradas[-1]))
    else:
        juntos = [primero]
        for e in (x for x in pendientes[1:] if x["hilo"] == primero["hilo"]):  # lo de otro diseño espera su turno
            if e.get("ideas"):
                break
            juntos.append(e)
        principal = juntos[-1]
        for e in juntos:
            e |= {"estado": "en_ello", "motor": ahora}
            if e is not principal:
                e["con_otro"] = principal["id"]
        trabajos.append(_orden_de(principal, juntos))
    charla.sigue_vivo()
    charla._cambio(primero["hilo"])
    return trabajos


def _orden_de(e: dict[str, Any], juntos: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    juntos = juntos or [e]
    f = charla.ficha(e["hilo"])
    con = _con_que("\n".join(x["texto"] for x in juntos), bool(e.get("pieza_id") or e.get("documento_id")), f["fallo"])
    if e["de"] == "idea" and ajustes()["auto"]:
        con["esfuerzo"] = "medium"  # tres a la vez: cada uno, lo justo
    e["con"] = con
    recuerdo = charla.recuerdo(e["hilo"], {x["id"] for x in juntos} | {e.get("padre") or ""})
    return {"id": e["id"], "texto": _redactar(juntos, e.get("mirada"), recuerdo), "sesion": f["sesion"], "aparte": e["de"] == "idea" or f["aparte"], **con}


# ------------------------------------------------------------ lo que dice el motor
class _LatidoBody(BaseModel):
    arranque: str = Field(max_length=40)
    version: str | None = Field(default=None, max_length=40)
    visto_t: float | None = None
    bajando: float | None = None
    cuenta: dict[str, Any] = Field(default_factory=dict)
    modelos: list[dict[str, Any]] = Field(default_factory=list, max_length=60)
    uso: dict[str, Any] = Field(default_factory=dict)
    en_marcha: list[str] = Field(default_factory=list, max_length=20)
    entrar: dict[str, Any] = Field(default_factory=dict)
    aviso: str | None = Field(default=None, max_length=300)
    espera: float = Field(default=0.0, ge=0, le=30)


@router.post("/motor/latido", dependencies=[Depends(solo_el_motor)])
async def latido(body: _LatidoBody) -> dict[str, Any]:
    """Cuenta cómo está y se lleva lo que haya que hacer. Espera hasta ``espera`` segundos a que haya algo."""
    global _latido_t, _motor, _orden
    nuevo = body.model_dump(exclude={"espera"})
    limite = time.monotonic() + body.espera
    with _lock:
        nuevo["uso"] = nuevo["uso"] or _motor.get("uso") or {}  # recién arrancado aún no lo sabe
        cambia = {k: v for k, v in nuevo.items() if k != "visto_t"} != {k: v for k, v in _motor.items() if k != "visto_t"} or not conectado()
        _motor, _latido_t = nuevo, time.monotonic()
    if cambia:
        eventos.publicar("agente_claude", "claude")
    en_marcha = set(body.en_marcha)
    while True:
        with charla._lock, _lock:
            _latido_t = time.monotonic()
            if listo():
                charla.escuchado()
            parar = sorted(_parar & en_marcha)
            _parar.difference_update(set(parar))
            orden, _orden = (_orden if _orden and time.monotonic() - _orden["t"] < ORDEN_S else None), None
            # Lo que se sabe de `en_marcha` es de cuando empezó la espera: quien responde trae lo de ahora.
            trabajos = [] if _motor is not nuevo else _repartir(en_marcha)
        if parar or orden or trabajos or time.monotonic() >= limite or _motor is not nuevo:
            return {"parar": parar, "trabajos": trabajos, "orden": orden and {k: v for k, v in orden.items() if k != "t"}}
        await asyncio.sleep(0.2)


class _VivoBody(BaseModel):
    encargo: str = Field(pattern=_ENCARGO.pattern)
    fase: Literal["pensando", "hablando", "escribiendo", "usando"]
    texto: str | None = Field(default=None, max_length=4000)
    lineas: int | None = Field(default=None, ge=0)
    codigo: str | None = Field(default=None, max_length=2000)


@router.post("/motor/vivo", dependencies=[Depends(solo_el_motor)])
def vivo(body: _VivoBody) -> dict[str, bool]:
    global _vivo_rev
    with _lock:
        antes = _vivos.get(body.encargo)
        _vivos[body.encargo] = {**body.model_dump(), "desde": antes["desde"] if antes and antes["fase"] == body.fase else time.time()}
        _vivo_rev += 1
    charla.sigue_vivo()
    eventos.publicar("agente_vivo", body.encargo)
    return {"ok": True}


class _DiceBody(BaseModel):
    encargo: str = Field(pattern=_ENCARGO.pattern)
    texto: str = Field(min_length=1, max_length=4000)


@router.post("/motor/dice", dependencies=[Depends(solo_el_motor)])
def dice(body: _DiceBody) -> dict[str, bool]:
    with charla._lock:
        e = charla.de_motor(body.encargo)
        _quitar_vivo(e["id"])
        if e["de"] == "idea":
            e["mensaje"] = body.texto
        else:
            charla.hablar(e, body.texto, hecho=False)
        charla._cambio(e["hilo"])
    return {"ok": True}


class _FinBody(BaseModel):
    encargo: str = Field(pattern=_ENCARGO.pattern)
    ok: bool
    parado: bool = False
    texto: str | None = Field(default=None, max_length=4000)
    sesion: str | None = Field(default=None, max_length=64, pattern=r"^[0-9a-f-]{36}$")
    modelo: str | None = Field(default=None, max_length=80)
    esfuerzo: str | None = Field(default=None, max_length=12)
    s: float | None = None
    error: dict[str, str] | None = None


@router.post("/motor/fin", dependencies=[Depends(solo_el_motor)])
def fin(body: _FinBody) -> dict[str, bool]:
    with charla._lock:
        _quitar_vivo(body.encargo)
        e = charla.de_motor(body.encargo)
        if e["estado"] != "en_ello":
            return {"ok": True}
        _acabar(e, ok=body.ok, parado=body.parado, texto=body.texto, error=body.error, sesion=body.sesion,
                con={"modelo": nombre_de(body.modelo), "esfuerzo": body.esfuerzo, "s": body.s, "porque": (e.get("con") or {}).get("porque")})
    return {"ok": True}


def _quitar_vivo(clave: str) -> None:
    global _vivo_rev
    with _lock:
        if _vivos.pop(clave, None) is not None:
            _vivo_rev += 1


def _acabar(e: dict[str, Any], *, ok: bool, parado: bool = False, texto: str | None = None, error: dict[str, str] | None = None,
            sesion: str | None = None, con: dict[str, Any] | None = None) -> None:
    """Con el cerrojo de la charla cogido."""
    _quitar_vivo(e["id"])
    _parar.discard(e["id"])
    charla.cerrar_pasos(e["id"])
    doc = charla.ultima_pieza(e["id"])
    dicho = (texto or "Hecho.") if ok else "Parado. Lo que llevaba hecho sigue ahí." if parado and doc else "Parado." if parado else (error or {}).get("texto") or "Se cortó antes de acabar."
    if e["de"] == "idea":
        e |= {"estado": "hecho" if ok else "parado" if parado else "fallo", "mensaje": dicho, "documento_id": doc, "sesion": sesion, "con": con, "fin": time.time()}
        hermanas = [x for x in charla._todas() if x.get("padre") == e["padre"]]
        if all(x["estado"] != "en_ello" for x in hermanas):
            padre = next((x for x in charla._todas() if x["id"] == e["padre"]), None)
            if padre is not None:
                padre |= {"estado": "hecho", "mensaje": "Elige una."}
        if (error or {}).get("tipo"):
            e["fallo"] = error["tipo"]  # type: ignore[index]
        charla._cambio(e["hilo"])
    else:
        charla.hablar(e, dicho, hecho=True, documento_id=doc, con=con, fallo=None if ok or parado else (error or {}).get("tipo") or "otro", parado=parado)
        f = charla.ficha(e["hilo"])
        f["fallo"] = not ok and not parado and (error or {}).get("tipo") == "otro"
        if sesion:
            f.update(sesion=sesion, aparte=False)
            for x in charla._todas():  # lo que llegó de otra conversación ya se le ha contado
                if x["hilo"] == e["hilo"]:
                    x.pop("ajeno", None)
        charla._cambio(e["hilo"])
        charla.asentar(e, doc, sesion)


# ------------------------------------------------------------ la página
@router.get("/agente/claude")
def ver() -> dict[str, Any]:
    with _lock:
        a = ajustes()
        cuenta = _motor.get("cuenta") or {}
        return {"instalado": instalado(), "conectado": conectado(), "listo": listo(), "version": _motor.get("version"),
                "visto_t": _motor.get("visto_t"), "bajando": _motor.get("bajando"), "aviso": _motor.get("aviso"),
                "cuenta": {k: cuenta.get(k) for k in ("tipo", "vale", "plan", "caduca")}, "modelos": _motor.get("modelos") or [], "uso": _motor.get("uso") or {},
                "ajustes": {k: a[k] for k in ("auto", "modelo", "esfuerzo")}, "ahora": time.time()}


class _AjustesBody(BaseModel):
    auto: bool
    modelo: str | None = Field(default=None, max_length=80, pattern=r"^[A-Za-z0-9._\[\]-]+$")
    esfuerzo: Literal["low", "medium", "high", "xhigh", "max"] | None = None


@router.put("/agente/claude/ajustes", dependencies=[Depends(auth.requiere_token)])
def ajustar(body: _AjustesBody) -> dict[str, Any]:
    conocidos = {m["id"] for m in _motor.get("modelos") or []}
    if body.modelo and conocidos and body.modelo not in conocidos:
        raise HTTPException(422, "ese modelo no está en tu cuenta")
    _guardar(auto=body.auto, **({"modelo": body.modelo} if body.modelo else {}), **({"esfuerzo": body.esfuerzo} if body.esfuerzo else {}))
    eventos.publicar("agente_claude", "claude")
    return ver()


@router.get("/agente/vivo")
def leer_vivo() -> dict[str, Any]:
    with _lock:
        return {"rev": _vivo_rev, "ahora": time.time(), "vivos": {k: dict(v) for k, v in _vivos.items()}}


class _PararBody(BaseModel):
    encargo: str | None = Field(default=None, pattern=_ENCARGO.pattern)
    hilo: str | None = Field(default=None, max_length=128, pattern=charla._ID)


@router.post("/agente/claude/parar", dependencies=[Depends(auth.requiere_token)])
def parar(body: _PararBody) -> dict[str, int]:
    """Para uno, los de una conversación o todo lo que tenga entre manos. Lo que esperaba turno también se retira."""
    with charla._lock, _lock:
        n = 0
        hilo = charla.el_hilo(body.hilo) if body.hilo else None
        for e in charla._todas():
            if (body.encargo and e["id"] != body.encargo) or (hilo and e["hilo"] != hilo):
                continue
            if e.get("motor") and e.get("estado") == "en_ello" and not e.get("ideas") and not e.get("con_otro"):
                _parar.add(e["id"])
                n += 1
            elif e["de"] == "persona" and e.get("estado") == "pendiente":
                e |= {"estado": "hecho", "mensaje": "Retirado."}
                charla._cambio(e["hilo"])
                n += 1
    return {"parados": n}


@router.post("/agente/idea/{clave}/elegir", dependencies=[Depends(auth.requiere_token)])
def elegir(clave: str) -> dict[str, Any]:
    """Se sigue con esa: la conversación pasa a ser la suya y continúa donde la dejó ese Claude. Las otras quedan en borradores."""
    with charla._lock:
        e = next((x for x in charla._todas() if x["id"] == clave and x["de"] == "idea"), None)
        if e is None or not e.get("documento_id"):
            raise HTTPException(404, "esa idea ya no está")
        for x in charla._todas():
            if x.get("padre") == e["padre"]:
                x["elegida"] = x is e
        hilo, doc = e["hilo"], e["documento_id"]
        if hilo != doc:
            otra = next((x for x in charla._todas() if x.get("padre") == e["padre"] and x.get("documento_id") == hilo), None)
            if otra is not None and any(x["hilo"] == hilo and x["de"] == "persona" and x["t"] > e["t"] for x in charla._todas()):
                charla._enlazar(doc, hilo, "viene", e["sobre"])  # con la de antes ya se siguió hablando: esa charla se queda con ella
            elif otra is not None or not charla.es_pieza(hilo):
                charla.pasar(hilo, doc)
            else:  # se pidieron desde otra pieza, que conserva su conversación
                charla.pasar(hilo, doc, charla._turno(e["padre"]))
                charla._enlazar(hilo, doc, "sigue", e["sobre"])
            if e.get("sesion"):
                charla.ficha(doc).update(sesion=e["sesion"], aparte=False, fallo=False)
        charla._cambio(hilo, doc)
        return {"documento_id": doc, "sobre": e["sobre"]}


class _CuentaBody(BaseModel):
    que: Literal["entrar", "codigo", "dejar", "salir", "actualizar"]
    codigo: str | None = Field(default=None, min_length=4, max_length=600, pattern=r"^[\x21-\x7e]+$")


@router.post("/agente/claude/cuenta", dependencies=[Depends(auth.requiere_token)])
async def cuenta(body: _CuentaBody) -> dict[str, Any]:
    """Conectar Forja con su propia sesión. Pide la clave de Forja: aquí se decide con qué cuenta se gasta."""
    global _orden
    if not conectado():
        raise HTTPException(409, "el Claude de Forja no está en marcha")
    if body.que == "codigo" and not body.codigo:
        raise HTTPException(422, "pega el código")
    with _lock:
        _orden = {"id": uuid.uuid4().hex[:12], "que": body.que, "codigo": body.codigo, "t": time.monotonic()}
        _motor["entrar"] = {}
    eventos.publicar("agente_claude", "claude")
    if body.que not in ("entrar", "codigo"):
        return {"ok": True}
    limite = time.monotonic() + (20 if body.que == "entrar" else 45)
    while time.monotonic() < limite:
        await asyncio.sleep(0.25)
        e = _motor.get("entrar") or {}
        if body.que == "entrar" and e.get("enlace"):
            return {"ok": True, "enlace": e["enlace"]}
        if body.que == "codigo" and e.get("resultado"):
            if e["resultado"] == "bien":
                return {"ok": True}
            raise HTTPException(422, "Claude no aceptó ese código. Abre Claude otra vez y copia el código nuevo.")
    raise HTTPException(504, "Claude no contestó a tiempo. Prueba de nuevo.")
