# Public Site and Sharing

> The surfaces where the core loop closes: home, search, hashtags,
> leaderboard, the profile/library split, OG cards, and sharing
> mechanics. Primary code: `artifacts/overhype-me/src/pages/Home.tsx`,
> `Search.tsx`, `TopFacts.tsx`, `Profile.tsx`, `Library.tsx`;
> `artifacts/api-server/src/routes/facts.ts`, `hashtags.ts`, `og.ts`,
> `share.ts`, `shareCopy.ts`, `shareIntents.ts`; `cloudflare/og-router`.

## Home

Two independent surfaces, not a personalization-driven feed:

- **Hero billboard** (`Home.tsx:79-139`, `useHeroFact()`,
  `hooks/use-hero-fact.ts:63-113` → `GET /facts/hero`,
  `facts.ts:117-207`). Takes the top-50 facts by `wilsonScore`
  (`POOL_SIZE = 50`) and does a **weighted-random pick**,
  probability-proportional to `wilsonScore` with an epsilon floor
  (`facts.ts:179-190`) — not a plain top-1. "Next Random Fact"
  (`Home.tsx:115-123`) re-rolls, excluding the fact just shown.
- **Fact feed grid** (`Home.tsx:672-734`) — `useListFacts()` with a fixed
  `{sort:"newest", limit:20}` (or `sort:"top"` / hashtag-filtered per
  `filterMode`, `Home.tsx:508-514`).

**Personalization is entirely client-side and never changes which facts
are fetched.** `usePersonName()` (`hooks/use-person-name.ts`) reads/writes
`localStorage` (or seeds the halves the browser lacks from a share link's
`?displayName=&pronouns=` params, `resolveInitialIdentity`) — neither `useListFacts` nor `useHeroFact` ever
sends name/pronouns to the server; only the rendered text substitutes
tokens per-visitor. **The feed pool is identical for everyone, but the
hero pool is not** — `GET /facts/hero` (`facts.ts:117-207`) accepts a
client-tracked `exclude` list of recently-shown ids, and for an
authenticated caller additionally excludes every fact already recorded as
shown-as-hero to that user (`userFactPreferencesTable`, `facts.ts:127-139`)
— so two visitors (or the same visitor across sessions) can draw from
different-sized hero pools, even though the ranking/weighting logic
itself is identical.

