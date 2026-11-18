"""Unión · Clip en voladizo (snap-fit).

Técnica: el macho lleva un brazo flexible con un gancho en la punta; la
hembra, un canal por donde entra el brazo y un escalón donde el gancho queda
retenido. El gancho tiene rampa por delante (entra empujando) y cara recta
por detrás (no sale solo). Las dos piezas se dibujan de perfil y se extruyen,
así que se imprimen tumbadas, sin soportes y con las capas A LO LARGO del
brazo: es la orientación que aguanta la flexión.

La holgura sale del perfil calibrado de tu impresora (`ajuste("eje_deslizante")`);
`ajuste_fino` la corrige si el clip te queda duro o flojo.
"""
from build123d import *

PARAMETROS = {
    "largo_brazo": {"valor": 18, "min": 10, "max": 40, "unidad": "mm"},
    "grosor_brazo": {"valor": 1.6, "min": 1.0, "max": 3.0, "unidad": "mm"},
    "gancho": {"valor": 1.2, "min": 0.6, "max": 2.5, "unidad": "mm"},
    "ancho": {"valor": 8, "min": 4, "max": 20, "unidad": "mm"},
    "ajuste_fino": {"valor": 0.0, "min": -0.2, "max": 0.3, "unidad": "mm"},
}

# Deformación máxima admisible en la raíz del brazo (PLA ~2 %, PETG ~4 %).
DEFORMACION_MAX = 0.03


def _holgura(p):
    base = globals()["ajuste"]("eje_deslizante") if "ajuste" in globals() else 0.25
    return max(0.1, base + p["ajuste_fino"])


def _perfil(puntos, alto):
    return extrude(Face(Wire.make_polygon([Vector(x, y) for x, y in puntos], close=True)), alto)


def construir(p):
    L, t, h, ancho = p["largo_brazo"], p["grosor_brazo"], p["gancho"], p["ancho"]
    c = _holgura(p)
    deformacion = 1.5 * t * h / (L * L)
    if deformacion > DEFORMACION_MAX:
        raise ValueError(
            f"el brazo se rompería al entrar (deformación {deformacion:.1%} > {DEFORMACION_MAX:.0%}): "
            "alarga el brazo, adelgázalo o reduce el gancho")
    largo_gancho = 2.0 * h          # rampa de entrada a ~27 grados
    pared = 2.4

    # Macho: cuerpo + brazo + gancho (cara recta atrás, rampa hacia la punta).
    macho = _perfil([
        (-12, -6), (0, -6), (0, 0), (L, 0), (L, t),
        (L - largo_gancho, t + h), (L - largo_gancho, t), (0, t), (0, 6 + t), (-12, 6 + t),
    ], ancho)

    # Hembra: bloque con el canal del brazo (con sitio para que flexione hacia
    # abajo al entrar) y el alojamiento del gancho detrás del escalón.
    x0 = c                         # la hembra empieza a `c` del hombro del macho
    fondo = L + c + 1.0            # hasta dónde llega el canal (ciego: une las dos mitades)
    x1 = fondo + pared
    escalon = L - largo_gancho - c  # el gancho queda detrás del escalón, a `c` de él
    y_bajo, y_canal, y_alto = -(h + c), t + c, t + h + c
    bloque = _perfil([(x0, y_bajo - pared), (x1, y_bajo - pared), (x1, y_alto + pared), (x0, y_alto + pared)], ancho)
    canal = _perfil([(x0 - 1, y_bajo), (fondo, y_bajo), (fondo, y_canal), (x0 - 1, y_canal)], ancho)
    alojamiento = _perfil([(escalon, y_canal - 0.01), (fondo, y_canal - 0.01), (fondo, y_alto), (escalon, y_alto)], ancho)
    hembra = bloque - canal - alojamiento
    return {"macho": macho, "hembra": hembra}
