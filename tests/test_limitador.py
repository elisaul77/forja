"""ADR 0039: limitador de claves incorrectas (app/limitador.py).

Cuenta solo valores incorrectos DISTINTOS (una huella HMAC con sal del proceso,
en memoria), por IP y en global, con memoria acotada; cuando un cubo se agota la
peticion recibe 429 sin que se evalue la clave.
"""
from __future__ import annotations

import limitador


class _Reloj:
    def __init__(self) -> None:
        self.t = 1000.0

    def __call__(self) -> float:
        return self.t


def _nuevo(**kw) -> tuple[limitador.Limitador, _Reloj]:
    reloj = _Reloj()
    return limitador.Limitador(reloj=reloj, **kw), reloj


def test_parametros_del_plan():
    assert (limitador.POR_IP, limitador.GLOBAL, limitador.VENTANA_S) == (10, 60, 60.0)
    assert (limitador.MAX_IPS, limitador.MAX_HUELLAS) == (256, 1024)


def test_diez_distintas_agotan_la_ip():
    lim, _ = _nuevo()
    for i in range(10):
        assert lim.espera("1.1.1.1") is None
        lim.fallo("1.1.1.1", f"mala-{i}")
    espera = lim.espera("1.1.1.1")
    assert isinstance(espera, int) and espera >= 1
    assert lim.espera("2.2.2.2") is None  # otra IP sigue pudiendo


def test_la_misma_clave_repetida_cuenta_una_vez():
    lim, _ = _nuevo()
    for _ in range(500):
        assert lim.espera("1.1.1.1") is None
        lim.fallo("1.1.1.1", "clave-vieja-del-agente")


def test_fallo_dice_si_gasto_una_ficha():
    """Revision P3 (ADR 0041): `fallo` devuelve True solo si el valor era nuevo
    y gasto ficha; clave.verificar_codigo solo cuenta esos hacia MAX_FALLOS."""
    lim, _ = _nuevo()
    assert lim.fallo("1.1.1.1", "a") is True
    assert lim.fallo("1.1.1.1", "a") is False
    assert lim.fallo("2.2.2.2", "a") is False
    assert lim.fallo("1.1.1.1", "b") is True


def test_la_misma_clave_desde_otra_ip_tampoco_cuenta_de_nuevo():
    lim, _ = _nuevo()
    lim.fallo("1.1.1.1", "x")
    for i in range(50):
        lim.fallo(f"10.0.0.{i}", "x")
    assert lim.espera("10.0.0.3") is None


def test_el_cubo_se_rellena_con_el_tiempo():
    lim, reloj = _nuevo()
    for i in range(10):
        lim.fallo("1.1.1.1", f"m{i}")
    espera = lim.espera("1.1.1.1")
    assert espera is not None
    reloj.t += espera
    assert lim.espera("1.1.1.1") is None
    reloj.t += 60
    for i in range(10):
        assert lim.espera("1.1.1.1") is None
        lim.fallo("1.1.1.1", f"n{i}")


def test_tope_global():
    lim, _ = _nuevo()
    for i in range(60):
        lim.fallo(f"10.0.{i // 5}.{i}", f"g{i}")  # 5 por IP: ninguna IP agotada
    assert lim.espera("10.9.9.9") is not None  # el global si


def test_memoria_acotada():
    lim, _ = _nuevo()
    for i in range(5000):
        lim.fallo(f"ip-{i}", f"valor-{i}")
    n_ips, n_huellas = lim.tamano()
    assert n_ips <= limitador.MAX_IPS
    assert n_huellas <= limitador.MAX_HUELLAS


def test_la_huella_no_es_el_valor():
    lim, _ = _nuevo()
    lim.fallo("1.1.1.1", "VALOR-RECONOCIBLE-123")
    huellas = lim._huellas  # noqa: SLF001 - inspeccion del estado en memoria
    assert all(isinstance(h, bytes) and len(h) == 8 for h in huellas)
    assert all(b"VALOR" not in h for h in huellas)


def test_espera_sin_fallos_no_crea_cubos():
    lim, _ = _nuevo()
    for i in range(1000):
        assert lim.espera(f"ip-{i}") is None
    assert lim.tamano() == (0, 0)


def test_reiniciar_vacia_todo():
    lim, _ = _nuevo()
    for i in range(10):
        lim.fallo("1.1.1.1", f"m{i}")
    lim.reiniciar()
    assert lim.espera("1.1.1.1") is None
    assert lim.tamano() == (0, 0)
