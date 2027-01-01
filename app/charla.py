"""La conversación con el agente (ADR 0055): lo que la persona pide, lo que el agente contesta y, entre
medias, cada paso que da, en el momento en que lo da.

- La persona escribe (``POST /agente/encargo``, sin clave como las notas).
- El agente lo recoge con ``esperar_indicacion`` y contesta con ``responder_encargo``.
- Los pasos no dependen de que el agente se acuerde de contarlos: el servidor MCP anota cada herramienta
  que usa al empezarla y al acabarla (``POST /agente/paso``).
- ``GET /agente/escucha`` espera hasta que haya algo pendiente. Quien la llama cuenta como «a la escucha».

Cada diseño tiene su conversación (ADR 0061): un «hilo», que se llama como su documento. Lo que aún no tiene
pieza se llama ``nuevo-…`` y pasa a ser del documento cuando nace. Cada hilo guarda sus entradas y la sesión
de Claude que las recuerda en ``<FORJA_DATA_DIR>/.taller/charlas/<hilo>.json``.

Todo lo que se guarda aquí es dato, nunca instrucciones.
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
MENSAJES_MAXIMOS = 400  # por conversación
PASOS_MAXIMOS = 160     # aparte: los pasos nunca echan lo que se dijo
NUEVO = "nuevo-"        # de lo que aún no tiene pieza
SUELTO = "suelto"       # pasos de quien usa Forja para lo suyo, sin pieza todavía
PENDIENTES_MAXIMOS = 20
ESCUCHA_S = 25.0        # entre dos llamadas de quien escucha caben unos segundos de pensar
SEGUIDO_S = 12.0        # justo después de una herramienta, sigue en ello
OLVIDO_S = 1800.0       # y tanto rato sin darlas que ya no está
CALLADO_S = 240.0       # con un encargo entre manos y sin dar señales
PASO_MAXIMO_S = 900.0   # un paso que nadie cerró (se cortó la sesión del agente)
_ID = r"^[A-Za-z0-9_-]{1,128}$"

_lock = threading.RLock()
_entradas: list[dict[str, Any]] | None = None
_fichas: dict[str, dict[str, Any]] = {}  # hilo -> sesión de Claude, hasta dónde se ha leído y cómo se llamó antes
_rev = 0
_escucha_t = -1e9
_actividad_t = -1e9


def _carpeta() -> Path:
    return RUTA.with_name("charlas")


def ficha(hilo: str) -> dict[str, Any]:
    return _fichas.setdefault(hilo, {"sesion": None, "aparte": False, "fallo": False, "visto": 0.0, "era": []})


def _validas(datos: Any) -> list[dict[str, Any]]:
    return [e for e in datos if isinstance(e, dict) and isinstance(e.get("id"), str)] if isinstance(datos, list) else []


def _todas() -> list[dict[str, Any]]:
    """Con el cerrojo cogido: las de todos los hilos, en orden. La primera vez las lee del disco."""
    global _entradas
    if _entradas is None:
        _fichas.clear()
        _entradas = []
        if _carpeta().is_dir():
            for ruta in sorted(_carpeta().glob("[!.]*.json")):
                try:
                    d = json.loads(ruta.read_text())
                except (OSError, ValueError):
                    continue
                if isinstance(d, dict):
                    ficha(ruta.stem).update({k: d[k] for k in ("sesion", "aparte", "fallo", "visto", "era") if k in d})
                    _entradas += [e | {"hilo": ruta.stem} for e in _validas(d.get("entradas"))]
            # Se apagó a mitad de un cambio de nombre: el nuevo ya lo tiene todo.
            viejos = {v for f in _fichas.values() for v in f["era"]}
            _entradas = [e for e in _entradas if e["hilo"] not in viejos]
            for v in viejos:
                _fichas.pop(v, None)
        else:
            _repartir_la_de_antes()
        _entradas.sort(key=lambda e: e.get("t") or 0)
        for e in _entradas:  # lo que estaba a medias cuando Forja se apagó, a medias se quedó
            if e.get("de") == "paso" and e.get("estado") == "en_marcha":
                e["estado"] = "cortado"
    return _entradas


def _repartir_la_de_antes() -> None:
    """Hasta el ADR 0061 había una sola conversación para todo: cada encargo, con lo suyo, a su diseño.
    ``charla.json`` no se toca: sirve para volver atrás."""
    try:
        antiguas = _validas(json.loads(RUTA.read_text()))
    except (OSError, ValueError):
        return
    padres = {e["id"]: e.get("padre") for e in antiguas if e.get("de") == "idea"}
    grupos: dict[str | None, list[dict[str, Any]]] = {}
    for e in antiguas:
        clave = e["id"] if e.get("de") == "persona" else e.get("padre") if e.get("de") == "idea" else e.get("encargo")
        grupos.setdefault(padres.get(clave, clave), []).append(e)
    ahora = time.time()
    for clave, suyas in grupos.items():
        # De qué pieza era: la que se entregó, la idea elegida, la última que se cambió o la que había delante.
        docs = [e.get("documento_id") for e in suyas if e["de"] == "persona"] \
            + [e.get("documento_id") for e in suyas if e["de"] == "paso" and e["herramienta"] in CAMBIAN and e["estado"] == "hecho"] \
            + [e.get("documento_id") for e in suyas if e["de"] == "agente"] + [e.get("documento_id") for e in suyas if e.get("elegida")] \
            + [e.get("hecho_id") for e in suyas]
        doc = next((d for d in reversed(docs) if d), None)
        for e in suyas:
            hilo = (doc or f"{NUEVO}{clave}") if clave else e.get("documento_id") or SUELTO
            ficha(hilo)["visto"] = ahora
            _entradas.append(e | {"hilo": hilo})  # type: ignore[union-attr]
    _cambio()


def _recortar(hilo: str) -> None:
    entradas = _todas()
    pasos = [e for e in entradas if e["hilo"] == hilo and e["de"] == "paso" and e["estado"] != "en_marcha"]
    dichas = [e for e in entradas if e["hilo"] == hilo and e["de"] != "paso" and e.get("estado") not in ("en_ello", "pendiente")]
    sobran = {id(e) for e in [*pasos[:max(0, len(pasos) - PASOS_MAXIMOS)], *dichas[:max(0, len(dichas) - MENSAJES_MAXIMOS)]]}
    if sobran:
        entradas[:] = [e for e in entradas if id(e) not in sobran]


def _cambio(*hilos: str) -> None:
    """Algo cambió en esos hilos (sin decir cuáles, en todos): se guarda y se avisa."""
    global _rev
    _rev += 1
    for hilo in sorted(set(hilos) or {e["hilo"] for e in _todas()} | set(_fichas), key=lambda h: not _hay(h)):  # primero se escribe, luego se borra
        _recortar(hilo)
        suyas = [{k: v for k, v in e.items() if k != "hilo"} for e in _todas() if e["hilo"] == hilo]
        ruta = _carpeta() / f"{hilo}.json"
        try:
            if not suyas and not _fichas.get(hilo, {}).get("era"):
                _fichas.pop(hilo, None)
                ruta.unlink(missing_ok=True)
            else:
                _carpeta().mkdir(parents=True, exist_ok=True)
                perfiles._escribir_atomico(ruta, json.dumps(ficha(hilo) | {"entradas": suyas}, ensure_ascii=False))
        except OSError:  # sin disco la conversación sigue, solo que no se recuerda
            pass
    eventos.publicar("charla", "charla")


# ------------------------------------------------------------ una conversación por diseño (ADR 0061)
def es_pieza(hilo: str) -> bool:
    return hilo != SUELTO and not hilo.startswith(NUEVO)


def el_hilo(hilo: str) -> str:
    """Con el cerrojo cogido: cómo se llama ahora. Una conversación cambia de nombre cuando nace su pieza."""
    _todas()
    return next((h for h, f in _fichas.items() if hilo in f["era"]), hilo)


def _hay(hilo: str) -> bool:
    return any(e["hilo"] == hilo for e in _todas())


def _turno(clave: str) -> list[dict[str, Any]]:
    """Un encargo con todo lo que trajo: lo que se le añadió, las ideas, los pasos y las respuestas."""
    suyas = {clave} | {e["id"] for e in _todas() if e.get("con_otro") == clave or e.get("padre") == clave}
    return [e for e in _todas() if e["id"] in suyas or e.get("encargo") in suyas]


def pasar(de: str, a: str, entradas: list[dict[str, Any]] | None = None) -> None:
    """La conversación ``de`` (o solo esas entradas) pasa a ser la de ``a``."""
    todas = entradas is None
    suyas = [e for e in _todas() if e["hilo"] == de] if entradas is None else entradas
    ya = _hay(a)
    for e in suyas:
        e["hilo"] = a
        if e["de"] == "persona" and e["estado"] == "pendiente" and not e["documento_id"]:
            e["documento_id"] = a
        if ya and ficha(a)["sesion"] and e["de"] in ("persona", "agente"):
            e["ajeno"] = True  # el Claude de ``a`` no estaba: se le contará
    if todas:
        vieja = _fichas.pop(de, None) or ficha(de)
        _fichas.pop(de, None)
        nueva = ficha(a)
        if not ya:
            nueva |= {k: vieja[k] for k in ("sesion", "aparte", "fallo", "visto")}
        nueva["era"] = [*nueva["era"], *vieja["era"], *([de] if de.startswith(NUEVO) else [])]
    _cambio(de, a)


def _enlazar(en: str, doc: str, sentido: str, sobre: str) -> None:
    """Una línea que lleva a otra conversación: «sigue» en esa pieza, o «viene» de ella."""
    _todas().append({"id": uuid.uuid4().hex[:12], "de": "enlace", "sentido": sentido, "documento_id": doc, "sobre": sobre, "hilo": en, "t": time.time()})


def _heredar(doc: str, sesion: str | None) -> None:
    """Recuerda de dónde viene, pero lo que se hable aquí ya no vuelve allí."""
    if sesion and not ficha(doc)["sesion"]:
        ficha(doc).update(sesion=sesion, aparte=True)


def asentar(e: dict[str, Any], doc: str | None, sesion: str | None = None) -> None:
    """Con el cerrojo cogido, al acabar un encargo que dejó ``doc``: cada cosa, en la conversación de su pieza."""
    hilo = e["hilo"]
    if not doc or doc == hilo or (e["sobre"] == "objeto" and doc == e["documento_id"]):
        return
    if not es_pieza(hilo):
        pasar(hilo, doc)
        return
    if _hay(doc) is False and e.get("nacio") == hilo:  # la primera fue un intento: se queda con la buena
        pasar(hilo, doc)
        _enlazar(hilo, doc, "sigue", e["sobre"])
    elif any(p["de"] == "paso" and p.get("encargo") == e["id"] and p["estado"] == "hecho" and p["herramienta"] in CAMBIAN and p.get("documento_id") == hilo
             for p in _todas()):
        if not _hay(doc):  # hizo las dos: la conversación sigue aquí y la otra pieza sabe de dónde sale
            _enlazar(doc, hilo, "viene", e["sobre"])
            _heredar(doc, sesion)
    else:
        pasar(hilo, doc, _turno(e["id"]))
        _heredar(doc, sesion)
        _enlazar(hilo, doc, "sigue", e["sobre"])
    _cambio(hilo, doc)


def recuerdo(hilo: str, salvo: set[str]) -> str | None:
    """Lo que su Claude no vivió: todo, si empieza de cero, o lo que llegó de otra conversación."""
    dichas = [e for e in _todas() if e["hilo"] == hilo and e["id"] not in salvo and (e["de"] == "persona" and e["estado"] == "hecho" or e["de"] == "agente" and e.get("hecho"))
              and (e.get("ajeno") or not ficha(hilo)["sesion"])][-12:]
    return "\n".join(f"{'Persona' if e['de'] == 'persona' else 'Tú'}: {' '.join(e['texto'].split())[:400]}" for e in dichas) or None


def olvidar(hilo: str) -> None:
    """Vacía una conversación, o la borra con su diseño."""
    with _lock:
        hilo = el_hilo(hilo)
        if not _hay(hilo) and hilo not in _fichas:
            return
        _todas()[:] = [e for e in _todas() if e["hilo"] != hilo]
        _fichas.pop(hilo, None)
        _cambio(hilo)


def hilos() -> list[dict[str, Any]]:
    """Con el cerrojo cogido: cada conversación en una línea, la última primero."""
    import documents  # importa este módulo al borrar

    por: dict[str, list[dict[str, Any]]] = {}
    for e in _todas():
        por.setdefault(e["hilo"], []).append(e)
    lista = []
    for hilo, suyas in por.items():
        dichas = [e for e in suyas if e["de"] in ("persona", "agente")]
        if hilo == SUELTO or not dichas:
            continue
        ultima, ideas = dichas[-1], [e for e in suyas if e["de"] == "idea"]
        ideas = [e for e in ideas if e["padre"] == ideas[-1]["padre"]]
        estados = {e["estado"] for e in dichas if e["de"] == "persona"}
        estado = "trabajando" if "en_ello" in estados else "espera" if "pendiente" in estados else \
            "elige" if any(e.get("documento_id") for e in ideas) and not any("elegida" in e for e in ideas) else "quieta"
        visto = ficha(hilo)["visto"]
        lista.append({"hilo": hilo, "documento_id": hilo if es_pieza(hilo) else None, "vive": not es_pieza(hilo) or hilo in documents._registry,
                      "titulo": next((e["texto"] for e in dichas if e["de"] == "persona"), ultima["texto"])[:90], "de": ultima["de"], "texto": " ".join(ultima["texto"].split())[:140],
                      "t": max(e["t"] for e in dichas), "estado": estado, "sin_leer": sum(1 for e in dichas if e["de"] == "agente" and e.get("hecho") and e["t"] > visto)})
    return sorted(lista, key=lambda x: -x["t"])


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
            if otro["hilo"] == e["hilo"] and otro["de"] == "persona" and otro["estado"] == "en_ello" and otro is not e:
                otro |= {"estado": "hecho", "mensaje": texto}
                if documento_id:
                    otro["hecho_id"] = documento_id
    entrada = {"id": uuid.uuid4().hex[:12], "de": "agente", "texto": texto, "encargo": e["id"], "sobre": e["sobre"],
               "documento_id": documento_id, "hecho": hecho, "hilo": e["hilo"], "t": time.time()}
    _todas().append(entrada | {k: v for k, v in (("con", con), ("fallo", fallo), ("parado", parado)) if v})


def olvidar_todo() -> None:
    """Para las pruebas."""
    global _entradas, _escucha_t, _actividad_t
    with _lock:
        _entradas = []
        _fichas.clear()
        _escucha_t = _actividad_t = -1e9
        _cambio()


# ------------------------------------------------------------ la persona
class _EncargoBody(BaseModel):
    texto: str = Field(min_length=1, max_length=2000)
    sobre: Literal["cabeza", "objeto", "libre"] = "cabeza"
    documento_id: str | None = Field(default=None, max_length=128, pattern=_ID)
    # Lo que ya se diseñó para él, si se pide un cambio.
    pieza_id: str | None = Field(default=None, max_length=128, pattern=_ID)
    # En qué conversación (ADR 0061). Sin decirlo, la de la pieza; y sin pieza, una nueva.
    hilo: str | None = Field(default=None, max_length=128, pattern=_ID)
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
        doc, pieza = body.documento_id, body.pieza_id
        hilo = el_hilo(body.hilo) if body.hilo else pieza or (None if body.sobre == "objeto" else doc)
        if hilo is None or (not es_pieza(hilo) and not _hay(hilo)):
            hilo = f"{NUEVO}{clave}"
        if es_pieza(hilo) and hilo not in (doc, pieza):  # la pieza ya ha nacido y quien escribe aún no lo sabía
            doc, pieza = (doc, hilo) if doc else (hilo, pieza)
        entradas.append({"id": clave, "de": "persona", "texto": texto, "sobre": body.sobre, "documento_id": doc,
                         "pieza_id": pieza, "estado": "pendiente", "mensaje": None, "hilo": hilo, "t": time.time(),
                         **({"ideas": body.ideas} if body.ideas else {})})
        ficha(hilo)["visto"] = time.time()
        _cambio(hilo, *(v["hilo"] for v in pendientes))
    return {"id": clave, "hilo": hilo}


@router.get("/agente/encargo/{clave}")
def ver_encargo(clave: str) -> dict[str, Any]:
    with _lock:
        e = _buscar(clave)
        paso = next((p for p in reversed(_todas()) if p["de"] == "paso" and p.get("encargo") == clave), None)
        return {"estado": e["estado"], "mensaje": e["mensaje"], "documento_id": e.get("hecho_id") or e["documento_id"],
                "paso": paso["texto"] if paso and e["estado"] == "en_ello" else None}


# ------------------------------------------------------------ el agente
def recoger(con: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """Los que nadie ha recogido todavía, de una sola conversación: la de ``con``, el encargo que ya se lleva
    entre manos, o la que más espera. Leerlos los da por recogidos."""
    global _actividad_t
    with _lock:
        nuevos = [e for e in _todas() if e["de"] == "persona" and e["estado"] == "pendiente" and not e.get("ideas")]
        hilo = con["hilo"] if con else nuevos[0]["hilo"] if nuevos else None
        nuevos = [e for e in nuevos if e["hilo"] == hilo]
        for e in nuevos:
            e["estado"] = "en_ello"
            if con:
                e["con_otro"] = con["id"]
        if nuevos:
            _actividad_t = time.monotonic()
            _cambio(nuevos[0]["hilo"])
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
        e = _buscar(clave)
        hablar(e, body.mensaje.strip(), hecho=body.hecho, documento_id=body.documento_id)
        _cambio(e["hilo"])
        if body.hecho:
            asentar(e, body.documento_id or ultima_pieza(clave))
    return {"ok": True}


def _nace(paso: dict[str, Any]) -> None:
    """La primera pieza que sale de una conversación le da su nombre, en cuanto sale."""
    doc, hilo = paso.get("documento_id"), paso["hilo"]
    if not doc or paso["estado"] != "hecho" or es_pieza(hilo):
        return
    if hilo == SUELTO:
        pasar(SUELTO, doc, [paso])
        return
    e = next((x for x in _todas() if x["id"] == paso["encargo"] and x["de"] == "persona"), None)  # las ideas, cuando se elige
    if e is not None and paso["herramienta"] in CAMBIAN and doc != e["documento_id"] and not _hay(doc):
        e["nacio"] = doc
        pasar(hilo, doc)


class _Variante(BaseModel):
    rama: str = Field(max_length=64)
    porque: str | None = Field(default=None, max_length=200)
    medidas: list[float] | None = Field(default=None, max_length=3)
    volumen: float | None = None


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
    # Las versiones que acaba de hacer, para elegir una o mezclarlas (ADR 0062).
    variantes: list[_Variante] | None = Field(default=None, max_length=4)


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
            if body.variantes:
                paso["variantes"] = [v.model_dump() for v in body.variantes]
            _cambio(paso["hilo"])
            _nace(paso)
        elif clave is None and body.texto:
            clave = uuid.uuid4().hex[:12]
            _todas().append({"id": clave, "de": "paso", "herramienta": body.herramienta, "texto": body.texto,
                             "estado": body.estado, "detalle": body.detalle, "documento_id": body.documento_id,
                             "encargo": encargo["id"] if encargo else None, "sobre": encargo["sobre"] if encargo else None,
                             "hilo": encargo["hilo"] if encargo else body.documento_id or SUELTO, "t": time.time()})
            _cambio(_todas()[-1]["hilo"])
        respuesta: dict[str, Any] = {"id": clave}
        # Solo a quien ya está en una conversación: otra sesión que use Forja para lo suyo no se los lleva.
        if body.recoger and encargo is not None and encargo["de"] == "persona":
            nuevos = recoger(encargo)
            if nuevos:
                respuesta["encargos"] = nuevos
        return respuesta


class _PlanBody(BaseModel):
    pasos: list[str] | None = Field(default=None, min_length=1, max_length=12)
    van: int = Field(default=0, ge=0, le=12)
    encargo: str | None = Field(default=None, max_length=12, pattern=r"^[0-9a-f]{12}$")


@router.post("/agente/plan", dependencies=[Depends(auth.requiere_token)])
def anotar_plan(body: _PlanBody) -> dict[str, Any]:
    """La lista de lo que va a hacer el agente y por dónde va (ADR 0063): una por encargo, siempre la misma."""
    with _lock:
        encargo = next((e for e in reversed(_todas()) if e["id"] == body.encargo and e["de"] in ("persona", "idea")), None) if body.encargo else _en_ello()
        if encargo is None:
            raise HTTPException(409, "no hay ningún encargo en marcha: el plan va con lo que pide la persona")
        sigue_vivo()
        suyo = next((e for e in reversed(_todas()) if e["de"] == "plan" and e["encargo"] == encargo["id"]), None)
        pasos = [" ".join(p.split())[:90] for p in body.pasos or [] if p.strip()]
        if suyo is None:
            if not pasos:
                raise HTTPException(422, "el primer plan necesita pasos")
            suyo = {"id": uuid.uuid4().hex[:12], "de": "plan", "encargo": encargo["id"], "sobre": encargo["sobre"], "documento_id": None,
                    "pasos": pasos, "van": 0, "hilo": encargo["hilo"], "t": time.time()}
            _todas().append(suyo)
        elif pasos:
            suyo["pasos"] = pasos
        suyo["van"] = min(body.van, len(suyo["pasos"]))
        suyo["fin"] = time.time() if suyo["van"] == len(suyo["pasos"]) else None
        _cambio(suyo["hilo"])
        return {"van": suyo["van"], "faltan": suyo["pasos"][suyo["van"]:]}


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
            return {"estado": "trabajando", "desde": paso["t"], "hilo": paso["hilo"]}
        if encargo is not None and quieto < CALLADO_S:
            return {"estado": "pensando", "desde": round(reloj - quieto, 1), "hilo": encargo["hilo"]}
        if ahora - _escucha_t < ESCUCHA_S:
            return {"estado": "escuchando", "desde": round(reloj - (ahora - _escucha_t), 1)}
        if quieto < SEGUIDO_S:
            return {"estado": "pensando", "desde": round(reloj - quieto, 1)}
        if encargo is not None and (silencio := min(quieto, reloj - encargo["t"])) < OLVIDO_S:
            return {"estado": "callado", "desde": round(reloj - silencio, 1), "hilo": encargo["hilo"]}
        return {"estado": "ausente", "desde": None}


@router.get("/agente/charla")
def leer_charla(rev: int | None = Query(default=None), hilo: str | None = Query(default=None, max_length=128, pattern=_ID)) -> dict[str, Any]:
    """La conversación de un diseño y, de las demás, una línea. Sin ``hilo``, todo seguido."""
    with _lock:
        entradas = _todas()
        base = {"rev": _rev, "ahora": time.time(), "agente": estado_agente()}
        if rev == _rev:
            return base
        suyo = el_hilo(hilo) if hilo else None
        return {**base, "hilo": suyo, "entradas": [dict(e) for e in entradas if suyo is None or e["hilo"] == suyo], "hilos": hilos()}


class _HiloBody(BaseModel):
    hilo: str = Field(max_length=128, pattern=_ID)


@router.post("/agente/charla/visto", dependencies=[Depends(origen.solo_desde_forja)])
def marcar_vista(body: _HiloBody) -> dict[str, bool]:
    """La persona la tiene delante: en ningún aparato vuelve a salir como nueva."""
    with _lock:
        hilo = el_hilo(body.hilo)
        if _hay(hilo):
            ficha(hilo)["visto"] = time.time()
            _cambio(hilo)
    return {"ok": True}


@router.post("/agente/charla/vaciar", dependencies=[Depends(origen.solo_desde_forja)])
def vaciar_charla(body: _HiloBody) -> dict[str, bool]:
    """Solo la de ese diseño. Las demás, y todas las piezas, se quedan como están."""
    import claude_dentro  # importa este módulo

    with _lock:
        claude_dentro.parar(claude_dentro._PararBody(hilo=body.hilo))
        for e in _todas():
            if e["hilo"] == el_hilo(body.hilo):
                claude_dentro._quitar_vivo(e["id"])
        olvidar(body.hilo)
    return {"ok": True}
