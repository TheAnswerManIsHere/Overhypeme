# Plan: gag ideas on the fact sheet

Workstream: #1684

## Summary for David

1. **Problem.** You can only get AI gag ideas in a review. Once a fact is approved, a new gag has to be written by hand.
2. **What you get.** On an approved fact's sheet, the Gags tab shows the same gag-ideas panel moderation has. It has the humor note, a Generate button, a "Writing…" state while the ideas are written, and three idea cards. Each card offers "Use as another gag" (while the fact has fewer than three) and "Replace Gag N". Using an idea saves it into the draft, like any gag edit there. You draw and approve its pictures on the Renders tab, and members see it only after you click "Publish changes". Close the sheet while ideas are being written, come back, and the batch or its failure is still there.
3. **What it leaves out.** Members never see this. Nothing publishes on its own. The moderation screen doesn't change.
4. **Questions for David.**
   - **Q1:** The scope said each Generate is "one paid gag-writer call". The writer you use in moderation sometimes makes a second, correcting call, and retries a failed one, so it can cost more than one call. Keep moderation's behaviour exactly? Recommendation: yes. The cost per Generate is the same as moderation's.
   - **Q2:** When a fact was approved, the last ideas its review wrote are left behind unused. They aren't shown anywhere once the review closes. May fresh ideas from the fact sheet replace them? Recommendation: yes. An open review's ideas and every saved gag stay protected.
5. **How you'll check it.** Automated tests prove the Generate → use → draft flow, and that nothing publishes without "Publish changes". At UAT, open an approved fact's sheet, press Generate, and judge whether the three ideas suit the fact.
6. **Costs and risks that are yours.** Each Generate costs what a moderation Generate costs (Q1). Generate is refused while a batch is still being written. No other costs or risks.

## Problem

The gag writer runs only inside a review (`POST /admin/reviews/:id/visual-concepts/regenerate`). After approval, the fact sheet's Gags tab lets a moderator edit, add and replace gags in the draft, but every new gag is written by hand. "Draft more gags" did this until 2026-11-21. It was removed in #1133 because a live fact's gags could not be edited then, and PR #1227 brought editing back as a draft.

## Direction

Product strategy's post-launch list, item 4: *"More gags on the facts that prove popular."* This increment makes the AI's gag ideas available on any approved fact, outside moderation.

## Product Intent

After approval, a moderator can ask the AI for fresh gag ideas on the fact sheet and turn one into a new gag or a replacement, without reopening moderation.

## Must Not Change

- Using an idea changes only the fact's draft gag set. Members keep the published gags until "Publish changes", and the go-live rule still applies to that publish.
- The moderation screen's generator, and an open review's ideas, are untouched.
- The same gag writer, prompt and three-gag limit.
- The fact sheet's humor-note save starts no generation.

## Settled Decisions

