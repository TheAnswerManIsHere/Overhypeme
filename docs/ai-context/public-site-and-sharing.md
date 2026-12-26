# Public Site and Sharing

> The surfaces where the core loop closes: the Facts page, search, hashtags,
> the profile/library split, OG cards, and sharing
> mechanics. Primary code: `artifacts/overhype-me/src/pages/Home.tsx` (the
> Facts page), `Search.tsx`, `Profile.tsx`, `Library.tsx`;
> `artifacts/api-server/src/routes/facts.ts`, `artifacts/api-server/src/lib/factTabs.ts`, `hashtags.ts`, `og.ts`,
> `share.ts`, `shareCopy.ts`, `shareIntents.ts`; `cloudflare/og-router`.

## The Facts page

Issue #1616, increments 2 and 3 (plan `docs/plans/PLAN_FACTS_PAGE_FOUR_TABS.md`).
One page, `pages/Home.tsx`, shows the public catalogue four ways, each a tab
at its own address, all reading `GET /facts` with a different `sort`:

| Tab | Address | `sort` | Lists | Rank |
| --- | --- | --- | --- | --- |
| Hot Now | `/hot` | `trending` | public facts with stored heat above zero, by decayed heat, Wilson then id | yes |
| G.O.A.T | `/goat` | `top` | every public fact, by Wilson, then id | yes |
| Freshly Minted | `/fresh` | `newest` | every public fact, newest first | no |
| Discover | `/discover` | `discover` + `seed` | every public fact, in the seed's order | no |

