# Plan: Search and filter (Issue #1609)

## Summary for David

1. **Problem.** The search box in the top nav finds only facts, its recent searches can't be reached, and narrowing a list means leaving it for a separate search screen. Search and filter are one muddled thing.
2. **What you get.**
   - **Search** in the top nav, on every page, finds anything public on the site: facts, creators, tags, public memes and public Overhypes. A short list of suggestions appears as you type; Enter opens a results page grouped by type, each group with a way to see all of its matches. Clicking into the empty box shows your recent searches.
   - **Filter** on every list whose items carry words: Facts, Top Facts, the Library's Overhypes, Memes, Liked, Submitted, History and Deleted tabs, creator pages, Activity, and your credit history on Profile. The list narrows as you type, stays in its own order, and you never leave the page. Every word you type must appear in an item, in any order. It looks different from search (its own icon, the word "Filter", a placeholder naming the list) and is never saved to your search history.
   - **Top Facts** pages through the whole ranking, and a fact keeps its true all-time rank when the list is filtered.
   - **A tag** anywhere opens the Facts list filtered to that tag. The Facts page's view (For you, Trending, tags, filter words) lives in its address, so a filtered view can be shared.
   - **Search history** saves a search only when you submit it.
3. **What it leaves out.** Comments in search; a filter on My Photos, the fact page's short lists and admin lists; typo-tolerant matching and a search index (next, when the catalogue grows); any new vendor.
4. **Questions for David.**
   - **Q8. Should the name of the person a meme or Overhype is about be matched?** A meme's saved words and an Overhype's page both carry the friend's name. **Recommendation, in two parts.** (1) **Public places never match it**: search and creator pages match the fact's words only, so nobody can type a real person's name and find public memes or Overhypes about people with that name; the friend never chose to be searchable. (2) **Your own Library does match it**, on both your memes and your Overhypes, since those are yours. Astra agrees with both parts. The cost of part 1: public matching uses the fact's wording, so where a meme's saved caption differs from its fact's current wording, the meme can match words its image does not show, or miss words it does. Fact wording is locked after approval, so this is rare.
5. **How you'll check it.** In the dev app: search a word and see grouped results across types; search a creator's handle and a tag; open the empty search box and see recent searches; type in the filter on each list and watch it narrow in place, including a match that sits beyond the first page; tap a tag on a fact and land on the filtered Facts list; filter Top Facts and see true ranks; confirm a private meme of yours never appears in search.
6. **Costs and risks that are yours.** The caption mismatch in Q8, if you take the recommendation. Otherwise none: no paid runs, no stored-data change, nothing irreversible. It ships as four increments that merge separately; members see all of it in one publish, on your go-ahead, which keeps your Q2 choice that every list gets the filter at once.

## Problem

`/search` is reached from the nav box, a `#tag` on a fact card and the Library's recent queries, always with a query; its empty state, the only place PR #1577's recent searches show, is unreachable. The nav box says "Search facts, hashtags…" and searches fact text only: creators, memes and Overhypes cannot be found. The Facts tab narrows the same fact pool through different controls on a different page. Typing records a history row at every half-second pause, so fragments are saved.

## Direction

David, UAT of PR #1577, 2026-12-05: "How would someone ever get to this screen? We really need to rethink how searching works such that there's a filter on the Facts page that is distinct from a global search which we have in the top nav."

David, 2026-12-05: "The whole purpose of a search box is to find any content across the site. A filter box should easily filter any given list by the keyword that is being typed."

This plan makes that separation true across the member product.

## Product Intent

- **Global search**, in the top nav on every page, finds any public content: facts, creators, tags, public memes, public Overhypes (Q1). Suggestions while typing, a results page grouped by type, the member's recent searches while the box is empty.
- **A filter** narrows the list in view, in place, as the member types; it keeps the list's order and is not recorded in history. One shared control on every member list whose items carry words (Q2, Q4).
- **Top Facts pages through the whole ranking** (Q5).
- **A tag opens the Facts list filtered to that tag.**
- **History records only a submitted search.**
- The two controls are visibly different.

## Must Not Change

- What is private stays private on every surface: a private meme or Overhype answers anyone but its owner and admins as if it did not exist.
- The fact pool is identical for everyone.
- Wilson is the all-time ranking (Top Facts).
- A verified email gates every authenticated action; search history belongs to signed-in members only.
- The identity flow: opening search in place asks a visitor without a complete identity first, as today.
- No new vendors.
- The child-safety boundary, blind moderation, the legal-safety rules: nothing unapproved, restricted or taken down becomes findable.
- PR #1577's Load more: every mode pages to the end; a failed page keeps what was loaded; a changed filter starts from its first page.

