# ADR 0030 — Vista explosionada: el `giro` se aleja perpendicular al eje

Date: 2026-12-08. Status: accepted. Supersedes only the «Dirección» bullet of ADR 0027 for `giro` («Una pieza hija de una articulación `giro` o `deslizamiento` se aleja de su padre a lo largo del eje»); the rest of 0027 (distancia, determinismo, validación, compatibilidad) is unchanged. ADR 0027 is not edited.

## Problema

Con una bisagra o un pasador (`giro`), la pieza hija (p. ej. una tapa) se desplazaba a lo largo del eje, es decir, deslizándose por el propio pasador, lo que no separa nada y oculta el encaje.

## Decisión

Para una hija `h` con padre `p`, eje unitario `e` y `c_x` el centro de la caja delimitadora:

- `deslizamiento`: sin cambios (dirección `e * signo`, `signo = -1` si `e·(c_h - c_p) < 0`, si no `+1`).
- `giro`: `v = c_h - c_p`; `q = v - (v·e) e`. Si `|q| >= 1e-6 * max(|v|, 1)`, dirección `q/|q|`. Si no (hijo sobre el eje o centros coincidentes), perpendicular canónica: `k = argmin_i |e_i|` (empate: primer índice), `u = e × unit_k` normalizado; se toma la primera componente con `|u_i| > 1e-9` y, si es negativa, se invierte `u`. Nunca NaN, y `e` y `-e` dan lo mismo. Ejemplo: `e = (0,1,0)` da `+Z`.

El resto del cálculo (semiextensión, orden por proyección, acumulado, escala `factor * 0.5 * D * G_i / G_max`) no cambia. Python (`app/explosion.py`) y JS (`app/web/static/js/explosion.js`) hacen las mismas operaciones y comparten `tests/fixtures/explosion_offsets.json`.

## Alternativas

- Usar el `origen` de la articulación en vez del centro del padre: descartada, puede quedar lejos de ambas piezas.
- Mantener el eje y añadir un empuje perpendicular: descartada, la tapa seguiría deslizándose por el pasador.
- Umbral absoluto `_EPS` en vez de relativo: descartado para evitar cambios de signo por ruido cuando el hijo está casi sobre el eje.

## Pruebas

El caso `giro_eje_perpendicular_signo_positivo` de la tabla compartida fijaba el comportamiento anterior; se renombra a `giro_se_aleja_perpendicular_al_eje` con los nuevos valores y se añaden `giro_tapa_encima_eje_y` y `giro_hijo_sobre_el_eje_cae_en_mas_z`. `explosion=0` sigue devolviendo ceros sin `-0`.
