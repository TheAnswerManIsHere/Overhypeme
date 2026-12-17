# Chapter 4 · Taxonomy and Enrichment

> How a submitted fact gets classified: its joke mechanism, its tone and its
> content-safety fit. The classification is a read-only record of what the
> classifier said, kept with a history of every run.
>
> Deep spec: [`taxonomy-and-enrichment.md`](../ai-context/taxonomy-and-enrichment.md).
> Rationale history: [`decisions.md`](../ai-context/decisions.md).

## What it does

Every fact carries **[enrichment](../ai-context/glossary.md#enrichment)**: structured metadata about
*how the joke works*, not what picture to draw for it. It records the primary
[archetype](../ai-context/glossary.md#archetype) (which joke mechanism the fact uses, from a fixed
list), a [subtype](../ai-context/glossary.md#subtype), a broader set of scene, tone and composition
modifiers, how strong the "overhype" fit is,
[adult suitability](../ai-context/glossary.md#adult-suitability), cultural references, named
entities, the cast of characters, and the AI's confidence in its own read. It
does not make [hashtags](../ai-context/glossary.md#hashtags): those are made once, on the submit
form, where the submitter reviews them.

Enrichment is explicitly **not** an image prompt. What the picture looks like
comes from the fact's approved gags and the render pipeline (see
[`visual-pipeline.md`](../ai-context/visual-pipeline.md)). This area only
answers "what kind of joke is this, and is it safe and on-brand?"

**Every fact is classified on its own wording alone.** Each fact has its own
enrichment, taxonomy, gags and images, and nothing links one fact to another.
See *Every fact stands alone* in the
[deep-spec doc](../ai-context/taxonomy-and-enrichment.md#every-fact-stands-alone).

## How it works

### For the reader / user

Nothing about enrichment is directly visible to a reader. It is metadata the
system reads: the gag writer's cast step uses the fact's character list, for
example. A user feels it only indirectly.

### For the admin (the fact sheet's *Analysis and taxonomy* tab)

A fact is classified once, automatically, when it clears triage
([provisional approval](../ai-context/glossary.md#provisional-approval)). After that, a classification
starts only when an admin asks for one: with **Re-run** on one fact's sheet,
on the *Analysis and taxonomy* tab, or with **Re-run taxonomy** on a selection
of live facts in the Facts list. Both state their paid AI calls before
anything starts, and nothing members see changes. The tab shows the taxonomy read-only, a notice while a run is in
progress or when the last run failed, and the list of every [taxonomy run](../ai-context/glossary.md#taxonomy-run)
with its outcome:

- **Stored**: the run's output became the fact's taxonomy.
- **Failed**: the classifier call failed. The reason is shown, and the
  stored taxonomy is unchanged.
- **Not stored**: the call came back, but the fact's wording or state had
  changed while it ran, so its output was kept only in the history.

Nothing waits on the taxonomy: no moderation step is blocked by a pending or
failed run. There is no way to edit the taxonomy by hand. A wrong
classification is answered with a Re-run.

## Why it works this way

- **Read-only, because the edit machinery cost more than it was worth.**
  Until November 2026 admins could override taxonomy fields, and a large
  apparatus kept those overrides alive across re-classification: layered
  overrides, a processing signature, an engine revision with "Mark major
  update", the Taxonomy Health page, refresh reviews and bulk send-back. The
  fact lifecycle rebuild (Issue #1018) removed all of it. Its recovery tag is
  `pre-cut/taxonomy-health` ([`docs/retired/README.md`](../retired/README.md)).
- **One stored copy.** The taxonomy lives in one place on the fact. The
  columns that used to copy fields out of it were dropped, so nothing can
  drift.
- **A history row for every call.** Failed and discarded runs leave no
  other trace, and a paid call that left no record could not be explained
  afterwards.
- **A stale result is discarded, never written.** A classification takes
  seconds to minutes. The run checks again, under a lock, that the fact is
  still the one it read before it stores anything.

## Boundaries & known limitations

- **A version bump re-classifies nothing.** When the classifier's prompt or
  schema changes, existing facts keep the taxonomy they have until someone
  presses Re-run. Nothing tracks which facts are behind.
- **Nothing re-classifies facts automatically.** A bulk Re-run covers only
  the facts an admin selects.
- **Runs from before 2026-11-21 are converted history.** Migrations 0159 and
  0160 turned the old enrichment versions into runs, and recorded each fact's
  taxonomy as it stood when those tables were dropped.

## Going deeper

- Spec: [`taxonomy-and-enrichment.md`](../ai-context/taxonomy-and-enrichment.md):
  source-of-truth boundaries, when a fact is classified, and a run's
  guarantees.
- Related: [`moderation-workflow.md`](../ai-context/moderation-workflow.md)
  (where provisional approval sits in moderation) and
  [`visual-pipeline.md`](../ai-context/visual-pipeline.md) (what does decide
  the picture).

**Next:** chapter 5 — [`5-visual-pipeline.md`](./5-visual-pipeline.md), how a
fact's approved gag becomes a rendered image.

*Verified against `96c8526` (2026-11-30) · rewritten in the 2026-11-30 maintenance pass.*
