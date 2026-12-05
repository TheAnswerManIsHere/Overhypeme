# Launch Phase 13 — Admin console

Workstream: #1507 (parent #628). Tier: product (admin), with a sensitive
increment (6). Read against `main` at `5454c5c`.

## Summary for David

*Approved by David on 2026-12-03 with Q9: 1, Q10: 1, Q11: 1 and two changes
of his to the workbench, written in below: "q9 1. They only need a single
render with a dropdown to select male, female, or pet (default male). The
Test Renders tab should be renamed \"Approved Renders\" and be used for the
hero render as well as the stylized renders (at some point we'll want to
have stylized examples of each fact). q10 1. q11 1. Approved".*

1. **Problem.** The admin home shows two totals and some test buttons, so
   nothing tells you what needs you. Trying a gag and seeing its render takes
   a trip between two steps. There is no way to invite seed members, no help
   for members, and most settings are editable rows that belong in code.
2. **What you get.**
   - **A dashboard as drawn:** the status strip; "Needs you" in your order,
     each row with its age and a button; the pipeline by stage; the eight
     numbers, Overhypes included; spending today; and a Seed invites tile
     you can delete later. The side menu is grouped as drawn, with counts.
   - **A gag workbench:** edit a gag and draw its render in the same place,
     one render per gag with a male, female or pet choice (male by
     default), and earlier versions beside the new one. Renders still start
     only when you ask (Q9: 1).
   - **An "Approved Renders" tab** in place of Test Renders: each gag's
     approved hero render, where you publish. It is built to hold styled
     examples later.
   - **Renders approved in batches:** one view of finished renders across
     every fact waiting on them; approve the ones you like together.
     Approving never makes a fact live. Publishing several ready facts at
     once is its own explicit step.
   - **Faster triage:** each new fact arrives with the AI's suggested
     verdict and reason. You decide every one, by keyboard.
   - **Invites:** send one emailed, single-use invite per person; see who
     opened theirs and who joined; resend; revoke.
   - **Help on every member page:** a side panel with search, plus
     tap-open "?" tips beside confusing controls. Tips use the help page's
     own words and link to more detail. Each help page also has a public
     address that works signed out or suspended, and ends with "Still
     stuck? Contact us" with the support category selected. Putting
     task-essential limits, rules and credit explanations directly on the
     screen belongs to Phase 17, as you decided in Q12.
   - **A short settings page** holding only what you change during an
     incident (the two daily upload caps, the per-credit spending ceiling,
     Stripe live mode); everything else lives in code, with nothing
     changing value on the way. This is built last, after automatic NCMEC
     filing is live.
3. **What it leaves out.** The Reports page (Phase 9), the invite gate
   itself (Phase 18), members submitting gags, gag testing for video.
4. **Questions for David.**
   - **Q9:** merge the Gags and Test Renders steps into one gag workbench
     (1), or keep both and add editing to Test Renders (2)? Recommendation:
     1. It reverses your 2026-11-21 split, which said to revisit it if
     moderators wanted to change a gag without leaving Test Renders. Astra
     recommends 2 as the smaller change. Either way, gag ideas sit above
     the gags, as you asked. Once a gag has been drawn, new AI ideas never
     replace it or your approval by themselves.
   - **Q10:** the per-engine on/off switch you agreed to keep no longer
     exists; engines moved into code on 2026-11-14. Is the AI pause on the
     Costs page, which stops all paid AI, enough as the incident lever (1),
     or add an off switch per AI step (2)? Recommendation: 1.
   - **Q11:** may a forwarded invite link be used by whoever holds it, once
     (1), or only by an account with the invited address (2)?
     Recommendation: 1. Apple can hide a member's address and Google
     accounts often differ, so 2 would turn real invitees away.
5. **How you'll check it.** Run a morning's moderation from the dashboard
   alone. Take one fact from triage to live in the workbench. Send yourself
   an invite and join with it. Open help on three member pages. Change one
   incident setting.
6. **Costs and risks that are yours.**
   - The triage suggestion is a new paid AI call on each submission. It
     costs cents at Seed volume and stops with the AI pause.
   - Where the dashboard differs from the mock-up:
     - a child-safety case shows how long it has waited, not a legal clock,
       because none is stored;
     - "Friends who opened it" counts opens of shared links (facts, memes
       and Overhypes alike), not distinct people, and reads "not yet
       collected" until it has a week of data;
     - the weeks are counted in UTC days, matching how costs are recorded;
     - a "Needs you" row for payment problems Stripe's daily check could not
       fix, which you asked Phase 10 for, sits beside disputes;
     - payment disputes (memberships and credit packs) are read from Stripe
       when the dashboard loads, with their deadlines.
   - The two generation budgets you agreed to keep were replaced in Phase 7
     (migration 0173) by the per-credit spending ceiling, so that ceiling is
     the lever kept.

## Problem

The admin home (`pages/admin/index.tsx`) shows two totals, two fixed labels
("Admin Access: Active", "Platform Status: Online"), stale quick links and
setup notes, and the Sentry test buttons. What needs David is spread across
seventeen flat menu entries, and only Moderation carries a count.

Moderation's slowest part, in David's words (Q6, 2026-12-03), is *"coming up
with good visual gags and testing how they render to make sure the Overhypes
look good"*. Today a gag is written on the Gags step, where the server
refuses every render (`GAGS_STEP`, `lib/gags/gagStore.ts:269`), and drawn on
the Test Renders step, which has no editor. Each change is therefore a round
trip: Back to gags, edit, approve the gags, draw. A save keeps only the
latest draft (`fact_gags.pending_content`), so comparing versions means
reading the render history one card at a time. Nothing approves more than
one fact at a time, and moderation has no keyboard shortcuts.

Triage shows only a duplicate verdict. No invite exists, no member-facing
help exists, and the generic settings page lists about sixty rows. Most of
them are not levers anyone should pull at runtime, and the settings cache can
store a value older than the last save (`lib/adminConfig.ts`, `loadAll`; its
own comment cites `docs/engineering/deferred-work.md`).

## Direction

`docs/plans/PLAN_GET_TO_LAUNCH.md` §3, Phase 13: one place tells David what
to do now; moderation is fast; users can self-serve help. It is in the Seed
gate, because David moderates every seed fact from the console. The exit
evidence is that David runs a morning's moderation from the dashboard alone,
and that help panels are verified on every user page. This phase makes the
console the place Seed is operated from.

## Product Intent

1. **Dashboard** as in the mock-up David approved (Q4, "as drawn"):
   - **The status strip:** site health, read-only mode, paid AI work,
     background work, Stripe.
   - **"Needs you", most urgent first, in this order:**
     1. child-safety cases needing filing;
     2. urgent reports;
     3. payment disputes needing a response;
     4. facts needing a first pass, with the AI's suggested verdicts;
     5. facts with test renders ready to approve;
     6. facts stuck in preparation;
     7. other reports and held comments;
     8. failed emails.

     A row is shown only when it has something in it, each with its age or
     deadline and a button to the place that clears it.
   - **The moderation pipeline,** counted by stage.
   - **Eight numbers** for the last 7 days against the 7 before (Q5: 1):
     new members, facts submitted, memes made, shared with a friend, friends
     who opened it, **Overhypes** made, paying members, money in against AI
     cost.
   - **Spending today.**
   - **A Seed invites tile**, temporary and built to be removed cleanly.
   - **The side menu,** grouped as drawn (Review, People, Money, System,
     Reference), with counts on the items that need action.
