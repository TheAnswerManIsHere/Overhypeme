# One fact at a time in the other fact lists — version 1 (prototype phase, #2202)

Short plan for a prototype's first version (`.agents/PLANS.md`): the four items are the whole plan. Scope agreed by David 2026-12-23 (Q4: 1).

## 1. The design question

Does one fact per swipe still feel good on a page that has other content above and below its facts, or does it feel like the page grabbing the reader? David answers by using it on his iPhone and answering `one-at-a-time/questions.json` in chat.

## 2. The hypothesis

It feels good if the page scrolls normally until the facts arrive, and the way out at either end is always the ordinary scroll.

## 3. The surface

**Four preview links on the dev site**, opening the real pages with the real lists: Liked Facts and approved facts in Submissions (Library), a creator's Facts tab, and facts-only search. The movement is active only while the address contains `oneFact=1` and the reader is viewing one of the four lists. Leaving the preview restores ordinary scrolling at once, and going back to its link restores the trial. The creator link opens the Facts tab. Ordinary addresses keep today's scrolling, which W25's locked test (PI-8) requires, and the two can be compared on the same content. The switch works only on the dev site: a published build never has the movement, whatever the address.

**Arriving.** The page scrolls normally until the first fact reaches the top, just below the site's own bars. A scroll that began above keeps its momentum. If it stops among the facts, the nearest card settles into place, never forced back to the first. If it carries past them, the page stays where it was left.

**Among the facts.** Each swipe, wheel click, trackpad flick, or arrow, Page or space key moves exactly one fact, with the Facts page's own glide.

**Leaving.** Swiping down from the first fact, or on from the last, is the ordinary page from that same gesture, momentum included, so the filters above and Load more and the footer below are always one gesture away and never pulled back from. There is no added blank space after the last fact. Where the page ends before the last fact can reach the top, the bottom of the page is its resting place.

**Left alone.** With comments open, the wheel, the keys and the settling stand aside, and touch behaves as on the Facts page. A list of one fact, a zoomed page, and an open dialog scroll normally. With reduced motion on, a card is placed, not glided. A phone held sideways keeps its bars showing.

**How it is built.** The movement is its own copy in `artifacts/overhype-me/src/components/facts/one-at-a-time/`, reusing the Facts page's tested gesture arithmetic, so the Facts page's movement code is not touched. The one listing component takes an opt-in that only these four callers pass; on Search only the facts-only page passes it, never the grouped results, which share its code.

**Done when**, in scripted browser runs at phone, sideways-phone and computer sizes: all four lists step one fact at a time; a fast arrival can settle beyond the first; both exits stay out, with Load more and the footer reachable; with comments open the wheel and keys scroll freely; leaving a preview for an ordinary list and going back switches the movement off and on without a reload; without the switch nothing moves (the locked W25 test still passes); and on the dev site each link opens a list with enough facts to judge.

## 4. What it leaves out

"More facts you'll like", grouped search results, any change to the Facts page, publishing, and production hardening. The copied movement code is a ledger line: if David keeps it, the hardening plan merges the two copies and amends the approved decision and the locked test that say these lists scroll normally.
