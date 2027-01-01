"""Mezclar las versiones de un diseño (ADR 0062).

Tu pieza en el centro y sus versiones alrededor: cualquier punto entre ellas es un juego de medidas que
el mismo guion sabe construir. Aquí se dice qué hay en cada esquina, se forja un punto cualquiera sin
tocar el documento y se guarda el elegido en una rama nueva."""

from __future__ import annotations

import contextlib
import hashlib
import json
import re
import shutil
import struct
import threading
import time
from collections import Counter, OrderedDict
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field

import auth
import documents
import git_store
import mezcla_caras
import parametros
import ramas
import ramas_malla
import scripts_runner
import solids
from checks import colisiones
from kernel import b123d_kernel

router = APIRouter()

MAGIA = b"FJM1"
ESQUINAS_MAX = 6
ESQUINAS_MIN = 3
PIEZAS_PARA_CHOQUES = 60
TIEMPO_MAX_S = 45.0
_MAX_GUARDADAS = 48
_MAX_BYTES = 96 * 1024 * 1024
_CUENTAN = {"u", "ud", "uds", "unidades", "piezas", "dientes"}
# Lo que no cambia la figura no hace una versión: un modo de vista, el aire entre piezas, un tornillo.
_NO_ES_FIGURA = re.compile(r"^(modo|mostrar|vista|variante|holgura|ajuste|tolerancia|juego|aire|filamento|boquilla|tornillo|escala$)", re.I)
_MIDEN = {"mm", "cm", "m", "°", "º", "deg", "grados", "x", "%", "rad"}

_hechas: OrderedDict[str, bytes] = OrderedDict()
_hechas_lock = threading.Lock()


# ------------------------------------------------------------ piezas puras
def _numero(x: Any) -> bool:
    return isinstance(x, (int, float)) and not isinstance(x, bool)


def es_entero(entrada: dict[str, Any]) -> bool:
    """¿Cuenta cosas (vértebras, un modo) en vez de medir? Entonces no admite medias tintas."""
    unidad = str(entrada.get("unidad") or "").strip().lower()
    if unidad in _CUENTAN:
        return True
    campos = [entrada.get(k) for k in ("valor", "min", "max", "paso") if _numero(entrada.get(k))]
    enteros = all(float(c).is_integer() for c in campos)
    if unidad in _MIDEN:
        # Sin unidad declarada el esquema dice «mm»: un 0/1 sin tope es un interruptor, no una medida.
        return enteros and entrada.get("min") is None and entrada.get("max") is None and entrada.get("valor") in (0, 1)
    return enteros


def rotulo(nombre: str, entrada: dict[str, Any]) -> str:
    """El nombre para leer: la descripción si es corta; si no, el del parámetro sin guiones."""
    desc = re.split(r"[(,.;]", str(entrada.get("desc") or ""))[0].strip()
    texto = desc if 0 < len(desc) <= 26 else nombre.replace("_", " ").strip()
    return texto[:1].upper() + texto[1:]


def _hacia(v: float, tope: float, e: dict[str, Any]) -> float:
    return round(tope) if es_entero(e) else round(v + (tope - v) * 0.92, 2)


