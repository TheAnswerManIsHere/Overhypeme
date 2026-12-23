# Anything that scrolls looks like it does, and the two making pages are pages

Acceptance lock: required

Workstream: #1566 (Launch Phase 17), items W15, W14, W11 (with W4), W5, W9, W10, W16, and two leftovers of Issue #1731.

## Summary for David

**Problem.** Rows and panels scroll with nothing to say so, and the meme builder is a window over the fact page with scrolling areas inside each other, so getting back up is a fight.

**What you get.**
- Everything that scrolls inside a page, admin included, shows a fade and an arrow wherever there's more, and nothing where there isn't. The build refuses a scrolling area made any other way.
- The meme builder and the Overhype page are full pages with one scroll. X goes to the fact. Only the X row, the meme preview and the make button stay put, and the site's header, tab bar and footer aren't there.
- The make button is always in reach, with one line saying why when it can't be pressed. On the Overhype page it carries its cost.
- Your Hypium balance, Help and Report a Bug are in the top row of both. Going to Pricing and back still keeps everything.
- Someone Else in the meme builder asks for pronouns only when the fact's words use them (the Overhype page still asks for both). "Drag the photo to reposition" shows only when dragging does something.
- Interpretations sit side by side, each whole, with a small EXAMPLE band.
- Signed out, a make button goes straight to Create account.

**What it leaves out.** Sharing (next), any other change to admin screens, the drawing animations, prices.

**Questions for David.** None.

**Answered on my recommendation.**
- Does an admin screen's main panel count as "the page's own scroll"? Yes. It fills the screen and is that page's scroll, so it gets no cue; everything inside it does.
- A swipe up or down that starts on the meme preview: it scrolls the page, unless the photo itself can move up or down.
- A make button that fails: its message is brought into view, since you may be scrolled anywhere.
- Signed out, Overhype me on a card whose picture hasn't said the fact can be drawn: the app checks first, so a fact with nothing to draw still offers a meme instead of a sign-up.

**How you'll check it.** On your iPhone: make a meme and an Overhype, scroll to the bottom and back up, and tap X. Look at the photo row and the interpretations. Automated checks open every member and admin screen on our list, and the build checks the code everywhere.

**Costs and risks that are yours.** None. No paid AI run, no migration, no change to charging. One locked test from the upgrade work moves to another fact, as you agreed. This comes to you for approval, not started by itself, because it changes the way signed-out visitors reach Create account and who can open a making page.

## Problem

`FactDetail.tsx` mounts `MemeBuilderWizard` and `AiPictureFlow` as fixed layers inside the live fact page. The wizard adds a scroller, `Step2Image` a second, and the document behind is a third. On a phone the reader's swipe lands on whichever is at its end. The builder's fixed bar holds Public/Private and the watermark, covering controls (W4). Separately, scrolling areas across the app give no sign of scrolling on a phone, which hides scrollbars; only the Library's tab row and, in part, the Hypium history do.

## Direction

Launch Phase 17, David's ten-journey walk, second in his approved build order. This makes it true that a member can always see there is more, and makes things on one plain page.

## Product Intent

- PI-1 [increment 1]: Any area that scrolls inside a page shows a fade and an arrow at each edge with more beyond it and neither at an edge without, on member and admin screens, and stays right as its content loads, grows, shrinks or is scrolled.
- PI-2 [increment 1]: The My photos row in both making pages, and Profile's photo row, show that cue on a phone.
- PI-3 [increment 2]: The meme builder and the Overhype page are pages with one scroll, the page's own, and nothing of the fact page running behind them. Neither has the site's header, tab bar or footer: from the bottom, scrolling goes straight back up wherever on the page it starts, save on a preview whose photo moves that way.
- PI-4 [increment 2]: X on either page goes to the fact, and the unfinished work is there on coming back.
- PI-5 [increment 2]: Locked in view are the top row, the meme preview, and the make button with its one line; Public/Private and the watermark scroll with everything else; every control, the caption sliders included, has a name a screen reader can say and is clear of the locked parts when scrolled or tabbed to; a fade and an arrow above the button show while there is more below, and not at the end.
- PI-6 [increment 2]: While Make my meme cannot be pressed, one line beside it says why.
- PI-7 [increment 2]: The Overhype page's Make it says what it costs, or that it is free, and is there only while there is something to make.
- PI-8 [increment 2]: Both pages show the Hypium balance, which leads to Pricing and back with the work kept; Help and Report a Bug are in the same row, and nothing floating covers the make button.
- PI-9 [increment 2]: "Drag the photo to reposition" shows only when the photo can move in the chosen layout.
- PI-10 [increment 2]: Signed out, a make button on a card, in comments, on a fact's page or on a shared item goes to Create account without passing through the fact page.
- PI-11 [increment 3]: In the meme builder, Someone Else asks for pronouns only when the fact's words change with them, verbs included, and otherwise asks "What name should we use?".
- PI-12 [increment 3]: Fact Visual Interpretations are side by side on a phone, two or three across, each picture whole with a small EXAMPLE band on the card and in the larger view, under words that say to pick one and that these are examples; a tap opens the larger view with its Select button.

