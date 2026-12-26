# Chapter 3 · Moderation

> How a user-submitted fact gets reviewed and either published or rejected —
> the four steps it passes through, and why the process is shaped to spend
> money only on submissions a human has already vouched for.
>
> **Overhype.me has two separate moderation systems**, and this chapter is
> mostly about the first: *content quality* ("is this joke good enough to
> publish?"). The second is *[legal/safety](../ai-context/glossary.md#legalsafety-moderation)* ("is this content illegal?") — a
> completely separate track with different machinery, covered in its own
> section at the end.
>
> Deep specs: [`moderation-workflow.md`](../ai-context/moderation-workflow.md)
> (content quality),
> [`legal-safety-moderation.md`](../ai-context/legal-safety-moderation.md)
> (legal/safety).
> Rationale history: [`decisions.md`](../ai-context/decisions.md).

## What it does

Every fact entering the system — a user's submission, the one way in — lands
in a [review queue](../ai-context/glossary.md#review-queue), not the live catalogue. There is no other way in: a fact
cannot be created directly. A moderator takes it through four steps —
**[Triage](../ai-context/glossary.md#triage)**, **Analysis**, **Gags**
and **Approved Renders** — and only a fact that clears them goes live. The
whole design answers two questions cheaply and in order: *does this fact
deserve to exist?*, then *does its joke work as a picture?* Nothing is drawn
until the moderator asks for it, one render at a time.

Going live is gated just as strictly on the way out: a fact cannot be
published, by any code path, without an approved gag, and a gag is offered
only with its approved male [example](../ai-context/glossary.md#example) (female and pet are optional since
2026-11-28) — the database itself refuses both
([decision](../ai-context/decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346)).

## How it works

### For the moderator (four steps)

The review fills the screen and has four steps (rebuilt in launch Phase 13,
increment 2, and given the whole screen on 2026-12-25). The top line always
shows the fact, a tap away from its full wording, and one bar at the bottom
holds the actions. Closing a review returns to the same place in the queue, and
its web address leads back to the same fact and gag.

1. **Triage.** The cheap first pass. The moderator sees the submitted fact
   (its wording can be edited here and only here), the duplicate check's
   verdict and who sent it, and either **rejects** it (with a reason) or
   **[provisionally approves](../ai-context/glossary.md#provisional-approval)** it. The call is the moderator's own: there
   is no AI suggestion here. Provisional approval is the moment the paid
   **[moderation prep](../ai-context/glossary.md#moderation-prep)** may begin.

2. **Analysis.** The fact is read: research, then a draft humor note saying
   what the joke is. Gag ideas start from that draft as soon as the reading
   finishes. The moderator edits the note if needed and approves it; an
   approved note that differs from the one the ideas were written from has
   them written again.

3. **Gags.** One screen for writing the gags and seeing how they draw, the
   same one an approved fact has. A short list holds the fact's
   [visual gags](../ai-context/glossary.md#visual-gag), each with its state; one gag shows at a time, its words
   beside its picture, so the picture stays in view while the words are
   edited. Moving to another gag loses nothing unfinished. The AI's **gag
   ideas** sit over a gag's words: open while it has none, folded once it
   does. The words are its scene and its speech bubbles. Three small tiles choose the male, female or pet picture, and
   choosing never draws. **Saving a gag draws nothing; drawing saves it first,
   then asks for one picture of the chosen subject.** The first draw also
   checks that the gag ideas are written and a scene is saved, and only then
   moves the fact into testing renders. A line over each gag shows its five
   steps, which are done and which is next: write the gag, test renders, pick
   the example, cover the face, approve. Any finished picture drawn from the
   words as they are now can become the example, an earlier one included.
   Picking the male one opens the next step, where the whole picture fills the
   column and the moderator places the oval over the star's face. The last step
   shows the example as everyone sees it, with its one-line description to
   check and approve. Under the picture is **every version** drawn, newest first: any
   two can be compared with the changed words marked, and an earlier version's
   words can be brought back without drawing.

4. **Approved Renders.** What has been approved: each gag's **[hero render](../ai-context/glossary.md#hero-render)**
   (its male example) and any female and pet examples, the final hashtags,
   and **Approve for Production**, which publishes the fact. A place per gag
   waits for styled examples, which come later.

**Reject, with a reason, is on every step until the fact goes live**, and says
what it will do before it does it. A note written while rejecting is never sent
with an approval. Rejecting a submission that never went live
deletes its unpublished fact and its renders; the review and its reason stay.

**Working in batches.** The moderation queue has two more views, and the
[admin dashboard](./11-admin-console.md#the-dashboard-what-needs-you-now)'s
"Needs you" rows open them directly. **Renders
to review** lists every finished render waiting for approval across all facts
being tested; the moderator ticks several and approves them together, each
through the same approval as one click. **Ready to publish** lists the facts
whose every gag has its approved male example; ticking several and publishing
them runs the same production approval once per fact. A render or fact that
changed since it was shown is refused with the reason, and the rest go ahead.
**Approving renders never publishes anything**: a fact goes live only when
someone asks for it to be published, one at a time or as a batch.

**Working from the keyboard.** The queue and every step take single keys —
next and previous fact, accept, reject for a reason, save, save and draw,
approve a render, publish — each shown beside its button. A key only presses
a button that is already on screen and enabled, it does nothing while you are
typing in a field, and a reject key has to be pressed a second time to
confirm. The full list is in
[`11-admin-console.md`](./11-admin-console.md#reviewing-content).

Throughout, the queue and the modal show live status at [two altitudes](../ai-context/glossary.md#two-altitudes) — a
per-fact "what's happening now" and an aggregate view — so a moderator never
has to guess whether [background work](../ai-context/glossary.md#background-work) is running, done, or stuck.

### Taking a fact down, and bringing it back

An admin can deactivate a live fact ([Active](../ai-context/glossary.md#active) → not) at any time from its
sheet on the [Facts](../ai-context/glossary.md#facts-editor) screen — that always works, immediately, and keeps
members' Overhypes, pictures and comments. **Reactivate** puts it back on the
site, but only if its published gags still meet the same go-live rule
publication checks: every offered gag has its approved male example. If they
don't, it is refused with what is missing. A fact is never sent back through
the review queue: the old "Resubmit for Moderation" path was removed in the
fact lifecycle rebuild (plan `docs/plans/PLAN_FACT_LIFECYCLE_REBUILD.md`).

### Underneath (plain-language machinery)

A submission becomes a row in a review table with a coarse status
(`pending/approved/rejected`) and a fine-grained **[workflow stage](../ai-context/glossary.md#workflow-stage)** that drives
the four steps. Provisional approval creates an **inactive "[staging fact](../ai-context/glossary.md#staging-fact)"** — a
real catalogue row that isn't published yet — and all the paid prep (AI
classification) runs against *that*, with no renders yet;
test renders are a separate, later spend, each one drawn only when the
moderator asks for it. The live catalogue is never touched by in-progress work.
Approving for production simply flips the staging fact to live.

Renders are **matched to their input**: a gag whose content has not changed
keeps its render, and a gag returned to earlier content shows that content's
render again rather than drawing a new one.
(Until 2026-11-15 every re-approval re-rendered from scratch.)

What a moderator sees as one Gags step is still two stored
stages underneath — writing gags, then testing renders — and the first draw
is what moves a fact from one to the other. Keeping the stages
separate is what keeps a rule from before the merge true: once rendering has
begun, freshly written gag ideas arrive only as cards to use, and never
replace a drawn gag or its approved example by themselves.

## The other moderation system: legal and safety

Everything above is about whether a fact is *good enough* to publish.
Running alongside it, and sharing nothing with it, is a second system
asking a completely different question: **is this content illegal?**

### What it does

Images entering the product — a photo someone uploads to put their face
in an Overhype, and imagery the AI generates — are checked by automated
safety controls before they can become anything a user saves or shares.

**Those controls are not all the same thing, and the difference is worth
stating plainly.** Matching an image against known child sexual abuse
material is a specific capability that works by comparison against an
existing catalogue of it. Assessing a novel image for whether it looks
abusive is a different and weaker kind of judgment. Overhype.me uses both
kinds, but they don't apply uniformly to every path, and the second kind
should not be described — or relied on — as though it were the first.

If an image is [refused](../ai-context/glossary.md#refused), the person who uploaded it gets a plain,
deliberately unspecific message that the image can't be uploaded — it
never says which check objected or why. That's on purpose: a detailed
rejection reason is a free hint for anyone probing to find what gets
through.

### What happens to refused content

Refused content is, where it happens, **[quarantined](../ai-context/glossary.md#quarantine)** — a stronger thing
than "hidden": preserved as evidence in storage the ordinary serve routes
have no path to — no admin viewer, no share link. That is not the same as a
proven absolute access-control guarantee against every code path; see the
glossary entry. The upload itself simply fails; no Overhype is ever created from
it.

**Preservation isn't currently universal, though.** Some refusal paths
block the content without keeping a copy of it, so "refused" and "kept as
evidence" aren't the same thing today. The blocking works either way;
what varies is whether there's a record afterward.

Quarantine is a **one-way door**. There's no appeal, no release, and no
re-review of the content — by design, not by omission. (A case set aside for
reporting does get an admin's decision on the Safety screen — closing it as
not reportable, for one — but the content stays quarantined whatever is
decided.)

### Why the evidence is kept, and kept away from deletion

US law obliges a platform that becomes aware of apparent child sexual
abuse material to preserve the report and its supporting evidence for a
minimum period. Overhype.me implements that in a few deliberate ways:
storage refuses to delete anything in the protected area without an
explicit override, and the records deliberately survive even a full
account deletion — deleting a user detaches their name from the record
but never removes the record or the evidence.

When you confirm a report that a picture involves a minor, the case keeps
every version people could see. A maxed AI Image is kept as both its maxed
picture and its page picture, because enlarging can change a face. The
Safety screen lists the files by number and name, and the case counts as
deleted only when all of them are.

The audit trail is protected in the opposite direction, too: a record
that has been acted on can't be deleted at all, and the log of *who* acted
on it deliberately isn't tied to their account — so removing an admin
account can't erase the trace of what that admin did.

### What's built, and what honestly isn't

This is the part worth being precise about, because safety infrastructure
described optimistically is worse than none.

**Working today:** the scanning, the refusal, the quarantine, and the
evidence preservation. Admin alerting exists but is only partially
wired — some quarantines raise an alert and some currently don't.

**Not working yet:** the actual reporting to the national clearinghouse
that handles these referrals. The pieces for it are built — the worker that
files a report, an admin Safety screen for reviewing reported cases, and an
alert when a filing *fails* (distinct from the partial alerting that exists
today for some refusals) — but automatic filing is deliberately switched
off, and real filing only ever runs from the published app —
**no report has ever been filed from this system.** The settings that would
turn filing on are locked: the normal settings screen refuses to change
them, and the Safety screen switches real filing on only once a test filing
has been acknowledged and the connection checks out, precisely so nobody can
switch on live reporting before its safeguards are in place.

**A gap worth naming:** a substantial share of refusals are recorded and
then seen by nobody — there's no screen anywhere that shows those
records, and alerting doesn't cover every case. The content is still
blocked, every time; what's missing is a human ever looking at what was
blocked, or being able to.

**A consequence worth naming too:** because refusals are automated,
permanent, and unreviewable, a false positive on an ordinary image is
currently unappealable. There is no path to have a wrongly-refused image
looked at by a person.

### Why it's separate from the review queue

The two systems never touch, and that's structural rather than
coincidental. Content quality is a judgment call a moderator makes about
whether a joke is worth publishing; this track is an automated call made
before a human is ever involved. A moderator can't approve their way past
a refusal — not because a rule forbids it, but because a refused upload
never becomes a reviewable item in the first place.

**Don't read "legal/safety" as meaning every refusal here is a finding
about legality.** The checks in this track aren't all the same kind of
thing: one is a comparison against known illegal material, while another
is an adjustable content-rating judgment. A refusal from the second kind means
"this tripped a content-safety filter," not "this was determined to be
illegal" — and the records it produces shouldn't be read, by an operator
or by anyone downstream, as if it did.

## Why it works this way

- **A refusal message says as little as possible, on purpose.** Telling
  someone precisely why an image was rejected tells them what to change —
  which is useful feedback for an ordinary mistake and an instruction
  manual for someone deliberately probing the system. For this specific
  category, the second concern wins.
- **Quarantine preserves rather than deletes**, because for this category
  the legal obligation runs the opposite direction from the usual privacy
  instinct: the evidence has to survive, including surviving the deletion
  of the account that produced it.
- **The reporting switches are locked rather than merely left off.**
  Being switched off and being impossible to switch on through the normal
  admin screen are very different guarantees, and only the second one
  prevents a well-meaning admin from activating a legally-consequential
  integration before its safeguards exist.
- **Cost-gating, in order.** Enrichment and renders both cost
  money. A cheap human triage gate first means no expensive work runs on
  spam, duplicates, or low-quality submissions. An AI suggestion at that
  gate was tried and removed (2026-12-05): a person decided faster than it
  advised, and it was a paid call on every submission. → [Staged, cost-gated moderation](../ai-context/decisions.md)

- **The [Visual Concept](../ai-context/glossary.md#visual-concept) earned its own gate.** It used to be one control buried in
  a single bundled "visual review" step, and renders fired the instant
  classification finished. But with a strong [visual planner](../ai-context/glossary.md#visual-planner), the concept became
  *the* description of how a gag works as a picture — so it now deserves a human
  eval on every fact, and the full set of renders shouldn't be drawn until that
  eval passes. That's why the flow was split into an explicit **Visual Concept**
  gate before **Test Renders**. (Launch Phase 13 later put writing and drawing
  gags on one screen; the gate survives as the check the first draw
  makes.) From 2026-11-15 to 2026-11-25 a save or the
  Gags approval drew one male render by itself; since 2026-11-25 every render is
  drawn when the moderator asks, because a render drawn by itself paid for a
  version that was still changing.
  → [Visual Concept is a mandatory human gate before any render spend](../ai-context/decisions.md#2026-07--visual-concept-is-a-mandatory-human-gate-before-any-render-spend-three-step-moderation),
  [amended 2026-11-15](../ai-context/decisions.md#2026-11-15--a-gag-carries-a-male-a-female-and-a-pet-example-renders-are-drawn-as-the-moderator-iterates),
  [and 2026-11-25](../ai-context/decisions.md#2026-11-25--every-render-is-drawn-on-request-nothing-draws-by-itself)

- **The *saved* concept is the contract, not the AI's suggestions.** Approval
  checks the persisted scene, never an unsaved draft or the AI candidate cards —
  and a concept saved before a later tweak still counts (only missing/failed/
  still-generating ideas block approval). This keeps "what the moderator approved"
  unambiguous.

- **A render belongs to the content it drew.** A gag's tile shows the render of
  its current content, so a render is never shown for content it did not draw
  and never redrawn for content it already did. (Until 2026-11-15 a re-approval
  forced a fresh batch and ignored the old one, which re-spent on unchanged
  gags.)

- **Existing in-flight reviews were left where they were.** Facts already at the
  render step when this shipped keep working under the old gates; the new concept
  gate only applies if a moderator voluntarily sends one back. No risky
  back-migration of live moderation state.

- **One go-live rule, wherever a fact goes live.** Publication, publishing a
  batch and reactivating a deactivated fact all apply the same check, so no
  path can put a fact on the site without an approved example for every gag
  it offers. → [Fact lifecycle closed: one entrance,
  one exit](../ai-context/decisions.md#2026-07-23--fact-lifecycle-closed-one-entrance-one-exit--activation-is-moderation-only-and-deactivation-is-reversible-through-moderation-not-a-direct-toggle)
  (its "resubmit through moderation" half was later replaced by Reactivate's
  check)

- **Writing and drawing became one screen because that loop was the slow part.**
  Writing a gag and seeing how it draws used to sit on two steps, with an
  "approve the gags" step between them, so every tweak was a round trip. The
  merge keeps every gate it replaced — the first draw still checks that a
  scene is saved and the gag ideas are written — and still draws nothing
  unless the moderator asks (launch Phase 13, increment 2; plan
  `docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md`, Q9).

- **Batches save clicks, never checks.** Approving several renders or
  publishing several facts runs each one through exactly the path a single
  click takes, and refuses any item that changed after the moderator looked
  at it — so a batch can't publish something nobody saw. Approving renders
  and publishing stay two separate acts on purpose.

## Boundaries & known limitations

- **Nothing draws by itself.** Saving a gag, switching between its male, female
  and pet pictures, or bringing back an earlier version draws nothing; every render, male included, is drawn when the moderator asks, on
  the moderation screen and the fact sheet alike. Iterating on a gag costs only
  the pictures the moderator chooses to draw, and its female and pet renders
  are usually drawn once the gag works. A render is matched to its input, so a
  gag returned to earlier content shows that content's render again rather
  than drawing a new one.
- **Every offered gag needs its male example.** A gag reaches users only with
  its male render approved as its example; female and pet examples are
  optional (since 2026-11-28), and there is no waiver and no "no-hero
  fallback" (decided 2026-10-06, reshaped by the
  [product strategy](../ai-context/product-strategy.md#gags-and-examples) on
  2026-11-11). The Approved Renders step shows the male example as the gag's
  hero render.
- **Styled examples are not drawn yet.** Approved Renders keeps a place per
  gag for examples in each look, but nothing draws or approves them in this
  version.
  ([Stock images](../ai-context/glossary.md#stock-image) were a further review
  aid until Pexels was deleted in the launch programme's cut phase.)
- **Visual ideas can fail or be absent.** Generation is a real AI call; a failed
  or never-generated state blocks gag approval with a clear "regenerate" action
  rather than a silent block — and a required step that never ran reads as "not
  generated," never as a spinner.

## Going deeper

- Spec: [`moderation-workflow.md`](../ai-context/moderation-workflow.md) — stages,
  staging facts, rejection paths, the refresh ([send-back](../ai-context/glossary.md#send-back-to-review)) cycle.
- Legal/safety spec:
  [`legal-safety-moderation.md`](../ai-context/legal-safety-moderation.md) —
  the scanning layers, quarantine, evidence retention, and the current
  built-vs-not state of NCMEC reporting. Note that specific detection
  values are deliberately omitted from that document, and from this
  chapter, so they aren't published in a public repo.
- Related: [`visual-pipeline.md`](../ai-context/visual-pipeline.md) (the Visual
  Concept and how it becomes an image),
  [`taxonomy-and-enrichment.md`](../ai-context/taxonomy-and-enrichment.md)
  (classification + versioned refresh),
  [`async-ui-status.md`](../ai-context/async-ui-status.md) (the two-altitude
  status rule the queue follows).
- Rationale: the moderation entries in
  [`decisions.md`](../ai-context/decisions.md).

**Next:** chapter 4 — [`4-taxonomy-and-enrichment.md`](./4-taxonomy-and-enrichment.md),
what happens to an approved fact's classification and how a refresh keeps it
current.

*Verified against `4fd4c66` (2026-08-09) · claim inventory in PR #381. The
launch Phase 13 refresh (the workbench, batches, keys and Reactivate)
verified against `4ca179d` (2026-12-04); the triage suggestion's removal
(Issue #1607) recorded 2026-12-05.*
