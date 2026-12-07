#!/usr/bin/env bash
# Serve l'app con nginx su http://localhost:8080/dietplanner/ (stesso percorso di GitHub Pages).
# Monta in sola lettura solo i file dell'app: .git, node_modules, tests e docs non vengono pubblicati.
# Il container (--rm) sparisce quando si ferma: `docker stop dietplanner`. Rilanciando lo script si sostituisce quello vecchio.
# Per lavorare senza Docker: `npm run serve`.
set -euo pipefail
cd "$(dirname "$0")"

DEST=/usr/share/nginx/html/dietplanner
docker rm -f dietplanner >/dev/null 2>&1 || true

docker run -d --rm --name dietplanner -p 127.0.0.1:8080:80 \
  -v "$PWD/index.html:$DEST/index.html:ro" \
  -v "$PWD/sw.js:$DEST/sw.js:ro" \
  -v "$PWD/manifest.json:$DEST/manifest.json:ro" \
  -v "$PWD/favicon.ico:$DEST/favicon.ico:ro" \
  -v "$PWD/icon.svg:$DEST/icon.svg:ro" \
  -v "$PWD/icons:$DEST/icons:ro" \
  -v "$PWD/screenshots:$DEST/screenshots:ro" \
  -v "$PWD/src:$DEST/src:ro" \
  -v "$PWD/styles:$DEST/styles:ro" \
  -v "$PWD/templates:$DEST/templates:ro" \
  nginx:1.27-alpine

echo "http://localhost:8080/dietplanner/"
