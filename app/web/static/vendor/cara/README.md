# Medir una cara en el navegador (ADR 0053)

| Archivo | Qué es | Origen y licencia |
|---|---|---|
| `cabeza.bin` | Modelo de cabeza resumido | GNM Head v4.0, Google, Apache 2.0. Lo regenera `scripts/cabeza/preparar.py` |
| `face_landmarker.task` | 478 puntos y gestos | MediaPipe, Google, Apache 2.0 |
| `vision_bundle.mjs`, `vision_wasm_internal.*` | Motor de MediaPipe | `@mediapipe/tasks-vision` 0.10.21, Apache 2.0 |
| `recortar.tflite` | Recorta la silueta de un objeto (ADR 0054) | MagicTouch, MediaPipe, Google, Apache 2.0. sha256 `e24338a7…694cd25` |
| `fina/` | Lector denso (729 puntos) y su motor | GLR y LiteRT.js 2.6.0, Google, Apache 2.0 |

`fina/` pesa 55 MB y no va en git: lo trae `scripts/cabeza/traer-fina.sh`, que comprueba las firmas. Sin esa carpeta se mide solo con MediaPipe.