## Settled Decisions

- Q1: search covers facts, creators, tags, public memes, public Overhypes.
- Q2: the filter ships on every list at once. Kept by merging increments separately and publishing once.
- Q3: comments are not searchable. The Library's Submitted tab keeps its existing search over the owner's own submitted comments; that is an owner list, not global search.
- Q4: every member list whose items carry words. Out: My Photos, the fact page's short lists, admin lists. **In, by this decision: the credit history on Profile** (`CreditsCard.tsx`, ten entries then Show more through older ones). Q7, which asked whether to leave it out, is withdrawn: its premise that the list is a few lines was wrong (round 1), and Q4 covers it.
- Q5: Top Facts pages through the whole ranking.
- A fact's words are matched; the name placeholder is not.
- **Preflight, increment test.** The plan makes one bounded thing true (search and filter are separate, each complete over its domain) in four increments that each merge and verify alone; "every list" is bounded by the inventory in Proposed Design 2.
- **Preflight, affected-surface inventory.** Class one: a member list of worded items. Oracle: `git grep -n -E "LoadMore|usePagedList|useFactPages|useInfiniteQuery" -- artifacts/overhype-me/src ':!*test*'` plus a read of every route in `App.tsx` on 2026-12-05; result is the table in Proposed Design 2. The grep finds lists that page; a short unpaged list is found only by the route read, so the table is *checked*, not complete by construction. Class two: a link or control that enters `/search`. Oracle: `git grep -n -E "/search" -- artifacts/overhype-me/src ':!*test*'` returned `FactCard.tsx:211`, `Navbar.tsx:110`, `Library.tsx:385`, the route and the analytics pattern list.
- **Preflight, visibility.** Public listing already has one rule per kind: `factPublic()`, `publiclyListable()` (an Overhype also needs its fact public, as `lib/creators.ts` shows), `publicPageShown()`. Search reads these and adds none.
- **No schema change.** `search_history` is used as it is; no index is added (next).
- Now: everything above. Next: typo tolerance and a search index. Never here: a hosted search service, searching comments, searching private content.
- Ceremony tier: product, standard loop.

## Proposed Design

### 1. Two controls, two contracts

| | Search | Filter |
|---|---|---|
| Domain | all public content | the list in view, under that list's own access rule |
| Where | the top nav, every page | the list's header, never the nav |
| Runs | suggestions while typing; results on submit | on typing, debounced; no submit |
| Leaves the page | yes, to `/search?q=` | never |
| Order | per type, best match first (below) | the list's own order |
| History | recorded on submit | never recorded |
| Address | `q` on `/search` | `q` on the list's own address, replaced not pushed |

The filter is one shared component and one shared matching rule (section 3); each reader declares only its fields. It is labelled "Filter", carries a non-magnifier icon, a placeholder naming its list, a clear button, and a count of matches. Search keeps the magnifier and the nav.

### 2. The lists (inventory)

The filter's predicate runs in the list's reader, before paging and before any cap. A list filtered in the browser over the rows already loaded is a defect in every case below except the two marked whole.

| List | Reader today | Change beyond the predicate |
|---|---|---|
| Facts (Home): For you, Trending, tags | `GET /facts`, paged | filter words combine with the mode and tags; view in the address; hero hidden while a filter is active |
| Top Facts | `GET /facts?sort=top`, first 20 only | pages to the end; each row carries its all-time rank, so a filtered row shows its true rank |
| Library: Overhypes, Memes | owner lists, cursor-paged | — |
| Library: Liked | inside `GET /users/me`, capped at 50, no order | its own paged, ordered read |
| Library: Submitted | `GET /users/me/submissions`, already takes `q` | adopts the shared control; its matches do not narrow: all words, over submitted wording and hashtags, and the owner's comments |
| Library: History | inside `GET /users/me`, 20 most recent | whole (bounded by design); filtered in the browser |
| Library: Deleted | capped at 200 | the cap applies after the filter |
| Creator page: Memes, Overhypes, Facts | `GET /creators/:handle/:kind`, cursor-paged | — |
| Activity | `GET /activity-feed`, paged | — |
| Profile: credit history | the credit statement, ten entries then Show more | — |

