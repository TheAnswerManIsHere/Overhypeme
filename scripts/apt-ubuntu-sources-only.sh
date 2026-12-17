#!/usr/bin/env bash
# Leaves the runner's package manager reading Ubuntu's own archive and nothing
# else, before a job installs system packages (Issue #1864).
#
# GitHub's Ubuntu runners come with extra package sources (Microsoft's, among
# others) that no job here installs from. `apt-get update` reads every source
# and fails if any one of them is down or unsigned, so a Microsoft outage
# failed the browser install and the Postgres client install alike, though
# neither needs it (2026-12-13 and 2026-12-15: "403 Forbidden" from
# packages.microsoft.com). Every package the jobs install — Playwright's
# browser libraries, postgresql-client-16, strace, iproute2, iptables — is in
# Ubuntu's archive.
#
# Run it with sudo before the first `apt-get update` or
# `playwright install --with-deps` in a job; scripts/__tests__/apt-sources.test.mjs
# holds every workflow to that. The other sources are moved aside, not deleted,
# and named in the log.
#
# APT_SOURCES_DIR overrides /etc/apt/sources.list.d, for the test.
set -euo pipefail

dir="${APT_SOURCES_DIR:-/etc/apt/sources.list.d}"
keep="ubuntu.sources"
aside="${dir}.off"

if [ ! -f "$dir/$keep" ]; then
  echo "::error::$dir/$keep is missing: this runner does not keep Ubuntu's archive where this script expects, so nothing was changed" >&2
  exit 1
fi

mkdir -p "$aside"
shopt -s nullglob dotglob
moved=0
for f in "$dir"/*; do
  [ "$(basename "$f")" = "$keep" ] && continue
  echo "Package source set aside: $(basename "$f")"
  mv "$f" "$aside/"
  moved=$((moved + 1))
done
echo "Ubuntu's archive only: $moved other source(s) set aside in $aside"
