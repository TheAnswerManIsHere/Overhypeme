# Plan — the four-tab Facts page (Issue #1616)

## Summary for David

**Problem.** Home and Top Facts are two pages showing near-identical lists, Trending is a pill nobody can tell apart from Top Facts, and nothing anywhere shows a fact's heat, so you could not test it and a visitor cannot use it.

**What you get.**
- On the admin facts page: each fact's heat and how many reactions, shares and makes earned it, with a sort by heat.
- One Facts page with four tabs: "Hot Now", "G.O.A.T", "Freshly Minted", "Discover". Each has its own address. A filter box and hashtags narrow all four. Discover is a fresh random order on each visit.
- Hot Now lists only facts with heat. Hot Now and G.O.A.T cards carry their real rank, the same number under any filter.
- The page opens on Hot Now once ten facts are hot, and on G.O.A.T until then.
- Top Facts leaves the nav (Facts, Library, Activity); old Top Facts links open G.O.A.T.
- On a phone: compact cards that expand on a tap (then the text opens the fact, and each button does its own job), and the first fact visible without scrolling.
- The phone's name row goes; signed out, you change the name from the top bar.
- Back after a week or more: a slim strip, once per session, offering a hot fact outside your recorded viewing history. A member's history works across devices; otherwise it is this browser's. Browsing before this ships was never recorded.

**What it leaves out.** Discover tailored to you, the global search, a "why it's hot" line, and the share counter you didn't see in the UAT (a separate small fix).

**Questions for David.** Q10: 2 and Q11: 2, answered at approval.

**How you'll check it.** On the dev app: react to and share a fact, then watch its heat change on the admin facts page and its place on Hot Now; switch tabs, filter by a word and a hashtag and see ranks hold; on your phone, tap a card open, open a fact from it, and confirm the first fact shows without scrolling.

**Costs and risks that are yours.** None paid or irreversible. Each member's viewed facts are stored with their account (Q10: 2) and named in the privacy policy.

## Problem

Home offers "For you / Latest / Trending" and a separate Top Facts page; with little activity Trending equals the Top Facts order, and no surface shows heat, a rank on Trending, or why a fact sits where it does. David, UAT of PR #1523 (2026-12-05): "This is impossible for me to test like this … i think the trending system needs to earn its place along Top Facts." On a phone the name row, the mode row and a full-height random-fact card push the first list fact below the fold, and that card can repeat the fact directly beneath it (David's screenshot, 2026-12-05).

## Direction

`docs/ai-context/product-strategy.md` (approved 2026-11-11): "Before launch, the one thing to prove is the loop: someone makes a fact or meme about a friend, sends it, and the friend arrives and makes one." This plan makes the facts worth sending easy to find and makes heat, which measures that loop, visible to David and to members.

## Product Intent

One Facts page shows the catalogue four ways. A new visitor meets facts proven to be liked; a returning one is offered something they have not seen; David can see why a fact ranks where it does.

## Must Not Change