Out, by Q4: My Photos; the fact page's related facts and memes-from-this-fact; admin lists.

### 3. What words match

**One rule, everywhere.** The trimmed query is split into words; an item matches when every word appears in its declared fields, in any order, case-insensitively and literally: the query's own wildcard characters are plain text (today's fact search passes them through), and a leading `#` on a word is ignored. This is the rule the Submitted tab already has (`lib/mySubmissions.ts`), adopted for every list and for search, so Submitted keeps its behaviour and no surface has its own semantics.

| Item | Public surfaces: search, creator pages | The owner's own lists |
|---|---|---|
| Fact | its words and its tag names | same (Liked, Submitted) |
| Creator | handle and display name | — |
| Tag | tag name, among tags carried by at least one public fact | — |
| Meme | its fact's words; never the name on it (Q8.1) | its saved caption, name included (Q8.2); a meme with no saved caption uses the caption its page falls back to |
| Overhype | its fact's words; never the subject's name (Q8.1) | its fact's words and its subject's name (Q8.2) |
| Deleted item | — | the item's words as its kind above, and its kind label as shown ("Photo", "Generated image", "Meme"); never a storage path or an id |
| Activity entry | — | the message, excerpt, and the reason and note where the entry displays them |
| History entry | — | the query text |
| Credit entry | — | the description shown on the entry |

**A fact's words** are every word a reader can see in it, independent of who is reading: identity tokens (the name and pronoun placeholders) contribute nothing, neither their spelling nor any inserted name; a conjugation pair such as `{flies|fly}` contributes both forms. So the pool and its matches are identical for everyone.

Every word of a query within the length bound is applied; the existing Submitted helper drops words after the eighth, and the shared rule does not carry that over.

**The credit history** is filtered on its member-facing lines after the statement has grouped entries and computed running balances: a matching line keeps the balance it showed unfiltered, and the account balance does not change.

If Q8 is answered differently, only the Meme and Overhype rows move.

A viewer's filter matches only words the surface shows that viewer: an item shown as a withheld placeholder never matches on the text it withholds.

### 4. Search behaviour

- **One read serves suggestions and results**: given a query and optionally one type, it returns matches per type with a total per type, paged within a type. Suggestions are the same read with a small per-type limit; the results page's "see all" pages one type. One source of truth, so a suggestion can never show what results would not.
- **Order within a type**, stable with an id tiebreak: facts by a match at a word start before a match mid-word, then Wilson; creators by handle prefix first, then handle; tags by prefix first, then number of public facts; memes and Overhypes newest first.
- **Suggestions**: from two characters; at most ten rows on desktop and six on mobile across types, each type labelled; selecting one goes to the item, the creator page, or the tag's filtered Facts list. A leading `#` restricts suggestions to tags.
- **Empty box, signed in**: the member's recent searches, each re-running it. Signed out: nothing is requested.
- **History** is written by the act of submitting (Enter, or choosing a recent search), never by typing and never by loading a results address. The Library's History tab keeps the list.
- **`/search`** is the results page. With no query it shows the box, recent searches and a prompt. A no-match result names what was searched and offers the Facts list.
- **Old addresses**: `/search?q=%23tag` goes to the Facts list filtered to that tag; `/search?q=words` keeps working.
- **Mobile**: the nav's search icon opens the box with recents and suggestions; the identity ask before it is unchanged.

### 5. Facts page address

The view is `view` (for-you default, trending), `tags` and `q` on `/`. A tag link anywhere writes `tags`. Changing mode or tags is a history entry; filter typing replaces the address. Back and reload restore the view.

## Admin/User UX Impact

