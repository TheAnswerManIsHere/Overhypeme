# The setup link

The AWS resources David creates once, as owner of the management account
([`PLAN_AWS_HOSTING.md`](../../docs/plans/PLAN_AWS_HOSTING.md), *Bootstrap*).

- `management.src.yaml`: the production account, the organization policy on it,
  the budget alerts, and the StackSet that places `prod.yaml` there.
- `prod.yaml`: in the production account, GitHub's identity provider, the
  `overhype-apply` role and the Terraform state bucket.
- `nonprod.yaml`: the same three for the testing account, except that its role,
  `overhype-nonprod`, answers this repository's workflows without an approval.
  It also holds `overhype-reader`, whose key Claude's sessions read AWS with.
  Claude deploys this one; the link does not.
- `build.py`: prints the one template the link opens
  (`python3 infra/bootstrap/build.py`; needs PyYAML).

**Order matters.** `overhype-apply` trusts GitHub's `production` environment,
and GitHub creates a missing environment, unprotected, the first time a
workflow names it. So the environment exists first: David as required
reviewer, `main` as the only branch, administrator bypass off.

**Names the policy reads**, so later infrastructure must use them:

| Name | Meaning |
|---|---|
| role `overhype-apply` | the approved release and infrastructure role |
| roles `overhype-app-*` | the app's own task roles, the only ones that delete stored files |
| tag `overhype-data` = `production` or `disposable` | required when a database, backup vault, backup plan or key is created; `production` can never be changed, and only `overhype-apply` removes what is `disposable` |
| buckets `overhype-disposable-*` | the same, by name, because a bucket cannot be renamed |
| buckets `overhype-tfstate-*` | Terraform's state |
| role `overhype-operator` | the production operator; besides `overhype-apply`, the only one that may label a database or remove one labelled `disposable`, which its own permissions narrow to its scratch copy |
| role `overhype-backup` | the role AWS Backup runs as; the only one besides `overhype-apply` that may change a database or label a backup. Snapshot-style backups would also need it to label a database snapshot, which it may not |

## The read-only key

Claude's sessions read AWS as `overhype-reader`: status, metrics and logs, and
nothing that holds a credential. The network proxy of the Claude environment holds the
key and signs each request, so no session sees it. The proxy sends one key per
AWS address, so one key in one account has to serve. Production shows chosen logs and
metrics to the testing account (`ProductionLogs` in `nonprod.yaml`), where that key
reads them; nothing is copied. Which logs is set in production, by the approved apply.