- The all-time ranking and how it is calculated (Wilson), the rank on a fact's own page, and related facts.
- What heat is: its events, weights and 90-day half-life; credit once per person per item per kind.
- Everyone sees the same facts; Discover changes only the order.
- The first-visit name prompt and teaser (the identity flow, #719 Phases 1–4).
- What is private stays private; a verified email gates every authenticated action.
- Trending Topics' ordering by heat.
- The search screen (`/search`) and the top bar's search box: Issue #1609's.
- The fact card on every screen other than the Facts page (Search, Library, creator pages, related facts, the fact page, moderation).

## Settled Decisions

- **Approved by David, 2026-12-05, with Q10: 2 and Q11: 2** ("q10 2. I think that list will prove valuable in the future as well. q11 2. Approved").
- **Q1–Q9, David, 2026-12-05 (Issue #1616 comments).** Four tabs named "Hot Now", "G.O.A.T", "Freshly Minted", "Discover"; rank numbers on the first two (Q2); heat on the admin facts page (Q3: 1); real rank under any filter (Q4: 1); Hot Now lists only facts with heat (Q5: 2); the random fact becomes a once-per-session strip for a visitor back after a week (Q6, Q8: 1); the page opens on Hot Now at ten hot facts, else G.O.A.T (Q7: 1); compact phone cards (Q9: 1); the phone's name row goes.
- **The Facts-page filter box is taken from Issue #1609**; the global search stays there.
- **Thin heat data at Seed is temporary** and is designed around only by Q7's opening rule (David).
- **"Has heat" means stored heat above zero.** A fact credited once stays on Hot Now, sinking as it decays. No floor is introduced: a floor is a fifth heat setting nobody asked for, and a stale fact at the bottom of a ranked list harms nothing.
- **Rank ties follow the fact page's rule**: a fact's rank is one plus the number of public facts strictly ahead of it, so equal facts share a number. This keeps one number per fact everywhere (Q4) without changing the fact page (Must Not Change). Unrated facts therefore share one last-place number, and their badge shows it (Q11: 2, no exception).
- **Preflight, increment test.** Three increments, each shippable and testable alone: (1) admin heat makes heat observable; (2) the page; (3) the phone layout, which depends on (2). Increment 1 first so (2) and (3) can be verified against it.
- **Preflight, affected-surface inventory.** Classes and their oracles, run at `80ac226`+38 (`git grep -n`): the list orders (`sort: "top"|"trending"|"newest"` and `sort=`) are requested by `pages/Home.tsx`, `pages/TopFacts.tsx`, `pages/Search.tsx` and tests; the Top Facts address (`top-facts`, `hall-of-fame`) appears in `App.tsx`, `PrimaryNav.tsx`, `lib/analytics.ts` and e2e specs; the random fact (`facts/hero`, `useHeroFact`, `heroPool`, `pickHero`) is used by `pages/Home.tsx`, `routes/facts.ts`, `lib/heat.ts` and their tests; `FactCard` is rendered by the eight files Must Not Change names plus Home and Top Facts. The builder re-runs each oracle at build time; the hit list, not this paragraph, bounds the change.
- **Deprecated means removed** (decisions.md, 2026-11-17): the Top Facts page, Home's mode controls, the random-fact endpoint, its pool and draw leave the product when the page replaces them. The random-fact history, in the browser and on the account, is kept and read as "seen" (Q10).
- **Amendment, 2026-12-05 (Q10: 2).** The approved plan anticipated a Data Model section if David chose account history; it is added below as technical detail of his answer (`claude-core.md` Planning rule 7), assessed by Astra, and reported to him. It adds a privacy-policy line, which pre-seed ships as an editorial version nobody re-accepts (CLAUDE.md).
- **Next:** Discover ordered by a member's reactions (it may read the account's seen list, which David expects to "prove valuable in the future"); the global search (Issue #1609); a "why it's hot" line; re-scripting the paused UAT of PR #1523; the share counter David did not see.
- **Never:** a pop-up on arrival; a second tap anywhere that leaves the page.
- **Tier:** product; increment 3 adds an expand-only migration and takes the migration review. No payments or auth.

## Proposed Design

### Increment 1 — heat on the admin facts page

- Each row of the admin facts list shows the fact's **heat now** (the stored value decayed to the moment of the read, by the one definition in `lib/heat.ts`) and its **credited events by kind** — reactions, shares, makes — counted from `heat_events`, never from `reaction` totals or `facts.share_count`, which measure different things (every tap, any visitor).
- The list can be ordered by heat. **The order the list shows is the order the fact sheet's next/previous steps through**: `/admin/facts` and `/admin/facts/ids` read one ordering, as they read one filter today.
- Admin-only, read-only. The 👎 count stays admin-only as today; nothing here reaches a member.

### Increment 2 — the Facts page

**One list endpoint, four orders.** `GET /facts` keeps its filters (text, hashtags, the public-fact predicate) and gains what the tabs need:

- **Hot Now** — public facts with stored heat above zero, by decayed heat, Wilson then id breaking ties. The Wilson fallback for unheated facts goes: an unheated fact is not on this tab.
- **G.O.A.T** — Wilson, as `sort=top` today.
- **Freshly Minted** — newest first, as today.
- **Discover** — a random order that is **a pure function of the fact and a seed the client sends**, so one visit pages through every matching fact exactly once across Load more, retries and filter changes; a new visit sends a new seed. Same pool as every other tab.

**Rank is a property of the fact, computed before filtering.** On Hot Now and G.O.A.T each returned fact carries its rank in that tab's **unfiltered** public catalogue, by the fact page's rule (one plus the number of facts strictly ahead; equals share a rank). Text and hashtag filters and paging never change a fact's number. G.O.A.T's number equals the rank the fact's own page shows. A card's number is never its position in the response.

**Opening rule.** The bare Facts address opens Hot Now when at least ten public facts have heat, counted over the unfiltered catalogue by the same predicate that lists them, and G.O.A.T otherwise. The rule answers only "where does the bare address go": an address that names a tab opens that tab, and a filter never moves the visitor between tabs.

**Addresses.** Each tab has its own address; back and forward move between tabs. `/top-facts` and `/hall-of-fame` open G.O.A.T.

**Empty states.** Hot Now with no hot facts, and any tab whose filter matches nothing, say so in words and keep the tabs and filter usable.

**What goes.** The Top Facts page and nav entry; Home's Trending / Latest / For you controls and "Trending now" label; the random-fact card and its shuffle; `GET /facts/hero`, and the pool and draw in `lib/heat.ts`. The random-fact history (the browser's key, the account's `last_seen_as_hero_at`) stays as part of "seen" (increment 3).

**What stays.** The hashtag rail and Trending Topics, now filtering whichever tab is open. Load more on every tab. The cold visitor's teaser and name prompt above the tabs. `sort=trending`'s meaning changes (unheated facts excluded), which the API spec states; nothing else requests it.

### Increment 3 — the phone layout

**Compact cards are a presentation of the Facts page, not a change to the card.** On a phone, a Facts-page card shows the fact text and one slim line: rank (Hot Now and G.O.A.T), reaction total, an expand control. A tap expands it in place to today's full card. In the expanded card, the text opens the fact page; explicit controls (reactions, share, hashtags, comments, "Overhype me", "Make a meme", collapse) retain their own actions and destinations; other taps on the card do not navigate. Opening another card collapses the first, on this page only. Comment panels and their drafts keep today's behaviour everywhere, including here: collapsing a card never discards a draft. Desktop shows full cards.

**The name row.** The phone's row under the top bar goes on every screen. Signed in, nothing replaces it (the avatar opens Profile). Signed out, the same name-and-pronouns editor opens from the top bar; it is the only way a signed-out visitor changes a name after the first-visit prompt, so it must remain reachable on every screen the row served. Desktop's inline name tag is unchanged.

**The returning-visitor strip.** Shown above the list when all hold: this browser recorded an earlier visit at least seven days ago; the strip has not been shown, opened or dismissed in this session; and a candidate exists. The candidate is the hottest public fact with heat above zero that is **not known-seen** (Q10) and **not among the facts on the first screen of the open tab**, searched over the **unfiltered hot catalogue**, independently of the open tab, its filter and its fetched pages. No candidate, no strip: it never falls back to a seen, on-screen or unheated fact. Two lines of text; one tap opens the fact, one dismisses. It is not shown to a visitor without a name (the teaser's place).

**Known-seen (Q10: 2).** A fact is seen once its text has actually been displayed in a public fact card — on any screen that renders one, the compact Facts cards, fact pages and the strip itself included. "Displayed" means visible in the viewport, not fetched or mounted below the fold; reduced-motion mode, which reveals mounted cards at once, does not count as display. Recording changes nothing about how those screens look or behave.
- **An eligible member** (signed in, verified, not restricted) has an account history, kept across devices: the facts recorded as displayed, plus every fact the account was already shown as a random fact. Their last visit is the latest display recorded before this session's first.
- **Everyone else** has a browser history: the same records kept in the browser, with the existing random-fact key read into it once. Nothing about their viewing reaches the server.
- **On sign-in**, the browser's history joins the account's, so facts read signed out count as seen.
- Earlier browsing that was never recorded cannot be reconstructed; a member's first visit after this ships has no last visit and gets no strip.
- **The previous visit is read before this visit is recorded.** A session captures the account's (or browser's) last-visit time before it sends its first display or joins a browser history at sign-in, and decides the strip from that captured value, so re-displaying an already-recorded fact can never hide a week's absence.

The strip's candidate is chosen on the server from the unfiltered hot catalogue, excluding the account's seen facts and the ids the browser sends (its history and its first screen).

**First fact visible.** For a visitor who has a name, on a 390×844 phone viewport, the first card of the open tab is fully visible without scrolling, with and without the strip.

## Data Model and Migration Impact

**Store (increment 3).** `user_fact_preferences` — today one row per member and fact, holding `last_seen_as_hero_at` — gains a nullable `last_displayed_at timestamptz`. It becomes the account's seen list: a row is seen when either timestamp is set. No new table: the per-member, per-fact row and its unique key already exist, and the hero rows it holds are already part of "seen".

**Migration.** Expand only: one nullable column, no default, no backfill, no index beyond the existing `(user_id)` and unique `(user_id, fact_id)` (a member's rows are bounded by the catalogue). Idempotent (`ADD COLUMN IF NOT EXISTS`). Rollback: the column is unread by older code, so reverting the code leaves it inert; dropping it is a separate change. Row states: an existing hero-only row (seen, no display time); a new display-only row; a row with both; no row (unseen). None is partial; a failed write leaves the row as it was.

**Write path.** The browser batches displayed fact ids and sends them to an authenticated endpoint; the server records them for an eligible member only — a signed-out or ineligible caller is refused, matching "a verified email gates every authenticated action". Each id is a positive integer naming a public fact, or it is dropped; a batch is bounded (at most 100 ids) and the endpoint is rate-limited per member. Recording is best-effort: a failure costs a "seen" mark, never the page.

**Deletion and privacy.** The rows go with the account: `user_id` cascades on delete, and both deletion paths delete the user row at purge (`lib/accountDeletion.ts`). Viewing history is not a contribution, so it is never kept anonymised. The privacy policy names it under what is collected: the facts shown to you while signed in, and those shown in this browser before you signed in, kept with your account so we don't offer you the same one twice and the retention table lists it as kept until the account is deleted (`lib/db/src/privacyRetention.ts`). The table's classification in the test fixture allow-list changes from "telemetry" only if its rules require it.

**Readers.** The strip's candidate (above). Nothing else reads the list in this plan.

## Admin/User UX Impact

- **Admin facts page:** a heat column, three credited-event counts, a heat sort. A fact with no events shows zero, not blank.
- **Facts page:** four tabs; the active tab marked; rank badges on two; the filter box and hashtags above the list; loading, empty, error and Load-more states on every tab as Home has today.
- **Nav:** Facts, Library, Activity.
- **Copy removed:** Top Facts' "The facts everyone's memeing", "Also moving fast", "More legends" and the "k hypes" figure.
- **Unrated facts on G.O.A.T:** every returned fact carries its rank in the data under either answer to Q11; Q11 decides only whether the badge is drawn.

## Security, Permissions, and Validation

- Every row, rank, count and the ten-fact threshold use the existing public-fact predicate: a fact hidden by a report or not live is never listed, ranked against, or counted.
- The Discover seed is validated as a bounded integer; an absent or invalid seed is a 400, never an unseeded shuffle.
- Admin heat fields ride routes already behind `requireAdmin`.
- A list response carries the viewer's own reactions and, on Discover, their seed's order: it is never shared between visitors.

## Testing Plan

Invariants, each with negative cases:

- **Admin heat equals a recount.** The heat and per-kind counts the admin list returns equal a rebuild from `heat_events` at the same instant; ordering by heat is the same in the list and in `/admin/facts/ids`.
- **Hot Now membership.** Lists exactly the public facts with heat above zero; a fact gains membership on its first credit and an unheated or non-public fact never appears.
- **Rank is filter- and page-invariant.** For any filter and any page, a fact's rank equals its rank in the unfiltered catalogue; G.O.A.T rank equals the fact page's rank; tied facts share a rank; a non-public fact shifts nobody's rank.
- **Discover covers the catalogue.** For a fixed seed, paging to the end returns every matching fact exactly once; two seeds give different orders; a filter change under one seed neither repeats nor skips.
- **Opening rule.** Nine hot facts open G.O.A.T, ten open Hot Now; a named tab address and a filter are unaffected by the count.
- **Old addresses** open G.O.A.T.
- **Compact cards (phone viewport).** Tap expands; a second card's expansion collapses the first; a comment draft survives collapse; in an expanded card the text opens the fact page, each explicit control does its own action, and a tap elsewhere on the card navigates nowhere; other screens' cards are unchanged at phone width.
- **Name editing.** A signed-out visitor can change the name from the top bar on a phone, on Home and on a fact page.
- **Seen list.** A display records the fact for an eligible member and in the browser for everyone else; an ineligible or signed-out caller cannot write to an account; a non-public or invalid id is dropped; a batch over the bound is refused; a fact seen on one device is not offered on another; browser history joins the account at sign-in; account deletion removes the rows; a member back after eight days who first opens a fact page showing an already-recorded fact, then opens Facts, still gets the strip.
- **Strip eligibility.** Shown only with a visit seven or more days old, once per session, never for a seen, first-screen or unheated candidate, never without a name; absent when no candidate qualifies; the hottest eligible fact is found when it lies beyond the first fetched batch and when a filter is on; a fact displayed on Search or a fact page counts as seen, and one merely mounted below the fold does not.
- **First fact visible** at 390×844 for a named visitor, with and without the strip.

Runners: `bash artifacts/api-server/scripts/run-test.sh src/__tests__/<file>`; frontend `vitest run`; browser suite `e2e/publicScreens.spec.ts` and its neighbours; `pnpm run typecheck`. UAT, judgement only: whether the tabs, badges, compact cards and strip read well and sit naturally on David's phone, and whether the admin heat view lets him follow a reaction and a share through.

## Implementation Steps

1. Increment 1: admin heat fields, counts and sort; its PR carries its UAT.
2. Increment 2: the list endpoint's orders, ranks and opening rule; the Facts page; removals; docs (glossary's Top Facts, Spotlight, Heat and Trending Topics entries; `public-site-and-sharing.md`; the API spec; the member help pages `docs/manual/help/home.md` and `finding-facts.md`, regenerated, with the help mapping checked against the tab addresses).
3. Increment 3: the seen list (migration, write path, privacy policy and retention), compact presentation, name row, strip, first-fact-visible; the member help for whatever it changes.

The approved plan is committed on the first increment's branch.

## Risks and Mitigations

- **Fewer reactions and makes from compact cards**, which hide those controls behind a tap. Desktop is unchanged and the slim line keeps the reaction total visible; beyond that this follows David's Q9 decision, and no analytics is added to measure it.
- **Rank cost.** A rank per returned fact over the whole catalogue is a count per row or a window over a few thousand facts; acceptable at Seed size, revisited if the catalogue grows by an order of magnitude.
- **Hot Now's tail goes stale** as old credits decay without ever reaching zero. Accepted (Settled Decisions).

## Questions for David

None open. Q10: 2 (account history across devices) and Q11: 2 (unrated facts show the shared rank) were answered at approval.

## Definition of Done

- Each increment's PR is merged, synced to the Repl, and its post-merge verification run.
- The Testing Plan's invariants pass in CI.
- On the dev app David can: see a reaction and a share change a fact's heat and counts on the admin facts page; open each tab by its address; filter any tab by text and hashtag; see ranks hold under a filter; use compact cards and the strip on a phone.
- The Top Facts page, Home's mode controls and the random-fact endpoint no longer exist; old Top Facts addresses open G.O.A.T.
- Glossary, `public-site-and-sharing.md` and the API spec describe the page as built.
