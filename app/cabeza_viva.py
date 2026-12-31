"""El agente diseña sobre la cabeza de quien se está probando las piezas (ADR 0054).

El navegador cuenta qué cabeza hay delante con unos pocos números (los coeficientes de forma del
modelo GNM y su escala, ADR 0053: ninguna foto) y aquí, solo en memoria, se reconstruye para:

- dársela a los scripts que usan ``cabeza()`` (`con_cabeza`), que la guardan consigo;
- decirle al agente medidas y puntos (``GET /agente/cabeza``);
- comprobar una pieza puesta (``POST /agente/probar``): si atraviesa la piel, si entra al ponérsela,
  cuánto deja ver y cuánto pesa, y enseñarla en el visor y en el espejo del teléfono;
- recoger lo que la persona le pide desde el probador (``/agente/encargo``).

Ejes de Forja: X hacia la izquierda de la persona, -Y hacia donde mira, Z arriba; milímetros.
"""
from __future__ import annotations

import json
import re
import struct
import threading
import time
import uuid
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal

import numpy as np
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

import auth
import origen

router = APIRouter()

MODELO = Path(__file__).parent / "web" / "static" / "vendor" / "cara" / "cabeza.bin"
ZONA_OREJA = 8
ANGULOS, ALTURAS = 48, 30
VARIABLE = "CABEZA"
_USA_CABEZA = re.compile(r"(?<![\w.])cabeza\s*\(\s*\)")
_lock = threading.Lock()
_viva: dict[str, Any] | None = None  # {forma, escala, de_muestra, t}


# ------------------------------------------------------------ la cabeza
@lru_cache(maxsize=1)
def _modelo() -> dict[str, Any]:
    crudo = MODELO.read_bytes()
    largo = struct.unpack("<I", crudo[:4])[0]
    meta = json.loads(crudo[4:4 + largo])
    tipos = {"f32": "<f4", "u16": "<u2", "i8": "i1", "u8": "u1"}
    tablas = {n: np.frombuffer(crudo, tipos[t["tipo"]], t["cuantos"], 4 + largo + t["desde"])
              for n, t in meta["tablas"].items() if n in ("base", "pasoForma", "caras", "zona", "formas")}
    return {**meta, **tablas}


def vertices(forma: list[float], escala: float) -> np.ndarray:
    """(n, 3) en ejes de Forja, con el cuello en el suelo. Igual que `cabeza-core.js` + `aForja`."""
    m = _modelo()
    v = m["base"].astype(np.float64)
    if forma:
        pesos = np.asarray(forma[:m["kForma"]]) * m["pasoForma"][:len(forma)]
        v = v + pesos @ m["formas"].reshape(m["kForma"], -1)[:len(pesos)].astype(np.float64)
    v = v.reshape(-1, 3) * escala
    return np.stack([v[:, 0], -v[:, 2], v[:, 1] - v[:, 1].min()], 1)


@lru_cache(maxsize=4)
def _preparada(forma: tuple[float, ...], escala: float) -> dict[str, Any]:
    m = _modelo()
    v = vertices(list(forma), escala)
    caras = m["caras"].reshape(-1, 3).astype(np.int64)
    puntos = {k: v[i] for k, i in m["sitios"].items()}
    puntos["cima"] = np.array([0.0, (puntos["frente"][1] + puntos["nuca"][1]) / 2, v[:, 2].max()])
    piel = caras[m["zona"][caras[:, 0]] != ZONA_OREJA]
    perfil = _contornos(v, piel, puntos)
    alto = (v[:, 2] > puntos["oreja"][2]) & (m["zona"] != ZONA_OREJA)
    medidas = {
        "ancho": 2 * np.abs(v[alto, 0]).max(),
        "fondo": puntos["nuca"][1] - puntos["frente"][1],
        "contorno": _cinta(v[m["zona"] != ZONA_OREJA], puntos),
        "pupilas": puntos["pupilaI"][0] - puntos["pupilaD"][0],
        "de_oreja_a_oreja": puntos["oreja"][0] - puntos["orejaD"][0],
        "menton_a_cima": puntos["cima"][2] - puntos["menton"][2],
    }
    return {"v": v, "caras": caras, "puntos": puntos, "medidas": {k: round(float(x), 1) for k, x in medidas.items()}, "perfil": perfil}


