# Product Direction

> Current direction and settled decisions, so agents stop re-litigating them.
> Strategic items here were set by David; factual "current direction" items are
> confirmed against the repo. When this conflicts with an older note, this wins,
> except the approved [product strategy](./product-strategy.md) (2026-11-11),
> which this file follows: who the product is for, what is free and paid, the
> engines, the gags and the post-launch order are stated there.

## Current product bet

Overhype.me is **pre-launch**, betting on a **personalized impossible-facts →
Overhype** loop. **Launch is now defined**, in checkable terms, in
[`launch-definition.md`](./launch-definition.md): the feature set, the cuts,
the readiness criteria and the four stages (Seed → Soft launch → Full launch
US → Full launch Global). The phased programme that makes it true is #628.
The two things that matter now:

1. **Get to launch** — make the launch definition true, phase by phase, with
   the scripted-verification build first so every phase ships verified.
2. **Content volume & quality** — more approved facts live, faster, that *render
   well and land the joke*; at Seed, every fact comes from a real user who is
   not David.

Growth and conversion optimization are real but **come after** launch; the
one growth surface that *is* launch-critical is the share loop itself
(personalised share links, "make this about you", Open Graph previews, share
by every modality) — see *Launch-critical vs deferrable work* below.

## Current AI/media direction

- The **human-authored or human-picked Visual Concept is the authoritative scene**
  for moderated renders. The **frontier planner realizes** the concept, but the
  human concept is the scene source of truth.
- **Candidate Visual Concepts** (3 AI-drafted picks) exist to avoid blank-page
  authoring; a pick becomes the concept.
- The render path is the **frontier visual planner (`gpt-5.5`) + deterministic
  Nano Banana 2 compiler**. Older `gpt-4o-mini`/`gpt-image-1`/FLUX render paths are
  **retired** (see [`visual-pipeline.md`](./visual-pipeline.md)).
- **Render-time planning + compiler output is the source of truth** for the image
  — not any enrichment-time preview (that's retired).
- **Readable in-scene text is allowed** when the concept/strategy requires it; there
  is no blanket text ban.
- **Video is deferred past launch** (David, 2026-10-05). The video pipeline,
  the legacy one-shot path, the PuLID stage and the video engines are deleted
  in the launch programme's cut phase (video went in Phase 4 removal 2; ledger
  [`docs/retired/README.md`](../retired/README.md)) and video is rebuilt post-launch on top
  of the image pipeline. **PuLID is removed everywhere**: *"We're going to be
  using a much stronger model."*
