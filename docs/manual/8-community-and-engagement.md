# Chapter 8 · Community and Engagement

> How people react to what's on Overhype.me — [rating](../ai-context/glossary.md#rating) a fact, [hearting](../ai-context/glossary.md#heart) a
> [meme](../ai-context/glossary.md#meme) or a comment, leaving a comment of your own — and how you find out
> what happened to the things you submitted.
>
> Deep spec: [`community-and-engagement.md`](../ai-context/community-and-engagement.md).
> Related: [`3-moderation.md`](./3-moderation.md) (fact [moderation](../ai-context/glossary.md#moderation) — a
> separate, more involved pipeline than [comment moderation](../ai-context/glossary.md#comment-moderation)),
> [`7-public-site-and-sharing.md`](./7-public-site-and-sharing.md) (where a
> fact's rating feeds into search and the leaderboard).

## What it does

Once a fact exists, this is how people respond to it: reacting to it
(which is how a fact is rated), leaving a comment, and reacting to a meme,
an Overhype or a comment someone else made. It's also where you find out what happened to your own submitted
facts and comments — approved, rejected, or still waiting — through a
personal [activity feed](../ai-context/glossary.md#activity-feed).

## How it works

### Rating a fact

Rating a fact means reacting to it, not a star scale: five counted
reactions (👍 🔥 😂 ❤️ 🤯), which you can hold together, and a small 👎 you
can only hold on its own — turning it on clears the others, and turning any
of the five on clears it. Each one is a toggle: tap it again to remove it.
Holding any of the five counts as a vote up and holding 👎 as a vote down,
and these feed directly into that fact's overall standing the moment you
react — there's no waiting for a batch process — which is what determines
where it lands on the G.O.A.T tab and, among equally good matches, how high
it comes in search (see [`7-public-site-and-sharing.md`](./7-public-site-and-sharing.md)).

### Leaving a comment

Writing a comment asks you to prove you're a person (a quick
verification step) before it's accepted, unless your account is
exempted from that. A new member's comments go into a [review queue](../ai-context/glossary.md#review-queue) and only
become visible to other readers once a moderator approves them. Once a
person has approved a few of a member's comments, that member is trusted:
their comments are checked by an AI screen and post at once unless it holds
them, and a held one waits for a moderator. An admin's comments post at
once. You can't edit a comment once it's posted, but you can delete your
own, for everyone; that can't be undone.

### Hearting something

A heart is one of those same reactions. The one reaction row — the five
counted reactions and 👎 — sits under facts, memes, Overhypes and comments
alike, just pointed at different things, and one mechanism handles them
all. Tap a reaction to turn it on, tap it again to turn it off.

### Your activity feed

Signed-in users have a personal activity feed of the outcomes of what
they sent and of what happened to them or their content (launch Phase 17,
plan 1, increment 6): a fact or comment approved or rejected, a report
received and then decided, reactions on their fact, meme or Overhype
(grouped per item per day, counting people, never naming them), a comment
on their fact, a public meme made from their fact, their public fact,
meme or Overhype hidden while a report is reviewed, removed, or back on the
site, and an Overhype's fact taken off the site and put back. Nobody is
told anything about a picture or fact while it is caught up in a
child-safety matter, including the owners of Overhypes made from such a
fact. A member's own
just-done actions (posting, submitting, voting) are not listed: they
already know. Each entry is stored as structured data and worded when the
feed is read, so the filter finds exactly the words on the card. Unlike the site's other lists, which end in a "Load more" button, this page has real
next-page/previous-page navigation.

## Why it works this way

- **A rating updates a fact's standing instantly because a delay would
  make ratings feel disconnected from what they're for.** The whole
  point of rating something is to move it up or down in what other
  people see next — if that took a while to take effect, the connection
  between casting a vote and its visible impact would be lost.
- **Comments get a lighter review process than facts, and a person still
  decides every comment that is held.** A comment doesn't carry the same weight as a whole new
  fact entering the product — it doesn't need the fuller review a
  submitted fact goes through (see [`3-moderation.md`](./3-moderation.md))
  — but it's still text anyone can write and everyone can read, so a new
  member's comments get a person's eyes on them before they're public, and
  a trusted member's are screened first.
- **Hearting a meme and hearting a comment share one mechanism because
  they're the same underlying act** — approving of something with a
  single tap — aimed at two different kinds of content. Building that
  once and reusing it means an improvement to how hearting works applies
  everywhere it's used, instead of two versions quietly drifting apart.
- **The activity feed is about your own stuff on purpose, not a general
  social feed.** Its job is answering "what happened to what I
  submitted," which is a narrower and more useful question than trying
  to also surface everything anyone else did anywhere on the site.

## Boundaries & known limitations

- **You can't edit your own comment once it's posted.** You can delete
  it, for everyone, but that can't be undone.
- **A reaction you receive is counted, never attributed.** The feed says
  how many people reacted to an item that day, never who, and a 👎 or a
  reaction on a comment tells you nothing.
- **Comments are screened, and a person decides what is held** — a new
  member's comments wait for an admin; a trusted member's comment posts
  unless the AI screen holds it or cannot answer, and every held comment
  waits for an admin to approve or reject it.

## Going deeper

- Spec: [`community-and-engagement.md`](../ai-context/community-and-engagement.md)
  — the exact routes, the shared reaction mechanism behind ratings and
  hearts, the comment-moderation queue, and the activity feed's event
  types.
- Related: [`3-moderation.md`](./3-moderation.md) (the separate, fuller fact
  moderation pipeline), [`7-public-site-and-sharing.md`](./7-public-site-and-sharing.md)
  (how a fact's rating feeds the G.O.A.T tab and the order of search
  results).

**Next:** chapter 9 — [`9-accounts-and-auth.md`](./9-accounts-and-auth.md),
sign-in methods, the account lifecycle, verification and password
journeys.

*Verified against `1c11569` (2026-08-09) · claim inventory in PR #378.*