2. **Moderation rebuilt around gags and renders (Q6).** Getting from an
   accepted fact to a gag whose render looks good takes fewer steps and less
   waiting. You try a gag and see its render in one move, compare versions
   side by side, and approve across several facts at once. Triage gets the
   AI's suggested verdict and reason (Q7: 1, suggest only) and keyboard
   review.
3. **Invites screen.** Send one emailed, single-use invite per person
   (Q8: 1); see who joined and who has not opened theirs; resend; revoke.
   Phase 18 switches the invite gate on.
4. **User-facing help on every user page**, generated from the Manual source
   through the existing generator; the Manual refreshed.
5. **Settings into code:** a setting stays editable only if it is an
   incident lever. Everything else moves into code, its rows retired by a
   capture-first migration.
6. **Hardening** from the launch plan:
   - the settings cache reads once per expiry and cannot refill with a value
     older than the last save;
   - every admin input is validated with explicit bounds;
   - the chart library question is closed (below).

## Must Not Change

- The moderation gates:
  - **Reject, with a required reason, is available on every step until a
    fact goes live** (decisions.md 2026-11-17; `canReject`,
    `lib/api-zod/src/moderationWorkflow.ts:123`).
  - The approved reading comes before gags.
  - A gag's renders need a saved scene, gag ideas with status `ok` (failed or
    missing ideas refused with `IDEAS_NOT_GENERATED`, pending with
    `IDEAS_PENDING`) and no fill running (`GAGS_FILLING`).
  - The gag descriptions are required.
  - Every offered gag needs its approved male example before a fact goes
    live (database-enforced, migration 0177).
- **The Safety screen's filing controls and their existing boundary**: the
  published-deployment restriction on production filing
  (`ncmecSubmission.ts`, `productionRefusal` and `clientFor`), the guarded
  switches (`safetyFiling.ts:279`) and the explicit test send.
- **Every test render starts only when an admin asks for it**
  (decisions.md, 2026-11-25). The workbench adds no automatic draw.
- David decides every fact. The AI suggestion never accepts, rejects or
  advances anything (Q7: 1).
- No viewer for child-safety evidence anywhere, the dashboard included. The
  dashboard shows counts and ages, never content.
- What the Safety, Operations, Costs and Reports screens do today.
- What any member is entitled to, before and after the entitlement grid
  moves into code.
- Every setting's effective value on production, at the moment it moves
  into code. A move changes where a value lives, never what it is, except
  where this plan names a change.
- The incident levers stay editable (re-derived below).

## Settled Decisions

- **Q4–Q8, David, 2026-12-03:** the "Needs you" list as drawn; the eight
  numbers with "AI pictures" called **Overhypes**; the rebuild aimed first at
  gags and renders; the AI suggests only; one emailed, single-use invite per
  person; the Seed tile removed after launch.