**Cold vs. warm.** Cold = no name yet (`isCold = !name` in `Home.tsx`) —
shows a static placeholder teaser with a demo name instead of the real
hero result. **The `/facts/hero` request still fires while cold** —
`useHeroFact()` is called unconditionally, regardless of `isCold`; the
cold UI only hides the response behind the teaser, it doesn't suppress
the request. Home has no capture of its own: the identity sheet
(`WelcomeModal`, mounted once at route level) asks for the name and
pronouns on every ordinary page, and its decision of when to ask lives in
`artifacts/overhype-me/src/lib/identity.ts`, read through `artifacts/overhype-me/src/hooks/use-identity-gate.ts` (#719). A shared meme (`/m/:slug`) and, since launch Phase 6 (Q14), a shared
Overhype (`/o/:slug`) are the two content-first landings: their first
landing shows the picture before asking; a fact page asks on arrival.

**No pagination or infinite scroll on the fact-discovery surfaces
(Home, Search).** `useListFacts` is called once with a fixed `limit` — no
offset increment, "load more," or scroll observer in `Home.tsx` or
`Search.tsx` (confirmed by grep). The API supports `offset`
(`ListFactsQueryParams`, `lib/api-zod/src/generated/api.ts:97-112`);
neither page drives it. **This is not true site-wide** — the private
Activity Feed (`ActivityFeed.tsx`) has its own real page-based pagination
(`page` state, `GET /activity-feed?page=...`, prev/next controls,
`ActivityFeed.tsx:142-147,235-246`), outside this chapter's scope.

A sticky hashtag rail and a "Trending Topics" strip (`Home.tsx:26-72,
713-733`) both call `GET /hashtags` — see below.

## Search

Frontend `Search.tsx` → `GET /facts` (`facts.ts:68-106`).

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

**A tag is a filter on the Facts list, not a search.** A hashtag pill on any
`FactCard` links to the Facts page filtered to that tag (`/?tags={tag}`,
`artifacts/overhype-me/src/lib/facts-view.ts`), and an old `/search?q=%23{tag}` address
redirects there. The Facts page keeps its whole view in its address —
`view=trending`, `tags=a,b` and the filter words `q` — so a filtered view can
be shared, and its filter (`components/ui/ListFilter.tsx`) narrows the list on
the server before paging.

**No relevance ranking** — `Search.tsx:28` hardcodes `sort:"newest"`,
always `desc(factsTable.createdAt)`. A `sort:"trending"` option exists
server-side (`desc(factsTable.commentCount)`, `facts.ts:103`) but no
frontend page ever requests it.

**Search history** (authenticated users only, silent no-op for anonymous,
`users.ts:410-423`) is recorded on debounced queries `POST
/users/me/search-history` but **not read back into `Search.tsx`** — it
surfaces only on `Library.tsx`'s own "Search History" tab, a separate flow
entirely.

## Hashtags

The tags themselves are suggested once, by AI on the submit form, where the
submitter reviews them, and are edited by hand at moderation; enrichment
makes none (David, 2026-11-24) — see the glossary's
[Hashtags](./glossary.md#hashtags) entry.

Two live browsing surfaces: `GET /hashtags` (`hashtags.ts:9-20`, ordered
`desc(hashtagsTable.factCount)`, optional `?search=` via `ilike`) feeds
Home's rail/trending strip, and `GET /facts?hashtag=X` (exact match,
`facts.ts:87-93`) feeds both those selections and every `FactCard`
hashtag pill.

There is no standalone hashtag page. `pages/Hashtags.tsx`, a listing and
per-tag view whose `/hashtags` route only redirected to Home, was deleted in
launch Phase 4, removal 7 with its redirect, so `/hashtags` is now the
not-found page (ledger [`docs/retired/README.md`](../retired/README.md); tag `pre-cut/dead-surfaces`).

## Leaderboard

Route `/top-facts` → `TopFacts.tsx` (`/hall-of-fame` is a legacy alias
redirecting to the same page, `App.tsx:397`, `HallOfFameRedirect`).

**Ranks facts only, by `wilsonScore`** — `useListFacts({sort:"top",
limit:20})` → `desc(factsTable.wilsonScore)`. **There is no user/activity
leaderboard anywhere in the codebase** (repo-wide grep for "leaderboard"
turns up only this page and an unrelated ad-slot name,
`components/layout/Layout.tsx:95`).

**All time only.** The page had time-window pills (This week / This month /
All time) that never reached the query, and three static hashtag pills with
no handler; both went in launch Phase 4
([`docs/retired/README.md`](../retired/README.md)), and the #1 card reads
"#1 All time".

No dedicated test asserts `GET /facts?sort=top` orders by `wilsonScore` —
the query is only exercised indirectly via unrelated related-facts tests.

## Profiles and Library — the self-view split

**There is no public-facing profile page.** No `/u/:id` or similar route
exists anywhere. This is not the same as "no one can see another user's
memes" — `GET /facts/:factId/memes?visibility=community` returns every
public meme for a fact to anyone, and a public meme's permalink is
viewable by anyone who has it. What doesn't exist is a **per-user
aggregated view** — nowhere can you see "everything user X has made,"
public or not, the way you can see your own via `/library`.

`/profile` (`Profile.tsx`) is the **private account-settings surface**,
hard-gated to the signed-in owner (`Profile.tsx:748-754`) — identity,
sign-in methods/password, Stripe checkout confirmation, the subscription
panel. It is not a "what this user made" surface.

**"What's visible" — submitted facts, memes, activity — lives on a
separate page, `/library`** (`Library.tsx`), also hard-gated to the
signed-in owner. Tabs, in order: My Overhypes (the default, opened by
`/library` with no `?tab=`), My Memes, My
Photos (`?tab=photos`; the old `?tab=images` still opens it), Liked Facts,
Submissions, Search History, Recently Deleted (David, 2026-12-01). The
Activity feed (`/activity`) is not a Library tab: it is the fourth link in
the top navigation (`PrimaryNav.tsx`), right after Library (David, 2026-12-02). **This is entirely self-view — there is no equivalent for
viewing another user's submissions or memes.**

The open tab is in the address (`?tab=`). **Submissions** is
`components/library/SubmissionsPanel.tsx`: tabs by type (Facts, Comments),
then by status (Under Review, Approved & Live, Declined, and No longer live
only when it has items), with search, sort and paging, all in the address.
Each submission has exactly one status, classified on the server by
`api-server/src/lib/mySubmissions.ts` and read through
`GET /users/me/submissions` and `/users/me/submissions/counts`; counts, search
and pages use the same predicates. A fact submission is an approved fact
(whatever reviews sit behind it) or a pending or rejected review, never both.
A pending review's reason and note are a moderator's draft and are never
returned (plan `PLAN_LIBRARY_SUBMISSIONS.md`).

**`Profile.tsx` has no tabs.** The tab UI moved to `Library.tsx`; the
dead tab state, the Images, AI-images and Memes queries it left behind and
the never-shown Memes count were deleted in launch Phase 4, removal 7
(ledger [`docs/retired/README.md`](../retired/README.md)).

**Private-meme visibility doesn't affect any profile display** (there's
no public profile for it to leak through) — it gates `/library`'s "My
Memes" tab implicitly (a user only ever sees their own), and it's enforced
via one rule for memes and Overhypes alike, `artifacts/api-server/src/lib/memeVisibility.ts`
(launch Phase 6, increment 1): `itemAccess()` decides per item (viewable,
private, removed, not found) from its audience (`canViewMeme()`: public, or
owner, or admin), its liveness and, for a meme, its moderation `status`
(anything but `live` is not found to everyone, admins included, so a viewable public answer is the same for every viewer and safe to cache by address); `itemByteAccess()` is its form for the image and file paths (a removed item to its owner alone, uncached); `publiclyListable()` is the same
rule as the WHERE clause every public listing uses. Every meme-resolving
surface goes through it: the meme detail JSON, the rendered image, the file
read straight from `/storage/objects` (a private or held meme's legacy file
included, whatever ACL it was written with), the OG shell,
share-copy/share-intents, the heart toggle `POST /memes/:id/heart` (#375,
PR #1143), and the fact's public meme listing. The suite
`__tests__/phase6.privacyRule.test.ts` proves it on each, by kind, audience,
state and viewer, and fails when a new route file reads memes or Overhypes
without being added to it. The meme detail JSON is the one surface
that tells a non-viewer anything: a live private meme answers 403
`{ private: true }`, and the meme page shows "This meme is private", with
a Sign in button for a signed-out visitor in case the meme is theirs
(#591; David, 2026-11-21). Every other surface still answers a non-viewer
as if the meme did not exist.

## OG cards

Two-part system: a Cloudflare Worker for bot routing, an Express shell
route for the actual HTML.

- **Worker** (`cloudflare/og-router/src/index.ts`) — for
  `GET/HEAD /m/:slug` and `/o/:slug`, checks the UA (`isbot` package);
  non-bots pass through untouched to the SPA. Bot UAs get the shell from
  `/api/og/m/:slug` or `/api/og/o/:slug` on the same origin, served through
  the edge cache and marked `Vary: User-Agent`. Meme images, Overhype images
  and OG shells lose Google's `GAESA` cookie and are kept at the edge for
  five minutes when the origin declares them public (Issue #596;
  `cloudflare/og-router/README.md`, *The edge cache*).
- **Shell route** `GET /og/m/:slug` (`og.ts:130-265`) emits `og:*`/
  `twitter:*` meta tags plus a `<meta http-equiv="refresh">` redirect to
  `/m/:slug` for a human who lands there directly.

**The OG image is the meme's own rendered image, not a separate
asset** — `meme.imageUrl` is literally `/memes/${slug}/image`, the same
URL the SPA uses to display it (`app.ts:85-89`'s own comment: "the actual
og:image").

**Privacy is enforced before any OG content is built** —
`itemAccess(meme, req)` answers a non-viewer before the removed branch
specifically so a private meme's existence can't be inferred from
404-vs-410, and the private-meme fallback is `Cache-Control: no-store` so
Cloudflare never publicly caches a should-be-private card. An owner or admin
who can view a private meme gets its rich card, also `no-store`, never
declared public. A soft-deleted
meme returns `410` with a generic card leaking none of the removed
content.

**Overhypes too (plan `docs/plans/PLAN_PHASE7_OVERHYPES.md` §2).** The worker
sends crawlers of `/o/:slug` to `GET /api/og/o/:slug` (`cloudflare/og-router/src/ogShellPath.ts`),
which gives a rich card only to a **public, live** Overhype and the generic
not-found card, `no-store`, to everything else, the same whether private,
deleted or missing. Its image is `/api/overhypes/:slug/image`, cookie-stripped
and edge-cached by the worker like a meme's. Worker changes take effect at
the next production publish and `pnpm worker:deploy` (David's), in that
order.

**Scope is meme and Overhype permalinks only.** Neither the worker nor the shell route
handles `/facts/:id`, `/search`, or the
homepage — `index.html` has zero `og:*`/`twitter:*` tags of any kind, so
sharing any non-meme URL produces no rich preview at all, not even a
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
   `${origin}${path}?displayName=...&pronouns=...`). Offers copy-link,
   social popups, and "Send via Email."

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

2. **Meme-level `MemeShareModal`** — architecturally separate by design
   (a meme is a fixed, already-rendered artifact; no name-swap needed).
   Uses native `navigator.share()` when supported, else a platform popup
   or `mailto:`. Copy/URLs are fetched server-side per-platform from
   `GET /share-copy/:memeId/:platform` (auth-required, rate-limited,
   template variables sourced from `admin_config`, Twitter-specific
   character-budget truncation). **`POST /share-intents` logs a
   successful share action, not every button click** — the Web Share
   button only logs after `navigator.share()` resolves (dismissing the OS
   sheet, an `AbortError`, logs nothing, `MemeShareModal.tsx:97-100`), and
   Copy Link only logs after the clipboard write actually succeeds
   (`MemeShareModal.tsx:120-139`). Even a logged "share," though, is still
   only the local action (share sheet opened / link copied) — which app
   the OS share sheet was ultimately used with is unobservable, per the
   route's own doc comment.

3. **`PostCreateShareScreen`** — deleted in launch Phase 4 with the legacy
   meme studio, its only mounter
   ([`decisions.md`](./decisions.md#2026-10-22--the-legacy-meme-studio-is-deleted-the-user-generate-route-survives-photo-only-until-pulid-goes)). The
   wizard sends a saved meme to its permalink, where `MemeShareModal` is the
   share surface.

**Tracking summary:** `factsTable.shareCount` and `shareIntentsTable` each
log a different local action (a fact share, a successful meme-share
action) — neither of them, and nothing
else on the site, tracks a share all the way to "someone actually opened
the link."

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

- `artifacts/overhype-me/src/pages/Home.tsx`, `Search.tsx`,
  `TopFacts.tsx`, `Profile.tsx`, `Library.tsx`.
- `artifacts/overhype-me/src/components/ShareModal.tsx`,
  `components/share/MemeShareModal.tsx`.
- `artifacts/api-server/src/routes/facts.ts` (hero, list/search, share
  count), `hashtags.ts`, `og.ts`, `share.ts`,
  `shareCopy.ts`, `shareIntents.ts`.
- `artifacts/api-server/src/lib/memeVisibility.ts` (`canViewMeme`, the
  one shared gate behind OG/share/library-memes).
- `cloudflare/og-router/src/index.ts` — bot routing, header handling.
- `App.tsx` — the redirect routes (`HallOfFameRedirect` and the admin
  redirects) worth checking before assuming a page is live.
- Tests: `__tests__/routes.facts.test.ts`,
  `routes.facts.hero.test.ts`, `routes.hashtags.test.ts`,
  `phase5.og.routes.test.ts`, `memes.privacy-cache.test.ts`,
  `routes.shareCopy.test.ts`, `routes.shareIntents.test.ts`,
  `routes.share.test.ts`.
- For what enrichment produces (classification):
  [`taxonomy-and-enrichment.md`](./taxonomy-and-enrichment.md).
