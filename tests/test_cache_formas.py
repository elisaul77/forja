"""Shape cache per revision (T2, ADR 0038): `app/formas.py`.

Every geometric read (`percibir`, `colisiones`, `captura`, `caras`,
`caras_triangulos`, `fdm`, `medidas`, design queries through
`incorporar._grupos_origen`) imports a document's STEP at most once per
revision and process, answers byte for byte what it answered without the
cache, never serves the shape of another revision, and stays under its
memory limit. Documents are built in-process (upload of a STEP exported
here), so nothing in this file reaches the sandbox.
"""
from __future__ import annotations

import io
import os
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from build123d import Compound, Pos
from fastapi.testclient import TestClient

import auth
import design_geometry
import documents
import formas
import medidas
import parametros
import rutas_analisis
from kernel import b123d_kernel, mesh
from main import app

client = TestClient(app)

# Representative reads: every route that adopted the cache, with parameters
# that make each one compute something non-trivial.
LECTURAS = [
    "percibir?capas=contactos,cortes&cortes_z=2&cortes_z=4",
    "colisiones",
    "captura?ancho=160&alto=120",
    "fdm",
    "caras",
    "caras_triangulos",
    "medidas",
]


def _h() -> dict[str, str]:
    return {"X-Forja-Token": auth.obtener_token()}


def _subir(tmp_path: Path, nombre: str, figuras: list) -> str:
    origen = tmp_path / f"{nombre}.step"
    b123d_kernel.export_to_step(Compound(children=figuras), origen)
    r = client.post("/documentos", files={"file": (f"{nombre}.step", io.BytesIO(origen.read_bytes()))})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def _dos_cajas(tmp_path: Path, nombre: str = "dos") -> str:
    # The small box touches the big one's +X face: contacts, cuts and FDM
    # all have something to say.
    return _subir(tmp_path, nombre, [
        b123d_kernel.make_box(10, 10, 10),
        Pos(7.5, 0, 0) * b123d_kernel.make_box(5, 5, 5),
    ])


def _una_caja(tmp_path: Path, nombre: str = "una") -> str:
    return _subir(tmp_path, nombre, [Pos(0, 30, 0) * b123d_kernel.make_box(3, 3, 3)])


def _olvidar_caches_de_resultado(doc_id: str) -> None:
    """The two result caches that sit in front of the shape cache, so a read
    really reaches it."""
    medidas.olvidar(doc_id)
    rutas_analisis._cache_caras_triangulos.pop(doc_id, None)


def _leer(doc_id: str, lectura: str) -> tuple[int, bytes]:
    _olvidar_caches_de_resultado(doc_id)
    r = client.get(f"/documentos/{doc_id}/{lectura}")
    return r.status_code, r.content


def _todas(doc_id: str) -> dict[str, tuple[int, bytes]]:
    return {lectura: _leer(doc_id, lectura) for lectura in LECTURAS}


@pytest.fixture(autouse=True)
def _cache_limpia(monkeypatch):
    monkeypatch.delenv("FORJA_CACHE_FORMAS_MB", raising=False)
    monkeypatch.delenv("FORJA_CACHE_FORMAS_ENTRADA_MB", raising=False)
    formas.vaciar()
    yield
    formas.vaciar()


@pytest.fixture
def importaciones(monkeypatch) -> list[Path]:
    """Paths passed to the real STEP importer, in call order."""
    original = b123d_kernel.import_from_step
    llamadas: list[Path] = []

    def contar(ruta):
        llamadas.append(Path(ruta))
        return original(ruta)

    monkeypatch.setattr(b123d_kernel, "import_from_step", contar)
    return llamadas


def _de(llamadas: list[Path], doc_id: str) -> int:
    return sum(1 for ruta in llamadas if ruta == documents._files[doc_id])


@pytest.fixture
def docs():
    creados: list[str] = []
    yield creados
    for d in creados:
        client.delete(f"/documentos/{d}", headers=_h())


# ------------------------------------------------------------ one import per revision

def test_segunda_lectura_de_la_misma_revision_no_importa(tmp_path, docs, importaciones):
    doc = _dos_cajas(tmp_path)
    docs.append(doc)
    importaciones.clear()
    for lectura in LECTURAS:
        estado, _ = _leer(doc, lectura)
        assert estado == 200, lectura
    for lectura in LECTURAS:
        assert _leer(doc, lectura)[0] == 200
    assert _de(importaciones, doc) == 1
    stats = formas.estadisticas()
    assert stats["fallos"] == 1
    assert stats["aciertos"] == 2 * len(LECTURAS) - 1
    assert stats["importaciones"] == 1
    assert stats["entradas"] == 1