## Must Not Change

- MNC-1 [increment 2]: An unfinished meme or Overhype comes back exactly as left after Pricing, bought or not, tick included, with the control whose offer was opened on screen, clear of the locked parts.
- MNC-2 [increment 2]: `/facts/<id>/meme` and `/facts/<id>/overhype` keep working, with a named gag, Someone Else or a followed Overhype; a signed-out visitor who opens one arrives at Create account with its reason, and returns to it.
- MNC-3 [increment 2]: One press makes one thing, at the same cost. An Overhype whose answer was lost is retried as the same request, even if the balance has changed since; the same meme sent twice within a minute is still made once.
- MNC-4 [increment 2]: A signed-out visitor who asks to Overhype a fact with nothing to draw is told so and offered a meme.
- MNC-5 [increment 2]: The meme preview sits beside the controls wherever today's rule puts it there, stays in view as the page scrolls, and turning the screen keeps every choice.
- MNC-6 [increment 1]: The Facts page still moves one card per swipe, and a card's text still opens its fact.
- MNC-7 [increment 3]: The Overhype page still asks for a friend's name and pronouns whatever the fact's words.

- MNC-8 [increment 1]: Two tabs keep their own changes and refused photos, and going from one fact to another carries no unfinished work or photo across.
- MNC-9 [increment 1]: The saved meme has the caption, layout, crop and marks the preview showed.
- MNC-10 [increment 1]: Both making pages work by keyboard alone, in reading order, with focus in view; with reduced motion asked for, nothing added here moves by itself.
- MNC-11 [increment 1]: While the site is read-only its notice stays in view on both making pages however far they are scrolled, and the make button stays unavailable with its explanation.

The acceptance PR sets where each item starts from what its test actually does today; these last four are protections carried through every increment.

## Settled Decisions

