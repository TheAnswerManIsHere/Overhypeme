#!/usr/bin/env bash
# usage: build.sh <folder>
# Puts the query function, its pinned library and Amazon's database certificates in <folder>.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
rm -rf "$1"
pip install --quiet --require-hashes --only-binary :all: --no-compile --target "$1" -r "$here/requirements.txt"
rm -rf "$1/bin"
cp "$here/query.py" "$1/query.py"
cp "$here/../../certs/rds-us-east-2.pem" "$1/rds.pem"
