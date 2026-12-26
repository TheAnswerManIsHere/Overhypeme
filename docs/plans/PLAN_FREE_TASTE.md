# A new member's free taste of Legendary is obvious, and they are asked to keep it (#2429)

Acceptance lock: required

## Summary for David

1. **Problem.** A new member's free Hy already opens every Legendary look and outfit, but only two lines of small grey text say so. Looks hide in a dropdown. After the free one is used, nothing asks them to keep it.
2. **What you get.**
   - While the free Hy is unspent, each Legendary look and the outfits button carry a bright **Free this time** badge.
   - Looks are a row of small pictures to tap, for everyone. All show the same scene, so the difference is the look. Without Legendary or a free Hy, a locked look carries a Legendary mark, and tapping it opens today's offer naming it.
   - When someone without Legendary finishes an Overhype made with their free Hy, its page shows them a row of looks and outfits they haven't tried, with **Go Legendary**. Buying brings them back to that Overhype.
3. **What it leaves out.** Counting who uses the free look and who then goes Legendary comes next. No member's own picture is ever drawn as a teaser.
4. **Questions for David.** None left. **Q11: 2** (David, 2026-12-26: "Users won't know to scroll"): on a phone the offer always shows under Share. Share moves up and the picture gets smaller on those Overhypes only. On a computer the row sits under Share too.
5. **Answered on my recommendation.**
   - Does the row go away after one visit? No. It stays on that Overhype, for its maker only, until they go Legendary. One exception: if they delete the AI Image behind it, the row goes once that picture is erased for good. Astra would trace it through older records to keep the row; I think that's too much work for a rare case that only loses an ad.
   - What stands for the plain photo look? Our existing example of that same scene, so no new AI pictures.
6. **How you'll check it.** On your iPhone: the badges and pictures as a new member, then the finished page and its row. I check the rest by machine.
7. **Costs and risks that are yours.** No AI cost and no price change. The risk is a finished page that feels like an ad; the row has no pop-up and never covers Share.
8. **One thing that can't be undone.** The small copies add permanent picture-tracing records, which going back to the old code wouldn't remove; they do no harm if left.

## Problem

`StylePicker` is a `<select>`; `OutfitPicker` folds the outfits behind a button. While the next AI Image is the free one, both print one line of small muted text (`FREE_LOOKS_LINE`, `FREE_OUTFITS_LINE`), and the outfits button still reads "Legendary outfits" under a crown, which looks locked. The finished Overhype's page says nothing about what was used or what is lost.

## Direction

Membership and Hypium pay for the product (`docs/ai-context/product-strategy.md`); the free AI Image is where a member first meets what membership gives.

## Product Intent

- PI-1 [increment 1]: while a member without Legendary has their free Hy unspent, every members-only look and the outfits button carry a visible "Free this time" badge, and nothing there is marked as locked. The badges are gone once that Hy is spent, and Legendary members never see them.
- PI-2 [increment 1]: the looks are pictures to tap, "No style (photoreal)" first and chosen by default, for every member, by touch and by keyboard, at phone and computer widths. The chosen one is plainly marked, and the choice reaches the AI Image as it does today. A look with no sample is still offered, by name.
- PI-3 [increment 1]: a look this member may not use now carries a Legendary mark. Pressing it opens the offer naming that look; the choice does not change and no Hy is spent. Moving through the looks with the keyboard opens nothing.
- PI-4 [increment 1]: the maker of an Overhype whose AI Image was paid for by their free Hy, who does not have Legendary, sees on its page a row of looks and outfits they have not used in an AI Image, with "Go Legendary". Outfits shown fit what the AI Image shows, a person or a pet. It sits directly under Share, and on a phone it is on screen with Share when the page opens and however far it is scrolled. It is there whenever they open that Overhype, for as long as its AI Image has not been erased.
- PI-5 [increment 1]: pressing one of them, or "Go Legendary", opens the offer, naming the one pressed. Going Legendary brings them back to that Overhype, where the row is gone.
- PI-6 [increment 1]: nobody else sees the row: not another member, a visitor, a Legendary member, nor the maker of an Overhype made with Hy they bought or were given, or on their own photo.

