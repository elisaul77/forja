"""Articulations read from a document's own arrangements (ADR 0063).

An arrangement (ADR 0043) moves the same pieces without changing them. When two
of them are two postures of one thing (a dinosaur standing, the same one curled
into an egg), how each piece moved between them says what it is fixed to, where
its hinge is and how far it turns. `deducir` recovers that: the bodies (pieces
that always move together), one tree of hinges and slides, and the value of
every joint in every posture. Pure arithmetic on stored matrices: it reads no
geometry and writes nothing.

An arrangement that is not a posture (a print plate, an exploded view where a
piece turns about nothing it shares with the rest) is left out and explained in
``omitidas``. Without a whole tree there are no ``articulaciones``.
"""
from __future__ import annotations

import math
from pathlib import Path
from typing import Any

import numpy as np

import disposiciones
import solids

GIRO_MIN = math.radians(0.05)   # menos que esto es la misma orientación
MM_MIN = 0.05
PASO_EJE = 1e-4                 # cuánto pueden diferir dos ejes que son el mismo (rad)
EJE_LEJOS = 0.1                 # de la talla del conjunto
CUERPOS_MAX = 60


def _mover(valor: list[float]) -> np.ndarray:
    m = np.eye(4)
    m[:3] = np.asarray(valor, dtype=float).reshape(3, 4)
    return m


def _giro(r: np.ndarray) -> tuple[float, np.ndarray]:
    """Angle (0..pi) and unit axis of a rotation."""
    v = np.array([r[2, 1] - r[1, 2], r[0, 2] - r[2, 0], r[1, 0] - r[0, 1]])
    seno, coseno = float(np.linalg.norm(v)) / 2, (float(np.trace(r)) - 1) / 2
    angulo = math.atan2(seno, coseno)
    if seno > 1e-6:
        return angulo, v / np.linalg.norm(v)
    if coseno > 0:
        return 0.0, np.array([0.0, 0.0, 1.0])
    s = (r + np.eye(3)) / 2     # media vuelta: el eje sale de la parte simétrica
    k = int(np.argmax(np.diag(s)))
    return math.pi, s[:, k] / np.linalg.norm(s[:, k])


def _igual(a: np.ndarray, b: np.ndarray, talla: float) -> bool:
    d = np.linalg.inv(a) @ b
    return _giro(d[:3, :3])[0] < GIRO_MIN and float(np.linalg.norm(a[:3, 3] - b[:3, 3])) < MM_MIN + talla * 1e-3 \
        and float(np.abs(a - b)[:3, :3].max()) < 2e-3


def _sin_vueltas(valores: list[float]) -> list[float]:
    """The same angles written so that the whole range, rest included, is the shortest."""
    orden = sorted({0.0, *(v % 360.0 for v in valores)})
    huecos = [(orden[(i + 1) % len(orden)] - x) % 360.0 or 360.0 for i, x in enumerate(orden)]
    # El hueco más grande es por donde no se pasa: lo que queda después se cuenta hacia atrás.
    corte = orden[max(range(len(orden)), key=lambda i: huecos[i])]
    return [v % 360.0 if v % 360.0 <= corte + 1e-9 else v % 360.0 - 360.0 for v in valores]


