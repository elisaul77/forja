#!/bin/sh
# Publica una versión de Forja en GitHub: desde ese momento, cada Forja instalada la anuncia (ADR 0059).
#
#   sh scripts/publicar.sh 0.3.1        pregunta antes de subir nada
#   sh scripts/publicar.sh 0.3.1 --si   no pregunta
#
# Antes, escribe en CHANGELOG.md, bajo «## [Unreleased]», qué cambia: esas son las notas que leerá
# la gente. Con una sección «### Destacado» eliges lo que se ve primero. Este guion pone el número
# en app/VERSION, cierra la sección, hace el commit y la etiqueta, los sube a main y crea la
# versión. Subir commits sin publicar no avisa a nadie. Si se corta, se repite igual.
set -eu
cd "$(dirname "$0")/.."

no() { echo "$1" >&2; exit 1; }
V="${1:-}"
printf '%s' "$V" | grep -qE '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$' || no "Uso: sh scripts/publicar.sh 0.3.1 [--si]"
command -v gh >/dev/null 2>&1 || no "Falta «gh», el programa de GitHub."
[ -z "$(git status --porcelain --untracked-files=no)" ] || no "Hay cambios sin guardar en git."
git fetch --quiet origin main
git merge-base --is-ancestor origin/main HEAD || no "GitHub tiene cambios que aquí faltan: únelos primero."

seccion() { awk -v v="$1" 'index($0, "## [" v "]") == 1 { si = 1; next } /^## \[/ { si = 0 } si' CHANGELOG.md; }

if [ -z "$(seccion "$V" | tr -d '[:space:]')" ]; then
    [ -n "$(seccion Unreleased | tr -d '[:space:]')" ] || no "CHANGELOG.md no dice nada bajo «## [Unreleased]»."
    ACTUAL=$(tr -d '[:space:]' < app/VERSION)
    MAYOR=$(printf '%s\n%s\n' "$ACTUAL" "$V" | sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1)
    { [ "$MAYOR" = "$V" ] && [ "$V" != "$ACTUAL" ]; } || no "La $V no es mayor que la $ACTUAL."
    tmp=$(mktemp)
    awk -v v="$V" -v f="$(date +%F)" '{ print } $0 == "## [Unreleased]" && !hecho { print ""; print "## [" v "] - " f; hecho = 1 }' CHANGELOG.md > "$tmp"
    cat "$tmp" > CHANGELOG.md; rm -f "$tmp"
    printf '%s\n' "$V" > app/VERSION
    git add CHANGELOG.md app/VERSION
    git commit --quiet -m "chore(release): v$V"
fi
[ "$(tr -d '[:space:]' < app/VERSION)" = "$V" ] || no "app/VERSION no dice $V."
git rev-parse --verify --quiet "refs/tags/v$V" >/dev/null || git tag -a "v$V" -m "Forja v$V"
[ "$(git rev-parse "v$V^{commit}")" = "$(git rev-parse HEAD)" ] || no "La etiqueta v$V apunta a otro commit."

echo "Forja $V: $(git rev-list --count origin/main..HEAD) commits nuevos."
if [ "${2:-}" != "--si" ]; then
    printf '¿Subirlos a GitHub y publicar la versión? [s/N] '
    read -r si || si=""
    case "$si" in s|S|si|sí|Si|Sí) ;; *) echo "No se ha subido nada. El commit y la etiqueta siguen aquí."; exit 1 ;; esac
fi
git push --atomic origin "HEAD:refs/heads/main" "refs/tags/v$V"
notas=$(mktemp); trap 'rm -f "$notas"' EXIT
seccion "$V" > "$notas"
gh release view "v$V" >/dev/null 2>&1 || gh release create "v$V" --verify-tag --title "Forja v$V" --notes-file "$notas"
echo "Publicada. Cada Forja instalada lo sabrá en menos de doce horas."
