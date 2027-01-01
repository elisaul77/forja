"""«Automático» (ADR 0056): qué modelo y cuánto esfuerzo lleva cada mensaje."""
from __future__ import annotations

import pytest

from modelo_auto import decidir, encajar

MODELOS = [{"id": "default", "esfuerzos": ["low", "medium", "high"]}, {"id": "opus", "esfuerzos": ["low", "medium", "high", "xhigh", "max"]},
           {"id": "viejo", "esfuerzos": []}]


@pytest.mark.parametrize("texto, pieza, modelo, esfuerzo", [
    ("Pon las alas de los lados negras con el emblema dorado, y la luna plateada", True, "sonnet", "low"),
    ("píntalo de rojo", True, "sonnet", "low"),
    ("cambia el color de la visera a azul", True, "sonnet", "low"),
    ("¿aguanta 5 kilos?", True, "sonnet", "low"),
    ("ponle alas negras", True, "opus", "medium"),
    ("haz las aletas más largas", True, "opus", "medium"),
    ("una caja con tapa", False, "opus", "medium"),
    ("quiero un casco samurái con una media luna", False, "opus", "high"),
    ("no me gusta, está feo", True, "opus", "high"),
])
def test_cada_mensaje_lleva_lo_suyo(texto, pieza, modelo, esfuerzo):
    d = decidir(texto, tiene_pieza=pieza)
    assert (d["modelo"], d["esfuerzo"]) == (modelo, esfuerzo) and d["porque"]


def test_si_la_vez_anterior_fallo_se_lo_piensa_mas():
    assert decidir("píntalo de rojo", tiene_pieza=True, fallo_antes=True)["modelo"] == "opus"


def test_solo_se_pide_lo_que_la_cuenta_ofrece():
    assert encajar("opus", "max", MODELOS) == ("opus", "max")
    assert encajar("fable", "xhigh", MODELOS) == ("default", "high")
    assert encajar("viejo", "high", MODELOS) == ("viejo", None)
    assert encajar("opus", "high", []) == ("opus", "high")
