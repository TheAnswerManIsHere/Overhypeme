# Plan — Facts page: one card, every screen

Workstream: to be opened at approval (follows #1673's hero card).

## Summary for David

1. **Problem.** The phone's hero card and one-card-at-a-time swipe exist only
   below 768px wide. Desktop still shows the old two-column grid, and a phone
   turned sideways (wider than 768px, under 450px tall) gets the desktop header,
   which takes about two thirds of the screen, with the "Report a Bug" and help
   buttons sitting on the cards.
2. **What you get.**
   - Desktop and tablet: the Facts list is one centered column of hero cards,
     picture included. One wheel flick, trackpad swipe, arrow key, Page Up/Down
     or space moves exactly one card. Trending Topics under the grid goes; the
     hashtag rail at the top stays.
   - Phone sideways (any screen 500px tall or less): the whole site uses its
     phone layout, as in portrait. On the Facts page the top bar becomes one
     slim row that slides away as you move down the list and comes back when
     you move up, with the bottom tab bar. "Report a Bug" and help move into
     that row, off the cards. The whole card, buttons included, fits between
     the bars when they show; the picture sits beside the text.
   - Wheel and keys leave the list at its ends (Load More, the footer) and
     scroll normally while a fact's comments are open.
   - Portrait phone: looks and swipes as today. One small gain everywhere: a
     fact's comment count updates the moment you post, as it does on desktop.
3. **What it leaves out.** The other lists that still use the old card
   (search, creator pages, Library) — next. No rotation lock: browsers don't
   allow one in a normal tab.
4. **Questions for David.** None open. Q3: 1 is built in: the slim row
   holds the logo mark, the four tabs, a filter button, # Tags, Search, "Report
   a Bug", help and your avatar. Signed in, the avatar opens Profile, where
   your name and credits are; signed out, it opens a small menu
   with your name and pronouns and Sign in.
5. **How you'll check it.** On desktop, wheel and arrow through the Facts
   list; on your phone sideways, swipe down and up through it; on your phone
   upright, confirm nothing changed.
6. **Costs and risks that are yours.** "Short screen = phone layout" applies
   to every page, not just Facts: any page viewed sideways on a phone (or in a
   desktop window under 500px tall) gets its phone layout. No paid runs.

## Problem

`useIsMobile()` (`hooks/use-mobile.tsx`) and Tailwind's `sm:`/`md:` variants
choose the layout on width alone. A landscape phone is 667–932 CSS px wide,
so it gets the tablet/desktop shell (65px top bar, 45px nav row) plus the
Facts sticky bar, and `Home.tsx` renders `FactCard` in a two-column grid.
David's screenshot (2026-12-08): the header took 591 of 921 device pixels; the
Sentry feedback trigger and the member help button overlap the first cards.
On desktop the Facts list never uses the hero card (`isPhone ?
<HeroFactList> : grid of <FactCard>`).

## Direction

Product strategy's "made about a friend" loop puts the personalized fact and
its picture first; #1673 made the hero card the Facts page's unit on a phone.
This increment makes the hero card and one-card movement the Facts page's
only presentation on every screen, and makes a short screen a phone.

## Product Intent

- On every screen the Facts list is a column of hero cards that moves one card
  per gesture (touch swipe, wheel/trackpad gesture, or key), and the card at
  rest sits just below whatever header is showing.
- A screen 500 CSS px tall or less is treated as a phone everywhere in the
  site, and on the Facts page its header hides while the list moves down and
  shows when it moves up, so a resting card has the full height.
- The floating "Report a Bug" and help buttons never cover a resting card on a
  short screen.

## Must Not Change

- A portrait phone (narrower than 768px, taller than 500px): every page lays
  out, and the Facts list swipes and glides, exactly as on `main` at
  `950cb35`, including Issues #1728 and #1730's behaviour.
- The server's order of facts; tabs, filter, tags, Load More, the returning
  strip and the cold teaser behave as now.
- Each card keeps its rank, hashtags, picture choice (`heroPictures.ts`),
  action row and comments.
- Free scrolling above the first card and below the last.
- Reduced motion: cards are placed, never glided; no header slide animation.
- Pages other than Facts change only by the short-screen rule.

## Settled Decisions

- **Supersedes #1673's Q15: 1** ("phone only; desktop keeps its two-column
  full cards", David, 2026-12-06), by David's request of 2026-12-08.
- **Q3: 1** (David, 2026-12-08): the slim landscape row holds the logo,
  the four tabs, a filter button, # Tags and the avatar; the name chip and
  credits are reached from the avatar.
- **Q1: 1** (David, 2026-12-08): desktop is one centered column with
  one-card movement. **Q2: 1** (David, 2026-12-08): short screens get the
  phone layout with a hide-on-scroll slim row.
- **No orientation lock.** MDN's compatibility table for
  `ScreenOrientation.lock()` reads "Safari on iOS – No support"; Chrome
  Android locks only in fullscreen. Not pursued.
- **"Phone" is one media condition, defined once**: `(max-width: 767px),
  (max-height: 500px)`. Tailwind's `sm`, `md` and `lg` variants are all
  redefined in `src/index.css` with `@custom-variant` to their usual
  min-width **and** `min-height: 501px`, so a short screen of any width sees
  exactly the class set a portrait phone sees — never a mix (`lg` included:
  a desktop window 1100px wide and 450px tall must not get Library's `lg:`
  grid under phone navigation; Astra C2). The reverse variants follow the
  same condition: `max-sm` is redefined as `(max-width: 639px), (max-height:
  500px)` (`git grep -h -o "\bmax-\(sm\|md\|lg\|xl\):" -- src` → 3 ×
  `max-sm:`, all in `ShareModal.tsx`; Astra verified `max-sm` is not changed
  by redefining `sm` in Tailwind 4.2.1). Any other `max-*` breakpoint
  variant is redefined the same way should one appear.
- **Specialised short-landscape rules are kept, not overridden.** The meme
  builder chooses its side-by-side arrangement in JavaScript
  (`useWideBuilderLayout.ts`, `chooseBuilderLayout`, Issue #850) and uses one
  breakpoint class in the whole directory (`git grep -c
  "\b\(sm\|md\|lg\):" -- components/meme-builder` →
  `parts/MyImagePicker.tsx:1`), so its sideways layout is unchanged.
  `useDesktopModality` is pointer-based (`(hover: hover) and (pointer:
  fine)`), not size-based, and is untouched.
- **Affected-surface inventory** (run 2026-12-08 at `950cb35`, in
  `artifacts/overhype-me`): `git grep -h -o '\bsm:' -- src | wc -l` → 186;
  `\bmd:` → 164; `\blg:` → 20. Raw width queries: `git grep -n
  "768\|min-width\|max-width: 767" -- src` → `index.css:151`,
  `index.css:162`, `hooks/use-mobile.tsx:7`, `MemberHelpPanel.tsx:16`
  (`(min-width: 1024px)`). JavaScript `matchMedia` calls outside `ui/`:
  `use-mobile.tsx`, `MemberHelpPanel.tsx`, `useDesktopModality.ts` (pointer),
  `lib/motion.ts` (reduced motion). All `sm:`/`md:`/`lg:` classes follow the
  redefined variants with no per-site edit; the four size-based raw queries
  (both `index.css` rules, `use-mobile.tsx`, `MemberHelpPanel.tsx`) gain the
  same height condition. `GlobalSearchBox` and `ImageCard` read
  `useIsMobile()` and follow it.
- **The hero card keeps what the desktop card does today** (Astra C1).
  `FactCard` closes comments on Escape and updates its comment count the
  moment one is posted, reverting on failure (`FactCard.tsx`, lines 51–64,
  128, 189); the hero card gains both, on every screen — the count fix
  reaches a portrait phone too, which changes no look or swipe. `FactCard`
  shows every hashtag; the hero card shows three. From `md` up the hero card
  shows them all (wrapping); a phone keeps three. `FactCard` stays as is for
  Search, creator pages and Library.
- **The desktop wheel needs its own handler.** Today a wheel scroll snaps to
  the *nearest* card after 140ms idle (`HeroFactList.tsx`, `onScroll`), so a
  single wheel notch (~100px) snaps back to the card it left. One wheel
  gesture must instead move one card, as a swipe does.

## Proposed Design

### The phone condition (`src/index.css`, `hooks/use-mobile.tsx`)

- `@custom-variant sm (@media (min-width: 640px) and (min-height: 501px));`
  and the same for `md` at 768px. The two raw `index.css` media rules for
  `#sentry-feedback` and the analytics notice move to the shared condition.
- `useIsMobile()` reads `(max-width: 767px), (max-height: 500px)`. Its name
  stays; its purpose line says "phone layout", not "phone width".

### The list (`pages/Home.tsx`, `components/facts/hero/`)

- `Home.tsx` renders `HeroFactList` on every screen; the desktop grid branch
  and the desktop Trending Topics box are removed. The loading skeleton
  becomes hero-card-shaped in one column. The list section is
  `max-w-[680px] mx-auto` from `md` up.
- `HeroFactList` keeps its touch path unchanged and adds:
  - **Wheel.** A wheel gesture is a run of `wheel` events with gaps under
    200ms; `deltaY` is normalised to pixels (`deltaMode` lines × 16, pages ×
    the viewport height) and accumulated until it passes a threshold (about
    40px, tuned in implementation). Each new gesture is classified **before**
    the list takes it: one moving outward from the first card (up) or the
    last (down) belongs to the browser for its whole length, so the page
    leaves the list for the strip above or Load More and the footer below;
    any other gesture inside the list's range is the list's — the first
    threshold crossing decides the direction, `glideTo` moves one card, and
    every event of that gesture is `preventDefault`-ed, which also swallows a
    trackpad's inertia tail. A gesture that starts above the first resting
    place or below the last is the browser's.
    `ctrlKey` (pinch-zoom) wheels are ignored, and so is a wheel whose
    target sits in an element that can itself scroll that way (a menu, the
    filter's suggestions) — that element scrolls as now. A wheel gesture
    that begins inside a dialog, menu or suggestion popup stays with that
    surface for its whole length, at its scroll limits too; an event already
    `defaultPrevented` never starts list paging; and while a modal holds the
    page's scroll lock the idle snap does nothing, so closing a dialog
    returns to the same fact.
  - **Open comments release the list.** Comments expand in the document
    (`FactComments.tsx`, the feed variant), so while any card's comments are
    open, wheel and keys scroll the page normally and the idle snap is off;
    closing them glides to the nearest card. The touch path is unchanged. A pure function
    `wheelGestureTarget` holds the decision, beside `swipeTarget`.
  - **Keys.** ArrowDown/ArrowUp, PageDown/PageUp, Space/Shift+Space move one
    card only when focus is on the page itself or a non-interactive element
    — never on a button, link, input, menu or dialog, which keep their own
    keys (Space on a focused action button activates it); the same
    endpoint rule as the wheel applies; Home/End are left to the browser. Below the last
    card (Load More, the footer) and above the first, wheel and keys scroll
    freely, as touch does today.
  - The idle snap stays for scrollbar drags and anything else.
- `HeroFactCard`: from `md` up its width is the column's; on a short screen
  (`max-height: 500px`) both picture shapes go side by side (the landscape
  picture `object-contain` at 50% width) and the **collapsed** card —
  text, picture and action row together — is sized to `--hero-room`
  instead of `44svh`/`min-h-[300px]`, with the action row's 44px tap targets
  kept. On a short screen `--hero-room` is measured with the slim row and
  bottom tab bar **shown** — the tighter of the two states — so the whole
  collapsed card fits between visible bars in both states; hiding the bars
  frees the space for the next card's peek. Its resting place is computed
  for the state the bars are moving to (below), and a size change keeps the
  current fact by id, as today. Long text clips with the tap-to-read behaviour David accepted
  (#1673 Q22). Opening comments grows the card exactly as on a portrait
  phone; nothing is clipped to keep the height.

### The short-screen header (Facts page only)

- A hook `useShortScreen()` (`max-height: 500px`) and a context
  `HeaderVisibility` provided by `Layout`: `shown | hidden`. On the Facts
  page on a short screen, `HeroFactList` sets it from each movement's
  direction (down the list → hidden; up → shown; above the first card →
  shown) **before** computing the resting place, and `slotBottom()` reads the
  header's height in the state it is going to, so a glide's target never
  moves under it.
- The phone header, the Facts sticky bar, the bottom tab bar, the help button
  and the Sentry trigger slide out (transform, 180ms; none under reduced
  motion) when hidden. The slim row replaces the phone header and Facts bar
  on a short screen: per Q3.
- The slim row (Q3: 1): the logo mark, the four tabs, a filter button
  (opens the existing `ListFilter` under the row), # Tags, Search (opens the
  existing `GlobalSearchBox`, as the phone header's search icon does),
  "Report a Bug" (the Sentry trigger attached to a button in the row with
  Sentry's `attachTo`), help (the existing `MemberHelpControl`), and the
  account button: signed in, the avatar opens Profile, as on a phone today;
  signed out, a small menu with the existing `NameTag` editor and Sign in.
  The floating Sentry trigger and help button are hidden on a short screen
  on the Facts page, so nothing floats over a card in either state.

## Admin/User UX Impact

Facts page on desktop, tablet and short screens as above. Loading state:
hero-shaped skeletons. Empty and error states unchanged. Every other page in
short landscape shows its phone layout. No moderation impact.

## Testing Plan

- Unit (Vitest): `wheelGestureTarget` table (direction, threshold, inside /
  above / below range, ctrl-wheel); the key filter (editable focus ignored);
  `useIsMobile` true for 844×390, false for 1280×800 and 1024×768.
- Existing suites unchanged and green: `Home.phone.test.tsx`,
  `Navbar.phone.test.tsx`, `swipeTarget.test.ts`, the e2e smoke shards.
- `Home.phone.test.tsx`'s desktop-full-cards assertion is replaced by
  desktop hero cards; its portrait requirements are kept.
- E2E, all in `e2e/factsPhone.spec.ts` (already in CI's `e2e:screens`
  selector): its "desktop keeps two columns" expectation is replaced; its
  portrait cases are kept unchanged; new cases: at 1280×800 one wheel
  event of deltaY 100 brings card 2 to its resting place, ArrowUp returns to
  card 1, a burst of wheel events with an inertia tail advances exactly one
  card and a separate burst advances one more, a burst landing on the last
  card stays there until a new downward gesture reaches Load More,
  a wheel at the scroll limit of an open Share dialog leaves the fact behind
  it in place, the slim row's "Report a Bug" button opens Sentry's form
  while the floating trigger is hidden, a wheel up at the
  first reaches the top, a wheel over open comments scrolls them without
  moving card, Space on a focused action button activates it; the grid's
  `fact-card` testid is absent; at 844×390 (touch) a swipe
  up hides the header (its box above the viewport) and rests card 2 at the
  top, a swipe down shows it again, and neither the help button nor the
  Sentry trigger intersects the resting card, and the resting card's action
  row is fully inside the viewport with the bars shown and hidden, for a
  portrait and a landscape picture; the slim row's Search, account and
  Sign-in entries open what they open on a phone; rotating 390×844 → 844×390
  with a comment draft typed keeps the draft and lands on the same fact;
  Library and Profile at 844×390 and at 1100×450 show the bottom tab bar and
  no `md:`/`lg:` grid; the share dialog at 844×390 takes its phone
  placement; at 390×844 the
  existing phone assertions pass unchanged. `feedbackWidgetPlacement.spec.ts`
  extended to 844×390.
- UAT: desktop wheel and keys; iPhone landscape swipe down and up; iPhone
  portrait unchanged.

## Implementation Steps

1. Phone condition: `@custom-variant`s, raw queries, `useIsMobile`; tests.
2. List on every screen: `Home.tsx`, column width, skeleton; wheel and keys
   in `HeroFactList`; tests.
3. Short-screen card layout.
4. Header visibility context, slim row, floating buttons; e2e.

One PR.

## Risks and Mitigations

- **Redefining `sm`/`md` reaches all 44+ files.** Mitigated: portrait
  phones and screens over 500px tall see identical CSS (the extra condition
  is true for them); the change is only for short screens, which today get
  an untested mix. The e2e smoke shards run at their usual viewports.
- **iOS Safari lags fixed/sticky boxes during `scrollTo`** (#1728): header
  height is read from layout in its target state, never from its box.
- **Wheel hijack feels wrong to some desktop users.** Bounded to the list's
  range; above and below it scrolls freely.

## Questions for David

None open. Q1, Q2 and Q3 are answered (Settled Decisions).

## Definition of Done

All tests above green in CI; the e2e spec's three viewports pass; portrait
phone suites unchanged; UAT run by David.
