# PLAN — Get to launch (parent programme) · v12 · APPROVED by David 2026-10-07; amended 2026-10-12 (v3, v4), 2026-10-13 (v5, v6, v7), 2026-10-27 (v8), 2026-10-30 (v9), 2026-10-31 (v10), 2026-11-04 (v11), 2026-11-06 (v12), 2026-12-03 (v13)

Workstream: #628 · Planning record: `docs/plans/reviews/get-to-launch/` · On `main` since PR #792; each amendment merges through a PR.

```plan-oracle
# Oracle — Get to launch (parent programme plan)

Status: AGREED with David at the scope-of-work gate, 2026-10-05, after an
item-by-item walk of all 222 inventoried features (`docs/plans/LAUNCH_FEATURE_INVENTORY.md`
in the planning session's working tree holds every per-item decision). Pinned
from here; a deliberate change is stamped with `--oracle-changed`.

**Amended 2026-10-05 (David), recorded with `--oracle-changed`:** (1) four
launch stages — Seed → Soft launch → Full launch (US) → Full launch (Global);
(2) the Stripe evidence split replaces the literal live-mode rehearsal (S7);
(3) the full readiness bar holds before Seed (S6); (4) the verification build
is a prerequisite to every product phase; (5) a named exception to the
factory freeze for handbook work a launch phase needs and a second app would
need identically; (6) 2026-10-06: **approved hero images are a hard gate —
a fact cannot go live without them**; no "no-hero fallback" exists, and the
render-approval waiver is retired for the hero scenario; (7) 2026-10-07:
**country eligibility at the US launch (S9)** — blocked are the GDPR
territories (EEA and UK) and OFAC-sanctioned countries; every other country
is admitted ("I'm happy to have users from anywhere other than GDPR and OFAC
countries").

## Direction served

`product-direction.md`, *Current product bet*: Overhype.me is pre-launch and
the first thing that matters is **"Get to launch / stability"**; growth and
conversion come after. Two reversals of written direction are David's,
recorded here: **video is deferred** (the direction called it launch-critical)
and **Open Graph previews are launch-critical** (the direction called sharing
polish deferrable).

## Product intent of this increment

One approved, phased plan that (1) defines launch in checkable terms — the
feature set, the explicit cuts, and a readiness list a go/no-go is read
against — and (2) sequences the work that makes the definition true, as
phases each small enough to plan, build, review and verify on their own.
David approves the scope once (done), makes the remaining decisions in
batches at phase boundaries, and judges outcomes rather than driving steps.
He is "by far the slowest part" of the system; the plan minimises his time
and cognitive load.

## Four launch stages, one feature set

- **Seed:** the full launch build on a **fresh production database**, behind
  an invite gate on registration and participation (public meme pages and
  previews stay public — S1). A small trusted group submits facts **and makes
  memes from them** ("part of the testing to see how their submitted facts
  end up looking"); David moderates every fact through the full pipeline.
  Target **50 approved facts**, every one submitted by a real user who is not
  David (no CSV seeding). **The full readiness bar holds before Seed** (S6,
  David: "There's no reason to seed prior"): security review with no open
  highs, the operational safety path usable, spend controls demonstrated,
  the admin console finished, every compliance page and consent flow live.
- **Soft launch:** a wider invited group uses the whole loop; the real-data
  verification pass runs here; live Stripe, real cards only (Q15, David,
  2026-12-04; #1604), per the S7 evidence split: every adverse event proven
  in test mode, the live configuration verified on the deployed site before
  the first payment, genuine payments observed under the launch watch.
- **Full launch (US):** gate off; Stripe stays live;
  everyone admitted except the GDPR territories (EEA and UK) and
  OFAC-sanctioned countries (S9), proven at the deployment edge (S8); Terms
  name the admitted territories.
- **Full launch (Global):** GDPR readiness (data export, cookie consent, the
  EU-representative question, vendor data-processing terms) lands and the
  geography blocks come off region by region.

## Verification is a prerequisite, and devops serves more than one app

Phase 2 (the scripted verification lanes, acceptance workflow, test doubles,
legacy fixture, lane-tagged UAT docs) completes **before any product phase
starts**, so every later phase ships with its mechanical checks scripted and
David's share of a UAT is the human residue. The factory freeze has one
named exception: handbook work a launch phase needs *and* a second app would
need identically is in scope and lands in the handbook, not as Overhype-only
code.

## Launch scope — what ships

**The loop (rebuilt properly, as much time as it needs):** name/pronoun
personalisation; share-link personalisation; **"make this about you" on every
shared meme page** (absent today); share by every modality including email
(#374 fixed); working Open Graph previews for meme pages (#592) **and fact
pages**; public creator pages; reactions (🔥😂❤️🤯, one per person per item)
with a time-decayed "heat" driving Trending and the hero pick while Wilson on
thumbs stays the all-time ranking; "load more" on the feed if launching with
more than ~50 facts; search with the user's own history shown on the search
screen; leaderboard all-time only (dead pills removed).

**Account:** local, Google and Apple sign-in (Apple already verified
working); provider linking; password reset; email change with verification;
**verified email gates every authenticated action** (provider-verified emails
count); one onboarding path for every sign-in method; pronouns chosen on the
device carried through OAuth sign-up, default never "he/him"; generated
avatars; custom photo avatar (Legendary); "My content" (every upload and
generation listed, per-item delete); **self-service account deletion** that
never destroys legally retained safety records; age gate (13+ at sign-up, 18+
for photo upload; compliance phase has the final word); Cloudflare Turnstile
replacing hCaptcha at registration, submission, comments and share-by-email;
marketing consent at sign-up; account suspension.

**Facts and community:** submission; AI tokenising, duplicate check, hashtag
suggestions; thumbs rating; **comments rebuilt** as the hybrid (verified
email, first-comments-held trust gate, per-account rate limit, report button,
AI pre-screen wired in, AI-assisted moderation); report/takedown on facts,
memes and comments; author notifications; library tabs.

**Image memes:** the builder wizard (legacy builders deleted); free tier =
**the fact's moderation-approved hero renders** (test renders saved as the
approved options; aspect ratios and the waiver fallback to be designed), no
templates, no stock photos, no user-facing text-to-image; Legendary = **your
face in the scene**; photo upload accepting PNG and HEIC; caption and split
caption; speech bubbles **finished** on the moderation side; style presets
reviewed against the winning engine; private memes read from the entitlement
grid (#395 fixed); hearts respect visibility (#375 fixed); only a user's own
uploads or creations are offered to them; anonymous visitors preview only —
download, save and share need a verified account; budget-reached states.

**Membership (monthly only at launch; no existing purchases):** Legendary =
face-in-scene AI memes, private memes, custom avatar, branded watermark
removed (free downloads carry one), monthly face-render allowance with a
visible meter, multiple saved reference photos, early access (beta overlay
on). Ad-free and priority rendering are grid rows with nothing to gate yet.
**The entitlement grid is the definition.** Checkout, confirm, cancel,
reactivate, portal, payment history, grace window, refunds and disputes,
`livemode` on entitlements with all pre-existing rows treated as test-mode,
an operator-run reconciliation runbook, the Stripe account boot guard.
"Legendary Pro" (stronger models at higher cost) is a future tier; keep the
tier list, grid and Stripe tagging additive.

**Email (Resend; consent, preferences, tracking and unsubscribe built around
it):** verification, email change, password reset, approve/reject notices,
payment notices, access-revoked notice, admin notifications, welcome email,
**Fact of the Day free for every opted-in user** with share and make-your-own
links, unsubscribe on every list email, share-by-email invite.

**Admin console:** Dashboard **rebuilt with intention** as an operations home
(moderation front and centre; the counts David must act on; testing-harness
controls removed); Facts; Users (+ suspension); Moderation (pipeline intact;
**UI/UX rebuilt** once core functionality is locked; AI-assisted triage,
keyboard review, batch render approval); Billing; Refunds & Disputes; Config
(Zazzle keys and Debug mode removed); Engines (video and PuLID removed; a
default text engine set); Taxonomy Health; Features; Email Queue; Queue
Health; Eval dashboard (admin-only, the engine-evaluation tool); Help, plus a
**user-facing help/guide derived from the same Manual source** on every user
page; new: **Reports/takedown queue, Invites, Read-only mode switch, Safety**.

**Safety and legal (the compliance phase; no law firm before any stage (amendment v13, David, 2026-12-03: no law firm before any launch stage; counsel waits for real revenue; `decisions.md`, 2026-12-03)):** Terms,
Privacy, DMCA policy and agent registration (David registers), repeat-infringer
policy, community guidelines, likeness consent at upload, marketing and cookie
consent, NCMEC reporting path, evidence retention per statute with a purge job, data
rights (deletion now; export deferred to GDPR readiness), geography policy.

**Analytics and ops:** GA4 (configured, measurement ID set) + **PostHog**
(approved) fed by one event call and a defined funnel event list; Sentry
alerts routed to David and a Sentry uptime check; alerts for the failures
that throw nothing — a background job stopped or wedged, payment webhooks
failing, spend that could not be recorded — by a channel that does not depend
on the database (amendment v8); read-only maintenance mode instead of
takedowns; migrations backward-compatible so deploys need no window.

## Cut, deleted or deferred

Video (pipeline, legacy path, PuLID stage and video engines **deleted**;
rebuilt post-launch on the image pipeline); PuLID everywhere; annual and
lifetime as new sales; Zazzle/merch and the Affiliate screen; Video Styles;
templates; stock photos and **Pexels entirely**; the standalone hashtags page;
dead admin files; Debug mode; route-visit counters; the tester role (docs);
search-history recording stays (David); eval dashboard stays admin-only; NSFW
mode is post-launch (design the audience flag and verified-adult state now,
ship nothing); beta opt-in overlay post-launch; Legendary Pro post-launch;
data export post-launch; public growth surfaces beyond the loop; R2; new
content formats; multi-role RBAC; new vendors beyond PostHog and Turnstile.

## Must not change

- The decisions in `product-direction.md` *Decisions agents should not
  reverse without David* (Visual Concept authoritative; planner/compiler
  split — the engine behind the compiler may change, the split may not; no
  blanket text ban; staged cost-gated moderation; AI baseline vs human
  overrides; `facts.*` as enrichment truth; on-by-default with no rollout
  flags **pre-launch**; two permission rails and union overlays).
- The child-safety boundary: no admin viewer for quarantined evidence, ever.
- The 2026-08-28 disposable-production decision with its four excluded row
  classes and its inversion at launch.
- Codex review and the write-gate on every product PR; UAT per phase.
- No new external vendors without David (PostHog and Turnstile are approved).

## Settled, carried into the plan

- The four-lane verification model (CI gate for invariants; scripted proof
  with evidence; live; human). Only the first enters the per-PR gate;
  everything else re-runnable is on demand. Each remaining UAT step maps to
  one of four dispositions (automated assertion / recorded environment check
  / launch acceptance journey / deferred with its feature); a deferred step
  is not a pass. Ordinary free and paid test accounts, never admin-only
  evidence for paid paths.
- Dev DB preserved as a sanitised legacy fixture; production built fresh from
  code as a launch rehearsal (a schema baseline is needed: migration 0001
  presumes existing tables); backup **and media** restore rehearsed.
- Spend/cost controls hardened as their own phase and launch gate ("no
  runaway cost; I can't afford to cover user spend at scale").
- Engine evaluation (latest image models on the same facts via the eval
  dashboard) picks the default engine; presets tuned after.
- A factory freeze during launch work; `/maintenance` continues.
- Process correction: the between-tool-calls-are-summarised memory note does
  not hold in this client; asks are written once, after tool calls.

## Readiness criteria (checkable; each launch reads them)

1. Scope approved; every route and admin screen is in it or removed.
2. Production database built from code alone, rehearsed; backup + media
   restore rehearsed with recovery time recorded.
3. Stripe monthly lifecycle and every adverse event (failed payment, cancel,
   refund, dispute, duplicate/out-of-order webhook, interrupted processing)
   proven **in test mode** with the reconciliation runbook demonstrated;
   retained test purchases shown unable to grant live benefits after the
   mode switch; the live account, price, credentials, webhook and boot guard
   verified on the deployed site; genuine live payments observed under the
   launch watch (S7 — accepted limitation: no adverse outcome occurs against
   real money before the first real customer). `livemode` recorded; unused
   CI Stripe secrets removed.
4. Paid AI calls are recorded and compared with the providers' bills, within
   the limits accepted in Q4 and Q6 of the Phase 11 plan; the tripwire and
   the stop exercised on the deployed site (reworded 2026-12-02, Q5: 1).
5. `/security-review` on the launch scope with no open highs; `ADMIN_API_KEY`
   scoped (no password reset through it) or gone (gone since #455,
   `docs/ai-context/decisions.md#2026-11-21--admin_api_key-is-deleted-not-scoped-admin-actions-need-a-signed-in-admin`); `sharp` upgraded or
   mitigated; CSP enforced on the API and on the web app (after a
   report-only period); HSTS sent once, by Cloudflare; `pnpm audit --prod`
   shows no High or Critical; the old prod dump's exposure closed —
   sessions revoked by Phase 3's fresh database and that account's password
   changed (rotation, not a history purge: David, 2026-10-12); **every
   Cloudflare setting audited against a written record of what it should
   be**, and the record's checks measured from outside or on the origin,
   never read off the dashboard (amendment v11,
   David, 2026-11-04).
