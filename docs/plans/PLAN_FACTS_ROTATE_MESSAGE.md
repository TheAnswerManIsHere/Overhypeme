# Plan — Facts page: "Turn your phone upright" on a phone held sideways

Workstream #1738, the increment after PR #1750 — Facts page: one hero card on every screen — desktop column and a phone held sideways. Scope agreed by David on 2026-12-09 ("approved"), Q6: 1.

## Summary for David

1. **Problem.** On a phone held sideways, the hero cards are squeezed into the little height Safari leaves. They come out too short, and text gets drawn over other text (T5 of the last UAT).
2. **What you get.**
   - **The message:** on a phone held sideways, the Facts page shows "Turn your phone upright to see the facts" with a rotate icon where the list would be.
   - **The top row:** the slim row with the tabs, filter, tags, Search, help and account stays at the top and keeps working.
   - **The way past it:** under the message, "Show them anyway" shows the facts as the cards look on an upright phone: a phone-width column, centred, scrolling freely, with no one-card snapping. Your choice lasts until the tab is closed, so turning the phone back and forth doesn't bring the message back.
   - **Turning the phone upright:** brings back today's upright page exactly.
   - **Where it appears:** only on a phone. Never on an iPad, in any window size, and never on a laptop with a short window, which keeps the layout it has today.
   - **Turning the phone sideways part-way down the list:** brings the message into view at the top. You are not left at the page footer.
