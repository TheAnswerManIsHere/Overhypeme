# Chapter 7 · Public Site and Sharing

> Home, search, the leaderboard, your own [library](../ai-context/glossary.md#library), and sharing —
> the surfaces where the loop actually closes: a visitor becomes a reader,
> a reader becomes a sharer, and a share pulls the next visitor in.
>
> Deep spec: [`public-site-and-sharing.md`](../ai-context/public-site-and-sharing.md).
> Related: [`2-content-lifecycle.md`](./2-content-lifecycle.md)
> (where [hashtags](../ai-context/glossary.md#hashtags) come from), [`6-overhype-studio.md`](./6-overhype-studio.md)
> (where a shareable [Overhype](../ai-context/glossary.md#overhype) comes from).

## What it does

Once a fact exists, these are the surfaces that let anyone actually find
it, read it personalized to them, rank it against others, and pass it
along. Browsing, searching, and sharing a *fact*, an Overhype or an AI Image all
work without an account (only a signed-in share is recorded). Saving
anything to your own library requires being signed in.

## How it works

### Home

The home page is the [Facts page](../ai-context/glossary.md#facts-page): the public catalogue four ways, each a
tab at its own address — Hot Now (the facts getting attention now), G.O.A.T
(the best-[rated](../ai-context/glossary.md#rating) of all time), Freshly Minted (the newest) and Discover
(a shuffled order). The bare address opens Hot Now once enough facts are hot,
and G.O.A.T until then. Every tab is drawn from the same shared pool every
visitor sees — nobody gets a
different set of facts because of who they are. What *does* change per
visitor is purely cosmetic: once you've typed a name (and Overhype.me has
inferred or you've picked pronouns for it), every fact on the page
re-renders with that name and those pronouns substituted in. The
underlying set of facts you're looking at never changes based on that.

A Hot Now or G.O.A.T card carries the fact's real rank in that tab. Every
tab ends in a "Load more" button rather than scrolling on forever.

### Search

Typing into search looks for those words in facts and their hashtags — a
straightforward text match, not a smarter relevance search — and also finds
creators, hashtags, Overhypes and AI Images, with the results grouped by type.
Facts where every word you typed starts a word come first, then the
better-rated ones; Overhypes and AI Images come back newest-first. A search of
only hashtags (with a `#`) takes you to the Facts page filtered by those
tags instead, and that filter is how hashtag browsing actually happens day
to day: a hashtag pill on a [fact card](../ai-context/glossary.md#fact-card) filters the Facts page by
that tag, which then shows under the filter box until it is cleared. The
filter box itself also matches hashtags. There's no list of hashtags to pick
from, and no dedicated hashtag directory page.

### Top Facts (the leaderboard)

The old [Top Facts](../ai-context/glossary.md#top-facts) page is now the Facts page's G.O.A.T tab, which
ranks facts by their rating, all time, and the old address leads there. There's
no ranking of *people* anywhere on the site — no user leaderboard, only a
fact leaderboard.

### Your library, and your public creator page

Every member has a public creator page at their handle (`/@handle`): their
name, how long they've been a member, and what they've made public — Overhypes,
AI Images and approved facts — newest first. Nothing private is listed
there. The fuller view of one person's activity exists only for your own
account, as your private library: the facts you've submitted or liked,
the Overhypes and images you've made, and your search history, visible only
to you, when you're signed in. Your account settings (name, sign-in
method, membership) live on a separate page from that library.

### Sharing an Overhype makes a rich preview everywhere else

When you share a *public* Overhype's link — dropping it into a text, a social
post, a chat app — the app on the other end shows a real preview: the
Overhype's own image (a copy of it at the size previews use), a title, a
description, not just a bare link. A private
Overhype's link doesn't get that treatment for anyone who can't already see
it — the preview machinery respects the same privacy rule the Overhype itself
does, rather than leaking a look at something private through the
preview. AI Images, facts and creator pages get a rich preview too (a fact
link that names a friend shows the fact written for them); a link to a
search or to the home page itself doesn't produce one.

What Share offers depends on what you're holding. A phone or tablet
starts with its own list of apps: send the link, or, for an Overhype or an
AI Image, share the picture itself. A computer starts with copying the
link, then a button for each platform, and offers the picture as a
download, to anyone looking at it. Both can send an invite by email,
which links the friend to what you shared on
Overhype.me's own address (see Boundaries below). A private Overhype or
AI Image can't be shared at all until you
make it public. Sharing an Overhype is deliberately different
from sharing a fact: an Overhype is a finished, already-rendered thing you're
passing along as-is, while sharing a *fact* rewrites the link so the
person who opens it sees it personalized with the name you typed for
them.

### Counting the friends who open a share

Every link Overhype.me hands out for sharing — a fact, an Overhype, an
[AI Image](../ai-context/glossary.md#ai-image), an emailed invite, copied or sent through a
platform's share button — carries one small marker that says only "this
link was shared". When a page loads with that marker, it tells the server
once per browser session and then takes the marker out of the address bar,
so a reload or a copied address doesn't count again. The server adds one to
a per-day total and stores nothing about who opened it.

That total is the admin dashboard's "Friend links opened"
([`11-admin-console.md`](./11-admin-console.md#the-dashboard-what-needs-you-now)):
the one number that shows whether shares are actually pulling the next
visitor in. It counts **opens, not people**. A rich preview in a chat app
never counts, because previews don't run the page's script.

### Merch

There is none. Ordering an Overhype on a shirt or mug through Zazzle was deleted
in launch Phase 4 (ledger: [`docs/retired/README.md`](../retired/README.md)).

## Why it works this way

- **The feed is the same for everyone on purpose.** If different visitors
  saw different facts, "the fact everyone's talking about right now" would
  stop being a shared thing — Hot Now and G.O.A.T only work
  as social objects because everyone is looking at the same pool, just
  reading it with their own name in it.
- **Search is a plain word match, not a smarter relevance search.**
  Every word typed must appear, in any order, and the same rule filters
  every list. That is the settled design
  (`docs/plans/PLAN_SEARCH_AND_FILTER.md`), which leaves typo-tolerant
  matching and a search index for later, when the catalogue grows.
- **An Overhype is treated as a finished object when you share it, and a fact
  is treated as something to hand to a specific person.** Those are
  genuinely different sharing intents — "look at this exact thing" versus
  "this one's about you now" — so they get separate share flows instead of
  one generic "share" button trying to do both.
- **The share counter records a fact about a link, never about a person.**
  The loop only closes if shared links get opened, so the dashboard needs
  that number — but a marker that identified the sharer or the friend would
  turn every share into tracking. One fixed marker and a daily total answer
  the product question and nothing more; the cost is that the number is
  approximate (opens, not people), and it is labelled that way.

## Boundaries & known limitations

- **Top Facts is all time only.** There is no "this week" or "this month"
  ranking; the buttons that offered one never worked and were removed in
  launch Phase 4 (ledger: [`docs/retired/README.md`](../retired/README.md)).
- **There's no dedicated hashtag browsing page.** If you're expecting a
  page that lists every hashtag with its own dedicated view, there isn't
  one: hashtag browsing happens through search or the home page's own
  filtering. An unreachable page that once existed in the code was deleted
  before launch (the record is in [`docs/retired/`](../retired/README.md)).
- **"Send by email" sends a link on Overhype.me's own address.** Until
  2026-11-21 every email invite failed because of placeholder settings
  (#374). Now the email always points at the home page, a fact, an Overhype or an
  AI Image, on the site's own address, whatever page address the sender's
  browser was on; a link to the home page or a fact is personalised with the
  friend's name.
- **A creator page lists only what its member has made public** — public
  Overhypes, AI Images and approved facts. An AI picture that has been made into
  a finished Overhype leaves this page, its counts and search for good, since
  the finished one stands for it; its own link still opens. Everything else,
  private items included, is visible only to its maker, in their own library.
- **[Rich link previews](../ai-context/glossary.md#rich-preview) exist only for Overhypes, AI Images, facts and creator pages.**
  Sharing a search result or the home page itself doesn't produce a preview
  image/description the way sharing an Overhype does.
- **"Friend links opened" is approximate, and has no history before it began.** One
  friend opening a link in two browsers counts twice; a shared link opened
  with the marker stripped off (pasted by hand without it) counts never; and
  days before the counter existed read "not yet collected", not zero. The
  public counting endpoint is rate-limited per address, so abuse can only
  inflate one internal number (the limit is in
  `artifacts/api-server/src/routes/share.ts`).
- **A private Overhype's own page says it is private; nothing else does.**
  Someone who can't see it gets "This Overhype Is Private" on its page (with a
  Sign in button if they're signed out, in case it's theirs). Its image,
  rich preview, share copy and [heart](../ai-context/glossary.md#heart)
  answer as if the Overhype didn't exist; hearting was closed on 2026-11-21
  (#375).

## Going deeper

- Spec: [`public-site-and-sharing.md`](../ai-context/public-site-and-sharing.md)
  — the exact routes, ranking logic, the OG-card pipeline, and the
  specific share/tracking endpoints.
- Related: [`2-content-lifecycle.md`](./2-content-lifecycle.md)
  (where a fact's hashtags come from), [`6-overhype-studio.md`](./6-overhype-studio.md)
  (how a shareable Overhype gets made in the first place).
- Rationale: the public-site and sharing entries in
  [`decisions.md`](../ai-context/decisions.md).

**Next:** chapter 8 — [`8-community-and-engagement.md`](./8-community-and-engagement.md),
ratings, comments, comment hearts, Overhype hearts, and the
[activity feed](../ai-context/glossary.md#activity-feed).

*Verified against `d7a6847` (2026-08-09) · claim inventory in PR #373. The
share counter verified against `4ca179d` (2026-12-04).*
