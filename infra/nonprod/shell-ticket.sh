#!/usr/bin/env bash
# Opens a shell in the running copy of the app and prints the one-time ticket that
# connects to it, instead of connecting (infra/bootstrap/README.md, The read-only key).
set -euo pipefail
plugin=$(mktemp -d)
printf '#!/bin/sh\ncase "$1" in "{"*) printf "%%s\\n" "$1" > "$TICKET";; esac\n' > "$plugin/session-manager-plugin"
chmod +x "$plugin/session-manager-plugin"
export TICKET="$plugin/ticket" PATH="$plugin:$PATH"
task=$(aws ecs list-tasks --cluster overhype-proof --service-name app --query 'taskArns[0]' --output text)
aws ecs execute-command --cluster overhype-proof --task "$task" --container api --interactive --command sh > /dev/null
cat "$TICKET"
