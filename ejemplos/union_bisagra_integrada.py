"""Unión · Bisagra impresa de una sola vez (print-in-place).

Técnica: las dos hojas se imprimen ya enlazadas, sin montar nada. La hoja
fija lleva los nudillos de los extremos y el del centro, unidos por un eje
macizo; la hoja móvil lleva los nudillos intermedios, huecos, que abrazan ese
eje sin tocarlo. Entre nudillo y nudillo, y entre eje y agujero, queda un
hueco que la impresora no llega a puentear, así que la bisagra sale suelta.

El hueco parte de la holgura deslizante de tu perfil calibrado más un margen
propio de imprimir-en-sitio; `ajuste_fino` lo corrige si sale pegada o floja.
Imprímela plana, tal como está, sin soportes.
"""
from build123d import *

PARAMETROS = {
    "largo": {"valor": 40, "min": 20, "max": 120, "unidad": "mm"},
    "ancho_hoja": {"valor": 18, "min": 8, "max": 60, "unidad": "mm"},
    "radio_nudillo": {"valor": 3.5, "min": 2.5, "max": 6, "unidad": "mm"},
    "grosor_hoja": {"valor": 2.4, "min": 1.6, "max": 5, "unidad": "mm"},
    "ajuste_fino": {"valor": 0.0, "min": -0.15, "max": 0.3, "unidad": "mm"},
}

NUDILLOS = 5                    # impares: 3 de la hoja fija, 2 de la móvil
MARGEN_EN_SITIO = 0.15          # extra sobre la holgura deslizante


def _holgura(p):
    base = globals()["ajuste"]("eje_deslizante") if "ajuste" in globals() else 0.25
    return max(0.25, base + MARGEN_EN_SITIO + p["ajuste_fino"])


def _cilindro(radio, y0, y1, z):
    """Cilindro con eje paralelo a Y, entre y0 e y1, centrado en x=0 a la altura z."""
    return Pos(0, (y0 + y1) / 2, z) * Rot(90, 0, 0) * Cylinder(radio, y1 - y0)


def _caja(x0, x1, y0, y1, z0, z1):
    return Pos((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2) * Box(x1 - x0, y1 - y0, z1 - z0)


def construir(p):
    largo, ancho, R, grosor = p["largo"], p["ancho_hoja"], p["radio_nudillo"], p["grosor_hoja"]
    c = _holgura(p)
    radio_eje = R - 1.4 - c
    if radio_eje < 1.0:
        raise ValueError("el nudillo es demasiado pequeño para un eje resistente: sube radio_nudillo")
    if grosor > R:
        raise ValueError("la hoja no puede ser más gruesa que el radio del nudillo")
    tramo = (largo - (NUDILLOS - 1) * c) / NUDILLOS
    inicios = [i * (tramo + c) for i in range(NUDILLOS)]
    borde = R + c                 # hasta dónde llega la hoja contraria sin rozar el nudillo

    fija = _caja(-ancho - borde, -borde, 0, largo, 0, grosor) + _cilindro(radio_eje, 0, largo, R)
    movil = _caja(borde, ancho + borde, 0, largo, 0, grosor)
    for i, y0 in enumerate(inicios):
        y1 = y0 + tramo
        if i % 2 == 0:
            fija += _cilindro(R, y0, y1, R) + _caja(-borde, 0, y0, y1, 0, grosor)
        else:
            nudillo = _cilindro(R, y0, y1, R) + _caja(0, borde, y0, y1, 0, grosor)
            movil += nudillo - _cilindro(radio_eje + c, y0 - 1, y1 + 1, R)
    return {"hoja_fija": fija, "hoja_movil": movil}
