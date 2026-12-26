#!/usr/bin/env bash
# Removes everything main.tf made.
set -euo pipefail
vault=overhype-disposable
jobs() { # the vault's unfinished backup jobs
  for state in CREATED PENDING RUNNING ABORTING; do
    aws backup list-backup-jobs --by-backup-vault-name $vault --by-state $state --query 'BackupJobs[].BackupJobId' --output text
  done
}

terraform apply -input=false -auto-approve -var removing=true
# AWS will not delete a vault that has an unfinished job. One it will not stop is waited for.
for job in $(jobs); do aws backup stop-backup-job --backup-job-id "$job" || true; done
for _ in $(seq 80); do [ -z "$(jobs)" ] && break; sleep 30; done
terraform destroy -input=false -auto-approve -var removing=true
