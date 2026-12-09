"""ADR 0039: limite de ritmo para claves incorrectas.

Mismo patron de cubos que el registro de errores del navegador (ADR 0031): un
cubo de fichas por IP (como mucho ``MAX_IPS``, se expulsa el usado hace mas
tiempo) y uno global. Solo cuentan los valores incorrectos **distintos**: cada
valor fallido deja una huella (HMAC-SHA256 con una sal aleatoria del proceso,
8 bytes, solo en memoria, como mucho ``MAX_HUELLAS``). Repetir el mismo valor
incorrecto no es un intento nuevo, de modo que un agente que sigue con una clave
vieja no bloquea a la persona que comparte su IP (la pasarela de Docker).

Una clave CORRECTA nunca se limita ni gasta fichas: se compara primero
(``auth.verificar_clave``) y solo un valor incorrecto consulta ``espera(ip)``;
con el cubo vacio recibe 429 en vez de 401. Una peticion sin credencial no
cuenta nunca. Nada de lo que entra se registra.
"""
from __future__ import annotations

import hashlib
import hmac
import math
import os
import threading
import time
from collections import OrderedDict
from collections.abc import Callable

VENTANA_S = 60.0
POR_IP = 10
GLOBAL = 60
MAX_IPS = 256
MAX_HUELLAS = 1024


class _Cubo:
    """``capacidad`` fichas que se rellenan a ``capacidad`` por ventana."""

    def __init__(self, capacidad: int, ahora: float) -> None:
        self.capacidad = float(capacidad)
        self.fichas = float(capacidad)
        self.tasa = capacidad / VENTANA_S
        self.ultimo = ahora

    def _rellenar(self, ahora: float) -> None:
        self.fichas = min(self.capacidad, self.fichas + max(0.0, ahora - self.ultimo) * self.tasa)
        self.ultimo = max(self.ultimo, ahora)

    def espera(self, ahora: float) -> int | None:
        self._rellenar(ahora)
        if self.fichas >= 1.0:
            return None
        return max(1, math.ceil((1.0 - self.fichas) / self.tasa))

    def gastar(self, ahora: float) -> None:
        self._rellenar(ahora)
        self.fichas = max(0.0, self.fichas - 1.0)


class Limitador:
    def __init__(
        self,
        por_ip: int = POR_IP,
        global_: int = GLOBAL,
        max_ips: int = MAX_IPS,
        max_huellas: int = MAX_HUELLAS,
        reloj: Callable[[], float] = time.monotonic,
    ) -> None:
        self._por_ip = por_ip
        self._capacidad_global = global_
        self._max_ips = max_ips
        self._max_huellas = max_huellas
        self._reloj = reloj
        self._sal = os.urandom(16)
        self._lock = threading.Lock()
        self._cubos: OrderedDict[str, _Cubo] = OrderedDict()
        self._huellas: OrderedDict[bytes, None] = OrderedDict()
        self._global = _Cubo(global_, reloj())

    def reiniciar(self) -> None:
        with self._lock:
            self._cubos.clear()
            self._huellas.clear()
            self._global = _Cubo(self._capacidad_global, self._reloj())

    def tamano(self) -> tuple[int, int]:
        with self._lock:
            return len(self._cubos), len(self._huellas)

    def espera(self, ip: str) -> int | None:
        """None: se puede evaluar la credencial. Si no, segundos para `Retry-After`."""
        ahora = self._reloj()
        with self._lock:
            cubo = self._cubos.get(ip)
            if cubo is not None:
                n = cubo.espera(ahora)
                if n is not None:
                    return n
            return self._global.espera(ahora)

    def fallo(self, ip: str, valor: str) -> bool:
        """Anota un valor incorrecto; si ya se vio, no cuenta otra vez. True solo si
        era nuevo y gasto ficha (ADR 0041: solo esos cuentan para regenerar el codigo)."""
        huella = hmac.new(self._sal, valor.encode("utf-8", "surrogatepass"), hashlib.sha256).digest()[:8]
        ahora = self._reloj()
        with self._lock:
            if huella in self._huellas:
                self._huellas.move_to_end(huella)
                return False
            self._huellas[huella] = None
            while len(self._huellas) > self._max_huellas:
                self._huellas.popitem(last=False)
            cubo = self._cubos.get(ip)
            if cubo is None:
                cubo = self._cubos[ip] = _Cubo(self._por_ip, ahora)
                while len(self._cubos) > self._max_ips:
                    self._cubos.popitem(last=False)
            else:
                self._cubos.move_to_end(ip)
            cubo.gastar(ahora)
            self._global.gastar(ahora)
            return True
