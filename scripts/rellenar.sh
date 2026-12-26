#!/bin/sh
# Rellena un hueco del histórico con los precios diarios oficiales.
#   sh scripts/rellenar.sh COMMIT_ANTERIOR_AL_HUECO DESDE HASTA     (fechas AAAA-MM-DD)
# Parte de los datos de ese commit, aplica cada día del hueco y repite encima las
# capturas posteriores con su hora real. Si el final no coincide con lo publicado,
# no guarda nada. Deja un commit hecho en una copia aparte; con SUBIR=1 lo sube.
set -eu
BASE=$1 DESDE=$2 HASTA=$3
ORIG=${FUEL_DIR:-/opt/fuel-rapido}
HIST=${FUEL_HIST_URL:-https://energia.serviciosmin.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestresHist/}
W=${FUEL_TRABAJO:-/var/tmp/fuel-relleno}
exec 9>/tmp/fuel-rapido.lock
flock -w 300 9 || { echo "Hay una captura en marcha"; exit 1; }

cd "$ORIG"
git fetch -q origin main
git worktree remove --force "$W" 2>/dev/null || true
git worktree add -q --detach "$W" origin/main
cd "$W"
CABEZA=$(git rev-parse HEAD)
mkdir -p .relleno
if [ -n "${FUEL_NODE:-}" ]; then nodo() { "$FUEL_NODE" "$@"; }
else nodo() { docker run --rm -e FUEL_SOURCE -e FUEL_STAMP -v "$PWD":/app -w /app node:22-alpine node "$@"; }; fi
aplicar() { FUEL_SOURCE=.relleno/foto.json FUEL_STAMP=$1; export FUEL_SOURCE FUEL_STAMP; nodo scripts/snapshot.mjs | grep '✔'; }

PARTES="data/stations.csv data/prices.csv data/stats.csv data/history data/series data/market"
rm -rf $PARTES
git checkout -q "$BASE" -- $PARTES

d=$DESDE
while [ "$(date -ud "$d" +%s)" -le "$(date -ud "$HASTA" +%s)" ]; do
  curl -fsS --retry 4 --retry-delay 5 --max-time 180 -o .relleno/foto.json "$HIST$(date -ud "$d" +%d-%m-%Y)"
  python3 -c "import json,sys;j=json.load(open('.relleno/foto.json'));n=len(j['ListaEESSPrecio']);sys.exit(0 if n>9000 and j['Fecha'].startswith(sys.argv[1]) else 'Foto no valida: %s, %d'%(j['Fecha'],n))" "$(date -ud "$d" +%d/%m/%Y)"
  printf '%s ' "$d"; aplicar "${d}T22:00:00.000Z"
  d=$(date -ud "$d + 1 day" +%F)
done

# Capturas posteriores al hueco, en orden y con su hora
for c in $(git log --reverse --format=%H "$BASE..$CABEZA" -- data/meta.json); do
  git show "$c:data/stations.csv" > .relleno/s.csv
  git show "$c:data/prices.csv" > .relleno/p.csv
  t=$(git show "$c:data/meta.json" | sed -n 's/.*"capturado": "\([^"]*\)".*/\1/p')
  nodo scripts/foto-a-json.mjs .relleno/s.csv .relleno/p.csv .relleno/foto.json
  printf '%s ' "$t"; aplicar "$t"
done

rm -rf .relleno
git checkout -q "$CABEZA" -- data/meta.json
git diff --quiet "$CABEZA" -- data/prices.csv data/stations.csv ||
  { echo "✖ El resultado no coincide con los precios publicados. No se guarda."; exit 1; }
git add -A data
git -c user.name=fuel-rapido-bot -c user.email=fuel-rapido-bot@users.noreply.github.com \
  commit -q -m "Histórico recuperado: $DESDE a $HASTA (fuente: histórico oficial del Ministerio)"
git diff --shortstat HEAD~1
if [ "${SUBIR:-0}" = 1 ]; then git push -q origin HEAD:main && echo "Subido"; else echo "Listo en $W, sin subir"; fi
