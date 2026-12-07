# Facts page on a phone: the hero card — prototype, version 1

Issue #1673. Prototype phase, `main` regime (declared Q14: 1, 2026-12-06;
registry PR #1674). A short plan: these four items are the whole plan
(`.agents/PLANS.md`). Questions file:
`artifacts/overhype-me/src/components/facts/hero-prototype/questions.json`;
shortcuts ledger beside it, `LEDGER.md`.

## 1. The design question

On a phone, does one large **hero** fact at the top, with the list flowing into
it as you scroll, make reading facts more fun — and make you want to Overhype
one or share it — compared with today's list of compact cards?

The questions file asks David, after using it:
1. Does the hero card make you want to stop and read the fact? (scale 1–5)
2. Does the snap-and-settle feel right while scrolling, or does it fight you? (choice: feels right / too sticky / too loose / jarring)
3. Is about half the screen the right size for the hero? (choice: smaller / right / bigger)
4. Does tapping a lower fact to make it the hero feel natural? (choice: yes / no / sometimes)
5. With your own Overhype on the card, do you want to share it more? (scale 1–5)
6. Picture on the left or on the right? (choice: left / right / no preference)
7. Anything else? (free text)

The version is answered when David has answered all seven (Q19: 1 — in chat).

## 2. The hypothesis it tries

A **snapping list** whose top slot is the hero:

- **The top slot** is the visible space just below the sticky tabs and
  filter. The first fact in the list starts there as the hero.
- The list scrolls normally; when it comes to rest, the fact nearest the top
  slot snaps into it and is **drawn large** with a short settle animation
  (about 250 ms, scale and fade, skipped under reduced motion), while the
  previous hero returns to compact. The text is re-laid at its hero size
  rather than scaled, so it never re-wraps mid-zoom. **The hero is stable**:
  the size change is absorbed so the newly settled hero does not jump or flip
  to a neighbour, and the list order is always the server's — scrolling and
  tapping change the reading position, never the order.
- A comment draft survives a hero change (the existing shared expansion
  state).
- The hero takes **about half the screen height**, laid out side by side
  (David, 2026-12-07): **the picture fills one side of the card, running most
  of its full height** (about 45% of the width, cropped to fit); the other side
  carries the fact in the visitor's name, its rank badge on ranked tabs, its
  hashtags, and the existing action row (react, comment, share, Overhype me).
  David said either side would do, so the prototype offers both: a small
  "Picture: left | right" switch at the foot of the list (remembered in the
  browser, right by default, so the fact's first words start at the left
  edge) lets him choose by using it.
- **One or two compact facts peek below it** — today's compact card, with its
  "More" control replaced: **tapping a compact fact scrolls it to the top and
  makes it the hero**.
- **The picture**, in order: the signed-in member's own most recent finished
  Overhype of that fact **of themselves** (Q17: 1 — an Overhype of a friend or
  a pet never replaces it); else the fact's gag example (the male example, as
  the fact page shows); else a **placeholder image** (Q18 — every fact will
  have an example by production; the placeholder stands in on the dev site,
  where 6 of the top 40 G.O.A.T facts have one). The choice is made on the
  server, from the stored records, for the facts on screen: the newest
  finished, live Overhype whose recorded subject is the member (an older one
  with no recorded subject counts only when its stored render mode marks it a
  picture of a person, so an older pet picture stays out), so a newer picture of a friend never hides an older one of
  them, and no recent-pictures cap can miss one.

## 3. The surface

- **Where:** the Facts page, `pages/Home.tsx`, on all four tabs — `/hot`,
  `/goat`, `/fresh`, `/discover` — at **phone width only** (below 768px),
  signed in or signed out. Desktop is unchanged (Q15: 1).
- **What stays:** the tabs and their addresses, real ranks from the server,
  the filter and hashtags, Load more, the seen list (a fact counts as seen when
  its text is on screen, as a compact card or as the hero) and the
  returning-visitor strip.
- **How it is reached:** no switch — at phone width the page *is* the
  prototype, since nothing is downstream of `main` before launch. The build's
  short SHA shows small at the foot of the list so David's feedback can name
  the version.
- **Proof it works, before David is asked (the machine lanes, scaled):**
  - `ci` — a server test of the picture choice on stored fixtures: an
    Overhype of the member wins over newer ones of a friend or a pet, and over
    more than twenty newer pictures; an older picture with no recorded
    subject counts only when it is of a person; then the example; then the
    placeholder. A component test: tapping a compact fact makes it the hero.
  - `scripted` — a Playwright run at a 390×844 phone viewport against a local
    stack: the hero fills about half the screen with at least one compact fact
    visible below it, with and without the returning-visitor strip; scrolling
    settles one stable hero; a tap promotes a fact; the hero's actions work;
    the three picture cases show, with the picture on each side; the
    four tabs still load, and desktop (1280 wide) still shows the two-column
    cards. Screenshots kept for the hand-back.
  - `live` — after the merge's sync, the dev site's `/hot` answers and the
    shipped bundle is the merged commit; read-only, no paid run.

## 4. What it leaves out

- Desktop (Q15: 1).
- A picker when a member has several Overhypes of one fact — most recent wins;
  a picker only if David misses one.
- Continuously zooming text as a fact flows up (text re-wraps when scaled);
  Reels-style full-screen paging (ruled out).
- Any change to ranking, tabs, filters or the server's lists.
- A feedback rail (Q19: 1); feedback comes in chat.
- Hardening: edge cases, security, performance and accessibility beyond what
  costs nothing. Shortcuts go in `LEDGER.md` as they are taken. The existing
  phone browser tests that expect expand-in-place change to the new
  interaction.
