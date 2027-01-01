"""Cada herramienta que usa el agente, contada en la conversación de Forja (ADR 0055).

`contada(nombre, f)` envuelve una herramienta sin tocar su firma: anota el paso al empezar, lo cierra al
acabar con lo que salió y, si la persona ha escrito algo mientras tanto, se lo da al agente en el mismo
resultado (`mensajes_de_la_persona`). Contar un paso nunca hace fallar la herramienta.
"""
from __future__ import annotations

import functools
from collections.abc import Callable
from typing import Any

from mcp_server import client


def _mm(bbox: Any) -> str | None:
    try:
        lados = [bbox[1] - bbox[0], bbox[3] - bbox[2], bbox[5] - bbox[4]]
        return " × ".join(f"{x:.0f}" for x in lados) + " mm"
    except (TypeError, IndexError, KeyError):
        return None


def _plural(n: int, uno: str, varios: str) -> str:
    return f"{n} {uno if n == 1 else varios}"


def _pieza(r: dict[str, Any]) -> str | None:
    n = r.get("solidos")
    partes = [_plural(n, "pieza", "piezas") if isinstance(n, int) else None, _mm(r.get("bbox"))]
    return " · ".join(p for p in partes if p) or None


def _modelar(a: dict[str, Any]) -> str:
    if a.get("ensayo"):
        return "Ensaya una idea"
    return "Rehace la pieza" if a.get("documento_id") else "Modela la primera versión"


def _puesta(r: dict[str, Any]) -> str | None:
    if r.get("problemas"):
        return str(r["problemas"][0])
    if r.get("ok"):
        return "Entra y deja ver" if "vision_%" in r else "Encaja"
    return None


def _choques(r: dict[str, Any]) -> str:
    n = len(r.get("choques") or [])
    return _plural(n, "choque", "choques") if n else "Nada choca"


def _impresion(r: dict[str, Any]) -> str | None:
    n = r.get("problemas")
    n = len(n) if isinstance(n, list) else n
    return None if not isinstance(n, int) else _plural(n, "cosa por mirar", "cosas por mirar") if n else "Lista para imprimir"


RAMAS = {"crear": "Abre otra versión", "cambiar": "Cambia de versión", "comparar": "Compara dos versiones",
         "fusionar": "Junta dos versiones", "traer_pieza": "Trae una pieza de otra versión"}


def _variantes(r: dict[str, Any]) -> str | None:
    n = len(salidas(r))
    return f"{_plural(n, 'lista', 'listas')} para elegir" if n else "No salió ninguna"


def salidas(r: dict[str, Any]) -> list[dict[str, Any]]:
    """Las variantes que salieron, con lo que la conversación enseña de cada una."""
    return [{"rama": str(v["rama"])[:64], "porque": str(v.get("porque") or "")[:200] or None, "medidas": v.get("medidas"), "volumen": v.get("volumen")}
            for v in (r.get("variantes") or []) if isinstance(v, dict) and v.get("rama") and not v.get("error")][:4]


# herramienta -> (qué hace, qué salió). Lo que no está aquí solo cuenta como señal de vida.
PASOS: dict[str, tuple[str | Callable[[dict[str, Any]], str], Callable[[dict[str, Any]], str | None] | None]] = {
    "cabeza": ("Mira las medidas de tu cabeza", lambda r: "Es una cabeza media: aún no te has medido" if r.get("de_muestra") else "Las tuyas"),
    "ejemplo": ("Repasa ejemplos", None),
    "ejecutar_script": (_modelar, _pieza),
    "abrir_archivo": ("Abre un archivo", _pieza),
    "captura": ("Mira cómo queda", None),
    "percibir": ("Revisa cómo se tocan las piezas", None),
    "rasgos_malla": ("Busca caras y agujeros", None),
    "comparar_con_referencia": ("Compara con el original", None),
    "check_colisiones": ("Comprueba que nada choque", _choques),
    "check_fdm": ("Revisa si se imprime bien", _impresion),
    "revisar_impresion": ("Revisa si se imprime bien", _impresion),
    "verificar_requisitos": ("Repasa lo que pediste", None),
    "probar_en_cabeza": ("Te la pone en la cabeza", _puesta),
    "probar_con_objeto": ("La prueba con tu objeto", _puesta),
    "resistencia": ("Calcula si aguanta", None),
    "montaje": ("Ensaya el montaje", None),
    "parametros": (lambda a: "Ajusta las medidas" if a.get("valores") else "Cambia los colores" if a.get("materiales")
                   else "Lee las medidas", None),
    "ensamble": ("Prepara el movimiento", None),
    "variantes": (lambda a: f"Hace {_plural(len(a.get('opciones') or []), 'variante', 'variantes')}", _variantes),
    "rama": (lambda a: RAMAS.get(a.get("accion")), None),
    "preparar_candidato": ("Prepara un cambio", None),
    "cupon": ("Prepara una prueba de encaje", None),
    "exportar": ("Exporta la pieza", None),
    "exportar_diseno": ("Exporta la pieza", None),
    "conservar_documento": ("Guarda la pieza en el almacén", None),
    "restaurar": ("Vuelve a una versión anterior", None),
}


def _doc_de(argumentos: dict[str, Any], r: Any) -> str | None:
    if isinstance(r, dict) and isinstance(r.get("id"), str) and "bbox" in r:
        return r["id"]
    d = argumentos.get("documento_id") or argumentos.get("id")
    return d if isinstance(d, str) else None


def cierre(nombre: str, argumentos: dict[str, Any], r: Any) -> dict[str, Any]:
    """Cómo acabó: estado, una línea y el documento. Pura, para probarla."""
    doc = _doc_de(argumentos, r)
    if isinstance(r, dict) and r.get("error"):
        return {"estado": "fallo", "detalle": "No salió: lo corrige" if nombre == "ejecutar_script"
                else str(r.get("mensaje") or "No se pudo")[:200], "documento_id": doc}
    detalle = None
    contar = PASOS.get(nombre, (None, None))[1]
    if contar is not None and isinstance(r, dict):
        try:
            detalle = contar(r)
        except Exception:  # noqa: BLE001 - un resultado raro no estropea nada
            detalle = None
    return {"estado": "hecho", "detalle": detalle[:300] if detalle else None, "documento_id": doc,
            **({"variantes": salidas(r)} if nombre == "variantes" and isinstance(r, dict) else {})}


def contada(nombre: str, f: Callable[..., Any]) -> Callable[..., Any]:
    @functools.wraps(f)
    def con_paso(*args: Any, **kwargs: Any) -> Any:
        texto = PASOS.get(nombre, (None, None))[0]
        texto = texto(kwargs) if callable(texto) else texto
        doc = _doc_de(kwargs, None)
        abierto = client.anotar_paso({"herramienta": nombre, "texto": texto, "documento_id": doc})
        try:
            r = f(*args, **kwargs)
        except BaseException:
            client.anotar_paso({"id": abierto.get("id"), "herramienta": nombre, "estado": "fallo", "detalle": "No se pudo"})
            raise
        fin = client.anotar_paso({"id": abierto.get("id"), "herramienta": nombre, **cierre(nombre, kwargs, r),
                                  "recoger": isinstance(r, dict) and nombre != "esperar_indicacion"})
        if isinstance(r, dict) and fin.get("encargos"):
            r = {**r, "mensajes_de_la_persona": fin["encargos"]}
        return r

    return con_paso
