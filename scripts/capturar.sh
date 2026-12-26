#!/bin/sh
# Captura horaria desde un servidor en España (el Ministerio no acepta
# conexiones de fuera). Lo lanza el cron del VPS; Node va en contenedor.
set -eu
cd "${FUEL_DIR:-/opt/fuel-rapido}"
exec 9>/tmp/fuel-rapido.lock
flock -n 9 || { echo "Ya hay una captura en marcha"; exit 0; }

echo "== $(date -u +%FT%TZ)"
# Los datos sin subir se descartan: se vuelven a calcular sobre lo publicado.
git fetch -q origin main
git checkout -q main
git reset -q --hard origin/main
git clean -fdq data

nodo() { docker run --rm --network host -v "$PWD":/app -w /app node:22-alpine node "$@"; }
nodo scripts/snapshot.mjs
nodo scripts/planes.mjs || echo "· Geoportal no disponible; se sigue sin él"

git add data
if git diff --cached --quiet; then echo "Sin cambios"; exit 0; fi
git -c user.name=fuel-rapido-bot -c user.email=fuel-rapido-bot@users.noreply.github.com \
  commit -q -m "Precios $(date -u +%FT%H:%MZ) (VPS)"
git push -q origin main
echo "Subido"