6. Every in-scope UAT step has a disposition; manual residue fits an
   afternoon; the real-data pass has run on the Repl.
7. Compliance package in place (Terms, Privacy, DMCA agent registered,
   consent flows, age gate, NCMEC path, retention, geography).
8. Alerts reach David from five sources — an unhandled error, the site
   down, a background job stopped or wedged, payment webhooks failing, spend
   that could not be recorded — each proven by injecting its fault on the
   deployed site, recording for each whether the alert arrived and how long
   it took, how the product degraded against its design, and whether
   recovery needed a human; uptime check live; read-only mode works;
   rollback written (amendment v8, David, 2026-10-27).
9. UX polish pass completed across every user journey; David accepts the
   catalogue and a representative render sample.
10. Launch runbook with a go/no-go that reads this list per stage: Seed,
    Soft, Full (US), Full (Global).
12. Accessibility (amendment v14, David, 2026-12-04; Issue #1596,
    `PLAN_ACCESSIBILITY.md`, Q1: 1, Q2: 1, Q3: 2): before Soft every page and
    admin screen is keyboard-operable, with the axe guard in required CI and
    no keyboard-related baseline entry left; before Full (US) customer-facing
    surfaces meet WCAG 2.2 AA, with the baseline empty, the per-criterion map
    complete and the accessibility statement live. Numbered as
    `launch-definition.md` numbers it (row 11 lives there).

## Ceremony and stakes