To use it, give the AWS CLI any made-up key values and Region `us-east-2`; a session without
the CLI installs [Amazon's](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html)
first. The key reaches five services: `logs`, `monitoring`, `ecs`, `rds` and
`elasticloadbalancing`. It cannot see production's databases, only what production's operator
answers about them. Production's logs need the group's full ARN:

```
aws logs describe-log-groups --include-linked-accounts --log-group-name-prefix /aws/lambda/overhype-operator
aws logs get-log-events --log-group-identifier <the logGroupArn it printed> --log-stream-name answer/<request>
```

David makes the key in the AWS console, on that user, and pastes it into the
Claude environment as a network secret of type AWS SigV4. To rotate it: make a second
key, put it in place of the first, see a session read with it, then delete the first.

Everything else in the testing account goes through the `AWS testing account`
workflow. Its `command` task runs any command signed in as the account's
administrator, and puts the output in the log group `overhype-operations`, which the
key can read, so a command never prints a credential. A lookup of the account's activity
history prints chosen fields, never whole events. The command's text is public.

**The throwaway app there.** Each `deploy` and `run-image` log ends `Running sha256:...`,
the version to give `run-image` to go back to it. The app answers only a request carrying its
key in the header `x-proof-key`, and 403 otherwise. A `command` can read the key from the
load balancer's rule and use it without printing it. The shell below also reaches the
throwaway database: `cd /app/lib/db`, then `node` with `pg` and `DATABASE_URL`. A database
restored there took up to 27 minutes to become available, and `aws rds wait` gives up at 30,
so check its status instead.

**A shell in the testing account** needs no key. The workflow opens it and leaves
a ticket in that log group, encrypted so that only the session that asked can use it:

```
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 1 -subj /CN=shell -keyout key.pem -out cert.pem
# run the workflow's command task with:  ../shell-ticket.sh <the output of: base64 -w0 cert.pem>
# save the log event, without its first line, as ticket.pem
ticket=$(openssl cms -decrypt -inform PEM -in ticket.pem -inkey key.pem -recip cert.pem)
script -qec "session-manager-plugin '$ticket' us-east-2 StartSession" /dev/null
```

The [session plugin](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-install-plugin.html)
is Amazon's. A ticket works once. Production has no such route.

## The production operator

What Claude does in production without David: `infra/prod/operator`, one function with a
fixed menu, asked through the `AWS production account` workflow. That workflow's role can
call the function and do nothing else.

| Task | What it does |
|---|---|
| `restart` | starts fresh copies of the running release, then stops the old ones |
| `resize` | sets how many copies run, from one to a limit |
| `rollback` | runs the earlier release that the last approved release named as safe, or refuses |
| `diagnose` | runs one query, signed in as a login that reads the diagnostic views and nothing else |
| `restore-start`, `restore-check`, `restore-remove` | restores the latest backup into a scratch database, counts what is in it, removes it |

The query's text is public and its answer is not. Each answer goes to the log group
`/aws/lambda/overhype-operator`, stream `answer/<request>`, which the everyday key can
read. So a diagnostic view never shows a credential. Changing the function, its limits or the views takes the same workflow's `apply`, which David approves.

## Cloudflare

**Not in force yet.** Until AWS is live and working, a session's key may change the live site
([David, 2026-12-26](../../docs/ai-context/decisions.md#2026-12-26--claude-keeps-full-cloudflare-access-until-aws-is-live-and-working-issue-2386-q9)),
so `session-refusals.sh` fails on its Cloudflare lines. What follows is the arrangement after that.

Production's Cloudflare changes only through the workflows **Release**, which publishes the Worker
with the app, and **Cloudflare production**, for anything else. David approves both. Its key, `CLOUDFLARE_API_TOKEN`, is a secret of the GitHub `production`
environment and exists nowhere else. A Claude session's own Cloudflare key reads
everything except stored files (no R2 permission), may clear the edge cache, which a
publish needs, and changes nothing else.

`infra/bootstrap/session-refusals.sh`, run from a session, tries what the session must be
refused at Cloudflare and GitHub; with the word `github` it tries GitHub alone. Its R2 lines mean something only while the workflow's
`lock-proof` bucket exists. The session's Cloudflare connector is a second credential:
try its bucket deletion on that bucket by hand. The Repl must hold no Cloudflare key, and
its `GITHUB_PAT` no right to administer the repository or its environments.

## The alarm

When the app stops answering, AWS starts a Claude session and alerts David's phone,
through neither the app nor GitHub (`infra/nonprod/proof/alarm.tf`). The session comes
from a scheduled task David creates once in Claude, with an API trigger. The task's
address and token, and the two Pushover values, are pasted into the AWS secret
`overhype-proof/alarm` in the AWS console. The phone alert says whether the session
started.

## The production database's backups

AWS has no rule that blocks only a change to a database's backup retention, and
setting it to zero erases its automatic backups. So production's continuous
backups are run by AWS Backup, which
[takes that setting away from the database](https://docs.aws.amazon.com/aws-backup/latest/devguide/point-in-time-recovery.html).
No role can change or delete the plan that runs them. Changing how long they are
kept means changing this template.

The access proof must show, on a throwaway database run the same way, that
`overhype-apply` is refused each of these, and that an ordinary change still works:

- setting the retention to zero or to fewer days, at once or at the next
  maintenance window
- the same with `AwsBackupRecoveryPointArn` set to the current recovery point
- the same after a second, shorter plan selects the database (shown on 2026-12-26 with an
  account administrator, in [the proof's record](../../docs/engineering/aws-access-proof.md))
- deleting the continuous backup or detaching it from the database, either of which ends
  AWS Backup's hold

Production's database is not created until that proof passes.

A database must copy its tags to its snapshots, or a snapshot carries no label.

A change here takes effect only when David opens an updated link.
