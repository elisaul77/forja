"""Lo que el agente necesita para colaborar y no solo modelar.

- **Presencia**: el visor cuenta qué documento hay delante, qué pieza está
  seleccionada y desde dónde se mira (`POST /agente/presencia`, sin token como
  las notas: contenido de editor acotado; solo vive en memoria).
- **Señal**: el agente le enseña algo al usuario (`POST /agente/senal`, con
  token): resaltar una pieza, mirar desde una vista, un mensaje corto. El
  evento SSE solo lleva el id del documento; el visor pide el contenido.
- **Taller**: lo aprendido al imprimir (holguras, reglas, medidas reales),
  guardado en `<FORJA_DATA_DIR>/.taller/memoria.json`.
- **Resistencia** y **montaje**: las dos páginas web, como datos compactos.
- **Rasgos** y **desviación**: para editar un STL. Qué planos y cilindros tiene
  una malla, y cuánto se parece una pieza a la plantilla de la que sale.

Todo lo que se guarda aquí es dato del usuario o del agente, nunca
instrucciones: los textos se devuelven tal cual y no se ejecutan.
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

import numpy as np
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

import assemblies
import auth
import cabeza_viva
import charla
import objeto_real
import origen
import design_geometry as geo
import documents
import eventos
import desviacion
import malla_script
import montaje
import parametros
import perfiles
import rasgos_malla
import resistencia

router = APIRouter()

_ID_DOC = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
Vec3 = tuple[float, float, float]

# ------------------------------------------------------------ presencia
PRESENCIA_CADUCA_S = 120.0
_presencia: dict[str, Any] | None = None
_senal: dict[str, Any] | None = None
_lock = threading.Lock()
# ADR 0055: «enviada» no es «vista». Se espera un momento a que la página la recoja y se dice la verdad.
VISTA_ESPERA_S = 2.5
SENAL_CADUCA_S = 60.0
SENAL_SIN_VER_S = 1800.0
_vista = threading.Condition(_lock)


class _Camara(BaseModel):
    posicion: Vec3
    objetivo: Vec3


class _PresenciaBody(BaseModel):
    documento_id: str | None = Field(default=None, max_length=128)
    pieza: str | None = Field(default=None, max_length=128)
    panel: str | None = Field(default=None, max_length=32)
    camara: _Camara | None = None


def _finitos(valores: Any) -> bool:
    return all(isinstance(v, (int, float)) and np.isfinite(v) and abs(v) < 1e7 for v in valores)


def _vista_con_nombre(posicion: Vec3, objetivo: Vec3) -> str:
    """De dónde mira la cámara, en palabras («desde arriba y de frente»)."""
    d = np.asarray(posicion, dtype=float) - np.asarray(objetivo, dtype=float)
    n = float(np.linalg.norm(d))
    if not n > 1e-9:
        return "sin definir"
    d /= n
    partes = []
    if abs(d[2]) > 0.35:
        partes.append("arriba" if d[2] > 0 else "abajo")
    if abs(d[1]) > 0.35:
        partes.append("el frente (−Y)" if d[1] < 0 else "atrás (+Y)")
    if abs(d[0]) > 0.35:
        partes.append("la derecha (+X)" if d[0] > 0 else "la izquierda (−X)")
    return "desde " + " y ".join(partes)


@router.post("/agente/presencia", dependencies=[Depends(origen.solo_desde_forja)])
def publicar_presencia(body: _PresenciaBody) -> dict[str, Any]:
    global _presencia
    if body.documento_id is not None and not _ID_DOC.match(body.documento_id):
        raise HTTPException(422, "documento_id inválido")
    if body.camara is not None and not _finitos([*body.camara.posicion, *body.camara.objetivo]):
        raise HTTPException(422, "cámara inválida")
    with _lock:
        _presencia = {**body.model_dump(), "t": time.monotonic()}
        pendiente = _senal["n"] if _senal and not _senal["recogida"] and time.monotonic() - _senal["t"] <= SENAL_SIN_VER_S else None
    # Segundo camino por si el aviso en vivo se perdió: la página ve aquí que hay algo que enseñar.
    return {"ok": True, **({"senal": pendiente} if pendiente else {})}


@router.get("/agente/presencia")
def leer_presencia() -> dict[str, Any]:
    with _lock:
        estado = dict(_presencia) if _presencia else None
    if estado is None or time.monotonic() - estado["t"] > PRESENCIA_CADUCA_S:
        return {"visor_abierto": False,
                "mensaje": "ningún visor ha informado en los últimos 2 minutos"}
    doc_id = estado["documento_id"]
    registro = documents._registry.get(doc_id) if doc_id else None
    respuesta: dict[str, Any] = {
        "visor_abierto": True,
        "hace_s": round(time.monotonic() - estado["t"], 1),
        "documento_id": doc_id if registro else None,
        "nombre": registro["nombre"] if registro else None,
        "pieza_seleccionada": estado["pieza"] if registro else None,
        "panel": estado["panel"],
    }
    if estado["camara"] and registro:
        camara = estado["camara"]
        respuesta["camara"] = {
            "posicion": [round(v, 1) for v in camara["posicion"]],
            "objetivo": [round(v, 1) for v in camara["objetivo"]],
            "mira": _vista_con_nombre(camara["posicion"], camara["objetivo"]),
        }
    return respuesta


# ------------------------------------------------------------ señal
VISTAS = {
    "isometrica": (1.0, -1.0, 0.75), "frontal": (0.0, -1.0, 0.0), "posterior": (0.0, 1.0, 0.0),
    "derecha": (1.0, 0.0, 0.0), "izquierda": (-1.0, 0.0, 0.0),
    "superior": (0.0, 0.0, 1.0), "inferior": (0.0, 0.0, -1.0),
}


class _SenalBody(BaseModel):
    documento_id: str = Field(max_length=128)
    pieza: str | None = Field(default=None, max_length=128)
    vista: Literal["isometrica", "frontal", "posterior", "derecha", "izquierda", "superior", "inferior"] | None = None
    mensaje: str | None = Field(default=None, max_length=300)
    # ADR 0054: en vez de abrirla en el banco, se la pone a la cabeza que hay delante.
    probar: Literal["puesto", "encima", "frente", "ojos", "nariz", "orejas", "objeto"] | None = None
    # Con ``probar: "objeto"``: el documento de lo escaneado, y para qué es la pieza.
    objeto_id: str | None = Field(default=None, max_length=128)
    uso: Literal["mesa", "pared", "puesto"] = "mesa"


@router.post("/agente/senal", dependencies=[Depends(auth.requiere_token)])
def enviar_senal(body: _SenalBody) -> dict[str, Any]:
    global _senal
    if body.documento_id not in documents._registry:
        raise HTTPException(404, "documento no encontrado")
    if body.pieza is not None and body.pieza not in documents._nombres_piezas(body.documento_id):
        raise HTTPException(422, f"pieza desconocida: {body.pieza}")
    if body.pieza is None and body.vista is None and body.probar is None and not (body.mensaje or "").strip():
        raise HTTPException(422, "indica al menos una pieza, una vista o un mensaje")
    if charla.por_elegir(body.documento_id):
        return {"enviada": False, "visor_abierto": True, "vista": False,
                "aviso": "es una de varias ideas entre las que la persona va a elegir: ya ve su foto, no hace falta enseñársela"}
    with _lock:
        _senal = {
            "n": uuid.uuid4().hex[:12],
            "documento_id": body.documento_id,
            "pieza": body.pieza,
            "vista": list(VISTAS[body.vista]) if body.vista else None,
            "mensaje": (body.mensaje or "").strip() or None,
            "probar": body.probar,
            "objeto_id": body.objeto_id if body.probar == "objeto" else None,
            "nombre": documents._registry[body.documento_id]["nombre"],
            "t": time.monotonic(),
            "recogida": False,
        }
        n = _senal["n"]
        visor = _presencia is not None and time.monotonic() - _presencia["t"] <= PRESENCIA_CADUCA_S
    eventos.publicar("senal_agente", body.documento_id)
    if not visor:
        return {"enviada": True, "visor_abierto": False, "vista": False,
                "aviso": "no hay ninguna página de Forja abierta: lo verá cuando la abra. Díselo por responder_encargo"}
    with _vista:
        vista = _vista.wait_for(lambda: _senal is None or _senal["n"] != n or _senal["recogida"], VISTA_ESPERA_S)
    if vista:
        return {"enviada": True, "visor_abierto": True, "vista": True}
    return {"enviada": True, "visor_abierto": True, "vista": False,
            "aviso": "la página está abierta pero aún no lo ha recogido (puede estar en segundo plano): "
                     "saldrá en cuanto vuelva. No digas que ya lo está viendo"}


@router.post("/agente/probar", dependencies=[Depends(auth.requiere_token)])
def probar_en_cabeza(body: _SenalBody) -> dict[str, Any]:
    """Enseña la pieza puesta y dice cómo queda. La comprobación es para lo modelado en su sitio
    (``probar: "puesto"``); en los demás sitios la coloca el visor y solo se enseña."""
    sitio = body.probar or "puesto"
    if sitio == "objeto":
        objeto = body.objeto_id or objeto_real.ultimo()
        if objeto is None or objeto == body.documento_id:
            raise HTTPException(422, "di en `objeto_id` el documento de lo escaneado")
        malla = documents.malla_de_documento(objeto)
        enviada = enviar_senal(body.model_copy(update={"probar": sitio, "objeto_id": objeto}))
        return {**enviada, **objeto_real.comprobar(documents.malla_de_documento(body.documento_id), malla, uso=body.uso)}
    enviada = enviar_senal(body.model_copy(update={"probar": sitio}))
    if sitio != "puesto":
        return enviada
    return {**enviada, **cabeza_viva.comprobar(documents.malla_de_documento(body.documento_id))}


@router.get("/agente/senal")
def leer_senal() -> dict[str, Any]:
    """La última señal. Quien la pide es la página: queda vista. Lo que nadie ha visto espera media hora."""
    with _vista:
        if _senal is None or time.monotonic() - _senal["t"] > (SENAL_CADUCA_S if _senal["recogida"] else SENAL_SIN_VER_S):
            return {"n": None}
        senal = {k: v for k, v in _senal.items() if k != "t"}
        _senal["recogida"] = True
        _vista.notify_all()
    return senal


# ------------------------------------------------------------ memoria de taller
TALLER_RUTA = Path(os.environ.get("FORJA_DATA_DIR", "/data/documentos")) / ".taller" / "memoria.json"
TALLER_MAX = 300
_lock_taller = threading.Lock()


class _TallerBody(BaseModel):
    tipo: Literal["holgura", "material", "regla", "medida"]
    texto: str = Field(min_length=1, max_length=500)
    material: str | None = Field(default=None, max_length=40)
    nominal_mm: float | None = Field(default=None, ge=0, le=100000)
    medido_mm: float | None = Field(default=None, ge=0, le=100000)
    documento_id: str | None = Field(default=None, max_length=128)


def _taller_cargar() -> list[dict[str, Any]]:
    try:
        datos = json.loads(TALLER_RUTA.read_text())
    except (OSError, ValueError):
        return []
    return datos if isinstance(datos, list) else []


def resumen_medidas(entradas: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Desvío medio (medido − nominal) de las medidas reales apuntadas, por material."""
    grupos: dict[str, list[float]] = {}
    for e in entradas:
        if e.get("tipo") == "medida" and e.get("nominal_mm") is not None and e.get("medido_mm") is not None:
            grupos.setdefault(e.get("material") or "sin material", []).append(e["medido_mm"] - e["nominal_mm"])
    if not grupos:
        return None
    return {m: {"medidas": len(v), "desvio_medio_mm": round(sum(v) / len(v), 3)} for m, v in grupos.items()}