Tier **product**; criticality **85/100**. Phases touching migrations, auth,
payments, safety or the review loop add the specialist review.
```

## 1. What this plan is

The parent plan for launching Overhype.me. It does three things: fixes the
launch definition (scope and readiness criteria, already agreed in the oracle),
breaks the work into **phases small enough to plan, build, review and verify
on their own**, and sequences them with their dependencies, the decisions each
one batches for David, and the evidence that finishes it. Each phase that
touches product code gets its own plan and its own planning loop; this
document is the map, not the territory.

**What it is not:** a cleanup pass or a feature spec. Per-item decisions live
in `docs/plans/LAUNCH_FEATURE_INVENTORY.md`; a phase plan reads them.

## 2. How to read the phases

Each phase carries: **Outcome** (what is true when it is done), **Scope**
(what it owns, by inventory id where useful), **Depends on**, **David's
batch** (decisions reserved for him, asked once at that phase's approval),
**Exit evidence** (observable; what the phase's UAT/CI proves), **Tier**
(`product` / `sensitive` / `internal`) and **Lane** (which can run in
parallel). Verification follows the four-lane model: a CI test for an
invariant, a scripted proof with evidence, a live check, or David's judgement
— and only the human and live residue reaches him.

**Phase 2 (verification) is a prerequisite: it completes before any product
phase starts.** Then three streams run in parallel: *Foundations* (3, 4),
*Product* (5–9), *Operations and money* (10–16). *Polish and the four launch
stages* (17–21: polish, Seed, Soft, Full US, Full Global) close.

**The full readiness bar holds before Seed** (S6): the security review with
no open highs, the operational safety path usable, spend controls
demonstrated, the admin console finished, every compliance page and consent
flow live. Seed users submit facts and make memes from them, so photos,
memes and sharing are all real from the first day.

**Deferred-work review** (David, 2026-10-12, amendment v3). Every entry in
`docs/engineering/deferred-work.md` and in `current-roadmap.md`'s *Explicitly
deferred work* is read against this plan and classed: **blocking** — moved
into the phase that needs it, or that phase waits; **not blocking** — its
revisit trigger restated in launch-stage terms; or **won't-do**, with the
reason. Once now, across all of it, and again at the start of each phase
against that phase's scope. No entry keeps a trigger a launch stage could
pass without noticing.

**Placements from the first review** (David, 2026-10-12, amendment v4;
completed 2026-10-13, amendment v6, the later items on my recommendation
under David's delegation; each entry checked against the code on `main`
before it was placed, recorded on #628). These extend the named phase's
scope:

- **Phase 2:** the intermittent api-server suite failure (#642) is closed
  here, since a flaky suite is not evidence; the dev-admin-login origin
  exemption fixed at import time (`app.ts`) is fixed if the harness work
  touches it, otherwise it keeps its bugfix trigger.

- **Phase 3:** the schema baseline reproduces **every** migration-only
  database object — the ten with no `schema.ts` declaration (declared, or
  given a reasoned exemption) and the seven deliberately left out of
  `schema.ts` (six partial indexes, one self-referencing foreign key),
  carried by a raw-SQL supplement or by taking the baseline from a migrated
  database — so a fresh production database cannot lack any of them; the CI
  guard against a recurrence if it fits, otherwise the next tooling pass. A
  **maximum server count** for the autoscale deployment (a cost number
  David approves), the pool size derived from the new database's real
  connection limit including the Stripe sync pool (its construction is
  already single-flight, #657), and a boot check that the numbers fit — **before Soft**.
- **Phase 7:** `sharp` upgraded from 0.34.5 (bundled `libvips` with known
  CVEs, one High) as part of the image work, which re-verifies renders
  anyway — **before Seed**, when strangers' uploads first reach it; Phase 15
  confirms it landed.
- **Phase 10:** the reconciliation runbook repairs **both** directions —
  access wrongly lost, and access wrongly kept, which no admin tool can
  revoke today — and finds a payer with no local record by reading Stripe
  over a time window; it is run weekly through Seed and Soft, and an
  automated job waits for the first unexplained mismatch. (The Stripe
  panel's "verified but setup not finished" state shipped in #658.)
  Checkout refuses a member who already has an active subscription and
  sends them to the billing portal (a second subscription would bill
  outside the UI's reach).
- **Phase 11:** a background job cannot run twice and spend or send twice:
  the running job renews its claim so a live job is never reclaimed, it
  checks it still owns the job before the costly step, and email sends and
  generation calls carry an idempotency key; plus a handler time limit under
  the reclaim cutoff — **before Seed**. (A token checked only at finish
  would not do it: the effect happens before the finish.)
- **Phase 13:** the admin settings cache reads once per expiry and cannot
  refill with a value older than the last save; every admin input is
  validated with explicit bounds; the chart library upgraded with the
  dashboard rebuild, unless an advisory forces it sooner.
- **Phase 11, if it fits:** the status label a fact shows for its AI-meme
  job cannot stick at "pending" after the job finished (the Pexels half
  went with Pexels in Phase 4, removal 6); otherwise it waits to be seen in Seed.
- **Phase 14:** the retention policy names the rate-limit table's IP
  addresses.
- **Phase 15:** the web app gets its own content security policy with a
  report endpoint — report-only first, enforced once the reports are clean
  — and the API's existing policy is enforced; Cloudflare is the one
  source of the HSTS header and the API's duplicate is dropped;
  `ADMIN_API_KEY` is deleted (David, 2026-11-21, superseding the
  2026-10-13 "scoped, not deleted"; done in #455, `decisions.md`): every
  admin route takes an admin session, and the stored secret is removed with
  the credential rotation below; the
  dependency gate is `pnpm audit --prod` showing no High or Critical, with
  the `/maintenance` sweep doing the rest.
- **Phase 16:** one alert for any background job that has stopped running
  (covers the rate-limit cleanup job and every other), and one for spend
  that could not be recorded.
- **Phase 18:** David decides whether production keeps any admin override
  at all (David, 2026-10-13: "in a live environment we need to be hyper
  sensitive to backdoors of any kind"). The static `ADMIN_API_KEY` is
  already gone (#455, `docs/ai-context/decisions.md#2026-11-21--admin_api_key-is-deleted-not-scoped-admin-actions-need-a-signed-in-admin`); the
  decision covers whatever other override remains.
- **Phase 20:** whether the domain joins the HSTS preload list.
- **Stripe sync mode-scoping:** fixed — #577 and #653, single-flight
  construction by #657 (amendment v7: it merged as v6 was placing it).

## 3. Phases

### Phase 1 — Define launch (docs)