3. **What it leaves out.**
   - The three scrolling bugs (#1751, #1752, #1753), which are being fixed separately.
   - Every other page held sideways keeps the layout it has now.
   - An iPhone set to "Request Desktop Website" for this site gets no message, and keeps today's sideways layout (Q7). In that mode it presents itself the same way an iPad does, and the simple, safe check can't separate them.
4. **Questions for David.**
   - **Q7:** May an iPhone using "Request Desktop Website" keep today's sideways cards, possible cramped or overlapping text included, with no rotate message and no "Show them anyway" view?
     1. Yes: accept this narrow exception for now, so an iPad can never get the message.
     2. No: then the iPad check has to be rethought before building, and there is some risk an iPad in Private Browsing sees the message.

     **Recommendation: 1.** Desktop-website mode on a phone is rare, and it was set deliberately. "Never an iPad" is the firmer promise.
5. **How you'll check it.**
   - **iPhone, fresh tab:** scroll a few cards down upright, then turn sideways. The message is in view at the top, and the slim row works.
   - **"Show them anyway":** tap it and scroll through a few facts.
   - **Turning back and forth:** turn the phone upright and back. No message the second time.
   - **iPad:** sideways and upright, in a normal tab and a Private Browsing tab: the message never appears.
6. **Costs and risks that are yours.** Q7's exception: an iPhone in desktop-website mode keeps the cramped sideways cards T5 failed on.

## Problem

PR #1750 gave a phone held sideways (any screen 500px tall or less) the phone layout, with the Facts cards sized to fit the room under the slim row. In Safari on an iPhone held sideways, with its address and tab bars showing, that room is too small for a hero card. A two-line fact's second line was drawn under its hashtags (UAT T5, 2026-12-09, filed as #1754 and closed as moot by this increment). David: "I'm not sure how we're going to use such a small amount of vertical space effectively, especially if we're trying to show a vertically oriented hero image without making it tiny."

## Direction

On a phone held sideways, the Facts page shows a message in place of the list, with a way past it (Q6: 1).

## Product Intent

- **The message:** where the list would be, a centred "Turn your phone upright to see the facts", with a small rotate icon, and beneath it a "Show them anyway" control.
- **The slim row** stays at the top, visible, so the tabs, filter, # Tags, Search, Report a Bug, help and account still work.
- **"Show them anyway"** shows the facts as the upright-phone hero cards, at their upright-phone size, in a phone-width column centred on the screen. The page scrolls freely: no one-card movement, no snapping, no fitting a card to the short room, and the slim row stays put. The choice holds until the tab is closed, so turning the phone back and forth does not bring the message back.
- **Turning upright** gives exactly today's upright phone page, whatever was chosen.
- **It appears only on a phone held sideways.** Never on an iPad (any window size, Split View included), never on a laptop or desktop window however short, and never on an upright phone whose keyboard has shrunk the visible page.

## Must Not Change

- **The upright phone,** exactly as now (UAT R2 passed on 2026-12-09).
- **The desktop and tablet column.**
- **A short window that is not a phone held sideways,** such as a laptop window 500px tall or less. It keeps PR #1750's Facts behaviour: the slim row that hides while moving down, and fitted cards.
- **Every other page's short-screen phone layout** (UAT T7).
- **The server's fact order;** tabs, filter, tags and Load More.
- **Reduced motion.**

## Settled Decisions

- **Q6: 1 (David, 2026-12-09):** a message plus a way past it. Message-only was rejected because WCAG 2.1 SC 1.3.4 (Orientation) forbids restricting content to one orientation unless that orientation is essential.
- **"Phone held sideways" is a device fact, not a viewport fact** (Astra's scope concern C1). The trigger needs all three of these signals:
  1. **A coarse primary pointer** (a touch screen).
  2. **A phone-sized device:** the screen's short side is 500 CSS px or less. iPhones report 320–440 and every iPad 744 or more.
  3. **The device turned landscape,** read from the screen's orientation rather than the viewport's.

  **One explicit exclusion on top of these: an iPad never qualifies, whatever it reports** (Astra, round 1). Safari's advanced fingerprinting protection alters screen readings for devices outside its small-screen category. It is on in Private Browsing and can be turned on for ordinary browsing. In WebKit's current source, `LocalFrame::screenSize()` then returns the viewport configuration's minimum layout size on iOS, so an iPad in a small window could report a phone-sized screen. The exclusion recognises an iPad in both its browser identities:
  - **its mobile identity:** the user agent contains `iPad`;
  - **its desktop identity,** which iPadOS Safari presents by default: the user agent says `Macintosh` and the device reports more than one touch point (`navigator.maxTouchPoints > 1`). A real Mac reports 0.

  The cost is that an iPhone set to "Request Desktop Website" presents the same desktop identity and gets no message. It keeps PR #1750's sideways layout, the safe failure. No general device-detection library is used.

  Why each matters:
  - **Screen size, not viewport,** normally excludes an iPad in any window, Split View included, because the screen object reports the iPad's own dimensions. Fingerprinting protection is the exception, so the explicit exclusion above is what guarantees it.
  - **Screen orientation, not the viewport's aspect,** excludes an upright phone whose on-screen keyboard has made the visible page wider than tall. MDN notes that CSS `orientation` follows the viewport, so a keyboard can flip it.
  - **A short laptop window** has a fine pointer and a large screen, so it fails the first two signals.
  - **An iPad in any window,** fingerprinting protection included, fails the explicit exclusion.

  Where the orientation API is missing (Safari before iOS 16.4), the legacy `window.orientation` of ±90 stands in for it. On a device with neither, there is no message: the safe failure is the current behaviour, not a wrongful message.
- **The trigger is the Facts page's own condition and redefines no breakpoint.** The global short-screen rule (`sm`/`md`/`lg` with `height > 500px`, `useShortScreen`) is untouched, so T7 and every other page are unaffected.
- **The choice is kept in `sessionStorage`,** which lasts for the tab's life across reloads and navigation. It needs no account preference and no server change.
- **The choice only matters while the phone is sideways.** Upright, the page ignores it and is today's page.
- **Now:** the message, the way past it, and the free-scrolling upright-size cards behind it. **Not this increment:** #1751, #1752, #1753 (their own bugfix session). **Ceremony:** production-phase product feature; this plan, Astra's review, the build, Codex code review, then David's UAT.

## Proposed Design

### The condition

The condition is a hook beside `use-mobile.tsx`'s, read on the first render like `useIsMobile` (so a sideways phone never paints the list first). It re-reads when the screen's orientation changes or the window resizes. Its decision is a pure function of the three signals plus the user agent and touch-point count. That makes each case a unit-testable input:
- phone sideways;
- phone upright;
- phone upright with the keyboard open;
- iPad in a full or small window, in both browser identities, including one reporting a phone-sized screen under fingerprinting protection;
- iPhone in desktop-website mode;
- short laptop window;
- no orientation API.

These tests prove the decision's logic, not what Safari actually reports. The inputs assumed for an iPad under fingerprinting protection come from WebKit's source, and only the explicit exclusion depends on them.

### The Facts page (`pages/Home.tsx`)

There are three states while the condition holds:

1. **Message state** (sideways, no choice kept). The slim row renders as today, and its bars stay shown: the list's hide-on-scroll never arms. In the list's place is the message. The returning-visitor strip, the skeletons, the error, the empty state, the list and Load More are **not mounted**. The strip is unmounted rather than hidden, because mounting it uses up its once-per-session appearance. Query state (tab, filter, tags) is untouched, so the message sits over the same address the visitor arrived at. **Entering the message state brings the message and "Show them anyway" into view below the slim row**, including when the visitor was already scrolled down the upright list and then rotated. Rotation changes no route, so the app's scroll reset doesn't run, and a short message under a page scrolled for a long list would otherwise leave the reader at the footer (Astra, round 1).
2. **Bypass state** (sideways, choice kept). The section renders as today, with the strip, loading, error, empty, the list and Load More, but the list is in its free mode (below), in a column no wider than an upright phone, centred.
3. **Upright, or not a phone.** Today's page, with no change.

The welcome screen's precedence is unchanged: a first-time visitor without a name gets the welcome screen whatever the orientation.

### The list in free mode (`components/facts/hero/`)

Free mode is a whole mode of `HeroFactList`, not a disabled swipe:
- none of its gesture handlers (touch follow, wheel, keys), its idle snap or its resize repositioning act;
- it never hides the bars, and any `data-chrome` it set is cleared on entering free mode and on unmount;
- it publishes no `--hero-room`.

`HeroFactCard` in free mode renders its upright layout, not the short one: the short body's fitted height and the landscape picture's room cap both lift, and the card sizes itself as it does on an upright phone. The invariant is that **no card in free mode depends on the viewport's height to lay out**, which is what made T5 fail. Choosing the upright composition is not enough on its own: today it sizes the portrait picture at `44svh` (min 300px) and the wide card's text block at `24svh` (min 165px), and both shrink with a sideways viewport. In free mode those heights come from the device's upright height, the screen's long side. So both picture compositions stay upright-sized however much height Safari's bars leave. The rest of the card is unchanged: rank, hashtags, picture, actions, comments.

### The message

A short block centred in the space below the slim row, with:
- the rotate icon (decorative);
- the sentence, as text;
- "Show them anyway" as a button, since it changes the page rather than going anywhere.

It is styled to the brand tokens (the `overhype-design` skill) and has no animation. Under reduced motion it is the same.

## Admin/User UX Impact

- **Visitors and members on a phone held sideways:** the message, with the way past it.
- **Everyone else:** no change.

There is no admin surface.

## Testing Plan

**Unit tests:**
- **The decision function**, on every case named under *The condition*: the three device exclusions, the keyboard case, and the missing-API fallbacks.
- **Home:**
  - a sideways phone with no choice kept shows the message and mounts no strip and no list;
  - tapping "Show them anyway" stores the choice and shows the list in free mode;
  - a kept choice skips the message;
  - upright ignores the choice.

**Browser tests** (Playwright, at 844×390 with touch and a phone-sized screen, beside `factsPhone.spec.ts`):
- the message and the slim row's controls work: a tab switch keeps the message;
- "Show them anyway" gives freely scrolling cards. A touch swipe moves the page by the finger's distance and does not snap to a card. No card's text is overlapped by its hashtags or actions;
- rotating to upright gives today's upright list; rotating back shows no message;
- a reload keeps the choice;
- a fine-pointer 844×390 window gets PR #1750's short-screen behaviour unchanged. The existing short-screen cases move to this non-touch window;
- an iPad held sideways never shows the message: a full screen (1180×820, touch, iPad user agent), and a small window whose screen reads phone-sized (as fingerprinting protection could make it) in both the mobile and the desktop identity;
- rotating to sideways after scrolling several cards down the upright list puts the message and "Show them anyway" in view.

The cases go in `factsPhone.spec.ts`, which the `e2e:screens` command (the E2E Smoke shards in CI) already selects by name.

**Regression:** the existing portrait-phone suite (R1) and desktop cases run unchanged.

**UAT:** T5 again on David's iPhone (the message, the slim row, "Show them anyway", rotating), and a check on his iPad that the message never appears.

## Implementation Steps

1. The decision function and hook, with unit tests.
2. Free mode in `HeroFactList` and `HeroFactCard`.
3. The three states in `Home.tsx`, with the message.
4. Browser tests, and the existing short-screen cases moved to the non-touch window.

## Risks and Mitigations

- **A device reports odd screen dimensions,** for example under browser zoom. The short-side threshold of 500 sits between the largest phone (about 440) and the smallest iPad (744), so zoom would have to shift a reading by more than 10% to cross it.
- **Fingerprinting protection or a future Safari changes what an iPad reports.** The explicit exclusion doesn't depend on screen readings, so it holds whatever the screen reports. David's UAT on his iPad, including a Private Browsing tab, is the real-device check.
- **An iPhone in desktop-website mode gets no message.** Recorded in the Summary under what it leaves out.
- **Free mode's cards may be taller than the visible page with Safari's bars showing.** That is accepted: the page scrolls freely, and nothing is fitted or overlapped.

## Questions for David

- **Q7:** the desktop-website iPhone exception, as in the Summary. Astra and I both recommend 1. WebKit's desktop user agent says `Macintosh` for iPhone and iPad alike, and both report 5 touch points. So no check we found on that identity separates them without trusting screen readings, which fingerprinting protection can alter.

## Definition of Done

- The message appears on a phone held sideways and nowhere else, and "Show them anyway" gives freely scrolling upright-size cards for the rest of the tab's life.
- Every case in the Testing Plan passes in CI.
- Codex review returned on the merged head, and David's UAT is run.
