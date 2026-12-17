# Taxonomy and Enrichment

> Enrichment is the AI **classification** layer for a fact: a read-only
> record of what the classifier said about how the joke works. This doc is
> the source-of-truth boundary map. Key modules: `lib/api-zod/src/taxonomy.ts`
> (the schema and version constants),
> `artifacts/api-server/src/lib/factEnrichment.ts` (the classifier call and the
> one write shape), `enrichmentJobs.ts` (the queue and its run history), and
> `factCharacters.ts`. The plan is `docs/plans/PLAN_FACT_LIFECYCLE_REBUILD.md`,
> items 2A–2C (Issue #1018).
>
> **What was removed, and where it went.** Increment 2.1a removed Taxonomy
> Health and its machinery: the page and its routes; the processing signature
> and engine revision ("Mark major update"); projection repair; the character
> fill; the old taxonomy backfill; the manual-override system, with its
> layers, history writer, override merge on write, editor, badges and filters;
> the version-history panel; and the hashtag edit. Increment 2.1b keeps every
> run as history; its migration 0159 converted the old enrichment versions
> into runs. Increment 2.1c's migration 0160 dropped the override, signature
> and projection columns, the enrichment versions, the override history and
> the engine-revision record. The removed
> modules are at tag `pre-cut/taxonomy-health` (`docs/retired/README.md`).

## What enrichment is responsible for

Durable, structured **classification metadata** describing *how the joke works*:
`primaryArchetype` (the 11-value joke mechanism), `subtype`, `modifiers`,
`overhypeFit`, `adultSuitability`, `visualLiteralness`, `visualComplexity`,
`culturalReferences`, `semanticEntities` (capitalization-aware referents),
`taxonomyConfidence`, and admin notes. Produced via OpenAI
Structured Outputs, validated against the taxonomy schema. It suggests **no
hashtags** (since `CLASSIFICATION_PROMPT_VERSION` v8): hashtags are generated
once, by the submit form's suggester, where the submitter reviews them, and
moderation edits that list by hand (David, 2026-11-24). A blob enriched before
v8 may still carry a `suggestedHashtags` array; nothing reads it.

**The fact character list** (`characters`, Issue #968) is also part of the
taxonomy, but it has its own producer. It is a dedicated, versioned call
(`CHARACTER_LIST_PROMPT_VERSION`, `factCharacters.ts`), made inside
`enrichFact` after classification and validated against its own response
schema, so the main classifier's contract and `CLASSIFICATION_PROMPT_VERSION`
do not move for it. `charactersExtraction` is stamped **only** when that
call's output validated, an empty list included, so "extracted" is never
confused with "defaulted to empty". A run carries the prior run's list
forward as `priorCharacters`. The gag writer's cast step reads the list
(`gags/castPreparation.ts`). There is no manual correction and no separate
fill any more: both went with the override system in increment 2.1a.

## What enrichment is NOT responsible for

**Enrichment is NOT an image prompt.** The module header says so explicitly:
*"durable classification metadata, NOT an image prompt."* What the image
model receives is compiled directly from the fact's selected gag by the
deterministic compiler (`directGagInput` and `compileDirect`, used by
`imagePrompt/preview.ts`); see [`visual-pipeline.md`](./visual-pipeline.md).
Do not blur these layers.

## Every fact stands alone

**Each fact owns its own metadata, and nothing links one fact to another.** A
fact's enrichment and taxonomy, gags, AI images and memes are its own, and
enrichment classifies a fact on its own wording only. A near-duplicate wording
is either rejected at triage as a duplicate or accepted as a fact of its own
([`moderation-workflow.md`](./moderation-workflow.md)). The link between facts
that once existed was retired on 2026-11-15; why, and the shape to use if
alternate wordings are ever wanted again, are in
[`decisions.md`](./decisions.md#2026-11-15--variants-are-retired-every-fact-stands-alone-and-the-existing-ones-are-deleted) and [`docs/retired/README.md`](../retired/README.md).
**Do not reintroduce a link between facts.**

## Source-of-truth boundaries

- **A fact's taxonomy is `facts.enrichment`**, the classifier's own output.
  `taxonomyColumns()` in `factEnrichment.ts` is the single write shape. It
  writes the same blob to `enrichment` and `enrichmentAiDerived`, because
  with no overrides there is nothing to merge. It strips any gag, since gags
  live only in `fact_gags` (migration 0139, CHECK
  `facts_enrichment_holds_no_gag`).
- **No projected columns.** Migration 0160 dropped the four promoted columns
  (archetype, subtype, fit, suitability). A reader takes a field from
  `enrichment`, so no second copy can drift.
- **The run history is `fact_taxonomy_runs`**, one row per classifier call,
  failures included. It is never updated, and it goes with its fact.
- **The visual source of truth** is the approved gag and the render-time
  compiler ([`visual-pipeline.md`](./visual-pipeline.md)), not enrichment.

## When a fact is classified

Three things start a run, all of them through `runEnrichmentForFact`:

1. **Provisional approval.** Clearing triage creates the staging fact and
   starts the `reading` stage (the Analysis step); after the commit,
   `ensureFirstTimeStagingPrepJobs` (`firstTimeStagingPrep.ts`) marks the
   fact's `enrichmentStatus` "pending" and ensures the job exists. A failed
   enqueue is recorded as "failed", never as a "pending" with no job behind
   it. Origin: `provisional_approval`.
2. **An admin's Re-run** on the fact sheet's *Analysis and taxonomy* tab
   (`FactTaxonomyPanel.tsx`; `POST /admin/facts/:id/enrich` in
   `routes/admin.ts`). Origin: `rerun`, with `requestedBy`.
3. **An admin's bulk "Re-run taxonomy"** over a selection on the Facts page
   (`factsList/BulkActions.tsx`, increment 3.3, PR #1364). It runs on its own
   `fact_bulk` queue, one job per live fact (`factBulk.ts`,
   `runTaxonomyJob`), with each paid call tried once (`withoutLlmRetries`),
   and records an admin action beside the run. Origin: `rerun`, with
   `requestedBy`.

Starters 1 and 2 use the `enrichment` queue (`factEnrichmentPayload`, deduped
on `enrichment:fact:<id>`). All three share the guarantees below, because they
share the function.

Nothing waits on the taxonomy: no step of moderation is gated on it, and a
failed run blocks nothing (`enrichmentStatus = "failed"`, shown on the tab).
The classifier reads the fact's own text, rendered to the canonical identity
(`renderCanonical`), and nothing else ([*Every fact stands alone*](#every-fact-stands-alone)).

## A run's guarantees (`runEnrichmentForFact`)

- **One history row per call, in the same transaction as what it
  describes.** The outcome is `ok` (stored), `failed` (the call threw;
  `error` says why) or `discarded` (the call returned, but the fact changed
  while it ran). A `discarded` output is kept in the row and not stored.
- **A stale result is discarded, never written.** Before the write the run
  takes the fact's row lock (`FOR NO KEY UPDATE`) and re-checks both its
  eligibility (`resolveGenericFactEnrichmentDecision`) and its text. If
  either changed during the slow classifier call, the result goes to history
  as `discarded`.
- **The paid call runs only while the run owns its job**
  (`assertJobOwnership`, Issue #1000), and the writes are fenced
  (`fencedTransaction`).
- **An admin deleted before the write is recorded as nobody.** `requestedBy`
  is resolved at the write, not trusted from the payload (PR #1141). A
  deletion that commits between that lookup and the foreign-key check can
  still fail the write; the job's retry then finds nobody. That race was
  accepted over taking a lock on the user (PR #1141, round 1).
- **A run replaces the taxonomy whole.** There is nothing to preserve, because
  there are no manual edits.

## Versions

`TAXONOMY_VERSION` (the schema) and `CLASSIFICATION_PROMPT_VERSION` (the
classifier prompt; v8 dropped hashtag suggestions) are in `taxonomy.ts`.
`CHARACTER_LIST_PROMPT_VERSION` is separate. A version bump does not
re-classify anything by itself: nothing tracks staleness, and a fact is
re-classified only when an admin asks, for one fact or for a selection.
`enrichmentVersioning.ts` now holds only `hashFactText`.

## Known failure modes

- **Reintroducing an editable taxonomy.** Overrides were removed on purpose
  (plan 2A). An edit surface would need its own durable layer and a rule
  for surviving a Re-run, which is the machinery that was retired.
- **Writing the taxonomy anywhere but `taxonomyColumns()`**, or projecting a
  field into a column of its own. Either creates a second copy that drifts.
- **Writing a result without the locked re-check.** The guard before the
  call cannot see an edit made during it.
- **A classifier call without a history row.** Run history is the only
  record of failed and discarded runs.
- **An unbounded fact-id array in a guard query.** The class outlived the
  page that showed it
  ([known-failure-patterns.md](./known-failure-patterns.md#unbounded-id-list-into-a-db-guard-query)).

## Files to inspect before enrichment work

- `lib/db/src/schema/facts.ts`, `lib/db/src/schema/factTaxonomyRuns.ts`
- `lib/api-zod/src/taxonomy.ts`
- `artifacts/api-server/src/lib/factEnrichment.ts`, `enrichmentJobs.ts`,
  `factCharacters.ts`, `factEnrichmentConfig.ts`, `firstTimeStagingPrep.ts`,
  `factBulk.ts` (the bulk Re-run),
  `moderationStaging.ts` (`resolveGenericFactEnrichmentDecision`)
- `artifacts/overhype-me/src/components/admin/FactTaxonomyPanel.tsx`,
  `artifacts/overhype-me/src/components/admin/factsList/BulkActions.tsx`
- Tests: `factEnrichment.test.ts`, `factEnrichmentEngine.test.ts`,
  `factCharacters.test.ts`, `routes.adminFactsEnrichment.test.ts`,
  `taxonomyRegressionFixtures.test.ts`, `migration0159.factTaxonomyRuns.test.ts`,
  `migration0160.taxonomyDrops.test.ts`