- **Routes.** `/` and one pattern route for the four tab addresses render the
  same component, so the filter survives a tab switch; `/top-facts` and
  `/hall-of-fame` (one pattern route, wouter's `Redirect`) replace themselves with
  `/goat`. The nav is Facts, Library, Activity; Facts is active on `/` and
  every tab.
- **The opening rule.** The bare address asks `GET /facts/opening-tab` and
  replaces itself with `/hot` when at least ten public facts have heat above
  zero (`HOT_NOW_OPENING_THRESHOLD`, counted by `factHot()`, the predicate Hot
  Now lists with), else `/goat`; a failed answer opens `/goat`. A named tab
  is never moved, and a filter never moves the visitor.
- **Rank is the fact's** (`artifacts/api-server/src/lib/factTabs.ts`, `numbered`): on Hot Now and
  G.O.A.T each returned fact carries `rank`, SQL `row_number()` over the
  tab's complete order across the **unfiltered** public catalogue, so a
  filter or a page never changes it and **no two facts share a number**
  (Issue #1646, Q13: 2). The order is the tab's key — Wilson on G.O.A.T,
  decayed heat then Wilson on Hot Now — then the **older fact first**
  (`created_at`, Freshly Minted's time), then the lower id (Q21: 1). An
  unfiltered list orders by the same number, so it counts 1, 2, 3 … with no
  gap or repeat; only a filter makes the numbers skip. Unrated facts (Wilson
  0, 👎-only ones too) number on at the bottom of G.O.A.T (Q22: 1, replacing
  Q11: 2). A list page and its numbers are one statement, so one response
  describes one state; a list left open while facts move can skip a number
  after "Load more" until refreshed (accepted, Q24: 1). The fact page reads
  the public fact with its G.O.A.T number in one statement and shows the
  badge (Q23: 1). Decayed heat orders the same at any moment, since every
  fact decays by the same factor between two reads.
- **Discover's order** is `md5(id || ':' || seed)`, then id: a pure function
  of fact and seed, so one seed pages through every matching fact exactly
  once and a filter shows the same order restricted. The browser picks the
  seed once per visit (a page load) and keeps it across Load more, retries,
  filter changes and tab switches. A missing or invalid seed (not an integer
  from 1 to 2³¹−1) is a 400, never an unseeded shuffle.
- **Filters.** One filter (`components/ui/ListFilter.tsx`, debounced;
  `search`, the shared matching rule below, which covers hashtags too)
  narrows whichever tab is open. A hashtag tapped on a card, or named in a
  link, narrows it as well (`hashtag`) and shows as a chip under the filter
  box that clears it when tapped; there is no list of hashtags to pick from
  (David, 2026-12-22, [`decisions.md`](./decisions.md)). The
  words and tags live in the address with the tab (`?q=` and `?tags=`,
  `artifacts/overhype-me/src/lib/facts-view.ts`), so the tab links keep them, a filtered view can be
  shared, and Back and reload restore it; a tag tapped or cleared is a history
  entry, typing replaces the entry.
- **Load more** on every tab (`hooks/use-fact-pages.ts`): pages by offset and
  total, starting again from page one when the tab or filter changes.
- **Empty states** say why: "Nothing's hot yet…" on an unfiltered Hot Now,
  "No … facts match that filter…" under a filter.
- **Removed** (Issue #1616): Home's For you / Latest / Trending controls and
  "Trending now" label, the random-fact card and `GET /facts/hero` with its
  pool and draw, and the Top Facts page. The random-fact history is part of
  the seen list (below): the browser's `overhype_hero_seen` key and a
  member's `user_fact_preferences.last_seen_as_hero_at`; nothing writes
  either now.
- **Every screen lists facts as hero-size cards** (`components/facts/hero/`;
  Issue #1673 for the phone, Issue #1738 Q1: 1 for desktop and a phone held
  sideways, PR #1750): the fact in the visitor's name, its rank and
  hashtags, its picture, and the action row full width at the foot; the
  next card peeks below. On a phone (below 768px, `artifacts/overhype-me/src/hooks/use-mobile.tsx`)
  a card is about half the screen; on a tablet or desktop the list is one
  centred 680px column. The picture is chosen on the server
  (`GET /api/facts/hero-pictures`, `artifacts/api-server/src/lib/heroPictures.ts`): the
  member's own newest finished, live AI Image of themselves, else the first
  offered gag's approved male example (`offeredExamplePictures`, the rule of
  `availableGags`), else a placeholder (`HeroFactCard.tsx` has three
  layouts). Ordinarily a portrait picture runs down the right in a
  column sized to its shape, filled (`object-cover`) and so cropped once the
  column reaches its 60% cap; a landscape or square one runs whole under the
  fact, centred in a 16:9 or square box, the card about three fifths of the
  screen, letterboxed into the room between the stuck bar and the bottom nav
  (`--hero-room`), never cropped (square joined landscape: David, 2026-12-17,
  #1987). On a short screen every shape sits beside the text, a landscape or
  square one letterboxed.
  The picture links to the fact's page as the text does, but only the text
  link is a Tab stop (PR #1791). Comment panels and drafts live in
  `FactExpansionProvider`, above the page. The compact expand-in-place card
  and desktop's two columns of full cards are gone.
- **The list moves one card per gesture** (`HeroFactList`; the movement
  itself is `oneCardPerGesture.ts`, shared with the four lists named under
  *One fact card everywhere* below). A gesture, not
  a scroll delta, is the unit: a swipe, a trackpad gesture with its inertia
  tail swallowed, an arrow, Page key or space, and each click of a notched
  mouse wheel (Q5: 1, PR #1759; told apart by `wheelDeltaY`, and on Windows
  by a gesture whose `wheelDeltaY` totals about 1.2 times its travel, from
  David's own recorded device, PR #1787). Above the first card and below the
  last, scrolling is free, so pull-to-refresh works at the top, and the idle
  snap never moves the page off its very top (PR #1735). On a tablet or
  desktop a vertical touch beside the column or on the top navigation is
  the list's swipe too (PRs #1757 and #1776). A held mouse or pen button
  holds the idle snap, so dragging the scroll bar is not fought (PR #1756).
  A control Tab or Shift+Tab reaches stays on screen (Issue #2216): the list
  settles on that control's own card, then on the nearest, and only where the
  control shows whole there, until the reader moves the page another way.
  While any fact's comments are open the list hands the page back to the
  wheel, keys and idle snap; a touch swipe is still the list's. Safari's
  wheel reports accelerated travel, so there a spin moves one card. Reduced
  motion places a card instead of gliding it. **A scroll target is read
  from layout, never from a sticky or fixed element's on-screen box**: iOS
  Safari moves those after a programmatic scroll, so a per-frame re-read
  leads the motion and the spring overshoots (PR #1729).
- **A short screen is 500px tall or less** (Q2: 1). `index.css` redefines
  Tailwind's `sm` through `2xl` and `max-sm` with `height > 500px` and adds
  a `short` variant, so a phone held sideways gets the phone layout without
  any component knowing. On short screens the header is one slim row, and
  it and the bottom bar slide away while the list moves down.
- **A phone held sideways is asked to turn upright** (PRs #1766, #1772,
  #1795; `RotateMessage.tsx`, `artifacts/overhype-me/src/hooks/use-sideways-phone.ts`). It is
  recognised from the device's screen, not the window: a touch screen whose
  short side is at most 500px, held landscape, and not an iPad (an iPhone
  asking for the desktop site reads as an iPad and gets no message; Q7: 1).
  The message's way out ("I'm stubborn. I want to view it horizontally!")
  is remembered for the tab's life and shows upright-size cards that scroll
  freely. The welcome screen shows the same message.
- **The phone top bar is one row.** The name row under it is gone on every
  screen (increment 3). Signed out with a name, `NameTag compact` in the top
  bar opens the same name-and-pronouns editor; signed in, the avatar opens
  Profile; with no name, the identity sheet asks. `--mobile-header-h` still
  tracks the header (the search row opens under it).
- **The seen list** (increment 3, Q10: 2; `artifacts/overhype-me/src/lib/seenFacts.ts`,
  `artifacts/api-server/src/lib/factViews.ts`). A fact is seen once at least
  half its text is in the viewport (`hooks/use-record-display.ts`, an
  IntersectionObserver on the text of every fact card and the strip); fetched, mounted below the fold or revealed by reduced motion does
  not count. `SeenRecorder` (mounted in `App.tsx`) points recording at the
  right history once sign-in settles, and again whenever the account's
  `eligibility` changes in place (onboarding and accepting the Terms refresh
  the user without a reload): an **eligible** member's account
  (`GET /fact-views/last-visit` says `recording: true`; displays batched to
  `POST /fact-views`, at most 100 ids, rate-limited, non-public ids dropped,
  `user_fact_preferences.last_displayed_at` set to now), else this browser
  (`overhype_seen_facts`, the newest 1000 ids, and
  `overhype_last_display_at`; the old `overhype_hero_seen` read in once).
  Displays wait in a queue until that is known. What the browser records
  also waits in `overhype_seen_unsent` until a batch carrying it lands on an
  account: it joins the account on every entry into account recording, so
  reading signed out between sign-ins (sessions last seven days) still
  reaches the account, and a failed batch is sent next time. A member's
  displays also date the browser's `overhype_last_display_at` (the time, no
  ids), so a lapsed session does not make a daily member look a week away.
- **The last visit** is the latest recorded display — on the account
  `max(last_displayed_at)`, never the random fact's history; in the browser
  `overhype_last_display_at`. Each session captures it **once, before that
  session records anything** (sessionStorage `overhype_visit:<scope>`), so
  re-displaying a recorded fact can never hide a week's absence.
- **The returning-visitor strip** (`components/facts/ReturningStrip.tsx`;
  Q6, Q8: 1) shows above the list when the visitor has a name, the captured
  last visit is seven or more days old, it has not had its turn this session
  (sessionStorage `overhype_strip_done`, set when it shows), and
  `POST /fact-views/returning-pick` (open to a Terms-deferred member through
  the verified-actor gate's `terms_unaccepted` exceptions; it reads only)
  finds a candidate: the hottest fact Hot
  Now would list (decayed heat, Wilson, id), over the unfiltered hot
  catalogue, not on the account's seen list and not among the ids the browser
  sends — the open tab's first six facts (`FIRST_SCREEN_FACTS`), every fact
  displayed this page load (sent to the account or not), then its own seen
  list, newest first, within 1,000. No candidate, no strip; never a fallback.
  An answer is judged against the list shown when it arrives: a tab or filter
  change asks again and drops the earlier answer without using the session's
  turn; once shown, the strip retires if its fact reaches the first screen,
  and nothing replaces it. Two lines; the text opens the fact, × dismisses.

**Personalization is entirely client-side and never changes which facts
are fetched.** `usePersonName()` (`hooks/use-person-name.ts`) reads/writes
`localStorage` (or seeds the halves the browser lacks from a share link's
`?displayName=&pronouns=` params, `resolveInitialIdentity`); no list request
sends a name or pronouns, and every visitor sees the same facts — Discover
changes only the order, by a seed that carries nothing about them.

**Cold vs. warm.** A signed-out visitor with no name meets the **welcome
screen** on the bare address and the four tabs (Issue #1731; plan
`docs/plans/PLAN_WELCOME_SCREEN_HARDENING.md`), and no page is mounted behind
it: the Facts page loads, asks for its data and picks its tab only once the
visitor leaves. On every ordinary page the same panel asks from a dialog. One
component draws both, `IdentityAsk`
(`artifacts/overhype-me/src/components/welcome/IdentityAsk.tsx`), mounted once
in the shell, so one form and one draft last the whole ask: the picture
arriving or failing, another tab's save and a retried sign-in check lose
nothing typed. It also shows the logo and "Loading…" when the sign-in check
takes over half a second there. The draft's order is the visitor's own answer,
then what the account or browser holds, then what the name suggests
(`identityDraft.ts`). When to ask lives in
`artifacts/overhype-me/src/lib/identity.ts`, read through
`artifacts/overhype-me/src/hooks/use-identity-gate.ts` (#719). A shared Overhype
(`/o/:slug`), a shared AI Image (`/i/:slug`, launch Phase 6, Q14) and a fact
page (`/facts/:id`, Issue #1731) are the content-first landings: the first
landing shows the content before asking. A creator's page (`/@handle`) always
shows first and asks only when the visitor acts there, and Pricing never asks
(walk item W27, Issue #1566).

The page's `h1` is screen-reader only and names the open tab ("G.O.A.T
facts"), so a tab switch's route focus lands on it.

## The Overhype, AI Image and fact pages: main buttons always on screen

[`PLAN_BUTTONS_IN_VIEW.md`](../plans/PLAN_BUTTONS_IN_VIEW.md), Issue #2286.

- **`layout/MainButtons.tsx` is the one place the main buttons sit.** On a
  phone they are fixed above the tab bar. On a larger screen `beside` keeps
  them in their column next to the picture (sticky, under the header; the
  column reaches the page's end, over what follows `main`, so the footer never
  carries them off) and
  `foot` along the foot of the window. They are the same elements in every
  case, in their place in the document, so there is one of each and tab order
  is the reading order. Which buttons they are is still `itemActions`' answer,
  or `FactDetail`'s.
- **What is fixed at the foot publishes its height** as a CSS variable
  (`use-height-var.ts`): the tab bar, the main buttons, the first-visit notice
  and the sign-in-failed notice. `index.css`, *What is fixed at the foot of the
  screen*, adds them up as `--foot-h` and `--foot-notices-h`, and everything
  above (notices, Help, Report a Bug, messages, scroll padding, the footer's
  last line) stands on the sum. No height is written as a constant.
- **`PageMoreBelow` is the page's own sign that there is more**, over all of
  that, gone at the page's end; `Scroller` draws the same for an area that
  scrolls inside a page. One page draws it once.
- **The picture gives way.** The item pages' picture is sized by the window
  less `--item-chrome`, which on a phone includes `--foot-h`. On a larger
  screen, where a long fact would push the buttons out of view,
  `useRoomForButtons.ts` limits the fact and it scrolls.
- **A fact card fits the room its list gives it** (`HeroFactCard`'s `room`):
  the list measures the height between the bars at rest and the card's picture
  gives way first, so its buttons are always on screen. With under 120px left
  for a wide picture it goes beside the fact instead. The Facts page also
  counts the notices, which a first visit opens with, and gives its first card
  less when the returning strip is above it. A fact's own card on a computer
  is given its room by `useRoomForCard.ts`. Free mode (a phone held sideways,
  shown anyway) has no room, so nothing is made to fit.
- **A screen with one button to move it on** (`layout/StaysInView.tsx`: the
  welcome screen, the name window, and the photo crop at sign-up and in
  Profile) keeps that button in its own place while it is on screen there as
  the screen opens, and otherwise in the screen's foot (`ScreenFoot`), the rest
  scrolling behind. It decides from where the button *would* sit, so moving it
  never changes the answer. A drawing's Continue goes to the making page's
  locked foot, and the drawing's frame gives way on a short screen.
- **The notices are read in one place**, `noticesHeight()` in
  `artifacts/overhype-me/src/lib/pageBars.ts`: count both, never the first-visit one alone.

## Search

**Global search is one read, `GET /search`** (`artifacts/api-server/src/routes/search.ts`,
`artifacts/api-server/src/lib/globalSearch.ts`; plan `docs/plans/PLAN_SEARCH_AND_FILTER.md` §4,
increment 4): given `q` and optionally one `type` (`facts`, `creators`,
`tags`, `overhypes`, `ai-images`), it returns per type a page of matches, the
total, and the offset of the next page (`limit` at most 24; any offset, so a type
pages to its end). The nav's suggestions and the results page both call it, so a
suggestion never shows what results would not. It is **public-only for every
caller**, owners and admins included: facts pass `factPublic()`, creators
`publicPageShown()`, Overhypes `publiclyListable`, AI Images `aiImageListable()`
(which adds the fact's `factPublic()` and leaves out an AI Image once a finished
Overhype has been made from it, `used_in_overhype_at`; as `artifacts/api-server/src/lib/creators.ts` does), and tags
are those carried by at least one public fact — a total counts nothing its
rows would not show. Overhypes and AI Images match their fact's words only, never
a saved caption or a subject's name (David, Q8 part 1). Order within a type,
each ending on an id: facts where every word starts a word before a mid-word
match, then Wilson; creators whose handle starts with the first word first,
then by handle; tags by prefix, then public fact count; Overhypes and AI Images
newest first. A query with no words (blank, or only `#`) matches nothing.
Unauthenticated, under the global limiter, `no-store`, `q` at most 100
characters; `phase6.privacyRule.test.ts` covers it per kind, state and
viewer, and its class detector lists `search.ts`.

**The box** (`artifacts/overhype-me/src/components/search/GlobalSearchBox.tsx`) is the nav's on
every page (the phone's search icon opens it, after the identity ask) and the
results page's: a signed-in member's recent searches while empty; from two
characters, suggestions (at most ten rows on desktop and six on a phone,
taken from each type in turn; a leading `#` asks for tags only), each going
to its item, creator page or the tag's filtered Facts list; Enter opens
`/search?q=`. **The results page** (`artifacts/overhype-me/src/pages/Search.tsx`) shows each type
with matches, its total and "See all" (`?type=`, paged with Load more); no
query shows the box, the member's recent searches and a prompt; no match
names the query and links the Facts list.

**One matching rule, plain SQL, not full-text search or pgvector.** Search
and every list filter use `artifacts/api-server/src/lib/textMatch.ts`
(plan `docs/plans/PLAN_SEARCH_AND_FILTER.md` §3): the query is split into
words, a leading `#` on a word is dropped, and an item matches when every
word appears literally (`%` and `_` are plain characters), case-insensitively,
in one of the fields its reader declares. A fact's fields are its words and
its tag names; its words drop the name and pronoun placeholders and keep both
forms of a conjugation pair (`factWords`), so a name never matches and the
pool matches the same for everyone. `pgvector` (`facts.embedding`,
`artifacts/api-server/src/lib/embeddings.ts`) is used **exclusively for AI
duplicate detection at moderation time** — search never touches it.

**Every member list whose items carry words has the same filter** (plan §2,
increment 3): the shared control, its words in the list's own address
(`?q=`, replaced as typed), the predicate in the list's server reader before
paging and before any cap, and on a first page the number that match. The
rule's word splitting lives in `@workspace/api-zod` (`textMatch.ts`:
`queryWords`, `matchesAllWords`), which the server's `queryTerms` reuses, so
the two lists filtered where they are already whole split a query the same
way: the Library's Search History (its twenty entries) and the Profile credit
history (`artifacts/api-server/src/lib/credits/statement.ts`, lines kept by the words the card shows
only after the running balances are computed, so a kept line shows the same
balance after it and the account balance never moves). Per list:
- **Library** (`artifacts/api-server/src/lib/myContent.ts`, `artifacts/api-server/src/lib/myLiked.ts`, `artifacts/api-server/src/lib/mySubmissions.ts`):
  AI Images match their fact's words and the subject's name; Overhypes their saved
  caption, name included, or for an Overhype with none, the fallback caption (fact
  words, and the owner's name where the fact has a name placeholder); Liked is
  its own paged read (`GET /users/me/liked`, in the order the facts were first
  reacted to: a changed reaction keeps its place) over fact words and tags; Submissions match submitted words (placeholders dropped, every
  word counted), hashtags and the owner's comments; Recently deleted filters
  before its 200 cap on the kind label shown ("Photo", "Generated image",
  "Overhype") and each item's words, never a storage path or an id. These are the
  owner's lists, so names match (David, Q8 part 2). An item hidden while a report is
  reviewed shows as a placeholder, so none of its words match; it stays in the
  unfiltered list, and in Recently deleted its kind label still matches.
- **Creator pages** (`artifacts/api-server/src/lib/creators.ts`, `GET /creators/:handle/:kind?q=`):
  a public surface, so Overhypes and AI Images match their fact's words only, never
  the name of whoever they are about (Q8 part 1); facts their words and tags.
  Each list keeps `publiclyListable` / `aiImageListable` / `factPublic`; the filter only narrows.
- **Activity** (`artifacts/api-server/src/routes/activity.ts`): exactly the words each card
  shows, as the one formatter words them (`artifacts/api-server/src/lib/activityFormat.ts`, `activityWords`): its
  label, text, excerpt and details. The retired kinds (a member's own just-done actions)
  are absent from results, totals and the unread count, which stays the whole feed's.

**One fact card everywhere** (David, 2026-12-22; W25). Any screen that lists
facts shows the Facts page's card, `HeroFactCard`: the Facts page through
`HeroFactList` (with its rank numbers), and the Library's Liked
Facts and approved Submissions, search results, a creator's page and "More
facts you'll like" through `components/facts/hero/FactCardList.tsx`: the same
card and picture in one centred column, no rank.
A new list of facts uses `FactCardList`; there is no second card to reach for.

**Four of those lists also move one fact per gesture** (David, 2026-12-23;
Issue #2202): Liked Facts, approved Submissions, a creator's Facts tab and
facts-only search results, each asking for it with `oneAtATime`. Mixed search
results and "More facts you'll like" scroll as their page does. The movement is
the Facts page's own; what differs is what the page declares (`CardPage` in
`oneCardPerGesture.ts`). These lists have **open ends**: a gesture that begins
above the first fact, or outward from the first or last, is the browser's from
start to finish, momentum included; where the page ends before the last fact can
reach the top, the foot of the page is its resting place; and their bars never
slide away. A list mixed with other things never asks for it.

**A tag is a filter on the Facts list, not a search.** A hashtag pill on any
fact card links to the Facts page filtered to that tag (`/?tags={tag}`,
`artifacts/overhype-me/src/lib/facts-view.ts`; the bare address opens its tab and keeps the
query), and an old `/search?q=%23{tag}` address redirects there.

**Search history** (`POST /users/me/search-history`, signed-in members only)
is written only by a submit — Enter in the box, or choosing a recent search
(`useSubmitSearch`, `artifacts/overhype-me/src/hooks/use-search-history.ts`) — never by typing, choosing a suggestion, a list filter, or
loading a results address (which is how the Library's Search History tab
re-runs one). The box and the empty results page read it back as recent
searches; the Library's tab keeps the full list.

## Hashtags

The tags themselves are suggested once, by AI on the submit form, where the
submitter reviews them, and are edited by hand at moderation; enrichment
makes none (David, 2026-11-24) — see the glossary's
[Hashtags](./glossary.md#hashtags) entry.

One live browsing surface: `GET /facts?hashtag=X` (exact match; several
comma-separated tags must all be carried) feeds every fact card's hashtag
pill and a search made only of hashtags. The Facts page's hashtag rail, its
"# Tags" button and the `GET /hashtags` listing behind them were removed on
David's word of 2026-12-22 (walk item W8, Issue #1566).

There is no standalone hashtag page. `pages/Hashtags.tsx`, a listing and
per-tag view whose `/hashtags` route only redirected to Home, was deleted in
launch Phase 4, removal 7 with its redirect, so `/hashtags` is now the
not-found page (ledger [`docs/retired/README.md`](../retired/README.md); tag `pre-cut/dead-surfaces`).

## Leaderboard

Retired as a page (Issue #1616): the all-time ranking is the Facts page's
G.O.A.T tab (above), and `/top-facts` and `/hall-of-fame` open it. **Facts
only, never people** — there is no user or activity leaderboard anywhere.
**All time only**: there is no "this week" ranking; what is hot now is Hot
Now, by heat.

## Profiles and Library — the self-view split

**The one public per-person page is the creator page, `/@handle`**
(`pages/CreatorPage.tsx`, `api-server/src/lib/creators.ts`; launch Phase 6,
increment 5): a header (name, chosen pronouns, member since, counts,
reactions received) and lists of that person's **public** Overhypes, AI Images
and approved facts. Nothing private appears there, and there is no
`/u/:id` route. A public Overhype's permalink is also viewable by anyone who
has it. What exists only for the owner is the **whole** collection,
private items included, via `/library`.

`/profile` (`Profile.tsx`) is the **private account-settings surface**,
hard-gated to the signed-in owner (`Profile.tsx:748-754`) — identity,
sign-in methods/password, Stripe checkout confirmation, the subscription
panel. It is not a "what this user made" surface.

**"What's visible" — submitted facts, Overhypes, activity — lives on a
separate page, `/library`** (`Library.tsx`), also hard-gated to the
signed-in owner. Tabs, in order: My Overhypes (the default, opened by
`/library` with no `?tab=`; `?tab=overhypes`), My AI Images (`?tab=ai-images`), My
Photos (`?tab=photos`), Liked Facts,
Submissions, Search History, Recently Deleted (David, 2026-12-01). The
Activity feed (`/activity`) is not a Library tab: it is the fourth link in
the top navigation (`PrimaryNav.tsx`), right after Library (David, 2026-12-02). **This is entirely self-view; another person's public work is on their
creator page.**

The open tab is in the address (`?tab=`). **Submissions** is
`components/library/SubmissionsPanel.tsx`: tabs by type (Facts, Comments),
then by status (Under Review, Approved & Live, Declined, and No longer live
only when it has items), with the shared filter, sort and paging, all in the address.
Each submission has exactly one status, classified on the server by
`api-server/src/lib/mySubmissions.ts` and read through
`GET /users/me/submissions` and `/users/me/submissions/counts`; counts, search
and pages use the same predicates. A fact submission is an approved fact
(whatever reviews sit behind it) or a pending or rejected review, never both.
A pending review's reason and note are a moderator's draft and are never
returned (plan `PLAN_LIBRARY_SUBMISSIONS.md`).

**`Profile.tsx` has no tabs.** The tab UI moved to `Library.tsx`; the
dead tab state, the Images, AI-images and Overhypes queries it left behind and
the never-shown Overhypes count were deleted in launch Phase 4, removal 7
(ledger [`docs/retired/README.md`](../retired/README.md)).

**Private-Overhype visibility keeps a private item off the creator page**
(its lists use the same public-listing rule below) — it gates `/library`'s "My
Overhypes" tab implicitly (a user only ever sees their own), and it's enforced
via one rule for Overhypes and AI Images alike, `artifacts/api-server/src/lib/overhypeVisibility.ts`
(launch Phase 6, increment 1): `itemAccess()` decides per item (viewable,
private, removed, not found) from its audience (`canViewOverhype()`: public, or
owner, or admin), its liveness and, for an Overhype, its moderation `status`
(anything but `live` is not found to everyone, admins included, so a viewable public answer is the same for every viewer and safe to cache by address); `itemByteAccess()` is its form for the image and file paths (a removed item to its owner alone, uncached); `publiclyListable()` is the same
rule as the WHERE clause every public listing uses. Every Overhype-resolving
surface goes through it: the Overhype detail JSON, the rendered image, the file
read straight from `/storage/objects` (a private or held Overhype's legacy file
included, whatever ACL it was written with), the OG shell,
share-copy/share-intents, the heart toggle `POST /memes/:id/heart` (#375,
PR #1143), and the fact's public Overhype listing. The suite
`__tests__/phase6.privacyRule.test.ts` proves it on each, by kind, audience,
state and viewer, and fails when a new route file reads Overhypes or AI Images
without being added to it. The Overhype detail JSON is the one surface
that tells a non-viewer anything: a live private Overhype answers 403
`{ private: true }`, and the Overhype page shows "This Overhype is private", with
a Sign in button for a signed-out visitor in case the Overhype is theirs
(#591; David, 2026-11-21). Every other surface still answers a non-viewer
as if the Overhype did not exist.

## OG cards

Two-part system: a Cloudflare Worker for bot routing, an Express shell
route for the actual HTML.

- **Worker** (`cloudflare/og-router/src/index.ts`) — for
  `GET/HEAD /o/:slug` and `/i/:slug`, checks the UA (`isbot` package);
  non-bots pass through untouched to the SPA. Bot UAs get the shell from
  `/api/og/o/:slug` or `/api/og/i/:slug` on the same origin, served through
  the edge cache and marked `Vary: User-Agent`. Overhype images, AI Images' pictures
  and OG shells lose Google's `GAESA` cookie and are kept at the edge for
  five minutes when the origin declares them public (Issue #596;
  `cloudflare/og-router/README.md`, *The edge cache*).
- **Shell route** `GET /og/o/:slug` (`og.ts:130-265`) emits `og:*`/
  `twitter:*` meta tags plus a `<meta http-equiv="refresh">` redirect to
  `/o/:slug` for a human who lands there directly.

**The OG image is the Overhype's own rendered image, not a separate
asset** — `overhype.imageUrl` is literally `/overhypes/${slug}/image`, the same
URL the SPA uses to display it (`app.ts:85-89`'s own comment: "the actual
og:image").

**Privacy is enforced before any OG content is built** —
`itemAccess(overhype, req)` answers a non-viewer before the removed branch
specifically so a private Overhype's existence can't be inferred from
404-vs-410, and the private-Overhype fallback is `Cache-Control: no-store` so
Cloudflare never publicly caches a should-be-private card. An owner or admin
who can view a private Overhype gets its rich card, also `no-store`, never
declared public. A soft-deleted
Overhype returns `410` with a generic card leaking none of the removed
content.

**AI Images too (plan `docs/plans/PLAN_PHASE7_OVERHYPES.md` §2).** The worker
sends crawlers of `/i/:slug` to `GET /api/og/o/:slug` (`cloudflare/og-router/src/ogShellPath.ts`),
which gives a rich card only to a **public, live** AI Image and the generic
not-found card, `no-store`, to everything else, the same whether private,
deleted or missing. Its image is `/api/ai-images/:slug/image`, cookie-stripped
and edge-cached by the worker like an Overhype's. Worker changes take effect at
the next production publish and the Cloudflare production workflow (David's approval), in that
order.

**Scope is Overhype and AI Image permalinks only.** Neither the worker nor the shell route
handles `/facts/:id`, `/search`, or the
homepage — `index.html` has zero `og:*`/`twitter:*` tags of any kind, so
sharing any URL but an Overhype's or an AI Image's produces no rich preview at all, not even a
generic sitewide fallback.

## Merch

There is none. The Zazzle affiliate flow (the `/wear` page, the export and
redirect routes, click logging, the admin Affiliate screen and the
`zazzle_*` settings) was deleted in launch Phase 4, removal 4 (ledger:
[`docs/retired/README.md`](../retired/README.md); the flow as it stood is at
the tag `pre-cut/merch`). The `affiliate_clicks` table and its two enums,
left with no writer, went in removal 11 (migration 0110; same ledger).

## Sharing mechanics — two live surfaces (a third was deleted)

1. **Fact-level `ShareModal`** — captures the recipient's name/pronouns
   first, then builds a share URL that rewrites the personalization query
   params for whoever opens it (`buildShareUrl`,
   `${origin}${path}?displayName=...&pronouns=...`). What it then
   offers is `shareChoices.ts`'s answer, below.

   **The email invite rebuilds its link on the site's own address** (#374,
   fixed 2026-11-21). `POST /share/invite` (`routes/share.ts`,
   `canonicalShareUrl`) accepts a `shareUrl` whose path is the home page or
   `/facts/<id>`, and sends `getSiteBaseUrl()` + that path +
   `?displayName=<the validated recipient name>&pronouns=<as sent, capped>`.
   The client's host, other query parameters and fragment never reach the
   email, so it cannot carry someone else's link; any other path is refused
   with "shareUrl host/path not allowed". (Until then the allowlist named a
   placeholder `example.com` host and a `/share/` path no page has, so every
   real invite was refused.)

   Every share action also fires `POST /facts/:id/share` to bump
   `factsTable.shareCount` (rate-limited).

2. **`OverhypeShareModal`, for an Overhype or an AI Image** (from its page and from
   its owner's tiles), separate by design: the item is the same for everyone,
   so nobody is named. Both dialogs draw the one set of choices,
   `components/share/ShareOptions.tsx`, and `shareChoices.ts` alone decides
   which and in what order, from the device and the browser
   ([`PLAN_SHARING.md`](../plans/PLAN_SHARING.md)).
   - **On a phone or tablet with a share sheet**, an Overhype or an AI Image offers
     Send the link and Share the picture, each opening the phone's sheet, then
     Copy link and email; a fact offers the same without the picture. No
     network buttons.
   - **Everywhere else** the list is Copy link, the five networks, email,
     Download for an Overhype or an AI Image, and last, where the browser has a
     sheet, More options. An iPhone browser with no sheet gets no Facebook
     button: it opens an empty post there.
   - **Download in Share is for anyone who may share the item**, signed out
     included, and saves the larger file once there is one. The item pages'
     own Download stays the maker's.
   - **Share the picture** hands over the picture its page serves (`/image`:
     never the maxed file, a small copy or the unmarked original), alone, with
     no link or words. It is fetched while the window is open
     (`usePictureFile.ts`), because a browser opens its sheet only during the
     tap. Where the sheet takes no files, or refuses this one, Download is
     offered.
   - **A private item is never shared.** Its tiles offer no Share, and the
     window asks the server about the item each time it opens
     (`useShareable.ts`): nothing leaves before the answer, and a private item
     closes it. A change of who can see an item goes through
     `artifacts/overhype-me/src/lib/relistItem.ts`, which refreshes every view of it. The server still
     answers an owner who asks to share their own private link
     (`phase6.privacyRule.test.ts`).
   - The words come from `GET /share-copy/…`, fetched when the window opens.
     **`POST /share-intents` records a share only once it is handed off**: a
     sheet that was dismissed, refused or never answered records nothing, and
     a download is not a share. A shared picture is recorded as `web_share`.
     Which app took it can't be known.

3. **`PostCreateShareScreen`** — deleted in launch Phase 4 with the legacy
   Overhype studio, its only mounter
   ([`decisions.md`](./decisions.md#2026-10-22--the-legacy-meme-studio-is-deleted-the-user-generate-route-survives-photo-only-until-pulid-goes)). The
   wizard sends a saved Overhype to its permalink, where `OverhypeShareModal` is the
   share surface.

**Tracking summary:** `factsTable.shareCount` and `shareIntentsTable` record
the hand-off. Openings are counted apart: every link handed out carries the
share marker (`artifacts/overhype-me/src/lib/shareMarker.ts`), and a page loaded from one reports it once
per browser session, which adds to a daily total and names nobody. No one share
is tied to its openings. A shared picture carries no link, so nothing follows it.

## Member help (launch Phase 13, increment 5)

Help written for members, from `docs/manual/help/` (one page per member
surface; rules in `docs/manual/README.md`, *Help for members lives beside the
chapters*), built by `generate:help`'s second output into
`artifacts/overhype-me/src/generated/memberHelp/` and gated by the same
`check:help-content`.

- **The control:** `components/help/MemberHelpControl.tsx`, mounted once in
  `App.tsx`, so every non-admin route has it; `memberHelpMap.ts` maps each
  route to its page (string literals only; `memberHelpMap.test.ts` holds it to
  the router). It opens `MemberHelpPanel.tsx`, loaded on first open.
- **Public pages:** `/help` and `/help/<page>` (`pages/HelpPage.tsx`),
  exempt from the set-up redirects (`artifacts/overhype-me/src/lib/setup-redirect.ts`) and the name
  sheet (`artifacts/overhype-me/src/lib/identity.ts`), so a signed-out or suspended visitor can read
  them and a support reply can link to one.
- **Tips:** `<HelpTip passage="page#section">` beside a confusing control
  shows that section's opening paragraph. Generation scans the app for tips
  and fails on a passage that does not exist; ordinary pages import only
  `generated/memberHelp/tipIds.ts` (no text), and a tip's words load on open.
  The boundary is asserted in `components/admin/helpBundleBoundary.test.ts`.
- **"Still stuck? Contact us"** ends every page, opening `/support` with the
  page's category; `pages/Support.tsx` follows a category change while open,
  keeping a draft. The categories live in `artifacts/overhype-me/src/lib/supportCategories.ts`.

## Files to inspect before public-site/sharing work

- `artifacts/overhype-me/src/pages/Home.tsx` (the Facts page), `Search.tsx`,
  `Profile.tsx`, `Library.tsx`; `hooks/use-fact-pages.ts`.
- `artifacts/overhype-me/src/components/ShareModal.tsx`,
  `components/share/OverhypeShareModal.tsx`.
- `artifacts/api-server/src/routes/facts.ts` (the list and its tabs, the
  opening tab, share count), `artifacts/api-server/src/lib/factTabs.ts`, `hashtags.ts`, `og.ts`, `share.ts`,
  `shareCopy.ts`, `shareIntents.ts`.
- `artifacts/api-server/src/lib/overhypeVisibility.ts` (`canViewOverhype`, the
  one shared gate behind OG/share/library-overhypes).
- `cloudflare/og-router/src/index.ts` — bot routing, header handling.
- `App.tsx` — the redirect routes (the old Top Facts addresses and the admin
  redirects) worth checking before assuming a page is live.
- Tests: `__tests__/routes.facts.test.ts`,
  `routes.facts.tabs.test.ts`, `phase6.feedPaging.test.ts`, `routes.hashtags.test.ts`,
  `phase5.og.routes.test.ts`, `overhypes.privacy-cache.test.ts`,
  `routes.shareCopy.test.ts`, `routes.shareIntents.test.ts`,
  `routes.share.test.ts`.
- For what enrichment produces (classification):
  [`taxonomy-and-enrichment.md`](./taxonomy-and-enrichment.md).
