#!/usr/bin/env bash
# Runs the migrate task once and waits for it to succeed.
set -euo pipefail
request=$(terraform output -raw migrate)
task=$(aws ecs run-task --cli-input-json "$request" --query 'tasks[0].taskArn' --output text)
cluster=$(jq -r .cluster <<< "$request")
aws ecs wait tasks-stopped --cluster "$cluster" --tasks "$task"
code=$(aws ecs describe-tasks --cluster "$cluster" --tasks "$task" --query 'tasks[0].containers[0].exitCode' --output text)
echo "The migrate task exited with $code."
[ "$code" = 0 ]
