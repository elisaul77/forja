---
tipo: producto
titulo: Seguimientos abiertos
estado: vigente
revisado: 2026-12-08
---
# Seguimientos abiertos

Pendientes que las revisiones dejaron abiertos y que no bloquean nada hoy. Cada línea cita de dónde sale; cuando se cierre uno, quítalo de aquí.

- Rechazar una subida antes de leer el cuerpo con una comprobación ASGI: hoy FastAPI lee y descarta el multipart ajeno antes del 403 (consecuencias del [ADR 0040](../../decisions/0040-mismo-origen-rutas-abiertas.md)).
- Proteger con la guarda de origen los tres `POST` de ensamble de solo lectura (`barrido`, `comprobar-escena`, `comprobar-recorrido`), que hoy no la llevan (`tests/test_rutas_contrato.py`, ADR 0040).
- Un escenario e2e entre sitios distintos en un navegador real: `tests/e2e` no tiene ninguno (ADR 0040).
- Probar con pruebas unitarias el reintento de un panel secundario fallido en los cinco paneles distintos de materiales; hoy solo materiales se cubre, en `tests/e2e/ui-smoke.e2e.mjs` (commit `df119b8`).
- Mensaje crudo de error en `app/web/static/js/notes.js`, que compone avisos con `error.message ?? error`, en lugar de la frase clara de `api.js` (`mensajeFallo`, commit `df119b8`).
- Separar las dependencias de pruebas en un `requirements-test.txt`: `pytest-xdist` está hoy en `requirements.txt` y entra en la imagen de producción (ADR 0036).
- Regenerar `tests/sandbox_pruebas.txt` con un solo comando (hoy son tres pasos manuales, ver `AYUDA_MARCAS` en `tests/conftest.py`) y decidir si la suite completa debe avisar en vez de fallar cuando la lista está vieja (ADR 0036).
- `GET` y `HEAD` de `/documentos/{doc_id}/descarga/{archivo}` comparten una sola `api_route` en `app/documents.py`, por lo que es probable que repitan el `operationId` de OpenAPI.
- Cuando el sandbox está ocupado, `app/documents.py` lo responde como un 422 de script inválido en vez de un 503 reintentable (`ScriptError` en `app/scripts_runner.py`, revisión del commit `205a5c1`, ADR 0034).
- Probar `scripts/test.sh` con Ctrl-C desde un terminal interactivo: `scripts/probar-limpieza-test.sh` solo cubre señales sin tty (ADR 0036).