- **The product is made about a friend and sent to them**; every AI picture is
  of a real person or pet from the user's life, never a generic person
  ([a subject is a person or a pet](./decisions.md#2026-11-15--a-pictures-subject-is-a-person-or-a-pet-vehicles-objects-and-mascots-are-not-subjects)).
  Free: text facts personalised to anyone, your own photo behind a fact, and
  one AI picture per verified account. AI pictures cost credits; membership
  adds credits and carries the perks. Templates, stock photos and user-facing
  text-to-image stay gone. The engine follows the look: GPT Image 2.6 for
  photoreal, Nano Banana 2.1 for styles, settled ([decisions.md](./decisions.md#2026-11-11--the-engines-are-settled-prompts-are-tuned-not-engines-re-run); the planner/compiler split
  stays). All of this is the
  [product strategy](./product-strategy.md).

## Moderation direction

- **Staged moderation**: no paid enrichment/render work runs at submission —
  explicit cheap human triage comes first, then paid prep against a **staging
  fact**, then production review, then approval flips the fact live.
- **Approved example pictures for every approved gag are a hard gate: a
  fact cannot go live without them** (David, 2026-10-06, reshaped by the
  [product strategy](./product-strategy.md#gags-and-examples) on 2026-11-11:
  a fact has up to three approved gags; since 2026-11-28 each needs its
  approved **male** example, from its own unstyled renders, with female and pet
  optional (2026-11-15 had required all three), and gags approved before
  example sets stay offered until they have it;
  [decision](./decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346)). There
  is no "no-example fallback" and no render-approval waiver. Pexels is deleted
  entirely (it was a review aid and the source of user-facing stock
  backgrounds; both are cut).
- Near-term focus: **reduce manual moderation toil** (faster approve, better queue
  ergonomics, smoother taxonomy-health remediation).
- See [`moderation-workflow.md`](./moderation-workflow.md).

## Taxonomy/enrichment direction

- Enrichment is **durable classification metadata, not an image prompt.**
- **AI-derived baseline and human overrides stay distinguishable**, and **human
  overrides survive re-enrichment.**
- **Enrichment versioning + staleness tracking** preserve AI/human history and
  surface facts processed under old prompt/taxonomy assumptions; the stale-fact
  refresh runs on a candidate while the live fact stays published.
- **Moderator-curated final hashtags are what ship** (not raw AI suggestions).
- See [`taxonomy-and-enrichment.md`](./taxonomy-and-enrichment.md).

## Admin UX direction

- Internal tools favor **speed and legibility over visual polish.**
- **Runtime behavior must match admin preview/debug surfaces** — the Runtime
  Compiled Prompt preview is a contract with production.
- **Async work must show per-item + aggregate status** at all times (Taxonomy
  Health is the reference implementation).
- One orthogonal boolean role (`is_admin`) layered over the membership tier —
  **not** a general multi-role RBAC system. The tester role is gone from the
  docs (David, 2026-10-05): the invite gate is the Seed gate, and a beta
  opt-in overlay follows post-launch. See *Permissions direction* below.

## Permissions direction

> **End state:** one screen answers "who is allowed to do what," for every
> **product entitlement** an account may hold. David, 2026-08-10: *"I want all
> functions that check permissions to exclusively use this matrix so there is
> only ever one place to check and one source of truth for what different
> accounts can do in the system."* His words were totalising; the two-rail
> split immediately below is how that intent is honoured without also making
> operational **privileges** — admin console access chief among them —
> runtime-editable, which would reopen the lockout risk the whole effort exists
> to close. The grid is the single source of truth **for entitlements**;
> privileges stay code-owned, deliberately off this screen, and are documented
> rather than displayed there.

The **Feature Permission Grid** (`tier_feature_permissions`) is that screen.
Reaching the end state is incremental; the constraints below bind every
increment, so plans cite them rather than re-deciding them.

**Two rails, kept apart.** *Entitlements* — what product features an account
gets — resolve through the grid, at runtime, editable with no deploy.
*Privileges* — what an account may do to the system (admin console, user
management, moderation, config editing, the grid editor itself) — resolve
through a role check in code and are **never** grid features. This is what
makes admin lockout impossible by configuration: nothing that grants console
access lives in the grid.

**Ownership is a third thing** and stays out of the grid — "may I act on *my
own* resource" is not an entitlement. Likewise **deliberately public** routes:
browsing without an account is core product behaviour, declared rather than
inferred.

**The grid holds anything that determines what a given account may do**,
including numeric limits (spend, upload and rate caps), not just on/off
switches. `admin_config` keeps global tuning that is identical for everybody.
That boundary decides *which* table a database-backed setting belongs in, not
whether it belongs in the database: a new setting defaults to code, and goes
in the database only when it must take effect immediately and a commit would
be too slow or cumbersome; a setting that shapes an AI call defaults firmly to
code ([`agents-core.md`](../../.agents/core/agents-core.md#important-product-principles),
*Prefer configuration in code*; [decisions.md, 2026-11-14](./decisions.md#2026-11-14--ai-call-settings-live-in-code-never-in-database-rows)).

**Overlays are unions, never overrides.** `admin` adds to the account's
tier; more permissive wins. An admin who also pays never loses a feature by
being an admin. (The `tester` overlay was retired from the launch scope on
2026-10-05; the union rule is unchanged for any overlay that exists.)

**Tier privileges are an upsell surface, not just plumbing** (David,
2026-08-11). Withholding a capability from lower tiers and unlocking it on
upgrade is a deliberate conversion lever — private Overhypes are the worked
example (custom avatars were, until David made a member's own photo their
picture for everyone on 2026-11-23, Issue #849; [the rule](accounts-and-auth.md#a-members-picture)). Such privileges must be **enforced
server-side**, not merely hidden in the UI, or the incentive is decorative.

**The client is told what it may do; it never derives it.** A client that
re-derives permissions from a role will eventually disagree with the server —
that divergence published a private Overhype (PR #402) and is the defect class
this direction exists to close.

**Settled and not to be re-litigated per increment:** the union semantics
above; "view as user" normalizing to `registered` so a preview is faithful,
while console access ignores the toggle; admins may *view* any ordinary
content (an Overhype, a fact, a comment) but not *act* on content they don't own
outside their granted moderation/operational privileges — this is about
ownership on user-generated content, never a viewing right, and it does not
touch or loosen the moderation privileges that already let an admin approve,
reject, or otherwise act on submissions they didn't create; **quarantined and
restricted CSAM/abuse evidence is categorically excluded from admin viewing**
regardless of this rule — [`legal-safety-moderation.md`](./legal-safety-moderation.md)
governs that boundary and wins any conflict, there is deliberately no admin
viewer for that content, and no permissions increment may add one; engine
access granted by **band**
(standard / premium / experimental) rather than per engine, so a new model is
labelled rather than added to the grid; admin-only creation dials (model,
duration, resolution, engine override) are operator tools, not entitlements;
and queued work is authorized as of submission, not execution.

**Deferred, deliberately:** impersonating a specific user ("log in as") — a
wanted support capability, but a session/auth feature with its own write,
audit and privacy policy, out of scope for the permission architecture itself.

## Launch-critical vs deferrable work

The authoritative list is [`launch-definition.md`](./launch-definition.md);
this section is the direction behind it. Two reversals of the earlier text
here are David's (2026-10-05), recorded in `decisions.md`: **video is
deferred** (it was launch-critical) and **Open Graph previews and the share
loop are launch-critical** (sharing polish was deferrable).

**Launch-critical (do these):**

- The scripted-verification build first; every later phase ships with its
  mechanical checks scripted.
- The loop, rebuilt properly: personalisation, sharing by every modality,
  "make this about you" on every shared Overhype page, Open Graph previews for
  Overhype and fact pages, public creator pages, reactions and heat.
- Moderation speed & tooling (cut reviewer toil), with the required
  gate of a male example per gag (female and pet optional,
  [decision](./decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346)), up to three gags per fact, and finished speech
  bubbles.
- Render/enrichment quality (Overhypes that land the joke; robust versioned
  refresh; clean stale-render handling); prompt tuning on the two settled
  engines ([decisions.md](./decisions.md#2026-11-11--the-engines-are-settled-prompts-are-tuned-not-engines-re-run)).
- The safety, legal and compliance package; spend controls; security
  hardening with every key rotated — all gates for Seed.
- Pipeline stability / regression reduction across the board.

**Deferrable (post-launch, by decision):**

- Video, rebuilt on the image pipeline.
- Public-growth surfaces beyond the loop; conversion optimization; Legendary
  Pro; NSFW mode; the beta overlay.
- Lifetime membership as a new sale (annual membership and credit packs
  launch: [product strategy](./product-strategy.md#what-is-paid)).
- After launch, in order: video, several people in one picture, printed
  cards and merch ([product strategy](./product-strategy.md#after-launch-in-order-of-intent)).
- R2 storage consolidation.
- New content formats beyond "facts."
- Data export (lands with GDPR readiness at the Global stage).

## Decisions agents should not reverse without David

*(The **why/when** behind each is in the [decision log](./decisions.md) — read it
before proposing to reverse one.)*

- The Visual Concept as the authoritative scene; the planner/compiler split.
- The no-blanket-text-ban policy.
- Staged/cost-gated moderation (no paid work pre-triage).
- Keeping AI baseline and human overrides separate; overrides surviving
  re-enrichment.
- `facts.*` as the sole active enrichment truth (versions table is an archive).
- **On-by-default, no rollout-flag gating** pre-launch.
- **No new external vendors** without David's sign-off.
- The **two permission rails** — entitlements in the grid, privileges in code
  — and the union (never override) semantics of overlays. See *Permissions
  direction* above.
- **An approved male example for every offered gag as a hard gate** on going
  live (2026-10-06, reshaped 2026-11-11 by the
  [product strategy](./product-strategy.md), 2026-11-15 and 2026-11-28, when
  female and pet became optional, [decision](./decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346)).
- **The [product strategy](./product-strategy.md)** of 2026-11-11.
- **The four launch stages and the full readiness bar before Seed**; the
  Stripe evidence split; the geography rule (everyone except GDPR territories
  and OFAC countries at the US launch). See
  [`launch-definition.md`](./launch-definition.md).

## Open questions for David

*(None blocking as of this writing. Add here when a direction is genuinely
ambiguous rather than guessing.)*

- *(Answered 2026-10-06: the hero scenario is a hard gate, since reshaped to
  one required example per approved gag by the
  [product strategy](./product-strategy.md#gags-and-examples); every other
  render scenario stayed waivable until 2026-11-15, when the waiver went and
  every gag needed three examples, [decision](./decisions.md#2026-11-15--a-gag-carries-a-male-a-female-and-a-pet-example-renders-are-drawn-as-the-moderator-iterates);
  since 2026-11-28 only the male one is required, [decision](./decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346). Decisions David makes at each launch phase
  boundary are listed on #628, not here.)*
