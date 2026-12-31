#!/bin/sh
# Baja la lectura fina de «A tu medida» (ADR 0053): GLR, el detector de Google hecho para GNM Head, y
# LiteRT.js, que lo ejecuta en el navegador. Son 55 MB y no van en git; sin ellos la cabeza sale igual,
# con algo menos de precisión. Todo Apache 2.0. Se comprueba la huella de cada fichero.
set -eu
cd "$(dirname "$0")/../../app/web/static/vendor/cara"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
curl -fsSL -o "$tmp/model.tflite" https://huggingface.co/google/glr-v4/resolve/main/v4_0/tflite/glr_head_small/model.tflite
curl -fsSL -o "$tmp/core.tgz" https://registry.npmjs.org/@litertjs/core/-/core-2.6.0.tgz
curl -fsSL -o "$tmp/utils.tgz" https://registry.npmjs.org/@litertjs/wasm-utils/-/wasm-utils-2.6.0.tgz
mkdir "$tmp/core" "$tmp/utils"
tar -xzf "$tmp/core.tgz" -C "$tmp/core"; tar -xzf "$tmp/utils.tgz" -C "$tmp/utils"
( cd "$tmp"; sha256sum -c - <<'H'
3bc19356b095dd4973e9781c771eb0838787f7dc5c3e1544b56c7670d01cb174  model.tflite
97c795831e67310055fa4c10d3d27e2756cf9b204d1f53852d2a1296b09f0971  core/package/dist/index.js
e0e20bc28ab001ac732cf40d15b6eebd24fb0deaeb95eeba5100f51eebf015f2  utils/package/dist/index.js
43bc8c66b43e04630337c90edcea16b133a9f543d008e496a1550d3a229bc9ac  core/package/wasm/litert_wasm_internal.js
13db768de5c7a087517e46a0172c81102a7983bd159e6e47b0a0b933bae60014  core/package/wasm/litert_wasm_internal.wasm
cffb7bebb9411e2160d711ccff00c3921b0031a66a692f58c25ce8204b7ec541  core/package/wasm/litert_wasm_compat_internal.js
4190033238e53ec86b832bad4649851ad111025c226c1688cfae20e1f8fe8926  core/package/wasm/litert_wasm_compat_internal.wasm
H
)
mkdir -p fina/wasm
# Un trabajador no entiende de importmap: la dependencia se nombra por su ruta.
sed 's#from "@litertjs/wasm-utils"#from "./wasm-utils.js"#; /sourceMappingURL/d' "$tmp/core/package/dist/index.js" > fina/litert.js
# Y tampoco tiene importScripts: los cargadores se importan como módulos.
{ echo 'const runScript = async (ruta) => { const u = new URL(ruta, location).href; await import(u); self.Module ??= { locateFile: (f) => new URL(f, u).href }; };'; sed '1,/^\/\/ src\/wasm_loader.ts/d; /sourceMappingURL/d' "$tmp/utils/package/dist/index.js"; } > fina/wasm-utils.js
cp "$tmp"/core/package/wasm/litert_wasm_internal.* "$tmp"/core/package/wasm/litert_wasm_compat_internal.* fina/wasm/
chmod 644 fina/wasm/*
for f in fina/wasm/*.js; do printf '\nself.ModuleFactory = ModuleFactory;\n' >> "$f"; done
# El último: su presencia es la señal de que está todo.
mv "$tmp/model.tflite" fina/glr.tflite
echo "Lectura fina lista en $(pwd)/fina"
