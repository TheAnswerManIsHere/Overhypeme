# Overhype.me Product Brief

> Current, concise product truth **as built today**. If this conflicts with an
> older note or an agent's memory, **this file wins** (and if it's wrong, fix
> it here). For where the product is going — who it is for, what is free and
> paid, which engines draw — the approved
> [product strategy](./product-strategy.md) (2026-11-11) wins. For what
> *launches* — the feature set, the cuts (video, merch, templates, stock
> photos and lifetime plans among them) and the readiness bar —
> [`launch-definition.md`](./launch-definition.md) wins where the two differ;
> this brief is swept to match as each phase of #628 lands. For the
> *why/priorities* see [`product-direction.md`](./product-direction.md) and
> [`current-roadmap.md`](./current-roadmap.md); for *how it's built* see
> [`architecture-map.md`](./architecture-map.md); for term definitions see the
> [`glossary.md`](./glossary.md).

## Product in one paragraph

Overhype.me is a **personalized impossible-facts platform**: a community-driven
database of exaggerated, Chuck-Norris-style boasts that render with *your* name
and pronouns and turn into shareable image Overhypes starring you. A fact
is authored once as a tokenized template — e.g.
`When {NAME} {laughs|laugh}, the earth cries.` — and rendered on demand for any
name/pronoun set, so the same fact reads naturally about "David" (he/him),
"Alex" (they/them), or anyone. Type your name on the homepage and every fact on
the site instantly becomes about you; no account required to browse.

## Core product loop

**Personalize → submit → moderate & enrich → render an Overhype → share → new visitor
personalizes.** A visitor sets a name and sees personalized facts; a registered
user submits their own fact; a human moderator triages, enriches, and approves it
into a live fact with an authored visual concept; the fact renders into an image
Overhype; the shared Overhype pulls the next visitor back into the loop. A large
catalogue of great-rendering, personalizable facts is the fuel the loop runs on.

## Brand and tone

**Mock-heroic, positive, cinematic, tongue-in-cheek.** Facts celebrate the
subject as an over-the-top legend — grounded and confident, never mean or
degrading. Visually the public app is a dark theme with fire-orange accents; the
rendered name is highlighted in orange. Keep the humor warm and the hero
flattering. The public frontend follows the `overhype-design` skill (brand
tokens, component patterns, anti-patterns); **internal/admin tools deliberately
do not take its brand treatment** — they favor speed and legibility over polish —
but its rule for UI copy, err on the side of being too clear, binds admin pages
too (David, 2026-12-07).

## User personalization model

Personalization is **fundamental, not incidental**. Facts are stored as templates
containing a closed set of tokens (name, pronoun set, verb-conjugation pairs) and
are rendered per viewer. Names and pronouns are first-class: the tokenizer must
produce grammatically correct output across he/him, she/her, and they/them, and
the renderer substitutes tokens deterministically. See
[`token-rendering-and-grammar.md`](./token-rendering-and-grammar.md).

## AI-generated media model

Facts become media through a multi-stage, human-supervised pipeline:

- **Image Overhypes** — a moderator authors or picks a **Visual Concept** (the
  authoritative scene), a frontier-model **visual planner** realizes it, and a
  deterministic compiler produces the engine prompt for the current image engine.
  Every user gets **photo Overhypes** (their own photo under the caption; the
  built-in gradient backgrounds went in launch Phase 4, removal 5). **AI image Overhypes** (their face in impossible scenes) went
  with PuLID in launch Phase 4 and return in launch Phase 7 on credits, with up
  to three approved gags per fact and the engine matched to the look
  ([product strategy](./product-strategy.md); ledger
  [`docs/retired/README.md`](../retired/README.md)).
- **Video Overhypes** were deleted in launch Phase 4, to be rebuilt after launch on
  the image pipeline (ledger [`docs/retired/README.md`](../retired/README.md)).

See [`visual-pipeline.md`](./visual-pipeline.md). AI **classification**
(archetype, taxonomy) is separate from image generation — see
[`taxonomy-and-enrichment.md`](./taxonomy-and-enrichment.md).

## Pre-launch assumptions

- The product is **pre-launch.** Top goals are **stability / launch-readiness**
  and **content volume + quality**.
- New features ship **on-by-default, without rollout flags** (see product
  principles). The bar is "confidently correct," not "toggleable."
- Moderation is intentionally human-heavy right now to guarantee quality while the
  catalogue is small; the long-term arc is to scale that quality bar with more AI
  assistance as volume grows.

## Paid / free model (currently relevant)

**As built today**, two user-facing tiers gate on **per-use cost**, not a
credit balance. The approved [product strategy](./product-strategy.md#what-is-paid)
replaces this before launch with one credit balance (a pack anyone can buy, or
monthly or annual membership that adds credits) and one free AI picture per
verified account; this section describes the code until that ships.

- **Free** — everything that doesn't cost per-render money: browse, personalize,
  submit facts, comment, vote, and **photo** Overhypes (your own photo behind the
  fact).
- **Legendary** — private Overhypes, higher limits and no ads (your
  own photo as your picture is free for everyone, since 2026-11-23: [the rule](accounts-and-auth.md#a-members-picture)); the paid per-render surface (**AI image Overhypes**) returns in
  launch Phase 7. Plans are monthly, annual, and a one-time lifetime ("Legendary for
  Life"), fetched live from Stripe. There are no consumer credits
  in the code yet; server-side budget/spend caps gate generation cost.

Membership tiers in code: `unregistered | registered | legendary` (separate from
the `is_admin` flag). There is no merch: the Zazzle affiliate flow was
deleted in launch Phase 4 (ledger [`docs/retired/README.md`](../retired/README.md)).

## Product principles agents must preserve

(Full list in [`agent-working-rules.md`](./agent-working-rules.md) and the root
[`AGENTS.md`](../../AGENTS.md); the load-bearing product ones:)

- **Human-moderated decisions must not be silently overwritten by AI reprocessing.**
- **Runtime behavior must match admin preview/debug surfaces** (what the moderator
  sees is what ships).
- **Ship the surface with the behavior** — no dead UI, no invisible backend.
- **Async work shows per-item + aggregate status** at all times (Taxonomy Health is
  the reference implementation).
- **Avoid duplicate sources of truth.**

## Things intentionally deferred

- Broad public-growth features and free→Legendary conversion optimization —
  *real, but after stability + content quality.*
- New content formats beyond "facts" — *Future / not current scope.*
- A multi-role admin permission system — *not needed yet; one `is_admin` role.*
- R2 storage consolidation (images currently persist to Google Cloud Storage) —
  *Future / not current scope.*
- Monetization beyond credits, packs and membership (which launch, per the
  [product strategy](./product-strategy.md#what-is-paid)); printed cards and
  merch come after launch — *Future / not current scope.*
