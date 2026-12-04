# Chapter 11 · Admin Console

> Where the team runs Overhype.me day to day — reviewing content,
> managing accounts, tuning how the product behaves, and watching its
> machinery run.
>
> Deep spec: [`admin-console.md`](../ai-context/admin-console.md).
> Field-level reference for the [enrichment](../ai-context/glossary.md#enrichment) editor specifically:
> [Admin Field Reference](../ADMIN_FIELD_REFERENCE.md) (generated, never
> hand-edited).

## What it does

Everything an admin does to operate the product — reviewing submitted
facts and comments, managing users, adjusting what each [membership tier](../ai-context/glossary.md#membership-tier)
can do, watching background jobs and render quality, handling billing
questions — happens behind one gated console, reachable only to
signed-in admin accounts.

## How it works

This chapter is a map, not a walkthrough — several of these areas
already have their own full chapter, which this one links to rather than
repeats.

### Getting in and finding your way around

Admins sign in the same way anyone does (see
[`9-accounts-and-auth.md`](./9-accounts-and-auth.md)); the console itself
checks that [role](../ai-context/glossary.md#role) and turns visitors away otherwise. A sidebar groups
every admin surface together, with a live counter on the [moderation](../ai-context/glossary.md#moderation)
section so the team can see at a glance whether anything's waiting.

An admin can also switch into "view as user" mode to see the product the
way an ordinary member does — the console stays reachable underneath, and
a control on the profile page and inside the console itself (labeled
Resume Admin while previewing) switches back. Access to the console
itself never depends on this toggle either way: it's a preview of what a
regular account sees, not a separate permission level.

### Reviewing content

New facts and comments both go through a review step before they're
public — covered in full in [`3-moderation.md`](./3-moderation.md) and
[`8-community-and-engagement.md`](./8-community-and-engagement.md). Beyond
that [review queue](../ai-context/glossary.md#review-queue), there's a separate, broader facts screen for directly
searching, editing, or removing any fact already in the system, plus
tools for [bulk-importing](../ai-context/glossary.md#bulk-import) a batch of new facts at once and for
re-running classification on facts that predate it. The review queue can be
worked from the keyboard: keys step between facts, accept, reject (a reject
key must be pressed twice), save and draw a gag, approve a render and
publish; each key is shown beside its button, and `?` lists them. Keys do
nothing while you type in a field.

### Managing people

The users screen covers everything from finding an account to changing
its role, [suspending](../ai-context/glossary.md#suspend) it or [removing](../ai-context/glossary.md#remove) it, and it carries the
deletion panel — every account deletion in progress, with "Purge now" and
keep-on-the-owner's-behalf (see
[`9-accounts-and-auth.md`](./9-accounts-and-auth.md#when-an-account-is-suspended)) — plus a few things
that live only here: manually granting or revoking a lifetime membership
independent of any payment, manually marking an email verified, and
creating an account directly rather than through normal sign-up.

### Money

Separate screens cover the product's Stripe-facing side: billing
configuration and plan pricing, and a log of refunds and disputes as
they happen.

### Tuning how the product behaves

Three screens answer three different questions. None of them tunes the
AI: which engine draws a picture or writes a gag, its model, its reasoning
effort and its prompts all live in the code, so the version of the code
says how every AI step behaves, and changing one is a reviewed change
rather than an edit here. The one exception is the picture prompt's global
wording, which the Eval page tunes (below) (David, November 2026; the decision log's
2026-11-14 entry, *The stored AI settings and the engines table are
deleted*). AI Settings shows those values without letting anyone change
them: each AI step's model, the parameters its requests actually carry, and
every system prompt, all read from the code. Configuration is a general
settings editor for the product's overall configuration. Features is specifically about what each membership tier — including the
Admin column — is allowed to do: a grid of features against tiers, so
"can a free user do X" is one clear answer in one place, and a toggle
takes effect with no deploy (see the deep spec for the per-process
window before every server picks it up). Nearly every product feature
gate reads this grid rather than picking a tier or role apart on its
own; one documented exception remains (an admin-only engine catalogue
filter), tracked to close in a later phase. A separate, smaller set of
console-access and moderation privileges (who can reach this console at
all, who can act on other people's content) is deliberately **not** on
this grid — keeping those two kinds of permission apart is what makes it
impossible to configure your way into locking every admin out of the
console.

The **Eval page** is where the picture prompts are tuned. It has two tabs:
*Evaluate Models* compares engines, and *Evaluate Prompts* compares wording
versions of one engine's prompt. Each draws the same facts and photos, then
you judge the pictures blind. An admin edits the prompt's global wording,
saves it as a version, compares it with the live one, and promotes the
winner from the results. Saving changes nothing; promoting makes that
version the live wording for its engine, without a code release. The
engines themselves are settled ([decisions.md](../ai-context/decisions.md#2026-11-11--the-engines-are-settled-prompts-are-tuned-not-engines-re-run)).

### Watching the machinery

A handful of screens exist purely to keep an eye on things running in
the background: the health of the [job queues](../ai-context/glossary.md#async-job-queue) that do async work. (The
dashboard's count of which pages get the most visits was removed in launch
Phase 4; [`docs/retired/README.md`](../retired/README.md).)

### Reading this manual without leaving the console

This manual is readable inside the console itself. Every chapter has its
own address, so a section can be bookmarked or pasted to a colleague and
it opens on that section rather than at the top of the page. A search box
covers all twelve chapters and every result names both the chapter and
the section it came from, so it's clear where an answer lives before
clicking it.

Most usefully, each admin screen carries a **`?`** that opens the part of
the manual describing *that* screen — the queue-health screen opens the
section on watching background work, the taxonomy screen opens the
taxonomy chapter, and so on. It's a way into the explanation from the
place where the question actually occurs, rather than a documentation
site to be navigated separately.

The chapters shown are built from the same files the team edits, so what
you read in the console is the same text as on GitHub, never a stale
copy. Search covers the chapters themselves; the front page you land on
is the manual's own charter — readable, but deliberately not indexed, so
that every search result is guaranteed to point at a real chapter
section.

## Why it works this way

- **Centralizing admin work in one gated place, rather than scattering
  it, keeps oversight legible.** Anyone on the team can go to one place
  and find every lever, instead of hunting for a one-off internal tool
  built for a single task.
- **Product-wide settings and tier-specific permissions are split into
  two screens because they answer different questions.** One is "how does
  the product behave in general," the other is "what does this
  particular membership unlock" — keeping them apart means changing one
  doesn't risk quietly touching the other.
- **The enrichment field reference is generated instead of hand-written**
  because those fields are technical, numerous, and change as the
  [taxonomy](../ai-context/glossary.md#taxonomy) evolves — a hand-maintained version would drift the moment
  someone added a field and forgot to update a doc; a generated one
  can't drift, and a build check catches it if it ever tries to.
- **The in-console manual is built from the source files rather than
  copied into the app**, for the same reason: a copy would drift, and a
  drifted manual is worse than no manual because it's confidently wrong.
  The build refuses to produce a version that disagrees with the source,
  and it refuses outright rather than quietly rendering something
  approximate — a chapter that would look different in the console than
  it does on GitHub stops the build instead of shipping.
- **Being able to read the manual in the console is not a claim that
  it's private.** These pages are already public in the repository, so
  putting them behind the console's gate makes them convenient to reach,
  not confidential. Nothing that isn't already public goes into them.

## Boundaries & known limitations

- **The console's real footprint is a little smaller than what exists in
  the codebase.** A couple of older admin screens are still present as
  files but aren't actually reachable anymore — their replacements
  absorbed the same functionality and the old ones were never cleaned
  up. Nothing to route around; just don't be surprised if a stray file
  doesn't correspond to a live page.
- **There's no dedicated screen for browsing or managing every meme the
  way there is for facts.** The only meme-facing admin surfaces today
  are the ones tied to moderation and to a [legal/safety](../ai-context/glossary.md#legalsafety-moderation) review path that
  doesn't yet have a purpose-built interface of its own.
- **A small handful of settings tied to legal/safety reporting are
  visible in the general settings screen but can't actually be changed
  yet** — the machinery they'd configure isn't live, so those particular
  fields exist ahead of what they control. They look like any other
  setting in the list; nothing currently marks them as different.
- **One screen's `?` points at a neighbouring chapter rather than its
  own.** The Eval page (the prompt tuner) has no chapter of its own yet,
  so its `?` opens the [visual pipeline](./5-visual-pipeline.md)
  chapter — the nearest relevant explanation, but not a description of
  that screen. A real gap in this manual, recorded rather than papered
  over.
- **The "flagged comments" review tab's own description overstates what
  populates it** — see
  [`8-community-and-engagement.md`](./8-community-and-engagement.md#boundaries--known-limitations)
  for the underlying gap.

## Going deeper

- Spec: [`admin-console.md`](../ai-context/admin-console.md) — the full
  page inventory, exact routes, and the specific dead/misleading
  surfaces found while writing this chapter.
- Field reference: [Admin Field Reference](../ADMIN_FIELD_REFERENCE.md)
  (enrichment fields only — generated, not a general admin index).
- Related: [`3-moderation.md`](./3-moderation.md),
  [`8-community-and-engagement.md`](./8-community-and-engagement.md),
  [`9-accounts-and-auth.md`](./9-accounts-and-auth.md),
  [`10-payments-and-membership.md`](./10-payments-and-membership.md),
  [`4-taxonomy-and-enrichment.md`](./4-taxonomy-and-enrichment.md).

**Next:** chapter 12 — [`12-background-work.md`](./12-background-work.md),
async jobs, the scheduling lanes, and how status is surfaced.

*Verified against `4fd4c66` (2026-08-09) · claim inventory in PR #379. The
view-as-user/Resume-Admin control and the permission-grid coverage claims
re-verified against `91fa048` (2026-08-14, PR #425).*