def extremos(esquema: dict[str, dict[str, Any]], valores: dict[str, Any], cuantos: int) -> list[dict[str, Any]]:
    """Esquinas para una pieza sin bastantes versiones: las medidas con más recorrido, llevadas a su tope más
    lejano. Un 8 % de aire hasta el tope, que en el límite justo es donde los guiones suelen fallar."""
    posibles = []
    for nombre, e in esquema.items():
        v, lo, hi = valores.get(nombre, e.get("valor")), e.get("min"), e.get("max")
        if not (_numero(v) and _numero(lo) and _numero(hi)) or hi <= lo or _NO_ES_FIGURA.match(nombre):
            continue
        lejos, cerca = (hi, lo) if hi - v >= v - lo else (lo, hi)
        destino, vuelta = _hacia(v, lejos, e), _hacia(v, cerca, e)
        if destino == v:
            continue
        # Lo que se nota: cuánto cambia respecto a lo que es, y en milímetros. Una holgura no cambia la figura.
        mide = str(e.get("unidad") or "mm").lower()
        absoluto = abs(destino - v) * (1.0 if mide in ("mm", "°", "º", "deg", "grados") else 12.0)
        posibles.append((min(absoluto, 60.0) * min(abs(destino - v) / max(abs(v), 1e-6), 1.5), nombre, destino, vuelta if vuelta != v else None))
    posibles.sort(key=lambda p: (-p[0], p[1]))
    # Con pocas medidas, también su otro extremo: queda enfrente en el mapa.
    puntas = [(n, d) for _, n, d, _ in posibles] + [(n, v) for _, n, _, v in posibles if v is not None]
    return [{"nombre": f"+{n}", "rama": None, "mueve": n, "valores": {**valores, n: d}, "porque": None} for n, d in puntas[:cuantos]]


def titulo_de(rama: str) -> str:
    """«variante-alas-grandes» → «Alas grandes»."""
    texto = re.sub(r"^(variante|idea|version|versión)[-_ ]+", "", rama, flags=re.I).replace("-", " ").replace("_", " ").strip() or rama
    return "La principal" if rama == git_store.RAMA_PRINCIPAL else texto[:1].upper() + texto[1:]


def siguiente_nombre(existentes: set[str]) -> str:
    n = 1
    while f"mezcla-{n}" in existentes:
        n += 1
    return f"mezcla-{n}"


# ------------------------------------------------------------ las esquinas
def _meta(doc_id: str, sha: str) -> dict[str, Any]:
    try:
        datos = json.loads(git_store.leer_archivo(doc_id, sha, "meta.json") or b"{}")
    except (json.JSONDecodeError, UnicodeDecodeError, git_store.GitError):
        return {}
    return datos if isinstance(datos, dict) else {}


def _porque(doc_id: str, sha: str) -> str | None:
    """Lo que quien la hizo dijo de ella: `variante x: el porqué`."""
    for paso in git_store.log_limitado(doc_id, sha, 1):
        m = re.match(r"^variante [^:]+: (.+?)(?: · antes de .*)?$", str(paso.get("mensaje") or ""))
        return m.group(1)[:160] if m else None
    return None


@router.get("/documentos/{doc_id}/mezcla")
def esquinas(doc_id: str) -> dict[str, Any]:
    """Qué se puede mezclar: la pieza de ahora, sus versiones hechas con el mismo guion y, si faltan, sus
    propias medidas llevadas al extremo. No cambia nada."""
    ramas._doc_o_404(doc_id)
    datos = parametros.cargar(doc_id)
    esquema, valores = datos["parametros"], datos["valores"]
    if not datos["script"] or not esquema:
        return {"sirve": False, "porque": "Esta pieza no tiene medidas que se puedan mover. Pídele a tu agente que la rehaga con medidas."}
    if documents.aviso_geometria_editada(doc_id) or documents.aviso_script_divergente(doc_id, datos["script"]):
        return {"sirve": False, "porque": "La forma de esta pieza se cambió a mano y ya no sale de sus medidas."}
    lista, distintas = [], []
    activa = git_store.rama_activa(doc_id) if git_store.existe(doc_id) else git_store.RAMA_PRINCIPAL
    for nombre, sha in (git_store.listar_ramas(doc_id) if git_store.existe(doc_id) else {}).items():
        if nombre == activa:
            continue
        m = _meta(doc_id, sha)
        suyos = m.get("valores") or {}
        mismo = m.get("script") == datos["script"] and set(m.get("parametros") or {}) == set(esquema) and not m.get("geometria_editada")
        if not mismo:
            distintas.append(titulo_de(nombre))
        elif any(suyos.get(k) != valores.get(k) for k in esquema) and not any(e["valores"] == suyos for e in lista):
            lista.append({"nombre": nombre, "rama": nombre, "mueve": None, "titulo": titulo_de(nombre), "valores": suyos, "porque": _porque(doc_id, sha)})
    # Primero las que alguien pensó; las mezclas de antes, después.
    lista.sort(key=lambda e: e["nombre"].startswith("mezcla-"))
    lista = lista[:ESQUINAS_MAX]
    if len(lista) < ESQUINAS_MIN:
        usados = {k for e in lista for k in esquema if e["valores"].get(k) != valores.get(k)} if lista else set()
        propias = extremos(esquema, valores, ESQUINAS_MAX)
        propias.sort(key=lambda e: e["nombre"][1:] in usados)
        lista += propias[:max(ESQUINAS_MIN, 4 if not lista else ESQUINAS_MIN) - len(lista)]
    if len(lista) < ESQUINAS_MIN:
        return {"sirve": False, "porque": "Esta pieza tiene muy pocas medidas con margen para moverse."}
    return {"sirve": True, "activa": activa, "titulo": titulo_de(activa), "valores": valores, "esquinas": lista, "distintas": distintas,
            "medidas": {k: {"rotulo": rotulo(k, e), "unidad": e.get("unidad") or "", "min": e.get("min"), "max": e.get("max"),
                            "paso": e.get("paso"), "entero": es_entero(e)} for k, e in esquema.items()}}


