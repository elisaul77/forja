"""Arrangements of one document's pieces: «Puesta | Plato» (ADR-0043).

The document's STEP is the first arrangement the script declared. The others are
derived data kept apart, in ``.disposiciones/<doc_id>/<clave>.json`` (placements,
per-solid entries, report) and ``<clave>.step.gz`` (the shapes that are not a
rigid copy of the main ones). ``clave`` is the sha256 of that content and the
STEP carries it in its header (``FILE_DESCRIPTION``), so history needs nothing
new: undo, restore or a branch switch bring back a STEP that names its own
arrangements, and a geometry edited by any other means loses the mark and is
reported as having none, never paired with stale ones.

Everything read from the sandbox is untrusted: names, matrices and counts are
checked in `medir` before anything is stored.
"""
from __future__ import annotations

import gzip
import hashlib
import json
import math
import os
import re
import shutil
import tempfile
from pathlib import Path
from typing import Any

import revision
import solids
from kernel import b123d_kernel
from sandbox import protocolo

DOCUMENTOS_DIR = Path(os.environ.get("FORJA_DATA_DIR", "/data/documentos"))
MAX_DISPOSICIONES = 6
MAX_TRASLACION_MM = 1e5
TOLERANCIA_ROTACION = 1e-6
# A flexible piece (a chain skirt, flat or wrapped) is the same part when it has
# the same links and the same material.
TOLERANCIA_VOLUMEN_REL = 0.01

_CABECERA_MAX = 8192
_RE_CLAVE = re.compile(rb"'forja-disposiciones:([0-9a-f]{64})'")
_RE_DESCRIPCION = re.compile(rb"\bFILE_DESCRIPTION\s*\(\s*\(")


class DisposicionDesconocida(ValueError):
    """The document has no arrangement with that name."""


def _directorio(doc_id: str) -> Path:
    return DOCUMENTOS_DIR / ".disposiciones" / doc_id


def borrar(doc_id: str) -> None:
    shutil.rmtree(_directorio(doc_id), ignore_errors=True)


# ------------------------------------------------------------ marca en el STEP


def clave_en(contenido: bytes) -> str | None:
    """The arrangements key named by a STEP header, if any."""
    cabecera = contenido[:_CABECERA_MAX].split(b"ENDSEC", 1)[0]
    hallada = _RE_CLAVE.search(cabecera)
    return hallada.group(1).decode() if hallada else None


def clave_de(ruta: Path) -> str | None:
    try:
        with open(ruta, "rb") as f:
            return clave_en(f.read(_CABECERA_MAX))
    except OSError:
        return None


def _marcar(ruta: Path, clave: str) -> None:
    contenido = ruta.read_bytes()
    marca = b"'forja-disposiciones:" + clave.encode() + b"',"
    nuevo, veces = _RE_DESCRIPCION.subn(lambda m: m.group(0) + marca, contenido[:_CABECERA_MAX], count=1)
    if not veces:
        raise ValueError("el STEP no tiene cabecera FILE_DESCRIPTION")
    ruta.write_bytes(nuevo + contenido[_CABECERA_MAX:])


# ------------------------------------------------------------ validación y medida


def _matriz_valida(valor: Any) -> list[float]:
    if not isinstance(valor, list) or len(valor) != 12:
        raise ValueError("matriz de posición inválida")
    if not all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in valor):
        raise ValueError("matriz de posición con valores no finitos")
    m = [float(v) for v in valor]
    filas = [m[0:3], m[4:7], m[8:11]]
    for i in range(3):
        for j in range(3):
            producto = sum(filas[i][k] * filas[j][k] for k in range(3))
            if abs(producto - (1.0 if i == j else 0.0)) > TOLERANCIA_ROTACION:
                raise ValueError("una disposición solo puede mover y girar una pieza, no deformarla")
    a, b, c = filas
    determinante = (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0])
                    + a[2] * (b[0] * c[1] - b[1] * c[0]))
    if determinante < 0:
        raise ValueError("una disposición no puede reflejar una pieza")
    if any(abs(m[i]) > MAX_TRASLACION_MM for i in (3, 7, 11)):
        raise ValueError("una pieza queda demasiado lejos del origen")
    return m


