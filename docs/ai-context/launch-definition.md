# Launch definition

> **What "launch" means for Overhype.me, in checkable terms.** The feature set
> that ships, the explicit cuts, the readiness criteria a go/no-go is read
> against, and the four stages the launch runs through. Agreed with David at
> the scope-of-work gate of #628 (2026-10-05, after an item-by-item walk of
> every feature in [`launch-feature-inventory.md`](./launch-feature-inventory.md))
> and approved with the parent plan on 2026-10-07. This file is the launch
> *definition*; the parent workstream #628 carries the phased plan that makes
> it true, and each phase's own issue carries its progress. When this conflicts
> with an older note, this wins; when a phase changes a decision here, the
> change is recorded in [`decisions.md`](./decisions.md) and this file is
> updated in the same PR. The one document above it is the approved
> [product strategy](./product-strategy.md) (2026-11-11), which this file now
> follows.

## Why it exists

Until 2026-10 the repository had no definition of launch: the direction named
launch-critical *directions* with no finish line, and the roadmap's pre-launch
section held two items. Of the fifty merges to `main` after 2026-08-15, eight
touched the product; the rest built the software factory. The factory is good
enough to use. This definition is what it is pointed at.

## Four launch stages, one feature set

The feature set below is built once and launched in four stages. **The full
readiness bar holds before Seed** (David, 2026-10-06: *"There's no reason to
seed prior"*); later stages add evidence, never relax a requirement.

- **Seed.** The full launch build on a **fresh production database**, behind an
  invite gate on registration and participation. Public Overhype pages and
  previews stay public, so the share loop can be rehearsed. A small trusted
  group submits facts **and makes Overhypes from them** ("part of the testing to
  see how their submitted facts end up looking"); David moderates every fact
  through the full pipeline. Target **50 approved facts**, every one submitted
  by a real user who is not David: no CSV seeding (*"I really want every fact
  attributable to a real user who isn't me"*). Stripe stays in test mode, and
  only accounts an admin allows may make test purchases (#1604; David,
  2026-12-04: *"lock down the site from now through seed"*).
- **Soft launch.** A wider invited group uses the whole loop; the real-data
  verification pass runs here. **Money is real from here: Stripe is in live
  mode and takes real cards only** (Q15, David, 2026-12-04: *"Once we get to
  Soft Launch, we'll only allow real cards"*), under the evidence split below.
- **Full launch (US).** The gate comes off. Stripe stays in live mode under
  the evidence split below. Geography: **everyone is admitted
  except the GDPR territories (the EEA and the UK) and OFAC-sanctioned
  countries** (David, 2026-10-07: *"I'm happy to have users from anywhere
  other than GDPR and OFAC countries"*), enforced at the deployment edge and
  proven unbypassable through any other public origin. Terms name the
  admitted territories.
- **Full launch (Global).** GDPR readiness lands (data export, cookie consent,
  the EU-representative question, vendor data-processing terms) and the
  geography blocks come off region by region.

## Two reversals of the written direction

Both are David's, recorded in `decisions.md`:

- **Video is deferred.** The direction had called video-pipeline maturity
  launch-critical. The video pipeline, legacy one-shot path, PuLID stage and
  video engines are **deleted** and video is rebuilt post-launch on top of the
  image pipeline.
- **Open Graph previews are launch-critical**, for Overhype pages *and* fact
  pages. The direction had filed sharing polish under deferrable.

## What ships

**The loop (rebuilt properly, "as much time as necessary"):** name and
pronoun personalisation; share-link personalisation; **"make this about you"
on every shared Overhype page**; share by every modality including email (#374
fixed: *"Sharing by email is critical. Any modality for sharing should be
supported because growth is what will make the site valuable"*); working Open
Graph previews for Overhype pages (#592) and fact pages; public creator pages;
reactions (👍 🔥 😂 ❤️ 🤯, several per person per item since #1625, 👎 alone) with a time-decayed "heat"
driving Trending and the hero pick, while the Wilson score on thumbs stays the
all-time ranking (the heat weighting is David's sign-off in the loop phase's
decision batch, #628 Phase 6 — not yet decided); "load more" on the feed if launching with more than ~50
facts; search, with the user's own search history shown on the search screen;
the leaderboard all-time only, dead pills removed.

**Account:** local, Google and Apple sign-in (Apple verified working);
provider linking; password reset; email change with verification; **a
verified email gates every authenticated action** (provider-verified emails
count); one onboarding path for every sign-in method; pronouns chosen on the
device carried through OAuth sign-up, and the default is never "he/him";
your own photo as your picture, for every member (the generated avatars and
the Legendary photo avatar were removed 2026-11-23, Issue #849; [the rule](accounts-and-auth.md#a-members-picture)); "My content" listing every
upload and generation with per-item delete; **self-service account deletion**
that never destroys legally retained safety records; an age gate (18+ for an
account, decided in the compliance phase: Issue #1030 Q3, 2026-11-17);
Cloudflare Turnstile replacing hCaptcha at registration, submission, comments
and share-by-email; marketing consent at sign-up; account suspension.

**Facts and community:** submission; AI tokenising, duplicate check and
hashtag suggestions; thumbs rating; **comments rebuilt** as the hybrid
(verified email, first comments held behind a trust gate, per-account rate
limit, report button, AI pre-screen wired in, AI-assisted moderation);
report/takedown on facts, Overhypes and comments (*"my defense against any type of
litigation is that I'm the platform. Takedown is part of that"*); author
notifications; library tabs.

**Image Overhypes:** the builder wizard (legacy builders deleted). Free tier =
**text facts personalised to anyone, your own uploaded photo behind a fact,
and one AI picture per verified account**; no templates, no stock photos, no
user-facing text-to-image, and no pictures of generic people as Overhype
backgrounds. **AI pictures of a real person** (yourself or a friend) cost
Hypium, from the engine matched to the look
([product strategy](./product-strategy.md#pictures-and-engines)). Each
fact shows **an example picture for each approved gag** (its male one; female
and pet examples are optional and not shown,
[decision](./decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346)), and a fact may carry up to three approved gags ([product strategy](./product-strategy.md#gags-and-examples)).
Gags are their own records, since plan `docs/plans/PLAN_THREE_GAGS.md`, each
approved by its examples since plan
`docs/plans/PLAN_GAG_EXAMPLES.md` (2026-11-15), the male one required and female and pet optional since 2026-11-28 ([decision](./decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346)); additional gags are optional, and **where a
fact has more than one available gag the user picks which one their AI picture
uses** — launch Phase 7 builds that picker with the user AI-picture flow, and
anything that draws without a picker uses the fact's default gag (David,
2026-11-14).
A friend's photo in an AI picture (Someone Else, `PLAN_OVERHYPE_WHO.md`) is
built and working before launch, and **is on at launch**, limited to the
United States (Q35: 1), on David's judgement with no counsel review and with
every protection that can reasonably be built ([2026-12-03 decision](./decisions.md#2026-12-03--no-law-firm-before-launch-counsel-waits-for-real-revenue-a-friends-photo-is-on-at-launch);
[product strategy](./product-strategy.md#a-friends-photo)); its protections
are their own workstream; there is no switch today, so the US limit and the
protections are built before launch, not switched on. Photo upload accepts PNG and HEIC; caption and split
caption; speech bubbles **finished** on the moderation side; style presets
reviewed against the engines chosen by look; private Overhypes read from the entitlement
grid (#395 fixed); hearts respect visibility (#375 fixed); only a user's own
uploads or creations are offered to them as personal media; a fact's example
pictures are shown, not offered as backgrounds (generic, no faces by
construction — the inventory's D9 boundary); anonymous visitors browse,
personalise text and see examples but render nothing, and download, save and
share need a verified account; budget-reached states.

**Paying (no existing purchases to honour):** one **Hypium** balance that never
expires (Hy after a number; the code calls it a credit); a **Hypium pack**
anyone can buy, $2.99 for 10 Hy, several in one checkout; and **membership**,
$4.99 a month with 20 Hy or $39.99 a year with 240 Hy up front, which carries
the perks: private Overhypes, the branded watermark removed (free downloads carry
one), no ads, the Overhype limit lifted and a monthly redo. The balance is shown
wherever Hypium is spent. These are the launch prices adopted on 2026-12-12
(Q48: 1), built by Phase 17 plan 2
([product strategy](./product-strategy.md#what-is-paid)); the Seed buys them
with test cards. Early access, ad-free
and priority rendering are grid rows with nothing to gate yet; the beta
opt-in overlay that would give "early access" something to show is
post-launch (see the cut list). **The entitlement grid is the definition.** Checkout, confirm,
cancel, reactivate, portal, payment history, grace window, refunds and
disputes; `livemode` on every entitlement source with all pre-existing rows
treated as test-mode; the automatic daily check against Stripe, which replaced the operator-run reconciliation runbook (`membership-entitlements.md`, *The daily check against Stripe*; decisions.md, 2026-12-03); the Stripe
account boot guard. "Legendary Pro" (stronger, costlier models) is a future
tier; the tier list, grid and Stripe tagging stay additive.

**Email (Resend; consent, preferences, tracking and unsubscribe built around
it):** verification, email change, password reset, approve/reject notices,
payment notices, access-revoked notice, admin notifications, welcome email,
**Fact of the Day free for every opted-in user** with share and
make-your-own links, unsubscribe on every list email, the share-by-email
invite.

**Admin console:** the Dashboard **rebuilt with intention** as an operations
home (moderation front and centre, the counts David must act on, the
testing-harness controls removed); Facts; Users with suspension; Moderation
(pipeline intact, **UI/UX rebuilt** once the core functionality is locked,
with keyboard review and batch render approval; the AI-assisted triage
suggestion was removed on 2026-12-05, Issue #1607); Billing;
Refunds & Disputes; Config, since removed (2026-12-07, Issue #1707: its one lever is on Billing, the rest is code); AI Settings,
read-only (the Engines page went on 2026-11-14: every engine and AI setting is in
code, per [decisions.md, 2026-11-14](./decisions.md#2026-11-14--the-stored-ai-settings-and-the-engines-table-are-deleted-a-read-only-page-shows-the-values)); Taxonomy Health, since cut ([`docs/retired/README.md`](../retired/README.md));
Features, read-only; Email Queue; Queue Health; the Eval page, where engines and prompt wordings are evaluated (admin-only); Help,
plus a **user-facing help/guide derived from the same Manual source** on every
user page; and four new screens: **Reports/takedown queue, Invites, a
Read-only mode switch, Safety**.

**Safety and legal (no law firm before any stage; [2026-12-03 decision](./decisions.md#2026-12-03--no-law-firm-before-launch-counsel-waits-for-real-revenue-a-friends-photo-is-on-at-launch)):** Terms,
Privacy, DMCA policy and agent registration (David registers), repeat-infringer
policy, community guidelines, likeness consent at upload, marketing and cookie
consent, the NCMEC reporting path (registered, with automated filing through
NCMEC's API and the manual form as its fallback), evidence retention per
statute with a purge job, data rights (deletion now; export with GDPR
readiness), the geography policy above. The legal pages as built and approved
by David are the launch versions. What sanctions compliance needs beyond the
geography block is answered "the geography block only" for launch (OFAC
designates people and entities as well as countries; whether party or payment
screening is needed is on the deferred list below).

**Analytics and ops:** GA4 (measurement ID set) plus **PostHog**, fed by one
event call and a defined funnel event list; Sentry alerts routed to David and
a Sentry uptime check; alerts for the failures that throw nothing — a
background job stopped or wedged (the queue-health plan's alert phase, #288),
payment webhooks failing, spend that could not be recorded — reaching David by
a channel that does not depend on the database; a read-only maintenance mode
instead of takedowns; migrations written backward-compatible so deploys need
no window. Row 8 below is proven by a fault-injection afternoon on the
deployed Seed site: one injected fault per alert source, including a worker
killed mid-render, the image engine's key revoked and the Stripe webhook
endpoint broken, each scored on whether David was told, how fast, and whether
recovery needed a human (David, 2026-10-27).

## Cut, deleted or deferred

Deleted features keep a `pre-cut/<feature>` git tag and a row in the ledger
[`docs/retired/README.md`](../retired/README.md), plus a lessons page
`docs/retired/<feature>.md` only where a rebuild would otherwise rediscover
something, so nothing is lost with the code (David, 2026-10-06: *"don't want
to throw the baby out with the bathwater"*; the record's shape, David,
2026-10-21: [decision](./decisions.md#2026-10-21--a-cut-features-record-is-a-ledger-row-plus-a-lessons-page-only-where-a-rebuild-needs-one)).

Video (pipeline, legacy path, PuLID stage, video engines); PuLID everywhere;
lifetime as a new sale (annual returns at launch, with Hypium —
[product strategy](./product-strategy.md#what-is-paid)); Zazzle/merch and the Affiliate screen; Video
Styles; templates; stock photos and **Pexels entirely**; the standalone
hashtags page; dead admin files; Debug mode; route-visit counters; the tester
role (gone from the docs; the invite gate is the Seed gate, and a beta
overlay follows post-launch); NSFW mode is post-launch (the audience flag and
verified-adult state are designed now, nothing ships); Legendary Pro; data
export (lands with GDPR readiness at Global); public growth surfaces beyond
the loop; R2; new content formats; multi-role RBAC; new vendors beyond PostHog
and Turnstile.

**Not cut, though once listed here:** the dev-admin-login backdoor and its
wordmark triple-tap. They stay through Phase 4, and Phase 15 redesigns them as
a safe, easy admin entry (David, 2026-10-21;
[decision](./decisions.md#2026-10-21--the-dev-admin-login-backdoor-stays-through-phase-4-phase-15-redesigns-it)).

### Deferred to counsel, after revenue

No law firm reviews anything before any launch stage, and counsel's review
waits for real revenue ([2026-12-03 decision](./decisions.md#2026-12-03--no-law-firm-before-launch-counsel-waits-for-real-revenue-a-friends-photo-is-on-at-launch), which names the trigger). Until then these are
answered conservatively by what is built, and none holds a stage back. The
research leads behind them are `docs/plans/research/phase14-compliance/`.

- The four legal texts as a whole, and the disputes clause (New York courts, no
  arbitration; Phase 14 Q10).
- A friend's photo: whether sending it to an image engine is biometric
  collection under Illinois, Texas or Washington law; whether the uploader's
  warranty suffices without the friend approving first; printed cards and
  merch; insurance ([product strategy](./product-strategy.md#a-friends-photo)).
- Sanctions: whether party or payment screening is needed beyond the
  geography block; whether the geography as built (a country rule at
  Cloudflare with no sealed origin, Phase 14 Q20: 3) and approximate
  geolocation (Crimea) are enough.
- Whether a picture hidden on report counts as removed under the TAKE IT DOWN
  Act (`PLAN_PHASE9_COMMUNITY_TAKEDOWN.md`); Phase 9's report forms.
- Whether prepaid Hypium is stored value in any state.
- Retention: a support mailbox end date and providers' ceilings; child-safety
  case rows kept after evidence deletion; a deleted account's id and email
  kept indefinitely in provenance records (`PLAN_IMAGE_TRACING.md`, David,
  2026-11-10).
- Billing: a suspended member keeps being charged; auto-renewal cancellation
  wording.

## Hard gates that used to be waivable

**An approved male example for every offered gag is a hard gate: a fact
cannot go live without it** (female and pet examples became optional on
2026-11-28, [decision](./decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346))
([decision](./decisions.md#2026-11-15--a-gag-carries-a-male-a-female-and-a-pet-example-renders-are-drawn-as-the-moderator-iterates)). There is no "no-example fallback" (David,
2026-10-06: *"I don't think there's any concept of a no-hero fallback on a
fact. We should define a successful fact moderation as having confirmed,
approved hero images. Without them, the fact cannot go live"*; reshaped by the
[product strategy](./product-strategy.md#gags-and-examples), 2026-11-11, to one
unstyled example per approved gag, and on 2026-11-15 to three, male, female and
pet; styled ones are optional, and examples are not re-rendered across the
catalogue or used as Overhype backgrounds). The render-approval waiver is gone.
**Built (plans `docs/plans/PLAN_THREE_GAGS.md` and `PLAN_GAG_EXAMPLES.md`):** a
gag is offered only once a moderator approves its **male** test render as its
example (female and pet ones are optional since 2026-11-28), the database
refuses approved content without it (migration 0177), and Approve for
Production names any gag missing it. Gags approved before example sets are
**grandfathered**: they stay live without one until each has it, which
readiness row 11 requires before Seed (David, 2026-11-15, Q11). Phase 7's publication model decides what
examples public pages show.

## Verification is a prerequisite

The scripted-verification build (Phase 2 of #628, plan on #631) completes
**before any product phase starts**, so every later phase ships with its
mechanical checks scripted and David's share of a UAT is the human residue.
One part runs in parallel instead: the Stripe fake (#566) gates only
Phase 10, membership (David, 2026-10-08). The four-lane model:
a CI test for an invariant; a scripted proof with evidence, re-runnable on
demand; a live check on the deployed origin; and David's judgement. Only the
first enters the per-PR gate. Every remaining UAT step maps to one of four
dispositions — automated assertion, recorded environment check, launch
acceptance journey, or deferred with its feature — and **a deferred step is
never a pass**. Paid paths are evidenced with ordinary free and paid test
accounts, never admin-only evidence (admins are exempt from the budget gate).

KITT-shaped parts of that build (lane tags, the acceptance workflow, the
readiness table as a reusable artefact) land in KITT so a second app
inherits them: the one named exception to the factory freeze that otherwise
holds during launch work. `/maintenance` continues through the freeze.

## Readiness criteria, by stage

Each stage's go/no-go reads this table. Later columns show what is *added*;
nothing earlier is relaxed. A requirement awaiting execution stays visibly
outstanding and never becomes an earlier stage's pass.

| # | Criterion | Seed | Soft | Full (US) | Full (Global) | Payment mode |
|---|---|---|---|---|---|---|
| 1 | Scope approved; every route and admin screen in it or removed (the record: [`launch-route-scope.md`](./launch-route-scope.md)) | must | — | — | — | — |
| 2 | Production database built from code alone; backup **and media** restore rehearsed with recovery time recorded | must | — | re-verified | — | — |
| 3 | Stripe membership lifecycle (monthly and annual) and credit-pack purchase, and every adverse event (failed payment, cancel, refund, dispute, duplicate/out-of-order webhook, interrupted processing) proven **in test mode** with the automatic daily check against Stripe demonstrated (it replaced the reconciliation runbook: `membership-entitlements.md`, *The daily check against Stripe*; decisions.md, 2026-12-03); retained test purchases shown unable to grant live benefits after the mode switch; live account, price, credentials, webhook and boot guard verified on the deployed site; genuine live payments observed under the launch watch; `livemode` recorded; unused CI Stripe secrets removed | test-mode proof complete; test purchases limited to accounts an admin allows (#1604) | live configuration verified before the first payment; genuine payments watched (real cards only, Q15) | re-verified; genuine payments watched | per-region configuration | per column |
| 4 | Paid AI calls are recorded and compared with the providers' bills, within the limits accepted in Q4 and Q6; the tripwire and the stop exercised on the deployed site | must | — | re-verified live | — | — |
| 5 | `/security-review` on the launch scope with no open highs; `ADMIN_API_KEY` scoped (no password reset through it) or gone (gone since #455, [`decisions.md`](./decisions.md#2026-11-21--admin_api_key-is-deleted-not-scoped-admin-actions-need-a-signed-in-admin)); `sharp` upgraded or mitigated; CSP enforced on the API and on the web app (after a report-only period); HSTS sent once, by Replit's front end ([`decisions.md`](./decisions.md#2026-12-03--replits-front-end-sends-the-sites-one-hsts-header-the-app-sends-none-issue-1306-q21-1), Issue #1306 Q21: 1; Cloudflare's setting stays off); `pnpm audit --prod` shows no High or Critical; the old production dump's exposure closed by rotation (sessions revoked by the fresh database, that account's password changed), not a history purge; **every credential rotated and the old one revoked**; **every Cloudflare setting audited** against a committed record of what it should be, account-level settings (Turnstile, the OG worker) included, each setting the product depends on measured from outside or on the origin, never read off the dashboard (David, 2026-11-04) | must | — | green on the current head; Cloudflare re-audited | — | — |
| 6 | Every in-scope UAT step has a disposition; the manual residue fits an afternoon; the real-data pass has run on the Repl | dispositions | real-data pass done | — | — | — |
| 7 | Compliance package live (Terms, Privacy, DMCA agent registered, consent flows, age gate, NCMEC path, retention, geography); the safety path usable | must | — | — | GDPR checklist signed by David | — |
| 8 | Alerts reach David from five sources — an unhandled error, the site down, a background job stopped or wedged, payment webhooks failing, spend that could not be recorded — each proven by injecting its fault on the deployed site, recording for each whether the alert arrived and how long it took, how the product degraded against its design, and whether recovery needed a human; uptime check live; read-only mode works; rollback written | must | — | — | — | — |
| 9 | UX polish pass completed across every user journey; David accepts the catalogue and a representative render sample | must | post-Seed fixes | post-Soft fixes | — | — |
| 10 | Launch runbook with a go/no-go that reads this table | Seed go/no-go | Soft go/no-go | US go/no-go | Global go/no-go | — |
| 11 | Every gag offered to users has its male example (female and pet are optional since 2026-11-28): no gag is grandfathered, counted on the production database (`fact_gags` with approved content and `approved_before_example_sets` or `approved_carried_over` set) (David, 2026-11-15, Q11) | must | — | — | — | — |
| 12 | Accessibility (Issue #1596, [`PLAN_ACCESSIBILITY.md`](../plans/PLAN_ACCESSIBILITY.md); David, 2026-12-04, Q1: 1, Q2: 1, Q3: 2): the axe guard runs in required CI over every route and standalone page by construct; **before Soft** every page and admin screen is keyboard-operable — every keyboard journey passes and no keyboard-related baseline entry remains; **before Full (US)** customer-facing surfaces meet WCAG 2.2 AA — the baseline empty, the per-criterion map complete with evidence, the accessibility statement live. Each go/no-go flips `artifacts/overhype-me/e2e/a11y/launchStage.json`, so the guard itself fails while that stage's entries remain | — | guard in required CI; keyboard journeys pass; no keyboard baseline entry | WCAG 2.2 AA on customer surfaces; baseline empty; criterion map; statement live | — | — |
| 13 | The code is proprietary: an all-rights-reserved `LICENSE`. **Not a gate for any stage since 2026-12-22 (David, Q4: 1): the repository stays public until there is real revenue** ([`decisions.md`](./decisions.md#2026-12-22--the-repository-stays-public-until-there-is-real-revenue-going-private-is-no-longer-required-for-seed-issue-2131-q4-1), which names the trigger; the checklist is Issue #2131). What the switch then requires: visibility private on a GitHub plan that keeps the `main` ruleset and the required `Review gate`; CI billable minutes cut and re-measured first, with a spending budget set and its kind (hard stop or alert) recorded (Q2: 1); what replaces or retires code scanning, dependency review and secret scanning decided before the switch; after it, a PR that runs the heavy suites merges through the ordinary workflow with its required checks and Codex review passing, and the Repl's sync confirmed ([`decisions.md`](./decisions.md), 2026-12-16) | `LICENSE` only (done) | — | — | — | — |

**The Stripe evidence split (S7).** Stripe forbids real payment details in
live mode, so the literal live-mode rehearsal of every adverse event is not
available. The accepted limitation is explicit: the live configuration is
verified, but no adverse payment outcome occurs against real money before the
first genuine customer payment. Calling test-mode evidence "live" because the
application is deployed does not satisfy row 3.

## Must not change

- The decisions in [`product-direction.md`](./product-direction.md) *Decisions
  agents should not reverse without David*.
- The child-safety boundary: no admin viewer for quarantined evidence, ever
  ([`legal-safety-moderation.md`](./legal-safety-moderation.md)).
- The 2026-08-28 disposable-production decision, its four excluded row classes
  and its inversion at launch (the fresh production database of Seed is that
  inversion). Its dev-to-production copy route is closed: production is built
  from code and replaced once, by Phase 3's reset (`decisions.md`, 2026-10-28).
- Codex review and the write-gate on every product PR; a UAT per phase.
- No new external vendors without David; PostHog and Turnstile are approved.

## Where the rest lives

- The phased plan, its dependency graph and the decisions David makes at each
  phase boundary: #628. Its approved plan, `PLAN_GET_TO_LAUNCH.md`, is committed
  under `docs/plans/` on `claude/phase2-ai-doubles` and
  reaches `main` with that branch's next pull request; #628 records each
  amendment's digest.
- The approved direction this file follows:
  [`product-strategy.md`](./product-strategy.md) (2026-11-11).
- Every per-item decision from the feature walk:
  [`launch-feature-inventory.md`](./launch-feature-inventory.md).
- The rationale for each reversal and hard gate: [`decisions.md`](./decisions.md),
  entries dated 2026-10-05 to 2026-10-07.