# ------------------------------------------------------------ forjar un punto
class _ValoresBody(BaseModel):
    valores: dict[str, float] = Field(max_length=200)


class _EnsayoBody(_ValoresBody):
    # Para explorar el mapa basta saber si sale y cuánto mide.
    malla: bool = True


class _GuardarBody(_ValoresBody):
    porque: str | None = Field(default=None, max_length=160)


def _partidas(entradas: list[dict[str, Any]], de_ahora: list[dict[str, Any]]) -> list[str]:
    """Piezas que han quedado en más trozos que antes."""
    antes, ahora = Counter(e["nombre"] for e in de_ahora), Counter(e["nombre"] for e in entradas)
    return sorted(n for n, c in ahora.items() if c > max(antes.get(n, 1), 1))


def _pares(forma: Any, entradas: list[dict[str, Any]], llevadas: dict[str, Any] | None = None) -> dict[tuple[str, str], float]:
    """Quién se mete en quién, sobre las mallas: el cálculo exacto tarda medio minuto en formas orgánicas, y
    aquí basta con avisar (al abrirla, «Comprobar» da el exacto)."""
    grupos, _ = solids.solidos_por_indice(forma, entradas)
    cerca = [(i, j) for i in range(len(grupos)) for j in range(i + 1, len(grupos))
             if grupos[i][0] != grupos[j][0] and colisiones._bbox_se_acercan(grupos[i][3], grupos[j][3], 0.0)]
    pares: dict[tuple[str, str], float] = {}

    def apuntar(fila: dict[str, Any]) -> None:
        if fila.get("vol"):
            a, b = sorted((grupos[fila["i"]][0], grupos[fila["j"]][0]))
            pares[a, b] = pares.get((a, b), 0.0) + fila["vol"]

    veces = Counter(g[0] for g in grupos)
    hechas = {i: llevadas[g[0]] for i, g in enumerate(grupos) if llevadas and veces[g[0]] == 1 and g[0] in llevadas}
    colisiones.recorrer_por_malla(forma, entradas, 1.0, cerca, apuntar, hechas)
    return pares


def _choques_de_ahora(doc_id: str) -> dict[tuple[str, str], float]:
    """Los que la pieza ya tiene: un pasador metido a presión no es un problema de la mezcla."""
    clave = f"choques·{doc_id}·{documents._revisiones.get(doc_id)}"
    with _hechas_lock:
        if clave in _hechas:
            return {tuple(p): v for p, v in json.loads(_hechas[clave])}
    forma = b123d_kernel.import_from_step(documents._files[doc_id])
    pares = _pares(forma, solids.cargar(doc_id) or [])
    _guardar(clave, json.dumps([[list(p), v] for p, v in pares.items()]).encode())
    return pares