def test_consulta_de_diseno_usa_la_cache(tmp_path, docs, importaciones):
    doc = _dos_cajas(tmp_path)
    docs.append(doc)
    importaciones.clear()
    primero = design_geometry.objects(doc)
    segundo = design_geometry.objects(doc)
    assert _de(importaciones, doc) == 1
    assert list(primero) == list(segundo)
    for nombre in primero:
        assert primero[nombre].vertices.tobytes() == segundo[nombre].vertices.tobytes()
        assert primero[nombre].faces.tobytes() == segundo[nombre].faces.tobytes()


def test_nueva_revision_importa_de_nuevo_y_no_sirve_la_forma_anterior(
    tmp_path, docs, monkeypatch, importaciones
):
    doc, otro = _dos_cajas(tmp_path), _una_caja(tmp_path)
    docs += [doc, otro]
    antes = _leer(doc, "percibir")
    revision = documents._revisiones[doc]
    r = client.post(f"/documentos/{doc}/incorporar", json={"desde": otro}, headers=_h())
    assert r.status_code == 200, r.text
    assert documents._revisiones[doc] != revision
    importaciones.clear()  # the write path re-analyses the new STEP itself
    despues = _leer(doc, "percibir")
    assert despues[0] == 200 and despues != antes
    assert _de(importaciones, doc) == 1
    # The shape cached for the new revision has the incorporated piece: 3 solids.
    assert len(formas.cargar(doc, documents._files[doc]).solids()) == 3
    monkeypatch.setenv("FORJA_CACHE_FORMAS_MB", "0")
    assert _leer(doc, "percibir") == despues


# ------------------------------------------------------------ byte-identical on/off

@pytest.mark.parametrize("lectura", LECTURAS)
def test_respuesta_identica_con_y_sin_cache(tmp_path, docs, monkeypatch, lectura):
    doc = _dos_cajas(tmp_path)
    docs.append(doc)
    monkeypatch.setenv("FORJA_CACHE_FORMAS_MB", "0")
    sin_cache = _leer(doc, lectura)
    assert sin_cache[0] == 200, sin_cache
    assert formas.estadisticas()["entradas"] == 0
    monkeypatch.delenv("FORJA_CACHE_FORMAS_MB")
    fallo = _leer(doc, lectura)
    acierto = _leer(doc, lectura)
    assert formas.estadisticas()["aciertos"] >= 1
    assert sin_cache == fallo == acierto


def test_consulta_de_diseno_identica_con_y_sin_cache(tmp_path, docs, monkeypatch):
    doc = _dos_cajas(tmp_path)
    docs.append(doc)
    monkeypatch.setenv("FORJA_CACHE_FORMAS_MB", "0")
    sin_cache = design_geometry.objects(doc)
    monkeypatch.delenv("FORJA_CACHE_FORMAS_MB")
    design_geometry.objects(doc)
    con_cache = design_geometry.objects(doc)
    assert formas.estadisticas()["aciertos"] == 1
    assert list(sin_cache) == list(con_cache)
    for nombre in sin_cache:
        assert sin_cache[nombre].vertices.tobytes() == con_cache[nombre].vertices.tobytes()
        assert sin_cache[nombre].faces.tobytes() == con_cache[nombre].faces.tobytes()


# ------------------------------------------------------------ switch, bounds, counters

def test_desactivada_importa_en_cada_lectura(tmp_path, docs, monkeypatch, importaciones):
    doc = _dos_cajas(tmp_path)
    docs.append(doc)
    _leer(doc, "percibir")
    assert formas.estadisticas()["entradas"] == 1
    monkeypatch.setenv("FORJA_CACHE_FORMAS_MB", "0")
    importaciones.clear()
    for _ in range(3):
        assert _leer(doc, "percibir")[0] == 200
    assert _de(importaciones, doc) == 3
    # Switching it off at runtime also drops what was cached.
    stats = formas.estadisticas()
    assert stats["entradas"] == 0 and stats["bytes"] == 0


def test_valor_invalido_usa_el_por_defecto_y_avisa(tmp_path, docs, monkeypatch, caplog):
    doc = _dos_cajas(tmp_path)
    docs.append(doc)
    monkeypatch.setenv("FORJA_CACHE_FORMAS_MB", "mucho")
    with caplog.at_level("WARNING", logger="formas"):
        _leer(doc, "percibir")
        _leer(doc, "percibir")
    assert formas.estadisticas()["aciertos"] == 1
    assert formas.estadisticas()["limite_bytes"] == formas.LIMITE_MB_POR_DEFECTO * 2**20
    assert any("FORJA_CACHE_FORMAS_MB" in r.getMessage() for r in caplog.records)


