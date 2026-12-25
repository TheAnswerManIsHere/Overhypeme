# Admin Console

> A map of the admin console: every page, what it's for, and where the
> real depth already lives. **This is a tour, not a deep dive** — fact
> moderation is [`moderation-workflow.md`](./moderation-workflow.md) /
> [`2-content-lifecycle.md`](../manual/2-content-lifecycle.md); comment
> moderation, ratings, and hearts are
> [`community-and-engagement.md`](./community-and-engagement.md); admin
> role grants, suspension, and account deletion (the engine, the admin
> removal and the deletion panel) are
> [`accounts-and-auth.md`](./accounts-and-auth.md#account-lifecycle-suspension-and-deletion); the entitlement model
> is [`membership-entitlements.md`](./membership-entitlements.md);
> enrichment/taxonomy admin review is
> [`taxonomy-and-enrichment.md`](./taxonomy-and-enrichment.md). This spec
> only covers what those don't: the rest of the console, and how access
> to it works at the UI level. Primary code:
> `artifacts/overhype-me/src/pages/admin/*`,
> `artifacts/overhype-me/src/components/admin/AdminLayout.tsx`.

## Page inventory

Mounted routes, from `App.tsx` and `AdminLayout.tsx`'s `NAV_GROUPS` (grouped Review, People, Money, System, Reference since launch Phase 13, increment 1) (the Affiliate screen went with merch in launch Phase 4; ledger [`docs/retired/README.md`](../retired/README.md)):

| Route | File | What it's for |
| --- | --- | --- |
| `/admin` | `index.tsx`, `dashboardModel.ts` | Dashboard, the operations home (launch Phase 13, increment 1; plan `PLAN_PHASE13_ADMIN_CONSOLE.md`): the status strip, "Needs you" in David's order, the moderation pipeline by stage (each stage links to the queue narrowed with `?stage=`), the eight weekly numbers in UTC days, and spending today. Served by `GET /admin/dashboard` and `GET /admin/dashboard/numbers` (`artifacts/api-server/src/routes/adminDashboard.ts`, `artifacts/api-server/src/lib/adminDashboard.ts`). The Sentry diagnostics moved to Operations. |
| `/admin/facts` | `facts.tsx` | Broad fact browse/search/edit/deactivate, the read-only AI taxonomy with Re-run, and a Utilities tab holding the gag fold — see below. |
| `/admin/users` | `users.tsx` | User browse/search + everything not already covered in `accounts-and-auth.md` — see below. |
| `/admin/invites` | `invites.tsx`, `invitesModel.ts` | Seed invites (launch Phase 13, increment 4): send one emailed, single-use invite per person, each with a first name, last name and email (#1600): three fields for one person, or a pasted list of up to 50 people, one per line as `First, Last, email` or tab-separated from a spreadsheet, parsed in the browser by `parseInviteeList` (`lib/api-zod/src/inviteeList.ts`) and sent as structured `people`; a line that doesn't parse is shown before sending and stays in the box, as does a person not sent for a fixable reason; each person has their own outcome in words (sent, already a member, already invited, invalid address, invalid name with the rule's words, blocked address); a Name column beside the address (a dash where an invite never had one, "(deleted)" once retention cleared it); every invite's state in words with its sent, opened and joined dates and the address it joined as; resend (a new link, a new 30 days; an invite sent before names asks for them first) and revoke. Served by `artifacts/api-server/src/routes/seedInvites.ts`; the consume at sign-up is in [`accounts-and-auth.md`](./accounts-and-auth.md#seed-invites-consumed-at-account-creation). The dashboard's temporary Seed tile (`components/admin/SeedInvitesTile.tsx`) shows sent, joined, not yet opened and joined-and-submitted, and goes after launch with its one line in `index.tsx`. |
| `/admin/billing` | `billing.tsx` | Stripe config/plan summary, live-mode toggle, test-event trigger, price-sync status; the Missed Stripe events list and the Check against Stripe panel ([`membership-entitlements.md`](./membership-entitlements.md#the-daily-check-against-stripe)). |
| `/admin/refunds-disputes` | `refundsDisputes.tsx` | Refund/dispute event log plus a manual grace-sweep trigger. |
| `/admin/moderation` | `moderation.tsx` | Fact review queue (covered elsewhere) **plus** an embedded comment-review panel — see *Dead and misleading surfaces*. |
| `/admin/eval` | `evalDashboard.tsx` | Eval: two tabs, Evaluate Models and Evaluate Prompts, each a wizard (facts, engines or wordings, photo types, looks, description, one Generate Images) and a list of evaluations to judge blind, finish and read (plan `PLAN_EVAL_PAGE.md`). |
| `/admin/ai` | `aiSettings.tsx` | AI Settings, read-only: each AI step's model, its parameters as sent ("not sent" where the model takes none) and every system prompt, all from code ([decisions.md](./decisions.md#2026-11-14--the-stored-ai-settings-and-the-engines-table-are-deleted-a-read-only-page-shows-the-values)). No controls. |
| `/admin/config` | — | A redirect to Billing: the Configuration page is removed ([decisions.md](./decisions.md#2026-12-07--the-configuration-page-is-removed-the-payment-checks-brake-moves-to-billing-the-other-levers-into-code-issue-1707-q1-1), Issue #1707). |
| `/admin/features` | `features.tsx` | The tier × feature-flag permission matrix, read-only: the grid is code (`ENTITLEMENT_GRID`, `featureAccess.ts`) and the old edit route refuses every write (launch Phase 13, increment 6) — see *Config surfaces*. |
| `/admin/email-queue` | `emailQueue.tsx` | Outbound transactional-email outbox: pending/failed rows, retry, requeue. |
| `/admin/queue-health` | `queueHealth.tsx` | Background job-queue infra dashboard: per-queue/lane status counts, oldest-pending age, per-item drill-in. |
| `/admin/help`, `/admin/help/:chapter` | `help.tsx` | The [Overhype.me Manual](../manual/README.md), rendered in-console — see *The in-app Manual* below. A `NAV_ITEMS` entry ("Help"), and also reached from the `?` control on each screen. |

`/admin/comments` is routed to a redirect component
(`AdminModerationRedirect`) that lands on Moderation. (`/admin/ai` redirected
to Config until 2026-11-14 and is now the AI Settings page.) The orphaned
`comments.tsx` and `ai.tsx` files those addresses once served were deleted in launch Phase 4, removal 7 (ledger [`docs/retired/README.md`](../retired/README.md); tag
`pre-cut/dead-surfaces`).

## The in-app Manual (`/admin/help`)

`docs/manual/` is the single source of truth and is only ever **read**. The
console serves a **committed generated artifact** built from it at
`artifacts/overhype-me/src/generated/help/` — the `generate:field-docs` shape
with the direction inverted (source in `docs/`, artifact in code), which is why
its freshness gate lives where it does. See
[`decisions.md`](./decisions.md) for that decision and its rationale; the short
version is that `scripts/classify-ci-paths.mjs` classifies `docs/manual/**` as
inert, so a check in the frontend suite could never fire on a chapter-only PR.
The other way out of that bind — making the path non-inert, as
`docs/ADMIN_FIELD_REFERENCE.md` does — wasn't available here, because this gate
is a script rather than a vitest assertion. The decision entry has the full
comparison.

| Piece | File |
| --- | --- |
| Generator (+ `--check` mode, the CI gate) | `artifacts/overhype-me/scripts/generate-help-content.ts` |
| Route + search UI + navigation | `artifacts/overhype-me/src/pages/admin/help.tsx` |
| Screen → chapter/anchor map for the `?` control | `artifacts/overhype-me/src/components/admin/helpMap.ts` |
| Link validation shared by both consumer call sites | `artifacts/overhype-me/src/components/admin/helpLinkGuard.ts` |
| Fragment scrolling | `artifacts/overhype-me/src/components/admin/useFragmentScroll.ts` |

**Generation fails rather than emitting a plausible-but-wrong artifact** — on
disk/table disagreement, chapter-number disagreement across any of the four
representations, an unclassifiable link, a `#fragment` that doesn't resolve in
its *rendered destination*, markdown outside the declared vocabulary, or
anything executable in the output. What that means for chapter authors is in
[`docs/manual/README.md`](../manual/README.md); this is the machinery side.

**Four things that will bite you if you touch this code:**

1. **Document order is not top-level order.** `unist-util-visit` walks headings
   at every depth; iterating `tree.children` walks only the top level. Pairing
   the two by index desynchronises on the first heading nested in a blockquote
   or list, and every later section silently attributes to the wrong anchor.
   Pair by **source position** (`position.offset`), not by counter. The chapter
   title comes from the validated top-level `H1` for the same reason —
   `sections[0]` is whatever the visitor reached first.
2. **Validate the representation that renders.** Anything checked with a
   raw-source regex can be satisfied by a decoy inside a fenced code block. Read
   the parsed node — and bind it to the right one: *"the table under
   `## Contents`"*, not "the largest table"; *"the last `**Next:**` paragraph in
   the closing nodes"*, not "the first paragraph starting with Next".
3. **The bundle boundary is an import-graph property**, asserted in
   `helpBundleBoundary.test.ts` across the app entry, `AdminLayout`, and every
   non-help admin route. ~160 KB of prose landing in a shared chunk is
   invisible to every other check — nothing fails, admin pages just get heavier.
   This is why `helpMap.ts` holds string literals and imports nothing generated.
4. **Navigation is consolidated behind one function** and held there by an AST
   check (`helpNavigationGuard.test.ts`). wouter neither re-renders on a
   hash-only change nor emits a native `hashchange`, so a second navigation path
   fails *silently* — the address bar updates and the page doesn't move.

**No backend surface**: no API route, no table, no server render path. And no
confidentiality claim over the prose — see the decision on why client-side
routing is not a confidentiality boundary.

## Admin access at the UI level

No separate admin login — admins sign in through the normal auth flow
(mechanics in [`accounts-and-auth.md`](./accounts-and-auth.md)).
`AdminLayout` itself gates on the frontend `role`, showing an
"Access Denied" panel with first-time-setup guidance (an existing admin
ticks the account under Admin → Users) otherwise. Nav is a persistent collapsible sidebar
(collapse state in `localStorage`) plus a separate mobile drawer, grouped
under headings. Moderation (pending reviews plus held comments), Safety,
Refunds & Disputes and Email Queue carry counts, all from the dashboard's
one read (`GET /admin/dashboard`, its `menu` field), so the menu and the
dashboard cannot disagree. Header has a "View Site" link back to the
public app and sign-out. An admin who is in "view as user" mode is not
denied: `AdminLayout` shows "Viewing as a user" with a **Resume admin**
button (`resumeAdmin()`), the way back out of the mode from any admin
address. Turning the mode on, and what it changes, is the
`isAdmin`/impersonation mechanic in `accounts-and-auth.md`.

## Config surfaces

One page, and the address of a removed one:

- **`/admin/config`** — removed 2026-12-07 (Issue #1707,
  [decisions.md](./decisions.md#2026-12-07--the-configuration-page-is-removed-the-payment-checks-brake-moves-to-billing-the-other-levers-into-code-issue-1707-q1-1));
  the address now opens Billing. Its one remaining lever, the payment check's
  removal brake, is set on Billing under the check it governs; the upload caps
  and the AI spend allowed per credit are code (`CODE_SETTINGS`). AI settings
  were already code, shown read-only on `/admin/ai` (decisions.md, 2026-11-14).
- **`/admin/features`** — the tier × feature-flag matrix
  (`unregistered/registered/legendary/admin` × feature keys), read by
  `artifacts/api-server/src/lib/featureAccess.ts`, whose `ENTITLEMENT_GRID` is
  the grid itself, in code; the page shows it and nothing writes it.

  **The Admin column is live.** It used to be decorative: the grid is keyed by
  tier, an admin's stored tier is `registered`, and no code path ever passed
  `'admin'` — so those rows were unreachable by construction and every
  admin exemption was hand-written in application code instead. Resolution is
  now a union (`features(tier) ∪ features('admin')`), so toggling an Admin cell
  changes what admins can do with no deploy. The column header states that
  admin values *add to*, never replace, the user's own tier: an admin whose tier
  already grants a feature sees no change from switching Admin off, which is the
  union working correctly rather than a bug.

  **A toggle takes effect within the resolver's cache TTL (60s), per process.**
  The writing process busts its own cache immediately; others converge within
  the window. Open clients poll `GET /entitlements/version` and re-fetch when
  either the grid revision or their own principal fingerprint moves.

  **Every cell change is audited** — actor, tier, feature, before/after,
  timestamp — in `tier_feature_permission_audit`, with the prior value read
  under a row lock so two concurrent edits record two honest transitions rather
  than both reporting the same stale "before". A rejected write produces no
  audit row and no revision bump.

  These invariants hold because `featureAccess.ts` is the only writer — a
  convention, not a boundary. Plan 1b, which would have made the write side
  database-enforced (PR #422), is retired: Launch Phase 13's *Settings into
  code* moves the grid itself into code, leaving no runtime writer to guard
  ([2026-11-30 `decisions.md` entry](./decisions.md#2026-11-30--plan-1b-the-permission-grids-database-write-boundary-is-retired-launch-phase-13-moves-the-grid-into-code-issue-405)).

**NCMEC filing settings live on the Safety screen**, not a settings card:
the settings route refuses the NCMEC keys and names Safety as their owner
(`routes/admin.ts:1479-1481`), Safety sets the filing switches
(`routes/adminSafety.ts:191`), and a report is filed by the automated worker
or by hand from Safety (`lib/moderation/ncmec.ts:1-7`).

**Every routed admin screen, with what puts it in launch scope**, is
[`launch-route-scope.md`](./launch-route-scope.md); this page describes the
screens, that one accounts for them.

## User management (beyond accounts-and-auth.md)

[`accounts-and-auth.md`](./accounts-and-auth.md#account-lifecycle-suspension-and-deletion)
covers suspension, the admin removal and the deletion panel (the soft delete
and reinstatement are retired), and role grants. `/admin/users` is the
support desk (PLAN_ADMIN_USERS_SUPPORT.md): three tabs — **Find a member**
(a search box that lists nobody until something is typed, matching name,
email, pending email, @handle, member id or Stripe customer id, 25 at a time
with Show more), **Account deletions** (the deletion panel, its tab counting
the requests in progress) and **Administrators** (their notification
switches). A result opens the **member sheet**, a tabbed modal built to the
fact sheet's pattern: Overview (who, and each problem flag linking to the
tab that owns it), Billing (membership with the lifetime grant and revoke,
subscription, Stripe customer, the test-purchase switch, AI spend and the
monthly limit override), Credits, Account (display, first and last names,
email and a pending change of it, pronouns, admin access, handle and its
history, profile picture and its takedown, date-of-birth correction, Terms,
Privacy and photo confirmations, the email answer at set-up, the invite that
brought them), Sign-in (password set or not, last password sign-in —
`users.last_password_sign_in_at`, migration 0219, "not recorded" before it —
Google and Apple connections, live sign-ins by when, how and expiry and never
a credential, manual verification, a verification or password-reset email
queued through the member flows' own senders in `artifacts/api-server/src/lib/accountEmails.ts`, sign
out everywhere, and clearing the per-address sign-in throttle defined once in
`artifacts/api-server/src/lib/signInThrottle.ts`), Email and support (each list's choice, switched off
and never on by an admin under the `admin` source, its history, address
blocks shown and not lifted, contact requests by the account and from its
address signed out), Content and safety (their pictures, uploads and Overhypes,
read-only, newest first; picture attempts in progress or failed with what
happened to the credit, linking to the trace page by `?q=`; counts of
submissions, facts, comments, reactions, shares and Someone Else
permissions; reports about their content — `target_snapshot->>'ownerId'` —
and by them, copyright strikes, quarantine records and child-safety cases,
each linking to its page, the Safety page by `?case=<id>`; Someone Else,
suspension and the permanent delete) and History (every admin change to the
member, newest first, merged from `admin_actions` and the domain histories
that name the actor: membership grants, credit adjustments, handle
replacements). **The picture boundary is server-side and decided once**
(`artifacts/api-server/src/lib/adminMemberContent.ts`, `itemStateSql`): an
item gets an image address only while its state is live, and the address is
the admin route `GET /admin/users/:id/content/image`, which re-reads the
same state before serving and refuses any file child safety governs; a
quarantined, child-safety-held, preserved, restricted, rejected, deleted or
friend item is a line in words, never a picture, and no object's own access
is loosened. Report and copyright audit entries name the content's owner
(`contentOwnerSql` in `artifacts/api-server/src/lib/reports/common.ts`: the item's owner now, else the
owner the report recorded, only while that account exists), so they reach
History; the purge scrub keeps such an entry's report id. Every list in
the sheet pages with Show more and a total (`GET
/admin/users/:id/lists/:list`). `?search=`, `?member=<id>` and `&tab=`
address it.
Switches save the moment they move and return to the stored position on a
refusal; a typed form's Save is enabled only while it differs from what is
stored; leaving with an unsaved typed change asks first. Every admin
response about a member goes through one projection (`adminMemberView`),
which never carries a password hash, the set-up draft or a session, and
each admin change to a member writes one `admin_actions` row naming the
member (`subject_member_id`, migration 0214), scrubbed of the member at
purge. Admins create no accounts and set no passwords: Add User and
`POST /admin/users/set-password` are retired.

## Content management (beyond fact/comment moderation)

**Facts:** `/admin/facts` is the broader "all facts" surface — search, an
active/inactive/both filter, and a per-fact edit panel: counts, deactivate,
the wording shown read-only (a fact's wording never changes once accepted at
triage — a wrong one is replaced by deactivating the fact and submitting the
corrected wording as a new fact, `moderation-workflow.md`, *The wording locks
at triage*; past wording edits stay listed read-only), the fact's gags
read-only, and its stored AI taxonomy read-only with "Re-run" (plan
`PLAN_FACT_LIFECYCLE_REBUILD.md`, 2A: the override editor, the override
filters and the version panel are gone). A separate Utilities tab holds the
gag fold (Issue #982) until its live run is done; the imports and the
taxonomy backfill are gone. Phase 3 of that plan replaces this page with the
fact sheet.

**Overhypes:** **there is no dedicated "all Overhypes" browse/edit admin page.**
The only Overhype-facing admin surfaces are the Gags panel (a fact's one to three
gags, each with its required male example and optional female and pet ones
([decision](./decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346)), editor and test renders; on the moderation
review's Gags and Test Renders steps, and read-only in the Facts editor's
"Gags and AI taxonomy" section; plan
`docs/plans/PLAN_THREE_GAGS.md` and `PLAN_GAG_EXAMPLES.md`, covered in
[`visual-pipeline.md`](./visual-pipeline.md)) and the legal/safety quarantine path, which currently has no
purpose-built UI of its own — access is config-only, through the generic
`admin_config` editor above.

## The dashboard's sources

Every "Needs you" row reads the function its own screen uses, and each
section reports `unavailable` on its own rather than reading as zero:
child-safety cases (`safetySummary`), disputes (every open candidate in
the current Stripe mode, read from Stripe in groups of 25 for its status and
evidence deadline, a pack payment's disputes followed through every page,
cached ten minutes; our records, labelled, when any read fails), the pipeline
(`pending_reviews` by stage), renders awaiting approval and ready-to-publish
(`buildFactGagsView` per fact: the newest finished, current render of a
picture that is not already the pick, and the draft set's `draftReady`),
stuck facts (a failed reading, failed gag ideas, or a failed fill), held
comments and failed emails. Renders, ready-to-publish and stuck are counted
over the oldest 200 reviews at their stages; past that the count is shown as
"at least", a zero as "partly checked", and "Nothing needs you" is withheld.
The two report rows — urgent (a report involving a minor, or an intimate
picture of the reporter) second, the rest after the stuck facts — read
`openReportCounts` (`artifacts/api-server/src/lib/reports/counts.ts`), the
same reading as the Reports menu count. The triage row carries no AI
suggestion: that was removed on 2026-12-05
([`moderation-workflow.md`](./moderation-workflow.md#no-ai-suggestion-at-triage)).
"New members" counts people who signed themselves up
(`users.registered_under_onboarding`), not accounts an admin added. The
payments row reads the daily check against Stripe (`readStripeCheckDashboard`,
`artifacts/api-server/src/lib/stripeCheck/panel.ts`): items waiting on David and the week's automatic
repairs ([`membership-entitlements.md`](./membership-entitlements.md#the-daily-check-against-stripe)). The money number is revenue minus AI spend
(`ai.topLineUsd`), never the Costs report's whole-ledger `netUsd`.

**Friend-link opens** are counted per UTC day in `share_link_open_days`
(migration 0201): every share link carries `?s=1`
(`artifacts/api-server/src/lib/shareOpens.ts` server side, `artifacts/overhype-me/src/lib/shareMarker.ts` in the app), and a
page loaded with it sends `POST /share/opened` once per browser session and
removes the marker. It counts opens, not people, and stores nothing about
the visitor.

## Analytics and stats surfaces

The dashboard
(`/admin`) is the weekly numbers surface (above); the Eval
page (`/admin/eval`, blind engine and prompt evaluations and their results);
queue health (`/admin/queue-health`, job-infra throughput); and refunds/
disputes (`/admin/refunds-disputes`, an event log, not aggregate revenue
analytics). There is no dedicated growth or aggregate-revenue dashboard
beyond what the billing page's plan/price summary shows.

## The generated Admin Field Reference — narrow scope

[`ADMIN_FIELD_REFERENCE.md`](../ADMIN_FIELD_REFERENCE.md) is generated
from the in-app field-documentation registry
(`components/admin/fieldDocs/`), with a CI test enforcing it isn't stale.
**Its scope is narrow: the Enrichment Editor's fields only** (AI Visual
Classification, Visual Strategy Override, References & Scene Entities) —
used in moderation Step 2 → Advanced Options and in Admin → Facts. **It
is not a general admin field index** — config, users, billing,
and every other page's fields aren't covered by it.

## Dead and misleading surfaces

- **Comment review lives in Moderation.** `moderation.tsx` carries the
  comment-review panel; `/admin/comments` redirects there.

## Files to inspect before admin-console work

- `artifacts/overhype-me/src/components/admin/AdminLayout.tsx` — nav,
  access gating, the badge-count logic.
- `artifacts/overhype-me/src/pages/admin/*.tsx` — one file per page
  (see inventory above).
- `artifacts/overhype-me/src/pages/admin/_configShared.tsx` — the
  shared settings hook, now used by Billing's payment-check brake
  (`StripeCheckBrake.tsx`).
- `artifacts/api-server/src/routes/admin.ts` — the backend surface
  behind nearly every page above.
- `artifacts/api-server/src/__tests__/routes.admin.auth.test.ts` — a
  drift-protection test that introspects the admin router and asserts
  its own route list matches every registered `/admin/*` route; the
  authoritative backend-side enumeration if this doc ever drifts.
- `docs/ADMIN_FIELD_REFERENCE.md` — generated, enrichment-fields-only,
  never hand-edited.
- For the flows this spec deliberately doesn't cover:
  [`moderation-workflow.md`](./moderation-workflow.md),
  [`community-and-engagement.md`](./community-and-engagement.md),
  [`accounts-and-auth.md`](./accounts-and-auth.md),
  [`membership-entitlements.md`](./membership-entitlements.md),
  [`taxonomy-and-enrichment.md`](./taxonomy-and-enrichment.md).
