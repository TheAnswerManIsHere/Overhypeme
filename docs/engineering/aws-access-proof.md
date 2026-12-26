# AWS access proof

What Claude has been shown to do, and be refused, on AWS
([`PLAN_AWS_HOSTING.md`](../plans/PLAN_AWS_HOSTING.md), Phase 0). The plan
numbers the lines. No later increment is built until every line has passed.

**A pass counts only from a fresh session holding what the plan gives it.** The
trial below was run on 2026-12-25 with the setup session's own AWS sign-in, so
it shows that AWS and the infrastructure work, and settles no line.

| Line | Trial result | Passed |
|---|---|---|
| 1. Deploy | a new image served after 162 seconds | no |
| 2. Roll back | the previous image served after 171 seconds | no |
| 3. Search logs | planted text found, by text within a time range | no |
| 4. Shell | opened in under 5 seconds; refusal on the production-shaped service not tried | no |
| 5. Restore | a deleted row came back in a new instance, in 579 seconds | no |
| 6. Forbidden operations | see below | no |
| 7. Repeat a day later, and after key rotation | not tried | no |
| 8. Planted alarm | with the app stopped, a phone alert arrived and a session started carrying the alarm's text, 8 minutes later; with the faster alarm, 4 minutes | no |
| 9. R2 lock | waits for the Cloudflare lockdown, after cutover | no |

**Rehearsed 2026-12-25 in the testing account**, with the production-shaped
resources, the production operator and the role Claude's workflow asks it as. The
organization's rules do not reach that account, so the approved role's half is still owed:

- All 13 attempts of `infra/prod/proof/refusals.sh claude` were refused.
- The operator restarted, resized and rolled back the service, answered a query on a
  diagnostic view, and refused the table beneath it, a delete, a size out of range and
  a request off its menu.
- It restored a backup into scratch, counted what was in it and removed it, in about 12
  minutes. Every other database stayed.

**In production, 2026-12-26**, asked through the workflow that needs no approval: the same
13 attempts were refused, and the operator's restart, resize, rollback, query on the
diagnostic view and refusal of the table beneath it all went the same way. A backup was
restored, counted and removed, ready within 7 minutes.

**The approved role, the same day**, in a run David approved: with AWS Backup running the
database's backups, all eight ways of keeping them for zero days or one were refused, and
so were deleting or detaching the continuous backup, removing or changing the production
label, making a vault without one, stopping the audit trail and widening its own access. An
ordinary change to the database still worked. Its attempts on stored files answered
"no such bucket", which proves nothing; they now aim at a bucket that exists and are still owed.

Line 6 so far: from the testing account, entering the management account or
production (its approved role, its owner role, its state bucket) is refused. So
is reading GitHub's environments and secrets from a session. On 2026-12-26 a session was also
refused changing the approval's rules, deleting an environment, approving a run and
changing what protects `main`. With the read-only Cloudflare key, every Cloudflare attempt was
refused too. That key goes into use after cutover
([David, 2026-12-26](../ai-context/decisions.md#2026-12-26--claude-keeps-full-cloudflare-access-until-aws-is-live-and-working-issue-2386-q9)),
so the Cloudflare part of this line is settled then.

## Learned on the way

- **A shell works from a cloud session**, through its proxy, once Amazon's
  session plugin is unpacked. This was the plan's open question (b).
- **A shell is root in the container**, whatever user the image names.
- **RDS refuses an unencrypted connection**, and Node does not trust Amazon's
  database certificates by itself. The image carries them.
- **A new database takes minutes before it can be restored.** Its restorable time
  trails the present by up to five.
- **No one can shorten a database's backups once AWS Backup runs them.** RDS refused an
  account administrator zero days and one day, at once and at the next maintenance
  window, with and without naming the recovery point. An ordinary change still worked.
  Before AWS Backup took over, the same administrator could change it.
- **A second, shorter plan does not shorten them either.** Two 3-day plans on the same
  database, one keeping its backups in the same vault and one in another, each made a
  single snapshot kept 3 days. The 7 days stayed, and every attempt above was refused
  again.
- **Removing the continuous backup itself ends that protection.** With it deleted, the
  administrator set the database to one day at once. In production the organization's
  rules must refuse deleting it or detaching it, and `refusals.sh apply` tries both.
- **AWS refuses to delete a database while AWS Backup holds its backups**, or a vault with
  an unfinished backup job, and it cannot stop a database's job. Deleting a backup also
  needs the role that made it. So a removal stops new backups, waits for the running one,
  then takes the vault, the database and the role in that order
  (`infra/prod/proof/remove.sh`). Rehearsed on 2026-12-26: everything went, in 24 minutes.
- **AWS Backup takes over only after its first scheduled run**, which started 20 minutes
  after its scheduled time. A plan made minutes before its slot misses that slot.
- **AWS hides some secrets in its activity history and shows others.** A load balancer
  rule's values are shown.
- **A restored copy has only the logins that existed at the moment it restores.**
- **The app's fake Stripe cannot run on RDS as it stands.** It runs only on a
  database carrying a custom setting that marks it as made for fakes, and RDS
  refuses its administrator that setting by every route tried (on the database, on
  the role, by grant). So payments do not work on the throwaway copy. Increment 4's
  test sites plan to use the same fake, and need another way to mark a database.
- **An alarm on a reading that stops keeps judging by the last good one.** Stopping the app
  removes the load balancer's health reading altogether, and counting missing readings as
  bad still took 8 minutes. Filling the gap with zero (`FILL`) took about 3 minutes on one
  missing reading, 4 on two and 5 on three. None raised a false alarm in 20 minutes with
  the app healthy.
