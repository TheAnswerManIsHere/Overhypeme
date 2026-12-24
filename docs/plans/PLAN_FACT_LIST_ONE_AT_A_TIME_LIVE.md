# One fact at a time in four fact lists — the final version (Issue #2202)

Acceptance lock: required

Production phase since 2026-12-23 (David, Q5). The try-out this makes final: [`PLAN_FACT_LIST_ONE_AT_A_TIME.md`](PLAN_FACT_LIST_ONE_AT_A_TIME.md), PR #2207.

## Summary for David

**Problem.** The one-fact-at-a-time scrolling you tried works only from its preview links.

**What you get.** Liked Facts, approved Submissions, a creator's Facts tab and facts-only search move one fact at a time on their ordinary pages, the way you tried them:
- The page scrolls normally until the facts reach the top. Then each swipe, wheel click, trackpad flick or arrow key moves one fact.
- A fast scroll into the list keeps its momentum and settles on the nearest fact.
- It stands aside while comments are open on a computer, while you're zoomed in, and behind a dialog.
- Swiping back up from the first fact, or on past the last, is the ordinary page straight away.
- The preview links go. An old one simply opens the ordinary page.

**What it leaves out.** Mixed search results and "More facts you'll like" keep normal scrolling, and the Facts page moves exactly as it does now.

**Questions for David.** None.

**Answered on my recommendation.**
- Does a creator's page now open on Facts, as the preview link did? No, it opens on the tab it does today; the link did that only to save you a tap.

**How you'll check it.** One pass on your iPhone through the four lists on their ordinary pages, checking that they move as the try-out did, and that the bigger card looks right there (the check still owed from PR #2179).

**Costs and risks that are yours.** None. It can be undone with one change.

## Problem

The movement exists twice: `components/facts/hero/HeroFactList.tsx` for the Facts page and a prototype copy, `components/facts/one-at-a-time/OneAtATimeList.tsx`, which runs only on the dev site while the address carries `oneFact=1`. Two copies drift, and members never see the second. The approved decision of 2026-12-22 and a locked test (PI-8 of `walk-page-changes`) still say these four lists scroll normally.

## Direction

Launch Phase 17, the UX polish pass ([`PLAN_GET_TO_LAUNCH.md`](PLAN_GET_TO_LAUNCH.md) section 3). David: "it would be cool if when we get down to where the facts start to scroll, we take over and set the scrolling like it does on the main pages." This makes the version he tried the ordinary behaviour.

## Product Intent

- PI-1 [increment 1]: In Liked Facts, approved Submissions, a creator's Facts tab and facts-only search results, at their ordinary addresses, once the facts are at the top each swipe, wheel click, trackpad flick, or arrow, Page or space key moves exactly one fact, on a phone, a phone held sideways, a tablet and a computer.
- PI-2 [increment 1]: Above the facts the page scrolls normally. A scroll begun there keeps its momentum, and if it stops among the facts it settles on the nearest one, never forced back to the first.
- PI-3 [increment 1]: A swipe, wheel click, trackpad flick or key outward from the first or last fact is the ordinary page from that same gesture and is not pulled back: what is above the list, and Load more and the foot of the page, stay reachable; facts brought by Load more carry on in order, one at a time. No blank space is added after the last fact.
- PI-4 [increment 1]: On these four lists, touch with comments open moves between facts as on the Facts page. With reduced motion enabled, the next fact is placed immediately, without a glide.

## Must Not Change

- MNC-1 [increment 1]: Mixed search results and "More facts you'll like" scroll normally and settle on nothing.
- MNC-2 [increment 1]: The Facts page moves as today: one card per gesture, its first and last card behaviour, its bars sliding away on a phone held sideways, and "Show them anyway".
- MNC-3 [increment 1]: These lists keep the Facts page's card with its picture, no rank number, and their order. A creator's page opens on the tab it opens on today.
- MNC-4 [increment 1]: While comments are open, wheel and keyboard scrolling remain free and automatic settling stands aside. A single fact scrolls normally. A zoomed page remains free to pan, and an open dialog keeps its own scrolling without the list moving behind it.

## Settled Decisions

