#!/usr/bin/env bash
# usage: shell-ticket.sh <base64 of the requester's certificate, PEM>
# Opens a shell in the running copy of the app and prints the one-time ticket that connects
# to it, encrypted for the requester (infra/bootstrap/README.md, The read-only key).
set -euo pipefail
plugin=$(mktemp -d)
base64 -d <<< "$1" > "$plugin/cert.pem"
openssl x509 -in "$plugin/cert.pem" -noout  # refuse before a shell is opened
printf '#!/bin/sh\ncase "$1" in "{"*) printf "%%s\\n" "$1" > "$TICKET";; esac\n' > "$plugin/session-manager-plugin"
chmod +x "$plugin/session-manager-plugin"
export TICKET="$plugin/ticket" PATH="$plugin:$PATH"
task=$(aws ecs list-tasks --cluster overhype-proof --service-name app --query 'taskArns[0]' --output text)
aws ecs execute-command --cluster overhype-proof --task "$task" --container api --interactive --command sh > /dev/null
openssl cms -encrypt -binary -aes256 -in "$TICKET" -outform PEM "$plugin/cert.pem"