@router.get("/taller")
def taller_leer() -> dict[str, Any]:
    with _lock_taller:
        entradas = _taller_cargar()
    return {"entradas": entradas, "desvios": resumen_medidas(entradas),
            "perfil_activo": perfiles.nombre_activo()}


@router.post("/taller", dependencies=[Depends(auth.requiere_token)])
def taller_anotar(body: _TallerBody) -> dict[str, Any]:
    if body.tipo == "medida" and (body.nominal_mm is None or body.medido_mm is None):
        raise HTTPException(422, "una medida necesita nominal_mm y medido_mm")
    if body.documento_id is not None and not _ID_DOC.match(body.documento_id):
        raise HTTPException(422, "documento_id inválido")
    entrada = {"id": uuid.uuid4().hex[:10],
               "fecha": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
               **{k: v for k, v in body.model_dump().items() if v is not None}}
    entrada["texto"] = body.texto.strip()
    with _lock_taller:
        entradas = _taller_cargar()
        if len(entradas) >= TALLER_MAX:
            raise HTTPException(422, f"la memoria de taller está llena ({TALLER_MAX}): borra entradas viejas")
        entradas.append(entrada)
        perfiles._escribir_atomico(TALLER_RUTA, json.dumps(entradas, ensure_ascii=False, indent=1))
    respuesta: dict[str, Any] = {"guardada": entrada}
    if body.tipo == "medida":
        desvio = round(body.medido_mm - body.nominal_mm, 3)
        respuesta["desvio_mm"] = desvio
        respuesta["lectura"] = (
            "sale como se modeló" if abs(desvio) < 0.05 else
            f"sale {abs(desvio):g} mm {'más grande' if desvio > 0 else 'más pequeña'} de lo modelado"
        )
    return respuesta


