"""Pistas para los errores de un script build123d: qué suele significar el
mensaje del kernel y qué probar. Solo texto fijo elegido por un patrón; nunca
se devuelve el traceback. Función pura (probada en `tests/test_agente.py`)."""
from __future__ import annotations

import re

_PISTAS: tuple[tuple[re.Pattern[str], str], ...] = tuple(
    (re.compile(patron, re.IGNORECASE), pista) for patron, pista in (
        (r"fillet|BRepFilletAPI|StdFail_NotDone.*fillet",
         "El filete no cabe: el radio debe ser menor que la mitad del lado más corto que toca "
         "(y que el espesor de la pared). Prueba un radio menor o filetea menos aristas a la vez."),
        (r"chamfer|BRepFilletAPI_MakeChamfer",
         "El chaflán no cabe en alguna arista: reduce la longitud o selecciona las aristas una a una."),
        (r"offset|shell|BRepOffset|MakeThickSolid",
         "El vaciado u offset falló: el espesor es mayor que el radio de alguna curva interior o la "
         "cara abierta no es plana. Prueba menos espesor o quita filetes antes de vaciar."),
        (r"Standard_NullObject|null (shape|object)|NoneType.*(wrapped|faces|edges)",
         "Una operación devolvió geometría vacía: una resta se comió toda la pieza, una intersección "
         "no se toca o un selector (faces/edges .filter/.sort) no encontró nada."),
        (r"BRepAlgoAPI|boolean|Standard_ConstructionError|BOPAlgo",
         "La booleana falló: suele pasar con caras coincidentes exactas. Solapa las piezas 0,01 mm "
         "o desplaza la herramienta de corte un poco más allá de la superficie."),
        (r"resultado.*(no definid|not defined|falta)|sin (la variable )?resultado",
         "El script debe asignar la figura final a `resultado` (una forma o un dict {nombre: forma})."),
        (r"sin solidos|no solid|0 solid",
         "El resultado no contiene sólidos: quizá es un boceto, una cara o un Compound vacío. "
         "Extruye el boceto o revisa que el `with BuildPart()` tenga operaciones dentro."),
        (r"NameError: name '(\w+)'",
         "Nombre sin definir: falta un import de build123d (`from build123d import *`) o hay una errata."),
        (r"PARAMS|KeyError",
         "Clave de parámetro inexistente: comprueba que el nombre esté en PARAMETROS y se lea "
         "como `params[\"nombre\"]` dentro de `construir(params)`."),
        (r"timeout|tard[oó] demasiado|no termin[oó]",
         "El script no terminó a tiempo: reduce la cantidad de filetes/booleanas en bucle, o sube "
         "`timeout`. Un patrón de muchas copias va mejor como una sola booleana con un Compound."),
        (r"BRepCheck|shape is not valid|s[oó]lido (inv[aá]lido|no v[aá]lido)",
         "El sólido salió inválido: suele venir de caras que se autointersecan (offset o barrido "
         "demasiado cerrado) o de dos cuerpos que solo se tocan en una arista."),
    )
)


def pista(mensaje: str | None) -> str | None:
    """La primera pista cuyo patrón aparece en `mensaje`, o `None`."""
    texto = str(mensaje or "")
    for patron, sugerencia in _PISTAS:
        if patron.search(texto):
            return sugerencia
    return None