- **The workflow stages are `triage | reading | gags | test_renders |
  approved | rejected`** (`lib/api-zod/src/moderationWorkflow.ts:25`).
  `moderation-workflow.md` still names the retired `triage_pending …
  production_review` stages and an automatic male render on approving gags.
  Both are stale against the code (`reviews.ts:973-1042`, *"Arriving at Test
  Renders draws nothing"*). Increment 2 rewrites that document.
- **The dashboard reads only counts, ages and statuses that are already
  recorded.** There are three exceptions, each named in Proposed Design:
  - friend-link opens, which are not recorded today;
  - dispute deadlines, read from Stripe;
  - the AI triage suggestion (increment 3).
- **Child-safety rows show time waiting, not a deadline.** No statutory
  deadline is modeled (`ncmec_reports` has `created_at`, and the 90-day
  figure is evidence retention). Inventing one would be a legal claim the
  product cannot back.
- **The chart library is removed, not upgraded.** `recharts` is declared
  (`artifacts/overhype-me/package.json:94`) and imported only by the unused
  shadcn wrapper `src/components/ui/chart.tsx`. The dashboard draws no
  chart. The launch plan's line exists so no advisory-carrying chart library
  ships, and removing an unused one meets that property outright.
- **Settings audit re-derived on 2026-12-03.** The launch plan's 2026-10-30
  lists are stale:
  - Migration 0138 deleted every `*_engine_id`, the engines table and the
    system prompts. **No per-engine on/off switch exists any more.** The
    AI pause (Phase 11, the Costs page) is the incident lever for paid AI.
  - Migration 0173 (Phase 7, "plan §2") replaced the two generation budgets
    and the budget period with **`budget_per_credit_ceiling_usd`**. That
    settled decision covers the agreed scope's "the two generation budgets
    and the budget period stay editable": the ceiling is the lever kept.
  - The agreed scope's "each engine's on/off switch stays editable" names a
    control that no longer exists. Building one is a new mechanism, so it is
    Q10, not assumed.
  - **Prompt-tuner wording versions are out of scope.** They are reviewed
    records, not settings (decisions.md, 2026-11-14), and nothing here
    touches them.
  - Migration 0160 deleted `engine_revision`.
  - Migration 0149 deleted the duplicate threshold.

  The current lists are in Proposed Design, increment 6, and are confirmed
  by David's approval of this plan.
- **Affected-surface inventories, run on `5454c5c`:**
  - **Admin inputs.** The class is every `/admin` handler of every method,
    in every mounted router. A grep cannot establish it:
    `git grep -n -E "router\.(post|put|patch|delete)\(\s*\"/admin" -- artifacts/api-server/src/routes`
    finds **106 write routes in 16 files**, a lower bound that misses reads
    and any other registration form. The existing
    `routes.admin.auth.test.ts` covers `admin.ts` only. So the inventory is
    a walk of the mounted application's router stack at test time
    (increment 6), and the bounds requirement is proven per handler by an
    out-of-bounds request.
  - **Settings readers.** The class is every reader of `admin_config`:
    `getConfig*`, `getAllConfig`, `getPublicConfig`, direct
    `adminConfigTable` reads (`getConfigStringStrict`, `ncmecJobs.ts:68`)
    and dynamic `async_job_<queue>_*` keys (`asyncJobs.ts:285`). The class
    cannot be fully mechanized by one search because of the dynamic keys.
    Increment 6 is therefore scoped from the keys present in the database,
    not from readers: each production row is matched to a reader or
    declared dead, and the migration refuses an unmatched row.
  - **Member pages for help.** The 24 non-admin `<Route path>` entries in
    `artifacts/overhype-me/src/App.tsx` (read 2026-12-03). The help map is
    asserted against the router, so a new page without help fails a test.
- **Boundaries.** Now: items 1–6. Next, after launch:
  - members submitting gags for render credit;
  - gag testing for video;
  - removing the Seed tile;
  - persisting dispute deadlines if Phase 10 adds that column.

  Not here: the Reports page (Phase 9, increment 2) and the invite gate
  (Phase 18).
- **Ceremony.** Full feature ceremony. Migration review for increments 1
  (one counter table), 4 and 6. Legal-safety specialist review for increment
  6's child-safety settings.

## Source-of-Truth Analysis

- **What needs David** has one source per row, each the screen that clears
  it:
  - `GET /admin/safety` `summary.needsFiling`;
  - `entitlement_source_disputes` (open, non-terminal, needing response);
  - `pending_reviews` by `workflow_stage`;
  - comments pending;
  - the email queue's failed jobs (`async_jobs`, queue `email`);
  - Phase 9's report count.

  The dashboard composes them through **one summary endpoint that calls the
  same functions those screens call**, so the dashboard and the screen
  cannot disagree. It never re-derives with its own SQL a state a screen
  already words. Where a screen computes its state in the route rather than
  a function, increment 1 extracts the function and both use it.
- **Settings:** after increment 6, code is the source of truth for every
  moved value. `admin_config` holds only incident levers and running state
  (`ai_pause`, `read_only_mode`, `render_approval_audit_complete_since`, the
  NCMEC switches). The settings page lists exactly the levers, from a code
  registry, never from "whatever rows exist".
- **Entitlements:** the grid becomes a code constant read by `featureAccess.ts`.
  `tier_feature_permissions`, its audit table and `entitlement_grid_revision`
  are retired. The grid version clients poll becomes a code-derived hash,
  which changes only on deploy.
- **A gag's versions:** each render attempt already stores "the gag as
  drawn" (`image_prompt_attempts`, `lib/gags/renderHistory.ts`). The
  workbench's comparison reads that, so a version is a scene that was drawn.
  No new version table is added. A version never drawn is not kept, which
  matches the decision that a save buys nothing.

## Proposed Design

### Increment 1 — Dashboard and menu

- **One endpoint, `GET /admin/dashboard`,** returns the strip, the "Needs
  you" rows, the pipeline and spending. **`GET /admin/dashboard/numbers`**
  returns the eight numbers, which are heavier and load separately so they
  never delay what needs David.
  - Each section carries its own `ok | unavailable` status. One failing
    source shows "couldn't load" in its place and never hides the others
    (async-ui-status.md).
  - The page refreshes every 60 seconds while visible and says when it last
    did.
- **Status strip.**
  - **Site:** `alerts.health.healthy` and ongoing incidents from the
    Operations source.
  - **Read-only mode:** the Operations source.
  - **Paid AI work:** `enforcement.enforcing` from the pause; "unconfirmed"
    shows as amber with words.
  - **Background work:** stuck queues and failed emails.
  - **Stripe:** mode, and whether the payments health part is healthy.
- **"Needs you" rows, in the agreed order.**
  - **Child-safety cases:** count, and the oldest case's time waiting.
  - **Reports:** the urgent categories, then the rest under row 7. These
    rows read Phase 9's count once Phase 9, increment 2 has merged. If it
    has not when this increment is built, the two report rows and the
    Reports menu count are added in increment 3, which comes after.
  - **Disputes needing a response,** memberships and credit packs alike.
    The current-state source is Stripe itself: open disputes whose status
    is `needs_response` or `warning_needs_response`, with each one's
    evidence due date, listed in the current Stripe mode and cached for 10
    minutes.
    - Our records do not answer this question. `entitlement_source_disputes`
      covers memberships only, `credit_purchases.dispute_open` carries no
      status, and Refunds & Disputes lists history.
    - When Stripe cannot be read, the row falls back to our open-dispute
      records (non-terminal membership disputes and packs with
      `dispute_open`), labelled "Stripe not reachable — from our records, no
      deadlines". It is never shown as zero.
  - **Facts at triage:** count and oldest. The AI suggestion summary is
    added in increment 3.
  - **Payment problems Stripe's check could not fix** (Phase 10, increment
    4's admin read, which David asked to see here when approving Phase 10's
    plan on 2026-12-03). This row has a count and the oldest item, links to
    Billing's "Check against Stripe" panel, and sits directly after
    disputes. Beside it is one line for the week's automatic fixes, for
    example "Payments: 3 fixed automatically this week, nothing waiting".
    Whichever of this increment and Phase 10's increment 4 lands second
    wires it, agreed with the Phase 10 session. The read's shape is posted
    on Issue #1494.
  - **Renders awaiting approval** (the agreed "facts with test renders ready
    to approve"): the number of facts with at least one finished, current,
    unapproved render, and the oldest such render's age. The button opens
    "Renders to review". A second, smaller line counts facts ready to
    publish, and its button opens "Ready to publish". Until increment 2
    ships those views, the buttons open the moderation queue filtered to the
    workbench.
  - **Facts stuck:** a failed reading, failed ideas, or a gag fill failed
    for good, from the same state functions the moderation queue uses.
  - **Held comments.**
  - **Failed emails.**
- **Pipeline:** counts and oldest age by `workflow_stage` for pending
  reviews (triage, reading, gags, test renders); the stuck count; facts that
  went live this week.
  - **Each stage is a link** into the moderation queue filtered to it. So
    Reading and Gags, which have no "Needs you" row in the agreed list, are
    one click from the dashboard without changing that list.
- **What each number and row means** (the definitions the build implements
  and the tests check):

  | Item | Source | Meaning |
  |---|---|---|
  | New members | `users.created_at` | accounts created in the window; admin-created accounts excluded |
  | Facts submitted | `pending_reviews.created_at` | submissions received, whatever became of them |
  | Memes made | `memes.created_at` | memes saved, deleted ones included |
  | Shared with a friend | `share_intents.created_at` | share actions taken; an email share is a send, other platforms a click |
  | Friend links opened | `share_link_open_days` (new) | landings on a shared link of any kind (fact page, meme, Overhype) carrying the share marker, once per browser session; "not yet collected" for any day before the counter existed |
  | Overhypes made | the cost ledger's member-delivered count | AI pictures delivered to members |
  | Paying members | active, non-test membership entitlements; `membership_history` | members with a live paid membership now; new and cancelled in the window |
  | Money in − AI cost | the Costs report function: its revenue total and its AI total (`ai.topLineUsd`), each with its completeness indicator | revenue net of refunds, minus AI spend only. **Not** the report's `netUsd`, which subtracts the whole platform ledger. A day whose AI cost is not yet billed, or revenue in test mode, says so, as on Costs |
  | Windows | — | the last 7 whole **UTC** days and the 7 before, labelled "UTC". Costs and delivered pictures are kept as UTC-day totals (`report.ts:250`) and cannot be cut at local midnight, so every number uses the same days. Today is shown separately under spending |
  | Safety row | `GET /admin/safety` summary | cases needing filing; time waiting from `created_at` |
  | Disputes row | Stripe, current mode | above |
  | Triage row | `pending_reviews`, stage `triage` | count and oldest; the AI suggestion summary from increment 3 |
  | Payment problems | Phase 10's admin read | open items, oldest; the week's automatic fixes |
  | Renders awaiting approval | finished render attempts that are the latest for their gag's current content and kind, with no approval | facts with one or more; oldest render |
  | Ready to publish | reviews on the workbench whose every offered gag has its approved male example | count and oldest |
  | Stuck | reading failed, ideas failed, or fill failed for good | count and since when |
  | Held comments | comments pending | count and oldest |
  | Failed emails | `async_jobs`, queue `email`, status `failed` | count and since when |

- **Which increment owns each later piece:**
  - increment 3 adds the AI suggestion summary to the triage row;
  - increment 4 adds the Seed tile and the Invites count;
  - the report rows and the Reports menu count land in increment 1 or
    increment 3, whichever is built after Phase 9, increment 2 merges.

  Until a source exists, its row is **absent**, never shown as empty. The
  increment 1 PR is judged against the rows it owns, not the final surface.
- **The eight numbers,** each a count over the last 7 days and the 7 before,
  in the admin's time zone:
  - **new members:** `users.created_at`;
  - **facts submitted:** `pending_reviews.created_at`;
  - **memes made:** `memes.created_at`;
  - **shared with a friend:** `share_intents`;
  - **friends who opened it:** below;
  - **Overhypes made:** member-delivered pictures, the cost ledger's own
    count;
  - **paying members:** current count, plus new and cancelled in the
    window;
  - **money in − AI cost:** from the Costs report, the same function as the
    Costs page.

  Test-mode revenue is labelled as such, as on Costs.
- **Friend-link opens (new record).** Nothing records a friend opening a
  shared link today (`recipientLink.ts` only builds a query string). Only
  fact-page links carry recipient parameters, and meme and Overhype links
  deliberately carry none (`canonicalShareUrl`, `routes/share.ts:92`).
  - So every share producer adds one fixed, non-identifying marker to the
    link it hands out (`?s=1`): the fact share modal, the meme and Overhype
    share modals, the email invite (`canonicalShareUrl`) and the Web Share
    and copy-link paths.
  - The inventory is every caller of the share-copy and share-URL builders,
    listed by the build from
    `git grep -n -E "canonicalShareUrl|shareUrlFor|navigator\.share|share-intents"`.
    A test asserts each producer's link carries the marker.
  - When any page loads with the marker, it sends one beacon and removes
    the marker from the address bar. `POST /share/opened`, public and
    rate-limited per address, increments a per-day counter. The row is
    `share_link_open_days (day date primary key, opens integer)`, and
    nothing personal is stored.
  - Social previews (the OG router) never fire the beacon, because it runs
    in page script only. The dashboard labels the number "Friend links
  opened": it counts opens, not people. It sends one beacon per browser
  session, held in `sessionStorage`. Before a full week of counting, the
  comparison reads "not yet collected", not zero.
- **Spending today:** today's AI spend, unpaid spend against the tripwire,
  and the month so far, all from the Costs and pause functions.
- **Seed invites tile:** added by increment 4. It is one self-contained
  component and one endpoint, so removing it after launch is a deletion
  with no other change.
- **Menu:** grouped as drawn. Counts show on Moderation, Reports (once it
  exists), Safety, Invites (unopened), Refunds & Disputes and Email Queue.
  Each count comes from the dashboard summary endpoint, one poll, so the
  menu and the dashboard cannot disagree. The Sentry diagnostics move to
  the Operations page unchanged. The stale quick links and setup notes are
  deleted.
- **`recharts` and `components/ui/chart.tsx` are removed.**

### Increment 2 — The gag workbench and batch publishing

Behaviour after the change, conditional on Q9: 1:

- **The Gags and Test Renders steps become one step, "Gags and renders"**,
  between Reading and Approved Renders (below).
  - **The stored stages and their transition stay exactly as they are.**
    `pending_reviews.workflow_stage` still moves `gags → test_renders`
    through today's transition and gate (`approve-visual-concept`,
    `reviews.ts:973-1042`). The gate is unchanged: a saved non-empty
    scene, ideas status exactly `ok` (`IDEAS_NOT_GENERATED` for failed or
    missing, `IDEAS_PENDING` while pending), no fill running
    (`GAGS_FILLING`). What changes is who takes the transition: **the
    first "Save and draw" on a review at `gags` passes that gate and moves
    the review to `test_renders` in the same action**, then draws. There
    is no separate "approve the gags" button. If the gate refuses, nothing
    is drawn, and the refusal shows its usual words.
  - The workbench shows a review at either stage on one screen. Before the
    first draw it reads "Writing gags"; after, "Testing renders".
  - **Automatic pre-fill never reaches render review** (decisions.md,
    2026-11-21, *Fills happen on the Gags step only*). Because the stored
    stage still changes at the first draw, the existing rule holds
    unchanged: once rendering has begun, refreshed ideas, from a changed
    humor note for example, never replace a gag or clear its approved
    example. They arrive as idea cards, applied only by the moderator's
    explicit "use this idea" action. Existing and new reviews behave the
    same, because both pass through the same stages.
  - The `GAGS_STEP` refusal stays as the server's guard: a draw is never
    taken at `gags` without the transition.
  - Production approval's checks are unchanged. That includes every gate
    now on the path: the approved reading, the gag descriptions, the male
    example per offered gag (optional female and pet, decisions.md
    2026-11-28) and `CONCEPT_MISSING`.