def _leer_pedido(carpeta: Path) -> dict[str, Any] | None:
    ruta = carpeta / protocolo.DISPOSICIONES
    if not ruta.is_file():
        return None
    try:
        crudo = json.loads(ruta.read_bytes())
        principal, otras = crudo["principal"], crudo["otras"]
        solidos_por_forma, sin_usar = crudo["solidos_por_forma"], crudo["sin_usar"]
    except (ValueError, KeyError, TypeError) as exc:
        raise ValueError("disposiciones ilegibles") from exc
    if (not isinstance(principal, str) or not isinstance(otras, dict) or len(otras) >= MAX_DISPOSICIONES
            or not isinstance(sin_usar, list) or not all(isinstance(n, str) for n in sin_usar)):
        raise ValueError("disposiciones ilegibles")
    solids.validar_nombres([principal, *otras])
    solids.validar_nombres(sin_usar)
    if (not isinstance(solidos_por_forma, list) or len(solidos_por_forma) > 1000
            or not all(type(n) is int and n > 0 for n in solidos_por_forma)):
        raise ValueError("una pieza de una disposición no tiene sólidos")
    limpias: dict[str, dict[str, Any]] = {}
    for disposicion, fila in otras.items():
        if not isinstance(fila, dict) or not fila:
            raise ValueError("disposiciones ilegibles")
        solids.validar_nombres(fila.keys())
        limpias[disposicion] = {}
        for nombre, valor in fila.items():
            if isinstance(valor, dict) and "matriz" in valor:
                limpias[disposicion][nombre] = {"matriz": _matriz_valida(valor["matriz"])}
            elif (isinstance(valor, dict) and type(valor.get("forma")) is int
                    and 0 <= valor["forma"] < len(solidos_por_forma)):
                limpias[disposicion][nombre] = {"forma": valor["forma"]}
            else:
                raise ValueError("disposiciones ilegibles")
    return {"principal": principal, "otras": limpias, "solidos_por_forma": solidos_por_forma, "sin_usar": sin_usar}


def _repartir(formas_step: Path | None, solidos_por_forma: list[int]) -> list[list[Any]]:
    if not solidos_por_forma:
        return []
    if formas_step is None or not formas_step.is_file():
        raise ValueError("faltan las formas de una disposición")
    todos = b123d_kernel.import_from_step(formas_step).solids()
    if len(todos) != sum(solidos_por_forma):
        raise ValueError("las formas de una disposición no coinciden con lo declarado")
    grupos, desde = [], 0
    for cuantos in solidos_por_forma:
        grupos.append(list(todos[desde:desde + cuantos]))
        desde += cuantos
    return grupos


def _montar(fila: dict[str, Any], por_nombre: dict[str, list[Any]], formas: list[list[Any]]) -> Any:
    piezas: dict[str, Any] = {}
    for nombre, valor in fila.items():
        if "matriz" in valor:
            if nombre not in por_nombre:
                raise ValueError(f"'{nombre}' no está en la disposición principal")
            solidos = [b123d_kernel.mover_rigido(s, valor["matriz"]) for s in por_nombre[nombre]]
        else:
            solidos = [b123d_kernel.copia(s) for s in formas[valor["forma"]]]
        piezas[nombre] = b123d_kernel.agrupar(solidos)
    return b123d_kernel.combinar_nombrados(piezas)


def _solidos_por_nombre(forma: Any, entradas: list[dict[str, Any]]) -> dict[str, list[Any]]:
    grupos, inciertos = solids.solidos_por_indice(forma, entradas)
    if inciertos:
        raise ValueError("no se pudo identificar cada pieza de la disposición principal")
    por_nombre: dict[str, list[Any]] = {}
    for nombre, _indice, solido, _bbox, _volumen in grupos:
        por_nombre.setdefault(nombre, []).append(solido)
    return por_nombre


def _bbox(entradas: list[dict[str, Any]]) -> list[float]:
    cajas = [e["bbox"] for e in entradas]
    return [round((min if i % 2 == 0 else max)(c[i] for c in cajas), 3) for i in range(6)]