def _cinta(v: np.ndarray, puntos: dict[str, np.ndarray], n: int = 72) -> float:
    """Contorno para un sombrero, como lo da el visor (`anillo` en `medida-core.js`): un poco caído hacia atrás."""
    cy = (puntos["frente"][1] + puntos["nuca"][1]) / 2
    plano = puntos["frente"][2] - (v[:, 1] - puntos["frente"][1]) * 0.13
    p = v[np.abs(v[:, 2] - plano) <= 7]
    k = np.round(np.arctan2(p[:, 1] - cy, p[:, 0]) / (2 * np.pi) * n).astype(int) % n
    r = np.zeros(n)
    np.maximum.at(r, k, np.hypot(p[:, 0], p[:, 1] - cy))
    r = np.interp(np.arange(n), np.flatnonzero(r), r[r > 0], period=n)
    for _ in range(3):
        r = (np.roll(r, 1) + 2 * r + np.roll(r, -1)) / 4
    a = np.arange(n) * 2 * np.pi / n
    q = np.stack([r * np.cos(a), r * np.sin(a), -0.13 * r * np.sin(a)], 1)
    return float(np.linalg.norm(np.roll(q, -1, 0) - q, axis=1).sum())


def _contornos(v: np.ndarray, caras: np.ndarray, puntos: dict[str, np.ndarray]) -> dict[str, Any]:
    """Radios de la cabeza alrededor de su eje, a varias alturas (más juntas arriba, donde se cierra)."""
    cy = float((puntos["frente"][1] + puntos["nuca"][1]) / 2)
    cima, z0 = float(v[:, 2].max()), float(puntos["menton"][2]) - 35
    t = np.linspace(0, 1, ALTURAS)
    zs = z0 + (cima - 3 - z0) * (1 - (1 - t) ** 1.6)
    p = v[caras] - [0, cy, 0]
    ang = np.arange(ANGULOS) * 2 * np.pi / ANGULOS
    ux, uy = np.cos(ang), np.sin(ang)
    radios = np.zeros((ALTURAS, ANGULOS))
    for j, z in enumerate(zs):
        cruza = p[(p[:, :, 2].min(1) < z) & (p[:, :, 2].max(1) > z)]
        for a, b, c in ((0, 1, 2), (1, 2, 0), (2, 0, 1)):
            # El vértice b queda solo a un lado: el corte va de la arista ab a la bc.
            solo = cruza[((cruza[:, b, 2] > z) != (cruza[:, a, 2] > z)) & ((cruza[:, b, 2] > z) != (cruza[:, c, 2] > z))]
            if not len(solo):
                continue
            w1 = (z - solo[:, b, 2]) / (solo[:, a, 2] - solo[:, b, 2])
            w2 = (z - solo[:, b, 2]) / (solo[:, c, 2] - solo[:, b, 2])
            q1 = solo[:, b, :2] + w1[:, None] * (solo[:, a, :2] - solo[:, b, :2])
            q2 = solo[:, b, :2] + w2[:, None] * (solo[:, c, :2] - solo[:, b, :2])
            d1 = q1[:, :1] * uy - q1[:, 1:] * ux
            d2 = q2[:, :1] * uy - q2[:, 1:] * ux
            w = d1 / np.where(d1 == d2, 1, d1 - d2)
            r = (q1[:, :1] + (q2[:, :1] - q1[:, :1]) * w) * ux + (q1[:, 1:] + (q2[:, 1:] - q1[:, 1:]) * w) * uy
            radios[j] = np.maximum(radios[j], np.where((d1 * d2 <= 0) & (r > 0), r, 0).max(0))
        hay = radios[j] > 0
        radios[j] = np.interp(ang, ang[hay], radios[j][hay], period=2 * np.pi)
    return {"cy": round(cy, 2), "cima": round(cima, 2), "zs": [round(float(z), 1) for z in zs],
            "radios": [[round(float(r), 1) for r in fila] for fila in radios]}