## Must Not Change

- MNC-1 [increment 1]: what the free Hy opens, the order Hy is spent in, the server's decision at the spend, and prices.
- MNC-2 [increment 1]: Share (or "Make it public to share") is the page's one orange button, whole and on screen on opening and however far the page is scrolled. On every page without the row it is exactly where it is today; with the row, on a phone, it moves up only by the row's height. The whole picture still shows on opening. The row never covers Share, and the row opens no window by itself; the share window still opens once after a public save.
- MNC-3 [increment 1]: outfits open folded, with a button of their own without Legendary.
- MNC-4 [increment 1]: a chosen look survives leaving the page and coming back, going to Pricing and buying included; one that became locked since stays shown as coming with Legendary, and the AI Image waits for another choice. The chosen look's larger example, marked EXAMPLE, can still be opened.

## Settled Decisions

- **Looks and outfits are the only Legendary features the free Hy opens** (David, 2026-12-26, Q10: 1), on any look and any outfit (2026-12-24, 2026-12-25).
- **Without Legendary, outfits have their own button** (David, 2026-12-25).
- **Every upsell names what the member is doing** (2026-12-12). The row is about the free AI Image they just used.
- **The main buttons stay on screen above the tab bar** (2026-12-24, Issue #2286). **Q11: 2 is a narrow exception to it** (David, 2026-12-26, "Users won't know to scroll"): on an Overhype that shows the row, Share sits above the row and not directly above the tabs. Claude had recommended keeping Share in place and letting the member scroll to the row; Astra had recommended this.
- **The dev site's samples exist.** All five looks have one and all five load; each is about 2 MB, and asking for `size=thumb` returns the same 2 MB file (`/api/look-styles` and the samples fetched 2026-12-26). The approved photoreal example of the same scene is fact 34658's.
- **Affected surface.** Class: every place that reads or drives the looks control. Oracle: `git grep -nE "ai-picture-style|StylePicker|FREE_LOOKS_LINE" -- artifacts lib docs`. It lists the picker, its flow, two component tests, one capture spec, four locked specs (`upgradeReturnMaking`, `upgradeReturnRoute`, `purchaseCelebration`, `virtualOutfits`), Help and `visual-pipeline.md`.

## Proposed Design

**The looks row.** `StylePicker` becomes a radio group using `rovingKeys` and `Scroller`, as the outfits are. Its answers stay the server's: `looks.locked` and `looks.freePictureOpensLooks`. The free line stays under the heading, since a badge cannot say what happens afterwards. The chosen look's enlargeable example and the locked notice stay as they are.

**The badge.** One shared component, in the outfits button too. While `freePictureOpensOutfits`, that button shows the badge in place of the crown and reads "Outfits".

**Small samples.** A tile must not download the stored 2 MB file, and today's copy system leaves look samples out and answers with the original. So the stored-object route, asked for a look sample at `tile` size, makes the small copy from the stored sample there and then: at most 640 px on its longer side, then passed through the existing image-finishing step with a `screen_copy` record naming the approved sample as its source, as every new picture must be (David, 2026-11-10; `visual-pipeline.md`), and an identical copy already on record reuses that record. The sample's path never changes its picture, so the answer is cached for good by browsers and in the server's memory, held to the few samples there are, with one making shared by requests that arrive together. No picture is stored, there is no migration, and nothing needs preparing for the five that exist; an administrator's replacement has a new path, so it can never show the old picture. If a copy cannot be made or recorded the answer is an error, never the original, and the look stays usable by its name. Only look samples take this path. The larger example keeps the original and its EXAMPLE mark. The photoreal tile's picture is a small file shipped with the site, made from the existing approved example and recorded as coming from it.

**Whether an Overhype earned the row.** The Overhype detail answer gains one field, computed only when the caller is its maker and lacks `styled_looks` or `virtual_outfits`; for anyone else it is absent. It follows `imageSource.aiImageId` to the AI Image's attempt, to that attempt's `picture_spend`, to its lot, and asks `lotIsFree`. `fundingOfPicture` is not used: "unpaid" there also covers Hy an admin gave. When it holds, the field lists the looks and outfits to show: the members-only looks this member has not used in a delivered AI Image, then one unused outfit from each type that fits. "Used" is read from delivered attempts, this one included, so deleting the AI Image forgets nothing and a failed or abandoned one does not count. Person or pet is the attempt's recorded render mode, since a friend's photo may show a pet. An AI Image its maker deleted and the site has since erased is a missing link. Any missing link, nothing left to show, or an error while working it out means no row; the Overhype and its Share window, which read the same answer, are never held up by it. The server's answer is a display hint and grants nothing.

**The row on the page.** It is part of the Overhype page's main buttons, under Share: in the pinned bar on a phone, in the column beside the picture on a computer. The bar's height is already measured (`--main-buttons-h`), and the picture and the floating controls already give way to it, so nothing new positions them. On a phone it is compact: one line of words, one sideways row of small pictures, and "Go Legendary" as an outlined button. On a short window (a small phone, or one held sideways) it gives up its words and then picture height first, so the Overhype stays whole and seen. It uses the existing offer window with its look and outfit contexts, and `pricingHrefHere()` for the return.

**Locked specs.** The four that read the dropdown's value, options or selection move to a helper that reads the chosen look and picks one by its name and role. The helper works on the dropdown and on the pictures, so the same claims hold before and after the build. `virtualOutfits.spec.ts` also requires a free member's button to read "Legendary outfits"; that one line accepts the outfits button by either name, and PI-1's own test requires the badge. A locked member's "Legendary outfits" stays asserted as it is. Both assessors must agree to that exact change.

## Testing Plan

- **Locked acceptance tests**, one or more per item, in a browser on the scripted-drawing server, with no paid AI. A new member sees the badges, makes an AI Image in a look with the free Hy, finishes the Overhype, sees the share window once and then the row; the badge is gone and looks are locked on the next one. A member with bought Hy, one with given Hy, an own-photo Overhype, another member, a visitor and a Legendary maker see no row. The Overhype is opened again from the Library, and at the same address after buying. A locked look opens its named offer with the choice and Hy unchanged, and a look that became locked holds Make it. Buying from the row returns to that Overhype. Share, the row under it and the whole picture are measured on a phone, a small phone, a phone held sideways and a computer, on opening and scrolled. The existing locked placement tests stand unchanged, since none of their Overhypes earned the row.
- **Server tests:** each broken link from Overhype to lot gives no row; used looks and outfits are left out; people's and pets' outfits stay apart, a friend's pet included; an error in the lookup still answers the Overhype; a caller who is not the maker gets no field.
- **Component tests:** keyboard movement opens nothing; a look without a sample shows by name; the tile asks for the small copy.
- **The small copy itself:** the served picture's size in pixels and bytes is measured, on first request, repeated, and after a sample is replaced; a copy that cannot be made is refused without the original. The served tile traces by its stamp and its exact bytes to its sample, and a repeat adds no record.
- **By eye, before the PR:** both screens at phone and computer widths.

## Implementation Steps

1. The acceptance PR: this plan, its manifest, the locked tests, the helper and the four amended specs.
2. The build PR: the looks row, badge and small samples; the server's answer; the page's row; Help, `membership-entitlements.md`, `visual-pipeline.md` and a `decisions.md` entry.

## Risks

- The finished page is Share's page, and the row takes room from its picture. MNC-2 is measured, not judged; whether the picture is still big enough is David's to judge on his phone.
- Six pictures on a page that already shows examples: the small copies keep the row light, and the test measures them.

## Questions for David

None open. Q11: 2, in the Summary.

## Definition of Done

Every item's locked tests pass, Help says what the badge means, and David has judged both screens on his phone.