- **Scope** agreed by David in words, 2026-12-23. His quotes are in the walk record (Issue #1566, comment 7966531187).
- **Outside the scrolling rule:** the page's own scroll, and boxes the browser draws and scrolls itself (`textarea`, native `select`). An admin screen's main pane is that page's own scroll: the shell is fixed to the screen and the pane fills it.
- **Affected surface, scrolling.** Oracle, run at `5ed7bee2` over `artifacts/overhype-me/src`, tests removed: `git grep -nE "\boverflow-(auto|scroll)|overflow-[xy]-(auto|scroll)|overflow:\s|style=\{\{[^}]*overflow"`. It returns 58 lines; one is a comment (`useFragmentScroll.ts`). No stylesheet sets `overflow`. The oracle finds what is written, not what scrolls, so the browser sweep below is the second one.
- **Six unused `components/ui` files** (`command`, `table`, `select`, `context-menu`, `dropdown-menu`, `scroll-area`) account for some of those lines; the same revision has no import of any. They are deleted rather than converted.
- **Affected surface, make buttons.** Oracle at `origin/main` `43e67db`: `` /meme`|/overhype`|overhypePagePath\(|makeYourOwn(Href|Destination)\( ``. Senders: `FactActionCluster` (2), `FactComments`, `FactDetail` (2 and its redirects), `MemePage`, `OverhypePage`, and `makeYourOwnHref`, which already goes straight to Create account. `FactExamples` is used by its test alone.
- **The cue's look** is the Library tab row's: a fade with a chevron over it, decorative, never a button and never in the way of a tap.
- **Pronoun test:** `wordsChangeWithPronouns` (`render-fact.ts`), on `main` since W30. **Can the photo move:** `coverPlacement` (`lib/api-zod/src/memeCanvas.ts`), the geometry that draws it.
- **The W17 locked test** "a meme about someone not yet named…" (`upgradeReturnMaking.spec.ts`) picks pronouns on fact 44, "Time waits for no one. Unless that person is {NAME}.", which PI-11 stops asking about. It moves to fact 48, "{NAME} does not sleep. {Subj} {waits|wait}.", every assertion kept, as an acceptance amendment both assessors agree to, in this feature's acceptance PR: it passes there before and after PI-11.
- **Escape** closes the meme builder today and keeps doing so, when no dialog or menu is open. The Overhype page has none and gains none.
- **Now:** the numbered items. **Next:** sharing (W21). **Never here:** redesigning admin screens, prices, animations.
- **Ceremony:** feature mode, production phase, full loop, product tier. No migration, no server change.

- **Start test, read off this plan:** the scope stands; the blast radius line is doubtful, since signed-out entry and who may mount a making form change, and a doubt fails it; no question is David's. So it goes to him for approval.

## Source-of-Truth Analysis

- **How an area scrolls:** the shared component, alone. The Library's own measurement, the Hypium history's sticky fade and Payment history's "Scroll inside the box" words go.
- **What the make button may do and costs:** the form that owns the request, as now. The locked button is that form's button, not a second one with its own idea of the state.
- **Where a make button leads:** one function, given the kind, the fact, sign-in and whether the fact can be drawn. Today three files build those addresses.

## Proposed Design

### The scrolling component (increment 1)

One component is the only place in the app that makes an area scroll, on either axis or both. It keeps what each caller has today: its size limits, element and role, ref (admin's section landing, moderation's return to top, the help panel's position), focus and swipe containment. Properties that matter:

- **It measures the content as well as the frame.** The Library's version watches only the frame, so a row that gains photos without changing width would never update. Late pictures and fonts count as growth.
- **The fade works on any surface.** Scrolling areas sit on at least four backgrounds, so it must not depend on the caller naming its colour correctly.
- **A tap or swipe on the cue reaches what is under it**, and the area takes no gesture from whoever owns it today. A fact card's text is a link, and the Facts list reads vertical swipes that start on it (`HeroFactList.tsx`).
- **A keyboard can scroll it.** An area with nothing focusable inside becomes focusable while it scrolls, and only then.
- **In a small area** (a fact card's text on a phone) the cue is small enough that the last visible line can still be read.
- **In a dialog that scrolls**, the Close button stays put and the cue is on the dialog's edge.

The generated Manual's code blocks and tables arrive as HTML, so the page that shows them puts them in the component after rendering; they are not left to a stylesheet.

### Enforcement (increment 1)

Two checks, because each misses what the other sees.

1. **`scripts/check-scroll-areas.mjs`**, in the style of `check-pricing-route.mjs` and run beside it in `build.yml`, fails on any scrolling style outside the component: utility classes with any variant or arbitrary form, inline styles, script-set styles and stylesheets, member and admin alike. It also fails on hiding one axis alone, which makes the browser scroll the other. Exceptions are single named lines with reasons: today the admin pane. Its own tests prove it catches each form.
2. **A browser sweep** over the accessibility inventory (`e2e/a11y/inventory.ts`), customer and admin, at phone and computer width with each entry's open states, as `buttonLabels.spec.ts` does. Any element that really can scroll and is not the page, a browser-drawn field or the component fails, told apart from content that is only clipped, as a thumbnail is. For each component the drawn fade and arrow, not a state it reports, are checked at the start, part way and the end. A new page is covered by having its inventory entry. The sweep proves itself on a made-up page with a bare scroller and a wrong cue.

The sweep cannot reach every state behind real data, such as a long moderation prompt; there the source check stands alone. Both are detection, not prevention.

### The pages (increment 2)

`/facts/:id/meme` and `/facts/:id/overhype` choose the making page before any of the fact page mounts, keeping what the two share: the fact read, its error screens, the identity gate, and a component afresh for each fact. The gallery, comments, related facts and ads do not run there. Each is a normal page outside the site's ordinary `Layout`: its own `main#main-content` for the skip link, a heading that takes focus on arrival, no dialog role and no focus trap.

- **One scroll.** The document scrolls. While a making page is open the maintenance notice stays in view, with the top row and the stacked preview directly under it. Today that notice is part of the page's flow and stays only because the builders scroll inside it, so it would otherwise scroll away and leave its gap.
- **The space the locked parts take is measured as it changes**, and the same measurements do two jobs: they leave real room in the page, so its first and last controls can be scrolled clear, and they set the document's scroll padding, so focus, a chosen Layout tile and a return land clear. Padding alone cannot make room that is not there. The foot's measurement includes the reason line, the phone's safe area and any notice above the button. Side by side, the preview takes no height from the controls. Leaving puts the document back as it was.
- **Coming back from Pricing** keeps W17's saved work and its way of returning. Every offer on either page has a place to return to that survives buying, including a photo's upload or retry control: today the Overhype form and the friend's upload have none for a refused photo. The return waits until that place exists and the locked parts are measured, then brings it into the open space between them, once. A member who has started moving is left alone.
- **Side by side** keeps `useBuilderLayout`'s choice. The preview sticks beside a controls column that is the page's own length, so a wheel anywhere scrolls it; the button is locked under the column and never over the picture. The tree stays the same across a turn, so nothing mid-upload is rebuilt.
- **A vertical swipe scrolls the page wherever it starts.** The builder's sliders refuse all native panning today; they and the sideways rows keep only their horizontal gesture, and a page swipe never changes a slider or the framing. Allowing vertical panning is not enough for that: the slider library moves the value on first touch of the track, before the direction is known, so a touch counts only once it is a tap or a sideways drag. The four caption sliders get their visible labels as their names. The preview takes a drag only along an axis its photo can move on, worked out from the picture it has actually loaded, so changing photo or layout changes the answer. The drag line follows the same answer. A photo that overhangs by less than a displayed pixel does not count as movable.
- **The top row** is the same on both pages: the balance (`CreditsChip`, already carrying W17's return), Help, Report a Bug, X. It fits at 320 px. The app's floating Help button is not drawn on these two routes, and the row's opens the same help. The first-visit privacy notice, messages and the sign-in failure banner sit above the locked button there, not over it.
- **The locked Overhype button** is in the page only while the form is: not while drawing, following an Overhype whose state is still being fetched, showing a result, not ready, or unverified. Today the form is drawn during that fetch while its draft is already set aside; the two use one answer. While a followed Overhype's first status is on its way the page says it is being checked; if that read fails it says it is trying again, or that the Overhype can't be found, with X there throughout. Neither ever sends or offers a new request. It reads "Make it" with the cost once the cost is known, "Try again" with no cost for a request whose answer was lost, and "Starting…" while sending. The permission tick and the cost sentence stay in the form's last step.
- **The one line** says why the button is disabled and is tied to it for screen readers. The meme builder's reasons: no photo chosen, no name given, the caption's font still loading or failed. A failed press puts its message, and any offer, in the form and brings it into view.
- **Existing tests that expect a dialog or a scrolling column** (`builderWideLayout`, `layoutStep`, `feedbackWidgetPlacement`, the a11y journeys, the wizard's unit tests) are changed to prove the same reach on a page. The locked W17 tests drive test ids that all stay.

### Signed out (increment 2)

Every sender uses the one function: signed in, or sign-in not yet known, to the making address; signed out, to Create account returning there. A signed-out Overhype needs to know the fact can be drawn. A fact's page knows. A card whose picture is one of the fact's examples proves it can, since examples and offered gags come from one rule. Otherwise the card reads the fact first, showing that it is busy, and if that read fails goes to the making address, which decides for itself as today. An answer that comes after the visitor has gone elsewhere moves nobody. A sign-in check that failed is not "signed out". Shared items keep their own rule for which page they lead to.

The making address keeps its redirect for a typed or emailed link, and draws none of the fact page on the way. With `GuestPhotoSignupPanel` and its test gone, no making form mounts for someone signed out; today `canStartBuilder` lets one through with a browser identity and relies on the redirect winning. The page that tells a signed-out visitor a fact has nothing to draw asks for no balance. A session that ends mid-way keeps today's behaviour: the draft stays and saving asks for sign-in.

### The small pieces (increment 3)

- **Pronouns.** The picker is hidden, not cleared: a kept draft or an Overhype's hand-off still carries its pronouns, and they are still saved with the meme. The words are the same either way.
- **Interpretations.** As many columns as there are gags, two or three (a fact has at most three, and one gag shows no step). A card's label, "Selected" and a gag with no example yet all fit at 320 px. The band is drawn over the foot of the picture on the page, never into the file, and is small enough that the gag reads. The style sample's big red EXAMPLE stays as it is.

## Admin/User UX Impact

- **Words.** Interpretations: "Pick one. These are examples of different ways to picture this fact, starring someone else; yours will star {who}." Meme button's line: "Choose a photo to make your meme.", "Give their name to make the meme.", and the font's existing sentences. Name only: "What name should we use?".
- **States.** The balance keeps its loading and failed states. While the cost loads or has failed, Make it is disabled and the line says so.
- **Admin.** Only the cue is added. Column widths, row heights and pane sizes do not move.
- **Member help and the Manual** change where they mention Back on the Overhype page, the builder's bottom bar, or giving pronouns for every meme about someone else (`docs/manual/help/making-memes.md`).

## Testing Plan

- **Locked acceptance tests**, one or more per item, driving the product at 390 × 844 with touch, and for PI-1, MNC-5 at computer width. PI-1 covers a member row, a member panel, a dialog and an admin table, each with content added after opening. PI-3 scrolls from the foot by a touch on the form, on a slider with Adjust the text open, and on the preview. MNC-1 returns to a refused friend's photo that is slow to come back, and to a place whose offer buying removed, and measures the place before anything clicks it. PI-10 watches each address on the way, since today's detour ends in the same place. MNC-6 swipes on a card's overflowing text itself. MNC-9 saves a recognisable picture and reads the saved file. MNC-11 has the notice arrive and go while the page is scrolled to its foot. MNC-3 holds back a followed Overhype's state and looks for a way to spend, then fails its first read and recovers. PI-3 looks for the site's header, tab bar and footer on both pages, on a phone and a computer, and for their return on the fact page. PI-5 finds the four caption sliders by name, moves them by keyboard, and swipes up from a slider's track with its value unchanged.
- **Browser:** the sweep; both pages at 320, 390, a sideways phone, a tablet and a computer, with the maintenance notice, the privacy notice and the keyboard's focus order; long and short photos in each layout for the drag line and the swipe.
- **Unit:** the component's edges under growth, shrinkage and rounding; the make-address function over kind, sign-in and drawable, unknowns included; the locked button's states; pronoun-free, pronoun and verb-only facts.
- **Regression:** W17's locked suite, the Facts page's swipe suite, `aiPictureFlow`, `authJourney`.
- **UAT, David:** his iPhone's own scroll on both pages, and whether the cue and the EXAMPLE band read well. iPhone Safari's toolbar and momentum are the one thing the machine lanes cannot reproduce.
- Runners as in `docs/tests/TESTING.md`; new specs are added to `lanes.json`, and nothing else in it or `build.yml` changes beyond the one check step, since another session is splitting that job.

## Implementation Steps

0. **Acceptance PR**, once PR #2178 has merged: this plan, its manifest, the locked tests, and the W17 test's move to fact 48.
1. **Increment 1:** the component, every area moved onto it, the unused files deleted, both checks, and the standing rule in `decisions.md`.
2. **Increment 2:** the two pages, the locked parts, the drag line, the top row, signed-out entry, the guest panel's removal.
3. **Increment 3:** pronouns and interpretations.

PR #2176 changes `AiPictureFlow` and the drawing screen; increment 2 starts from whatever has merged and changes nothing inside the drawing screen.

## Risks and Mitigations

- **Fifty-odd places change in increment 1**, and wrapping a scroller can upset a layout around it. The sweep opens each inventoried screen at two widths, the existing admin suites run, and the diff is one mechanical shape.
- **iPhone Safari** with a sticky preview, a fixed button and the keyboard open. The page uses the browser's own scroll and no scripted one, and David's phone check is the proof.
- **Scroll padding set on the whole document** could leak to other pages. It belongs to the making page's lifetime, with a test that leaves and measures.
- **Hiding fact-page work** could drop something the overlay kept alive, such as a comment being typed. W17 increment 3 keeps comments as drafts; the test goes from a half-typed comment to the builder and back.

## Definition of Done

- All twelve items and eleven invariants are `required` and pass; the W17 suite passes with its one amended test.
- Build runs the source check on every pull request, and the browser sweep runs wherever the browser suites do; both fail on a planted violation.
- `GuestPhotoSignupPanel`, its test and every live reference are gone, and current documents and coverage declarations no longer describe it; past plans keep their history.
- `decisions.md` holds the scrolling rule and the making pages' locked parts; member help matches.
- The dev site shows both pages, and David's phone check has passed.
