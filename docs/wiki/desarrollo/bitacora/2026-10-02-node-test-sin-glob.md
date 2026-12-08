---
tipo: bitacora
titulo: `node --test tests/web` falla en Node 22 con MODULE_NOT_FOUND
estado: vigente
revisado: 2026-12-08
fecha: 2026-10-02
agente: implement
detectado_por: prueba
severidad: molestia
regla_en: guarda-script
---
# `node --test tests/web` falla en Node 22 con MODULE_NOT_FOUND

## Qué pasó
Al ejecutar `node --test tests/web`, con el directorio como argumento, Node terminó con MODULE_NOT_FOUND. Con el patrón `tests/web/*.test.mjs` las pruebas corren.

## Causa
El argumento de directorio no funciona en la versión de Node 22 con la que se ejecutó (v22.22.3).

## Cómo se detectó
Lo detectó la ejecución de las pruebas web de la fase 10.4, que lo dejó anotado.

## Regla que deja
Pasa a `node --test` el patrón `tests/web/*.test.mjs`, nunca el directorio; `scripts/test.sh web` ya lo hace así.

## Evidencia
- `scripts/test.sh`, línea 15: `set -- tests/web/*.test.mjs`.
- `plans/forja-state.md`, fase 10.4 (privado; citado como texto, sin enlace).