- **Outcome:** `product-direction.md`, `current-roadmap.md` and a new
  `docs/ai-context/launch-definition.md` carry the launch scope, the cuts, the
  readiness criteria with their per-stage and payment-mode columns, and the
  per-item decisions; the UAT backlog (#562) is re-dispositioned against the
  scope (deferred steps marked deferred, never passed).
- **Scope:** docs only. Also: `is_tester` removed from the docs; the video
  and OG-preview reversals and the **hero-images-as-hard-gate** decision
  recorded in `decisions.md` with David's words; the moderation docs' "review
  tools, not hard gates" line updated for the hero scenario.
- **Depends on:** this plan's approval.
- **David's batch:** none (all decisions already made).
- **Exit evidence:** Documentation-class PR merged; `/next` shows the
  phased parent with every phase listed.
- **Tier:** internal (Documentation class). **Lane:** first.

### Phase 2 — Test infrastructure

- **Outcome:** mechanical verification is scripted; David's share of any UAT
  is the human residue only.
- **Scope:** the Playwright sandbox spike (approved) and CI lanes; an
  on-demand acceptance workflow separate from the PR gate; a
  **production-configuration auth smoke** (register, sign in, recover through
  the real entry points, not the dev-admin login); AI test doubles for
  enrichment and image generation at the provider seam; the Stripe stub
  (#566, plan to be approved); the **sanitised legacy fixture** from the dev
  snapshot (scrub design first); lane tags in `uat-doc-format.md` enforced
  by the checker; `pr-docs`/`uat` skills updated; ordinary free and paid test
  accounts as fixtures (never admin-only evidence for paid paths); every
  remaining backlog step mapped to one of the four dispositions.
- **Depends on:** Phase 1.
- **David's batch:** the fixture privacy call (what is scrubbed); the #566
  plan.
- **Exit evidence:** the backlog table shows a disposition per step; the
  acceptance workflow runs green on demand; a production-config auth journey
  passes in CI; the Stripe stub plan is approved and merged.
- **Tier:** internal, except the Stripe stub (sensitive: payments seam).
  **Lane:** prerequisite — first after Phase 1; product phases start only
  when it is done. Handbook-shaped parts (lane tags, the acceptance
  workflow, the readiness table as a reusable artefact) land in the
  handbook so a second app inherits them (the one named freeze exception).

### Phase 3 — Data and environments (prerequisite of Seed — S2)

- **Outcome:** production can be built from code alone, upgraded, and
  restored; the dev database survives as a fixture; Seed opens on a fresh
  production database before any real user contributes.
- **Scope:** snapshot dev (private); a **schema baseline** (migration 0001
  presumes existing tables; CI's push-then-migrate route proves nothing
  here); bootstrap from code: extensions, roles, baseline, migration ledger,
  configuration seeds, the admin bootstrap, DB protections; a diff of config
  tables against a freshly seeded DB → every gap becomes a seed or
  migration; upgrade proof on the legacy fixture; **backup and media restore
  rehearsed** with recovery time and data-loss bound recorded; the
  four-excluded-classes procedure (sessions purged, non-terminal jobs
  drained, safety records inventoried, live Stripe obligations verified)
  applied before production is replaced; the Repl's dev DB rebuilt from
  code; a non-Replit storage test substitute for CI (Astra); backward-
  compatible migration policy written.
- **Depends on:** Phase 1; the fixture scrub design from Phase 2.
- **David's batch:** the production reset moment (a calendar decision);
  anything the config diff finds that lives nowhere else.
- **Exit evidence:** a clean environment boots from code and passes the
  acceptance workflow; the fixture upgrades cleanly; a restore into an
  isolated target succeeds for DB and media with times recorded; the
  excluded-classes checklist is signed off per run.
- **Tier:** sensitive (migrations; `overhype-migration-review`). **Lane:**
  Foundations; **must complete before Seed (Phase 18) opens**.

### Phase 4 — Cut and prune

- **Outcome:** every cut feature is gone from UI, routes, jobs, config,
  engines, docs and Manual; nothing reachable promises deferred
  functionality.
- **Scope (one PR per removal):** the order and its reasons are the phase's
  own plan, `docs/plans/PLAN_PHASE4_CUT_AND_PRUNE.md` (#744, approved by
  David 2026-10-22), which supersedes the order first written here: legacy
  meme studio, builders and vestigial flag (D1, D4; the user generate route
  outlived it photo-only and went with PuLID, `decisions.md` 2026-10-22); video pipeline, legacy
  one-shot video, video engines and styles, video permalinks (E); PuLID
  everywhere (prose-sweep); merch/Zazzle, affiliate screen and routes, and the
  Zazzle config keys (A22, K1); templates (D2); stock photos, **Pexels
  entirely**, the per-user image preferences (D3, K2, C12/C13); standalone
  hashtags page, dead admin files, dead profile tab (A8, H); Debug mode
  (migration review because of the payments path); route-visit counters (K8);
  dead leaderboard pills (A14); orphan endpoints after verification (A27, I).
  `moderateComment` stays (Phase 9 wires it). The dev-admin-login backdoor is
  **not** cut here: it stays through Phase 4 and Phase 15 redesigns it
  (David, 2026-10-21; `decisions.md`).
- **Nothing is thrown away (David, 2026-10-06; its shape, David,
  2026-10-21):** every removal keeps a git tag `pre-cut/<feature>` on the
  last commit carrying it, so the code and its docs as they stood are one
  checkout away, and a row in the ledger `docs/retired/README.md`. A lessons
  page `docs/retired/<feature>.md` is written only where a rebuild would
  otherwise rediscover something the docs at the tag do not hold. The Manual
  has no *Retired* section: the live chapter is rewritten to describe what
  exists (`decisions.md`, 2026-10-21).
- **Depends on:** Phase 1.
- **David's batch:** none.
- **Exit evidence:** route and page inventory re-run shows no cut item; CI
  green; Manual and docs swept; one ledger row and one tag per removal, and a
  lessons page where the rule calls for one.
- **Tier:** internal, except Debug mode (sensitive). **Lane:** Foundations.

### Phase 5 — Account and identity

- **Outcome:** every account has a verified email before it acts; sign-up is
  consistent across methods; the data model is ready for beta and adult
  content without shipping either.
- **Scope:** verified-email gate on every authenticated action (B11) with
  provider-verified claims trusted at sign-up; one onboarding path (B10);
  pronouns carried through OAuth sign-up and the `he/him` default removed
  (B17); Turnstile replacing hCaptcha at registration, submission, comments
  and share-by-email (K14); age gate (13+ / 18+ for photo upload, pending
  Phase 14); marketing consent at sign-up with a stored flag; **"My
  content"** (D27, B22), where **every upload, generation and meme is
  undoable for 30 days** before a purge job removes it (amendment v10; David,
  2026-10-30: *"ALL user uploaded content needs to be un-deletable"*), and
  **a saved meme is a stored file baked at save**, independent of its source
  photo (amendment v10; David, 2026-10-30, after research; `decisions.md`,
  2026-10-31); **staged, resumable self-service deletion** that
  refuses to complete while a Stripe obligation is unresolved and preserves
  safety records (B24, S5); account suspension (H); audience flag and
  verified-adult state (NSFW-ready, nothing shipped); beta-overlay row in
  the grid (off); Replit Auth remnants removed (the schema comments and the
  admin setup tip went in Phase 4, removal 7); password-change session
  logout and single-use reset tokens as cheap hardening.
- **Depends on:** Phase 1; Phase 2's production-config auth smoke for proof.
- **David's batch:** the user-visible fate of a deleted user's published
  facts and memes (S5); the consent wording. *Answered 2026-10-30 (#795): facts
  persist forever, credited to "a former member" after purge; everything else
  of the person's is deleted; the marketing box is pre-checked for US visitors
  only; no Terms text until Phase 14 writes it (amendment v10).*
- **Exit evidence:** CI invariants for the gate, the pronoun carry and the
  deletion state machine; scripted journeys for every sign-in method;
  David's human pass on the onboarding feel.
- **Tier:** sensitive (auth). **Lane:** Product.

### Phase 6 — The loop (as much time as it needs)

*Amendment v12 (David, 2026-11-06): the product lane runs **8 → 7 → 6**, so
the loop is demonstrated on the real free background drawn by an engine
chosen from evidence. "Make this about you" starts the meme builder on this
fact for the visitor; it is not a one-click meme (the creation of a meme is a
multi-step thing by definition). Phase 6's settled scope is on #873.*

- **Outcome:** a shared meme brings the next person in, and that person can
  start making it about themselves in one tap.
- **Scope:** **"Make this about you"** on every meme page (A25-new); OG
  previews fixed for memes (#592) and added for fact pages; share by every
  modality with the email invite fixed (#374); public creator pages;
  reactions with heat/Trending and the hero pick (Wilson stays all-time);
  "load more" if > ~50 facts; search history on the search screen (A13);
  #591 private not-found copy; **privacy-model review** with one rule
  enforced in one place and tests across permalinks, previews, hearts,
  galleries, listings, library and share copy (#395, #375, D9); pronoun
  suggestion cached (A3).
- **Depends on:** Phase 5 (verified account for download/save/share, D21).
- **David's batch:** reaction set and heat weighting sign-off; creator-page
  contents.
- **Exit evidence:** a scripted share→make-it-mine→sign-up journey; OG cards
  verified with a crawler fixture **and by a deployed check that retrieves
  the OG shell and its advertised image through the real domain** (S8); the
  privacy rule's CI suite; David's human pass on the loop end to end.
- **Tier:** product. **Lane:** Product.

### Phase 7 — The image offering

> **Superseded by the approved phase plan** (pointer, 2026-11-25; no new
> version of this plan): `docs/plans/PLAN_PHASE7_IMAGE_OFFERING.md`, approved
> by David 2026-11-25 (Issue #1289), rebuilt this phase on the 2026-11-11
> product strategy — credits, the free picture, the credit pack, membership
> credits, examples in public — and drops the hero backgrounds, the hero hard
> gate and the catalogue-wide re-render below. The text below is kept as the
> record of what was first planned.

- **Outcome:** free users get the fact's approved hero options; Legendary
  users get their face in the scene; only a user's own images are ever
  offered to them.
- **Scope:** the **publication model** (S3): approved moderation renders
  become published fact assets, distinct from a user's own uploads and
  generations, carried through the wizard, preview/save/render, library,
  refresh and deletion; aspect-ratio strategy (render at approval vs render
  on demand and cache); **approved hero images are a hard gate: a fact
  cannot go live without them** (David, 2026-10-06 — this answers the
  direction's open question "should any render scenario become a hard
  approval gate" with yes for the hero set; the render-approval waiver is
  retired for that scenario); PNG + HEIC upload
  (D4); anonymous preview-only, verified account for download/save/share
  (D21); branded watermark on free downloads; speech bubbles finished on the
  moderation side (D14); private-meme gating read from the grid (#395);
  style presets tuned **after** Phase 8; **the catalogue-wide hero re-render
  on Phase 8's winning engine**, after this phase's hero-set, approval-minimum
  and aspect-ratio decisions, so the asset set is rendered once in the shape
  this phase decides (amendment v12: David's D1 on the Phase 8 plan,
  2026-11-06); the style catalogue aligned with what comparable platforms
  offer (#888).
- **Depends on:** Phase 5 (gating), Phase 4 (templates/stock/Pexels gone);
  Phase 8 (the winning engine, the tuned presets).
- **David's batch:** aspect-ratio approach; number of hero options per fact
  (and whether all must be approved or a minimum); watermark design.
- **Exit evidence:** CI invariants on the asset boundary; scripted builder
  journeys for free and Legendary test accounts; PR398's caption checks and
  a representative render sample as David's human pass.
- **Tier:** product (visual-pipeline skill). **Lane:** Product.

### Phase 8 — Engine evaluation

- **Outcome:** the default image engine is the best current model on this
  product's own facts, chosen from evidence, with presets tuned to it.
- **Scope:** extend the eval runner to run candidate engines (today it
  evaluates the current pipeline and the worker hard-codes Nano Banana 2 —
  S3); candidate engines in the catalogue behind bands; a comparison on the
  same facts and scenarios; compiler work for the winner (the
  planner/compiler split is kept); default `llm` engine set (K4); fal pricing
  warm-up fixed (K13); presets reviewed and tuned.
- **Depends on:** Phase 4 (catalogue pruned). The wait on Phase 11's
  accounting is replaced by the standing paid-run budget: $5 a run, $25 a
  week, a run above it asks first (amendment v12; `uat-doc-format.md`,
  *Lanes*). Plan: `docs/plans/PLAN_PHASE8_ENGINE_EVALUATION.md`, approved
  2026-11-06; workstream #887.
- **David's batch:** the winner, from a side-by-side he judges.
- **Exit evidence:** eval runs recorded per engine; David's pick recorded in
  `decisions.md`; presets re-reviewed against the winner.
- **Tier:** product. **Lane:** Product, first of 8 → 7 → 6 (amendment v12;
  until then it followed 7's asset model).

### Phase 9 — Community and takedown

- **Outcome:** comments cost David time only when reported or new; anyone
  can report anything; the platform defence's machinery exists.
- **Scope:** comments rebuilt (C6): verified email, first-N-held trust gate,
  per-account rate limit, `moderateComment` wired as the pre-screen, AI-
  assisted review; **report/takedown**: report button with categories on
  facts, memes and comments, admin Reports queue, DMCA notice and
  counter-notice flow, repeat-infringer counter feeding suspension,
  likeness-consent attestation at upload and the "image of me" category
  (C9); comment author delete (ties to deletion).
- **Depends on:** Phase 5 (gate, suspension); Phase 14 for the policy text.
- **David's batch:** trust-gate N; report categories; the takedown SLA he
  commits to in the Terms.
- **Exit evidence:** CI for the gate and rate limit; a scripted report →
  queue → action → notice journey; David's human pass on the comment and
  report experience.
- **Tier:** sensitive (abuse surface). **Lane:** Product.

### Phase 10 — Membership and money

> **Pointer, 2026-12-03** (no new version of this plan): Phase 10 is
> planned in `docs/plans/PLAN_PHASE10_MEMBERSHIP_MONEY.md` (Issue #1494).
> David made the reconciliation **automatic**, with escalation for what it
> cannot fix, replacing the operator-run weekly runbook below and in the
> hardening line for Phase 10 (`decisions.md`, 2026-12-03).

> **Pointer, 2026-11-25** (no new version of this plan): the credit pack and
> membership credits are built in Phase 7 (David's Q3: 1 on
> `docs/plans/PLAN_PHASE7_IMAGE_OFFERING.md`); the monthly-only line below is
> superseded by the 2026-11-11 product strategy (monthly and annual).

- **Outcome:** one monthly plan, the Legendary definition in the grid, every
  grant surface correct in both Stripe modes, and a repair path an operator
  can run.
- **Scope:** monthly-only pricing page (F2); Legendary rows in the grid
  (face-in-scene, private memes, custom avatar, watermark-free, render
  allowance + meter, multiple reference photos, early access; ad-free and
  priority as inert rows); `livemode` column with pre-existing rows as test
  (#454); upgrade messaging (D24); webhook logs ignored event types; the
  **operator-run reconciliation runbook** for undelivered webhooks (Astra
  gate 3; its first piece, replaying one missed event by id from the admin
  Billing page, is `PLAN_REPLAY_MISSED_STRIPE_EVENT.md`, Issue #1244); tier list and Stripe tagging kept additive for Legendary Pro;
  remove the unused CI Stripe secrets.
- **Depends on:** Phase 5; Phase 2's Stripe stub for CI proof.
- **David's batch:** price; allowance number; messaging copy.
- **Exit evidence (S7 split):** CI on grant surfaces via the stub; the
  monthly lifecycle and every adverse event (failed payment, cancel, refund,
  dispute, duplicate/out-of-order webhook, interrupted processing) proven
  **in test mode** with the reconciliation runbook demonstrated; retained
  test purchases shown unable to grant live benefits after the mode switch.
  Live configuration verification and the genuine-payment watch belong to
  Phase 20.
- **Tier:** sensitive (payments). **Lane:** Operations and money.

### Phase 11 — Spend controls (launch gate — S4)

- **Outcome:** David sees everything the platform costs to run and to build,
  checked against the bills and set beside revenue, so he can judge burn
  rate and profitability; runaway spending nobody paid for pauses itself and
  rings his phone, and he can stop all paid AI work in one action. Reframed
  by David on 2026-11-30 and 2026-12-02 from a spending ceiling to a ledger:
  "don't think of it as a ceiling, but rather a ledger that is recording all
  our spending" (plan `docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md`, Settled
  Decisions).
- **Scope (as built, four increments):** a cost record of every paid AI
  call, made at the four seams every call passes, with kind of work,
  initiator and funding; the providers' bills read and matched; every other
  vendor inventoried and entered or read; the Costs page beside revenue;
  **the pause**: a tripwire on a UTC day's AI spending that no purchase paid
  for (level $25 a day to start, set on the Costs page), and the stop, the
  same pause by hand; while paused no new paid AI call leaves the service,
  calls already sent are still collected, a member's picture returns its
  credit, a system job waits for the resume without using an attempt, and an
  upload that needs a safety check is refused, never let through.
- **Dropped from the earlier text** (David's reframing): the
  reservation-aware ceiling, "no admin exemption on the service ceiling", the
  per-account allowance meter, and the in-memory governance maps (deleted in
  Phase 4).
- **Depends on:** Phase 4 (fewer paths).
- **David's batch:** answered: Q1–Q6 of the plan, and the level of unpaid
  spending ($25 a day, on Claude's recommendation; changeable on the page).
- **Exit evidence:** the plan's Testing Plan in CI; on the deployed site, a
  picture's cost on the Costs page and later filled from fal's bill, every
  inventory row with an amount, and the tripwire and the stop each exercised
  and resumed.
- **Tier:** sensitive. **Lane:** Operations and money; **gate for Seed (18)**.

### Phase 12 — Email and the list

- **Outcome:** every email is consented, unsubscribable and attributable;
  Fact of the Day reaches everyone who opted in.
- **Scope:** consent and preference model in our DB; unsubscribe on every
  list email; welcome email after onboarding; Fact of the Day free for
  opted-in users with share and make-it-mine links (G5); share-by-email
  invite fixed (with Phase 6) and blockable by its recipient;
  bounce/complaint handling; list and consent counts for the dashboard.
  **Resend audience sync moved to after launch** (Q3: 1, plan
  `PLAN_PHASE12_EMAIL_AND_LIST.md`): our database is the list, and Fact of
  the Day goes through our own queue because Resend's broadcasts cannot
  render a fact in each member's name.
- **Delivered:** increments 1–5 (PR #1453, PR #1468, PR #1470, PR #1496,
  PR #1506, and increment 5's). How it works: `docs/ai-context/email.md`.
- **Publish-day step:** create the production Resend webhook (the live site's
  `/api/email/resend-webhook`, events `email.bounced` and `email.complained`),
  put its signing secret in the deployment as `RESEND_WEBHOOK_SECRET_PROD`,
  and prove it with Resend's `bounced@resend.dev` and `complained@resend.dev`
  (`email.md`, *Bounces, complaints and blocks*).
- **Depends on:** Phase 5 (consent capture).
- **David's batch:** send cadence and the welcome copy.
- **Exit evidence:** scripted proof of consent → send → unsubscribe; a real
  delivery to David's inbox; the live check in the soft launch.
- **Tier:** product. **Lane:** Operations and money.

### Phase 13 — Admin console

- **Outcome:** one place tells David what to do now; moderation is fast;
  users can self-serve help.
- **Scope:** **Dashboard rebuilt** as an operations home (its own plan);
  **moderation UI/UX rebuilt** once Phases 7 and 9 have settled the pipeline,
  with AI-assisted triage, keyboard review and batch render approval; new
  screens: Reports (with 9), Invites (for 18), Read-only switch (with 16),
  Safety (scope from 14); user-facing help derived from the Manual source
  via the existing generator, surfaced on every user page; Manual refreshed.
  **Settings into code** (amendment v9; David, 2026-10-30: *"this needs to be done … it
  really belongs there"*; placed here rather than built now): a value stays
  editable only if it is an **incident lever**, something David must change
  faster than a reviewed deploy while something is going wrong. Everything
  else moves to code, its rows retired by a capture-first migration. The
  audit of 2026-10-30, proposed as this phase's settled scope and confirmed
  at its plan approval:
  - **Into code:** the entitlement grid (`tier_feature_permissions`; this
    reverses the inventory's F21 line making `/admin/features` the source of
    truth, and the grid's runtime revision machinery simplifies with it);
    the four pipeline engine choices (`*_engine_id`); image-pipeline tuning
    (fal endpoints and safety tolerance, the NSFW classifier's endpoint,
    threshold and timeout); child-safety and legal policy (Arachnid on/off
    and fail-open, NSFW fail-open, reporting classifier hits, evidence
    retention, the NCMEC keys already refused on write, with the NCMEC
    environment becoming a per-environment value); machine internals (email
    and job retries and delays, heartbeat and lease timings, purge batches,
    the pricing refresh); product copy and limits (share-copy templates,
    email from and reply-to, name validation and denylist, meme, image and
    background-picker limits, the duplicate threshold); every engine field
    but its on/off switch.
  - **Off the settings page, as running state:** `engine_revision` and the
    two `ncmec_backlog_audit_*` keys.
  - **Stays editable:** the two generation budgets and the budget period;
    the two daily upload caps; each engine's on/off switch; Stripe live
    mode (its verified-toggle machinery stays as built).
  - **Deleted:** `quarantine_evidence_retention_days`, which nothing reads.
- **Depends on:** Phases 7, 9, 14 for content; 16 for the switch.
- **David's batch:** the dashboard's to-do list and metrics (asked once with
  a mock-up).
- **Exit evidence:** David runs a morning's moderation from the dashboard
  alone; help panels verified on every user page.
- **Tier:** product (admin). **Lane:** Operations and money; **in the Seed gate** (David moderates every seed fact from it).

### Phase 14 — Compliance

- **Outcome:** the platform defence is real. ~~A law firm reviews a
  complete package rather than a blank page.~~ No law firm reviews it before
  launch; the pages as built are the launch versions, and counsel's review
  waits for real revenue (amendment v13, David, 2026-12-03: no law firm before any launch stage; counsel waits for real revenue; `decisions.md`, 2026-12-03).
- **Scope:** a full research pass (its own session) → Terms, Privacy, DMCA
  policy and agent details for David to register, repeat-infringer policy,
  community guidelines, consent copy (likeness, marketing, cookies, age),
  the NCMEC decision (complete the capability vs ~~counsel-confirmed~~ manual
  procedure; v13) and retention per statute with a purge job, geography policy
  (block only GDPR territories — EEA and UK — and OFAC countries, at Cloudflare, **with an inventory of
  every public origin and a bypass test proving the rule cannot be skipped
  via the Replit origin — S8**), data-rights handling (deletion now; export
  and the rest of GDPR readiness in Phase 21), the Safety screen's scope.
  ~~Then counsel.~~ (v13)
- **Depends on:** Phase 1; informs 5, 9, 13.
- **David's batch:** the NCMEC path; retention. ~~Anything counsel returns.~~ (v13)
  **Country eligibility at the US launch is settled (S9, David,
  2026-10-07):** "I'm happy to have users from anywhere other than GDPR and
  OFAC countries" — blocked are the GDPR territories (the EEA, which is the
  EU plus Norway, Iceland and Liechtenstein, and the UK under UK GDPR) and
  OFAC comprehensively sanctioned countries; everyone else is admitted at
  the US launch. Terms name the admitted territories; the OFAC list is
  OFAC's as it stands, and what sanctions need beyond the geography block
  is "the block only" until counsel after revenue (v13).
- **Exit evidence:** pages live and linked; agent registered (David).
  ~~Counsel sign-off recorded.~~ (v13)
- **Tier:** sensitive (legal-safety). **Lane:** Operations and money, early; **in the Seed gate**.

### Phase 15 — Security hardening

- **Outcome:** no known high finding on the launch scope before real money.
- **Scope:** the dev-admin-login backdoor and its wordmark triple-tap
  redesigned as a safe, easy admin entry (David, 2026-10-21: *"I still want an
  easy way to get in and see admin screens without having to log in the
  standard way"*; `decisions.md`); `ADMIN_API_KEY` deleted (#455, done 2026-11-21; *Placements*);
  `sharp` upgrade (done in Phase 7) confirmed; the web app's CSP added and
  enforced after report-only observation, the API's enforced; HSTS from
  Cloudflare alone; `pnpm audit --prod` with no High or Critical; secrets
  audit; the old dump's exposure
  closed by rotation, not a history purge (David, 2026-10-12: it held no
  credentials, only three sessions and one account's email and password hash); session cookie and private-media caching checks on the real
  origin; the Cloudflare configuration audit (below); then `/security-review`.
- **Audit every Cloudflare setting before Seed (amendment v11; David,
  2026-11-04: *"go through every setting at Cloudflare to make sure they're
  set correctly"*).** Why: until 2026-11-04 the `overhype.me` record was
  DNS-only, so no production request passed through Cloudflare. The US
  marketing default, the WAF rate limits and the OG router worker had all
  silently never run there, while every design document assumed they did
  (Issue #864). The fix was one toggle; finding it took a UAT failure. What
  the audit does: walk every section of the zone's dashboard with David —
  DNS (each record's proxy status), SSL/TLS (mode Full (strict), edge
  certificates, HSTS sent once from here), Security and WAF (the rules in
  `docs/cloudflare-rate-limits.md`, bot settings), Network (IP Geolocation
  on), Caching and Rules, Workers Routes (the `og-router` routes against
  `cloudflare/og-router/wrangler.toml`), Speed, Email, and anything a
  dashboard change has added since — **and the account-level settings the
  product depends on, which no zone screen shows**: the Turnstile widget
  (account → Turnstile: its allowed hostnames include `overhype.me`, its
  mode, and the site key the deployed frontend uses) and the `og-router`
  worker's own settings (account → Workers & Pages → `overhype-og-router`:
  its bindings, variables and deploy token). For each setting it writes into one
  committed record (`docs/cloudflare-configuration.md`) the value it should
  have and why, or "default, no dependency". The dashboard stays the source
  of truth; the record is how a drift gets noticed. David holds the
  dashboard, so I lead the walk screen by screen and he changes what needs
  changing. Each setting the product depends on gets a check measured from
  outside or on the origin, not read off the dashboard: `server: cloudflare`
  and a `cf-ray` on every serving hostname, `CF-IPCountry` reaching the app,
  a rate-limit rule refusing past its threshold, a crawler served the OG
  shell, HSTS present exactly once, a Turnstile challenge completing on the
  production hostname.
- **Defensive testing with Claude Mythos 5.1 (David, 2026-10-07):** Mythos
  is the same underlying model as the Fable tier this planning session runs
  on, served without the cyber-capability safeguards, to organisations
  approved through Anthropic's Cyber Verification Program (anthropic.com/
  claude/fable, read 2026-10-07: "Security teams can apply for advanced
  cyber capabilities on Claude Opus 5.5, Claude Sonnet 5.5, Claude Mythos
  5.1, and future models through the Cyber Verification Program"; "Many
  queries in these domains are automatically routed to less capable models
  if flagged by these safeguards"). David's organisation has that access.
  What it buys this phase: the offensive half of a security review that
  Fable declines or gets silently downgraded on — exploit construction
  against auth, payments, uploads, admin routes and the webhook path — run
  by the strongest tier rather than a weaker fallback. Slot: a second
  assessor lane beside `/security-review`: threat-model the launch
  surface, attempt each attack against a **disposable copy** (local checkout
  plus the test database, or a throwaway Repl), never the production
  origin or real credentials; every finding verified (`fp-check`) before it
  counts, then fixed through the ordinary PR loop. Access: a Claude Code
  session switched to the Mythos model (`/model` is David's), or a
  dispatch bound to it in `.agents/machinery.json` like the other
  strongest-tier roles. David's picker names it "Mythos 5.1" (David,
  2026-10-07, at approval); the API model ID is read from the model list
  when the lane is set up, not inferred from the name.
- **Rotate every credential before Seed (David, 2026-10-07: "We should
  probably also rotate all keys").** The inventory is read from the code,
  not remembered — every `process.env` name the server reads
  (`grep -rhoE "process\.env\.[A-Z0-9_]+" artifacts lib scripts`, run
  2026-10-07) plus CI secrets and the frontend's public keys. Rotation set:
  Stripe (secret, publishable and webhook signing secrets, test and live;
  retained in the mode split of Phase 10), Resend (dev and prod keys), the
  AI integration keys (`AI_INTEGRATIONS_OPENAI_API_KEY`,
  `AI_INTEGRATIONS_ANTHROPIC_API_KEY`, `OPENAI_API_KEY`), Google and Apple
  OAuth client secrets and the Apple private key, `HCAPTCHA_SECRET`
  (retired, not rotated — Turnstile replaces it in Phase 5 with fresh
  keys), `PEXELS_API_KEY` (retired with Pexels, Phase 4), `CRON_SECRET`,
  `IP_HASH_SALT` (a new salt invalidates old IP hashes, which is fine on a
  fresh database), `ADMIN_API_KEY` (deleted from the code in #455; the stored secret is
  removed, not rotated),
  `SENTRY_AUTH_TOKEN` and both DSNs, `PROJECTS_TOKEN` in CI, the Cloudflare
  API token behind the Worker deploy, and any PostHog project key once
  Phase 16 issues one. Object storage needs no key: it authenticates through
  the Replit sidecar (`objectStorage.ts:16-25`), so its exposure is the
  Repl's own identity. Sessions are database rows holding random tokens
  (`auth.ts:139`), so the fresh production database of Phase 3 revokes every
  existing session by construction; the dev database's sessions are purged
  in the legacy fixture. Each rotated secret lives only in the environment
  settings — never in the repo, the plan, or chat; the old value is revoked
  at the vendor, not merely replaced.
- **Depends on:** Phase 4 (smaller surface); Phase 3 (fresh database,
  which does the session revocation).
- **David's batch:** `ADMIN_API_KEY` fate settled — deleted (David,
  2026-11-21, superseding "scoped" of 2026-10-13; done in #455); Mythos lane
  shape — a session he switches (recommended: a dispatched role inherits
  whatever safeguards the dispatching tier has) or a dispatched role.
  Rotation itself is his action
  where only he holds the vendor dashboard (Stripe, Resend, Google, Apple,
  Cloudflare, Sentry, OpenAI/Anthropic): I write the ordered checklist with
  the exact place each key is set; he turns the keys and pastes nothing to
  me.
- **Exit evidence:** `/security-review` report with no open highs; each item
  verified on the deployed origin; the Cloudflare record committed, with
  every setting walked and each dependent check's output quoted; the rotation checklist with every row
  ticked and the old key confirmed revoked at the vendor (the app boots and
  a smoke journey passes on the new set, and a request signed with an old
  Stripe webhook secret is rejected).
- **Tier:** sensitive. **Lane:** Operations and money; **gate for Seed (18)** — no open highs before any real account exists.

### Phase 16 — Analytics and operations

- **Outcome:** David can see the funnel, hear about failures, and pause
  writes without a takedown.
- **Scope:** GA4 configured (measurement ID in the deployment) and PostHog
  added, both fed by one event call; the funnel event list; cookie notice
  hook for Phase 14; Sentry alerts to David and a Sentry uptime check;
  alerts for the failures that throw nothing — a background job stopped or
  wedged (the queue-health plan's alert phase, #288, is the vehicle),
  payment webhooks failing, spend that could not be recorded — by a channel
  that does not depend on the database (amendment v8); **read-only mode**;
  deploy and migration policy for zero-window releases; the API-restart
  investigation from 2026-10-04 closed.
- **Depends on:** Phase 1.
- **David's batch:** none beyond the approved vendors.
- **Exit evidence:** funnel visible in PostHog from a scripted journey; a
  fault-injection afternoon on the deployed site, not a programme
  (amendment v8): one injected fault per row 8 source, including a worker
  killed mid-render, the image engine's key revoked and the Stripe webhook
  endpoint broken, with three records per fault — whether the alert reached
  David and how long it took, how the product degraded against its design,
  and whether recovery needed a human (measured and reported; no deadline or
  automatic recovery is required); read-only mode exercised live.
  *Both moved to Phase 18's readiness check (the Seed readiness pass) by
  the Phase 16 plan's amendment 6 (David, Q33: 1, 2026-11-24); Phase 16
  closes without them, and row 8's proof stays open until Seed.*
- **Tier:** internal/product. **Lane:** Operations and money, early.

### Phase 17 — UX polish pass

- **Outcome:** every user journey feels finished; the final polish is as
  close to right as it can be before launch.
- **Scope:** a journey-by-journey review with the design skill, prioritised
  by David's walk-through; render-progress experience (D8); upgrade moments;
  empty states; error messages that say what to do next.
- **Depends on:** Phases 5–9, 12.
- **David's batch:** the walk-through itself (his judgement is the work).
- **Exit evidence:** David's acceptance per journey.
- **Tier:** product. **Lane:** closing.

### Phase 18 — Seed

- **Outcome:** a small trusted group is submitting facts and making memes
  from them on a fresh production database, behind an invite gate; David is
  moderating every fact through the full pipeline from the rebuilt console.
- **Scope:** invite gate on registration and participation (public meme
  pages and previews stay public — S1); the Invites screen; the production
  reset executed (Phase 3); **the full readiness bar checked** (rows 1, 2, 4,
  5, 6-dispositions, 7, 8, 9; row 3 in test mode); go/no-go; the content push
  to **50 approved facts** by invited users; the moderation stress test;
  seed users making and sharing memes (photos, likeness consent, reports all
  real from day one); the Sentry feedback widget stays. Stripe stays in test
  mode, and only accounts an admin allows may make test purchases (#1604).
- **Depends on:** 2–17 complete except Phase 10's live-mode items, which are
  due before Soft launch's first payment (Q15).
- **David's batch:** the invite list; whether production keeps any admin
  override; go/no-go.
- **Exit evidence:** 50 approved facts; every seed fact rendered and at least
  one meme made from it; what Seed taught us, each item dispositioned.
- **Tier:** product. **Lane:** closing.

### Phase 19 — Soft launch

- **Outcome:** a wider invited group uses the whole loop; the real-data
  verification pass has run on production; money is real (Q15).
- **Scope:** wider invitations; the real-data pass (every live-lane UAT step
  run on the real database); live Stripe, real cards only (Q15, David,
  2026-12-04; #1604): the live configuration verified on the deployed site
  (account, monthly price, credentials, webhook, boot guard) and retained
  test purchases proven unable to grant live benefits, before the first
  payment; the launch watch observing the first genuine payments;
  reactions, comments and reports under real use; the lessons list
  dispositioned; readiness rows re-checked.
- **Depends on:** Phase 18 and its lessons.
- **David's batch:** the wider invite list; go/no-go.
- **Exit evidence:** the real-data pass recorded; test-mode lifecycle
  evidence complete (S7); live configuration verified and the first genuine
  payments and their entitlements observed and recorded; nothing in the
  lessons list left undispositioned.
- **Tier:** product. **Lane:** closing.

### Phase 20 — Full launch (US)

- **Outcome:** the gate is off, money stays real (live since Soft launch,
  Q15), the site is watched, and the
  geography policy is enforced: everyone admitted except the GDPR
  territories (EEA and UK) and OFAC-sanctioned countries (S9, settled;
  Phase 14).
- **Scope:** live Stripe configuration re-verified on the deployed site
  (first verified before Soft launch's first payment, Q15); geography blocks on with
  the origin-bypass proof (S8); marketing list at scale; Sentry widget
  removed; readiness rows re-checked in their full-launch column; go/no-go;
  publish; the launch watch observing payments under open registration;
  rollback.
- **Depends on:** Phase 19; Phase 15 green on the current head.
- **David's batch:** go/no-go; the date.
- **Exit evidence:** every readiness row green in the US column; the first
  week's incidents handled from the dashboard; payments and their
  entitlements under open registration observed and recorded.
- **Tier:** product. **Lane:** closing.

### Phase 21 — Full launch (Global)

- **Outcome:** the service is offered outside the US with the obligations
  that brings met deliberately.
- **Scope:** GDPR readiness — self-service data export, cookie consent, the
  EU-representative question, vendor data-processing terms, Privacy Policy
  additions — ~~with counsel~~ (v13: no counsel before any stage,
  `decisions.md`, 2026-12-03); geography blocks lifted region by region; any
  per-region payment or tax configuration in Stripe.
- **Depends on:** Phase 20. ~~Counsel.~~ (v13)
- **David's batch:** which regions, in what order; the EU-representative
  decision.
- **Exit evidence:** the GDPR checklist signed off by David (v13); a block
  lifted and verified at the edge per region.
- **Tier:** sensitive (legal). **Lane:** closing.

## 4. Readiness criteria, by stage

The full bar holds before Seed (S6). Later columns show what is *added* at
each stage; nothing earlier is relaxed. A requirement awaiting execution
stays visibly outstanding and never becomes an earlier stage's pass.

| # | Criterion | Seed | Soft | Full (US) | Full (Global) | Payment mode |
|---|---|---|---|---|---|---|
| 1 | Scope approved; every route/screen in it or removed | must | — | — | — | — |
| 2 | Production built from code; backup + media restore rehearsed | must | — | re-verified | — | — |
| 3 | Stripe lifecycle + adverse events proven (S7 split) | test-mode proof complete; test purchases for admin-allowed accounts only (#1604) | live config verified before the first payment; genuine payments watched (real cards only, Q15) | re-verified; genuine payments watched | per-region config | per column |
| 4 | AI calls recorded and checked against the bills; tripwire and stop exercised (Q5: 1) | must | — | re-verified live | — | — |
| 5 | Security review, no open highs; Cloudflare settings audited (v11) | must | — | green on current head; Cloudflare re-audited | — | — |
| 6 | UAT dispositions complete; real-data pass | dispositions | real-data pass done | — | — | — |
| 7 | Compliance package live; safety path usable; DMCA agent registered | must | — | — (v13: ~~counsel signed~~) | GDPR checklist signed by David | — |
| 8 | Alerts from five sources, each proven by injected fault; uptime, read-only mode, rollback | must | — | — | — | — |
| 9 | UX polish accepted; catalogue and render sample accepted | must | post-Seed fixes | post-Soft fixes | — | — |
| 10 | Runbook and go/no-go read against this table | Seed go/no-go | Soft go/no-go | US go/no-go | Global go/no-go | — |
| 12 | Accessibility (v14): keyboard before Soft, WCAG 2.2 AA on customer surfaces before Full (US); each go/no-go flips the guard's `launchStage.json` | — | guard in required CI; keyboard journeys pass; no keyboard baseline entry | WCAG 2.2 AA; baseline empty; criterion map; statement live | — | — |

## 5. Dependency summary

```
1 Define → 2 Verification (prerequisite; nothing product starts before it)
├─ Foundations: 3 Data & envs ∥ 4 Cut & prune
├─ Product:     5 Account → 6 Loop → 7 Image → 8 Engine ; 9 Community
├─ Ops & money: 14 Compliance ∥ 16 Analytics/ops ∥ 10 Membership → 11 Spend ; 12 Email ; 15 Security ; 13 Admin
└─ Closing:     17 Polish → 18 Seed (full bar: 3, 11, 13, 14, 15 and every product phase)
                           → 19 Soft launch → 20 Full launch (US) → 21 Full launch (Global)
```

## 6. David's decision batches (when each is asked)

- **Phase 2:** fixture scrub scope; #566 plan.
- **Phase 3:** production reset moment; unseedable config found.
- **Phase 5:** fate of a deleted user's contributions; consent wording.
- **Phase 6:** reactions/heat weighting; creator-page contents.
- **Phase 7:** aspect ratios; options per fact and the approval minimum; watermark.
- **Phase 8:** the engine winner.
- **Phase 9:** trust-gate N; report categories; takedown SLA.
- **Phase 10:** price; allowance; messaging.
- **Phase 11:** ~~ceilings~~ (reframed as a ledger, 2026-11-30); what the stop refuses (every new paid AI call, Q1: 1); the tripwire's level ($25 of unpaid spending a day).
- **Phase 12:** ~~cadence; welcome copy~~ (settled 2026-12-02: daily at 08:00 New York, Q1: 1, Q6: 1; the welcome as drafted, Q5).
- **Phase 13:** dashboard contents (from a mock-up).
- **Phase 14:** NCMEC path; retention; ~~counsel's returns~~ (v13) (S9 settled: block only GDPR territories and OFAC countries).
- **Phase 15:** ~~`ADMIN_API_KEY` fate~~ (deleted, 2026-11-21); Mythos lane shape (session vs dispatch); turning every vendor-held key on the rotation checklist.
- **Phase 18–21:** invite lists; go/no-go per stage; the US date; the Global region order and the EU-representative decision.

## 7. Risks and accepted trade-offs

- **Length.** Twenty-one phases is honest, not padded; the alternative is
  phases too big to review. The factory freeze keeps capacity on them, with
  one named exception: handbook work a launch phase needs and a second app
  would need identically.
- **Seed is not a shortcut.** Holding the full bar before Seed (David, S6)
  means the first real user arrives late and safe rather than early and
  exposed; the cost is calendar, deliberately accepted.
- **Live payments are observed, not rehearsed** (S7): the first adverse
  outcome against real money happens with a real customer, under watch,
  with a demonstrated repair path.
- **Real-data blind spot** is closed by Phase 3's fixture and Phase 18's
  pass, not by CI.
- **Engine churn.** Phase 8 may change the compiler; the split is kept.
- **Legal residual.** Phase 14 reduces exposure. No law firm reviews it
  before launch, accepted by David (v13); counsel's review, and the last
  word, wait for real revenue (`launch-definition.md`, *Deferred to counsel,
  after revenue*).
- **Spend.** Phase 11 is a gate because a solo founder cannot absorb a
  runaway bill. It is a ledger and a tripwire, not a ceiling (David,
  2026-11-30): the tripwire takes about a minute and a half to act, calls
  already running finish, and spending on purchased credits never trips it,
  so a card thief's pack is guarded by Stripe's fraud screening, not by it.

## 8. Out of scope (post-launch)

Video on the image pipeline; Legendary Pro; NSFW mode; beta overlay rollout;
annual/lifetime; public growth surfaces beyond the loop; R2; new content
formats; speech-bubble work beyond the moderation-side finish (Phase 7);
enrichment version rollback. (Data export and GDPR readiness are now Phase 21, not out of scope.)
