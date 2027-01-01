"""«Automático» (ADR 0056): qué modelo y cuánto esfuerzo pide cada mensaje. Pura y sin llamadas: decide al
instante y siempre dice por qué. Los nombres son los alias de Claude Code, que apuntan al último de cada familia."""
from __future__ import annotations

import re
import unicodedata

ESFUERZOS = ("low", "medium", "high", "xhigh", "max")

_RETOQUE = re.compile(r"\b(color\w*|pint\w*|negr[oa]s?|blanc[oa]s?|roj[oa]s?|azul(?:es)?|verdes?|amarill[oa]s?|dorad[oa]s?|platead[oa]s?|gris(?:es)?|"
                      r"naranjas?|morad[oa]s?|rosas?|metal\w*|cromad[oa]s?|brillan\w*|mate|nombre|llama\w*|renombra\w*|guarda\w*)\b")
_FORMA = re.compile(r"\b(anad\w*|agreg\w*|pon(?:le|me)?|quita\w*|haz\w*|corta\w*|agujer\w*|redonde\w*|mas|menos|alarg\w*|acort\w*|grand\w*|pequen\w*|"
                    r"gruesa?s?|fin[oa]s?|ancho?s?|alto?s?|largo?s?|mueve\w*|gira\w*|une\w*|separa\w*|cambia\w*)\b")
# «pon las alas negras» retoca lo que hay; «ponle alas negras» añade algo.
_COLOCA = re.compile(r"\b(?:pon|haz|cambia)\w*\s+(?:el|la|los|las)\b")
_PREGUNTA = re.compile(r"^\W*(que|como|cuanto\w*|cual\w*|por que|donde|cuando|se puede|puedo|puedes decir|cabe|aguanta|sirve)\b")
_QUEJA = re.compile(r"\b(no me gusta|no es lo que|esta mal|sigue (?:mal|igual|sin)|otra vez|no funciona|no sirve|fe[oa]s?|peor|no cabe|no entra|arregl\w*|equivoc\w*)\b")
_SENCILLA = re.compile(r"\b(cubo|caja|arandela|placa|disco|cilindro|tapon|tapa|gancho|separador|calzo|llavero)\b")


def _llano(texto: str) -> str:
    t = unicodedata.normalize("NFD", texto.lower())
    return " ".join("".join(c for c in t if unicodedata.category(c) != "Mn").split())



def decidir(texto: str, *, tiene_pieza: bool = False, fallo_antes: bool = False) -> dict[str, str]:
    """``{modelo, esfuerzo, porque}``. ``tiene_pieza``: se habla de una pieza que ya existe."""
    t = _llano(texto)
    palabras = len(t.split())
    if _QUEJA.search(t) or fallo_antes:
        return {"modelo": "opus", "esfuerzo": "xhigh" if not tiene_pieza else "high", "porque": "Algo no salió: se lo piensa más"}
    if _PREGUNTA.search(t) and palabras <= 30:
        return {"modelo": "sonnet", "esfuerzo": "low", "porque": "Es una pregunta"}
    if tiene_pieza:
        if palabras <= 30 and _RETOQUE.search(t) and not _FORMA.search(_RETOQUE.sub(" ", _COLOCA.sub(" ", t))):
            return {"modelo": "sonnet", "esfuerzo": "low", "porque": "Es un retoque"}
        return {"modelo": "opus", "esfuerzo": "medium", "porque": "Es un cambio de forma"}
    if palabras <= 12 and _SENCILLA.search(t):
        return {"modelo": "opus", "esfuerzo": "medium", "porque": "Es una pieza sencilla"}
    return {"modelo": "opus", "esfuerzo": "high", "porque": "Es una pieza nueva"}


def encajar(modelo: str, esfuerzo: str | None, modelos: list[dict]) -> tuple[str | None, str | None]:
    """Lo pedido, dentro de lo que ofrece la cuenta: un modelo que ya no está pasa al de la casa y un esfuerzo
    que no admite baja al mayor que sí."""
    if not modelos:
        return modelo, esfuerzo
    ficha = next((m for m in modelos if m["id"] == modelo), None) or next((m for m in modelos if m["id"] == "default"), None)
    if ficha is None:
        return None, esfuerzo
    niveles = ficha.get("esfuerzos") or []
    if esfuerzo is None or not niveles:
        return ficha["id"], None
    if esfuerzo not in niveles:
        tope = ESFUERZOS.index(esfuerzo) if esfuerzo in ESFUERZOS else 1
        menores = [n for n in niveles if n in ESFUERZOS and ESFUERZOS.index(n) <= tope]
        esfuerzo = menores[-1] if menores else niveles[0]
    return ficha["id"], esfuerzo