Every filtered list has: the unfiltered list (empty box); narrowing with a match count; no matches, naming the words with a clear action; loading that keeps the previous rows visible; a failed load that keeps what was loaded (PR #1577's rule). Search has: recents; suggestions; loading; grouped results with per-type totals; no results; a failed search with a retry. Copy follows the product's plain voice and is settled in the build with `overhype-design`.

No moderation surface changes. Nothing new becomes visible to anyone; search only finds what its public page already shows.

## Security, Permissions, and Validation

- **Global search is public-only for every caller**, owners and admins included: results, suggestions and totals pass `factPublic()`, `publiclyListable()` with the Overhype's fact condition, and `publicPageShown()`. A private, quarantined, deleted, restricted or unapproved item contributes to no result and no count.
- **Each list filter keeps its list's access rule** and only narrows it; a filter parameter can never widen what a reader returns.
- **Tags** in search are derived from public facts, not from the hashtag table alone.
- **The search read joins the route list** of `__tests__/phase6.privacyRule.test.ts`, the suite that proves the privacy rule per surface.
- **Validation**: query length is bounded (100 characters, as Submissions does); type is one of the five; the read is unauthenticated and sits under the existing global rate limiter; typing is debounced in the client.
- **History writes** stay authenticated-only and keep the verified-email gate.
- Nothing private is edge-cached: search responses are not cached at the edge.

## Testing Plan

Invariants, each with its negative case:

- **Complete over the domain**: a match beyond a list's first page or old cap is found by its filter, for every list in the inventory; the filtered list keeps the unfiltered order.
- **Public-only search**: for each kind, a private, quarantined, deleted, restricted or unapproved item never appears in results, suggestions or totals, for an anonymous caller, its owner and an admin.
- **Filter never widens**: for each owner list, another member's items never appear under any filter.
- **Fact words**: both forms of a conjugation pair match; a token's spelling and any inserted name do not.
- **Names** (Q8 as recommended): a meme or Overhype is not found by its subject's name in search or on a creator page, and is found by it in its owner's Library; a meme with no saved caption is still filterable.
- **All words, any order**, on every list; Submitted's existing matches are unchanged.
- **Deleted** never matches on a storage path or an id.
- **A ninth query word counts**: an item missing it is excluded.
- **Credit history**: an older matching line is found, with its balance-after and the account balance unchanged by the filter.
- **Wildcards are literal.**
- **History**: typing, filtering and loading a results address write nothing; a submit writes one row for a signed-in member and none for a visitor.
- **Top Facts** shows true all-time rank under a filter.
- **Tag links** from a fact card, a suggestion and the old `/search?q=%23…` address reach the filtered Facts list.
- **PR #1577's rules hold**: filter change restarts paging; a failed later page keeps what was loaded.
- **Suggestions agree with results** for the same query.

Runners: `pnpm --filter @workspace/api-server test`, `pnpm --filter @workspace/overhype-me test`, and the browser suite for the journeys in the Summary's item 5 (commands per `docs/tests/TESTING.md`). UAT carries the judgement residue only: that the two controls read as different things on desktop and phone, and that suggestions feel useful.

## Implementation Steps

1. **The filter and the Facts page.** The shared control and matching rule; Facts filter words, view in the address; tag links and the old tag address point at the filtered Facts list; fact matching ignores placeholders and treats wildcards literally.
2. **Top Facts.** Paging to the end, true rank per row, the filter.
3. **Every other list.** Library tabs, creator pages, Activity, the credit history: the predicate in each reader; Liked's own read; Deleted's cap after the filter; Submitted adopts the control.
4. **Global search.** The search read, suggestions, the grouped results page, recents in the box, history on submit, the mobile box, the privacy suite entry.

Each merges alone. Members see the whole on one publish after increment 4 (Q2).

## Risks and Mitigations

- **Substring matching over a growing catalogue slows down.** A few thousand rows today; the index is a one-line migration recorded as next.
- **Two text boxes on one screen confuse** (NN/g on duplicate search boxes). Mitigated by the distinct icon, label, placement and behaviour; it is the UAT's judgement step.
- **An unauthenticated typing endpoint invites load.** Debounce, a two-character minimum, small limits, the global limiter.
- **Publishing once after four merges** means `main` carries the filter before search; the Repl tracks `main`, so the dev app shows partial work between increments. Accepted: publish is David's go-ahead.

## Questions for David

- **Q8. Should the name of the person a meme or Overhype is about be matched?** `memes.rendered_fact_text` holds the name; an Overhype stores its subject and its page renders the fact with it (`lib/overhypes.ts`). Recommendation: (1) public surfaces never match it; (2) the owner's Library matches it on memes and Overhypes. Astra agrees with both. Cost of (1): public meme matching uses the fact's wording, which can differ from a frozen caption; the 2026-11-15 wording lock keeps that rare, and no snapshot migration is proposed. Depends on it: two rows of the matching table.
- Q7 (credit history) is withdrawn; see Settled Decisions, Q4.

## Definition of Done

- Every item of the Summary's "What you get" can be exercised in the dev app.
- The Testing Plan's invariants pass in CI.
- No route reaches `/search` in a state that shows nothing useful; no link treats a tag as a search.
- The privacy-rule suite covers the search read.
- Docs that describe search, the Facts page and the public site are brought up to date in the close-out.
