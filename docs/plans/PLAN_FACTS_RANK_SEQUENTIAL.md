# Facts page ranks: never repeat a number (Issue #1646)

## Summary for David

1. **Problem.** On G.O.A.T, facts with the same score share a number, so the badges repeat and then skip: on the dev site today, four facts are #1, nine are #5, and 28 unrated facts are all #17. A fact's own page has no number at all, although the help says it does.
2. **What you get.**
   - An unfiltered G.O.A.T or Hot Now list numbers 1, 2, 3 … all the way down, with no repeats and no gaps.
   - Among facts with the same score, the one submitted first comes first.
   - Unrated facts keep counting at the bottom of G.O.A.T instead of sharing last place.
   - A filtered list still shows each fact's own number, so it can skip, as now.
   - A fact's own page shows its number, the same one G.O.A.T shows.
   - The help page and the docs describe the new rule.
3. **What it leaves out.** The hero card (Issue #1673), Discover tailored to a member (#883), desktop layout, and any database change.
4. **Questions for David.** None open: Q13: 2, Q21: 1, Q22: 1, Q23: 1 and Q24: 1 are built in as answered.
5. **How you'll check it.** On the dev site, open G.O.A.T and Hot Now and scroll through "Load more": the numbers count 1, 2, 3 … with no repeats or gaps, on G.O.A.T through the unrated facts at the bottom. Filter by a word and see the numbers stay the same. Open a fact and see its page shows the number its G.O.A.T card shows.
6. **Costs and risks that are yours.**
   - You've already accepted (Q24: 1) that a list left open while votes reorder facts can skip a number after "Load more", until you refresh.
   - No paid runs, nothing irreversible.

## Problem

Ranks on the Facts page come from SQL `rank()` over each tab's ranking key, so facts with an equal key share a number and the next number skips. G.O.A.T's key is Wilson alone, and at Seed size most facts tie on it. Measured on the dev site on 2026-12-08 (`GET /api/facts?sort=top&limit=100`): 44 facts, of which 4 share #1, 9 share #5, 2 share #15 and 28 unrated share #17. Hot Now's key is continuous decayed heat, which rarely ties, so it already looks sequential. David reported G.O.A.T's duplicates as a failure in the UAT of PR #1640 (T5) and restated it on 2026-12-07. The fact page computes the same shared rank separately (`count(*) + 1` of facts with a strictly greater Wilson), and the page never shows it: `FactDetail.tsx` renders the card without `showRank`, which defaults to false.

## Direction

The Facts page (plan `PLAN_FACTS_PAGE_FOUR_TABS.md`, workstream #1616): a visitor can see why a fact sits where it does, and each fact's number is its own. This increment makes each number unique, so an unfiltered ranked list counts without repeats or gaps, and it makes the fact page show the number.

## Product Intent

- A rank number is never repeated. Tied facts get consecutive numbers (David, Q13: 2, 2026-12-05).
- An unfiltered Hot Now or G.O.A.T list reads 1, 2, 3, … with no gap and no repeat. "The only time there should be non-sequential numbers is when the list is filtered" (David, 2026-12-07).
- Among facts with an equal ranking key, the older fact comes first and takes the lower number (David, Q21: 1, 2026-12-08). "Older" means created earlier, the same time Freshly Minted orders by. The id breaks a remaining tie (lower id first).
- Unrated facts (Wilson score zero) keep counting, in the same order, rather than sharing a last place (David, Q22: 1, 2026-12-08; replaces Q11: 2).
- A fact's own page shows its rank badge, the same number G.O.A.T shows (David, Q23: 1, 2026-12-08).
- Each response's numbers describe one state of the catalogue. An already-open list may show a gap after "Load more" when activity reorders facts between loads, until it's refreshed; this is accepted (David, Q24: 1, 2026-12-08).

## Must Not Change

- A filter or a page never changes a fact's number: the number is the fact's place in the tab's unfiltered public catalogue.
- G.O.A.T's number for a fact equals the rank on that fact's own page.
- Hot Now lists the same facts (stored heat above zero) by the same key (decayed heat, then Wilson); G.O.A.T by Wilson.
- A non-public fact is never listed or ranked against, and shifts nobody's number.
- The list's displayed order is the number order: on an unfiltered tab, card N shows number N.
- Discover and Freshly Minted carry no number and are unchanged.

## Settled Decisions

- **Q13: 2, Q21: 1, Q22: 1, Q23: 1, Q24: 1**, as stated above. Scope agreed by David on 2026-12-08 ("q23 1. q24 1. Go"). Hot Now and the fact page take the same rule (Issue #1646).
- **Superseded.** In `PLAN_FACTS_PAGE_FOUR_TABS.md`: the Settled Decision "Rank ties follow the fact page's rule … equal facts share a number … Unrated facts therefore share one last-place number (Q11: 2)", the Proposed Design's "equals share a rank", and the invariant "tied facts share a rank". That plan's Must Not Change line protecting the fact page's rank holds in substance, because the fact page and G.O.A.T still agree; only the tie rule changes.
- **"Older" is `created_at`**, the time Freshly Minted orders by, not `approved_at`. Nothing records when a fact reached its score, so "reached the score first", my wrong gloss on Q21, would need a stored timestamp. That was reported to David as an FYI on Issue #1646 and is not built here.
- **Affected-surface inventory.** The oracle was `git grep -n -i -E "\brank(s|Of|ed)?\b"` over `artifacts/*/src`, `lib`, the API spec and the tests, run on `89f22c2`. It found two computations of a fact's rank: `ranksOf` in `artifacts/api-server/src/lib/factTabs.ts`, which serves the list, and the inline count in `GET /facts/:factId` (`routes/facts.ts:122`). It found one field description, `rank` in `lib/api-spec/openapi.yaml`. It found these consumers of `rank`: `FactCard` (`showRank`), `CompactFactCard` and the prototype `HeroFactCard` (#1673, which reads the field unchanged). The e2e stubs set `rank` literally. Every other hit is an unrelated meaning of "rank" (engine judging, the cost report, gag ordinals, a watermark, percentiles).
- **Now:** the rank rule and list order on G.O.A.T and Hot Now, the fact page's rank and its badge, their tests, and the docs and member help that state the rule. **Next:** nothing queued. **Never here:** the hero card (#1673), Discover tailored to a member (#883), desktop layout, any schema change.
- **Tier:** product, production phase. No migration, auth or payments.

## Proposed Design

**One complete order per ranked tab, used for both the list and the number.** Each ranked tab's order becomes total, ending in the older-first tiebreak:

| Tab | Order |
|---|---|
| G.O.A.T (`top`) | Wilson descending, `created_at` ascending, id ascending |
| Hot Now (`trending`) | decayed heat descending, Wilson descending, `created_at` ascending, id ascending |

A fact's number is `row_number()` over that order across the tab's unfiltered public catalogue (`tabCatalogue`). Because the order is total, `row_number()` is deterministic. It assigns 1…N with no repeat or gap, and it equals the fact's position in the unfiltered list. The list orders by exactly the same expression, which is what makes card N show N. Today the list's tiebreak is id descending, so among tied facts the visible order flips to older first. That flip is the agreed behaviour (Q21: 1).

**One definition, read in one statement.** The ranking order lives in one place in `factTabs.ts`, and both readers use it:
- The list endpoint, for `top` and `trending`, selects its page from the facts joined to the numbered catalogue in a single SQL statement: number the whole tab, then apply the request's filters, order by the number, and page. This replaces today's two reads (the page, then `ranksOf` on its ids). Between those two reads, a reaction can commit and reorder facts, so one response could number its rows out of order (C2). Under Read Committed, one statement sees one snapshot, and wrapping the two existing reads in a transaction would not (`https://www.postgresql.org/docs/16/transaction-iso.html`). The separate `count(*)` for `total` is unaffected: `total` is not a number shown on a card.
- The fact page reads the public fact and its G.O.A.T number together, in one statement over the numbered catalogue. No row means the existing 404. This replaces the separate public-fact read and the inline strictly-greater count. A fact taken down between two reads can't produce a page that loads with no number (C5).

A non-public fact is outside `tabCatalogue`, so it's never numbered and never shifts a number. This is enforced by the shared predicate, as today. Decayed heat orders the same whenever it's read, as the existing comment in `factTabs.ts` explains, so Hot Now's numbers don't depend on the moment of reading.

**Unrated facts** have Wilson 0, the column's default. A fact with only 👎 also has Wilson 0. On G.O.A.T, all of them sort after the rated facts and number on in the older-first order (Q22: 1). On Hot Now, heat comes first, so a hot fact with Wilson 0 can sit above a cooler, better-rated one, as it does today; Wilson 0 is only a tiebreak there. No special case is needed on either tab.

**The fact page shows the badge.** `FactDetail` renders its card with the rank shown, using the existing badge from `FactCard`. A fact that's public always has a G.O.A.T number, so the badge is always present on a page that loads.

**Paging.** Offset paging and the client's de-duplication by id stay. Each response is internally consistent. Gaps across pages of a list left open while facts move are accepted (Q24: 1).

## Admin/User UX Impact

- G.O.A.T and Hot Now badges: unique numbers, and the order among tied facts becomes older first. There are no new states, because the badge already handles loading, empty and error with its list.
- Fact page: the existing rank badge appears on the fact's card, styled as it is on the Facts page. Nothing else on the page changes.
- Member help, *What does the number on a fact mean?*: "Facts that are exactly level share a number" becomes a sentence saying level facts are numbered oldest first, so no two facts share a number. The sentence that the fact page shows the same number stays, and is now true.

## Testing Plan

Server, against the local test database (`pnpm --filter @workspace/api-server test`, per `docs/tests/TESTING.md`). These invariants are proven with negative cases. The test database is shared across files, so each claim is made over the run's own facts or as a relation, never by assuming the catalogue's contents:
- **No repeat, no gap, card N shows N.** This is a genuine unfiltered read on both ranked tabs, crossing at least one page boundary. Each page's numbers run from offset + 1 through offset + rows returned, in order. With no writes in between, walking the tab reaches every public fact in its catalogue exactly once. The current test's "unfiltered" read uses a text filter, so a real unfiltered read replaces it. Tests that compare particular facts may use relative numbers. This whole-tab check is not weakened to a relative one (C4).
- **Ties go older first.** Facts with an equal key get consecutive numbers ordered by `created_at`, including a case where creation order and id order disagree. Facts with an equal `created_at` are ordered by id. This holds on both tabs.
- **Unrated facts number on.** On G.O.A.T, unrated facts and facts with only 👎 get distinct consecutive numbers after every rated fact, and none shares a number.
- **Filter and page invariance.** A hashtag filter, a text filter and a later page each return every fact with the same number as the unfiltered read. A filtered list's numbers can skip.
- **Non-public facts.** An inactive fact and a restricted fact are never numbered, and hiding a fact ahead of others moves them up by one without a repeat.
- **G.O.A.T equals the fact page** for tied facts, unrated facts and a top fact.
- Freshly Minted and Discover still carry no number.

The test that asserted shared ranks (`routes.facts.tabs.test.ts`) is rewritten to the invariants above, not loosened.

Frontend: a test that the fact page shows the rank badge with the API's number, in the existing frontend test lane. E2E stubs that set `rank` need no change.

**UAT** (judgement residue only): David scrolls G.O.A.T and Hot Now on the dev site and judges that the numbering reads right, through G.O.A.T's unrated tail, and opens a fact to see its badge. The numbering facts are machine-checked above. The UAT asks whether it reads right to him.

## Implementation Steps

1. `factTabs.ts`: one total order per ranked tab (the table above); a numbered catalogue built from it with `row_number()`; a reader for the list page and a reader for one fact's G.O.A.T number, both from that definition. Rewrite the module's header comment to the new rule.
2. `routes/facts.ts`: the list endpoint takes its ranked rows and their numbers from one statement. The fact page reads its rank from the shared reader.
3. `FactDetail.tsx`: show the rank badge.
4. Tests as in the Testing Plan.
5. Docs: `public-site-and-sharing.md` (*The Facts page*, the rank bullet); the glossary's Facts page entry; `docs/manual/help/home.md`, then its regenerated output; the `rank` description in `openapi.yaml` and the regenerated clients; a `decisions.md` entry recording Q13: 2, Q21: 1, Q22: 1, Q23: 1 and Q24: 1 and what they supersede.

## Risks and Mitigations

- **Cost of numbering the whole catalogue on every ranked list request.** This is the same order of work as today's `ranksOf` window, which the four-tabs plan accepted at Seed size. It's still one window over the public catalogue, now in the same statement as the page.
- **The visible order among ties flips** (newest first today, oldest first after). That's intended (Q21: 1), and the UAT shows it.
- **A shared test database.** Files within a shard run one at a time (`--test-concurrency=1`, `artifacts/api-server/scripts/lib/test-db.sh:356`) but can leave facts behind. The whole-tab check asserts consecutive numbering over whatever public catalogue exists, so leftover facts don't break it. If interference from fixtures ever does, the fixture is corrected and the check stays.

## Questions for David

None open. Q13: 2, Q21: 1, Q22: 1, Q23: 1 and Q24: 1 are answered and built in.

## Definition of Done

- Every invariant in the Testing Plan is covered by a passing test, and `Build`, `Test`, `Frontend Test` and `E2E Smoke` are green.
- On the dev site, G.O.A.T and Hot Now count without repeats or gaps when unfiltered, and a fact's page shows the number its G.O.A.T card shows.
- The docs and member help state the new rule, and none still says tied facts share a number: `git grep -n -i "share a number\|share a rank\|ties sharing\|share one last-place"` over `docs/` and the API spec returns only superseded plan text.
