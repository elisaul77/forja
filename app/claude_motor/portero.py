"""El portero (ADR 0056): presta a Forja la sesión de Claude de este equipo, y nada más.

Corre en un contenedor propio SIN red. Es el único que ve la carpeta de Claude del anfitrión, en solo lectura,
y de ella solo saca una cosa: el permiso temporal (unas horas) con el que Claude habla con Anthropic. La llave
que renueva la sesión se queda donde está: cada una vale una sola vez y usarla aquí desconectaría al Claude de
la persona. Cuando ese Claude renueva su sesión, el portero ve el archivo nuevo y presta el permiso nuevo.

Nunca imprime lo que lee.
"""
from __future__ import annotations

import json
import os
import tempfile
import time
from pathlib import Path
from typing import Any

ORIGEN = Path(os.environ.get("PORTERO_ORIGEN", "/anfitrion")) / ".credentials.json"
DESTINO = Path(os.environ.get("PORTERO_DESTINO", "/prestada")) / "permiso.json"
CADA_S = 3.0


def permiso(texto: str) -> dict[str, Any] | None:
    """Lo que se presta: el permiso, cuándo caduca y el tipo de plan. Nunca la llave de renovar."""
    try:
        d = json.loads(texto)["claudeAiOauth"]
        token, caduca = d["accessToken"], float(d["expiresAt"]) / 1000
    except (ValueError, KeyError, TypeError):
        return None
    if not isinstance(token, str) or not token:
        return None
    plan = d.get("subscriptionType")
    return {"permiso": token, "caduca": caduca, "plan": plan if isinstance(plan, str) else None}


def escribir(ruta: Path, datos: dict[str, Any] | None) -> None:
    if datos is None:
        ruta.unlink(missing_ok=True)
        return
    fd, tmp = tempfile.mkstemp(dir=ruta.parent)  # 0600
    with os.fdopen(fd, "w") as f:
        json.dump(datos, f)
    os.replace(tmp, ruta)


def una_vuelta(antes: Any) -> Any:
    try:
        e = ORIGEN.stat()
        firma: Any = (e.st_ino, e.st_mtime_ns, e.st_size)
    except OSError:
        firma = "no hay"
    if firma == antes:
        return antes
    datos = None
    if firma != "no hay":
        try:
            datos = permiso(ORIGEN.read_text())
        except OSError:
            datos = None
    escribir(DESTINO, datos)
    print("permiso prestado" if datos else "este equipo no tiene una sesión de Claude que prestar", flush=True)
    return firma


def main() -> None:
    antes: Any = None
    while True:
        try:
            antes = una_vuelta(antes)
        except OSError as error:
            print(f"no se pudo prestar el permiso: {error.__class__.__name__}", flush=True)
        time.sleep(CADA_S)


if __name__ == "__main__":
    main()
