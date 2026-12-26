#!/usr/bin/env bash
# Removes everything main.tf made.
set -euo pipefail
unfinished() { # the vault's unfinished backup jobs
  for state in CREATED PENDING RUNNING; do
    aws backup list-backup-jobs --by-backup-vault-name overhype-disposable --by-state $state --query 'BackupJobs[].BackupJobId' --output text
  done
}

terraform apply -input=false -auto-approve -var removing=true
# AWS will not delete a vault that has an unfinished job, and cannot stop a database's. No new one starts now.
for _ in $(seq 120); do [ -z "$(unfinished)" ] && break; echo "waiting for a backup job"; sleep 30; done
terraform destroy -input=false -auto-approve -var removing=true
