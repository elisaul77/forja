"""Prepara `app/web/static/vendor/cara/cabeza.bin` a partir de GNM Head v4 (Google, Apache 2.0). ADR 0053.

    curl -LO https://huggingface.co/google/gnm-v4/resolve/main/v4_0/gnm_head.npz
    python3 -I scripts/cabeza/preparar.py gnm_head.npz app/web/static/vendor/cara/cabeza.bin

Se queda con la piel y los ojos, 64 formas y 32 gestos, en enteros de 8 bits: 3,8 MB en vez de 54.
`puntos-mediapipe.json` dice qué sitio del modelo es cada punto de MediaPipe (aprendido con 280 cabezas
sintéticas; `s` es su error en mm) y `puntos-glr.json`, qué vértice es cada punto de GLR.
"""
from __future__ import annotations

import hashlib
import json
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np

HUELLA = "89bfb586614cf9baf7afbbe552877d6e96ea9d1877117fb8d01ebca0b0a2fc44"
FORMAS, GESTOS = 64, 32
AQUI = Path(__file__).resolve().parent
OREJA, PUPILA = 8, 7


def comprimir(tabla: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    paso = np.abs(tabla).max(1) / 127
    return np.round(tabla / paso[:, None]).astype("i1"), paso.astype("<f4")


def tapas(puntos: np.ndarray, caras: np.ndarray) -> list[int]:
    """Cierra cada borde abierto como una cremallera, para poder imprimir la cabeza."""
    lados: dict[tuple[int, int], int] = defaultdict(int)
    for a, b, c in caras:
        for lado in ((a, b), (b, c), (c, a)):
            lados[lado] += 1
    sigue = {b: a for a, b in lados if (b, a) not in lados}
    vistos: set[int] = set()
    salida: list[int] = []
    for inicio in sigue:
        if inicio in vistos:
            continue
        lazo, k = [], inicio
        while k not in vistos:
            vistos.add(k)
            lazo.append(k)
            k = sigue[k]
        p = puntos[lazo]
        punta = np.unravel_index(((p[:, None] - p[None]) ** 2).sum(-1).argmax(), (len(lazo), len(lazo)))[0]
        lazo = lazo[punta:] + lazo[:punta]
        i, j = 0, len(lazo) - 1
        while j - i > 1:
            if ((puntos[lazo[i + 1]] - puntos[lazo[j]]) ** 2).sum() <= ((puntos[lazo[i]] - puntos[lazo[j - 1]]) ** 2).sum():
                salida += [lazo[i], lazo[i + 1], lazo[j]]
                i += 1
            else:
                salida += [lazo[i], lazo[j - 1], lazo[j]]
                j -= 1
    return salida


def main(entrada: str, salida: str) -> None:
    crudo = Path(entrada).read_bytes()
    if hashlib.sha256(crudo).hexdigest() != HUELLA:
        sys.exit("Ese gnm_head.npz no es el v4.0 que se espera.")
    d = np.load(entrada)
    nombres, grupos = list(d["vertex_group_names"]), d["vertex_groups"]
    grupo = lambda n: grupos[nombres.index(n)] > 0.5  # noqa: E731
    queda = grupo("skin_exterior") | grupo("eye_interiors")
    idx = np.where(queda)[0]
    nuevo = -np.ones(len(queda), int)
    nuevo[idx] = np.arange(len(idx))
    T = (d["template_vertex_positions"][idx] * 1000).astype("<f4")
    n = len(T)
    formas = (d["vertex_identity_basis"][:FORMAS][:, idx] * 1000).astype("<f4").reshape(FORMAS, -1)
    # Los gestos, por orden de importancia y mezclando boca, ojos y cejas.
    crudos = (d["expression_basis"][[*range(0, 8), *range(100, 108), *range(200, 216)]][:, idx] * 1000).astype("<f4")
    orden = [x for i in range(8) for x in (16 + 2 * i, 17 + 2 * i, i, 8 + i)]
    gestos = crudos.reshape(len(crudos), -1)[orden][:GESTOS]
    tri = d["triangles"]
    caras = nuevo[tri[queda[tri].all(1)]]
    zona = np.zeros(n, np.uint8)
    for k, nombre in enumerate(["upper_lip", "lower_lip", "left_brow_region", "right_brow_region", "scleras", "irises", "pupils", "ears"], 1):
        zona[grupo(nombre)[idx]] = k

    marca = json.loads((AQUI / "puntos-mediapipe.json").read_text())
    glr = json.loads((AQUI / "puntos-glr.json").read_text())
    sel = [i for i in range(468) if marca[i]["s"] < 3.2]
    # Los puntos del cuello no ayudan: se mueve por su cuenta.
    fina = [i for i in range(729) if glr[i] >= 0 and T[glr[i], 1] > 192 + max(0, (90 - T[glr[i], 2])) * 0.25]

    tablas: dict[str, dict[str, object]] = {}
    datos = bytearray()

    def poner(nombre: str, a: np.ndarray, tipo: str) -> None:
        datos.extend(b"\0" * (-len(datos) % 4))
        tablas[nombre] = {"tipo": tipo, "desde": len(datos), "cuantos": int(a.size)}
        datos.extend(a.ravel().tobytes())

    fq, fp = comprimir(formas)
    gq, gp = comprimir(gestos)
    poner("base", T, "f32")
    poner("pasoForma", fp, "f32")
    poner("pasoGesto", gp, "f32")
    poner("marcaBar", np.array([marca[i]["b"] for i in sel], "<f4"), "f32")
    poner("marcaError", np.array([marca[i]["s"] for i in sel], "<f4"), "f32")
    poner("caras", caras.astype("<u2"), "u16")
    poner("marcaId", np.array(sel, "<u2"), "u16")
    poner("marcaTri", np.array([marca[i]["t"] for i in sel], "<u2"), "u16")
    poner("finaId", np.array(fina, "<u2"), "u16")
    poner("finaVert", np.array([glr[i] for i in fina], "<u2"), "u16")
    poner("tapas", np.array(tapas(T, caras.astype(int)), "<u2"), "u16")
    poner("zona", zona, "u8")
    poner("formas", fq, "i8")
    poner("gestos", gq, "i8")

    mitad = np.where((abs(T[:, 0]) < 1.2) & (T[:, 2] > 80))[0]

    def medio(y: float, signo: int = 1) -> int:
        k = mitad[abs(T[mitad, 1] - y) < 5]
        return int(k[(signo * T[k, 2]).argmax()])

    def cerca(q: np.ndarray, cuales: np.ndarray) -> int:
        k = np.where(cuales)[0]
        return int(k[((T[k] - q) ** 2).sum(1).argmin()])

    def pupila(lado: int) -> int:
        k = (zona == PUPILA) & (T[:, 0] * lado > 0)
        return cerca(T[k].mean(0), k)

    todos = np.ones(n, bool)
    nuca = np.where((zona < 5) & (abs(T[:, 0]) < 6) & (abs(T[:, 1] - 320) < 8))[0]
    sitios = {
        "pupilaI": pupila(1), "pupilaD": pupila(-1), "nasion": medio(312, -1), "nariz": medio(266),
        "subnasal": medio(247, -1), "boca": medio(232), "menton": medio(190), "frente": medio(345),
        "oreja": cerca(np.array([77.8, 301.9, 19.7]), todos), "orejaD": cerca(np.array([-77.8, 301.9, 19.7]), todos),
        "nuca": int(nuca[T[nuca, 2].argmin()]),
    }
    cabecera = json.dumps({"sitios": sitios, "version": "gnm_head v4.0", "n": n, "kForma": FORMAS, "kGesto": GESTOS, "tablas": tablas}).encode()
    cabecera += b" " * (-len(cabecera) % 4)
    Path(salida).write_bytes(len(cabecera).to_bytes(4, "little") + cabecera + bytes(datos))
    print(f"{salida}: {n} vértices, {len(sel)} puntos de MediaPipe, {len(fina)} de GLR, {len(datos) / 1e6:.1f} MB")


if __name__ == "__main__":
    main(*sys.argv[1:3])
