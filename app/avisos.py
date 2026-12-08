"""Uniform singular `aviso` (E4): present only when a mutating operation
succeeded but the observable state did not change. The plural `avisos` list
(script divergence, merge notes) and `resultado: sin_cambios` keep their
meaning; this field is added next to them, never instead of them."""
from __future__ import annotations

from typing import Any

POSE_YA_APLICADA = "la pose pedida ya estaba aplicada; no se movió nada"
POSE_SIN_MOVIMIENTO = "la pose no movió ninguna pieza; revisa los valores o los límites de las articulaciones"
ARTICULACIONES_IGUALES = "las articulaciones ya estaban definidas así; no cambió nada"
ENSAMBLE_VACIO = "este documento no tenía articulaciones; no había nada que quitar"
CANDIDATO_YA_APLICADO = "este candidato ya estaba aplicado; no se volvió a aplicar"
CANDIDATO_SIN_CAMBIO = "el candidato no cambió la geometría; descártalo o prepara otro"
PETICION_REPETIDA = "esta petición ya se había preparado; se devuelve el candidato existente"
DISENO_IGUAL = "el diseño guardado ya era idéntico; no cambió nada"
PIEZA_YA_ASI = "esa pieza ya estaba así en ese paso; no cambió nada"
DOCUMENTO_YA_EN_PASO = "el documento ya estaba en ese paso; no cambió nada"
RAMA_AL_DIA = "la rama ya estaba al día; no hubo nada que fusionar"
RAMA_YA_ACTIVA = "ya estabas en esa rama; no cambió nada"
VALORES_YA_ERAN_ESOS = "los valores ya eran esos: no hay nada que regenerar"
SCRIPT_MISMA_PIEZA = "el script produjo la misma pieza; no cambió la geometría"
PASO_IDENTICO = "ese paso es idéntico al estado actual; no cambió nada"
MATERIALES_YA_ASIGNADOS = "esos materiales ya estaban asignados; no cambió nada"
YA_PERMANENTE = "el documento ya era permanente; no cambió nada"


def sin_efecto(respuesta: dict[str, Any], mensaje: str) -> dict[str, Any]:
    """Return ``respuesta`` plus ``aviso`` (idempotent: never overwrites an
    existing ``aviso``)."""
    if "aviso" in respuesta:
        return respuesta
    return {**respuesta, "aviso": mensaje}
