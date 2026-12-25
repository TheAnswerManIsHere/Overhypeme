# The main buttons are on screen when a page opens

Acceptance lock: required

Workstream: #2286, under Launch Phase 17 (#1566).

## Summary for David

**Problem.** On a phone a tall picture fills the screen, so on an Overhype's, a meme's or a fact's page you can't see the buttons, or that there is anything below. On a computer the fact page does it too.

**What you get.**
- **On a phone, an Overhype's, a meme's or a fact's page:** the two main buttons sit side by side above the tab bar and stay there while you scroll. Upright, an Overhype's or a meme's whole picture still fits above them, a little smaller than now.
- **On a computer or tablet too, those pages keep their main buttons in view while you scroll:** beside the picture on an Overhype's or a meme's page, along the foot of the window on a fact's. The fact page opens with its picture smaller, or beside the words where there's little height.
- **The finished drawing, the welcome screen, the name window and cropping a photo:** the button that moves you on is on screen, however small the phone or long the fact. The picture makes room for it; where that isn't enough, the button stays at the foot and the rest scrolls. Today, cropping your Profile photo with the phone sideways cuts that button off and Cancel can't be reached at all.
- **Fact cards in lists:** when you reach a card, all of it fits, buttons included.
- **Every one of these screens, on computers too,** shows a fade and an arrow while there's more below. Nothing floating covers the buttons.
- **An Overhype's or a meme's page on a computer** otherwise stays as it is, but where a long fact leaves too little room, the fact scrolls so the buttons still show.

**What it leaves out.** Admin screens. Delete, Max it and the other lesser controls stay further down. On the Facts page held sideways, after "Show them anyway", cards keep the upright size you chose, so some buttons there need a scroll.

**Questions for David.** None.