def _union(a: list[np.ndarray], b: list[np.ndarray], talla: float) -> dict[str, Any] | None:
    """The one hinge or slide that explains how ``b`` moves against ``a`` in every posture."""
    relativos = [np.linalg.inv(x) @ y for x, y in zip(a, b)]
    giros = [_giro(r[:3, :3]) for r in relativos]
    holgura = MM_MIN + talla * 5e-4
    mayor = max(range(len(giros)), key=lambda i: math.sin(giros[i][0] / 2))
    if giros[mayor][0] < GIRO_MIN:
        largos = [float(np.linalg.norm(r[:3, 3])) for r in relativos]
        lejos = max(range(len(largos)), key=lambda i: largos[i])
        if largos[lejos] < MM_MIN:
            return None  # van juntos: serían el mismo cuerpo
        eje = relativos[lejos][:3, 3] / largos[lejos]
        valores = [float(r[:3, 3] @ eje) for r in relativos]
        if any(float(np.linalg.norm(r[:3, 3] - v * eje)) > holgura for r, v in zip(relativos, valores)):
            return None
        return {"tipo": "deslizamiento", "eje": eje, "origen": np.zeros(3), "valores": valores}
    eje = giros[mayor][1]
    t = relativos[mayor][:3, 3]
    origen = np.linalg.lstsq(np.eye(3) - relativos[mayor][:3, :3], t - (t @ eje) * eje, rcond=None)[0]
    valores = []
    for r, (angulo, propio) in zip(relativos, giros):
        # Girar alrededor de ese eje y de ningún otro: el punto del eje se queda donde está.
        if float(np.linalg.norm(r[:3, :3] @ origen + r[:3, 3] - origen)) > holgura:
            return None
        if angulo >= GIRO_MIN and float(np.linalg.norm(np.cross(propio, eje))) * math.sin(angulo / 2) > PASO_EJE * 20:
            return None
        valores.append(math.degrees(angulo) * (1.0 if propio @ eje >= 0 else -1.0))
    return {"tipo": "giro", "eje": eje, "origen": origen, "valores": _sin_vueltas(valores)}


def _hueco(a: np.ndarray, b: np.ndarray) -> float:
    """Distance between two boxes [xmin, xmax, ymin, ymax, zmin, zmax]."""
    return float(np.linalg.norm([max(0.0, a[2 * k] - b[2 * k + 1], b[2 * k] - a[2 * k + 1]) for k in range(3)]))


def _al_eje(caja: np.ndarray, u: dict[str, Any]) -> float:
    """How far a box is from the hinge line, in mm."""
    if u["tipo"] != "giro":
        return 0.0
    centro = (caja[0::2] + caja[1::2]) / 2
    d = centro - u["origen"]
    fuera = d - (d @ u["eje"]) * u["eje"]
    punto = centro - fuera
    return float(np.linalg.norm(np.maximum(0.0, np.maximum(caja[0::2] - punto, punto - caja[1::2]))))


def _arbol(cuerpos: list[dict[str, Any]], poses: dict[str, list[np.ndarray]], talla: float) -> tuple[list[dict[str, Any]], set[int]]:
    """The joints that hold all bodies together, root first, and the bodies they reach."""
    posibles = []
    for i, a in enumerate(cuerpos):
        for j in range(i + 1, len(cuerpos)):
            b = cuerpos[j]
            u = _union(poses[a["piezas"][0]], poses[b["piezas"][0]], talla)
            if u is None:
                continue
            # Lo que se sujeta de verdad se toca y tiene el eje dentro de las dos; a igualdad, a lo más grande.
            al_eje = _al_eje(a["caja"], u), _al_eje(b["caja"], u)
            if min(al_eje) > talla * EJE_LEJOS:
                continue  # cualquier movimiento suelto es un giro sobre algún eje: si pasa por el aire, no es una bisagra
            lejos = _hueco(a["caja"], b["caja"]) + sum(al_eje)
            posibles.append((round(lejos / max(talla, 1e-9), 2), -(a["volumen"] + b["volumen"]), i, j, u))
    posibles.sort(key=lambda p: p[:4])
    padre = list(range(len(cuerpos)))

    def raiz(i: int) -> int:
        while padre[i] != i:
            padre[i] = padre[padre[i]]
            i = padre[i]
        return i

    vecinos: dict[int, list[tuple[int, dict[str, Any], int]]] = {i: [] for i in range(len(cuerpos))}
    for _lejos, _peso, i, j, u in posibles:
        if raiz(i) != raiz(j):
            padre[raiz(j)] = raiz(i)
            vecinos[i].append((j, u, 1))
            vecinos[j].append((i, u, -1))
    cola, vistos, sal = [0], {0}, []
    while cola:
        i = cola.pop(0)
        for j, u, sentido in vecinos[i]:
            if j in vistos:
                continue
            vistos.add(j)
            cola.append(j)
            # Visto desde el otro lado, el mismo eje gira al revés.
            sal.append({**u, "a": i, "b": j, "valores": [v * sentido for v in u["valores"]]})
    return sal, vistos