@router.delete("/taller/{entrada_id}", dependencies=[Depends(auth.requiere_token)])
def taller_borrar(entrada_id: str) -> dict[str, Any]:
    with _lock_taller:
        entradas = _taller_cargar()
        resto = [e for e in entradas if e.get("id") != entrada_id]
        if len(resto) == len(entradas):
            raise HTTPException(404, "entrada no encontrada")
        perfiles._escribir_atomico(TALLER_RUTA, json.dumps(resto, ensure_ascii=False, indent=1))
    return {"borrada": entrada_id, "quedan": len(resto)}


# ------------------------------------------------------------ resistencia y montaje
def _objetos(doc_id: str) -> dict[str, Any]:
    if doc_id not in documents._registry:
        raise HTTPException(404, "documento no encontrado")
    with parametros.bloqueo(doc_id):
        return geo.objects(doc_id)


def _vec(texto: str, nombre: str) -> list[float]:
    try:
        valores = [float(v) for v in texto.split(",")]
    except ValueError:
        valores = []
    if len(valores) != 3 or not _finitos(valores):
        raise HTTPException(422, f"{nombre} debe ser «x,y,z» en milímetros")
    return valores


@router.get("/documentos/{doc_id}/resistencia")
def consultar_resistencia(
    doc_id: str,
    a: str = Query(description="punto de sujeción x,y,z"),
    p: str = Query(description="punto de aplicación de la fuerza x,y,z"),
    kg: float = Query(default=5.0, gt=0, le=100000),
    direccion: str = Query(default="-z"),
    material: str = Query(default="PLA"),
    pieza: str | None = Query(default=None, max_length=128),
) -> dict[str, Any]:
    objetos = _objetos(doc_id)
    if pieza is None and len(objetos) == 1:
        pieza = next(iter(objetos))
    if pieza is None:
        raise HTTPException(422, f"indica la pieza: {', '.join(sorted(objetos))}")
    if pieza not in objetos:
        raise HTTPException(422, f"pieza desconocida: {pieza}")
    try:
        return {"pieza": pieza, **resistencia.informe(
            np.asarray(objetos[pieza].triangles), _vec(a, "a"), _vec(p, "p"), kg, direccion.lower(), material.upper())}
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get("/documentos/{doc_id}/montaje")
def consultar_montaje(doc_id: str) -> dict[str, Any]:
    objetos = _objetos(doc_id)
    piezas = [{"nombre": nombre, "min": [float(v) for v in malla.bounds[0]],
               "max": [float(v) for v in malla.bounds[1]], "volumen": abs(float(malla.volume))}
              for nombre, malla in objetos.items()]
    estado = assemblies.load(doc_id)
    uniones = estado["articulaciones"] if estado else []
    grupos = montaje.agrupar(montaje.orden(piezas, uniones), piezas)
    return {
        "criterio": "árbol de articulaciones" if uniones else "de abajo arriba (sin articulaciones definidas)",
        "piezas": len(piezas),
        "se_compran": sorted(p["nombre"] for p in piezas if montaje.es_tornilleria(p["nombre"])),
        "pasos": [{"n": i + 1, **g} for i, g in enumerate(grupos)],
        "manual_web": f"/static/manual.html?doc={doc_id}",
    }


