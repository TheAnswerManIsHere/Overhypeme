# Chapter 2 · Content Lifecycle

> How a fact gets into Overhype.me in the first place — the one way a fact
> is submitted (a signed-in user writes one) and the funnel it feeds
> into. What happens once a
> fact is in the queue is
> [`3-moderation.md`](./3-moderation.md)'s chapter, not this one.
>
> Deep spec: [`moderation-workflow.md`](../ai-context/moderation-workflow.md#the-ingestion-funnel--one-entrance).
> Rationale history: [`decisions.md`](../ai-context/decisions.md).

## What it does

A fact is submitted exactly one way — a signed-in user submits it — and it
lands in a [pending review](../ai-context/glossary.md#pending-review), not the live catalogue. (A bulk import, by an
admin or by an external system with an API key, used to be a second way in;
it has been removed.) There is no other
source and no shortcut in the product itself: nothing in the running
application can create a fact directly outside this funnel. (Offline dev/ops
tooling — a database seed script, a reseed utility — can insert facts
directly; that's maintenance tooling, not a product ingestion path, and this
chapter doesn't cover it.) That single funnel is what lets
[`3-moderation.md`](./3-moderation.md) describe one review process and mean it for
every fact, regardless of how it arrived.

This chapter covers that entrance itself — what a [submitter](../ai-context/glossary.md#submitter) sees — and
the cheap, pre-review checks it runs before a fact ever reaches a human.
What happens after that hand-off ([triage](../ai-context/glossary.md#triage), [enrichment](../ai-context/glossary.md#enrichment), writing each gag's
[Visual Concept](../ai-context/glossary.md#visual-concept) and drawing its
[test renders](../ai-context/glossary.md#test-renders), publication) belongs to [moderation](../ai-context/glossary.md#moderation) and taxonomy, and
this chapter links out rather than repeating it.

## How it works

### For the submitter (writing a fact)

Submitting is a two-step form: **write**, then **[preview](../ai-context/glossary.md#preview)**. While the
submitter is writing, a **[duplicate check](../ai-context/glossary.md#duplicate-detection)** runs automatically in the
background — no button needed — comparing the draft against existing facts
and, when the AI judges it the same fact or joke as one already there,
showing that match so the submitter can decide for themselves whether to
continue. It's advisory only: nothing stops a submission that's flagged. The
warning is only a preview, tied to the exact text on screen — editing the
text, or the template on Preview, drops it and checks again. What the
moderator sees doesn't depend on it: after the submission is saved, the
server checks the saved wording itself and stores the verdict on the review.

Moving from Write to Preview is a different kind of step — a **required,
blocking** one. Clicking Preview sends the draft through a [grammar pass](../ai-context/glossary.md#grammar-pass) that
resolves the fact's `{NAME}` and pronoun [placeholders](../ai-context/glossary.md#personalization-tokens) into a preview across
example names and [pronoun sets](../ai-context/glossary.md#pronoun-set), so the submitter can catch an awkward
conjugation before sending it in. A fact whose words don't change with the pronouns, verbs
included, shows one example instead, always about David Franklin. The step says in plain
words what was done: the name they wrote was found and swapped as a test, so the fact works
for any name. It marks every swapped word, and shows what they wrote above the examples
while that is certain to be what made them. When no name was found it says so, and
they can still submit.
A failed pass leaves the submitter on
Write with an error rather than letting them continue; only a successful one
reaches Preview.

That normal path to Preview also fetches AI-suggested [hashtags](../ai-context/glossary.md#hashtags) to pre-fill
the (editable) hashtags field — a non-blocking suggestion the submitter can
keep, edit, or clear. (A submitter picking up an [autosaved draft](../ai-context/glossary.md#autosaved-draft) skips
straight to Preview with their saved template and doesn't trigger a fresh
suggestion fetch.)

Submitting requires being signed in with an account that has verified its
email and completed [onboarding](../ai-context/glossary.md#onboarding) — the one-time screen every account
finishes before it can act at all (see
[chapter 9](./9-accounts-and-auth.md#verify-then-onboard-then-act)). Onboarding
includes a Turnstile challenge, so an onboarded account is not challenged
again when it submits. On submit, the server
re-normalizes the fact's grammar independently of what the client already
checked — a submission that reached the server without going through the
Write-to-Preview grammar pass (an API client, a stale front-end) still gets
the same cleanup applied, so every fact that reaches the [review queue](../ai-context/glossary.md#review-queue) has
been through the same grammar pass regardless of how it arrived. (One
submitter's own pending facts are also protected from flooding the queue —
see *Boundaries & known limitations* below.)

The one thing the server refuses outright is identical wording: once
cleaned up, a fact worded exactly like one already on the site, one that was
approved and later taken down, or a submission still waiting for review is
turned away with a message saying which. Anything short of identical goes in.

Successful submission notifies admins. The submitter's
[activity feed](../ai-context/glossary.md#activity-feed) gets an entry later, when their fact clears or is
rejected, and they are notified then too.

### Near-duplicates: one fact per joke

A moderator at [Triage](../ai-context/glossary.md#triage) sees the
duplicate check's verdict on the submission's saved wording — "Duplicate of
#N", "Duplicate of pending review #N", "Not a duplicate", "Couldn't check" or
"Not checked yet" — never a similarity percentage. A percentage measured how
close two sentences sit in an embedding space, which is not the question, and
the one Triage used to show came from the browser's own check at submission,
which could be stale or wrong: a submission differing from an existing fact
by a plural and a full stop showed 77% there, while the server measured the
same pair at 96%. The server now checks the saved wording itself. The verdict comes
from an AI judgement of "same fact or joke?" on the closest few facts, and
when the check can't run the screen says so rather than guessing, and shows
the closest fact when the search for one got that far. A review with no verdict yet — one from before verdicts were
stored, or from the bulk import since removed — is checked the first time it's opened. The
moderator has two choices: reject the
submission as a duplicate, or accept it as a fact of its own. A different
wording of a joke that's already live is the same joke, so the usual call is
the first. Every fact stands alone: nothing links one fact to another, and
each fact earns its own classification, gags, images, votes and comments
([why](../ai-context/decisions.md#2026-11-15--variants-are-retired-every-fact-stands-alone-and-the-existing-ones-are-deleted)).

### Underneath: one funnel, one cost gate

There is one route in — the submit route — and it is the only caller of the
function that creates a pending review row. That row starts at the very first stage
of the review pipeline; no route can hand a fact a head start.
The **[moderation-prep pipeline](../ai-context/glossary.md#moderation-prep)** — AI classification, no
renders yet — never runs at intake; that work only begins once a human moderator
provisionally accepts a submission at Triage. (The cheap pre-submit
affordances a submitter already used on the way in — the grammar/[tokenize](../ai-context/glossary.md#tokenize)
pass, the duplicate check, hashtag suggestions — do call utility models;
[`3-moderation.md`](./3-moderation.md) draws this same distinction. What's
gated at Triage is the paid moderation-prep pipeline specifically, not every
model call ever made about the fact.) Intake itself is just: normalize the
grammar, refuse identical wording and queue the review — the advisory
duplicate check runs on the way in, and again on the saved wording just
after.
See [`moderation-workflow.md`](../ai-context/moderation-workflow.md#why-staged-moderation-exists)
for what happens from there, and
[`moderation-workflow.md`'s ingestion-funnel section](../ai-context/moderation-workflow.md#the-ingestion-funnel--one-entrance)
for the funnel itself.

## Why it works this way

- **One funnel, so "every fact gets reviewed" is actually true.** If
  each way in wrote to the facts table
  in its own way, "nothing goes live without review" would be separate
  promises to keep in sync instead of one function to trust. Routing every
  route through the same primitive means a change to how review starts —
  a new required field, a new starting stage — only has to be made once and
  is automatically true for every way a fact can arrive. See
  [Fact lifecycle closed: one entrance, one exit](../ai-context/decisions.md#2026-07-23--fact-lifecycle-closed-one-entrance-one-exit--activation-is-moderation-only-and-deactivation-is-reversible-through-moderation-not-a-direct-toggle).
- **The duplicate check at submission warns; it doesn't refuse.** A
  same-meaning fact phrased differently is a legitimate call for a human to
  make, not a machine — if the check catches it and finishes in time, the
  submitter sees the possible match and decides whether to send it anyway,
  and a moderator sees the server's own verdict on the saved wording at
  Triage, which can differ from the warning the submitter saw. Blocking automatically would
  either reject jokes that only look alike or need an exact wording match,
  which is far too blunt for something a human wrote from scratch: identical
  wording is the one case refused outright. It
  runs best-effort rather than being made to block Submit for the same
  reason it isn't a hard gate at all — the cost of occasionally missing a
  flag is lower than the cost of holding up every submission on an AI call
  that isn't authoritative anyway.
- **Grammar normalization runs again at the server, even though the client
  already showed a preview of it.** The preview is for the submitter's
  benefit; the server-side pass is what actually determines what gets
  stored, so a submission that skipped the client (any path other than the
  standard form) can't reach the queue with an unexpanded token or an
  un-conjugated verb.

## Boundaries & known limitations

- **Duplicate detection is advisory, not a gate.** A submitter can send a
  fact flagged as a likely duplicate; nothing stops them, and nothing stops a
  moderator from approving it anyway if they disagree with the verdict. The
  AI stage compares against live facts only: another pending submission is
  caught only when its wording is identical (case, spacing and punctuation
  aside).
- **A submitter's own pending facts are protected from flooding the review
  queue** — see `artifacts/api-server/src/lib/rateLimit.ts` for how.

## Going deeper

- Spec: [`moderation-workflow.md`](../ai-context/moderation-workflow.md) — the
  [ingestion funnel](../ai-context/glossary.md#ingestion-funnel), the activation chokepoint, and everything that happens
  to a fact after it's queued.
- Related: [`3-moderation.md`](./3-moderation.md) (the four-step review a
  queued fact goes through), [`4-taxonomy-and-enrichment.md`](./4-taxonomy-and-enrichment.md)
  (what a fact's classification means and how it's produced), and
  [`architecture-map.md`](../ai-context/architecture-map.md#async-jobs-and-queues)
  (the async [lanes](../ai-context/glossary.md#lane) that run a fact's prep work once it's accepted).
- Rationale: the fact-lifecycle entries in
  [`decisions.md`](../ai-context/decisions.md).

**Next:** chapter 3 — [`3-moderation.md`](./3-moderation.md), the four steps a
queued fact walks through before it can go live.

*Verified against `b720d6f` (2026-08-08) · claim inventory in PR #355. The
near-duplicate section rewritten when the link between facts was retired
(2026-11-15).*
