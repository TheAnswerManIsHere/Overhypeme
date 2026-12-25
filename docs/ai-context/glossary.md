# Glossary

> Fast lookup for Overhype.me's product-specific terms — what each one means
> here, with a pointer to the deep doc. When a term's meaning changes, fix it
> here **and** in the deep doc.
>
> **Every term is a `###` heading**, so each has a stable anchor the
> [manual](../manual/README.md) links into on first use. Renaming a heading
> breaks those links — rename deliberately, and update the manual in the same
> commit.
>
> Many entries are ordinary English words that mean something **specific**
> here: *preview*, *grammar*, *recipe*, *lane*, *skipped*, *remove*.
> Those are the ones worth checking even when you think you know them.

## Contents

- [Core content model](#core-content-model)
- [Personalization and grammar](#personalization-and-grammar)
- [Submission and intake](#submission-and-intake)
- [Moderation and review](#moderation-and-review)
- [Taxonomy and enrichment](#taxonomy-and-enrichment)
- [Visual pipeline and rendering](#visual-pipeline-and-rendering)
- [Memes and the studio](#memes-and-the-studio)
- [Public site and sharing](#public-site-and-sharing)
- [Community and engagement](#community-and-engagement)
- [Accounts and roles](#accounts-and-roles)
- [Payments and membership](#payments-and-membership)
- [Admin console](#admin-console)
- [Background work](#background-work)
- [Ways of working](#ways-of-working)

---

## Core content model

### Core loop

The single cycle the whole product runs on, and the order the
[manual](../manual/README.md) is written in: **personalize → submit →
moderate & enrich → render → share → the next visitor personalizes.** Each
verb in that chain is a term in this glossary with a specific local meaning.
→ [product-brief](./product-brief.md)

### Fact

The core content entity: an exaggerated, personalizable statement stored once
as a **tokenized template** (`facts` table, `text` column) and rendered on
demand for any name/pronoun set. Not stored per-name.
→ [product-brief](./product-brief.md), [token-rendering](./token-rendering-and-grammar.md)

### Overhype

Two senses, told apart by context:

1. **An Overhype (the finished product)**, since 2026-12-24: a picture or
   video with the fact's caption on it, about the member or a friend. It comes
   in two types, an [Overhype Photo](#overhype-photo) and an
   [Overhype Reel](#overhype-reel). It is what the site called a meme until
   then. **Until Issue #2297's rename lands it is still stored in the `memes`
   table with its page at `/m/:slug`**; the rename moves its page to
   `/o/:slug`, and [Meme](#meme) is the name being retired. Copy a person reads
   says "Overhype" and never "meme"
   ([decision](./decisions.md#2026-12-24--the-word-meme-leaves-the-site-the-finished-thing-is-an-overhype-the-bare-ai-picture-is-an-ai-image-issues-2295-2297)).
   The bare AI picture it may be built on is an [AI Image](#ai-image).
2. **Overhype fit**, the product's own joke premise as a classification field:
   how strongly a fact reads as an absurd, over-the-top exaggeration about a
   person. Enrichment scores it; a weak fit is a signal for a moderator, not an
   automatic rejection. Unrelated to sense 1, and unchanged by the renaming.

**An older sense survives until the rename.** From 2026-11-28 to 2026-12-24
"an Overhype" meant the bare AI picture, now an [AI Image](#ai-image). Code,
routes and stored values written in that time still say `overhype` for it (the
`/o/:slug` address, `routes/overhypes.ts`, the `overhype` item kind), and plans
and decisions dated in that window use the word that way. **Those names do not
stay** (David, 2026-12-24, reversing his first answer): Issue #2297 renames
them after Issue #2295's builder work has merged, the AI Image's first so that
"overhype" is free for the finished thing
([decision](./decisions.md#2026-12-24--the-rename-reaches-the-addresses-and-the-systems-own-names-issue-2297)).
Until then, read a name by what it points at, not by its word; docs and manual
chapters not yet updated also use the old sense: where one says "memes and
Overhypes", read "Overhypes and AI Images". "Overhype me", the button, and
Overhype.me, the product, are neither sense.

→ [product-brief](./product-brief.md), [taxonomy-and-enrichment](./taxonomy-and-enrichment.md)

### AI Image

The bare AI picture of a fact, with no caption on it: drawn from one of the
fact's gags with a photo of the member, their pet or a friend, for 1 Hy. It is
an ingredient, not the finished product; captioned, it becomes an
[Overhype](#overhype). It is stored as a
`user_ai_images` row of `image_type = 'member_picture'`, with the generation
attempt as its record of how it was made. Its page is at `/o/:slug` until
Issue #2297's rename moves it to an address of its own. Called an Overhype from 2026-11-28
to 2026-12-24, so internal names still say `overhype` for it until that rename
(see [Overhype](#overhype)). The name reverses the 2026-11-28 rule that
member-facing copy never says "AI picture"
([decision](./decisions.md#2026-12-24--the-word-meme-leaves-the-site-the-finished-thing-is-an-overhype-the-bare-ai-picture-is-an-ai-image-issues-2295-2297)).
In the Library these are "My AI Images".
→ [meme-and-video-studio](./meme-and-video-studio.md), plan `docs/plans/PLAN_PHASE7_OVERHYPES.md`

### Overhype Photo

An [Overhype](#overhype) that is a still picture: the fact's caption composed
over the member's own photo or over an [AI Image](#ai-image). Every Overhype
made today is one. The type name is used where the type matters; elsewhere
copy says "Overhype".

### Overhype Reel

An [Overhype](#overhype) that is a video. Not built yet: video returns after
launch ([product strategy](./product-strategy.md)). The name is settled so
copy and the Library are ready for it.

### Staging fact

A `facts` row with `isActive = false`: prepped but not published. Production
approval flips it `isActive = true` (live); published = an active row exists (no
status enum on `facts`). Rejecting the submission purges a staging fact that
was never approved, with its renders and their files; the review row, which
the submitter's Library reads, stays (Issue #1304).
→ [moderation-workflow](./moderation-workflow.md)

### Active

Whether a fact is published and visible on the public site (`facts.isActive`).
An admin can deactivate a live fact instantly, but **cannot** flip it back on
directly — reactivation goes through
[Resubmit for Moderation](#resubmit-for-moderation), so nothing returns to the
site without re-clearing review.
→ [moderation-workflow](./moderation-workflow.md#the-activation-chokepoint--one-exit)

---

## Personalization and grammar

### Personalization tokens

The closed set a template may use: `{NAME}`, `{NAME_POSSESSIVE}`, the pronoun
tokens (`{SUBJ}`/`{OBJ}`/`{POSS}`/`{POSS_PRO}`/`{REFL}` + capitalized variants),
and conjugation pairs like `{laughs|laugh}`.
→ [token-rendering](./token-rendering-and-grammar.md)

### Rendering

Substituting tokens with a name + pronoun set to produce natural text (the name
highlighted orange). **Distinct from *image* rendering** — the same word is used
for both, and which one is meant depends entirely on context. Where it matters,
the manual says "rendering a fact" or "test renders" rather than the bare word.
→ [token-rendering](./token-rendering-and-grammar.md)

### Tokenize

Turning plain English into a stored template — deciding which words become
placeholders and which verbs need to be able to change form. A one-time
decision made when text is written, deliberately kept separate from
[rendering](#rendering), which only ever fills in what tokenizing already
decided. Both fact submission and Visual Concept authoring run through the
*same* tokenizer, so the two can never drift apart.
→ [token-rendering](./token-rendering-and-grammar.md)

### Grammar pass

The fixed, code-owned correction pass that runs over every AI-proposed
template and fixes the specific mistakes a model makes (a verb marked
changeable that shouldn't be, and the reverse). "Grammar" in this product
almost always means **this deterministic pass**, not grammar in general. It
also runs on any template that reached storage by a path that skipped the AI
step, so a template can't be stored half-corrected.
→ [token-rendering](./token-rendering-and-grammar.md)

### Pronoun set

The group of pronouns applied together when rendering — she/her, he/him,
they/them, or a custom set. Overhype.me guesses one from a typed name and the
reader can always correct it. A registered user can save a default set on their
profile, which affects only **their own** reading of every fact, never how
anyone else sees facts that user submitted.
→ [token-rendering](./token-rendering-and-grammar.md)

### Conjugation pair

A two-form verb written into a template as `{laughs|laugh}` — singular form
first, plural second. The [grammar pass](#grammar-pass) decides *which* verbs
get wrapped this way (structure, decided once at write time); which form
actually renders for a given reader is a separate, later decision made fresh
by [rendering](#rendering) itself, based on whichever
[pronoun set](#pronoun-set) that reader ends up using (content).
→ [token-rendering](./token-rendering-and-grammar.md)

---

## Submission and intake

### Submitter

The account credited with submitting a fact: the signed-in member who wrote
it. Facts that came in through the removed [bulk import](#bulk-import) may
credit the admin who ran it, or, from an API-key import, no submitter at all.
→ [2-content-lifecycle](../manual/2-content-lifecycle.md)

### Preview

**Step 2 of the submit form** — and a required, blocking step, not an optional
look. Clicking Preview runs the draft through a [grammar pass](#grammar-pass)
and shows the fact with its swapped words marked, about David Franklin or, when
other words change with the person, about three people; a failed
pass keeps the submitter on Write. Distinct from
[rich preview](#rich-preview) (what a shared link looks like elsewhere) and the
admin [compiled-prompt preview](#compiled-prompt) — three different things
called "preview." (A fourth, the merch product preview, went with merch.)
→ [2-content-lifecycle](../manual/2-content-lifecycle.md#for-the-submitter-writing-a-fact)

### Autosaved draft

A submission in progress, kept so a submitter can come back to it. It opens
on the step it was left on; one left at [Preview](#preview) keeps the saved
template and does **not** re-fetch fresh hashtag suggestions.
→ [2-content-lifecycle](../manual/2-content-lifecycle.md#for-the-submitter-writing-a-fact)

### Onboarding

The one screen every account completes **once**, after verifying its email and
before it can act: date of birth (asked neutrally; a submitted date under 18
is recorded as a refusal and the account can then only sign out or be deleted),
pronouns and name confirmed, the marketing choice recorded, agreement to the
Terms and acknowledgement of the Privacy page, and one Turnstile challenge.
Every sign-in method goes through it, accounts from before launch Phase 5
included. It is not a separate account type — until it's done you can still
sign in and browse, and every write is refused.
→ [accounts-and-auth](./accounts-and-auth.md#account-creation)

### Bulk import

**Removed.** Turning a batch of fact texts into pending reviews in one action,
from the admin console or programmatically via API key. A signed-in member's
submission is now the only way a fact comes in; facts imported before the
removal remain.
→ [2-content-lifecycle](../manual/2-content-lifecycle.md#what-it-does)

### Exact-text dedupe

**Removed with [bulk import](#bulk-import)**, whose two paths skipped any text
that already existed after normalization. Submission now refuses identical
wording outright instead (see [duplicate detection](#duplicate-detection)).
→ [2-content-lifecycle](../manual/2-content-lifecycle.md#for-the-submitter-writing-a-fact)

### Duplicate detection

Two stages: an exact match (case, whitespace and punctuation ignored, template
tokens kept) against active facts and other pending reviews, then a 384-dim
OpenAI embedding search on `facts.embedding` (`pgvector`, top five) whose
candidates at or above 0.65 similarity go to one AI judgement, "same fact or
joke?". The result is a **verdict** — duplicate, distinct, or unavailable when
the check could not run — never a similarity percentage. The server checks a
review's saved wording itself, after submission, on a triage wording edit, and
when triage opens a review with no usable verdict, and stores it on the review
(`pending_reviews.duplicate_outcome`); the submit page shows a preview of the
same verdict. **Advisory, never a gate.**
→ [architecture-map](./architecture-map.md)

### Hypium

What an AI picture is paid with, written "Hypium" as a mass noun and "Hy"
after a number: 1 Hy, one picture (Q44, David 2026-12-12; the code calls it a
[credit](#credit)). Never "Hypiums" or "a Hypium". In the lore it is an element:
symbol Hy, atomic number ∞, atomic mass Exaggerated, naturally occurring only in
Legends; its icon is a six-sided coin stamped Hy, drawn soft for the balance,
thick on Pricing and as a stack on packs (Q52). An account has one balance,
which never expires: the sum of its `credit_ledger` rows. Hypium comes free
once (when the account is first verified), in a [Hypium pack](#hypium-pack),
or with a membership, and an admin can add or remove it with a note. Separate
from the [membership tier](#membership-tier): Hypium never makes an account
Legendary, and being Legendary is not a balance. A build check
(`scripts/check-currency-word.mjs`) refuses "credit" in text a person reads.
→ [membership-entitlements](./membership-entitlements.md#credits)

### Hypium pack

A one-time purchase of [Hypium](#hypium): $2.99 for 10 Hy at launch prices
(Q48: 1), with several packs in one checkout (Plan 2, increment 2). Stored as a
`credit_purchases` row of kind `pack`.

### Redo

A Legendary member's once-a-membership-month return of one [AI Image](#ai-image) delivered
that month, for 1 Hy back (David, 2026-12-13; Q64: 2, Q66: 2). The AI Image
stays, links and all (Q69: 2). The *membership month* runs from the member's
`users.legendary_since`, the start of their uninterrupted Legendary
membership. A `redo_grant` lot in `credit_ledger`; the rule is
`artifacts/api-server/src/lib/credits/redo.ts`. Built in Phase 17 plan 2,
increment 3.

### Ingestion funnel

The rule that a fact is submitted exactly two ways — user submission, bulk
import — and that every route calls the *same* function to create a pending
review. There is no third path in the running product, which is what makes
"every fact gets reviewed" one promise instead of several.
→ [moderation-workflow](./moderation-workflow.md#the-ingestion-funnel--one-entrance)

---

## Moderation and review

### Moderation

The staged, cost-gated approval workflow for submissions, living in
`pending_reviews` with a `review_workflow_stage`. Four steps (migration 0155;
plan `docs/plans/PLAN_FACT_LIFECYCLE_REBUILD.md`, 1D): `triage → reading →
gags → test_renders`, ending `approved` or `rejected`; Reject is on every step
until a fact goes live. The `reading` stage's step, labelled Analysis on screen, shows the reading's draft humor note
and the reference research it was written from; the taxonomy runs beside
moderation and gates nothing. No render runs in triage or reading.
From the Gags step on, each saved gag version gets one male render
(and approving the Gags step draws it for any gag still without one); its
optional female and pet renders are drawn when the moderator asks
([decision](./decisions.md#2026-11-15--a-gag-carries-a-male-a-female-and-a-pet-example-renders-are-drawn-as-the-moderator-iterates);
only the male example is required, [decision](./decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346)).
→ [moderation-workflow](./moderation-workflow.md)

### Review queue

The set of submissions waiting on a moderator — where every fact lands
regardless of how it arrived, and the thing an imported fact loads rather than
bypasses. Comments have their own, much lighter queue that shares the name but
none of the three-gate machinery.
→ [moderation-workflow](./moderation-workflow.md)

### Pending review

The row every [ingestion funnel](#ingestion-funnel) route creates for a
**first-time** submission — the thing a fact actually *becomes* on
submission, as opposed to a live catalogue entry. Every route calls
the same function to create one, and no other first-time path does. Scoped
to first-time ingestion: a [send-back refresh](#send-back-to-review) and
[Resubmit for Moderation](#resubmit-for-moderation) each create their own
*additional* pending-review row against a fact that already exists — not
covered by this definition, and not something to apply first-submission
assumptions to.
→ [moderation-workflow](./moderation-workflow.md#the-ingestion-funnel--one-entrance)

### Gate

One of the three human checkpoints a fact clears before publication —
[Triage](#triage), [Visual Concept](#visual-concept),
[Test Renders](#test-renders) — ordered so the cheapest judgment happens
first and money is only spent on a submission a human has already vouched
for. "Gate" always means a *human* checkpoint here; automated checks are
never called gates.
→ [moderation-workflow](./moderation-workflow.md)

### Comment moderation

The separate, much lighter review a comment goes through: still always a human
approval before it becomes visible, but with **no automated pre-screening at
all** — no AI assist in the loop the way fact submissions have, and none of the
three-gate machinery.
→ [community-and-engagement](./community-and-engagement.md)

### Legal/safety moderation

The **second, entirely separate** moderation system, asking "is this content
illegal?" rather than "is this joke good enough?" It shares nothing with
content-quality review: it runs automatically before a human is ever involved,
and a moderator cannot approve past it, because
[refused](#refused) content never becomes a reviewable item at all. Do **not**
read every refusal here as a finding about legality — one check compares
against known illegal material, another is an adjustable content-rating
judgment.
→ [legal-safety-moderation](./legal-safety-moderation.md)

### Refused

What the [legal/safety](#legalsafety-moderation) checks do to an image —
deliberately **not** the same word as *rejected*, which is what a moderator
does to a fact at [Triage](#triage). A refusal is automated, permanent, and
unappealable, and the uploader gets a deliberately unspecific message that
never says which check objected (a detailed reason is a free hint to anyone
probing).
→ [legal-safety-moderation](./legal-safety-moderation.md)

### Workflow stage

The fine-grained `review_workflow_stage` that drives the three gates —
distinct from the review's coarse `pending/approved/rejected` status. The
coarse status says whether a decision has been reached; the stage says where in
the pipeline it currently sits.
→ [moderation-workflow](./moderation-workflow.md)

### Triage

The cheap first gate: a moderator sees the fact, any near-duplicate, and who
sent it, then either rejects it with a reason or
[provisionally approves](#provisional-approval) it. **The only gate where
rejection is possible** — past Triage a fact can only move forward or sit
pending.
→ [moderation-workflow](./moderation-workflow.md)

### Provisional approval

Clearing [Triage](#triage) — the moment paid [moderation prep](#moderation-prep)
is allowed to begin. It also creates the inactive [staging fact](#staging-fact)
that all the prep work runs against, so the live catalogue is never touched by
in-progress work.
→ [moderation-workflow](./moderation-workflow.md)

### Moderation prep

The paid pipeline that runs only after [provisional approval](#provisional-approval):
AI classification and visual-idea drafting — enqueuing
Visual-Idea candidates, with **no renders yet**. Per-image
[test renders](#test-renders) are a separate, later spend that starts at the
Gags step, one male render per saved gag version; they are not part of prep
itself. What [Triage](#triage) gates is *this pipeline*, not every
model call ever made about a fact — the cheap pre-submit affordances
(tokenizing, duplicate checking, hashtag suggestions) already ran before a
moderator saw it.
→ [moderation-workflow](./moderation-workflow.md#why-staged-moderation-exists)

### Test Renders

The third gate. Each new or changed gag arrives with one male render (drawn
when the Gags step is approved, and on every save); the moderator iterates on
it, approves its male render as the gag's [example](#example) (drawing and
approving the optional female and pet ones only if it wants them,
[decision](./decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346)), and either approves for production (which
publishes the fact) or sends it back to the Gags step. A render is matched to
its input, so the same content reuses its render and a change draws a new one.
→ [visual-pipeline](./visual-pipeline.md)

### House style

The fixed form every fact's wording is saved in: a capital first letter and a
terminal `.`, `!`, `?` or `…`, with spacing tidied, applied by the system on
every save (`applyHouseStyle`). A brand-style first word (`iPhone`) and an
emoji ending are left as written; a trailing comma, semicolon or colon becomes
a period. Not grammar repair: nothing inside the fact changes.
→ [token-rendering-and-grammar](./token-rendering-and-grammar.md#the-fact-wording-house-style-applyhousestyle)

### Hero render

A fact's moderation-approved renders, published as the fact's own image assets
to show its visual gag. Since the [product strategy](./product-strategy.md#gags-and-examples)
of 2026-11-11 they are **examples**: since 2026-11-28 each approved gag needs
its unstyled male one, with female and pet optional (2026-11-15 had required
all three; [decision](./decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346); a fact may have up to three gags),
styled ones are optional, and they
are never offered as meme backgrounds or re-rendered across the catalogue.
Decided 2026-10-06 as a **hard gate on going live**: a fact cannot be active
without its required examples, and there is no "no-hero fallback". The
examples are the three subject-kind [render scenarios](#render-scenario);
members are shown the male one ([decision](./decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346)). (The home page's random
fact, `GET /api/facts/hero`, the other use of "hero", was removed with the
[Facts page](#facts-page)'s tabs, Issue #1616; the meme builder's example
media, `hero_examples`, went in launch Phase 4.)
→ [launch-definition](./launch-definition.md)

### Visual gag

How the joke works *as a picture*. Since migration 0139 (plan
`docs/plans/PLAN_THREE_GAGS.md`) a fact has one to three, each its own
[gag](#gag) record. At the Gags step (`gags`) each
saved gag version gets one male test render, and approving the gags draws it
for any new or changed gag still without one; nothing more is drawn until the
moderator asks. What reaches users is decided later, gag by gag,
when a moderator approves a gag's male test render (and, optionally, its
female and pet ones) as its [examples](#example).
→ [moderation-workflow](./moderation-workflow.md)

### Gag

One way of making a fact's joke visible: a [Visual Concept](#visual-concept)
with its bubbles and art direction (a [Visual Strategy
Override](#visual-strategy-override)), stored in its own `fact_gags` row in
slot 1, 2 or 3. Every gag follows the same rules whatever its slot. It has an
**approved version**, offered to users on a live fact, and may carry a
**pending change** (a new gag, or an edit to one), which changes nothing users
get until its male test render is approved as the gag's example (female and
pet are optional, [decision](./decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346)). A live fact
always keeps at least one approved gag, which the database enforces. During a
refresh a fact's gags change only inside that refresh's review, and a pick or
removal made there lands when the refresh is promoted. A gag approved before
example sets is **grandfathered**: it stays offered without its male example
until it first has one.
→ [visual-pipeline](./visual-pipeline.md)

### Default gag

A live fact's lowest-slot approved gag: what anything that draws the fact's
picture without a picker uses. Where more than one gag is approved, users get
a picker (launch Phase 7, which rebuilds the user AI-picture flow).
→ [visual-pipeline](./visual-pipeline.md)

### Example

A test render a moderator approved for a gag ("Approve this render"), one per
subject kind ([decision](./decisions.md#2026-11-15--a-gag-carries-a-male-a-female-and-a-pet-example-renders-are-drawn-as-the-moderator-iterates)): **male, female and pet** (`fact_gag_examples`, migration 0143;
plan `docs/plans/PLAN_GAG_EXAMPLES.md`). Only the **male** example is required
([decision](./decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346), `REQUIRED_GAG_EXAMPLE_KINDS`, migration 0177); female
and pet are optional, and members are shown the male one. A gag approved
before example sets is grandfathered: it stays offered without its male
example until it has one, which launch readiness requires before Seed.
→ [moderation-workflow](./moderation-workflow.md)

### Joke read

The gag writer's one-to-three-sentence reading of a fact's joke: the normal
expectation, what the boast reverses or makes impossible, what a picture must
keep, and the tempting wrong reading. Generated with every set of
[candidate gags](#visual-gag) and shown to the moderator above them; becomes
the fact's [humor note](#humor-note) when a moderator confirms or corrects it.
→ [visual-pipeline](./visual-pipeline.md#candidate-visual-concepts)

### Humor note

The moderator-approved explanation of why a fact is funny and what its
picture must preserve, stored on the fact (`facts.humor_note`). Written only
by a moderator's confirm or correction of a [joke read](#joke-read); the gag
writer reads it on every later generation and never overwrites it. Never
shown to end users.
→ [visual-pipeline](./visual-pipeline.md#candidate-visual-concepts)

### Waiver

**Retired (2026-11-15).** An auditable record that a moderator approved a fact
despite missing or stale test renders in the review-wide render grid. The grid
and the waiver went with plan `docs/plans/PLAN_GAG_EXAMPLES.md`: every gag
offered to users now needs its male example (female and pet optional since
2026-11-28, [decision](./decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346)), with no waiver.
Past waivers stay readable on their reviews
(`pending_reviews.visual_render_approval_waiver`). See
[launch-definition](./launch-definition.md).
→ [moderation-workflow](./moderation-workflow.md)

### Send back to review

**Retired** (Issue #1018, increment 1.2a removed refresh reviews; a live fact is changed by editing its draft and choosing Publish changes ([decision](./decisions.md#2026-11-21--a-facts-gags-are-two-sets-published-and-draft-and-only-a-publish-changes-what-members-get))). Kept so older links resolve.
→ [taxonomy-and-enrichment](./taxonomy-and-enrichment.md)

### Resubmit for Moderation

The button on an inactive fact that puts it back through review under its
existing history — re-entering directly at prep and clearing the two
remaining gates, [Visual Concept](#visual-concept) then
[Test Renders](#test-renders); [Triage](#triage) is not presented again.
Deliberately **not** a same-click undo of deactivation — a direct "flip it
back on" toggle would let a fact go live again without anyone re-checking
that its Visual Concept still holds up.
→ [moderation-workflow](./moderation-workflow.md#the-activation-chokepoint--one-exit)

### Quarantine

Preserving a [refused](#refused) image as evidence — **a separate event from
the refusal itself**, and not every refusal produces it: some rejection paths
block the content without ever calling it. Where it happens, the ordinary
serve routes have no path to a quarantined object — no admin viewer, no share
link — but that is **not a proven absolute access-control guarantee**: other
code paths that accept a caller-supplied storage path are a known, tracked
gap, so "unreachable" is a goal, not something to build future safety code on
top of. A **one-way door** where it applies: no appeal, no release, no
re-review.
→ [legal-safety-moderation](./legal-safety-moderation.md)

---

## Taxonomy and enrichment

### Taxonomy

The controlled vocabulary a fact is classified against — archetype, subtype,
and the scene/tone/composition modifiers around them. "Taxonomy" is the set of
categories; [enrichment](#enrichment) is one fact's filled-in values.
→ [taxonomy-and-enrichment](./taxonomy-and-enrichment.md)

### Enrichment

The AI **classification** layer: durable structured taxonomy metadata for a
fact (archetype, subtype, entities, references, adult suitability). It
makes no hashtags: those are suggested once, on the submit form.
It is **not** an image prompt — what the picture looks like belongs to the
[Visual Concept](#visual-concept).
→ [taxonomy-and-enrichment](./taxonomy-and-enrichment.md)

### Archetype

The single most important classification: one of 11 values (e.g.
`superhuman_physical_feat`) describing *how the joke works*, not its topic.
Each selects a hand-authored visual strategy.
→ [taxonomy-and-enrichment](./taxonomy-and-enrichment.md)

### Subtype

The narrower classification sitting under an [archetype](#archetype) — a second
level of "how the joke works," not a topic tag.
→ [taxonomy-and-enrichment](./taxonomy-and-enrichment.md)

### Taxonomy run

One classifier call on a fact, recorded in `fact_taxonomy_runs` whatever its
outcome: `ok` (its output became the fact's taxonomy), `failed`, or
`discarded` (the fact changed while the call ran). A run starts at
[provisional approval](#provisional-approval), or when an admin asks: a
**Re-run** on one fact's sheet, or a bulk **Re-run taxonomy** over a
selection in the Facts list. A run replaces the taxonomy whole. The fact sheet's *Analysis and taxonomy* tab
shows the taxonomy read-only, with the run history.
→ [taxonomy-and-enrichment](./taxonomy-and-enrichment.md)

### Enrichment override

**Retired** (Issue #1018, increment 2.1a; columns dropped by migration 0160. The taxonomy is read-only AI output now, with no manual edits to survive a run). Kept so older links resolve.
→ [taxonomy-and-enrichment](./taxonomy-and-enrichment.md)

### Taxonomy Health

**Retired** (increment 2.1a. The page, its cards and routes are gone; a fact's taxonomy is read on its fact sheet. The reference implementation of [two-altitude](#two-altitudes) async status is now the one [overlay-declarations](./overlay-declarations.md#the-reference-implementation-for-async-status) names). Kept so older links resolve.
→ [taxonomy-and-enrichment](./taxonomy-and-enrichment.md)

### Re-enrich

**Retired** (replaced by the fact sheet's **Re-run**, a [taxonomy run](#taxonomy-run)). Kept so older links resolve.
→ [taxonomy-and-enrichment](./taxonomy-and-enrichment.md)

### Repair projections

**Retired** (increment 2.1a; migration 0160 dropped the [promoted columns](#promoted-columns) it repaired). Kept so older links resolve.
→ [taxonomy-and-enrichment](./taxonomy-and-enrichment.md)

### Promoted columns

**Retired** (migration 0160. A reader takes a field from `facts.enrichment`, so no copy can drift). Kept so older links resolve.
→ [taxonomy-and-enrichment](./taxonomy-and-enrichment.md)

### Projection mismatch

**Retired** (with the [promoted columns](#promoted-columns)). Kept so older links resolve.
→ [taxonomy-and-enrichment](./taxonomy-and-enrichment.md)

### Needs admin review

**Retired** (a Taxonomy Health category, gone with the page). Kept so older links resolve.
→ [taxonomy-and-enrichment](./taxonomy-and-enrichment.md)

### Adult suitability

The enrichment field rating how a fact fits content-safety expectations. An
input to filtering and gating, not a moderation verdict on its own.
→ [taxonomy-and-enrichment](./taxonomy-and-enrichment.md)

### Repeated failure count

**Retired** (with [bulk send-back](#bulk-send-back)). Kept so older links resolve.
→ [taxonomy-and-enrichment](./taxonomy-and-enrichment.md)

### Stale enrichment version

**Retired** (nothing tracks staleness any more; a version bump re-classifies nothing, and a fact is re-classified only by a Re-run). Kept so older links resolve.
→ [taxonomy-and-enrichment](./taxonomy-and-enrichment.md)

### Stale for reprocess

**Retired** (with the [processing signature](#processing-signature)). Kept so older links resolve.
→ [taxonomy-and-enrichment](./taxonomy-and-enrichment.md)

### Processing signature

**Retired** (increment 2.1a; columns dropped by migration 0160). Kept so older links resolve.
→ [taxonomy-and-enrichment](./taxonomy-and-enrichment.md)

### Engine revision

**Retired** (with the [processing signature](#processing-signature)). Kept so older links resolve.
→ [taxonomy-and-enrichment](./taxonomy-and-enrichment.md)

### Mark major update

**Retired** (with the [engine revision](#engine-revision)). Kept so older links resolve.
→ [taxonomy-and-enrichment](./taxonomy-and-enrichment.md)

### Bulk send-back

**Retired** (with [send back to review](#send-back-to-review)). Kept so older links resolve.
→ [taxonomy-and-enrichment](./taxonomy-and-enrichment.md)

---

## Visual pipeline and rendering

### Visual Concept

The moderator-authored (or AI-drafted-then-used) plain-English scene
description that is the **authoritative** picture for a render: a
[gag](#gag)'s `coreSceneOverride`, in `fact_gags` since migration 0139 (it was
`enrichment.visualPromptStrategyOverride.coreSceneOverride` before). The
compiled prompt always opens with it verbatim; everything the pipeline adds
afterward is mechanical setup or additive detail. A fact **cannot be live
without an approved gag** — the database itself refuses.
→ [visual-pipeline](./visual-pipeline.md)

### Candidate Visual Concepts

AI-drafted `{title, whyItWorks, sceneDescription, bubbles}` options shown to a moderator
to avoid blank-page authoring. A moderator uses one **whole** on a gag —
instead of the default gag, as an additional gag, or in place of a named one —
never partially merged into what's already there; it is saved as that gag's
pending change.
→ [visual-pipeline](./visual-pipeline.md)

### Visual planner

**Removed.** The frontier-model step (`generateImagePromptPlan`) that once
realized the Visual Concept into a structured plan. There is no render planner
since the switch (plan `PLAN_GAG_DIRECT_RENDER.md`, D; David, 2026-11-17): no AI
call per picture, and the selected [gag](#gag) is compiled directly. Attempts
it made keep their stored plan, readable but never compiled again.
→ [visual-pipeline](./visual-pipeline.md)

### Compiler

The deterministic `compileDirect` step (`imagePrompt/compilers/nanoBanana2.ts`)
that turns the selected [gag](#gag)'s scene, bubbles and cast directly into the
engine prompt, one compiler for every engine, and owns the
identity/reference/text-policy language. The current image render path.
→ [visual-pipeline](./visual-pipeline.md)

### Compiled prompt

The final text sent to the image engine. An admin can preview it; the preview
makes no model call (`imagePrompt/preview.ts` compiles the one selected gag
directly), so it shows the prompt a render of the same gag, photo, look,
controls and wording sends.
→ [visual-pipeline](./visual-pipeline.md)

### Render mode

What the engine is asked to preserve: a real uploaded likeness, a pet from a
reference image ([a subject is a person or a pet](./decisions.md#2026-11-15--a-pictures-subject-is-a-person-or-a-pet-vehicles-objects-and-mascots-are-not-subjects)), or nothing at all
(render from description alone). Inferred automatically from available image material, with a human
override when the automatic read is wrong.
→ [visual-pipeline](./visual-pipeline.md)

### Render scenario

One render variant of a gag, drawn from a committed reference photo. Since
2026-11-15 a moderation render is one of three, each a **subject kind**:
`i2i_male_default` (male, David's photo), `i2i_female_default` (female, his
wife's) and `i2i_nonhuman_animal` (pet), and the approved one of each is the
gag's example for that kind. A subject is a person or a pet ([the
rule](./decisions.md#2026-11-15--a-pictures-subject-is-a-person-or-a-pet-vehicles-objects-and-mascots-are-not-subjects)): the object/vehicle scenario and its stored renders were removed
(migration 0145), and the no-photo
`generic_t2i` is Issue #979's to remove. Each attempt is a durable
`image_prompt_attempts` row.
→ [visual-pipeline](./visual-pipeline.md)

### Visual Strategy Override

The moderator-authored block that carries the [Visual Concept](#visual-concept),
a [gag](#gag)'s bubbles and its [cast](#cast). It is a gag's content, never
part of the enrichment. Authored in plain English and auto-tokenized on save.
It still holds eleven legacy "More art direction" fields, gone from the card
since PLAN_GAG_DIRECT_RENDER.md increment 2 and folded into scenes by
[the fold](#the-fold); increment 3 removes them.
→ [visual-pipeline](./visual-pipeline.md)

### Speech and thought bubbles

A moderator marks that a character is speaking or thinking something; the
pipeline turns that into its own dedicated engine instruction. The
engine-facing wording for a balloon has **exactly one author — the pipeline**,
never the moderator's Concept prose, so two descriptions of the same balloon
can't diverge. A bubble's **speaker** is picked from a dropdown of the
subject and the gag's [cast](#cast); the bubble stores the plain label
("mom"), and a saved speaker the cast lacks is shown as typed, marked, and
stops the save until it is re-picked or the scene shows them.
→ [visual-pipeline](./visual-pipeline.md)

### Cast

Who is in one [gag](#gag)'s scene besides the subject, each with a short
description that picks them out ("mom: the woman in the passenger seat").
Part of the gag's content, derived from its scene by cast extraction and never
typed; shown read-only on the gag card, it is what a bubble's speaker is picked
from. Not the [fact character list](#fact-character-list): that names who the
fact mentions; the cast names who this gag draws. "Extracted" only when its
`castExtraction` marker is set; an empty cast with the marker means nobody
else is there.
→ [visual-pipeline](./visual-pipeline.md)

### The fold

The one-off job that moves a gag version's legacy "More art direction" values
into its scene text, word for word, and reads every version's [cast](#cast).
A version whose conversion would change the picture is listed for a moderator
instead. Its originals are kept so a conversion can be reversed.
→ [visual-pipeline](./visual-pipeline.md)

### Fact character list

Everyone a fact names besides the subject — people and pets — each under a
short neutral **label** ("mom", "dog", "the referee"), shown with the stand-in
name where it is the subject's own ("Alex's mom"). An enrichment field
(`characters`), produced by its own versioned call and correctable by a
moderator as one override; cast extraction uses its labels to name the
characters a gag's scene shows, and the image planner reads it as naming
context, never as a cast list. A list is
"extracted" only when its `charactersExtraction` marker is set.
→ [taxonomy-and-enrichment](./taxonomy-and-enrichment.md)

### Look style

The named visual style applied to a render, contributing a suffix to the
compiled prompt. Frozen at attempt-construction as the [resolved-style
snapshot](#resolved-style-snapshot), so editing or deactivating a style can't
change a render already in flight. The catalogue is David's short list
(Issue #888, 2026-11-28): photoreal (no style) plus anime, 3D cartoon,
caricature, retro photo and painting; its copy lives in code
(`config/imageStyles.ts`) and reaches `look_styles` by migration (0188). A
chosen look is drawn on Nano Banana 2.1, no look on GPT Image 2.6.
→ [visual-pipeline](./visual-pipeline.md)

### Outfit

One of our own costume designs the star of an Overhype can wear, for a person
or for a pet, chosen at **Pick an outfit**. Wearing one comes with Legendary,
or with the picture a member's free Hy pays for. "Whatever the scene calls
for" is the default and means no outfit.
→ [membership-entitlements](./membership-entitlements.md)

### Reference image

Image material the engine is asked to preserve something from — a real
uploaded likeness, or a pet ([a subject is a person or a pet](./decisions.md#2026-11-15--a-pictures-subject-is-a-person-or-a-pet-vehicles-objects-and-mascots-are-not-subjects)). Which
one applies (or neither) is what [render mode](#render-mode) decides.
→ [visual-pipeline](./visual-pipeline.md)

### Readable-text policy

**There is no ban on an image containing readable text.** What's excluded is
narrow and fixed: nothing that identifies or brands the image is baked in as
rendered text — a meme's caption and the fact's own wording among them, since
those belong to the meme layer on top, where they stay editable. Signage,
screens, and scoreboards that are genuinely part of the scene are allowed, and
a moderator can lean into or away from them.
→ [visual-pipeline](./visual-pipeline.md)

### Stale render

**Retired for moderation renders (2026-11-15).** A render was "stale" when its
stored input hash no longer matched the review's. A gag's tile now shows the
render drawn from its current input, matched by content
(`fact_enrichment_snapshot`), so a change draws a new render and an older one
is history rather than stale (plan `docs/plans/PLAN_GAG_EXAMPLES.md`).
→ [visual-pipeline](./visual-pipeline.md)

### Prompt-identity snapshot

The render identity (name + pronouns, reduced to a short prompt-safe form)
resolved ONCE at attempt-construction and frozen on `render_controls`, so the
async worker never re-queries the live user. Distinct from the profile's own
stored name and the meme caption, which are untouched.
Only the legacy studio's user generate paths built it, and they were deleted with it in launch Phase 4; worker support stays for attempt rows that carry one ([`decisions.md`](./decisions.md#2026-10-22--the-legacy-meme-studio-is-deleted-the-user-generate-route-survives-photo-only-until-pulid-goes)).
→ [visual-pipeline](./visual-pipeline.md#frozen-render-inputs-identity--style-reproducibility)

### Resolved-style snapshot

The selected look-style's suffix, frozen at attempt-construction alongside the
prompt-identity snapshot, so a style edited or deactivated after a user clicks
generate can't change the pending render.
Only the legacy studio's user generate paths built it, and they were deleted with it in launch Phase 4; worker support stays for attempt rows that carry one ([`decisions.md`](./decisions.md#2026-10-22--the-legacy-meme-studio-is-deleted-the-user-generate-route-survives-photo-only-until-pulid-goes)).
→ [visual-pipeline](./visual-pipeline.md#frozen-render-inputs-identity--style-reproducibility)

### Engine

Any generative model the platform can call (`image | utility | llm`; the
`video` kind went with video in launch Phase 4 — ledger
[`docs/retired/README.md`](../retired/README.md)),
defined **only in code**, in `artifacts/api-server/src/lib/engines/`: there is
no engines table ([decisions.md, 2026-11-14](./decisions.md#2026-11-14--the-stored-ai-settings-and-the-engines-table-are-deleted-a-read-only-page-shows-the-values)). Every setting, from the
model and its call parameters to availability, tier, ordering and pricing, is a
field of the engine's code definition. The read-only `/admin/ai` page shows them.
→ [architecture-map](./architecture-map.md)

---

## Memes and the studio

### Meme

**The retired name for an [Overhype](#overhype)**, since 2026-12-24. The
`memes` table, the `/m/:slug` address, the `/api/memes` routes and the
identifiers built on them still carry the word until Issue #2297 renames them
(the page to `/o/:slug`; the other new names are proposed in the
[decision](./decisions.md#2026-12-24--the-rename-reaches-the-addresses-and-the-systems-own-names-issue-2297), not yet approved). Copy a person reads never says "meme";
it says "Overhype" (an [Overhype Photo](#overhype-photo) or an
[Overhype Reel](#overhype-reel) where the type matters). The rendered
artifact itself: a fact rendered to an image. Every tier makes them from their own
photo or an [AI Image](#ai-image). (Video memes and AI image memes were deleted in
launch Phase 4; a stored video meme is a soft-deleted row — ledger
[`docs/retired/README.md`](../retired/README.md).) The entries below, and the
docs they point to, still say "meme" where they describe that stored thing.
→ [product-brief](./product-brief.md), [meme-and-video-studio](./meme-and-video-studio.md)

### Studio

Where a user actually builds a meme from a fact — choosing a background,
composing it with the fact's text, and saving it. Two builders are live: the
guided builder wizard on a fact's page, and the single-screen remix builder
that a shared meme's page opens. The older legacy studio was deleted in launch
Phase 4 ([`decisions.md`](./decisions.md#2026-10-22--the-legacy-meme-studio-is-deleted-the-user-generate-route-survives-photo-only-until-pulid-goes)).
→ [meme-and-video-studio](./meme-and-video-studio.md)

### Recipe

How a photo meme is stored: **not a finished picture**, but a
record of which background was chosen and what text goes with it, composed
fresh every time someone views it. This is why a composition improvement
retroactively upgrades existing memes. A meme built on a stored image (an
upload, or an old AI-generated image) points at that real file.
→ [meme-and-video-studio](./meme-and-video-studio.md)

### Background

What a meme is built on top of before the fact's text is composed over it — the
user's own uploaded photo (the [stock image](#stock-image) and
[template](#template) alternatives are retired).
"Background" is the choice the
[studio](#studio) is organized around.
→ [meme-and-video-studio](./meme-and-video-studio.md)

### Stock image

**Retired.** A Pexels photo used as a meme [background](#background) or as a
moderation review aid, stored as a [recipe](#recipe) that re-fetched the photo
from Pexels on every view. Deleted with Pexels in launch Phase 4, removal 6
(ledger [`docs/retired/README.md`](../retired/README.md), lessons
[`docs/retired/pexels.md`](../retired/pexels.md)); the code as it stood is at
the tag `pre-cut/stock-pexels`.

### Template

**Retired** as a meme background. A built-in gradient background supplied by
Overhype.me, stored as a [recipe](#recipe) pointing at it. Deleted in launch
Phase 4, removal 5 (ledger [`docs/retired/README.md`](../retired/README.md));
the backgrounds as they stood are at the tag `pre-cut/templates`. A meme's
`template_id` column survives as the background label. A fact's tokenized
template is a different thing ([Fact](#fact)).

### Photo meme

A meme built from your own uploaded photo. Available to anyone signed in — no paid plan required — because it
costs nothing extra per meme to produce.
→ [meme-and-video-studio](./meme-and-video-studio.md)

### AI image meme

**Retired.** A Legendary-gated meme whose background was AI-generated: the
user's own photo styled into the fact's scene (PuLID). Its paths were deleted
in launch Phase 4 — the legacy studio's picker, `/generate-v2` and no-photo
`/generate` in removal 1, the wizard's "AI you" source, the remix builder's
stylise toggle and the rest of `/generate` with PuLID in removal 3 (ledger
[`docs/retired/README.md`](../retired/README.md); lessons
[`docs/retired/pulid.md`](../retired/pulid.md)). Launch Phase 7 rebuilds AI pictures of a real person on credits
([product strategy](./product-strategy.md#what-is-paid)).
→ [meme-and-video-studio](./meme-and-video-studio.md)

---

## Public site and sharing

### Screen-size copy

A smaller copy of a stored picture, made and stored by our server so a page
loads the picture at about the size it is drawn. One of five named sizes
(`avatar`, `thumb`, `tile`, `screen`, `og`), chosen by a `size` parameter on
the picture's own address; downloads and full-screen views keep the original.
A copy is a representation of its picture, never an object of its own: who may
see it, its holds and its deletion are its picture's. Phase 1 (Issue #2017)
copies member uploads; Overhypes and AI Images follow in Phase 2.
→ [security-model](./security-model.md#authorization--objects-media-and-memes)

### Facts page

The public catalogue shown four ways, each a tab at its own address: **Hot
Now** (`/hot`: only facts with [heat](#heat) above zero, hottest first),
**G.O.A.T** (`/goat`: all time, by [Wilson](#wilson-score)), **Freshly Minted**
(`/fresh`: newest first) and **Discover** (`/discover`: a random order fixed
for the visit by a seed the browser sends, the same pool for everyone). The
bare address opens Hot Now once ten facts are hot, G.O.A.T until then; a
named tab or a filter never moves the visitor. One filter box and the
hashtags narrow whichever tab is open. Hot Now and G.O.A.T cards carry the
fact's **real rank**: its place in the tab's whole public catalogue, the same
under any filter, never shared (equal facts go older first, Issue #1646), and
on G.O.A.T the number the fact's own page shows. Issue #1616, increment 2. On a
phone the list shows [hero cards](#hero-card) and, for a visitor back
after a week, the [returning-visitor strip](#returning-visitor-strip)
(increment 3).
→ [public-site-and-sharing](./public-site-and-sharing.md#the-facts-page)

### Hero card

The one card every list of facts shows (Issue #1673; everywhere since W25,
Issue #1566), also just called the [fact card](#fact-card): a card about
half the screen with the fact in the visitor's name, its rank and hashtags,
a picture (the member's own [AI Image](#ai-image) of themselves, else the gag example,
else a placeholder) down the right — or, when landscape, whole under the
fact — and the action row at its foot. The Facts page moves one card per
gesture, with no momentum, and so do the four lists that hold only facts
(Issue #2202); mixed search results and "More facts you'll like" scroll as
their page does.
It replaced the compact card, which expanded in place, and then the older
card the other screens still had.
→ [public-site-and-sharing](./public-site-and-sharing.md#the-facts-page)

### Seen list

The facts whose text a visitor has been **shown** in a public fact card:
visible in the viewport, never merely fetched or mounted below the fold. An
eligible member's is kept on the account, across devices
(`user_fact_preferences`: `last_displayed_at`, plus the retired
[Spotlight](#spotlight)'s `last_seen_as_hero_at`); everyone else's is kept in
the browser, and joins the account at sign-in. The latest recorded display is
the visitor's **last visit**. Read only by the
[returning-visitor strip](#returning-visitor-strip). Issue #1616, increment 3
(Q10: 2); named in the Privacy Policy.
→ [public-site-and-sharing](./public-site-and-sharing.md#the-facts-page)

### Returning-visitor strip

A slim two-line "Welcome back" strip above the Facts page's list, offering the
hottest fact with heat that is not on the visitor's [seen list](#seen-list) and
not on the open tab's first screen; shown once per session, only to a named
visitor whose last visit is seven or more days old, and never when no fact
qualifies. The successor of the [Spotlight](#spotlight). Issue #1616, increment
3 (Q6, Q8: 1).
→ [public-site-and-sharing](./public-site-and-sharing.md#the-facts-page)

### Top Facts

**Retired.** The all-time leaderboard page, replaced by the
[Facts page](#facts-page)'s G.O.A.T tab (Issue #1616); `/top-facts` and
`/hall-of-fame` open G.O.A.T. There is still **no ranking of people**
anywhere on the site — only facts are ranked.

### Spotlight

**Retired.** The home page's random fact ("Random Fact", with "Next Random
Fact"), drawn from the 50 hottest facts. Removed with its endpoint
(`GET /api/facts/hero`) when the [Facts page](#facts-page)'s tabs replaced
Home's feed (Issue #1616). Which facts it showed a visitor is kept — in the
browser, and on a member's account as `user_fact_preferences.last_seen_as_hero_at`
— as part of their [seen list](#seen-list); the
[returning-visitor strip](#returning-visitor-strip) took its place.

### Wilson score

The confidence bound on a fact's up/down votes (`facts.wilsonScore`) that
**alone** drives the all-time order: the [Facts page](#facts-page)'s G.O.A.T
tab and a fact's rank. Comment and share counts are shown alongside a ranked
fact but don't affect where it ranks.
→ [public-site-and-sharing](./public-site-and-sharing.md#the-facts-page)

### Fact card

The repeated unit every list of facts is built from: one fact, rendered for
the current name and pronouns, with its picture, [hashtag pills](#hashtag-pill)
and actions. There is one, the [hero card](#hero-card), on every screen that
lists facts (David, 2026-12-22, [`decisions.md`](./decisions.md)). A one-line
search suggestion and a fact quoted inside another screen are not cards.
→ [public-site-and-sharing](./public-site-and-sharing.md)

### Hashtags

Tags on a fact, AI-suggested at submission and editable by the submitter —
the only place they are generated; moderation edits them by hand and
generates none (David, 2026-11-24).
Browsing them happens two ways — a [hashtag pill](#hashtag-pill) on a fact card
filters the [Facts page](#facts-page) by that tag, and the page's filter box matches
hashtags as well as words. There is no list of hashtags to pick from and **no
dedicated hashtag directory page**; the unreachable one in the code was
deleted in launch Phase 4, removal 7 (ledger [`docs/retired/README.md`](../retired/README.md)).
→ [taxonomy-and-enrichment](./taxonomy-and-enrichment.md), [public-site-and-sharing](./public-site-and-sharing.md)

### Hashtag pill

A tappable hashtag on a [fact card](#fact-card). Tapping one opens the
[Facts page](#facts-page) filtered to that tag, which shows under the filter box
until it is cleared.
→ [public-site-and-sharing](./public-site-and-sharing.md)

### Trending Topics

The retired name of the [Facts page](#facts-page)'s separate hashtag strip.
The strip is gone, and so is the hashtag rail that followed it under the tabs
(removed on David's word of 2026-12-22, walk item W8): the filter box finds
hashtags, and a [hashtag pill](#hashtag-pill) filters by one.
→ [public-site-and-sharing](./public-site-and-sharing.md)

### Library

Your own private collection — your Overhypes, AI Images and photos, facts you liked
or submitted, your search history, and what you recently deleted — visible only
to you (`/library`). The only public per-person view is a creator's page
(`/@handle`), which lists just their public Overhypes, AI Images and approved facts.
→ [public-site-and-sharing](./public-site-and-sharing.md)

### Rich preview

The image/title/description card that appears when an **Overhype** or **AI Image**
link is shared into a chat app or social post (the OG card). Respects the same
privacy rule the item does, and exists **only** for those links — sharing a
fact, a search, or the home page produces no rich preview. Not to be confused with
[Preview](#preview), the submit-form step.
→ [public-site-and-sharing](./public-site-and-sharing.md)

### Personalized share link

Sharing a *fact* rewrites the link so whoever opens it sees the fact
personalized with the name you typed for them. Deliberately different from
sharing a *meme*, which passes along a finished, already-rendered object as-is.
→ [public-site-and-sharing](./public-site-and-sharing.md)

### Merch

**Retired.** Ordering a meme printed on a shirt, mug, or sticker through a
Zazzle affiliate redirect. Deleted in launch Phase 4, removal 4 (ledger
[`docs/retired/README.md`](../retired/README.md)); the flow as it stood is at
the tag `pre-cut/merch`.

---

## Community and engagement

### Reaction

One of 👍 🔥 😂 ❤️ 🤯, shown with its count, or the small 👎, which is never
counted or shown to anyone but admins. Every fact, Overhype, AI Image and comment
takes the row, and any content a person can have an opinion about will. A
verified member may hold several of the five on one item, each turned on and
off by tapping it; 👎 is held alone (choosing it clears the five, and choosing
any of the five clears it; Issue #1625). An emoji's count is the people who
chose it, and every number shown adds those counts (emotions); anything that
ranks counts a person once. For a fact's all-time standing (Wilson, which
drives the [Facts page](#facts-page)'s G.O.A.T tab and a fact's rank) a person holding any of the five counts as up
and a person holding 👎 as down. Search does **not** factor reactions in. Replaced the fact
**rating** (up or down) and the meme and comment **heart** in launch Phase 6
(migration 0199: an up became 👍, a heart ❤️, a down 👎).
→ [community-and-engagement](./community-and-engagement.md)

### Heat

What is hot **now**, as a property of a fact: the sum of its credited events
— a verified member's first reaction (not 👎), first share, and first Overhype or
AI Image made of it — each weighted (1, 3, 5) and halving every 90 days, the
four set in code (`HEAT_CONFIG`, `heat.ts`; moved off the removed Configuration
page by migration 0222). An event on an Overhype or
an AI Image credits its fact; a comment reaction credits nothing; each person
earns a fact credit once per item and kind. The [Facts page](#facts-page)'s
Hot Now tab (`sort=trending`) lists only facts whose stored heat is above zero,
by heat now, Wilson breaking ties — a fact credited once stays, sinking as it
decays, and an unheated fact is not on it; ten such facts make Hot Now the tab
the bare Facts address opens. [Wilson](#wilson-score)
stays the all-time ranking. The admin Facts list shows each fact's heat now and the
credited reactions, shares and makes behind it, and can be ordered hottest
first (Issue #1616). Launch Phase 6 (migration 0200; `artifacts/api-server/src/lib/heat.ts`).
→ [community-and-engagement](./community-and-engagement.md)

### Rating

**Retired** (launch Phase 6): the fact's up or down, now a [reaction](#reaction).

### Heart

**Retired** (launch Phase 6): the meme and comment heart, now a ❤️
[reaction](#reaction).

### Activity feed

A signed-in member's record of the outcomes of what they sent and of what
happened to them or their content (launch Phase 17, plan 1, increment 6):
one entry per occurrence, stored as structured data and worded when read.
Reactions received are grouped per item per UTC day and counted, never
attributed. The member's own just-done actions are kept but never listed.
→ [community-and-engagement](./community-and-engagement.md)

---

## Accounts and roles

### Role

Which standing category an account falls into — signed-out visitor,
[Unregistered](#unregistered), [Registered](#registered),
[Legendary](#legendary), or [admin](#admin), derived in that priority order
(admin beats Legendary beats registered beats unregistered). Always computed
fresh from actual account state, **never** trusted from something stored on
the session.
→ [accounts-and-auth](./accounts-and-auth.md), [security-model](./security-model.md)

### Registered

The free tier: the derived `registered` [membership tier](#membership-tier) —
**not** simply "has an account." An [unregistered](#unregistered) account
also has a row in the users table but is a distinct auth state the tier
derivation deliberately never promotes out of, precisely so an unregistered
account doesn't silently gain Registered's capabilities. A
Registered user can submit facts, comment, rate, and build
[photo memes](#photo-meme).
→ [membership-entitlements](./membership-entitlements.md)

### Unregistered

A distinct state below Registered: the `unregistered` value of the tier
enum, which the derivation never produces and never promotes out of. Nothing
in the code writes it to an account today (new accounts start `registered`);
it is the tier a signed-out visitor is treated as. Not the same thing as
having skipped [onboarding](#onboarding).
→ [membership-entitlements](./membership-entitlements.md)

### Legendary

The paid tier: Hypium (every month on Monthly, up front on Annual) and the
perks Pricing lists from `LEGENDARY_PERKS`: no Overhype.me watermark on Overhypes
and AI Images, private Overhypes and AI Images, a monthly [redo](#redo), a higher daily Overhype save limit, and no
ads (David, Q2: 1 on #1447; the Fact of the Day
email is free for everyone, and nobody signed in meets a CAPTCHA since 2026-12-22). (A photo avatar was a Legendary perk until 2026-11-23: a member's own
photo is now their picture, free for everyone: [*A member's picture*](accounts-and-auth.md#a-members-picture).) ([AI image memes](#ai-image-meme) went with PuLID in
launch Phase 4; Phase 7 brings AI pictures back on Hypium (then called credits), which anyone can
buy and membership adds with every payment: [product strategy](./product-strategy.md#what-is-paid).)
Bought as a monthly or annual subscription, held from an earlier
[Legendary for Life](#legendary-for-life) purchase, or comped by an admin.
→ [membership-entitlements](./membership-entitlements.md)

### Admin

An account with access to the [admin console](#admin-console). Separate from
membership tier (the `is_admin` flag, not a tier value). An admin viewing the
site "as a regular user" keeps backend admin permissions the whole time — that
toggle only changes what the interface shows.
→ [accounts-and-auth](./accounts-and-auth.md)

### View as regular user

The admin toggle for checking what an ordinary member sees. It changes **only
what the interface shows** — backend admin permissions are never actually
dropped. A small number of narrower endpoints check the toggle directly and so
*would* treat a viewing-as-user admin as a non-admin; that's a known
inconsistency in a corner, not how authorization works generally.
→ [accounts-and-auth](./accounts-and-auth.md)

### Suspend

An admin blocking a **person**, not the catalogue: the account is signed out
everywhere, refused at every sign-in door and every write, and shown only
*"This account is suspended."* Its content stays live and its billing is left
alone. An admin lifts it with unsuspend. Never written through `is_active`.
→ [accounts-and-auth](./accounts-and-auth.md#suspension)

### Account deletion

An account leaving, through the one deletion engine. A member's own request
re-authenticates, signs them out, hides their memes and media and starts cancelling billing at
once, then purges after **14 days** unless they press "Keep my account". An
admin's [removal](#remove) purges at once. Their photos, memes and generations
go; their facts persist, credited to a [former member](#former-member).
→ [accounts-and-auth](./accounts-and-auth.md#account-deletion)

### Former member

How a contribution kept after its author's [account deletion](#account-deletion)
is credited. A marker column (`submitter_deleted_at`, `author_deleted_at`) says
so; a bare null author would mean "system import". Facts always keep their
former-member credit; comments, pending submissions, links, votes and hearts
keep it when the member left, and are deleted on an admin's removal.
→ [accounts-and-auth](./accounts-and-auth.md#account-deletion)

### Deactivate

**Retired in launch Phase 5** (PR #837). It was the admin soft delete: one
`is_active` switch that meant both "banned" and "leaving". It became two
states: [suspend](#suspend) and [account deletion](#account-deletion).
→ [accounts-and-auth](./accounts-and-auth.md#account-lifecycle-suspension-and-deletion)

### Remove

An admin's [account deletion](#account-deletion) from the user editor ("Delete
User", confirmed by "Confirm Hard Delete"): purged at once, and, as the abuse case, the account's comments,
pending submissions, links, votes and hearts are deleted rather than kept, and
the totals they fed recounted. Facts still persist, credited to a
[former member](#former-member). A [quarantine](#quarantine) record's evidence
and row survive, by design — but not the attribution. Preserved evidence and
preserved *attribution* are different guarantees; only the first one holds.
→ [accounts-and-auth](./accounts-and-auth.md#account-deletion)

### Email verification

The one-time link sent after registering with email and password (or changing
the address); a provider's confirmed email counts too. **Since launch Phase 5 it
gates every write**: an unverified account can sign in and browse, and the
server refuses everything else until it verifies, then
[onboards](#onboarding).
→ [accounts-and-auth](./accounts-and-auth.md#email-verification)

---

## Payments and membership

### Membership tier

User entitlement level: `unregistered | registered | legendary`. **Derived,
never assigned, post-creation** — `users.membership_tier` is a projection
computed from a user's [entitlement sources](#entitlement-source), recomputed
on every change to them. Account creation is a separate one-time
initialization write, not a competing writer. (Admin [reinstatement](#reinstate),
which wrote it directly when a source refresh came back incomplete, was the one
exception; it was retired in launch Phase 5.)
→ [membership-entitlements](./membership-entitlements.md#the-one-thing-to-understand-before-anything-else)

### Entitlement source

A `membership_entitlements` row: one durable candidate for membership a user
has ever held, of type `stripe_subscription`, `stripe_lifetime_payment`, or
`admin_grant`. **Not** the same as "currently grants membership" — a cancelled,
refunded, or disputed source is retained, not deleted, and no longer qualifies.
A dispute closing anything but `lost` only clears the dispute hold; the source
still must pass its own lifecycle check. A user's tier is the **union** of
their qualifying sources, not a priority order — Legendary if *any* one
qualifies.
→ [membership-entitlements](./membership-entitlements.md#the-entitlement-model)

### Grace episode

The bounded window a `past_due` subscription keeps qualifying for — also called
the **grace window** — counted from the first failed charge on the earliest
still-unpaid invoice of the contiguous unpaid run. Not "however long Stripe
keeps retrying." If it can't be resolved and no deadline is already stored, the
source keeps qualifying without a deadline; if one *is* stored, an unresolvable
refresh leaves it in force, including past expiry.
→ [membership-entitlements](./membership-entitlements.md#grace-episodes--bounded-dunning-not-indefinite-retry)

### Cancel

Ending a subscription **at the end of the current billing period** — access
continues until then. Distinct from a refund, which is a separate event: a
subscription's access follows its own cancellation, not any refund issued
against it.
→ [membership-entitlements](./membership-entitlements.md)

### Reactivate

Undoing a pending [cancellation](#cancel) before it takes effect. **One of
several different "bring it back" actions, each on a different object** —
this one restores a *subscription*; "Keep my account" cancels an [account
deletion](#account-deletion) and unsuspend lifts a [suspension](#suspend) (the
old [reinstate](#reinstate) of a deactivated account is retired); and
[Resubmit for Moderation](#resubmit-for-moderation) restores an inactive
*fact*. They are not interchangeable.
→ [membership-entitlements](./membership-entitlements.md)

### Switch to Annual

Moving a monthly subscriber to the annual plan, with a prorated charge shown
before confirming. Exact for the ordinary single-item subscription; a
subscription carrying a non-membership add-on **listed first** is a known
edge case, because the switch inspects the first item rather than finding the
membership one.
→ [membership-entitlements](./membership-entitlements.md)

### Dispute hold

The disqualification an unresolved chargeback puts on an [entitlement
source](#entitlement-source). A dispute closing anything *but* `lost` only
clears the hold — the source still has to pass its own lifecycle check, so a
cancellation or refund that happened while it was disputed stays disqualified
regardless. Only `lost` is a separate, permanent disqualification.
→ [membership-entitlements](./membership-entitlements.md)

### Allowlisted product

The requirement that a Stripe-backed [entitlement source](#entitlement-source)
point at a product tagged as conferring membership — one of the checks a source
must pass to qualify. Applies to the **two Stripe-backed source types only**;
an [admin grant](#admin-grant) is authorized by the admin's own action instead,
since no product was purchased.
→ [membership-entitlements](./membership-entitlements.md)

### Entitlement sweep

The scheduled background pass that recomputes stored membership tiers. **Not
the same as the [recovery sweep](#recovery-sweep)** that requeues crashed jobs
— different subsystem, different job. The stored tier column can lag reality
between sweeps, but *access* never does: a lapsed [grace
episode](#grace-episode) demotes on every request via a live deadline check,
regardless of what the column says.
→ [membership-entitlements](./membership-entitlements.md)

### Credit

The code's name for [Hypium](#hypium): tables (`credit_ledger`,
`credit_purchases`), columns, ledger kinds, routes and Stripe metadata keys keep
"credit"; nothing a person reads does (Phase 17 plan 2, increment 1).
→ [Hypium](#hypium)

### Credit lot

One grant of [Hypium](#hypium), remembered with its source (the free Hy, a pack's
payment, a membership invoice, an admin's addition). Spending and removals draw
on the oldest lots first and name the lot they drew on, so the ledger can say
how many of a purchase's Hy are unspent, which a refund of that purchase
needs.
→ [membership-entitlements](./membership-entitlements.md#credits)

### Legendary for Life

The one-time purchase that was the alternative to a recurring subscription;
no longer sold, though a purchase made before that keeps qualifying. A **full**
refund removes access; a partial refund does not.
→ [membership-entitlements](./membership-entitlements.md)

### Admin grant

Comping Legendary by recording a grant — who granted it, when, and why —
rather than synthesizing a fake $0 payment. Shows up distinctly from real
revenue, so nobody mistakes a comp for a sale. Authorized by the admin's own
action, not by a purchased product.
→ [membership-entitlements](./membership-entitlements.md)

### Revoke

Ending an [admin grant](#admin-grant). It stays visible in history marked
revoked — a revoke only ends a grant, never deletes it.
→ [membership-entitlements](./membership-entitlements.md)

### Reinstate

**Retired in launch Phase 5** (PR #837), with [deactivate](#deactivate). It
was restoring a deactivated account and re-deriving its tier from Stripe. A
[suspension](#suspend) is lifted by unsuspend, which touches no billing, and a
deletion is undone by "Keep my account".
→ [accounts-and-auth](./accounts-and-auth.md#account-lifecycle-suspension-and-deletion)

---

## Admin console

### Admin console

The single gated area where the team operates the product — reviewing content,
managing users, tuning behavior, and watching the machinery. Reachable only to
signed-in [admin](#admin) accounts.
→ [admin-console](./admin-console.md)

### Facts editor

The broad admin screen for searching, editing, deactivating, or removing any
fact already in the system — distinct from the [review queue](#review-queue),
which only holds submissions awaiting a decision. Also where
[Resubmit for Moderation](#resubmit-for-moderation) lives.
→ [admin-console](./admin-console.md)

### Tier permissions grid

The admin screen showing features against membership tiers, so "can a free user
do X" is one clear answer. Read-only: the grid is code (`ENTITLEMENT_GRID` in
`featureAccess.ts`, launch Phase 13), and the page edits nothing.
→ [admin-console](./admin-console.md)

### Admin Field Reference

The **generated** field-level reference for the enrichment editor
([`ADMIN_FIELD_REFERENCE.md`](../ADMIN_FIELD_REFERENCE.md)). Never hand-edited
— a build check catches drift.
→ [admin-console](./admin-console.md)

---

## Background work

### Background work

Slow, unreliable, or expensive work run outside the request that triggered it —
AI classification, image generation, email, refresh cycles.
Recorded in the database rather than held in memory, so a restart mid-run
doesn't lose it.
→ [architecture-map](./architecture-map.md#async-jobs-and-queues)

### Async job queue

The durable `async_jobs` table (queue discriminator + JSON payload + dedupe key
+ retries; status `pending → processing → done | failed`), polled by a worker.
**Enqueue is not completion.**
→ [architecture-map](./architecture-map.md#async-jobs-and-queues), [async-ui-status](./async-ui-status.md)

### Lane

One of the independent scheduling groups (`fast` / `render` / `bulk` /
`ai_meme_backfill`) the async-jobs worker splits queues into, each
with its own poll timer, re-entrancy guard, and concurrency bound, so slow work
in one lane can never delay another's *scheduling*. What separates them is who
is waiting and what each job costs. The isolation is at the scheduling level
only — all lanes share one database connection pool.
→ [architecture-map](./architecture-map.md#async-jobs-and-queues)

### Claim

A worker taking a queued job so no other worker picks it up. Every claim
carries a **lease**: the claiming process, a token, and an expiry 90 seconds out
that the process renews every 20 seconds while it runs the job. A job whose
process stopped still *reads* as claimed until its lease lapses and the
[recovery sweep](#recovery-sweep) reaches it. Every finish and every effect a
second run would also make checks the token, so a run that has lost its claim
writes nothing (Issue #1000).
→ [architecture-map](./architecture-map.md#async-jobs-and-queues)

### Recovering

A job taken back from a process that stopped mid-run, for a queue whose handler
knows how to resume one (it declares a recovery protocol). Only a worker
declaring at least that protocol may claim it, and it stays recovering through
retries until it finishes. An email is also put in recovery when its run may
already have reached Resend: a send that failed or a run ended at its time
limit. Only a release that resends with the no-duplicate key may take it, never
an earlier one (Issue #1000, increment 3). Queue Health shows it as "Picking
back up". A render's tile does too, until a run after the reclaim fails and the
job is waiting out its retry, which the tile shows as "Retrying shortly…". Every
queue declares one: the two render queues since increment 2, the rest since
increment 3.
→ [architecture-map](./architecture-map.md#async-jobs-and-queues)

### Recovery sweep

The pass that puts a job whose process died mid-run back in the queue, every 30
seconds on its own timer. It takes a job only once its [claim](#claim)'s lease
has lapsed, so a job still being worked on is never taken from under itself.
Per queue, a switch decides how soon after that: at once (fast reclaim), or not
before 30 minutes after the claim. The switch is on for every queue but two
(Issue #1000, increments 2 and 3), so a job the server dropped is picked back
up in about two minutes; `ncmec_submit` and the operations drill keep the
30-minute wait on purpose. Not the same as the [entitlement sweep](#entitlement-sweep).
→ [architecture-map](./architecture-map.md#async-jobs-and-queues)

### Retry ceiling

The maximum attempts a queue allows a job before it finalizes to `failed`.
Persisted onto the row at finalization rather than re-resolved live, so a row's
[abandoned-no-retry](#abandoned-no-retry) reading stays pinned to the ceiling
that actually applied rather than whatever the config says today.
→ [decisions.md](./decisions.md#2026-07-30--queue-health-classification-persists-the-retry-ceiling-at-finalization-instead-of-re-deriving-it-live)

### Retention

The schedule on which old `done`/`failed` job rows are purged, per queue.
**Retention is not an audit log** — `async_jobs` is operational state, not
permanent history. The one deliberate exception is the alert about an abandoned
email, kept so the evidence outlives the thing it's evidence about.
→ [architecture-map](./architecture-map.md#async-jobs-and-queues)

### Two altitudes

The rule that every admin surface triggering background work shows status at
**both** per-item level (queued → working → done/failed/skipped/still-running)
and in aggregate (a running tally). A single spinner with no per-item detail is
a bug, not a valid loading state.
→ [async-ui-status](./async-ui-status.md)

### Queue Health

The admin surface showing whether the whole background-work system is alive,
built on [worker lane heartbeats](#worker-lane-heartbeat). A third reference
implementation of the [two-altitude](#two-altitudes) contract, plus an
unauthenticated liveness probe whose value is turning the verdict into an HTTP
status code while the process is still up.
→ [architecture-map](./architecture-map.md#worker-liveness-heartbeats--the-queue-health-surface-phase-1-pr-288)

### Worker lane heartbeat

A `worker_lane_heartbeats` row, keyed `(instance_id, lane)`, that one worker
instance publishes to say a lane is still ticking and how many jobs it has in
flight. The queue table alone can't distinguish "about to be claimed" from
"every worker died an hour ago."
→ [architecture-map](./architecture-map.md#worker-liveness-heartbeats--the-queue-health-surface-phase-1-pr-288)

### Bulk Media Backfill

**Retired** (it went with Taxonomy Health). It was the admin panel driving the
corpus-wide AI-meme backfill queue. Kept so older links resolve.
→ [architecture-map](./architecture-map.md#async-jobs-and-queues)

### Skipped

A job that completed **successfully** but whose handler found mid-run that its
work no longer applied. A `done` row does not always mean work happened — any
UI reading job status has to tell these apart from a plain success.
→ [async-ui-status](./async-ui-status.md)

### Terminal vs retryable

How the async-jobs worker classifies a handler failure. Terminal =
deterministic (re-running the same frozen inputs can't fix it) → the row fails
on the first attempt with a typed `code`. Retryable = the historical default →
backoff and retry up to `maxAttempts`.
→ [architecture-map](./architecture-map.md#async-jobs-and-queues)

### Abandoned no retry

The derived state for a `failed` row the worker won't retry — defined by
**no retry being available**, not by attempts having reached the ceiling.
Reachable two ways: a deliberate terminal classification that gives up before
the ceiling (attempts *below* the max), or a single-attempt queue whose one
attempt failed, ceiling or not. A different story from having retried
repeatedly and exhausted the budget, which is why the two are reported
separately.
→ [architecture-map](./architecture-map.md#async-jobs-and-queues)

### Sentinel

The value `0` on an `async_jobs` row's `max_attempts`, meaning "resolve the
retry ceiling from the queue's live `admin_config` setting" rather than a fixed
per-row override. Replaced with the resolved number once a row finalizes to
`failed`, so its [abandoned-no-retry](#abandoned-no-retry) classification stays
pinned to the ceiling that actually applied.
→ [decisions.md](./decisions.md#2026-07-30--queue-health-classification-persists-the-retry-ceiling-at-finalization-instead-of-re-deriving-it-live)

---

### Provider-resolved rate / operator-configured estimate

**Three** states, not two — the column is nullable:

- **`false` — provider-resolved.** Computed from the provider's own published
  rate, fetched by `getCachedPrice`, times the job's actual quantity.
- **`true` — estimated.** No provider rate resolved, so the figure came from the
  engine's configured estimate **or from a hard-coded fallback whenever no
  usable configured estimate resolves** (since migration 0138 the configured
  estimate is the engine's code definition; the `engines` row it was once read
  from is gone, [decisions.md](./decisions.md#2026-11-14--the-stored-ai-settings-and-the-engines-table-are-deleted-a-read-only-page-shows-the-values)) (the image pipeline falls back to the code catalogue's
  `estimatedCostUsdPerCall`; the video paths' hard-coded `0.05`/s fallbacks
  went with video in launch Phase 4, ledger
  [`docs/retired/README.md`](../retired/README.md)). All of these are
  estimates; the column does not distinguish them, and `memberCosts.ts`'s own
  contract says so.
- **`NULL` — unclassified.** Rows written before Release B, which
  migration `0101` added the column to without classifying. Release C's backfill
  narrows this; until it runs, **a query treating `NULL` as impossible is
  wrong**.

**Neither is a "measured" cost, and that word is retired here.** No ledger row
holds an actual charge reconciled against the provider — even the
provider-resolved side is a published rate multiplied by a quantity we computed.
Calling it measured invites a reader to treat these rows as billing
measurements, which is exactly the misreading a spend total should not encourage.

The term keeps coming back because "measured vs estimated" is the natural
English pairing and the correct pair is a mouthful — it was corrected out of
the `is_estimated` plan during its review, then reintroduced in that same arc's
documentation harvest and caught again in PR #509 round 2. If you find yourself
writing "measured," this entry is why not.
→ [decisions.md](./decisions.md), [deferred-work](../engineering/deferred-work.md)

## Ways of working

### Workstream

One unit of work (a feature, a bugfix, a `/document` harvest) tracked
end-to-end by a single GitHub issue — except sensitive/disclosure-carve-out
work, which is a private draft Project item instead. Runs the full lifecycle
(Discovery→UAT) only when there's product-visible behavior to verify.
Deliberately **not** the same as a session or a PR: a workstream outlives both
and can span several PRs.
→ [workstream-tracking](./workstream-tracking.md)

### State of Play block

The standard block maintained in a workstream issue's body: current stage,
whose turn it is, the open question in plain language, artifact links, and how
to resume. It exists so a workstream can be picked up **cold in a fresh
session**.
→ [workstream-tracking](./workstream-tracking.md)

### David-gate

A lifecycle stage only David can move past, marked 🛑 in the chat
interruption banner: the **scope-of-work gate** (before Planning), **Plan
approval**, and **UAT**. One glyph means "David" everywhere. **Only Plan
approval and UAT are also board Status options** — the scope-of-work gate
has no Status value of its own; the issue stays at `stage:planning` with
`waiting:david` for its duration, so it's visible on the board only through
`waiting:david`, not a distinct stage. The board's own Status option for
Merge is still verbatim named `🛑 Merge` (a known interim mismatch pending
an option rename), so an ordinary self-merged workstream can briefly
*display* that glyph at `stage:merge` without actually needing David — the
label semantics here are the truth, not the board's stale option name.
Merge itself stopped being a gate 2026-08-15 — the driving agent self-merges
once the ready bar is met — except a PR that widens the agent's own
guardrails or authority, which stays David-merge-only.
→ [workstream-tracking](./workstream-tracking.md)

### UAT-descent stack

What happens when David's UAT surfaces a bug that turns into real work of
its own (the PR #213 → admin-permission-rebuild shape) — pre-launch, chasing
it is usually right, but the interrupted UAT can't be allowed to get lost.
The `Blocked by: #N` chain from the interrupted workstream to the new
work — carrying only issue numbers — **plus a State-of-Play note on the
interrupted issue recording which UAT step failed** together are the call
stack: it nests to any depth, and pops on its own when a blocker closes —
surfacing the interrupted UAT as the top recommendation again. Priority
**inherits down the chain**, which is what makes a deep rebuild correctly
outrank starting anything new. Has a park escape hatch for a descent that
outgrows the UAT it interrupted.
→ [workstream-tracking](./workstream-tracking.md#when-uat-finds-a-bug-the-descent-stack)