# ------------------------------------------------------------ editar un STL
MAX_CARAS_RASGOS = 3_000_000  # solo se lee y se agrupa: aguanta más que una booleana
def _malla(doc_id: str) -> Any:
    if not _ID_DOC.match(doc_id) or doc_id not in documents._registry:
        raise HTTPException(404, "documento no encontrado")
    with parametros.bloqueo(doc_id):
        try:
            return documents.malla_de_documento(doc_id)
        except HTTPException:
            raise
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(422, f"no se pudo leer la geometría: {exc}") from exc


@router.get("/documentos/{doc_id}/rasgos")
def consultar_rasgos(doc_id: str) -> dict[str, Any]:
    """Planos y cilindros (agujeros y salientes) reconocidos en la malla del documento."""
    malla = _malla(doc_id)
    if len(malla.faces) > MAX_CARAS_RASGOS:
        raise HTTPException(422, f"la malla tiene {len(malla.faces)} triángulos; el máximo es {MAX_CARAS_RASGOS}")
    rasgos = rasgos_malla.detectar(malla)
    # `estanca` es estricta (una sola cáscara limpia); lo que decide si se puede
    # editar por script es que el motor de booleanas acepte la malla.
    solido, rotas = malla_script.descomponer(malla)
    rasgos["admite_booleanas"] = solido is not None
    if solido is None:
        rasgos["aviso"] = "malla abierta o no múltiple: hay que repararla antes de unir o restar"
    elif rotas:
        rotas.sort(key=lambda parte: -float(parte.area))
        rasgos["partes_rotas"] = {
            "cuantas": len(rotas),
            "cajas": [malla_script._caja_de(parte) for parte in rotas[:6]],
            "aviso": "estas zonas se conservan tal cual; unir o restar ahí da error hasta reparar la malla",
        }
    return rasgos


@router.get("/documentos/{doc_id}/desviacion")
def consultar_desviacion(
    doc_id: str,
    referencia: str = Query(max_length=128, description="id del documento plantilla"),
    tolerancia: float = Query(default=0.2, gt=0, le=50),
) -> dict[str, Any]:
    """Cuánto se aparta este documento de `referencia` (la plantilla), en mm."""
    if referencia == doc_id:
        raise HTTPException(422, "la referencia debe ser otro documento")
    try:
        return {"referencia": referencia, **desviacion.comparar(_malla(doc_id), _malla(referencia), tolerancia)}
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