**Answered on my recommendation.**
- Must a creator's page or Search open with a card's buttons showing? No: they open on their own heading and filters. The card fits when you reach it.
- What if there's one button, or none? One takes the full width; with none there's no bar. The fact page is about to have one: the one-builder plan (Issue #2295, your Q5: 1) takes Make a meme off it.
- With a phone's text at twice its size, two buttons may stack.

**How you'll check it.** On your iPhone: open an Overhype, a meme and a fact, scroll down and back, tap each button, and crop a photo sideways. Then a fact on a computer.

**Costs and risks that are yours.** None. No paid run, no database change. The bar takes a strip of the screen, as you chose.

## Problem

Measured on open at 390 × 664 with a 9:16 picture, on Issue #2286 (its three rounds of measurement): on `/o/<slug>` and `/m/<slug>` every button starts below the tab bar. `/facts/<id>` hides or cuts Overhype me and Make a meme at phone size, and hides both at 1440 × 900 and 1280 × 720 with a square or wide picture. The first card on `/` loses its buttons when the returning strip is above it; the finished drawing's Continue is off a 390 × 664 screen with a tall picture, further with a long fact; and Profile's crop at 844 × 390 cuts off Use this photo and leaves Cancel out of reach, in a window that doesn't scroll. Nothing says the page scrolls.

## Direction

Launch Phase 17, UX polish: every user journey feels finished. This makes it true that a page showing a picture also shows what to do with it.

## Product Intent

"Phone" below means wherever the site shows its bottom tab bar, a phone held sideways included. "Fully on screen" means the whole button, its label included, with nothing over it, before any scrolling.

- PI-1 [increment 1]: On a phone, a meme's page and an Overhype's page open with their primary button and their next step, where there is one, fully on screen, side by side directly above the tab bar, whatever the picture's shape and whoever is looking; one button alone takes the width, and with none there is no bar.
- PI-2 [increment 1]: On a phone, a fact's page opens the same way with its own main buttons: Overhype me, and Make a meme for as long as the page has one.
- PI-3 [increment 1]: On every device, the main buttons of those three pages stay on screen, working, however far the page is scrolled, and each exists once on the page: above the tab bar on a phone, beside the picture on a meme's or an Overhype's page on a computer or tablet, and along the foot of the window on a fact's.
- PI-4 [increment 1]: On a phone held upright, a meme's or an Overhype's picture is whole on screen above the buttons when the page opens.
- PI-5 [increment 1]: On those three pages, on every device, a fade and an arrow show at the foot of the reading area while there is more of the page below, and not at its end; they are clear of the buttons and notices, and show on a page with no bar too.
- PI-6 [increment 1]: On every device, on those pages, Help, Report a Bug, the first-visit notice and the sign-in-failed notice are clear of the buttons and usable whenever each is meant to show (Report a Bug waits on a phone until the first-visit notice is dismissed, as now), and everything on the page, the footer's last line included, can be scrolled clear of a bar.
- PI-7 [increment 2]: On a computer or a tablet, a fact's page opens with its picture whole and its main buttons clear of it, whatever the picture's shape and however long the fact, with the first-visit notice showing or not, at 1280 × 720 and larger and on an 820 × 1180 tablet either way round.
- PI-8 [increment 2]: The finished drawing's Continue, Hype me on the welcome screen and in the name window, and Use this photo when cropping at sign-up or in Profile are fully on screen when they appear, whatever the picture's shape and however long the fact or name, from 320 × 568 up and on a phone held sideways; the rest of each can be scrolled to.
- PI-9 [increment 2]: The screens in PI-8, and every page showing PI-10's lists, show the same fade and arrow while there is more below, and not at the end, once per page; they stay clear of the card's buttons and the notices, and a list's movement and the edge of its next card are as now. A fact's own page has its cue from PI-5, and its related facts add no second one.
- PI-10 [increment 2]: In every list of fact cards, the related facts on a fact's page included, a card at its resting place fits between the bars with every button it has, from 320 × 568 up, whatever the picture's shape; the Facts page opens with its first card so, the returning strip above it included. The one exception is MNC-5's sideways cards.

## Must Not Change

- MNC-1 [increment 1]: On the meme, Overhype and fact pages, resizing introduces no cropping, and a tap on the picture opens the same picture full screen.
- MNC-2 [increment 1]: Each button does what it did, for the same people, asking for the same things first: a private item offers its maker Make it public to share and no Share, and Share once it is public; an Overhype whose fact is off the site offers neither; signed out, making goes to Create account, save on a fact with nothing to draw, which still offers a meme instead; while the site is paused Share still works and what saves something doesn't; and on a fact's page the buttons are about that fact wherever the page is scrolled.
- MNC-3 [increment 1]: On a computer or a tablet the meme and Overhype pages keep their two columns, and their main buttons keep their place beside the picture. Both, with their labels, are fully on screen on opening, with a long fact and the first-visit notice too; where they already fit, nothing on opening changes but the cue.
- MNC-4 [increment 1]: Tabbing reaches the buttons in the page's reading order, and whatever has focus is never under the bar.
- MNC-5 [increment 2]: The Facts page still moves one card per swipe, and after "Show them anyway" its sideways cards keep their upright size and free scrolling.
- MNC-6 [increment 2]: A picture resized by this increment shows whole, at its own proportions, with an example's mask in place; one in a list still opens its fact; and a cropped photo is saved as the square that was framed.

## Settled Decisions

- **Scope** agreed by David in words, 2026-12-24 (Issue #2286, comment 8048658526), with Q3: 1, pinned buttons on the three pages.
- **Computers too** (David, Q4: 1, 2026-12-24, after this plan's first approval): the main buttons stay in view while scrolling on every device. It settles a clash with `PLAN_ONE_BUILDER.md` (Issue #2295), whose PI-8 already promised that.
- **The two plans.** That plan decides which buttons these pages have and what they say; this one decides where they sit, and builds the pinning once, for both. Its increments change the buttons under this work: the fact page keeps one, and an AI picture's page leads with Turn this into an Overhype. So nothing here names a fixed pair, and the tests find a page's main buttons by what they do. Where the two edit one file, whichever merges second takes the other in.
- **Which buttons** is already decided once, by `itemActions` for memes and Overhypes and by `FactDetail` for facts. This moves them and decides nothing.
- **"On opening" for a list** (Astra, S1): a page that opens on other content, such as a creator's heading or Search's filters, owes the card's buttons when the card is reached. Only the Facts page opens on its card.
- **Sideways Facts page:** `PLAN_FACTS_ROTATE_MESSAGE.md` (scope approved by David, 2026-12-09) shows upright-sized cards, scrolling freely, to someone who asks for them sideways. That stands, and it is the one place a card may not fit.
- **The rule for areas that scroll** (`decisions.md`, 2026-12-23) leaves out the page's own scroll. The making pages already show the cue for theirs; these pages take the same one. No site-wide rule for page scroll is made here.
- **Where the pictures are.** Oracle, run at `b495ffb`: `git grep -nE "<ItemPageFrame|<HeroFactCard|<WelcomePanel|<DrawingProgress|<PhotoCropEditor" -- src ':!*test*'`. It finds `MemePage` and `OverhypePage`; `FactDetail`, `HeroFactList` and `FactCardList`; `IdentityAsk`; `AiPictureFlow`; `Onboard` and `ProfilePhotoCard`. These are the components the measured inventory found failing, not proof that no other picture exists; the inventory is that evidence, over the member screens it lists.
- **Measured and needing nothing:** the meme builder, the Overhype making form, full-screen views, choosing an interpretation or a style, Recently deleted (small tiles under a heading, no large picture), and Activity, whose code draws no picture (its filled state was read, not measured).
- **Lists get the cue too** (Astra, A1): the next card's edge is there only sometimes, never after the last card or in sideways free scrolling, and David's words make no exception.
- **Long text was measured** with the repository's longest fixtures (`LONG_FACT`, `LONG_NAME`). On a computer's Overhype page the lower button ends at 704 of 720, which the first-visit notice along the foot covers, so MNC-3 allows that page's fact to give way.
- **Now:** the numbered items. **Never here:** admin screens, a new navigation, the lesser controls.
- **Ceremony:** feature mode, production phase, full loop, product tier.

## Source-of-Truth Analysis

- **What the buttons are:** `itemActions` and `FactDetail`, as today. The bar draws their answer.
- **Whether there is a tab bar** is the site's own breakpoint, the one the tab bar uses. Nothing sniffs the device.
- **How much room there is** is read from layout: the tab bar's, the bar's and the notices' measured heights, safe areas and enlarged text included. No height is written as a constant.

## Proposed Design

- **One set of buttons.** The same elements are pinned above the tab bar on a phone; on a larger screen they stay beside the picture on the item pages, and along the foot of the window on a fact's page. They keep their place in the document, so reading and tab order don't change and there is no copy to keep in step. The "Free to sign up" line stays in the page.
- **Two fit side by side** at 320 pixels wide with the longest pair, Make it public to share and Turn this into a meme, wrapping inside the button if needed. With text enlarged to twice its size they may stack; the bar grows and everything beside it follows its measured height.
- **The bar counts what is drawn.** While the site is paused, the actions that save something keep their own greying and popover, and Share stays available, as now. A missing or loading fact leaves out what it leaves out today.
- **The bar sits under every window** (Share, delete, upgrade, full screen) and over the page.
- **The cue** is the making pages' own (`MoreBelow` in `MakingShell`), moved out so a page can show it with or without a bar. It reads the document's scroll and follows changes in the page's height. Areas that scroll inside a window keep `Scroller`, which draws the same cue.
- **On a larger screen** the item pages' buttons stay in their column as the page scrolls, below the site's header. A fact's page has one column, so its buttons take the bar.
- **What floats at the foot** already moves for the making pages' bar, through heights published to CSS (`index.css`, *The making pages*). The same is done here, above the pinned buttons, and the tab bar where there is one. Report a Bug belongs to Sentry and draws above everything, so it is moved by the inset it reads.
- **The item pages' picture** already sizes itself to the window less the page's chrome. The bar's height joins that sum, on a phone. Sideways there is no room for both, so the buttons win and the picture scrolls.
- **The item pages on a computer:** the fact beside the picture is what uses the room, so where the two buttons wouldn't fit above the foot or the notice, it takes a height limit and scrolls inside, with the cue. Otherwise it is untouched.
- **Room is measured, on opening and when the layout changes:** from the foot of whatever is above the card (the returning strip included) to the top of whatever is below it (the tab bar, or the pinned buttons).
- **One rule for a fact card, in lists and on its page:** the picture gives way first, whole and never cropped. When what is left is too little for a picture worth seeing, the card takes the arrangement it already has for a short screen, words beside picture, whose text scrolls inside it. A portrait card's fixed least height, 300 pixels, yields to the room, and its picture's width follows.
- **The screens with one button** (PI-8) size their picture to leave it room, and where words or a sideways phone leave none, the button stays at the foot of its screen or window and the rest scrolls behind it. The finished drawing's Continue goes where Make it was, in the making page's own locked place. Profile's crop window gets a height limit and scrolls.
- **The crop's framing** is already kept in the photo's own coordinates (`lib/photo-crop.ts`), so a smaller box saves the same square. No new model.

## Admin/User UX Impact

- On a phone the three pages lose a strip about as tall as a button; on a larger screen only the fact page does. The rest of each page is in its old order.
- Help and docs: the design rule goes in `decisions.md`, `public-site-and-sharing.md` and the glossary if a term is needed; member help describes what the buttons do, not where they sit, and is checked.
- Admin screens: none.

## Security, Permissions, and Validation

No route, permission or validation changes.

## Testing Plan

- **Locked acceptance tests**, one or more per item, in a real browser. Every position is read on open before anything scrolls: the whole button is in the visible area and is the topmost thing at its centre and corners. Pictures are truly 9:16, square and 16:9, with distinct edges and corners, so a crop is seen in what is drawn and not only in a box. Sizes: 390 × 664, 320 × 568, 844 × 390, 820 × 1180, 1180 × 820, 1280 × 720 and 1440 × 900, each where its item applies. Viewers: signed out, another member, the maker, with a public, a private and a withdrawn item, a missing fact, and the site paused. Long fixtures wherever an item says so. PI-3 scrolls to the middle and the end and presses the buttons there, on a fact's page past its related facts too. PI-5 and PI-9 read the cue on whatever scrolls, at the top, part way, at the end, after the page grows, and on one that fits; for lists, on an ordinary one, a mixed one, sideways free scrolling, and a last card with more page below. The drawn fade's place is read apart from the hit test, since a fade lets a tap through. PI-6 raises each notice in turn. MNC-4 tabs the page through. MNC-6 compares the saved photo with the framed one.
- **Already true today** is mapped apart from what isn't, so each `pending` test fails for its own reason and each `required` one passes from the start. An item whose parts differ is mapped as pending, with its working part in a regression test.
- **Layout with text at 200%** and at 320 pixels: the two buttons, the tab bar and the cue do not overlap. A regression test, not a locked one.
- **Existing tests** that measure these pages' pictures or press these buttons (`publicScreens`, `factsPhone`, `loopJourney`, `aiPictureFlow`, the a11y suites) move only where a position changed. Locked tests of other features are not changed.
- **Seen to fail:** each new test is run against today's product, and against a planted fault in the finished one.
- **UAT, David:** the three pages on his iPhone, where Safari's own bars move, and a fact on a computer.
- Runners as in `docs/tests/TESTING.md`.

## Implementation Steps

0. **Acceptance PR:** this plan, its manifest and the locked tests.
1. **Increment 1:** the main buttons kept in view on the three pages, on every device, their cue, and everything at the foot of the screen kept clear.
2. **Increment 2:** the fact page's picture on larger screens, the screens with one button, and cards in lists.

## Risks and Mitigations

- **iPhone Safari's bars grow and shrink while scrolling.** The buttons sit on the tab bar and share its behaviour, which is already right on David's phone. His check is the proof.
- **A phone held sideways has about 330 pixels.** The bar and the tab bar take about a third. The buttons stay one row high there.
- **The first card changing size** when the returning strip arrives late. The room is measured again and the card settles once; a test watches that nothing under a finger moves after that.

## Questions for David

None open. Q4, whether computers keep the buttons in view while scrolling, was asked and answered on 2026-12-24: 1, yes.

## Definition of Done

- Every item is `required` and passes; none is `pending`.
- David's looks are recorded.
- The rule is in `decisions.md`, and `public-site-and-sharing.md` describes the pages as they are.