- **2026-11-21:** a fact's gags are two sets, published and draft, and only a publish changes what members get (`decisions.md`).
- **PR #1227 (3.2a):** the fact sheet edits an approved fact's draft with no review named. The gag store refuses that for a fact in moderation and for one never approved (`lib/gags/gagStore.ts`, `resolveScope`).
- **PLAN_THREE_GAGS.md, item 11:** fact-sheet generation is refused while a review is open, and a generation that finishes after a review opened writes nothing.
- **One idea slot per fact, latest-only, as before the cut (subject to Q2).** The ideas, their status and their owner stay the fact's three existing columns (`visual_concept_candidates`, `_status`, `_owner`). A fact-sheet generation can replace a **resolved** review's leftover ideas.
  - Inventory backing this: `git grep -n "visualConceptCandidates\|buildVisualConceptsResponse" artifacts/` finds the candidate blob read only by the review detail's `visualConcepts` block, `lib/gags/prefill.ts`, and the legacy-fixture test harness.
  - The moderation screen renders the ideas panel only when `!isResolved` (`pages/admin/moderation.tsx:894`).
  - Prefill runs only for a review at its Gags step.
  - So a resolved review's ideas have no reader, and replacing them loses nothing anyone sees. An **open** review's ideas cannot be replaced, because generation is refused while one is open (a construct: the claim's condition, below).
  - (Astra C1 recommended a separate slot; see the ledger.)
- **No migration.** The owner is free text (`varchar(64)`). The blob is jsonb parsed by a zod schema, which gains a nullable review and a new source value. Blobs already stored still parse.
- **Affected-surface inventory.** The class is "a gag-writer generation and the state it writes". `git grep -n "claimConceptsForReview\|enqueueVisualConceptsForReview("` (run 2026-12-07) finds one place that claims ownership, `enqueueVisualConceptsForReview`. Its callers are:
  - the reading job (`readingJobs.ts:243`);
  - Approve reading (`reviews.ts:853`);
  - Regenerate (`reviews.ts:1469`);
  - the review's humor-note save (`reviews.ts:1526`).

  Each is a review's own generation, made while that review is open. The other writers are the job handler and its `onAbandon`, both fenced by `ownedFact`.
- **An approved fact never gets a review again.** Refresh and resubmission reviews are retired (`docs/retired/README.md`; PLAN_FACT_LIFECYCLE_REBUILD.md §1H), and new ingestion creates a new staging fact. So "a review opens on an approved fact" is not reachable through any product action. The open-review refusal stays as a guard. The reachable handoff is the other direction: a review's generation is still queued or running when its fact is approved.
- Now: the fact-level generate route and job owner, the panel on the fact sheet's Gags tab with visible progress, tests. Next: none. Never: a member-facing surface; ideas that publish themselves.
- Ceremony: production phase, full loop; tier `product`.

## Proposed Design

**Owner and admission.** A fact-sheet generation's owner is `fact:<factId>:<uuid>`, distinct from `review:` owners. The request takes the fact in one conditional write (the compare-and-set pattern of the cut `enqueueLiveVisualConcepts`, tag `pre-cut/live-gag-drafting`). In that same write it sets status `pending` and the owner, and only if all of these hold:
- the fact exists and has `approvedAt` set, the same test the gag store uses;
- no pending review names it as its staging fact;
- no fact-sheet generation is still `pending`.

A `pending` left under a `review:` owner blocks nothing, because no review is open to finish it. The job is enqueued in the same transaction, keyed by the owner, so a claim never stands without the job that ends it.

**Refusals.** When the claim is refused, a read afterwards names why:
- `FACT_NOT_FOUND` (404);
- `FACT_NOT_APPROVED`, `REVIEW_OPEN` (with the review id) or `IDEAS_PENDING` (409).

A request with no admin session is refused, as every `/admin` route is (`requireAdmin`). Each accepted request records the admin action `gag_ideas_requested` with the fact id.

**The job.** The handler gets a fact-sheet branch, chosen by the payload's null review.
- **Reading the fact.** It resolves the fact afresh: approved, no review open. It reads the fact's text and its approved humor note (`humorNoteFor`).
  - **Gag context.** For context it sends every gag not removed from the draft, using the gag's draft version where there is one and its published version otherwise. That includes a gag first filled in automatically from an idea and never rewritten.
  - **Why it differs from moderation.** In a review, an untouched pre-filled gag is still "one of the ideas", so `contextGagsFor` leaves it out. Once published, it is one of the fact's gags, and the writer must not repeat it.
  - **One rule for both uses.** The request and the freshness hash use this same selection.
  - **Moderation is unchanged.** Review generations keep their existing exclusion.
- **Unchanged from a review run.** The engine, prompt, validation, retries and correcting call are the review path's.
- **Nothing to apply to.** If the fact is out of reach, the job clears its own `pending`, but only while it still owns the fact, and retires as a no-op.
- **What it writes.** It stores the blob with `reviewId: null` and `source: "fact_sheet"`. The write happens only through `ownedFact`, under the fact's row lock, with the existing humor-note re-check.
- **No prefill.** It enqueues no gag prefill, which is the review's Gags-step behaviour. The idea becomes a gag only when a moderator uses it.
- **Failure.** `onAbandon` and an unusable engine write `failed` only while the job still owns the fact, as today.

**A review's generation outliving its review.** A review's generation can still be queued when the fact is approved. A fact-sheet request takes ownership from it. After that, the old job's success, terminal failure or abandonment cannot change the fact-sheet generation's status or ideas, because every write goes through `ownedFact`.

**Status is read by owner.** A review's job that starts after approval retires without clearing its `pending` (`visualConceptJobs.ts`, the unresolved-stage cost guard), so a fact can be left `pending` under a `review:` owner with no job behind it. The fact-sheet response therefore reports `pending` only when the current owner is a fact-sheet generation. A `pending` under any other owner is reported as not started, so Generate is offered. The stored review state is not modified by the read.

This decision uses the current owner, not the blob's source: a new fact-sheet generation can hold the previous review's blob while it runs.

**Freshness.** A GET returns the same `visualConcepts` block the review detail returns, built by the same `assembleConceptsResponse`. Its staleness question is different: the ideas are current only when the blob's source is `fact_sheet` and its input hash matches the fact as it is now. The hash covers the fact text, every draft gag and the writer's engine and prompt, with a null review. Otherwise the reason is:
- `source_mismatch`, a new reason meaning "written in moderation", for a review's leftover ideas;
- `input_hash_mismatch` or `humor_note_changed`, as in moderation.

The candidate state is not exposed for a fact in moderation; there the GET answers `REVIEW_OPEN` like the POST.

**Routes.**
- `GET /admin/facts/:id/gag-ideas` and `POST /admin/facts/:id/gag-ideas`, beside the existing `PUT /admin/facts/:id/humor-note`.
- Shapes are in `lib/api-zod`, with OpenAPI and generated clients as every admin route has them.

**The panel.**
- **Placement.** The fact sheet's Gags tab renders the existing `VisualConceptCandidates` above its `GagsPanel`, with the actions from `useGagIdeaActions` (review id null).
- **Progress.** It polls the GET every ~1.2 s while the status is `pending` and stops on any terminal state, the moderation screen's pattern. Closing and reopening the sheet reads the same stored state.
- **Unsaved edits.** Using an idea is refused while a gag on the tab has unsaved edits, with moderation's wording. The applied view reloads the gags panel.
- **Humor note.** Its card saves through the fact-level humor-note route, which starts no generation. A note typed but not saved counts as unsaved work for the sheet's existing leave-without-saving guard. After a save, the Reading tab and this card show the same note.
- **Not shown.** The Renders tab does not show the panel. A fact in moderation shows the sheet's existing "edited in its review" state, not the panel.

## Admin/User UX Impact

Only the fact sheet's Gags tab changes. Its states are the moderation panel's:
- not generated (Generate);
- writing ("Writing gag ideas…");
- failed (the reason, and Try again);
- stale (why, and Generate);
- three cards.

A refusal shows its message inline. Members see nothing until a publish.

## Security, Permissions, and Validation

- **Admin only.** Both routes are `requireAdmin`, and the id is parsed as an integer.
- **Admission is enforced on the server.** It happens in the claim's SQL condition, not in the UI.
- **Using an idea goes through the existing checks.** It calls the existing gag store routes with no review named, so their scope check (`resolveScope`), the three-gag limit and the cast read apply unchanged.

## Testing Plan

API tests (`pnpm --filter @workspace/api-server test`), against the generator's test double. Each is an invariant with its negative cases:
- **Admission.** An approved fact with no open review is claimed and queued once. A fact never approved, one with an open review, and one already writing are each refused, and nothing is claimed or queued. Two concurrent requests produce one generation.
- **Ownership.**
  - A fact-sheet generation finishing after a review opened writes nothing, in both completion orders, and leaves the review's status and ideas as the review wrote them.
  - A later fact-sheet generation supersedes an earlier one.
  - Abandonment and an unusable engine mark failure only for the owner.
- **Freshness.** Ideas written on the sheet are current. A draft gag change, a text change and a note change each stale them. A review's leftover ideas read as stale with `source_mismatch`.
- **Status by owner.**
  - A `pending` left by a resolved review reads as not started, and a POST then succeeds.
  - A fact-sheet generation's `pending` reads as working, refuses a second POST, and reads the same after the sheet is reopened.
- **Handoff from a review's generation.** A review's generation is still queued at approval, and a fact-sheet request takes ownership. The old job's later success, terminal failure or abandonment leaves the fact-sheet generation's status and ideas unchanged.
- **Gag context.**
  - A published gag that is still exactly its pre-filled idea reaches the fact-sheet writer, and changing it stales the ideas.
  - A draft-removed gag does not reach the writer.
  - A review generation's context is unchanged.
- **No side effects.** A completed fact-sheet generation enqueues no prefill and changes no gag, published or draft.

Frontend tests (`pnpm --filter @workspace/overhype-me test`):
- the tab shows the panel and polls only while writing;
- using an idea is blocked while a gag has unsaved edits;
- an unsaved note trips the leave guard;
- "Use as another gag" and "Replace Gag N" each send the whole idea to the existing gag save route with no review id, reload the returned draft, and make no publish request;
- "Use as another gag" is not offered when the fact already has three gags;
- a `pending` that the GET reports as not started shows Generate and does not poll.

Publication stays as existing tests cover it, reused rather than duplicated:
- `routes.gags.test.ts`: saves, additions and render approvals stay unpublished;
- `routes.adminFactLifecycle.test.ts`: publish and its refusals.

E2E smoke: the fact sheet's Gags tab shows the panel. The UAT section covers the judgement step only: do the ideas suit the fact?

## Implementation Steps

1. API: the zod blob (nullable review, `fact_sheet` source, `source_mismatch`), the owner helper, the enqueue-with-claim, the handler branch, the GET/POST routes, OpenAPI and codegen, tests.
2. Frontend: the fact-sheet wiring (polling, actions, note save, unsaved guards), tests.
3. Docs: un-retire the record in `docs/retired/README.md` and update `visual-pipeline.md` *Draft more gags*, both in the same PR.

## Risks and Mitigations

- **Stale prose.** `visual-pipeline.md` still describes the cut feature as live. The PR rewrites that section to the new design.
- **Legacy-fixture tests.** They assert blob shapes. The new source value is added to their shape list.

## Questions for David

- **Q1 — cost per Generate.** The agreed scope says "one paid gag-writer call". The writer it reuses makes a second, correcting call when its first answer fails validation (`generator.ts`). The queue also retries a failed job. Keeping that behaviour exactly is my recommendation, and Astra's. A strict one-call ceiling would mean failing where moderation succeeds.
- **Q2 — a resolved review's leftover ideas.** The agreed scope says a review's ideas stay untouched. With one idea slot per fact, a fact-sheet Generate replaces the unused ideas a closed review left behind. Those have no reader (Settled Decisions, the inventory), and an open review's ideas cannot be replaced.
  - Recommendation (mine and Astra's): yes, replace them.
  - The alternative: keep the review's batch in a separate slot, with no history screen.

## Definition of Done

- The tests above pass in CI.
- The fact sheet's Gags tab can generate ideas and use one on an approved fact on the dev site, and the published gags stay unchanged until Publish changes.
- The UAT section is in the PR body.