def _pegas(doc_id: str, forma: Any, entradas: list[dict[str, Any]], valido: bool, llevadas: dict[str, Any]) -> list[str]:
    """Por qué esta mezcla no valdría, aunque el guion la haya hecho."""
    pegas = [] if valido else ["La figura sale abierta"]
    rotas = _partidas(entradas, solids.cargar(doc_id) or [])
    if rotas:
        pegas.append(f"{rotas[0].replace('_', ' ')} se parte en trozos")
    if 2 <= len(entradas) <= PIEZAS_PARA_CHOQUES:
        with contextlib.suppress(Exception):
            de_antes = _choques_de_ahora(doc_id)
            for (a, b), v in _pares(forma, entradas, llevadas).items():
                if v > de_antes.get((a, b), 0.0) * 1.5 + 1.0:
                    pegas.append(f"{a.replace('_', ' ')} choca con {b.replace('_', ' ')}")
                    break
    return pegas


def _guardar(clave: str, contenido: bytes) -> None:
    with _hechas_lock:
        _hechas[clave] = contenido
        _hechas.move_to_end(clave)
        while len(_hechas) > _MAX_GUARDADAS or sum(map(len, _hechas.values())) > _MAX_BYTES and len(_hechas) > 1:
            _hechas.popitem(last=False)


def _sobre(cabecera: dict[str, Any], piezas: bytes = b"") -> bytes:
    texto = json.dumps(cabecera, ensure_ascii=False).encode()
    return MAGIA + struct.pack("<I", len(texto)) + texto + piezas


_bases: OrderedDict[str, mezcla_caras.Base] = OrderedDict()
_bases_lock = threading.Lock()


def _llevadas(doc_id: str, forma: Any, entradas: list[dict[str, Any]]) -> dict[str, Any]:
    """La malla de la pieza de ahora puesta en esta otra: exacta y sin mallar. Las que no casan no están."""
    clave = f"{doc_id}·{documents._revisiones.get(doc_id)}"
    try:
        with _bases_lock:
            if clave not in _bases:
                _bases[clave] = mezcla_caras.Base(b123d_kernel.import_from_step(documents._files[doc_id]), solids.cargar(doc_id) or [])
                while len(_bases) > 2:
                    _bases.popitem(last=False)
            base = _bases[clave]
        return base.en(forma, entradas)
    except Exception:  # noqa: BLE001 - es una mejora: sin ella se malla como siempre
        documents.logger.info("mezcla: las caras de %s no casan", doc_id, exc_info=True)
        return {}