def _agrupar(nombres: list[str], poses: dict[str, list[np.ndarray]], cajas: dict[str, np.ndarray],
             volumenes: dict[str, float], talla: float) -> list[dict[str, Any]]:
    cuerpos: list[dict[str, Any]] = []
    for nombre in sorted(nombres, key=lambda n: -volumenes.get(n, 0.0)):
        suyo = next((c for c in cuerpos if all(
            _igual(x, y, talla) for x, y in zip(poses[c["piezas"][0]], poses[nombre]))), None)
        if suyo is None:
            cuerpos.append({"piezas": [nombre], "caja": cajas[nombre].copy(), "volumen": volumenes.get(nombre, 0.0)})
            continue
        suyo["piezas"].append(nombre)
        suyo["volumen"] += volumenes.get(nombre, 0.0)
        suyo["caja"][0::2] = np.minimum(suyo["caja"][0::2], cajas[nombre][0::2])
        suyo["caja"][1::2] = np.maximum(suyo["caja"][1::2], cajas[nombre][1::2])
    return sorted(cuerpos, key=lambda c: -c["volumen"])


def deducir(datos: dict[str, Any] | None, entradas: list[dict[str, Any]], en: str | None = None) -> dict[str, Any] | None:
    """Joints and postures of stored arrangements ``datos`` (`disposiciones.cargar`), measured from
    arrangement ``en`` (the main one by default). ``entradas``: the main geometry's solids.
    ``None`` when there is nothing to compare."""
    if datos is None:
        return None
    principal = datos["principal"]
    base = en or principal
    orden = [d["nombre"] for d in datos["informe"]["disposiciones"]]
    propias = entradas if base == principal else datos["entradas"].get(base, [])
    cajas: dict[str, np.ndarray] = {}
    volumenes: dict[str, float] = {}
    for e in propias:
        caja = np.asarray(e["bbox"], dtype=float)
        volumenes[e["nombre"]] = volumenes.get(e["nombre"], 0.0) + float(e["volumen"])
        if e["nombre"] in cajas:
            ya = cajas[e["nombre"]]
            ya[0::2], ya[1::2] = np.minimum(ya[0::2], caja[0::2]), np.maximum(ya[1::2], caja[1::2])
        else:
            cajas[e["nombre"]] = caja.copy()
    if len(cajas) < 2:
        return None
    todo = np.array(list(cajas.values()))
    talla = float(np.linalg.norm(todo[:, 1::2].max(0) - todo[:, 0::2].min(0)))

    def colocada(d: str, nombre: str) -> np.ndarray | None:
        if d == principal:
            return np.eye(4)
        valor = datos["otras"].get(d, {}).get(nombre)
        return _mover(valor["matriz"]) if valor and "matriz" in valor else None

    # Solo son posturas las que llevan todas las piezas, sin deformar ninguna.
    poses: dict[str, dict[str, np.ndarray]] = {}
    omitidas = []
    for d in orden:
        puestas = {n: colocada(d, n) for n in cajas}
        faltan = [n for n, m in puestas.items() if m is None]
        if d == disposiciones.disposicion_de_impresion([d]):
            omitidas.append({"nombre": d, "motivo": "es para imprimir"})
        elif faltan:
            omitidas.append({"nombre": d, "motivo": "no lleva las mismas piezas, o alguna cambia de forma", "piezas": faltan[:6]})
        else:
            poses[d] = puestas  # type: ignore[assignment]
    nada = {"base": base, "raiz": None, "cuerpos": [], "articulaciones": [], "posturas": [], "omitidas": omitidas}
    if base not in poses:
        return nada
    vuelta = {n: np.linalg.inv(m) for n, m in poses[base].items()}
    poses = {d: {n: m @ vuelta[n] for n, m in fila.items()} for d, fila in poses.items()}

    usadas = [d for d in orden if d in poses]

    def probar(lista: list[str]) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[str]]:
        """Cuerpos, uniones y las piezas que no se consigue sujetar a nada."""
        por_pieza = {n: [poses[d][n] for d in lista] for n in cajas}
        cuerpos = _agrupar(list(cajas), por_pieza, cajas, volumenes, talla)
        if not 2 <= len(cuerpos) <= CUERPOS_MAX:
            return cuerpos, [], []
        uniones, llega = _arbol(cuerpos, por_pieza, talla)
        return cuerpos, uniones, [c["piezas"][0] for i, c in enumerate(cuerpos) if i not in llega]

    while len(usadas) > 1:
        cuerpos, uniones, sueltas = probar(usadas)
        if uniones and not sueltas:
            return _respuesta(base, usadas, omitidas, cuerpos, uniones, poses)
        # Alguna no es una postura: se aparta la que más estorba.
        fuera = [d for d in usadas if d != base]
        if len(usadas) > 2:
            def queda(d: str) -> tuple[bool, int]:
                _c, u, s = probar([x for x in usadas if x != d])
                return bool(u) and not s, -len(s)
            fuera = [max(fuera, key=queda)]
        for d in fuera:
            usadas.remove(d)
            if sueltas:
                omitidas.append({"nombre": d, "motivo": "alguna pieza no gira ni desliza sobre un solo eje", "piezas": sueltas[:6]})
    return nada


