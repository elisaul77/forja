"""Unión · Cola de milano deslizante.

Técnica: una lengüeta en forma de trapecio (más ancha en la punta que en la
raíz) entra de lado en una ranura con la misma forma; una vez dentro no se
puede separar tirando, solo deslizando. Las dos piezas se dibujan desde
arriba y se extruyen, así que se imprimen planas y sin soportes.

La holgura se mide PERPENDICULAR a las caras inclinadas y sale del perfil
calibrado de tu impresora; `ajuste_fino` la corrige.
"""
import math

from build123d import *

PARAMETROS = {
    "ancho_raiz": {"valor": 8, "min": 4, "max": 30, "unidad": "mm"},
    "angulo": {"valor": 14, "min": 8, "max": 25, "unidad": "grados"},
    "profundidad": {"valor": 7, "min": 4, "max": 20, "unidad": "mm"},
    "grosor": {"valor": 6, "min": 3, "max": 20, "unidad": "mm"},
    "ajuste_fino": {"valor": 0.0, "min": -0.2, "max": 0.3, "unidad": "mm"},
}


def _holgura(p):
    base = globals()["ajuste"]("eje_deslizante") if "ajuste" in globals() else 0.25
    return max(0.1, base + p["ajuste_fino"])


def _perfil(puntos, alto):
    return extrude(Face(Wire.make_polygon([Vector(x, y) for x, y in puntos], close=True)), alto)


def construir(p):
    a, d, grosor = p["ancho_raiz"], p["profundidad"], p["grosor"]
    angulo = math.radians(p["angulo"])
    c = _holgura(p)
    b = a + 2 * d * math.tan(angulo)          # ancho en la punta
    lateral = c / math.cos(angulo)            # holgura perpendicular -> desplazamiento lateral
    medio = max(b, a) / 2 + 8                  # medio ancho de las placas

    macho = _perfil([
        (-20, -medio), (0, -medio), (0, -a / 2), (d, -b / 2), (d, b / 2), (0, a / 2), (0, medio), (-20, medio),
    ], grosor)

    # La ranura es la lengüeta agrandada `c` en perpendicular por cada lado y
    # en el fondo. La hembra empieza a `c` del hombro del macho.
    bloque = _perfil([(c, -medio), (d + 12, -medio), (d + 12, medio), (c, medio)], grosor)
    semi = lambda x: a / 2 + math.tan(angulo) * x + lateral   # medio ancho de la ranura en x
    xa, xb = c - 1, d + c
    ranura = _perfil([(xa, -semi(xa)), (xb, -semi(xb)), (xb, semi(xb)), (xa, semi(xa))], grosor)
    hembra = bloque - ranura
    return {"macho": macho, "hembra": hembra}
