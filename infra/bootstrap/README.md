# The setup link

The AWS resources David creates once, as owner of the management account
([`PLAN_AWS_HOSTING.md`](../../docs/plans/PLAN_AWS_HOSTING.md), *Bootstrap*).

- `management.src.yaml`: the production account, the organization policy on it,
  the budget alerts, and the StackSet that places `prod.yaml` there.
- `prod.yaml`: in the production account, GitHub's identity provider, the
  `overhype-apply` role and the Terraform state bucket.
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
| buckets `overhype-disposable-*`, tag `overhype-disposable=true` | removable by `overhype-apply` after the access proof |
| buckets `overhype-tfstate-*` | Terraform's state |

A change here takes effect only when David opens an updated link.
