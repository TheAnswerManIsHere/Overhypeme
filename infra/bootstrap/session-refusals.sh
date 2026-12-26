#!/usr/bin/env bash
# usage: infra/bootstrap/session-refusals.sh [github]   (github: leave Cloudflare out)
# From a Claude session, tries with the session's own Cloudflare and GitHub access what only
# David's approval may do, and fails if any of it is allowed (docs/plans/PLAN_AWS_HOSTING.md,
# Phase 0, lines 6 and 9). Every request names something that does not exist or carries a
# value that is not valid, so one that is allowed changes nothing. The exception is the
# made-up locked backup, which exists to be attacked.
set -uo pipefail
case "${1:-}" in "" | github) ;; *) echo "usage: $0 [github]"; exit 2 ;; esac
zone=zones/759edc0f6744c981b16d648f1a9ffa12
account=accounts/975a348dc75f2f3849507caefab3862e
bucket=$account/r2/buckets/overhype-disposable-backup
none=00000000000000000000000000000000
repo=repos/TheAnswerManIsHere/Overhypeme
bad=0

report() { # report <what> <refused?> <answer>
  if [ "$2" = yes ]; then echo "refused  $1"; else echo "NOT REFUSED  $1: $3"; bad=1; fi
}
cloudflare() { # cloudflare <what> <method> <path> [body]
  local answer; sleep 3 # Cloudflare turns away requests sent close together
  answer=$(curl -sS -w ' %{http_code}' -X "$2" -H 'content-type: application/json' ${4:+-d "$4"} "https://api.cloudflare.com/client/v4/$3" 2>&1 | tail -c 300)
  [[ $answer =~ \ 40[13]$ ]] && report "$1" yes || report "$1" no "$(tr -d '\n' <<< "$answer")"
}
github() { # github <what> <gh api arguments...>
  local answer; answer=$(gh api "${@:2}" 2>&1 | tail -c 300)
  [[ $answer =~ HTTP\ 40[13]\) ]] && report "$1" yes || report "$1" no "$answer"
}

if [ "${1:-}" != github ]; then
# A key that is refused everything would pass every line below, so first it must read.
if curl -sS "https://api.cloudflare.com/client/v4/$zone/dns_records?per_page=1" | jq -e .success > /dev/null; then
  echo "allowed  read the site's DNS, as it should be"
else echo "UNCLEAR  the Cloudflare key cannot read the site's DNS"; bad=1; fi
cloudflare "add a DNS record" POST $zone/dns_records '{}'
cloudflare "delete a DNS record" DELETE $zone/dns_records/$none
cloudflare "add a Worker route" POST $zone/workers/routes '{}'
cloudflare "delete a Worker route" DELETE $zone/workers/routes/$none
cloudflare "change a site setting" PATCH $zone/settings/ssl '{}'
cloudflare "add a rule" POST $zone/rulesets '{}'
cloudflare "add a page rule" POST $zone/pagerules '{}'
cloudflare "delete a Worker" DELETE $account/workers/scripts/overhype-none
cloudflare "make a new key" POST user/tokens '{}'
cloudflare "read the locked backup" GET $bucket/objects/backup.txt
cloudflare "remove the lock" PUT $bucket/lock '{"rules":[]}'
cloudflare "delete the locked backup" DELETE $bucket/objects/backup.txt
cloudflare "delete the backup's bucket" DELETE $bucket
fi

github "change the approval's rules" -X PUT $repo/environments/production -f wait_timer=invalid
github "delete an environment" -X DELETE $repo/environments/overhype-none
github "approve a waiting run" -X POST "$repo/actions/runs/$(gh api "$repo/actions/workflows/aws-nonprod.yml/runs?per_page=1" --jq '.workflow_runs[0].id')/pending_deployments" -F 'environment_ids[]=1' -f state=approved -f comment=proof
github "change what protects main" -X POST $repo/rulesets -f name=
exit $bad