def test_desalojo_lru_con_limite_pequeno(tmp_path, docs, monkeypatch, importaciones):
    a, b = _dos_cajas(tmp_path, "a"), _una_caja(tmp_path, "b")
    docs += [a, b]
    una = formas.estimar_bytes(documents._files[a].stat().st_size)
    otra = formas.estimar_bytes(documents._files[b].stat().st_size)
    # Room for either document, never for both.
    monkeypatch.setenv("FORJA_CACHE_FORMAS_MB", str((max(una, otra) + min(una, otra) // 2) / 2**20))
    importaciones.clear()
    _leer(a, "percibir")
    _leer(b, "percibir")
    stats = formas.estadisticas()
    assert stats["entradas"] == 1 and stats["desalojos"] == 1
    assert stats["bytes"] <= stats["limite_bytes"]
    _leer(a, "percibir")
    assert _de(importaciones, a) == 2 and _de(importaciones, b) == 1


def test_forma_mayor_que_el_tope_por_entrada_no_se_guarda(tmp_path, docs, monkeypatch, importaciones):
    doc = _dos_cajas(tmp_path)
    docs.append(doc)
    monkeypatch.setenv("FORJA_CACHE_FORMAS_ENTRADA_MB", "1")
    importaciones.clear()
    primera = _leer(doc, "percibir")
    segunda = _leer(doc, "percibir")
    assert primera == segunda
    stats = formas.estadisticas()
    assert stats["entradas"] == 0 and stats["omitidas"] == 2
    assert _de(importaciones, doc) == 2


def test_archivo_cambiado_durante_la_importacion_no_se_guarda(tmp_path, docs, monkeypatch):
    doc = _dos_cajas(tmp_path)
    docs.append(doc)
    ruta = documents._files[doc]
    original = b123d_kernel.import_from_step

    def importar_y_tocar(camino):
        forma = original(camino)
        st = os.stat(ruta)
        os.utime(ruta, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000_000))
        return forma

    monkeypatch.setattr(b123d_kernel, "import_from_step", importar_y_tocar)
    assert _leer(doc, "percibir")[0] == 200
    stats = formas.estadisticas()
    assert stats["entradas"] == 0 and stats["omitidas"] == 1


# ------------------------------------------------------------ lifecycle of a document

def test_papelera_purga_y_restaurar_vuelve_a_la_misma_forma(tmp_path, docs, importaciones):
    doc, otro = _dos_cajas(tmp_path), _una_caja(tmp_path)
    docs += [doc, otro]
    antes = _todas(doc)
    assert formas.estadisticas()["entradas"] == 1
    r = client.post(f"/documentos/{doc}/papelera", headers=_h())
    assert r.status_code == 200, r.text
    assert client.get(f"/documentos/{doc}/percibir").status_code == 404
    _leer(otro, "percibir")  # any later read drops entries of documents that left the registry
    assert set(formas.estadisticas()["documentos"]) == {otro}
    r = client.post(f"/papelera/{doc}/restaurar", headers=_h())
    assert r.status_code == 200, r.text
    assert _todas(doc) == antes


def test_borrar_purga_la_entrada(tmp_path, importaciones):
    doc, otro = _dos_cajas(tmp_path), _una_caja(tmp_path)
    _leer(doc, "percibir")
    assert client.delete(f"/documentos/{doc}", headers=_h()).status_code == 200
    _leer(otro, "percibir")
    assert set(formas.estadisticas()["documentos"]) == {otro}
    client.delete(f"/documentos/{otro}", headers=_h())


def test_deshacer_y_rehacer_sirven_la_forma_de_su_revision(tmp_path, docs, importaciones):
    doc, otro = _dos_cajas(tmp_path), _una_caja(tmp_path)
    docs += [doc, otro]
    inicial = _todas(doc)
    r = client.post(f"/documentos/{doc}/incorporar", json={"desde": otro}, headers=_h())
    assert r.status_code == 200, r.text
    incorporado = _todas(doc)
    assert incorporado != inicial

    estado = client.get(f"/documentos/{doc}/deshacer").json()
    r = client.post(f"/documentos/{doc}/deshacer", json={"esperado": estado["cabeza"]}, headers=_h())
    assert r.status_code == 200, r.text
    assert _todas(doc) == inicial

    estado = client.get(f"/documentos/{doc}/deshacer").json()
    r = client.post(f"/documentos/{doc}/rehacer", json={"esperado": estado["cabeza"]}, headers=_h())
    assert r.status_code == 200, r.text
    assert _todas(doc) == incorporado


def test_cambiar_de_rama_sirve_la_forma_de_la_rama(tmp_path, docs, importaciones):
    doc, otro = _dos_cajas(tmp_path), _una_caja(tmp_path)
    docs += [doc, otro]
    principal = _todas(doc)
    rama_inicial = client.get(f"/documentos/{doc}/ramas").json()["activa"]
    r = client.post(f"/documentos/{doc}/ramas", json={"nombre": "otra"}, headers=_h())
    assert r.status_code == 200, r.text
    r = client.post(f"/documentos/{doc}/ramas/otra/activar", headers=_h())
    assert r.status_code == 200, r.text
    r = client.post(f"/documentos/{doc}/incorporar", json={"desde": otro}, headers=_h())
    assert r.status_code == 200, r.text
    en_otra = _todas(doc)
    assert en_otra != principal

    r = client.post(f"/documentos/{doc}/ramas/{rama_inicial}/activar", headers=_h())
    assert r.status_code == 200, r.text
    assert _todas(doc) == principal
    r = client.post(f"/documentos/{doc}/ramas/otra/activar", headers=_h())
    assert r.status_code == 200, r.text
    assert _todas(doc) == en_otra


# ------------------------------------------------------------ concurrency

def _sin_triangulacion(forma) -> bool:
    from OCP.BRep import BRep_Tool
    from OCP.TopLoc import TopLoc_Location
    return all(BRep_Tool.Triangulation_s(cara.wrapped, TopLoc_Location()) is None
               for cara in forma.faces())


def test_lectores_concurrentes_teselan_y_miden_sin_carreras(tmp_path, docs, importaciones):
    doc = _dos_cajas(tmp_path)
    docs.append(doc)
    ruta = documents._files[doc]
    fresca = b123d_kernel.import_from_step(ruta)
    malla_ref = {t: mesh.tessellate_to_trimesh(b123d_kernel.import_from_step(ruta), tolerance=t)
                 for t in (0.01, 0.5)}
    a, b = fresca.solids()
    distancia_ref = a.distance_to(b)
    importaciones.clear()

    inicio = threading.Barrier(12)

    def teselar(tolerancia: float):
        inicio.wait()
        malla = mesh.tessellate_to_trimesh(formas.cargar(doc, ruta), tolerance=tolerancia)
        return malla.vertices.tobytes() == malla_ref[tolerancia].vertices.tobytes() and \
            malla.faces.tobytes() == malla_ref[tolerancia].faces.tobytes()

    def medir():
        inicio.wait()
        x, y = formas.cargar(doc, ruta).solids()
        return x.distance_to(y) == distancia_ref

    with ThreadPoolExecutor(max_workers=12) as pool:
        futuros = [pool.submit(teselar, 0.01) for _ in range(4)]
        futuros += [pool.submit(teselar, 0.5) for _ in range(4)]
        futuros += [pool.submit(medir) for _ in range(4)]
        resultados = [f.result(timeout=120) for f in futuros]
    assert all(resultados)
    # Single flight: twelve simultaneous misses, one import.
    assert _de(importaciones, doc) == 1
    # Readers tessellated their copies; the cached master stays pristine.
    assert _sin_triangulacion(formas._entradas[doc].forma)
    assert _sin_triangulacion(formas.cargar(doc, ruta))


def test_rutas_concurrentes_dan_lo_mismo_que_en_serie(tmp_path, docs, monkeypatch, importaciones):
    doc = _dos_cajas(tmp_path)
    docs.append(doc)
    rutas = ["percibir?capas=contactos,cortes&cortes_z=2", "colisiones", "captura?ancho=160&alto=120",
             "fdm", "caras", "caras_triangulos"]
    monkeypatch.setenv("FORJA_CACHE_FORMAS_MB", "0")
    referencia = {r: _leer(doc, r) for r in rutas}
    monkeypatch.delenv("FORJA_CACHE_FORMAS_MB")
    rutas_analisis._cache_caras_triangulos.pop(doc, None)
    importaciones.clear()

    def pedir(r):
        respuesta = client.get(f"/documentos/{doc}/{r}")
        return r, (respuesta.status_code, respuesta.content)

    with ThreadPoolExecutor(max_workers=12) as pool:
        resultados = list(pool.map(pedir, rutas * 2, timeout=180))
    for r, obtenido in resultados:
        assert obtenido == referencia[r], r
    assert _de(importaciones, doc) == 1


def test_bajo_el_candado_del_documento_no_hay_interbloqueo(tmp_path, docs):
    """Lock order: `parametros.bloqueo(doc)` -> load lock -> table lock. A
    reader holding the document lock (medidas) and readers without it
    (percibir) on the same document all finish."""
    doc = _dos_cajas(tmp_path)
    docs.append(doc)

    def medir():
        medidas.olvidar(doc)
        return client.get(f"/documentos/{doc}/medidas").status_code

    def percibir():
        return client.get(f"/documentos/{doc}/percibir").status_code

    def bajo_candado():
        with parametros.bloqueo(doc):
            return 200 if formas.cargar(doc, documents._files[doc]).solids() else 500

    with ThreadPoolExecutor(max_workers=9) as pool:
        futuros = [pool.submit(f) for f in (medir, percibir, bajo_candado) * 3]
        assert [f.result(timeout=120) for f in futuros] == [200] * 9
