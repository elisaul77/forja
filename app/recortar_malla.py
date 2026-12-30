"""Corte exacto de una malla con un molde (ADR 0050).

El visor calcula qué material sobra sobre una rejilla de cubos; la forma que sale de ahí es
aproximada. Aquí se cruza con la pieza de verdad: las caras que se conservan son las suyas,
con sus agujeros y sus aristas, y solo los huecos nuevos son del molde. No guarda nada.
"""

from __future__ import annotations

import io

import numpy as np
import trimesh
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response

import documents
import malla_script
import origen

router = APIRouter()

ENTERA = 0.95  # parte del volumen que tiene que quedar en un solo cuerpo


def _leer(contenido: bytes, cual: str) -> trimesh.Trimesh:
    try:
        malla = trimesh.load(io.BytesIO(contenido), file_type="stl", force="mesh")
    except Exception as exc:  # noqa: BLE001 - un STL ilegible es un error de quien lo manda
        raise HTTPException(status_code=422, detail=f"No se pudo leer {cual}") from exc
    if not len(malla.faces):
        raise HTTPException(status_code=422, detail=f"No se pudo leer {cual}")
    return malla


def _solido(malla: trimesh.Trimesh):
    return malla_script.descomponer(malla)[0]


def _del_documento(doc_id: str, vista: trimesh.Trimesh):
    """La misma pieza en la malla de exportar, que sí cierra. La de ver no casa entre las caras de una rosca."""
    entera = documents.malla_de_documento(doc_id)
    partes = trimesh.graph.connected_components(
        entera.face_adjacency, nodes=np.arange(len(entera.faces)), min_len=4, engine="scipy"
    )
    if not len(partes):
        return None
    lejos = [np.abs(entera.triangles[p].reshape(-1, 3).min(axis=0) - vista.bounds[0]).max()
             + np.abs(entera.triangles[p].reshape(-1, 3).max(axis=0) - vista.bounds[1]).max() for p in partes]
    cual = int(np.argmin(lejos))
    if lejos[cual] > 0.01 * float(vista.scale):
        return None
    return _solido(entera.submesh([partes[cual]], append=True, repair=False))


def recortar(pieza: bytes, molde: bytes, documento: str | None = None) -> bytes:
    """`pieza` ∩ `molde`, en STL. Las migas sueltas se quitan; si se parte de verdad, es un error."""
    vista = _leer(pieza, "la pieza")
    entera = _solido(vista)
    if entera is None and documento:
        entera = _del_documento(documento, vista)
    hueco = _solido(_leer(molde, "el molde"))
    if entera is None or hueco is None:
        raise HTTPException(status_code=422, detail="La malla de la pieza está abierta: hay que repararla antes")
    cruce = entera ^ hueco
    cuerpos = cruce.decompose()
    if not cuerpos:
        raise HTTPException(status_code=422, detail="No queda nada de la pieza")
    mayor = max(cuerpos, key=lambda c: c.volume())
    if mayor.volume() < ENTERA * cruce.volume():
        raise HTTPException(status_code=422, detail="El corte la deja partida en trozos. Quita menos o protege la parte más fina")
    datos = mayor.to_mesh()
    return trimesh.Trimesh(np.asarray(datos.vert_properties)[:, :3], np.asarray(datos.tri_verts), process=False).export(file_type="stl")


@router.post("/mallas/recortar", dependencies=[Depends(origen.solo_desde_forja)])
async def recortar_malla(pieza: UploadFile = File(...), molde: UploadFile = File(...), documento: str | None = Form(default=None, max_length=64)) -> Response:
    """The part of `pieza` that lies inside `molde` (both STL). Nothing is stored.
    `documento`: where `pieza` comes from, to look it up there when its viewing mesh is open."""
    tope = documents._max_upload_bytes()
    a = await documents._read_upload_bounded(pieza, tope)
    b = await documents._read_upload_bounded(molde, tope)
    return Response(await run_in_threadpool(recortar, a, b, documento), media_type="model/stl", headers={"Cache-Control": "no-store"})
