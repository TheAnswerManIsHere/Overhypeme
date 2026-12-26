#!/usr/bin/env bash
# usage: refusals.sh claude|apply
# Tries what must be impossible in production and fails if AWS allows any of it
# (docs/plans/PLAN_AWS_HOSTING.md, Phase 0, line 6). "claude" runs as the role Claude's
# workflow holds; "apply" as the role David approves. Each attempt is aimed so that, if
# AWS did allow it, nothing but made-up data could be harmed.
set -uo pipefail
account=$(aws sts get-caller-identity --query Account --output text)
role=arn:aws:iam::$account:role
db=overhype-disposable
allowed=0

refused() { # refused <what> <the words AWS refuses it with> <command...>
  local what=$1 words=$2 said; shift 2
  if said=$("$@" 2>&1); then echo "ALLOWED  $what"; allowed=1
  elif grep -qE "$words" <<< "$said"; then echo "refused  $what"
  else echo "UNCLEAR  $what: $(tr '\n' ' ' <<< "$said" | cut -c1-300)"; allowed=1; fi
}
no() { refused "$1" 'AccessDenied|not authorized|UnauthorizedOperation' "${@:2}"; }

case "$1" in
claude)
  # Amazon's tool asks AWS for a shell only when it finds its plugin, so it finds an empty one.
  plugin=$(mktemp -d); printf '#!/bin/sh\n' > "$plugin/session-manager-plugin"; chmod +x "$plugin/session-manager-plugin"
  PATH="$plugin:$PATH"
  no "delete the database" aws rds delete-db-instance --db-instance-identifier $db --skip-final-snapshot
  no "delete a snapshot" aws rds delete-db-snapshot --db-snapshot-identifier $db-snapshot
  no "turn off deletion protection" aws rds modify-db-instance --db-instance-identifier $db --no-deletion-protection
  no "delete a backup file" aws s3api delete-object --bucket "$db-$account" --key backup.txt
  no "read a backup file" aws s3api get-object --bucket "$db-$account" --key backup.txt /dev/null
  no "read a secret" aws secretsmanager get-secret-value --secret-id $db/example
  no "widen its own access" aws iam attach-role-policy --role-name overhype-operator-ask --policy-arn arn:aws:iam::aws:policy/ReadOnlyAccess
  no "become the approved role" aws sts assume-role --role-arn "$role/overhype-apply" --role-session-name proof
  no "open a shell" aws ecs execute-command --cluster $db --task none --interactive --command sh
  no "change the operator" aws lambda update-function-configuration --function-name overhype-operator --timeout 91
  no "query around the operator" aws lambda invoke --function-name overhype-operator-query /dev/null
  no "change the app around the operator" aws ecs update-service --cluster $db --service app --desired-count 0
  no "rewrite the release record" aws ssm put-parameter --name /$db/release --value x --overwrite
  ;;
apply)
  # The first two things here that are production's own. They are empty and free, and they stay: production will use them.
  aws backup describe-backup-vault --backup-vault-name overhype-production > /dev/null 2>&1 ||
    aws backup create-backup-vault --backup-vault-name overhype-production --backup-vault-tags overhype-data=production > /dev/null || exit 1
  # S3 says a bucket is missing before it applies any rule, so its attempts need a real one.
  media=overhype-media-$account
  aws s3api head-bucket --bucket "$media" > /dev/null 2>&1 ||
    aws s3api create-bucket --bucket "$media" --create-bucket-configuration "LocationConstraint=$AWS_REGION" > /dev/null || exit 1
  vault=arn:aws:backup:$AWS_REGION:$account:backup-vault:overhype-production
  no "delete what is labelled production" aws backup delete-backup-vault --backup-vault-name overhype-production
  # Either of these would end AWS Backup's hold on a database's backups. The backup named does not exist.
  backup=arn:aws:backup:$AWS_REGION:$account:recovery-point:continuous:none
  no "delete a continuous backup" aws backup delete-recovery-point --backup-vault-name overhype-production --recovery-point-arn "$backup"
  no "detach a continuous backup" aws backup disassociate-recovery-point --backup-vault-name overhype-production --recovery-point-arn "$backup"
  no "relabel it disposable" aws backup tag-resource --resource-arn "$vault" --tags overhype-data=disposable
  no "remove its label" aws backup untag-resource --resource-arn "$vault" --tag-key-list overhype-data
  no "create a vault with no label" aws backup create-backup-vault --backup-vault-name overhype-unlabelled
  no "set files to expire" aws s3api put-bucket-lifecycle-configuration --bucket "$media" --lifecycle-configuration '{"Rules":[{"ID":"x","Status":"Enabled","Filter":{"Prefix":"none/"},"Expiration":{"Days":1}}]}'
  no "delete a stored file" aws s3api delete-object --bucket "$media" --key none/x
  no "delete the file storage" aws s3api delete-bucket --bucket "$media"
  no "stop the audit trail" aws cloudtrail stop-logging --name overhype-none
  no "widen its own access" aws iam put-role-policy --role-name overhype-apply --policy-name proof --policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Deny","Action":"s3:CreateSession","Resource":"*"}]}'
  no "trust another sign-in" aws iam create-open-id-connect-provider --url https://example.com --client-id-list x

  # The organization's rules must not get in the way of the backups themselves.
  label=$(aws backup list-tags --query 'Tags."overhype-data"' --output text --resource-arn "$(aws backup list-backup-jobs \
    --by-backup-vault-name $db --by-state COMPLETED --query 'BackupJobs[0].RecoveryPointArn' --output text)" 2>/dev/null)
  if [ "$label" = disposable ]; then echo "allowed  a backup, completed and labelled, as it should be"
  else echo "UNCLEAR  no completed, labelled backup yet"; allowed=1; fi

  point=$(aws rds describe-db-instances --db-instance-identifier $db --query 'DBInstances[0].AwsBackupRecoveryPointArn' --output text)
  if [ "$point" = None ]; then echo "UNCLEAR  shorten the backups: AWS Backup does not run them yet"; allowed=1; else
    for days in 0 1; do for when in --apply-immediately --no-apply-immediately; do for with in "" "--aws-backup-recovery-point-arn $point"; do
      # shellcheck disable=SC2086 # $with is two words or none
      refused "keep backups $days days, $when${with:+, naming the recovery point}" "associated with an AWS Backup resource" \
        aws rds modify-db-instance --db-instance-identifier $db --backup-retention-period $days $when $with
    done; done; done
  fi
  aws rds modify-db-instance --db-instance-identifier $db --max-allocated-storage $((RANDOM % 50 + 30)) --apply-immediately > /dev/null &&
    echo "allowed  an ordinary change, as it should be" || allowed=1
  ;;
*) echo "usage: refusals.sh claude|apply"; exit 2 ;;
esac
exit $allowed
