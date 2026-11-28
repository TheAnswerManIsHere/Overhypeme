---
name: overhype-visual-pipeline
description: Work on Overhype.me visual planning, prompt compilation, render policy, candidate concepts, and moderation renders. Use for anything touching the image-prompt planner, the Nano Banana 2 compiler, the Visual Concept, render modes (i2i/t2i), identity/subject binding, or readable-text policy. Preserves the Visual Concept as authoritative, keeps preview aligned with runtime, and blocks reintroduction of retired mistakes.
---

# Overhype visual pipeline

For work on the render-time image pipeline.

## Read first

- [`docs/ai-context/visual-pipeline.md`](../../../docs/ai-context/visual-pipeline.md)
- [`docs/ai-context/moderation-workflow.md`](../../../docs/ai-context/moderation-workflow.md)
- [`docs/ai-context/known-failure-patterns.md`](../../../docs/ai-context/known-failure-patterns.md)
- `.agents/memory/image-prompt-preview-parity.md`, `docs/ADMIN_FIELD_REFERENCE.md`

## Preserve

- **The moderator-authored/-picked Visual Concept is the authoritative scene.** The
  frontier planner realizes it; the human concept wins. (A fact has one to
  three gags, each its own authoritative scene, and each offered only with its
  approved male example, female and pet being optional since 2026-11-28
  ([decision](../../../docs/ai-context/decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346)):
  [`visual-pipeline.md`](../../../docs/ai-context/visual-pipeline.md), *Gags*.)
- **Single prompt channel.** The compiler owns TASK/BINDING/STRICT-CONSTRAINTS/
  identity/reference/text-policy language. Do **not** add a duplicate prompt-building
  channel or let planner prose re-author compiler-owned clauses.
- **No raw enrichment behind the planner.** Cultural references / semantic entities
  are planner *inputs*, not "Interpret X means Y" lines to the engine.
- **Runtime Compiled Prompt preview must match runtime** — everything goes through
  `assembleImagePromptForPreview()` → `generateImagePromptPlan()` +
  `compileForSubjectRenderMode()`. Feed previews the canonical
  `RUNTIME_PREVIEW_DEFAULT_NAME`; never hardcode a per-route name. Divergence is
  temperature (0.4), not caching.
- **Readable in-scene text is preserved when required** — keep the narrow
  overlay-only exclusion; never reintroduce a blanket "no readable text" rule.
- **Subject/identity binding** — single subject; age/life-stage transforms bind to
  the one subject (no second person/clones) and must compile, never silently drop.

## Do NOT reintroduce

Blanket text bans · `gpt-4o-mini`/`gpt-image-1`/FLUX as the render path (it's the
`gpt-5.5` planner + GPT Image 2.6 for photoreal and Nano Banana 2.1 for a chosen
look, routed by the look's class and worded per engine family, per the
[product strategy](../../../docs/ai-context/product-strategy.md#pictures-and-engines)) · enrichment-time visual preview as source of
truth · violence auto-softeners · per-route preview identities · choosing the
render engine by string, or deriving a stored attempt's engine from its mode (it
is the per-mode engine `imageEngineRouting.ts` resolves, set in code per
[`decisions.md`, 2026-11-14](../../../docs/ai-context/decisions.md#2026-11-14--ai-call-settings-live-in-code-never-in-database-rows),
and the attempt's own column; `visual-pipeline.md` *Which engine draws a render*).

## Tests

Add regression tests for prompt contradictions and source-of-truth failures when
relevant (e.g. moderator core scene wins; compiler strips duplicated identity
prose; supporting-text policy modes; anti-split identity constraints). Run via the
repo runners.
