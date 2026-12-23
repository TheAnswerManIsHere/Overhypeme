# Four page changes from David's walk: one meme button, no hashtag list, only usable photos, one fact card (W7, W8, W13, W25)

Acceptance lock: required

## Summary for David

**Problem.** On your walk you found a repeated button on a fact's page, a hashtag list that can't be read on a phone, photos shown that can't be used, and an old fact card still used in five places.

**What you get.**
- **A fact's page** asks "Make a meme" once, under the fact. The Mine tab still offers its own button when you have no memes.
- **The Facts page** has no # Tags button and no list of hashtags, on any screen. The filter box finds hashtags. A hashtag you tap on a card, or that comes in a link, shows under the filter with an × to clear it.
- **Choosing a photo** for an Overhype, or for your profile picture, shows only photos that can work. One line says what a photo needs. A photo still being checked stays, and so does one whose check failed; on the Overhype page you can check it again. A photo that turns out not to work says why, once, and then leaves the list.
- **One fact card.** Liked Facts, your approved submissions, search results, a creator's page and "More facts you'll like" all use the Facts page's card, picture included, with normal scrolling and no rank number. On a computer, Liked Facts, submissions and "More facts you'll like" go from two or three columns to one, so they take more scrolling.

**What it leaves out.** The scrolling cue on photo rows (another session), the CAPTCHA change and the deletion of old AI pictures (the next plan), and admin screens.

**Questions for David.** None.

**Answered on my recommendation.**
- What if none of your photos can be used? The Overhype page says so and offers an upload. On your profile the row goes, the line saying what a photo needs stays, and Upload is right there.
- What about a photo whose size we can't read? It isn't shown for an Overhype, because it can't be chosen there today either. Your profile still shows it, because it can be chosen there.
- Your current profile picture is under 512 pixels? It stays in Profile's picker, but isn't offered for an Overhype, because an Overhype can't use it.
- Two or three facts side by side on a computer? One column, as on the Facts page, because the card is drawn for that width.

**How you'll check it.** Look at the new card in the five places, on your phone and a computer. Tests hold the rest.

**Costs and risks that are yours.** None, and everything can be undone. This comes to you for approval for one reason: the one-column lists on a computer are a visible choice made while planning, not on your walk.

## Problem

- `FactDetail.tsx` repeats its meme button after the gallery.
- The Facts page offers the thirty hottest hashtags as a sideways row, unordered to the eye and too long for a phone.
- The Overhype page's My photos greys out photos under 512 px, and shows ones its own stored check already refused, which then answer with an error. Profile's picker marks both kinds "Can't use" or "Too small".
- `components/facts/FactCard.tsx` still draws facts in five places, with no picture, while the Facts page and a fact's own page use `HeroFactCard`.

## Direction

Launch Phase 17, the UX polish pass ([`PLAN_GET_TO_LAUNCH.md`](PLAN_GET_TO_LAUNCH.md) section 3): every user journey feels finished. This plan makes four of the items David approved on his ten-journey walk true.

## Product Intent

- PI-1 [increment 1]: A fact's page offers "Make a meme" once, under the fact. Nothing after the meme gallery repeats it.
- PI-2 [increment 2]: The Facts page has no # Tags button and no list of hashtags to pick from, on a phone, a phone held sideways and a computer.
- PI-3 [increment 2]: A hashtag tapped on a card or named in a link filters the list to facts with that hashtag, shows under the filter box, and can be cleared there, which brings the other facts back.
- PI-4 [increment 3]: On the Overhype page, My photos leaves out every photo whose stored check says unusable and every photo under 512 px on its shorter side, for Me and for Someone Else, and the photo picked by default is one of those shown.
- PI-5 [increment 3]: Profile's "Pick from your uploads" leaves out the same photos.
- PI-6 [increment 3]: Both places say in one quiet line what a photo needs, and neither shows a greyed-out or "Can't use" photo.
- PI-7 [increment 3]: A photo that is refused, just uploaded or just checked, says why once, in one place on the page; after that it is not among the photos offered.
- PI-8 [increment 4]: Library's Liked Facts, approved Submissions, search results, a creator's page and "More facts you'll like" each show a fact on the Facts page's card, its picture included, with no rank number and with the page's normal scrolling.

## Must Not Change