- **Scope** is David's, 2026-12-23, after trying it: "q5 keep it on all four lists". It replaces, for these four lists only, the 2026-12-22 decision that they "scroll as their page does".
- **The locked PI-8 test is amended for those four lists only.** It keeps every other assertion about them (the card, its picture, no rank, the sideways fit), and keeps the normal-scrolling assertion for mixed search and "More facts you'll like". PI-8's text in `PLAN_WALK_PAGE_CHANGES.md` stays as approved history; the new plan and `decisions.md` carry the change.
- **One movement, two kinds of page.** The gesture engine becomes one module. What differs is declared by the page, not copied: where the fixed bars end, whether bars slide away, and whether the list's two ends are open (these lists) or behave as the Facts page's do. The Facts page's behaviour is held by its existing browser suite, which is not edited in this work.
- **An old preview link** opens the ordinary page; `oneFact` is ignored.
- **Touch with comments open** behaves as on the Facts page, as in the try-out.
- **The affected surface**, from `git grep -ln "one-at-a-time\|oneFact\|trialList"`: the prototype folder, `FactCardList.tsx`, `Library.tsx`, `SubmissionsPanel.tsx`, `CreatorPage.tsx`, `Search.tsx`, its browser spec and `lanes.json`, and the registry row.
- **Which lists take part is chosen by the caller.** Grouped and facts-only search share `GroupItems`, so the choice is made on the facts-only page, never by row type. A list that says nothing scrolls normally.
- **The prototype's questions file and ledger are removed** once their content is in this plan and `decisions.md`; the registry row points at `components/facts/hero/`.
- **Now:** the four lists. **Next:** none. **Never:** a list that traps the reader.
- **Tier:** production phase, product. No schema, auth, payment or sensitive subsystem.

## Proposed Design

A fact's resting place is just below the page's own bars, or the foot of the page where the page ends before the fact can get there; which fact is nearest, whether the reader is at an end, and where a glide lands all read that same place. On the four lists a gesture's owner is decided once, when it starts: above the first resting place, past the last, or outward from an end, it is the browser's to its finish. A touch that begins within a swipe's least travel (40 px) of the first resting place counts as at the first fact, as on the Facts page and in the try-out; further above, it belongs to the page. Nothing settles under a finger or a held mouse button, on a zoomed page or behind a dialog, and once the reader has left the list a late picture moves nothing.

The Facts page keeps the behaviour of its own that these lists do not take: a swipe that starts above brings the first card to rest, the first whole card steps to the second, and there is room below the last card for it to rest.

## Admin/User UX Impact

Movement only. No copy, control or state changes. The help and manual pages do not describe scrolling today, and need nothing new; `public-site-and-sharing.md` (*One fact card everywhere*), `glossary.md` where it restates the old rule, and `decisions.md` are updated.

## Testing Plan

- **Acceptance** (`e2e/acceptance/factListOneAtATime.spec.ts`, acceptance job), with real touch, wheel and key input at ordinary addresses, waiting for the page to stop before judging where it stopped. PI items on all four lists; sizes as PI-1 lists them. An arrival's nearest fact is identified independently of the list; departure is proved both where there is room below the last fact and where it already rests at the page's foot; a trackpad is the recorded one in `e2e/fixtures/windowsChromeWheel.json`; reduced motion is told from a glide as `factsPhone.spec.ts` does. MNC items on the pages they name. Items that hold today start `required`; PI-1 to PI-4 start `pending`.
- **Browser suite**: the try-out's checks move to the ordinary addresses, adding arrivals just inside and just outside that 40 px, one outward gesture (never two) at each end, a fast flick back from the foot of the page, the last fact where the page ends too soon for it, Load more continuing the sequence, a trackpad's inertia tail, and touch on a tablet and on a phone held sideways. `factsPhone.spec.ts` passes unedited.
- **Unit**: the existing gesture-arithmetic tests pass unedited.
- **UAT**: the one judgement in the Summary.

## Implementation Steps

1. The acceptance PR: this plan, the manifest, the tests, and the PI-8 amendment with both assessors' agreement.
2. Increment 1: the shared movement, the four lists, removal of the try-out, and the document updates.

## Risks and Mitigations

- **Merging two copies could disturb the Facts page.** Its browser suite, which records the bugs fixed there on real devices, must pass unedited, and MNC-2 is locked.
- **Safari's own scrolling can't be run here.** David tried this movement on his phone and kept it; the UAT step confirms the final version there.
- **Timing-sensitive browser checks.** They run in the lane that has a runner to itself, or judge only a page that has stopped.

## Questions for David

None.

## Definition of Done

- No item is `pending`, and the locked PI-8 test, as amended, passes.
- No running product code reads the preview switch or offers a preview link, and one module holds the movement.
- The decision is replaced in `decisions.md`, and the four ordinary addresses are checked live on the dev site.