- **Layout, top to bottom (David, 2026-12-03):** the **Gag ideas** section
  sits **above** the visual gags. As soon as the workbench opens, it shows
  that ideas are being drafted ("Writing gag ideas…" while pending, failed
  with its retry, or the cards when ready). Each ready card offers its
  existing uses on the gags below: instead of the default gag, as an
  additional gag, or in place of gag N.
- **One card per gag**, below the ideas: the scene editor, its
  speech-bubble and style fields, and **one render window with a subject
  choice: male, female or pet, male by default** (David, 2026-12-03). It
  replaces today's three windows side by side.
  - Switching the choice shows that kind's latest render of the current
    content, or "Not drawn yet" with "Draw". Switching never draws.
  - **"Save and draw"** saves the scene and asks for a render of the chosen
    kind in one action. "Save" alone still draws nothing. Every render
    remains an explicit request (decisions.md, 2026-11-25). "Save and draw"
    is the request.
  - "Approve this render" on the window approves it as that kind's example,
    through the unchanged approval path. The male example stays the only
    one required (2026-11-28).
- **"Approved Renders" tab** (David, 2026-12-03), the renamed Test Renders
  tab. The wizard reads Triage → Reading → Gags and renders → Approved
  Renders.
  - It is a view of what has been approved, not a stored stage. It shows
    each gag's approved hero render (its male example) and any approved
    female and pet examples, the final hashtags editor (moved here from
    Test Renders), and **Approve for production**, with its unchanged
    checks. Batch publishing (below) runs the same action for several
    facts.
  - An unapproved gag reads "No approved render yet — approve one on Gags
    and renders".
  - Its layout keeps a place per gag for **styled examples**. Showing and
    approving those is *next* (David: "at some point we'll want to have
    stylized examples of each fact"; styled examples per look are already
    listed as later in `moderation-workflow.md`). This phase draws and
    stores none.
- **Versions side by side.** Each gag card has a strip of its earlier drawn
  versions: the scene as drawn and its male render, newest first, from the
  render history. Picking two shows them side by side, scene text with the
  differences marked. **"Use this version"** restores an earlier scene as
  the pending change. Restoring is a save, so it draws nothing.
- **Render progress** keeps today's words (queued, drawing, saving,
  retrying, failed, refused) and the 2-second poll, per window. A refusal
  by the engine is final and says so. The cost of each finished render is
  shown once billed, as in the render history today.
