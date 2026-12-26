#!/bin/sh
# The image's one entry point: the first word is the role to run
# (docs/plans/PLAN_AWS_HOSTING.md, *One image, four roles*). Any other command
# runs as given, for a check or a tool inside the image.
set -eu
case "${1:-}" in
  web) exec node artifacts/overhype-me/server/serve.mjs web ;;
  api | worker | migrate) exec node --enable-source-maps artifacts/api-server/dist/index.mjs "$1" ;;
  "")
    echo "[start] name a role: web, api, worker or migrate" >&2
    exit 64
    ;;
  *) exec "$@" ;;
esac
