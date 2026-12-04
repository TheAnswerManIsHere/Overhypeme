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

Every fact entering the system — a user submission or an admin/API [bulk import](../ai-context/glossary.md#bulk-import) — lands
in a [review queue](../ai-context/glossary.md#review-queue), not the live catalogue. There is no other way in: a fact
cannot be created directly. A moderator takes it through four steps —
**[Triage](../ai-context/glossary.md#triage)**, **Reading**, **Gags and renders**
and **Approved Renders** — and only a fact that clears them goes live. The
whole design answers two questions cheaply and in order: *does this fact
deserve to exist?*, then *does its joke work as a picture?* Nothing is drawn
until the moderator asks for it, one render at a time.

Going live is gated just as strictly on the way out: a fact cannot be
published, by any code path, without an approved gag, and a gag is offered
only with its approved male example (female and pet are optional since
2026-11-28) — the database itself refuses both
([decision](../ai-context/decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346)).

## How it works

### For the moderator (four steps)

The review opens as a four-step wizard (rebuilt in launch Phase 13,
increment 2):

1. **Triage.** The cheap first pass. The moderator sees the submitted fact
   (its wording can be edited here and only here), the duplicate check's
   verdict, who sent it, and the **AI's suggestion** — accept, or reject for
   a named reason, with why — and either **rejects** it (with a reason) or
   **[provisionally approves](../ai-context/glossary.md#provisional-approval)** it. The suggestion is advice and
   nothing more: it moves no fact, and the queue's header shows how often the
   moderator's own call matched it. Provisional approval is the moment the paid
   **[moderation prep](../ai-context/glossary.md#moderation-prep)** may begin; before it, the only spend is that
   small suggestion.

2. **Reading.** The fact is read: research, then a draft humor note saying
   what the joke is. The moderator edits the note if needed and approves it,
   which starts the gag ideas.

3. **Gags and renders.** One screen for writing the gags and testing how they
   draw. At the top, the **gag ideas** — shown as they are being written, so
   the moderator sees at once that ideas are coming — each offering to be used
   as a gag. Below, one card per [visual gag](../ai-context/glossary.md#visual-gag): its scene and
   speech bubbles, its one-line description, and **one render window** with a
   choice of subject — male, female or pet, opening on male. Switching the
   choice never draws. **"Save" stores the gag and draws nothing; "Save and
   draw" saves it and asks for one render of the chosen subject.** The first
   "Save and draw" also checks that the gag ideas are written and a scene is
   saved, and only then moves the fact into testing renders. **"Approve this
   render"** makes a render that gag's example. Each gag keeps its **drawn
   versions**: pick two to see their scenes side by side with the changes
   marked, and "Use this version" to bring an earlier scene back.

4. **Approved Renders.** What has been approved: each gag's **hero render**
   (its male example) and any female and pet examples, the final hashtags,
   and **Approve for Production**, which publishes the fact. A place per gag
   waits for styled examples, which come later.

**Reject, with a reason, is on every step until the fact goes live**, after a
confirmation once past triage. Rejecting a submission that never went live
deletes its unpublished fact and its renders; the review and its reason stay.

**Working in batches.** The moderation queue has two more views. **Renders
to review** lists every finished render waiting for approval across all facts
being tested; the moderator ticks several and approves them together, each
through the same approval as one click. **Ready to publish** lists the facts
whose every gag has its approved male example; ticking several and publishing
them runs the same production approval once per fact. A render or fact that
changed since it was shown is refused with the reason, and the rest go ahead.

Throughout, the queue and the modal show live status at [two altitudes](../ai-context/glossary.md#two-altitudes) — a
per-fact "what's happening now" and an aggregate view — so a moderator never
has to guess whether [background work](../ai-context/glossary.md#background-work) is running, done, or stuck.

### Taking a fact down, and bringing it back

An admin can deactivate a live fact ([Active](../ai-context/glossary.md#active) → not) at any time from the [Facts editor](../ai-context/glossary.md#facts-editor) — that
always works, immediately. Bringing one back is deliberately **not** a
same-click undo: the Active toggle can't be switched back on directly, because
doing so would skip the whole review this chapter describes. Instead, an
inactive fact gets a **"[Resubmit for Moderation](../ai-context/glossary.md#resubmit-for-moderation)"** button, which re-enters
it directly at prep and clears the two remaining gates — Visual Concept, then
Test Renders — under its existing history; Triage is not presented again.
Nothing about a deactivated fact is ever truly stuck: it's always one
resubmit away from re-entering the queue.

### Underneath (plain-language machinery)

A submission becomes a row in a review table with a coarse status
(`pending/approved/rejected`) and a fine-grained **[workflow stage](../ai-context/glossary.md#workflow-stage)** that drives
the three gates. Provisional approval creates an **inactive "[staging fact](../ai-context/glossary.md#staging-fact)"** — a
real catalogue row that isn't published yet — and all the paid prep (AI
classification) runs against *that*, with no renders yet;
test renders are a separate, later spend, each one drawn only when the
moderator asks for it. The live catalogue is never touched by in-progress work.
Approving for production simply flips the staging fact to live.

Renders are **matched to their input**: a gag whose content has not changed
keeps its render, so bouncing a fact back to the Visual Concept step and
re-approving draws only what an edit made new. (Until 2026-11-15 every
re-approval re-rendered from scratch.)

## The other moderation system: legal and safety

Everything above is about whether a fact is *good enough* to publish.
Running alongside it, and sharing nothing with it, is a second system
asking a completely different question: **is this content illegal?**

### What it does

Images entering the product — a photo someone uploads to put their face
in a meme, and imagery the AI generates — are checked by automated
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
glossary entry. The upload itself simply fails; no meme is ever created from
it.

**Preservation isn't currently universal, though.** Some refusal paths
block the content without keeping a copy of it, so "refused" and "kept as
evidence" aren't the same thing today. The blocking works either way;
what varies is whether there's a record afterward.

Quarantine is a **one-way door**. There's no appeal, no release, and no
re-review — by design, not by omission.

### Why the evidence is kept, and kept away from deletion

US law obliges a platform that becomes aware of apparent child sexual
abuse material to preserve the report and its supporting evidence for a
minimum period. Overhype.me implements that in a few deliberate ways:
storage refuses to delete anything in the protected area without an
explicit override, and the records deliberately survive even a full
account deletion — deleting a user detaches their name from the record
but never removes the record or the evidence.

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
that handles these referrals. The plumbing for it has been built and
tested, but it's deliberately switched off and connected to nothing —
**no report has ever been filed from this system.** Several later stages
haven't been built at all: the worker that would submit reports, an admin
screen for reviewing any of this, and alerting for when a submission
*fails* (distinct from the partial alerting that exists today for some
refusals). The settings that would turn filing on are locked: the product
refuses to change them through the normal settings screen, precisely so
nobody can switch on live reporting before the rest of it exists.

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
is an adjustable content-rating judgment that can even be affected by a
user's own content preferences. A refusal from the second kind means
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
  spam, duplicates, or low-quality submissions. The one paid call before
  that gate is the triage suggestion, a small text-model call that only
  advises, because deciding the queue faster was worth its cost. → [Staged, cost-gated moderation](../ai-context/decisions.md)

- **The Visual Concept earned its own gate.** It used to be one control buried in
  a single bundled "visual review" step, and renders fired the instant
  classification finished. But with a strong [visual planner](../ai-context/glossary.md#visual-planner), the concept became
  *the* description of how a gag works as a picture — so it now deserves a human
  eval on every fact, and the full set of renders shouldn't be drawn until that
  eval passes. That's why the flow was split into an explicit **Visual Concept**
  gate before **Test Renders**. From 2026-11-15 to 2026-11-25 a save or the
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

- **Reactivating a fact always re-earns its way through review.** A direct
  "flip it back on" toggle would let a fact go live again without anyone
  re-checking its Visual Concept still holds up — so bringing a deactivated
  fact back always means resubmitting it through the same gates a brand-new
  fact goes through, never a shortcut. → [Fact lifecycle closed: one entrance,
  one exit](../ai-context/decisions.md#2026-07-23--fact-lifecycle-closed-one-entrance-one-exit--activation-is-moderation-only-and-deactivation-is-reversible-through-moderation-not-a-direct-toggle)

## Boundaries & known limitations

- **Nothing draws by itself.** Saving a gag, or approving the Gags step, draws
  nothing; every render, male included, is drawn when the moderator asks, on
  the moderation screen and the fact sheet alike. Iterating on a gag costs only
  the pictures the moderator chooses to draw, and its female and pet renders
  are usually drawn once the gag works. A render is matched to its input, so a
  gag returned to earlier content shows that content's render again rather
  than drawing a new one.
- **Every offered gag carries three examples.** A gag reaches users only with
  its male, female and pet renders approved as its examples; there is no waiver
  and no "no-hero fallback" (decided 2026-10-06, reshaped by the
  [product strategy](../ai-context/product-strategy.md#gags-and-examples) on
  2026-11-11 and made three examples on 2026-11-15). Gags approved before then
  are grandfathered: they stay offered until they complete a set, which the
  [launch definition](../ai-context/launch-definition.md) requires before Seed.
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

*Verified against `4fd4c66` (2026-08-09) · claim inventory in PR #381.*