def _respuesta(base: str, usadas: list[str], omitidas: list[dict[str, Any]], cuerpos: list[dict[str, Any]],
               uniones: list[dict[str, Any]], poses: dict[str, dict[str, np.ndarray]]) -> dict[str, Any]:
    def nombre(i: int) -> str:
        return cuerpos[i]["piezas"][0]

    articulaciones = []
    for u in uniones:
        caja = cuerpos[u["b"]]["caja"]
        centro = (caja[0::2] + caja[1::2]) / 2
        origen = u["origen"] + ((centro - u["origen"]) @ u["eje"]) * u["eje"] if u["tipo"] == "giro" else centro
        articulaciones.append({
            "id": nombre(u["b"]), "tipo": u["tipo"], "padre": nombre(u["a"]), "hijo": nombre(u["b"]),
            "origen": [round(float(x), 4) for x in origen], "eje": [round(float(x), 7) for x in u["eje"]],
            "limites": [round(min(0.0, *u["valores"]), 3), round(max(0.0, *u["valores"]), 3)],
        })
    raiz = nombre(0)
    return {
        "base": base,
        "raiz": raiz,
        "cuerpos": [c["piezas"] for c in cuerpos],
        "articulaciones": articulaciones,
        "posturas": [{
            "nombre": d,
            "valores": {a["id"]: round(u["valores"][k], 3) + 0.0 for a, u in zip(articulaciones, uniones)},
            "raiz": [round(float(x), 7) + 0.0 for x in poses[d][raiz][:3].ravel()],
        } for k, d in enumerate(usadas)],
        "omitidas": omitidas,
    }


def del_documento(doc_id: str, ruta: Path | None, en: str | None = None) -> dict[str, Any] | None:
    return deducir(disposiciones.cargar(doc_id, ruta), solids.cargar(doc_id) or [], en)


def resumen(m: dict[str, Any] | None) -> dict[str, Any] | None:
    """What «Dar vida» will be able to do, in a few lines, for whoever wrote the script."""
    if m is None:
        return None
    raras = [o for o in m["omitidas"] if o["motivo"] != "es para imprimir"]
    if not m["articulaciones"] and not raras:
        return None
    sal: dict[str, Any] = {"articulaciones": len(m["articulaciones"]), "posturas": [p["nombre"] for p in m["posturas"]]}
    if m["articulaciones"]:
        unidad = {"giro": "°", "deslizamiento": " mm"}
        sal["uniones"] = [f"{a['padre']} > {a['hijo']} {a['limites'][1] - a['limites'][0]:.0f}{unidad[a['tipo']]}" for a in m["articulaciones"][:20]]
    if raras:
        sal["fuera"] = raras
        sal["aviso"] = ("«Dar vida» no puede usar esas posturas: cada parte tiene que girar o deslizar sobre un solo eje "
                        "respecto a la parte de la que cuelga, y lo que va pegado a ella, moverse igual que ella")
    return sal
