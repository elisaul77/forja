"""Jarrón de olas, para probar «Mezclar».

Técnica: seis secciones onduladas a distintas alturas, unidas con un loft que
gira al subir. El hueco es el mismo loft con la pared descontada. Todas sus
medidas tienen mucho recorrido y conservan las mismas caras, así que cualquier
punto intermedio entre dos versiones también es un jarrón.
"""
from build123d import *
from math import cos, pi, radians, sin

PARAMETROS = {
    "alto": {"valor": 150, "min": 80, "max": 240, "unidad": "mm", "desc": "Alto"},
    "barriga": {"valor": 46, "min": 28, "max": 75, "unidad": "mm", "desc": "Barriga"},
    "cuello": {"valor": 22, "min": 12, "max": 45, "unidad": "mm", "desc": "Cuello"},
    "giro": {"valor": 30, "min": 0, "max": 120, "unidad": "°", "desc": "Giro"},
    "onda": {"valor": 3.0, "min": 0, "max": 9, "unidad": "mm", "desc": "Onda"},
}
MATERIALES = {
    "jarron": {"material": "PLA", "color": "#3f8f8a"},
    "pie": {"material": "PLA", "color": "#d9a441"},
}

OLAS = 8
PARED = 2.6
FONDO = 3
PIE = 6
# (altura de 0 a 1, parte de la barriga); sin parte, manda el cuello.
PERFIL = [(0, 0.62), (0.18, 0.86), (0.38, 1), (0.62, 0.72), (0.82, None), (1, None)]


def seccion(z, radio, onda, giro):
    puntos = []
    for i in range(OLAS * 2):
        a = radians(giro) + pi * i / OLAS
        r = radio + (onda if i % 2 == 0 else -onda)
        puntos.append((r * cos(a), r * sin(a)))
    return Plane.XY.offset(z) * make_face(Spline(*puntos, periodic=True))


def construir(p):
    alto = p["alto"]

    def radio(f, parte):
        return p["barriga"] * parte if parte else p["cuello"] * (1 if f < 1 else 1.28)

    def onda(f):
        return p["onda"] * (0.4 + 0.6 * f)

    fuera = loft([seccion(PIE + alto * f, radio(f, k), onda(f), p["giro"] * f) for f, k in PERFIL])
    # El hueco empieza sobre el fondo y sobresale 1 mm por la boca para abrirla limpia.
    dentro = loft([seccion(PIE + max(FONDO, alto * f) + (1 if f == 1 else 0), radio(f, k) - PARED, onda(f), p["giro"] * f)
                   for f, k in PERFIL])
    pie = Cylinder(p["barriga"] * 0.7, PIE, align=(Align.CENTER, Align.CENTER, Align.MIN))
    return {"jarron": fuera - dentro, "pie": pie}
