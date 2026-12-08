#!/bin/sh
# Informe de paginas de la wiki posiblemente caducas (docs/wiki/protocolo.md).
# Para cada pagina con `fuentes:` compara `revisado:` con la fecha del ultimo commit
# de cada fuente y lista las que quedaron atras. Solo lectura; siempre sale con 0.
#
#   sh scripts/docs-caducos.sh
cd "$(dirname "$0")/.." || exit 0

if ! command -v git >/dev/null 2>&1 || ! git rev-parse --git-dir >/dev/null 2>&1; then
    echo "docs-caducos: sin git o fuera de un repositorio; no hay nada que comparar"
    exit 0
fi

total=0
caducas=0
for pagina in $(find docs/wiki -name '*.md' -not -path 'docs/wiki/plantillas/*' | sort); do
    # frontmatter: lineas entre el primer par de ---
    fm=$(awk 'NR==1 && $0!="---" {exit} NR>1 && $0=="---" {exit} NR>1 {print}' "$pagina")
    revisado=$(printf '%s\n' "$fm" | sed -n 's/^revisado:[[:space:]]*//p' | head -n 1)
    fuentes=$(printf '%s\n' "$fm" | sed -n 's/^fuentes:[[:space:]]*//p' | head -n 1 | tr ',' ' ')
    [ -n "$revisado" ] && [ -n "$fuentes" ] || continue
    total=$((total + 1))
    peor=""
    peor_fecha=""
    for f in $fuentes; do
        fecha=$(git log -1 --format=%cs -- "$f" 2>/dev/null)
        [ -n "$fecha" ] || continue
        # AAAA-MM-DD se compara como texto
        if [ "$fecha" \> "$revisado" ] && { [ -z "$peor_fecha" ] || [ "$fecha" \> "$peor_fecha" ]; }; then
            peor="$f"
            peor_fecha="$fecha"
        fi
    done
    if [ -n "$peor" ]; then
        caducas=$((caducas + 1))
        echo "CADUCA  $pagina  revisado=$revisado  fuente=$peor  fecha=$peor_fecha"
    fi
done

echo "docs-caducos: $caducas de $total paginas con fuentes tienen una fuente mas nueva que su revision"
exit 0
