# Replit: the live environment, not a fourth reviewer

Replit is where the app actually runs — dev and production both. It executes
each PR's post-merge verification checks (see
[`test-run-contract.md`](../tests/test-run-contract.md)), and it also
diagnoses and verifies problems it finds there directly against the running
environment, including database migrations (a schema repair is still a
migration file, landed through a pull request: [`migrations-and-backfills.md`, *How a database receives a change*](../engineering/migrations-and-backfills.md#how-a-database-receives-a-change)). This file is the shared,
cross-agent account of how that access actually works and what it means for
how the rest of us treat its output. Sibling to
[`codex-environment.md`](codex-environment.md); AGENTS.md links both under
"Agent sandboxes."

## Claude Code can run *inside* the Repl — and the repo's agent config is not written for it

Claude Code is installed in the Repl's shell (2026-08-11), which makes it a
third actor: a **live-environment operator** — diagnostics, ops,
post-merge verification runs — distinct from Claude Code on the Web, which is the builder. It is
powerful like Replit Agent, not constrained like the web sandbox: it holds the
Repl's git credentials and can reach the running app.

**The trap: `.claude/settings.json` is versioned, so it follows the repo into
the Repl and is applied verbatim there.** Every setting in it was written for
a disposable container, and two of them are actively wrong in a live
environment:

- **`"defaultMode": "bypassPermissions"`** — an unsupervised agent against the
  real app, database, and `main`. Overridden Repl-side; see below.
- **The `SessionStart` hook running `scripts/setup-test-db.sh`** — it
  apt-installs packages, starts a Postgres cluster, creates a SUPERUSER role,
  builds a test schema, and `pnpm install`s into the working copy. That last
  one dirties the worktree, which a publish may include. Fixed in the script itself,
  which now exits early when Replit environment variables are present.

Two later entries need nothing Repl-side. The turn-end check's `Stop` hook
does nothing outside a cloud session (it runs only when `CLAUDE_CODE_REMOTE`
is `true`). Its two deny rules, which stop the Edit and Write tools changing
the check and this settings file, do apply in the Repl, by David's choice
(2026-12-19, Q3: 1; [`turn-end-check.md`](turn-end-check.md)).

### `$HOME` is wiped on every restart — which is why `claude` kept vanishing

The Repl has two filesystems, and the difference governs everything above and
below: **`/home/runner` is an ephemeral overlayfs layer, wiped on every
container restart. `/home/runner/workspace` is a persistent btrfs volume.**

Claude Code's native installer straddles that line badly. Its ~300MB payload
lands in the workspace (`.local/share/claude/versions/<version>`) and
survives fine — but it is reachable only via a symlink at
`~/.local/bin/claude`, which does not. After a restart the binary is still
perfectly intact and `claude` is nonetheless "command not found". Restarts
are frequent and unannounced: two inside 90 minutes on 2026-08-11.

Re-running the installer works but only re-creates a pointer in the same
doomed location. The durable fix is **`scripts/bin/claude`** — a git-tracked
launcher that git sync restores like any other repo file, with
`scripts/bin` placed on `PATH` by `.replit`'s `[env]` block. It resolves the
newest installed payload **at call time** rather than being a symlink,
because the payload path is version-numbered and carries no
`current`/`latest` manifest: a pinned link would keep working after a
`claude update` while silently launching the old binary.

Two things this deliberately does *not* do. It does not reinstall anything —
if the payload is genuinely absent it prints the installer command and exits
`127`. And it does not put `$HOME` back in the loop; nothing about the fix
depends on a file under `/home/runner` surviving, because none of them do.

### The Repl requires a local-settings override that is NOT in git

Local settings take precedence over the versioned project settings, and the
local-settings filename is gitignored — so the Repl's override cannot live in
the repo, and this note is the only record that it must exist. It sits in the
Repl workspace at `/home/runner/workspace/.claude/settings.local.json` (an
absolute Repl path, deliberately — the file exists only there, never in a
checkout), with these contents:

```json
{
  "model": "sonnet",
  "env": { "DATABASE_URL": "<the dev database, heliumdb — see below>" },
  "permissions": {
    "defaultMode": "default",
    "deny": ["Bash(git commit:*)", "Bash(git push:*)", "Bash(gh auth:*)",
             "Bash(python3 -c:*)", "Bash(node -e:*)", "Read(**/.env*)", "…"],
    "allow": ["Bash(git status:*)", "Bash(git log:*)", "Bash(ls:*)",
              "Bash(wc:*)", "Bash(ps:*)", "Bash(which:*)", "…"]
  }
}
```

**Deliberately excluded from `allow`, even though they look like ordinary
read-only ops: `cat`, `head`, `tail`, `grep`, `rg`, `find`.** The first
version of this file included them, and a Codex review on PR #417 caught
why that defeated the design: `Bash(cat:*)` reads `.env` fine even though
`Read(**/.env*)` denies it — the deny is scoped to Claude Code's own `Read`
tool, and a shell command is a different door into the same file that rule
doesn't cover. The same gap applies to any utility that can print file
*content* (`head`, `tail`, `grep`, `rg`), not just `cat`. `find` is worse in
a different way: `-exec` lets it run an arbitrary command, including
anything else on the deny list, through a prefix (`find`) the rule never
inspects past. There's no narrower glob that fixes this — the permission
syntax matches a command prefix, not its flags or arguments — so the
correct fix is exclusion, not a tighter pattern. Routine file-content
reads go through Claude Code's own `Read` tool instead, which already
enforces the same deny rule correctly.

`defaultMode: default` restores normal permission prompting; `model: sonnet`
matches the ops tier this session works at. **If the Repl is ever rebuilt or
this file goes missing, Claude Code there silently reverts to bypassing
permissions against the live environment** — so re-create it before using an
in-Repl session, and treat its absence as a stop condition, not a nuisance.

**Why a curated `deny`/`allow` split, not just `defaultMode: default` alone
(David, 2026-08-11):** the first version of this file shipped with
`defaultMode: default` and nothing else, and it failed in practice within the
same session — one-off approvals to repeated prompts silently accumulate as
standing grants, and a human clicking through a wall of prompts will not
review each one closely. That produced live grants for `git commit`,
`git push`, `gh auth`, and arbitrary `python3 -c` execution — the exact
review-bypass and code-execution risk the whole in-Repl operator role exists
to avoid. **`deny` takes precedence over `allow`, which is what makes it
fatigue-proof:** even a mis-click on a future prompt can't grant a denied
command. The paired `allow` list exists so ordinary read-only ops (`git
status`, `ls`, `grep`, log reads) don't keep re-prompting — the goal is
prompts becoming rare enough to actually be read, not merely fewer.

The `env.DATABASE_URL` now points at the real **dev** database (`heliumdb`),
not the sandbox test database it originally inherited from the versioned
settings — wired in deliberately so in-Repl sessions can do real diagnostics
and, eventually, database-touching post-merge verification steps. **Production (`neondb`
on Neon) is not present anywhere in this file, or in the Repl's environment
variables, and that is deliberate** — see the dev/prod split noted below,
which the production guard now protects explicitly. **Replit Agent itself can
still read production**: it has a read-only production query tool of its own,
outside this file and outside the environment (measured 2026-10-29 through
the connector: `SELECT current_database(), now();` against production →
`neondb,2026-10-29 21:58:06.18808+00`). A question that asks it to query
production is a live read of user data, under the disclosure rules of
`.claude/skills/bugfix/live-diagnosis.md`: aggregate or redact in the request
itself. Whether it can write there is Replit's claim, not a measurement:
the docs say *"Agent is not able to modify the production database"*, and only
a read has been tested. So a request that touches production says read-only
and names what it must not change, whatever the docs promise.

## Authoritative on what IS; the repo docs are authoritative on what SHOULD BE

Replit has one advantage none of the rest of us have: it can read live server
logs, live database state, and the actual running app, in real time. On
questions of fact — is this constraint present, did this backfill run
correctly, is this endpoint actually returning what the code says it should —
**Replit's live read is the ground truth, and second-guessing it from a diff
or a schema file is the wrong instinct.**

What Replit's environment access does *not* give it is product-decision
context — the settled calls recorded in `decisions.md`, a retired ceremony
noted only in a code comment, an invariant that changed shape three commits
after the checklist that tests it was written. PR293 is the worked example:
Replit's live read was flawless (found the dangling row, verified it against
`quarantined_memes`, deleted nothing) — the checklist it was executing was
stale, written before the 2026-08-07 decision that retired the backlog-audit
disposition it was still asking for. **The checklist is the bridge between
Replit's live-environment authority and the repo's decision authority; a
stale checklist is a defect in the bridge, not evidence Replit got something
wrong.** Keeping checklists current with actual product decisions is our job,
not Replit's.

## Auto-commits are checkpoints, not intent signals

Replit's Agent creates a git commit automatically at each checkpoint — every
point it judges a task internally "done" — into the workspace's own
repository. That commit boundary reflects Replit's own save cadence, not a
deliberate publish decision. Two consequences:

- **Don't read a Replit commit message, or a handoff doc's description of
  workspace state, as a claim about what's finished or reviewed.** The
  2026-08-09 handoff described three changes as "uncommitted" when git showed
  they'd already been committed (and pushed) — the handoff was simply behind
  the checkpoints. When the two disagree, trust `git log` / `git status` over
  the doc. This is also why a handoff should describe *how to check* current
  state rather than assert a snapshot of it — see
  [`docs/handoff/README.md`](../handoff/README.md), where these documents now
  live.
- Replit's commits are mechanically identifiable by author **name** —
  `git log --author="Replit Agent"` — which is what makes a periodic
  retrospective review tractable without any push-side gate (see below). Use
  the name, not one specific email: the repo's history carries commits from
  at least two Replit bot identities (`agent@replit.com` and
  `replit-agent@bots.noreply.replit.com`) that share the display name, and an
  exact-email filter would silently drop whichever one isn't currently
  active.

## The push path has no external gate, and that's accepted

> **Superseded for the path to `main`, 2026-10-03:** no ruleset bypass remains,
> so a commit made in the Repl reaches `main` only through a pull request
> ([`replit-commits-reach-main-only-through-a-pr.md`](../../.agents/memory/replit-commits-reach-main-only-through-a-pr.md)).
> What still stands below is Replit's live diagnosis and verification against
> the running environment; read "pushes directly to `main`" as history.

Replit pushes directly to `main` through its own Git pane, on request. There
is no PR, no Codex review, and none of GitHub Actions' checks run *before*
the push lands — only after, against a `main` that already has the change.
This is structural, not a misconfiguration, and **not something to build
around**: David uses Replit specifically for its ability to touch the running
environment and verify a fix against it immediately, and inserting a PR gate
into that path would remove the thing that makes it useful.

**Migration and schema repairs are explicitly included, not an exception.**
Replit can apply a migration and watch it take effect against the real
database in the same breath — verify the constraint now exists, attempt a
row that should violate it, confirm the rollback — in a way neither Codex nor
Claude Code can from a diff. Migration 0098 (2026-08-09, restoring
`facts_active_requires_concept` after a `drizzle-kit push` had silently
dropped it — see the `known-failure-patterns.md` entry) is the example this
was decided against on 2026-08-09: correct, verified live, and faster than
routing it through a PR loop would have been. **What survives 2026-10-03** is
the live verification, which no one should propose gating; the file itself is a
migration run by the runner, and it reaches `main` through a pull request like
any other ([`migrations-and-backfills.md`, *How a database receives a change*](../engineering/migrations-and-backfills.md#how-a-database-receives-a-change)).

## The fast lane: David's own UI tweaks during UAT (David, 2026-08-28)

The push path above is a general capability. This is the specific, common use
David actually makes of it, named so that no agent treats it as an incident:
**while testing, he asks Replit Agent for a small UI change, and it appears on
his UAT screen in seconds.** That is sanctioned and expected. It is the same
David-originated live repair CLAUDE.md already permits — not an unreviewed
patch sneaking past the pipeline, which remains barred for Claude Code's own
changes.

**The lane boundary is display vs. behavior — not small vs. big.** Diff size
does not predict risk, and the repo has one worked example on each side of the
line, a day apart:

- **Display (in the lane).** `c678a53` added `Review #{r.id}` to each row of
  the admin Moderation list — one line, rendering an id already present in the
  row's data. No API, no data model, no logic. Reviewed after the fact in well
  under a minute.
- **Behavior (not in the lane).** The Visual Overrides change was also
  "one line", and it crashed every refresh-seeded enrichment job on a partial
  visual override (fixed in #582, with a follow-on badge fix in #585). It cost
  an hour and six review rounds — and those rounds are what *caught* it.

So the routing question is never "is this small?" but **"does this change what
the app does, or only what it shows?"** Anything touching data, logic,
migrations, auth, payments, or the visual/enrichment pipelines goes through the
normal pipeline instead. When David is unsure, he asks — and a misjudgment is
recoverable, because the sweep below is the backstop.

**The ceremony is two clicks, and both matter:**

1. **Pull before the tweak**, so Replit Agent edits current code.
2. **Sync after it**, so the change reaches GitHub promptly.

Sync is what makes the change *visible* — GitHub is not where the app runs, but
it is the only surface Codex and Claude Code can read, so an unsynced Repl
change is invisible to every agent that could catch a problem in it, and the
next post-merge sync will collide with it. Ordering is what keeps merge
conflicts off David's screen: pull-first means the tweak is authored on top of
`main` rather than diverging from it.

**Never Publish while the Repl and GitHub disagree** — Publish takes the
Repl's workspace, not GitHub's `main` (see the sync/Publish section below), so a
still-unsynced tweak ships to production without ever having been seen.

**The lane is an explicit exception to workstream tracking.**
[`AGENTS.md`](../../AGENTS.md)'s *Workstream tracking* gives every unit of work
a GitHub issue as its spine; a fast-lane tweak deliberately has none. Requiring
an issue for a one-line display change would reinstate exactly the overhead the
lane exists to remove, and the tweak is already recorded where it matters — as
a commit on `main`. **The sweep is the lane's accountability, not the Project
board**, so no agent should "correct" a fast-lane commit by demanding an issue
for it retroactively. What the sweep *finds* is different: a real defect
becomes a `/bugfix`, and that carries its own workstream issue like any other.
The lane is therefore invisible to `/status-all` by design — which is
acceptable only because these changes are display-only and land in seconds; the
moment one needs tracking to be understood, it was behavior, and it did not
belong in the lane.

## Replit has its own CI — not none, and not ours

Replit runs its own internal review/testing loop as part of its development
process before it considers a change checkpoint-worthy. It is real, but it is
**not** GitHub Actions' `build.yml`, and it is not Codex's review — neither of
those runs against a Replit-authored change before it reaches `main`. Don't
describe Replit as having "no CI"; describe it accurately as running its own
CI, separate from the repo's.

## GitHub ⇄ Repl sync and Publish (shared fact, not tool-specific)

How Replit publishing works in general — deployment types, the
`artifact.toml` layer, secrets, rollback, Agent modes, and the connector's
60-second timeout — is the fleet's [`replit-platform.md`](replit-platform.md).
What follows is this Repl's own record. This app publishes as **Autoscale**
(`.replit`: `deploymentTarget = "autoscale"`) and serves at
`https://overhype.me` (`get_publish_status`, 2026-10-29).

Any agent that can trigger a Replit connector's `publish_app` — Claude Code
today, potentially others later — needs this before calling it: **Publish
does not pull from GitHub.** It deploys whatever is currently checked out in
the Repl's own workspace, not whatever is newest on GitHub. Two separate
mechanisms determine what that workspace contains:

- **GitHub → Repl is always a manual step. There is no auto-sync.** An
  earlier `ask_question` pass (below) reported an opt-in "two-way sync"
  toggle in the Git pane; a follow-up diagnostic against the live Repl
  disproved that — the Git pane exposes explicit **Pull**, **Push**, and
  **Sync Changes** controls only, no persistent auto-sync setting. A push to
  `main` on GitHub never reaches the Repl on its own; someone (or some agent)
  must run `git pull origin main` or use one of those Git-pane actions every
  time.
- **Repl → Publish** takes a snapshot of the Repl's *current* workspace and
  builds/deploys that snapshot. It does not re-check GitHub as part of
  publishing. Whether uncommitted files are in it is undocumented and left
  unmeasured by David's decision (2026-10-29); treat them as included
  ([`replit-platform.md`](replit-platform.md), *Publishing*).

**Publish applies a schema migration of its own to production.** When dev's
catalog differs from production's, Replit generates one migration and offers
**Approve and publish**, **Create preview deploy** or **Cancel**; it asks per
difference only when a difference is ambiguous. There is no "keep
production as it is". What to do at that prompt, including the read-only
production count that comes before approving a drop of anything a pending
migration reads, is
[`migrations-and-backfills.md`, *How a database receives a change*](../engineering/migrations-and-backfills.md#how-a-database-receives-a-change),
its only statement (David, 2026-10-28 and 2026-11-24).

So the only safe release sequence is: GitHub push to `main` → **manually**
trigger the Repl sync (`git pull`, or the Git pane's Pull/Sync Changes
action — never assume it already happened) → **verify two things together,
that the Repl's checked-out commit SHA matches the pushed commit *and* that
its worktree is clean** → Publish, with its schema prompt handled as the
paragraph above says.

Both halves are load-bearing, and neither is sufficient alone:

- **SHA match without a clean worktree** still publishes the wrong thing.
  Publish may snapshot uncommitted files too (above), so a leftover local edit
  — a debugging probe someone forgot to revert, most likely — ships to
  production even though HEAD is exactly right.
- **A clean worktree without a SHA match** proves nothing about freshness. A
  Repl can sit on `main`, spotlessly clean, and simply be behind because the
  manual sync never ran.

Check only one and the other becomes the hole. Check the branch name alone
and both are.

**The close-out sync is the agent's, standing, and never asked** (David,
2026-12-05, verbatim: "Why do you keep asking me about how to handle merges?
We've been doing this for months! Just do what you need to do!"). After every
merge the agent runs, through the connector's `ask_question`, the
fast-forward-only pull with Replit's git flag:

```
DANGEROUSLY_ALLOW_GIT=1 git fetch origin main; DANGEROUSLY_ALLOW_GIT=1 git merge --ff-only origin/main
```

then verifies the SHA and the clean worktree as above, without asking David
first. A fast-forward that refuses (the Repl holds commits of its own) is
still handled as the next section says, never overwritten.

**A publish leaves an empty commit on the Repl's `main`, and can leave the
dev app stopped.** Measured after David's publish of 2026-11-20 (20:42Z):
the Repl read `## main...origin/main [ahead 1, behind 2]`, the extra commit
being `56b4a22` by *Replit Agent*, "Published your App", with no file changes
(`git show --stat` printed nothing), and the API Server workflow was not
running (`healthz` on port 8080 answered `000`). So the next close-out sync
after any publish finds the Repl ahead. Handle it as any Repl commit
(`claude-core.md`, *This environment's git constraints*): push it to a branch
named after the commit itself (`replit/commit-<short sha>`), **read the push
back** (`git ls-remote origin refs/heads/replit/commit-<short sha>` prints
that same commit), and only then reset the Repl's `main` to `origin/main`
and start the dev workflows again. An empty commit needs no pull request;
one that changes files does. Never fast-forward over it, and never let it
reach GitHub's `main` without a PR. (Until 2026-11-24 the branch was named
by date, `replit/publish-commit-<date>`. The second publish that day could
not be pushed to a name the first already held, and the Repl was reset
anyway. That commit was empty, so nothing was lost, but a real tweak would
have been. PR #1245's build report found it.)

What to check after a publish, and the ways back from a bad one, are
[`deploy-and-rollback.md`](../engineering/deploy-and-rollback.md).

### One-off: the first publish that carries migrations 0253, 0254 and 0255 (the rename)

*Delete this subsection once that publish has happened* (plan
`docs/plans/PLAN_OVERHYPE_RENAME.md`, *Publishing*; Issue #2297). Migration 0253
renames `share_intents.overhype_id` and converts the stored kind everywhere it
is an identity. Migration 0254 renames the tables `memes`, `meme_enlargements`
and `quarantined_memes`, their columns, and the finished item's stored kind.
Migration 0255 rewords the Features screen's labels and nothing else.
Replit applies its own structural change to production before
the app's migrations run, and for a renamed table or column it offers a
drop-and-add or a guessed rename, which here would drop every Overhype, so
**production is migrated first**. One publish may carry
later steps of the same rename; the order is the same.

**The one rule of this publish: a release older than 0253 or 0254 never serves a
database that migration has converted.** The older release looks up holds by the
old kind, so it would show an item that was hidden after a report, and cached
copies of it cannot be recalled; past 0254 it also finds none of its tables. From step 3 on, production therefore **stays paused**
until the release that is serving is confirmed to be the new one, and nothing
resumes it "to get a publish through"
([`deploy-and-rollback.md`](../engineering/deploy-and-rollback.md) offers that
for other faults; it does not apply here).

1. **Claude, before anything else:** read-only, confirm the authorised
   production connection works. If it cannot be confirmed, the publish stays
   blocked.
2. **David pauses the production deployment**: Publishing → the Republish page
   → *Manage your app* → **Pause**. **Claude** confirms it has stopped serving
   before anything is migrated: `/api/healthz` on the production site no longer
   answers from the app.
3. **Claude** runs the release's migrations against production with the
   migration-only command, `pnpm --filter @workspace/db run migrate` (not
   `boot-database.ts`), and reads the log of 0253, 0254 and 0255: every line that
   reports a remainder says `0 left` (0255 names any label it did not know; that stops nothing). Each stops whole, changing nothing, on a kind or
   reference it cannot read.
4. **David publishes.** Replit's comparison should offer no change to
   `share_intents`, `picture_enlargements`, `activity_type`, `overhypes`,
   `overhype_enlargements`, `quarantined_overhypes`, `facts` or `ncmec_reports`.
   If it offers to create, drop or rename any of them, **Cancel** and go to *If the publish does not
   happen*, below.
5. **Read which release is serving** before anything resumes it: the publish
   history shows this publish as the live one and its log shows the new
   release starting. If the deployment still says Paused, David resumes it there,
   and only then.
6. **Claude**, in the same sitting, deploys the Cloudflare worker
   (the Cloudflare production workflow, which David approves) and runs `node scripts/check-cloudflare.mjs`: until
   then `/i/…` and `/o/…` links have no right preview and neither item's pictures
   are edge-cached.
   Then purge Cloudflare's cache of `/o/*`, `/api/overhypes/*` and
   `/api/og/o/*`, because `/o/` was an AI Image's address and is now an
   Overhype's, and of `/m/*`, `/api/memes/*` and `/api/og/m/*`, which no longer
   answer.

**If the publish does not happen** (cancelled, refused because the deployment is
paused, or failed), production stays paused, and which case it is decides:

- **The new release never started** (its log shows no start): Claude runs the
  reverses, newest first, each whole and in one transaction:
  `lib/db/migrations/reverse/0255_feature_labels.sql`, then
  `lib/db/migrations/reverse/0254_overhype_kind.sql`, then
  `lib/db/migrations/reverse/0253_ai_image_kind.sql`. Each gives back the old
  names and kinds and takes its own migration out of the migration
  ledger, so a later attempt applies it again. 0254's refuses, changing
  nothing, if a finished item was made under the new names: that means the new
  release did run, and the next case applies. Then David resumes the old
  release.
- **It started, or that cannot be established**: no reverse and no resume. The
  fault is fixed forward and published.

`unable to verify: whether Replit publishes to a paused deployment; this publish
shows it. If it refuses, the first case above applies, and the order of this
publish is worked out again before the next attempt.`

### One-off: the first publish that carries migration 0192 (list-email choices)

*Delete this subsection once that publish has happened* (plan
`docs/plans/PLAN_PHASE12_EMAIL_AND_LIST.md`, *Cutover*; launch Phase 12,
increment 1). From this release, list email (Fact of the Day) goes only to
members whose choice is on, and every one can be unsubscribed. The release
being replaced ignores those choices, and nothing Replit shows proves its
instances have exited once the new one serves (no instance list or exit
record was found in `replit-platform.md`), so the timed switch-over the plan
allows cannot be evidenced. The plan's other sequence applies, for this
publish only:

1. **David pauses the production deployment** before publishing: Publishing
   → the Republish page → *Manage your app* → **Pause**. Pre-seed it costs
   nothing: no one is using the site.
2. Publish as usual. The new release, on start, retires the Fact of the Day
   mail the old one queued and never attempted, and gives every onboarded
   member their two choice rows, **before** its daily sender and email worker
   start (`prepareListMailAtStart`, `lib/emailChoices.ts`). Its log line
   `[email] list-mail cutover` carries both counts.
3. Read that log line, then confirm the published app answers.

`unable to verify: whether publishing a paused deployment also resumes it;
the Republish page after the publish settles it — if it still reads Paused,
resume it there.`

### One-off: the first publish that carries migration 0142

*Delete this subsection once that publish has happened* (plan
`docs/plans/PLAN_RETIRE_VARIANTS.md`, *The production path*). Migration 0142
deletes every fact linked to another fact, then drops the link column. Publish
applies Replit's structural change (dropping the column) before the app's
migrations run, so a linked fact still in production at that moment would
survive as an ordinary fact. Production held none on 2026-11-15; the old code
can create one until this publish. So, for this publish only:

1. Let any admin request already in flight on production's Moderation or Facts
   screens finish, then stay off those screens until the new release has
   booted.
2. Before approving Replit's generated migration, a read-only count on
   production: `SELECT count(*) FROM facts WHERE parent_id IS NOT NULL`. Zero:
   approve and publish.
3. Not zero: **Cancel** the publish. While the column still exists, run the
   release's pending migrations against production with the migration-only
   command, `pnpm --filter @workspace/db run migrate`, pointed at the
   authorised production connection (not `boot-database.ts`, whose boot-time
   updates do more than migrate). Check the deletion counts 0142 logs and that
   the column is gone, then publish again. If production cannot be reached
   that way, the publish stays blocked and Replit's migration is not approved.

*(Source, and a live lesson in how to ask: an initial `ask_question` pass
against the Overhype.me Repl (2026-08-11) reported an opt-in "two-way
auto-sync" toggle that does not actually exist — Replit Agent's own account
of Replit's behavior was wrong. A follow-up diagnostic, explicitly
instructed not to touch any code and to `git fetch`/inspect the Git pane,
corrected it: no auto-sync toggle is visible, only explicit Pull/Push/Sync
Changes controls, so manual sync is mandatory, not merely the safe default
when auto-sync is off.*

***The two passes differ in the shape of the question, and that — not the
tool — is what decides how far an answer can be trusted** (clarified
2026-08-14). The failing pass asked how a feature works and got an answer
composed from the agent's understanding: fluent, specific, and false. The
correcting pass named the commands to run and asked for their output, and
came back grounded in what actually executed. A `ask_question` answer that
quotes the command it ran and that command's raw output (`git rev-parse
HEAD` → the SHA, `git status` → the literal text) is deterministic
evidence and can be recorded as fact; an answer describing how something
behaves is a working assumption until corroborated — against Replit's own
product docs, if it needs to be authoritative. This distinction is why
`ask_question` is the connector's read channel for live state rather than
something to route around: the mutating call
(`update_app_using_prompt`) never returns answer text at all.)*

## The dev app can be stopped, and boots in about 30 seconds

The Repl's dev workflows (the API server and the web front end) are not
always running: measured 2026-11-06, two days into a UAT run, the connector
reported them stopped and the API server unreachable on port 8080 (`curl`
exit 7). So before handing David anything to click, ask the connector,
read-only, for **both** workflows' state: the API's `/api/healthz` code and
whether the web front end answers on its own port (the two are separate
workflows, and healthz speaks for the API alone). If either is down, ask
it (scoped: start the existing workflows, change nothing) to start them.
**It boots in about 30 seconds** (David, 2026-11-06): check both again
then, not minutes later, and if either is still down, find out why before
asking him to test.

**A restart of the workflows can leave the web app refusing to start**
(close-out of PR #2072, 2026-12-22; Issue #2082). The site answers `502`
while the API is running, and the Web app workflow's log says `another
supervisor for this label is already holding
/tmp/dev-supervisor-overhype-me.lock`: the previous `dev-supervisor.sh` and
its Vite child survived the restart and still hold the lock. So after a
close-out sync that restarted the workflows, load a page and
`/api/healthz` before handing David anything. What cleared it: asking the
connector to find that orphaned supervisor and its Vite child, stop only
those two, and restart the Web app workflow; the site answered `200` about
two minutes later.

### It shuts itself down within minutes of idleness, so it misses webhooks

**The dev app stops itself very aggressively** (David, 2026-12-02): unless
someone is loading its pages every few minutes, it turns off. Anything
that reaches it asynchronously, such as Stripe's webhooks, an external
callback, or a provider's retry an hour later, is likely to find it
off. At the moment of the miss the app records nothing: no `received`
audit row and no log line, since the request never reached it. Stripe
records a bodyless **`502`** for the delivery and retries on its own
schedule.

Measured on #1456: a test-mode refund made at 17:34:39 UTC got `502 ERR`
with an empty body on all eight deliveries (four events, the first
attempt and the retry 14 seconds later), and the app wrote no audit row.
The purchase's deliveries earlier that day, made while David was on the
page, got `200 OK`. With the app confirmed up (its `/api/healthz` answered
`200` every minute from 17:58 UTC), Stripe's next automatic retry, about
an hour after the refund, delivered all four (`pending_webhooks` went from
`1` to `0`), and another refund made at 18:30 UTC was delivered first time.

So:

- **First, one outside request to the webhook route tells the cases
  apart**: `curl -X POST <dev site>/api/stripe/webhook -H
  'content-type: application/json' -d '{}'`. The app's own `400
  Missing stripe-signature` means the address is open and the app is up;
  a `307` to Replit's sign-in means the Private preview switch is on
  (*Replit's Private preview switch*, below), which no amount of waking
  the app fixes; a bodyless `502`, a `404` or no answer means the app is
  down.
- **The four answers, measured 2026-12-17** (Operations watch, Phase 1,
  which reads them every hour from production): awake, `400` with the
  app's JSON body (and `/api/healthz` `200`); stopped, a bodyless `502` for
  about the first 11 minutes, then a `404` page "This project isn't
  available right now" carrying an **Open in Replit** link; a wrong or
  nonexistent dev address, the same `404` page but with **Go to Replit**,
  which is what tells a sleeping Repl from a wrong address; the Private
  preview switch on, the `307` above. The link sits about 12 KB into the
  page. Should Replit reword that page, the hourly knock reads it as "could
  not check" and rings: noise, never silence
  (`artifacts/api-server/src/lib/deliveryChecks/probe.ts`, `classifyProbe`).
- **A bodyless `502` is consistent with the app being off, and is not by
  itself the diagnosis.** The webhook route's own failures answer `400`
  with a body (`artifacts/api-server/src/app.ts`), so a bodyless `502`
  means nothing was listening. The app was asleep, restarting, or had
  failed to start: start-up deliberately exits before binding its port
  when the Stripe credentials are confirmed to belong to the wrong account
  (`artifacts/api-server/src/index.ts`). The next check is the existing
  one above (both workflows' state and `/api/healthz`, then the log) to
  find which. Only a delivery that keeps failing while the app is up and
  the address is open is a product bug.
- **A missed delivery is visible, and recoverable, afterwards.** The admin
  Billing page's **Missed Stripe events** list shows events Stripe holds
  that the app never processed, with a Replay button that runs the same
  processing a delivery gets. That is the quick way to rescue a dev test
  step, with no hour's wait and no publish. A replay proves the app's
  handling of the event, not its delivery. The mechanism is
  [`membership-entitlements.md`](membership-entitlements.md), *A missed
  event is replayed, never marked*.
- **Stripe's delivery record is in its dashboard only.** The endpoint's
  *Event deliveries* panel (Workbench → Webhooks) shows each attempt's
  status and response. It is not in Stripe's public API, so the Stripe
  connector cannot read it; `pending_webhooks` on an event says only
  whether a delivery is still outstanding.
- **A ping from a Claude session does not keep the app awake.**
  Measured 2026-12-17 (Issue #1961), with nobody else on the app: a
  request to `/api/healthz` through the dev address every minute got `200`
  for about ten minutes after the API was started, then `404` from the
  public address (00:03 UTC on), while the workspace's own
  `localhost:8080` answered nothing. A ping run is no way to hold the app
  up across a Stripe retry; replay the missed event instead.
- **Testing webhook-dependent steps on the published deployment** is
  David's stated view (2026-12-02: "This seems like something we should
  be testing against the production environment which is much more
  stable"); the default for UAT steps is not yet changed. It is steadier
  because it wakes on a request where the dev app does not: Autoscale
  scales to zero after 15 idle minutes and cold-starts on the next request
  ([`replit-platform.md`](replit-platform.md), *Deployment types*), and
  whether a Stripe delivery arriving while it is asleep is answered first
  time is unmeasured. Reaching it means a publish, which is David's every
  time (`claude-core.md`, *Connectors*, Replit); its test mode pays into
  the Production Sandbox, not real money (`membership-entitlements.md`,
  the per-environment Stripe accounts).

## The dev site's address, and the Repl's id

**The dev site's address lives in [`dev-site.md`](dev-site.md)**, its one
home, with how every page address is built from it and how a link is checked
before it goes to David; `CLAUDE.md` loads it at session start. The Replit connector's `replId` for this Repl is
`1f4dceef-1d85-4176-b8e7-de6afe117cc4`, with the title "Overhype.me" (read
from the connector's `list_apps` with the query "overhype", 2026-12-04, during
PR #1584's close-out; `resolve_app_by_name` with "Overhypeme" returned
`found: false` in the same session, so the title has the dot). The `replId` is
also the address's first part. Neither is ever guessed: that session first
handed David `https://overhype.me.replit.dev/profile`, a composed address that
is not the dev site, and David corrected it, noting the same had happened in
other sessions. If he reports a different address, it is replaced in
`dev-site.md` and nowhere else.

## The dev preview address is public, so its admin shortcut needs a key

### Replit's Private preview switch makes it private, and it came on once without David

The Repl's **Developer → Networking → Private preview** switch, when on,
answers every outside request, Stripe's webhook POST included, with a
`307` to `replit.com/silent-auth?privateDevDomain=true…`. Stripe does not
follow redirects, so no delivery lands, and the app records nothing.
Everything below about the address answering the open internet assumes
the switch is **off**, which is David's decision (Q21: 1, below).

It came on without David between 2026-12-15 19:38 UTC (the last Stripe
event delivered) and 2026-12-16 06:38 UTC (the first left pending, read
from `pending_webhooks` while the outage was still on), and
was found on 2026-12-16 when a subscription's price never reached the
card (Issue #1961). Who or what turned it on is unverified: Replit's
development-URL docs say development URLs are "private by default and
require authentication" (read 2026-12-16), and no Replit changelog entry announcing a
change was found. David switched it off on 2026-12-16 at about 23:45 UTC,
and Stripe's next retry delivered.

So, when a Stripe delivery to dev goes missing, the outside request in
*It shuts itself down within minutes of idleness*, above, is the first
check, and a `307` means the switch is on; turning it off is David's, in
the Repl's Networking tab. To bound when deliveries stopped, Stripe's
`pending_webhooks` on the Development Sandbox's events (the Stripe
connector can read them) is a clue only while the outage lasts: an event
sent while the app was merely asleep is pending too, and a retry that
succeeds returns the count to `0`, erasing the evidence. The endpoint's
*Event deliveries* panel in Stripe's dashboard keeps each attempt's status
after recovery, and is what establishes the window.


The workspace preview address (`*.replit.dev`) answers the open internet
while the dev app runs (measured 2026-11-18: from outside, the dev page and
`/api/healthz` both answered 200, and an unauthenticated
`POST /api/auth/dev-admin-login` minted an administrator session). So the dev
admin shortcut, and only it, refuses a request through that address without
the **`DEV_PREVIEW_KEY`** secret (Repl Secrets pane), sent by header or
cookie. The check is on the shortcut's own handler (`routes/localAuth.ts`,
`previewKeyAdmits` in `middlewares/devPreviewGate.ts`), so every spelling
Express routes there is covered; the middleware only serves the unlock call. Every
other dev address, Stripe's test webhook and sign-up included, answers as it
always did (David, Q21: 1, 2026-11-19, narrowing PR #1060's whole-API gate,
which got in the way of testing). David unlocks a browser once by opening the
preview with `?devPreviewKey=<key>`: the page stores the key, strips it from
the address before monitoring starts, sends it as a header on API calls, and
asks the gate for its cookie with a keyed POST; the triple-tap admin login
then works, in a tab or in the embedded pane. The key never travels in an API
address. With no key set, the shortcut is refused through the preview.
Direct local requests (`curl localhost:8080`, the Repl agent's checks) are
never gated, and the published deployment never is.

Because the address is public, each dev server hands out only the files its
app loads (`server.fs` in the two `vite.config.ts` files), never the rest of
the workspace. A new workspace library the web app imports is added to that
list. `artifacts/overhype-me/build/devServerFiles.test.ts` holds it.

## Secrets: what is only this Repl's

The four secrets traps measured here on 2026-11-24, during Issue #1220 (the
Stripe sandbox split), are fleet-wide and live in
[`replit-platform.md`](replit-platform.md), *Secrets and environment*. What
stays here is this Repl's own:

- **`STRIPE_ACCOUNT_ID_TEST` is a Configuration with separate testing and
  published values**, from `.replit`'s `[userenv.*]` blocks — the second of
  the two Configuration kinds that file describes.
- **No Account Secret is linked into this Repl** since 2026-12-13 (Issue #1228,
  David's Q2: 1). Every value is a Project Secret or a `.replit`
  Configuration, and a new one is added as a Project Secret, never linked.
  The move added each Project Secret *before* unlinking its 🔗 twin, so the
  app never ran without the key. The five linked secrets no code read
  (`HCAPTCHA_SECRET`, `VITE_HCAPTCHA_SITE_KEY`, `PEXELS_API_KEY`,
  `SENDGRID_API_KEY`, `SENDGRID_FROM_EMAIL`) were unlinked and not
  re-created, and the deleted `ADMIN_API_KEY` went too.
- **What the move left on the Republish page** (read from David's screenshots,
  2026-12-13). Each row in *Production app secrets* carries an icon:
  - 🔗: follows the workspace.
  - 🌐: deployment-only.
  - Orange dashed: unsynced, with a production value of its own, like the
    `STRIPE_*_TEST` rows.

  Unlinking left a 🌐 copy of each dead secret in production, removed there
  by hand. **A Project Secret named like a `.replit` Configuration makes
  Replit Agent delete the Configuration** in a commit of its own:
  `STRIPE_ACCOUNT_ID_LIVE` was such a Configuration, not a linked secret, and
  production listed it "missing from this environment" until **Add secret**
  on that page. The Agent's commit reached `main` by PR #1854.

## Dev and production are two separate databases

**`heliumdb`** (on the `helium` host) is the **development** database — the
one wired into the Repl's local Claude Code settings (above). **Production
is a separate database, `neondb`, hosted on Neon** — a different provider
entirely, not just a different name on the same Postgres server.

Test tooling does not tell them apart by name. It refuses any database that
does not carry the test-database marker (`overhype.test_database = 'yes'`,
stored on the database itself), and neither `heliumdb` nor `neondb` ever
carries it. The Repl's `heliumdb_test` was marked once, through the
connector, after #635 merged (2026-10-10), and verified:
`heliumdb_test|{overhype.test_database=yes}`. See
[`TESTING.md`](../tests/TESTING.md#production-guard-safety-critical).

## Production's `DATABASE_URL` is Replit's, and the app uses it

Replit supplies production's `DATABASE_URL` (and the `PG*` variables) for its managed
database, as the owner, `neondb_owner`, and **ignores an override** set under Publishing →
Production app secrets (measured twice on 2026-11-26, #1306). The app connects with that
login in every environment, as the platform expects (Launch Phase 15, 5c). Replit's publish
applies its schema diff as the same login, so a publish that adds a table needs no manual
step. A separate application login was tried (5b, `APP_DATABASE_URL` / `overhype_app`) and
rolled back on 2026-11-27, after the first table-adding publish crash-looped; nothing reads
`APP_DATABASE_URL` any more. Why: [`decisions.md`](./decisions.md), 2026-11-27.

## The one thing that IS ours: a periodic retrospective read

Nothing gates Replit's push, so the only enforcement point is after the
fact — a code review David asks for, not a check anything blocks on. The sweep
reads commits authored `Replit Agent` (by name, across every identity it
commits under) on `main`:

- **Skim** a change that is genuinely display-only — copy, layout, or a value
  that was already in the data. Seconds each, no deep read needed.
- **Actually read** anything that changes behavior, **whatever file it lives
  in**: data, logic, migrations, schema, auth, payments, or the
  visual/enrichment pipelines. A UI file is not evidence of a display-only
  change — the Visual Overrides regression (#582) was behavior inside the UI
  layer, so a rule that skims "anything UI" would skim precisely the tweak this
  sweep exists to catch. Match the fast lane's own boundary: display vs.
  behavior, never file location.
- Anything real found goes through the normal channel — a `/bugfix` PR, or a
  flagged item for David — never a unilateral revert of Replit's work.

**It runs at two cadences** (David, 2026-08-28), and neither asks anything of
David at the moment he makes a tweak. *Opportunistically*: any session that
touches `main` — which every session does on its first fetch — runs one bounded
`git log --author="Replit Agent"` there and reads what it names. **The command
is the mechanism, not the noticing**: `fetch` and `checkout` print nothing about
authorship, so without an explicit author log, "a session that touches `main`
finds one" names no real moment. Exact command and its bound: CLAUDE.md's *This
environment's git constraints*. *Weekly*: the `/maintenance` pass (see
[`.claude/skills/maintenance/SKILL.md`](../../.claude/skills/maintenance/SKILL.md))
runs the same sweep as the **backstop**.

**What the two cadences do and don't guarantee.** The opportunistic sweep needs
nothing from David and covers any week we are working at all. The weekly
backstop is **David-invoked** — `/maintenance` is a ritual he runs, and the
check-in contract rules out scheduling it, since a weekly heartbeat is exactly
what that contract forbids. So the honest guarantee is: a Replit commit is read
the next time any session starts work, and a week with **no** session and **no**
`/maintenance` leaves it unread until one of the two happens. That is acceptable
because the lane is display-only by construction; it would not be acceptable as
the safety net for behavior changes, which is one more reason those never enter
the lane.

**There is deliberately no sweep ledger, and re-sweeping is the accepted
cost.** A record of "which commits were already swept" is a cache of state the
git log already holds, and this repo has been burned by exactly that shape
before — the review-loop round tally was stored, drifted within one evening,
and was deleted (history: `decisions.md`, 2026-08-19; the round budget it
served is retired too). Reading
a one-line display diff twice costs seconds; a ledger that goes stale costs a
missed commit. Where a sweep finds something real, the resulting `/bugfix` PR
is itself the durable record.

This is a retrospective safety net, not a gate: it never blocks or delays
Replit's own work, and it does not replace Replit's own internal CI or its
ability to repair what it finds live.