def _actual() -> tuple[dict[str, Any], dict[str, Any]]:
    """(cabeza preparada, estado). Sin nadie delante, la cabeza media del modelo."""
    with _lock:
        viva = dict(_viva) if _viva else {"forma": (), "escala": 1.0, "de_muestra": True, "t": None}
    return _preparada(tuple(viva["forma"]), viva["escala"]), viva


def datos_para_script() -> dict[str, Any]:
    c, viva = _actual()
    return {**c["perfil"], "medidas": c["medidas"], "de_muestra": viva["de_muestra"],
            "puntos": {k: [round(float(x), 1) for x in p] for k, p in c["puntos"].items()}}


def con_cabeza(codigo: str, variables: dict[str, Any] | None) -> dict[str, Any] | None:
    """Añade la cabeza a las variables de un script que la usa. Va dentro del documento, como cualquier
    otra medida: así se puede volver a ejecutar aunque esa persona ya no esté delante."""
    if not _USA_CABEZA.search(codigo) or VARIABLE in (variables or {}):
        return variables
    return {**(variables or {}), VARIABLE: datos_para_script()}


# ------------------------------------------------------------ ¿le sirve?
_NOMBRES = {"frente": "la frente", "nuca": "la nuca", "nasion": "el puente de la nariz", "nariz": "la nariz", "boca": "la boca",
            "menton": "el mentón", "pupilaI": "el ojo izquierdo", "pupilaD": "el ojo derecho", "oreja": "la oreja izquierda",
            "orejaD": "la oreja derecha", "cima": "la coronilla"}
MUESTRAS = 14000


def _cerca_de(c: dict[str, Any], p: np.ndarray) -> str:
    return _NOMBRES[min((k for k in c["puntos"] if k in _NOMBRES), key=lambda k: float(np.linalg.norm(c["puntos"][k] - p)))]


class _Piel:
    """Distancia con signo a la piel: negativa por dentro. Las orejas, aparte: ceden y se doblan."""

    def __init__(self, c: dict[str, Any]) -> None:
        from scipy.spatial import cKDTree

        v, f = c["v"], c["caras"]
        n = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
        area = np.linalg.norm(n, axis=1)
        zona = _modelo()["zona"][f[:, 0]]
        vale = (area > 1e-6) & (zona != ZONA_OREJA) & self._a_la_vista(v[f].mean(1), c)
        self.p, self.n = v[f[vale]].mean(1), n[vale] / area[vale, None]
        self.arbol = cKDTree(self.p)

    @staticmethod
    def _a_la_vista(centros: np.ndarray, c: dict[str, Any]) -> np.ndarray:
        """Sin lo de dentro de la boca y de los ojos: solo cuenta lo que una pieza puede tocar."""
        perfil = c["perfil"]
        zs, radios = np.array(perfil["zs"]), np.array(perfil["radios"])
        q = centros - [0, perfil["cy"], 0]
        r, a = np.hypot(q[:, 0], q[:, 1]), np.arctan2(q[:, 1], q[:, 0]) / (2 * np.pi) * ANGULOS % ANGULOS
        k, j = a.astype(int) % ANGULOS, np.clip(np.searchsorted(zs, q[:, 2]) - 1, 0, ALTURAS - 2)
        fuera = np.maximum.reduce([radios[j + d, (k + e) % ANGULOS] for d in (0, 1) for e in (0, 1)])
        return (r > fuera - 17) | (q[:, 2] > zs[-3])

    def distancia(self, puntos: np.ndarray) -> np.ndarray:
        d, i = self.arbol.query(puntos, k=3, workers=2)
        lado = np.einsum("ijk,ijk->ij", puntos[:, None] - self.p[i], self.n[i])
        # Pegado a la piel manda el plano; lejos, la distancia, y está dentro solo si la piel le da la
        # espalda con claridad (junto al hueco de las orejas, la cara más cercana queda de canto).
        cerca = np.median(lado, axis=1)
        return np.where(d[:, 0] < 6, cerca, np.where(cerca < -0.5 * d[:, 0], -d[:, 0], d[:, 0]))