def _por_pieza(entradas: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    piezas: dict[str, dict[str, Any]] = {}
    for e in entradas:
        fila = piezas.setdefault(e["nombre"], {"solidos": 0, "volumen": 0.0})
        fila["solidos"] += 1
        fila["volumen"] += e["volumen"]
    return piezas


def disposicion_de_impresion(nombres: list[str]) -> str | None:
    """The one exports and print checks use: the first called ``plato…``."""
    return next((n for n in nombres if n.casefold().startswith("plato")), None)


def _informe(principal: str, entradas: dict[str, list[dict[str, Any]]], sin_usar: list[str]) -> dict[str, Any]:
    medidas = {d: _por_pieza(e) for d, e in entradas.items()}
    todas = list(dict.fromkeys(n for piezas in medidas.values() for n in piezas))
    filas = []
    for disposicion, propias in entradas.items():
        caja = _bbox(propias)
        filas.append({
            "nombre": disposicion,
            "principal": disposicion == principal,
            "piezas": len(medidas[disposicion]),
            "solidos": len(propias),
            "volumen": round(sum(e["volumen"] for e in propias), 2),
            "bbox": caja,
            "medidas": [round(caja[i + 1] - caja[i], 2) for i in (0, 2, 4)],
            "ausentes": [n for n in todas if n not in medidas[disposicion]],
        })
    desajustes = []
    for nombre in todas:
        vistas = {d: p[nombre] for d, p in medidas.items() if nombre in p}
        volumenes = [v["volumen"] for v in vistas.values()]
        motivos = []
        if len({v["solidos"] for v in vistas.values()}) > 1:
            motivos.append("número de sólidos distinto")
        if max(volumenes) - min(volumenes) > TOLERANCIA_VOLUMEN_REL * max(volumenes):
            motivos.append("volumen distinto")
        if motivos:
            desajustes.append({
                "pieza": nombre,
                "motivo": " y ".join(motivos),
                "disposiciones": {d: {"solidos": v["solidos"], "volumen": round(v["volumen"], 2)}
                                  for d, v in vistas.items()},
            })
    return {
        "principal": principal,
        "impresion": disposicion_de_impresion(list(entradas)),
        "disposiciones": filas,
        "desajustes": desajustes,
        "sin_usar": sin_usar,
    }


def medir(carpeta: Path, forma: Any, entradas: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Check and measure the arrangements a script left in ``carpeta`` against
    the main geometry just imported. ``None`` when the script declared none;
    ``ValueError`` when they cannot be trusted. Writes nothing."""
    pedido = _leer_pedido(carpeta)
    if pedido is None:
        return None
    por_nombre = _solidos_por_nombre(forma, entradas)
    formas = _repartir(carpeta / protocolo.DISPOSICIONES_FORMAS, pedido["solidos_por_forma"])
    medidas = {pedido["principal"]: entradas}
    for disposicion, fila in pedido["otras"].items():
        medidas[disposicion] = solids.construir_entradas(_montar(fila, por_nombre, formas), list(fila))
    return {
        **pedido,
        "entradas": {d: e for d, e in medidas.items() if d != pedido["principal"]},
        "informe": _informe(pedido["principal"], medidas, pedido["sin_usar"]),
    }


def guardar(doc_id: str, ruta_step: Path, carpeta: Path, medido: dict[str, Any] | None) -> None:
    """Store measured arrangements and mark ``ruta_step`` as their owner. Call it
    before the STEP becomes the document's file."""
    if medido is None:
        return
    datos = json.dumps(medido, sort_keys=True, ensure_ascii=False).encode()
    formas = carpeta / protocolo.DISPOSICIONES_FORMAS
    step = formas.read_bytes() if medido["solidos_por_forma"] else b""
    clave = hashlib.sha256(datos + b"\0" + revision.normalizar_step(step)).hexdigest()
    directorio = _directorio(doc_id)
    directorio.mkdir(parents=True, exist_ok=True)
    if step:
        _escribir(directorio / f"{clave}.step.gz", gzip.compress(step, 6, mtime=0))
    _escribir(directorio / f"{clave}.json", datos)
    _marcar(ruta_step, clave)


def _escribir(destino: Path, datos: bytes) -> None:
    fd, temporal = tempfile.mkstemp(dir=destino.parent, prefix=".tmp")
    with os.fdopen(fd, "wb") as f:
        f.write(datos)
    os.replace(temporal, destino)


# ------------------------------------------------------------ lectura


def cargar(doc_id: str, ruta: Path | None) -> dict[str, Any] | None:
    """The stored arrangements of the geometry in ``ruta`` right now."""
    clave = clave_de(ruta) if ruta is not None and ruta.suffix.lower() in (".step", ".stp") else None
    if clave is None:
        return None
    try:
        datos = json.loads((_directorio(doc_id) / f"{clave}.json").read_bytes())
    except (OSError, ValueError):
        return None
    datos["clave"] = clave
    return datos


def informe(doc_id: str, ruta: Path | None) -> dict[str, Any] | None:
    datos = cargar(doc_id, ruta)
    return datos["informe"] if datos else None


def resolver(doc_id: str, ruta: Path | None, pedida: str | None, para_imprimir: bool = False) -> str | None:
    """Arrangement to read, ``None`` for the main one. Without ``pedida``,
    printing uses the plate when there is one."""
    datos = cargar(doc_id, ruta)
    if datos is None:
        if pedida:
            raise DisposicionDesconocida(f"el documento no tiene la disposición '{pedida}'")
        return None
    nombres = [datos["principal"], *datos["otras"]]
    elegida = pedida or (datos["informe"]["impresion"] if para_imprimir else None)
    if elegida is None or elegida == datos["principal"]:
        return None
    if elegida not in nombres:
        raise DisposicionDesconocida(f"disposición '{elegida}' desconocida (hay: {', '.join(nombres)})")
    return elegida


def forma(doc_id: str, ruta: Path, nombre: str, principal: Any,
          entradas: list[dict[str, Any]]) -> tuple[Any, list[dict[str, Any]]]:
    """``(shape, entradas)`` of a non-main arrangement, from the main shape and
    its entries: the same pair every reader of a document already takes."""
    datos = cargar(doc_id, ruta)
    if datos is None or nombre not in datos["otras"]:
        raise DisposicionDesconocida(f"el documento no tiene la disposición '{nombre}'")
    grupos: list[list[Any]] = []
    if datos["solidos_por_forma"]:
        comprimido = _directorio(doc_id) / f"{datos['clave']}.step.gz"
        with tempfile.TemporaryDirectory(prefix="forja_disposicion_") as temporal:
            step = Path(temporal) / protocolo.DISPOSICIONES_FORMAS
            try:
                step.write_bytes(gzip.decompress(comprimido.read_bytes()))
            except OSError as exc:
                raise ValueError("faltan las formas guardadas de la disposición; vuelve a aplicar el script") from exc
            grupos = _repartir(step, datos["solidos_por_forma"])
    montada = _montar(datos["otras"][nombre], _solidos_por_nombre(principal, entradas), grupos)
    return montada, datos["entradas"][nombre]