- MNC-1 [increment 1]: The Mine tab's empty state offers its own "Make a meme of this".
- MNC-2 [increment 1]: Typing a hashtag's name in the filter box finds the facts with that hashtag.
- MNC-3 [increment 1]: The four tabs stay; the filter lives in the address and survives a change of tab, Back and a reload, with several hashtags in one link included.
- MNC-4 [increment 1]: The current profile picture is always shown in Profile's picker, whatever its size or check.
- MNC-5 [increment 1]: A photo still being checked, or whose check failed, is shown and can be chosen, and the Overhype page offers Check again for a failed one. (A check waiting for the account's AI work to resume keeps its own words and offers no retry, as today.)
- MNC-6 [increment 1]: The meme builder shows every photo, small and unusable ones included, and any can be chosen.
- MNC-7 [increment 1]: The Facts page's own card keeps its rank number on Hot Now and G.O.A.T, and comments open under the card there.
- MNC-8 [increment 1]: Search suggestions keep their compact rows and open their destination, without becoming fact cards.
- MNC-9 [increment 1]: A fact quoted inside another screen, such as beside your own comment in Submissions, stays a quotation, without the card's picture or action row.

## Settled Decisions

- **Scope and order** are David's, 2026-12-22: Issue #1566, comment 7966531187.
- **What the server refuses is unchanged.** The page decides only what it offers, from facts the uploads listing already sends with each photo (size and stored check). A photo refused on the server is still refused there.
- **This replaces the greyed tiles** of [`PLAN_MIN_PHOTO_SIZE.md`](PLAN_MIN_PHOTO_SIZE.md), recorded in `decisions.md`. The minimum, and every refusal, stand.
- **Unknown size.** For an Overhype it was never choosable (that plan's settled rule), so it is left out. Profile lets the server measure it when chosen, so there it stays.
- **The current profile picture's exemption is Profile's alone.** Showing an ineligible picture on the Overhype page would be the error David asked to lose.
- **"The same card everywhere" is a standing rule** in `decisions.md`: any screen that lists facts uses the Facts page's card. One-line suggestions and a fact quoted inside another screen are not cards.
- **The places the old card is used**, from `git grep -n "FactCard\b" -- artifacts/overhype-me/src`: `SubmissionsPanel.tsx`, `CreatorPage.tsx`, `FactDetail.tsx` (related facts), `Library.tsx`, `Search.tsx`. The other hits are `HeroFactCard`, the admin's `SubmittedFactCard`, comments and tests. Deleting the file makes a new use impossible: it would not compile.
- **The photo pickers**, from `git grep -n "MyImagePicker\|api/users/me/uploads" -- artifacts/overhype-me/src`: `MyImagePicker` (the Overhype page for Me and Someone Else in its AI mode; the meme builder without it) and Profile's `ProfilePhotoThumbnailPicker`. Onboarding offers no stored photo.
- **The hashtag list's own route** (`GET /hashtags`) and its query are deleted with it: only this page read them. The admin route that saves a fact's hashtags is a different one.
- **W7 and W8 are built** (PR #2147, PR #2141) and both assessors read W8 as meeting its scope. They are reused as increments 1 and 2, not rewritten.
- **Now:** the above. **Next:** W32 with W24. **Never here:** admin screens.
- **Ceremony:** product tier, full loop. No migration, auth, payment or sensitive subsystem.

## Proposed Design

**One rule for a usable photo.** Both pickers read one shared function over a photo's recorded size and stored check: known to be under the minimum, or checked and unusable, means left out. The Overhype page adds "size unknown". Neither picker keeps a rule of its own. The rule runs before anything is drawn and before the default photo is chosen. Someone Else keeps leaving out the profile photo and choosing nothing by default. Profile keeps accepting a photo whose check gives no answer (`PLAN_PROFILE_PHOTO_CHECK.md`, Q2).

**A photo that stops being usable while the page is open.** When a selected photo's check answers "unusable", it leaves the offered photos for the rest of that list's life, even after another is chosen. Its reason is kept apart from the list and shows once, until the member changes photo or opens a new upload. (Today it is printed twice, beside the photo and again under Make it; the line under Make it then says only that a different photo is needed.) Make it stays disabled while nothing usable is chosen, and only a deliberate choice replaces a photo refused while browsing My photos. Returning to My photos after a refused upload starts a fresh choice for Me, even when the first usable photo was the earlier default; Someone Else still starts with none. A late answer about an earlier photo never changes the current choice or its message. A friend's separately uploaded photo keeps its own treatment (#1428) and never joins the stored list. Profile keeps a photo it has just seen refused out of its row even if re-reading the list fails.

**Pages of photos.** Photos arrive twenty at a time, so a whole page can be left out. On opening, and on each press for more, both pickers read on until at least one new photo that can be chosen appears, the list ends, or a read fails; the current profile picture does not count as one. A failed read keeps what is shown and offers a try again; it never repeats by itself and never says the list has ended. "None can be used" is said only at the end of the list. An answer belonging to an earlier list is still dropped.

**One list for fact cards.** The five places share one small list component: it asks for the cards' pictures in the existing batches, which keep the server's choice for each viewer (their own Overhype, else the approved example, else none), and draws `HeroFactCard` in a centred column of the Facts page's width, without the Facts page's swipe movement or rank. A picture still loading shows the card's own placeholder. On a phone held sideways the list gives the card the room between the page's fixed bars, so a collapsed card fits it, without the swipe machinery.

**Comments** open under a card in all five places, as the old card's did, with the shared draft kept.

**Seen facts.** Both cards record a fact as seen in the same way, so "Welcome back" is unaffected.

## Admin/User UX Impact

- **Quiet line, both pickers:** "Only photos we can use are shown: one clear face or pet, at least 512 pixels on the shorter side."
- **Overhype page, none usable:** says none of your photos can be used for an Overhype, with an upload button. No photos at all keeps today's words.
- **Profile, nothing to switch to:** the row is not shown, as today. If photos were left out, the quiet line stays, beside the card's own upload button.
- **Loading and failure** of each list are unchanged.
- **Library and related facts** go from two or three columns to one on a computer.

## Testing Plan

**Acceptance (locked, browser), on the dev stack.** At least one test per item, at phone width and, where the layout differs, a computer and a phone held sideways. Answers for facts and photos are given to the page in the server's own shapes, because the dev database holds no facts and no refused photos; the filter's answer depends on the hashtag asked for, with matching and non-matching facts, so a filter that did nothing would fail. The card's test requires the fact's own picture, not the placeholder, and turns the wheel inside a list of several facts; the photo tests read which photo was actually sent. PI items start `pending`; MNC items start `required`.

**Unit and component.** The shared photo rule at 511 and 512 px in both orientations, every check state, unknown size, and each picker's difference. A page with nothing usable leads to the next, on opening and on More, and stops on a failed read. The default pick is never a photo left out. Each of the five places shows the shared list. The existing suites for both pickers, the Facts page and the hero card pass, edited only where they assert the old tiles or card.

**Server.** The deleted hashtag route's callers are gone; the tag filter's own tests are unchanged.

**UAT.** One judgement step: does the card look right in the five places, on a phone and a computer. Runners: `docs/tests/TESTING.md`.

## Implementation Steps

1. **Acceptance PR:** this plan, the manifest and the specs.
2. **Increment 1:** PR #2147, with its body on this plan.
3. **Increment 2:** PR #2141, with `main` merged in, its leftover `GET /hashtags` line in the support viewer's allow-list removed, and its body on this plan.
4. **Increment 3:** the photo pickers, `decisions.md`, the help pages that describe greyed photos.
5. **Increment 4:** the shared list, the five places, deleting the old card, `decisions.md`, and the docs that name it.

Each increment promotes its items to `required`.

## Risks and Mitigations

- **A usable photo is hidden by mistake.** Only a stored "unusable" or a known small size hides one; every other state shows. The unit tests cover each state.
- **The taller card makes long lists longer.** Accepted with "the same fact card everywhere"; the UAT step looks at it.
- **Another session is changing the same photo row** (its scrolling cue). Increment 3 leaves the row's scrolling alone and merges `main` in before review.

## Questions for David

None.

## Definition of Done

- In the product, each PI item can be seen on a phone and a computer.
- Every acceptance item is `required` and passing, and the suites above pass.
- `decisions.md` records the photo rule and the one-card rule; help, the Manual and the glossary describe what is there.