@lru_cache(maxsize=2)
def _piel(forma: tuple[float, ...], escala: float) -> _Piel:
    return _Piel(_preparada(forma, escala))


def _tapado(malla: Any, ojo: np.ndarray, rumbos: np.ndarray) -> np.ndarray:
    """Para cada rumbo desde el ojo, si algún triángulo lo corta (Möller–Trumbore, por trozos)."""
    t = np.asarray(malla.triangles) - ojo
    t = t[(t[:, :, 1].min(1) < 0) & (np.linalg.norm(t, axis=2).min(1) < 400)]
    tapado = np.zeros(len(rumbos), bool)
    for trozo in np.array_split(t, max(1, len(t) // 4000)):
        if not len(trozo):
            continue
        a, e1, e2 = trozo[:, 0], trozo[:, 1] - trozo[:, 0], trozo[:, 2] - trozo[:, 0]
        h = np.cross(rumbos[:, None], e2[None])
        det = np.einsum("kj,ikj->ik", e1, h)
        det = np.where(np.abs(det) < 1e-9, np.inf, det)
        u = np.einsum("kj,ikj->ik", -a, h) / det
        q = np.cross(-a, e1)
        w = np.einsum("ij,kj->ik", rumbos, q) / det
        s = np.einsum("kj,kj->k", e2, q)[None] / det
        tapado |= ((u >= 0) & (w >= 0) & (u + w <= 1) & (s > 1)).any(1)
    return tapado


def _rumbos(az: tuple[int, int, int], el: tuple[int, int, int]) -> np.ndarray:
    a, e = np.meshgrid(np.radians(np.arange(*az)), np.radians(np.arange(*el)))
    a, e = a.ravel(), e.ravel()
    return np.stack([np.sin(a) * np.cos(e), -np.cos(a) * np.cos(e), np.sin(e)], 1)


def comprobar(malla: Any) -> dict[str, Any]:
    """Cómo le queda a la cabeza de ahora una pieza modelada en su sitio (en los ejes de la cabeza)."""
    import trimesh

    c, viva = _actual()
    piel = _piel(tuple(viva["forma"]), viva["escala"])
    puntos, _ = trimesh.sample.sample_surface(malla, MUESTRAS, seed=7)
    d = piel.distancia(puntos)
    problemas: list[str] = []
    r: dict[str, Any] = {"cabeza": "de muestra" if viva["de_muestra"] else "la de quien está delante"}

    peor = int(d.argmin())
    r["aire_mm"] = {"minimo": round(float(d[peor]), 1), "tipico": round(float(np.median(d[d < np.percentile(d, 50)])), 1)}
    r["apoya_en"] = sorted({_cerca_de(c, p) for p in puntos[np.abs(d) < 2.0][::40]})
    lejos = float(d.min())
    if lejos > 25:
        problemas.append(f"flota: lo más cerca que está de la piel son {lejos:.0f} mm. ¿Está modelada en los ejes de la cabeza?")
    if d[peor] < -1:
        parte = float((d < -1).mean() * 100)
        problemas.append(f"atraviesa la piel {-d[peor]:.1f} mm cerca de {_cerca_de(c, puntos[peor])} (el {max(parte, 0.1):.1f} % de su superficie): dale más aire ahí")

    # Ponérsela: se aparta hacia fuera y vuelve. En todo el camino no puede morder más que ya puesta.
    muestra = puntos[:: max(1, len(puntos) // 5000)]
    desde_arriba = float(puntos[:, 2].max()) > c["puntos"]["cima"][2] + 1
    rumbo = np.array([0, 0.0, 1.0]) if desde_arriba else np.array([0, -1.0, 0])
    tropiezo = (0.0, 0.0, None)
    for paso in (3, 6, 10, 15, 20, 30, 40, 55, 70, 90, 110, 135, 160, 190):
        e = piel.distancia(muestra + rumbo * paso)
        k = int(e.argmin())
        if -e[k] > tropiezo[0]:
            tropiezo = (float(-e[k]), paso, _cerca_de(c, muestra[k] + rumbo * paso))
    de_mas = tropiezo[0] - max(0.0, -float(d.min()))
    r["ponersela"] = {"desde": "arriba" if desde_arriba else "delante", "entra": bool(de_mas < 2.5)}
    if de_mas >= 2.5:
        r["ponersela"] |= {"muerde_mm": round(tropiezo[0], 1), "a_mm_de_su_sitio": tropiezo[1], "en": tropiezo[2]}
        problemas.append(f"no entra: al ponérsela desde {r['ponersela']['desde']} choca {tropiezo[0]:.0f} mm con {tropiezo[2]}. "
                         "Ensancha el borde por donde entra o pártela en dos")

    campo, centro = _rumbos((-60, 61, 6), (-40, 41, 6)), _rumbos((-15, 16, 5), (-15, 16, 5))
    r["vision_%"] = {}
    for ojo, nombre in (("pupilaI", "izquierdo"), ("pupilaD", "derecho")):
        donde = c["puntos"][ojo] + [0, -2, 0]
        r["vision_%"][nombre] = round(100 - 100 * float(_tapado(malla, donde, campo).mean()))
        frente = 100 * float(_tapado(malla, donde, centro).mean())
        if frente > 20:
            problemas.append(f"tapa el {frente:.0f} % de lo que el ojo {nombre} ve de frente")
    aire = [n for n, k in (("nariz", "subnasal"), ("boca", "boca")) if _tapado(malla, c["puntos"][k] + [0, -3, 0], centro).mean() > 0.9]
    if aire:
        r["sin_salida_de_aire"] = aire
        if len(aire) == 2:
            problemas.append("tapa nariz y boca del todo: abre ranuras para respirar")

    if malla.is_volume:
        gramos = float(malla.volume) * 1.24e-3
        cm = malla.center_mass - [0, c["perfil"]["cy"], 0]
        r["peso_g_macizo_PLA"] = round(gramos)
        if gramos > 60:
            r["cae_hacia"] = "delante" if cm[1] < -25 else "atrás" if cm[1] > 25 else "equilibrada"
        if gramos > 650:
            problemas.append(f"maciza pesaría {gramos:.0f} g: baja el grueso o el relleno")
    r["problemas"] = problemas
    r["ok"] = not problemas
    return r


# ------------------------------------------------------------ rutas: la cabeza
class _CabezaBody(BaseModel):
    forma: list[float] = Field(max_length=128)
    escala: float = Field(gt=0.6, lt=1.6)
    de_muestra: bool = False


@router.post("/agente/cabeza", dependencies=[Depends(origen.solo_desde_forja)])
def publicar_cabeza(body: _CabezaBody) -> dict[str, bool]:
    global _viva
    if not all(np.isfinite(x) and abs(x) < 20 for x in body.forma):
        raise HTTPException(422, "cabeza inválida")
    with _lock:
        _viva = {"forma": tuple(round(x, 3) for x in body.forma), "escala": round(body.escala, 4),
                 "de_muestra": body.de_muestra, "t": time.monotonic()}
    return {"ok": True}


@router.post("/agente/cabeza/olvidar", dependencies=[Depends(origen.solo_desde_forja)])
def olvidar_cabeza() -> dict[str, bool]:
    global _viva
    with _lock:
        _viva = None
    _preparada.cache_clear()
    _piel.cache_clear()
    return {"ok": True}


@router.get("/agente/cabeza", dependencies=[Depends(auth.requiere_token)])
def leer_cabeza() -> dict[str, Any]:
    datos = datos_para_script()
    return {"de_muestra": datos["de_muestra"], "medidas": datos["medidas"], "puntos": datos["puntos"],
            "ejes": "X hacia su izquierda, -Y hacia donde mira, Z arriba; mm"}


# ------------------------------------------------------------ rutas: lo que se le pide al agente
ENCARGO_CADUCA_S = 3600.0
_encargos: dict[str, dict[str, Any]] = {}


class _EncargoBody(BaseModel):
    texto: str = Field(min_length=1, max_length=600)
    sobre: Literal["cabeza", "objeto", "libre"] = "cabeza"
    documento_id: str | None = Field(default=None, max_length=128, pattern=r"^[A-Za-z0-9_-]{1,128}$")
    # Lo que ya se diseñó para él, si se pide un cambio.
    pieza_id: str | None = Field(default=None, max_length=128, pattern=r"^[A-Za-z0-9_-]{1,128}$")


@router.post("/agente/encargo", dependencies=[Depends(origen.solo_desde_forja)])
def dejar_encargo(body: _EncargoBody) -> dict[str, str]:
    texto = " ".join(body.texto.split())
    if not texto:
        raise HTTPException(422, "escribe qué quieres")
    ahora = time.monotonic()
    with _lock:
        for k in [k for k, e in _encargos.items() if ahora - e["t"] > ENCARGO_CADUCA_S]:
            del _encargos[k]
        while len(_encargos) >= 20:
            del _encargos[next(iter(_encargos))]
        clave = uuid.uuid4().hex[:12]
        _encargos[clave] = {"id": clave, "texto": texto, "sobre": body.sobre, "documento_id": body.documento_id,
                            "pieza_id": body.pieza_id,
                            "estado": "pendiente", "mensaje": None, "t": ahora}
    return {"id": clave}


@router.get("/agente/encargo/{clave}")
def ver_encargo(clave: str) -> dict[str, Any]:
    with _lock:
        e = _encargos.get(clave)
        if e is None:
            raise HTTPException(404, "ese encargo ya no existe")
        return {"estado": e["estado"], "mensaje": e["mensaje"], "documento_id": e["documento_id"]}


@router.post("/agente/encargos/recoger", dependencies=[Depends(auth.requiere_token)])
def recoger_encargos() -> list[dict[str, Any]]:
    """Los que nadie ha recogido todavía. Leerlos los da por recogidos."""
    with _lock:
        nuevos = [e for e in _encargos.values() if e["estado"] == "pendiente"]
        for e in nuevos:
            e["estado"] = "en_ello"
        return [{k: e[k] for k in ("id", "texto", "sobre", "documento_id", "pieza_id") if k != "pieza_id" or e[k]} for e in nuevos]


class _RespuestaBody(BaseModel):
    mensaje: str = Field(min_length=1, max_length=300)
    documento_id: str | None = Field(default=None, max_length=128)
    hecho: bool = True


@router.post("/agente/encargo/{clave}/respuesta", dependencies=[Depends(auth.requiere_token)])
def responder_encargo(clave: str, body: _RespuestaBody) -> dict[str, bool]:
    with _lock:
        e = _encargos.get(clave)
        if e is None:
            raise HTTPException(404, "ese encargo ya no existe")
        e |= {"estado": "hecho" if body.hecho else "en_ello", "mensaje": body.mensaje.strip(),
              "documento_id": body.documento_id or e["documento_id"]}
    return {"ok": True}
