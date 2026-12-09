"""La lista de tests con marca `sandbox` (tests/sandbox_pruebas.txt) esta bien formada y viva.

La vigilancia por test (`_vigilar_sandbox` en conftest.py) hace fallar, en la suite
completa, a cualquier test que llegue al sandbox sin estar en la lista o que este en
la lista y ya no llegue. Aqui se comprueba, tambien en la tanda rapida, que la lista
no tiene entradas muertas (un test borrado o renombrado) y que la tanda rapida usa el
`ejecutar_script` real: nada sustituido.
"""
from __future__ import annotations

import re
from pathlib import Path

import scripts_runner
from conftest import LISTA_SANDBOX, leer_lista_sandbox

TESTS = Path(__file__).parent


def test_la_lista_existe_ordenada_y_sin_duplicados():
    lineas = [x for x in LISTA_SANDBOX.read_text().splitlines() if x.strip()]
    assert lineas, f"{LISTA_SANDBOX.name} esta vacia"
    assert lineas == sorted(set(lineas)), f"{LISTA_SANDBOX.name} debe estar ordenada y sin duplicados"


def test_cada_entrada_apunta_a_un_test_que_existe():
    muertas = []
    for nodeid in sorted(leer_lista_sandbox()):
        archivo, _, resto = nodeid.partition("::")
        ruta = TESTS / archivo
        nombre = re.split(r"\[", resto.split("::")[-1])[0]
        if not ruta.is_file() or not re.search(rf"^\s*(async\s+)?def {re.escape(nombre)}\(", ruta.read_text(), re.M):
            muertas.append(nodeid)
    assert not muertas, (
        f"entradas de {LISTA_SANDBOX.name} sin test ({len(muertas)}): {muertas[:10]}. "
        "Regenera la lista: FORJA_REGISTRAR_SANDBOX=1 scripts/test.sh"
    )


def test_ejecutar_script_es_el_real():
    # En la tanda rapida no se sustituye `ejecutar_script`: un test sin marca que lo
    # necesite falla de verdad en vez de saltarse.
    assert scripts_runner.ejecutar_script.__code__.co_filename.endswith("scripts_runner.py")