def _forjar(doc_id: str, nuevos: dict[str, float], con_malla: bool = True) -> bytes:
    datos, codigo = documents.guion_vigente(doc_id)
    try:
        esquema = parametros.esquema_desde_codigo(codigo)
        valores = parametros.aplicar_valores(esquema, datos["valores"], nuevos)
    except parametros.ParametrosInvalidos as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    huella = json.dumps([doc_id, codigo, datos["variables"], valores, documents._revisiones.get(doc_id)], sort_keys=True, default=str)
    clave = hashlib.sha256(huella.encode()).hexdigest()
    with _hechas_lock:
        for guardada in (clave, None if con_malla else f"{clave}·sin"):
            if guardada in _hechas:
                _hechas.move_to_end(guardada)
                return _hechas[guardada]
    variables = parametros.variables_efectivas(datos["variables"], valores)
    inicio = time.perf_counter()
    try:
        salida, nombres = documents._correr_script(codigo, min(datos["timeout"] or scripts_runner.DEFAULT_TIMEOUT, TIEMPO_MAX_S), variables, documents._referencia_para(variables, doc_id))
    except scripts_runner.ScriptTimeoutError:
        return _sobre({"ok": False, "porque": "Tarda demasiado en hacerse"})
    except scripts_runner.ScriptError as exc:
        if "sandbox" in str(exc):  # ocupado o caído: no dice nada de la pieza
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        contenido = _sobre({"ok": False, "porque": "Con estas medidas la pieza no sale"})
        _guardar(clave, contenido)
        return contenido
    try:
        if salida.suffix.lower() == ".stl":
            analisis, _ = documents._resumen_malla(salida)
            entradas, llevadas, pegas = None, {}, [] if analisis["valido"] else ["La figura sale abierta"]
            caja, volumen = analisis["bbox"], analisis["volumen"]
        else:
            forma = b123d_kernel.import_from_step(salida)
            info = b123d_kernel.analyze(forma)
            if info.solidos == 0:
                raise ValueError("sin sólidos")
            entradas = solids.construir_entradas(forma, nombres) or []
            llevadas = _llevadas(doc_id, forma, entradas)
            pegas, caja, volumen = _pegas(doc_id, forma, entradas, info.valido, llevadas), list(info.bbox), info.volumen
        piezas = ramas_malla.construir(salida, entradas) if con_malla and not llevadas else b""
        pares = mezcla_caras.empaquetar(llevadas, mezcla_caras.mallar(forma, entradas or [], set(llevadas))) if con_malla and llevadas else b""
    except Exception:  # noqa: BLE001 - la figura no sirve: es una respuesta, no un fallo
        documents.logger.info("mezcla: una figura de %s no se pudo leer", doc_id, exc_info=True)
        contenido = _sobre({"ok": False, "porque": "Con estas medidas la pieza no sale"})
        _guardar(clave, contenido)
        return contenido
    finally:
        shutil.rmtree(salida.parent, ignore_errors=True)
    contenido = _sobre({"ok": not pegas, "porque": pegas[0] if pegas else None, "valores": valores,
                        "medidas": [round(caja[i + 1] - caja[i], 2) for i in (0, 2, 4)], "volumen": round(volumen, 2),
                        "malla": len(piezas), "ms": round((time.perf_counter() - inicio) * 1000)}, piezas + pares)
    _guardar(clave if con_malla else f"{clave}·sin", contenido)
    return contenido


@router.post("/documentos/{doc_id}/mezcla/ensayo", dependencies=[Depends(auth.requiere_token)])
def ensayar(doc_id: str, body: _EnsayoBody) -> Response:
    """La pieza de verdad con esas medidas, en un sobre FJM1: lo que mide y su malla. El documento no cambia."""
    ramas._doc_o_404(doc_id)
    contenido = _forjar(doc_id, body.valores, body.malla)
    if not body.malla:
        contenido = contenido[:8 + struct.unpack_from("<I", contenido, 4)[0]]
    return Response(content=contenido, media_type="application/vnd.forja.mezcla", headers={"Cache-Control": "no-store"})


@router.post("/documentos/{doc_id}/mezcla", dependencies=[Depends(auth.requiere_token)])
def quedarse(doc_id: str, body: _GuardarBody) -> dict[str, Any]:
    """La mezcla en una rama nueva, puesta en el visor. La versión de la que se parte queda como estaba."""
    def _hacer(d: str) -> dict[str, Any]:
        ramas.asegurar(d)
        origen = git_store.rama_activa(d)
        nombre = siguiente_nombre(set(git_store.listar_ramas(d)))
        ramas.crear(d, nombre)
        try:
            ramas.cambiar(d, nombre)
            r = documents._aplicar_parametros_bloqueado(d, dict(body.valores), False, motivo=documents._motivo_limpio(body.porque) or "Mezcla")
        except BaseException:
            with contextlib.suppress(Exception):
                ramas.cambiar(d, origen)
                ramas.borrar(d, nombre)
            raise
        return {**r, "rama": nombre, "desde": origen}
    return ramas._bajo_candado(doc_id, _hacer)