- **Batch render approval** (the agreed "approve renders across several
  facts at once"). The moderation queue gains a **"Renders to review"**
  view.
  - It lists every finished render, across all facts on the workbench, that
    is the latest render of its gag's current content and not yet approved
    as that kind's example. Each shows the gag's scene as drawn, the
    version it belongs to and the fact's wording.
  - David selects renders and chooses **"Approve selected"**. Each approval
    goes through the existing per-render approval
    (`POST /admin/facts/:f/gags/:g/approve`, `approveGagRender`) with the
    `attemptId` he saw, server-side, one at a time. The request is
    `POST /admin/gags/approve-batch`, at most 50 renders.
  - A render that is no longer current (the gag was edited, or another
    render was approved for that kind) is refused with that reason. Each
    selection carries the gag's content revision and the current pick that
    David saw. They are compared inside the same locked approval
    transaction, because today's `approveGagRender` checks content but
    would replace another pick of the same content (`gagStore.ts:348`).
  - Results are per render (approved, refused with reason, failed) and as
    an aggregate line.
  - **Approving examples never publishes a fact.** A fact whose offered
    gags all have their male example moves to "Ready to publish", below.
- **Batch publishing.** A second view, **"Ready to publish"**: facts on the
  workbench whose every offered gag has its approved male example. Each
  shows its gags' approved renders as thumbnails, and the facts can be
  multi-selected.
  - **"Publish selected"** runs the existing production approval once per
    fact, server-side, through `POST /admin/reviews/publish-batch`. It holds
    at most 25 review ids, each with the revision the admin saw. A fact
    that changed since is refused, not published.
  - The result is per fact: published, refused (with the reason the single
    path gives), or failed. It is shown per item and as an aggregate line.
  - A partial batch is a normal outcome. Nothing is rolled back across
    facts, because each publication is its own transaction exactly as
    today.
- **`moderation-workflow.md` and Manual chapter 3 are rewritten** to the
  stages and steps as built, the stale ones above included.

If Q9 is answered 2, the steps stay separate. The increment then builds
versions side by side, batch render approval and batch publishing, with gag
ideas above the gags on the Gags step. "Save and draw" exists only on Test
Renders, where it means "save the edit and draw". This adds the editor back
to Test Renders, which the 2026-11-21 decision also removed. So 2 still
reverses half of it.

### Increment 3 — Triage suggestion and keyboard review

> **Amended 2026-12-05:** the AI's suggestion below is removed entirely, with its stored fields and queue (David, Q2: 1 and Q1: 1; Issue #1607; `docs/plans/PLAN_REMOVE_TRIAGE_SUGGESTION.md`). The keyboard review and the report rows stand.

- **The AI's suggestion.** When a submission enters `triage`, a durable job
  asks a text model for a verdict and a one-sentence reason:
  - `accept`, `duplicate`, `spam`, `offensive` or `lame`, the same
    vocabulary as the reject reasons.
  - The duplicate check's verdict is an input, so the suggestion never
    contradicts it silently.
  - The engine, model and prompt are in code (`lib/engines/`). They show on
    the read-only AI Settings page like every other AI step.
  - The call is recorded in the cost ledger under a new kind, "triage
    suggestions", and stops while paid AI is paused.

  Stored on the review: suggestion, reason, model, status `pending | ok |
  unavailable`, when, and **the input it judged** (a hash of the wording and
  of the duplicate evidence), the pattern `duplicateVerdict.ts:94` already
  uses.
  - **A suggestion belongs to the wording David sees.** Editing the wording
    at triage invalidates the shown suggestion ("Wording changed — new
    suggestion coming") and schedules a replacement.
  - A finished job installs its result only if its input hash still matches
    the review's current wording and evidence, and the review is still at
    triage, checked under the review's row lock in the same write.
    Superseded work is discarded and never overwrites newer advice.
  - **It never changes the review's state:** no route acts on it. The
    accept and reject routes ignore it.
  - The triage view shows it with its reason, or "Suggestion unavailable"
    with why (paused, failed, not yet run).
  - Moderation tracks how often David's decision matched it, as a count on
    the queue's header, so its usefulness is visible.
- **Keyboard review** across the queue and every step:
  - `j` / `k`: next and previous fact.
  - `a`: accept at triage.
  - `1`–`4`: reject as duplicate, spam, offensive, lame. A second key
    confirms.
  - `s`: save the focused gag. `d`: save and draw. `e`: approve the focused
    render.
  - `p`: publish when ready.
  - `?`: the shortcut sheet.

  Keys never act while typing in a field. A destructive key (reject) always
  confirms. Keys are shown beside their buttons.
- If Phase 9, increment 2 merged after increment 1 was built, the report
  rows and Reports menu count land here.

### Increment 4 — Invites

- **`seed_invites`:**
  - id;
  - `email` (normalized), unique among invites not yet consumed or revoked;
  - `token_hash` (SHA-256 of 32 random bytes; only the hash is stored, as in
    `email_verification_tokens`);
  - `status` `sent | opened | joined | revoked | expired`;
  - `sent_at`, `opened_at`, `joined_at`, `joined_user_id`, `revoked_at`;
  - `expires_at` (30 days after the latest send);
  - `sent_by`.
- **Sending:** the Invites screen takes one address or a pasted list, up to
  50 at a time. Each address gets its own invite and email, a new kind
  `seed_invite` in class `invite`, so a blocked address is honoured.
  - An address that already has an account is listed as "already a member",
    and nothing is sent.
  - An address with a live invite is listed as "already invited". Resend is
    the way to send to it again.
- **Opened** is recorded when the link is followed (`GET /invite/:token`).
  It is not recorded from the email, so no tracking pixel is added. The
  token is kept in the session through sign-up.
- **Joined:** account creation consumes a valid token atomically (`UPDATE …
  WHERE token_hash = $1 AND status IN ('sent','opened') AND expires_at >
  now() RETURNING`). An invite is consumed once, ever.
  - **Every journey that creates an account consumes it.** Inventory:
    `git grep -n -E "insert\(usersTable\)" -- artifacts/api-server/src ':!*test*'`
    finds three sites: password sign-up (`localAuth.ts:198`), the Google
    and Apple sign-in path (`auth.ts:897`), and the admin's "Add user"
    (`admin.ts:783`), which takes no invite.
  - The consume is one shared function called by the first two, **inside
    the same transaction as the account's creation**. A sign-up that fails
    leaves the invite usable, and an invite is never consumed without an
    account. A test asserts every non-admin creation site calls it, so a
    new sign-in method without it fails.
  - Following the link (`GET`) only marks it opened. Nothing reached by
    `GET` consumes it, so a mail scanner or link preview cannot use up an
    invite.
  - **Who may use it** is Q11. Recommended: whoever holds the link, once.
    The screen shows the joined account's address beside the invited one,
    so a forwarded invite is visible.
  - The invite email is a new kind beside Phase 12's list choices, in class
    `invite`, which honours an address that blocked invites.
  - Until Phase 18, registration without one still succeeds. Phase 18
    adds the refusal by reading the same consume result.
  - A consumed or revoked token's link explains itself and offers normal
    sign-in.
- **Resend** issues a new token, invalidating the old one, and moves the
  expiry. **Revoke** ends the invite at once; a later click explains it.
- **The screen** lists every invite with its state in words, its sent,
  opened and joined dates, and resend and revoke. The dashboard's Seed tile
  shows sent, joined, not yet opened, and joined-and-submitted.
- **Retention.** An invitee who never joins is a person who has not agreed
  to anything. The address is deleted 30 days after the invite expires or
  is revoked, by the existing purge pattern, and the row keeps its dates
  and state. The Privacy page gets one sentence on invite addresses, as an
  editorial version that no account re-accepts (CLAUDE.md, *Pre-launch*).

### Increment 5 — Help for members

- **Member help pages live in the Manual source,** as a `docs/manual/help/`
  section written for members. One page per member surface: what you can
  do here, and the questions people ask. The Manual's operator chapters
  stay as they are.
- **The existing generator** (`scripts/generate-help-content.ts`) gains a
  second output, the member bundle. It has the same validation (links,
  fragments, vocabulary, nothing executable) and the same `--check`
  freshness gate in CI.
  - The member bundle can reach only `help/` pages. A link from member help
    to an operator chapter fails generation, so operator text never ships
    to members.
- **A help control on every member page** opens that page's help in a side
  panel, with search across member help.
  - The page-to-help map is asserted against the router's non-admin routes,
    so a page without help fails a test.
  - The bundle loads only when the panel opens, so member pages get no
    heavier (`helpBundleBoundary.test.ts` extended).
- **The Manual refreshed:** chapters 3 (moderation), 7 (sharing) and 11
  (admin console) are rewritten to match increments 1–4. Every other
  chapter gets a read for statements this phase made false.

**Amendment, approved by David 2026-12-04 (Q12: 2; proposal #1507 comment
7392669721).** Three additions; the fourth proposed item moves to Phase 17.

- **A "?" beside individual confusing controls,** not only the page's help
  control. It opens on tap or click (hover alone does nothing on a phone),
  says two or three sentences, and ends with "Read more" into that page's
  help.
  - The tip's text is a named passage of the member help page; there is
    no second copy, so a tip and its page cannot disagree. A tip naming a
    passage that does not exist fails generation.
  - **Loading:** the generator derives each tip's short passage from the
    same Markdown as its help page and emits it as separately loadable tip
    content. Ordinary pages hold passage identifiers only; opening a tip
    loads its short content; rendering a closed tip loads nothing. Full help
    pages and search content load only through the side panel or `/help`.
    "Read more" opens the corresponding help page in the panel. The
    freshness check covers both outputs.
  - It reuses the admin `FieldInfo` popover's pattern (keyboard reachable,
    Escape closes, labelled for screen readers).
  - Which controls get one is a writing choice made page by page; each tip
    names its passage, and the set of tips per page is asserted against the
    passages that exist.
- **Each member help page has its own public address** under `/help`
  (`/help/<page>`, with `/help` listing them and offering the same search),
  readable signed out, suspended or during read-only mode, as well as
  opening in the side panel. A support reply can link to an answer.
  - The pages render the member bundle only; operator chapters are never
    reachable from `/help`, by the same generation-time refusal.
  - Public help pages are ordinary public pages: they carry the site
    layout and their own page title; an unknown page under `/help` is the
    not-found page.
  - The bundle still loads only on a help surface (the panel or `/help`),
    never in another page's chunk.
  - `/help` takes the same shell exemptions `/support` and the legal pages
    already have: no suspended-account redirect (`setup-redirect.ts`) and
    no name-and-pronouns sheet (`identity.ts`).
- **Every help page ends with "Still stuck? Contact us,"** opening `/support`
  with the category already chosen. Each page names its category, which must
  be one of `SUPPORT_CATEGORIES`, or generation fails. The category is
  selected whether `/support` is freshly opened or already open (its help
  panel's link changes only the query); an already-typed email or message
  is kept.
- **Route inventory (implementation note):** the "24 non-admin routes"
  count above is historical; the router-derived coverage must recognise the
  current forms (literal paths, the creator-page pattern, the generated
  legal routes, the not-found fallback), check redirect aliases at their
  destinations, and exercise each distinct surface `/facts/:id/:sub?`
  renders (fact page, meme builder, Overhype flow).
- **Moved to Phase 17 (UX polish), not built here:** what a member must know
  to finish a task (limits, rules, what a credit buys) is written on the
  screen, not in a tip.
- **Not proposed:** guided tours.

### Increment 6 — Settings into code and the hardening

Built **after Phase 14's automatic NCMEC filing (7b) is live in
production**, and in a migration slot after Phase 9's and Phase 12
increment 4's migrations.

- **Stays editable (the incident levers):**
  - the two daily upload caps;
  - `budget_per_credit_ceiling_usd`;
  - Stripe live mode, with its verified-toggle machinery unchanged.

  Each lever has explicit bounds in code, and the settings page shows only
  these three.
- **Q10's answer decides one addition.** With Q10: 2, each AI step in the
  code catalogue (`lib/engines/`) gets an off switch on the AI Settings
  page. It is stored as running state and read by the step before its paid
  call. A step switched off answers as it does while paused, in its own
  words. With Q10: 1 nothing is added.
- **Running state, off the settings page, on its own screen:**
  - the AI pause and its tripwire level (Costs);
  - read-only mode (Operations);
  - the NCMEC submission switch and environment (Safety);
  - `render_approval_audit_complete_since`.

  These are already written only by their own guarded routes. Increment 6
  removes them from the generic list. **The Safety screen keeps its
  immediate filing control and its environment selector exactly as they
  work today.**
- **The NCMEC environment is left as it is.** The launch plan's
  "per-environment value" is already met by an existing construct: a
  production NCMEC client cannot be created outside the published
  deployment, whatever the database holds (`ncmecSubmission.ts`,
  `productionRefusal` and `clientFor`). The guarded switches add their
  blockers on top. Moving other settings into code does not reinterpret the
  stored filing environment or redirect any filing. Safety's behaviour does
  not change in this phase.
- **Into code,** each at its current production value:
  - **Child-safety and legal:** Arachnid on and fail-open, NSFW fail-open,
    threshold and timeout, the classifier-hits switch, the safety alert
    address. Code holds the value. An incident in child-safety scanning is
    handled by the AI pause or read-only mode, not by loosening a
    threshold.
  - **Machine internals:** email and job retries, delays and retention;
    heartbeat; lease and grace-sweep timings, whose cross-key rules become
    a compile-time-checked constant; purge batches; retention days for
    transient renders, provenance and the restore window; the pricing
    refresh; the fal endpoints.
  - **Product copy and limits:**
    - the share-copy templates;
    - the email from and reply-to addresses;
    - name validation and the denylist;
    - the meme, image and background limits;
    - the member-picture in-progress limit;
    - the daily meme save caps;
    - admin alert switches.
- **Deleted:**
  - keys no code reads: `ai_max_images_per_gender`,
    `name_validation_max_words`, `quarantine_evidence_retention_days`;
  - the legacy `email_max_attempts` and `email_retry_delay_*` seeds, if the
    build confirms they are unread;
  - the two `ncmec_backlog_audit_*` keys, only if the build confirms no
    reader and the legal-safety review agrees. Otherwise they become running
    state.
- **The entitlement grid** becomes a code constant. `featureAccess.ts` keeps
  its interface and its union with the Admin column, and the Features page
  becomes read-only.
  - **Before cutover, the compiled grid is compared with the effective grid
    on production**: every tier × feature cell as `featureAccess` resolves
    it, the Admin union included. This comparison runs through the Replit
    connector, read-only. The migration also refuses if any production cell
    differs from the code constant.
  - Archiving the deleted rows is recovery evidence only. It does not prove
    the grants are preserved; the comparison does.
  - The audit table's history is kept in an archive table before the live
    tables are dropped.
- **No table is dropped in this phase.** Replit's publish applies dev's
  schema to production **before** the new release's migration runs, and it
  carries structure without data steps (`migrations-and-backfills.md`,
  *Replit's publish changes production's schema before the runner does*).
  A drop in this release could therefore remove production's rows before
  the capture runs.
  - So increment 6 keeps every retired table and the `admin_config` rows'
    table structure.
  - Its migration captures, compares and then deletes **rows**: data
    steps, which only the runner performs, after the readers have moved to
    code.
  - Physically dropping the emptied entitlement tables is *next*, in a
    later release, once the capture is verified on production.
  - Evidence covers both paths: a runner-only upgrade from a
    production-shaped fixture, and the Replit path, where the schema is
    applied first and the runner second. Production's rows and audit
    history must reach the archive on each.
- **Capture-first migration**, per key or grid cell:
  - read the production row;
  - compare it with the code value;
  - record both in an archive table (`retired_settings_capture`);
  - **refuse to delete if any production value differs from code**, naming
    each difference.

  So a value David changed on production is never silently reverted: the
  build sets code to the production value, or the plan names the change.
  The migration counts rows moved, matched, deleted and refused. It is
  idempotent: a re-run with no rows changes nothing. Rollback is the
  archive table, from which a restore script re-creates the rows.
- **The settings cache** becomes single-flight with a generation counter, as
  `featureAccess.ts` already is: a load that began before a save is never
  stored. The 60-second per-process window remains for other instances,
  and the page says "takes effect within a minute" beside each lever.
- **Explicit bounds on every admin input**, on every admin handler of every
  method, reads included (search, paging and filters).
  - **The inventory** is every route under `/admin` in every mounted
    router, listed by walking the mounted application's router stack at
    test time, not by a grep or by one module. The 106 write routes found
    by `git grep` are its lower bound.
  - For each handler: what it accepts (params, query, body) and the schema
    that bounds it. Every number has a minimum and maximum, every string a
    maximum length, every list a maximum size.
  - **Acceptance is behavioural.** For each inventoried handler, a request
    with an out-of-bounds input is refused with 400 before any work
    happens: no write, no job enqueued, no paid call.
  - A route added later without a bounded schema fails that test, because
    the walk finds it.
  - Valid requests behave as before.

## Data Model and Migration Impact

- **Increment 1:** `share_link_open_days(day date primary key, opens integer
  not null default 0 check (opens >= 0))`. Additive, no backfill. Rollback is
  dropping it, and nothing else reads it.
- **Increment 3:** on `pending_reviews`, nullable `ai_suggestion`,
  `ai_suggestion_reason` (bounded text), `ai_suggestion_model`,
  `ai_suggestion_status`, `ai_suggested_at`. Existing rows stay null and
  show "no suggestion (submitted before suggestions)". No backfill, because
  re-running AI on old submissions buys nothing.
- **Increment 4:** `seed_invites` as above, with a partial unique index on
  `email` where `status in ('sent','opened')`, a check constraint tying
  `joined_*` to `status = 'joined'`, and the token hash unique. Additive.
- **Increment 6:** the capture-first migration above. Row-state matrix per
  key:

  | State | Result |
  |---|---|
  | present, matches code | archived, deleted |
  | present, differs | migration refuses, lists it |
  | absent (never seeded) | nothing |
  | lever | kept, bounds unchanged |
  | running state | kept |
  | unknown key with no reader | refuses; the build must classify it |

  The grid follows the same matrix per tier×feature cell. The rows of
  `tier_feature_permissions` are deleted only after their archive insert is
  verified in the same transaction. The audit table and
  `entitlement_grid_revision` keep their rows, read by nothing; the tables
  are dropped in a later release (*next*). Observability: the migration
  prints counts per state.

## Admin/User UX Impact

- **Dashboard:**
  - Every section has loading, ok, empty, failed and stale states, in
    words.
  - "Needs you" empty reads "Nothing needs you right now", shown only once
    every source answered. A failed source never reads as empty.
- **Workbench:** per-window render states as today. "Save and draw" disabled
  with its reason while ideas are pending or a fill runs. Version comparison
  empty state "No earlier drawn versions".
- **Batch publishing:** per-fact result and aggregate; a refused fact keeps
  its reason and stays selectable after fixing.
- **Triage suggestion:** pending, ok, unavailable (with why).
- **Invites:** every state in words; a pasted list's per-address outcome
  (sent, already a member, already invited, invalid address, blocked
  address).
- **Help:** a panel with loading and "help couldn't load" states; it never
  blocks the page. The same states on `/help` pages. A "?" tip opens on tap,
  closes on Escape or a tap outside, and its "Read more" opens that page's
  help.
- **Settings:** three levers, each with bounds shown and "takes effect
  within a minute".
- **Moderation implications:** one "Gags and renders" screen, with gag
  ideas above the gags, and "approve the gags" folded into the first "Save
  and draw", change David's daily flow. UAT covers it.

## Security, Permissions, and Validation

- Every new admin route is `requireAdmin` and validated with bounds, as in
  increment 6's class (which increment 6 enforces by test for all admin
  writes).
- `POST /share/opened` is public:
  - it takes no body beyond a fixed shape and stores no identifier;
  - it is rate-limited per address;
  - its only effect is a counter, so abuse inflates one internal number and
    nothing else.
- **Invites:**
  - tokens are 32 random bytes, stored hashed;
  - consumption is atomic and single-use;
  - a token never reveals the invitee's address on the landing page;
  - the invite routes are admin-only, audited with actor and action;
  - sending is capped at 50 per request and rate-limited per admin.
- **The triage suggestion** runs in the cost ledger and honours the pause.
  Its prompt carries the fact text only, never the submitter's identity.
- **Batch publishing** is `requireAdmin`. Each fact passes through the same
  production-approval function and checks as one click today. The batch
  route adds no bypass and no new authority.
- **Increment 6 is a legal-safety change:**
  - no child-safety value changes on the move (the capture check);
  - the Safety screen's switch, blockers and the existing published-
    deployment restriction on production filing are unchanged.

  It gets the specialist review.
- **The dashboard** shows no content of any child-safety case, report or
  evidence: counts, ages and links only.

## Testing Plan

Runners: `pnpm test` (API, against the local test database),
`pnpm --filter overhype-me test` (frontend), and the E2E smoke shards
(`docs/tests/TESTING.md`). The invariants each increment's tests prove:

- **Dashboard agrees with its screens:** for each "Needs you" row and the
  pipeline, seeded states produce the same count on the dashboard as on the
  screen that clears it, including a source that fails (the section reads
  unavailable, the others still answer).
- **Opens counter:**
  - every share producer's link (fact, meme, Overhype, email) carries the
    marker;
  - a landing on each kind of shared page fires one beacon per browser
    session;
  - the rate limit holds;
  - nothing personal is stored.
- **Money in − AI cost:** a fixture with AI and non-AI costs shows revenue
  minus AI cost only, never the whole-ledger net. UTC windows hold at a day
  boundary.
- **Workbench:**
  - no render starts without a request (save alone, version restore,
    opening the fact);
  - the first "Save and draw" passes today's gate and moves the stage;
  - switching a gag's subject choice never draws, and "Save and draw"
    draws only the chosen kind;
  - Approved Renders shows exactly the approved examples, and publishing
    from it passes the unchanged production checks;
  - a pre-filled gag that is drawn and approved, followed by a changed
    humor note and its new ideas, keeps its scene and its pick until an
    explicit "use this idea";
  - "Save and draw" draws exactly the saved content;
  - a render is refused while ideas are pending or a fill runs;
  - production approval is unchanged, including `CONCEPT_MISSING`;
  - reviews at `gags` and at `test_renders` both open in the workbench;
  - the gag ideas section renders above the gags, in its pending, failed
    and ready states.
- **Batch render approval:**
  - renders from two facts are approved together through the single-render
    path;
  - a render made stale by an edit or another approval is refused;
  - neither fact becomes live until publication is explicitly requested;
  - more than 50 renders are refused.
- **Batch publishing:**
  - each fact is published exactly as by the single route;
  - a fact changed after selection is refused;
  - a partial batch reports each fact;
  - more than 25 ids are refused.
- **Triage suggestion:**
  - no route reads it to change state;
  - the pause stops it;
  - a failure shows unavailable;
  - the cost lands under its kind;
  - a wording edit while a suggestion is running discards the stale
    result;
  - a review that leaves triage first gets no suggestion installed.
- **Keyboard:** keys never act inside a text field; reject needs
  confirmation.
- **Invites:**
  - a token is consumed once under concurrency;
  - a failed sign-up rolls back and leaves the invite usable;
  - password, Google and Apple sign-up each consume it;
  - following the link never consumes it;
  - expired, revoked and resent-away tokens are refused;
  - a member's address is never sent an invite;
  - the address purge leaves the row.
- **Help:**
  - on every non-admin route, recovery and eligibility screens included, the
    page's own help control opens relevant generated help, in the browser
    suite;
  - member help cannot link to operator chapters;
  - the member bundle stays out of every page chunk but the panel's and
    `/help`'s;
  - `--check` gates freshness;
  - every "?" tip names a passage that exists, and its text equals that
    passage (generation fails otherwise);
  - every member help page has a working `/help/<page>` address, signed
    out, and an unknown one is not-found; no `/help` address reaches an
    operator chapter;
  - every help page's "Still stuck?" link opens `/support` with a valid
    category preselected;
  - a tip opens on tap and on keyboard, in the browser suite;
  - opening a tip loads its tip content and not the full help bundle;
    opening the panel loads the full bundle; a page with closed tips loads
    neither;
  - `/help` pages work through the real shell for a fresh signed-out
    browser, a suspended account, and during read-only mode;
  - "Still stuck?" selects the category on a fresh arrival and when
    `/support` is already open, keeping a typed draft.
- **Settings:**
  - the migration refuses on any differing production value;
  - it is idempotent;
  - the effective value of every moved key equals before and after;
  - a load racing a save never stores the older value;
  - every admin handler refuses an out-of-bounds input before doing work
    (the router walk);
  - capture survives both upgrade paths (runner only, and Replit's schema
    first);
  - the stored NCMEC environment reads the same before and after.
- **Entitlements:** for every tier × feature, before equals after.

**UAT** (judgement residue only, in each PR's `## UAT`):
- the dashboard's order and wording;
- the workbench's feel on one real fact, which David takes from triage to
  live;
- batch publishing on two facts;
- the triage suggestion's usefulness over a morning's queue;
- the invite email and landing page wording;
- member help wording on three pages, and the "?" tips on one of them;
- the short settings page.

## Implementation Steps

1. **Increment 1:** the summary functions extracted where a screen computes
   in its route; the dashboard endpoints; the opens counter; the page and
   menu; recharts removed.
2. **Increment 2:** the stage merge and refusal move; the workbench card;
   versions; batch publishing; `moderation-workflow.md` and Manual chapter 3
   rewritten.
3. **Increment 3:** the suggestion job, engine and ledger kind; the triage
   view; keyboard review; report rows if not yet landed.
4. **Increment 4:** invites table, routes, email kind, landing, consume at
   registration, purge, screen and tile; the Privacy sentence.
5. **Increment 5:** member help pages; generator second output; the panel;
   the "?" tips; the public `/help` pages; "Still stuck? Contact us"; the
   Manual refresh.
6. **Increment 6, after 7b is live:**
   - readers moved to code;
   - the capture-first migration (rows only, no table dropped);
   - the code registry and short settings page;
   - the grid in code, compared with production's effective grid first;
   - the cache fix;
   - the bounds sweep and its router-walk test.

Each increment is one PR off fresh `main` with its own UAT section.

## Risks and Mitigations

- **The stage merge changes David's daily flow.** Mitigation: it is the
  thing he asked to speed up, and its UAT is a real fact end to end. Q9 lets
  him keep the split.
- **Batch publishing makes many facts live at once.** Mitigation: each fact
  passes the single-fact checks. A stale selection is refused, the batch
  is capped at 25, and the result is per fact.
- **A settings move silently changes a value.** Mitigation: the capture
  check refuses any difference, and the before-and-after equality test runs
  on a production-shaped fixture.
- **Increment 6 collides with child-safety work in flight.** Mitigation: it
  waits for 7b live, and the Safety screen's machinery is untouched.
- **The opens number is approximate.** Mitigation: labelled as opens, not
  people.
- **Reports depend on Phase 9.** Mitigation: the rows land in increment 1 or
  3, whichever comes after Phase 9, increment 2.

## Questions for David

- **Q9 — one gag workbench?**
  1. Merge Gags and Test Renders into one "Gags and renders" screen. You
     edit a gag and draw its render in the same place; a render still
     starts only when you ask. The first draw takes today's "approve the
     gags" check, so AI ideas that arrive later never replace a drawn gag
     or its approval by themselves (Astra's round-2 point, adopted).
  2. Keep the two steps. Add the editor and "Save and draw" to Test Renders
     only.

  **My recommendation: 1.** Your Q6 answer names this loop as the hardest
  part. The 2026-11-21 decision's revisit condition ("moderators want to
  adjust a gag without leaving Test Renders") is now met. The reason renders
  were barred from the Gags step was spend on versions still changing, and
  that is already answered by the 2026-11-25 rule that nothing draws unless
  you ask. Option 2 also lets you edit and draw without going back, so the
  difference is narrower. With 1 there is one screen per fact where gags
  are written, drawn, compared and approved. With 2 there are still two:
  gags start on Gags (where nothing can be drawn) and are refined on Test
  Renders, with an "approve the gags" step between them.

  **Astra's view: 2.** The gag store already accepts an edit during Test
  Renders, so editing and "Save and draw" can be brought there without
  changing the lifecycle's stages. That is the smaller, more proportionate
  change.
- **Q10 — the AI incident lever.** The agreed scope kept "each engine's
  on/off switch", which was removed with the engines table on 2026-11-14.
  1. The AI pause (Costs) is the lever. It stops every new paid AI call at
     once, and nothing is added.
  2. Add an off switch per AI step on the AI Settings page, so one broken
     step can be stopped while the others keep running.

  **Recommendation: 1.** At Seed one person runs everything, the pause
  already exists and is tested, and read-only mode covers a wider incident.
  Revisit when a single step misbehaving is a real event.
- **Q11 — who may use an invite?**
  1. Whoever holds the link, once. The screen shows which account joined
     with it.
  2. Only an account whose address matches the invited one.

  **Recommendation: 1.** Apple sign-in can hide the address, and people
  often sign in with a different Google address than the one invited, so 2
  would refuse real invitees. Single use already limits how far one invite
  spreads.

- **Q12 — the increment 5 help amendment (#1507 comment 7392669721).**
  Answered 2026-12-04: **2** — the "?" tips, the public `/help` pages and
  "Still stuck? Contact us" join increment 5; on-screen must-knows move to
  Phase 17.

## Definition of Done

- David runs a morning's moderation from the dashboard alone (exit
  evidence).
- One real fact goes from triage to live in the workbench. Renders from two
  facts are approved together with neither going live, and then both are
  published in one batch.
- An invite is sent, opened and used to join, and the Seed tile shows it.
- Help opens on every member page, and a page without help fails CI. Each
  help page has a public `/help` address and ends with "Still stuck? Contact
  us"; the "?" tips carry the help page's own words.
- The settings page holds only the levers. Every moved value is unchanged
  on production, and the archive holds every retired row.
- Every admin handler refuses out-of-bounds input before doing work,
  asserted by test.
- The Testing Plan's invariants pass, and each increment's UAT is accepted.
- The intended behaviour can be exercised in the product on the Repl.
