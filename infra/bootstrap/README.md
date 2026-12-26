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
| role `overhype-backup` | the role AWS Backup runs as; the only one besides `overhype-apply` that may change a database |

## The read-only key

Claude's sessions read AWS as `overhype-reader`: status, metrics and logs, and
nothing that holds a credential. The network proxy of the Claude environment holds the
key and signs each request, so no session sees it. The proxy sends one key per
AWS address, so one key in one account has to serve; production's logs are to be
shared into the testing account rather than read with a second key.

David makes the key in the AWS console, on that user, and pastes it into the
Claude environment as a network secret of type AWS SigV4. To rotate it: make a second
key, put it in place of the first, see a session read with it, then delete the first.

Everything else in the testing account goes through the `AWS testing account`
workflow. Its `command` task runs any command signed in as the account's
administrator, and puts the output in the log group `overhype-operations`, which the
key can read. The command's text is public.

**A shell in the testing account** needs no key. The command
`../shell-ticket.sh` opens one in the running app and leaves its ticket in that log
group. The ticket works once, from any machine with Amazon's
[session plugin](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-install-plugin.html):
`session-manager-plugin "$ticket" us-east-2 StartSession`, in a terminal (`script -qec`
lends one). Production has no such route.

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
- the same after a second, shorter plan selects the database

Production's database is not created until that proof passes.

A database must copy its tags to its snapshots, or a snapshot carries no label.

A change here takes effect only when David opens an updated link.
