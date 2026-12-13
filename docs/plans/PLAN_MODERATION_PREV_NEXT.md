# Moderation review window: Previous and Next buttons (Issue #1594)

## Summary for David

1. **Problem.** In the moderation review window, the only way to move to the next or previous fact is the `j` and `k` keys. They are invisible unless you know them, and there is no way to do it with the mouse.
2. **What you get.** Two buttons at the top of every review window, beside "Review #N": **← Previous (k)** and **Next → (j)**. Clicking one does exactly what its key does: it opens the previous or next fact on the current page of the queue. Previous is greyed out on the first fact and Next on the last. Keys and buttons can be mixed freely.
3. **What it leaves out.** Moving across pages, a "3 of 20" position counter, and any change to which key does what.
4. **Questions for David.** None. Q1 is answered: the keys stay as they are, and the buttons name them as they work.
5. **How you'll check it.** At UAT, open a fact in the moderation queue and judge whether the two buttons are easy to find, read and use while moderating. Browser tests prove the rest before the merge: they move correctly, grey out at the ends, and a decision on the previous fact that finishes while you're on the next one leaves that fact open with its note. As with the keys today, moving away doesn't save a note you haven't submitted.
6. **Costs and risks that are yours.** None.

## Problem

The review window's only navigation is the `j`/`k` keys (PR #1555). David asked at that PR's UAT, step T2: "I'd like to add "<-Previous (j)" and "Next -> (k)" navigation buttons at the top of the window as well." (Issue #1594.)

## Direction

Seed readiness of the admin moderation console: David moderates every Seed fact himself. Admin console only.

## Product Intent

The moderation review window shows a Previous and a Next button at the top, beside "Review #N". Each moves through the queue exactly as its keyboard key does, and each shows its key: "← Previous (k)" and "Next → (j)".

## Must Not Change

- `j` opens the next fact and `k` the previous one.
- The keys' behaviour: movement within the current page only, no wrap-around, no page change; keys typed in a field do nothing; keys do nothing while the shortcut sheet is open.
- A decision still saving never closes the next fact opened by moving on.
- The shortcut sheet's contents.
- Member-facing screens.

## Settled Decisions

- **Q1 (David, 2026-12-12): option 1.** Keep `j` = Next and `k` = Previous; label the buttons as the keys work.
- **Exact parity with the keys.** The buttons move within the current page, never wrap, never change page. Previous is disabled where `k` would not move, and Next where `j` would not.
- **One navigation rule (Astra, scope exchange, A1).** The keys and the buttons derive their destination from one function in `FactReviewsPanel`. That keeps navigation where it lives today; the review window's own shortcut handler, which ignores resolved reviews and decisions still saving, is not involved. The window receives two optional callbacks (`onPrevious`, `onNext`), each absent when that direction cannot move, and renders a button disabled when its callback is absent.
- **The edge where the open review has left the page.** Approving the humor note can leave the window open while a stage-filtered queue reloads without that review. Today `j` then opens the first fact on the page and `k` the last. The buttons do the same, so both are enabled whenever the page holds any other fact. Both are disabled when the page holds no fact other than the open one.
- **Affected-surface inventory.** The class is "navigation between reviews". `git grep -n "setSelectedReview" artifacts/overhype-me/src` finds the only movers: the row click, the row's open button, the `j`/`k` handler, the close callback, and (since PR #1848 — Moderation: show a decision that failed after moving on with j/k (#1564)) "Open it" on a failed decision's line. Only the `j`/`k` handler steps through the list, and it is the one the new function replaces. `ReviewModal` has one render site.
- **The labels read exactly "← Previous (k)" and "Next → (j)"**, parentheses and lowercase keys included (Astra, C2). The shared `Button` uppercases its text (`Button.tsx:42`), and neither `Kbd` wrapper resets that, so these two buttons apply normal text casing locally. No shared button and no other shortcut label changes.
- **The buttons carry no `data-shortcut` attribute**, because the queue already owns `j`/`k` navigation. The key handler keeps consuming `j` and `k` on a page with facts, even at an end, as it does today.
- **Moving away does not save an unsubmitted Admin Note**, by button as by key today (the window is remounted per review). This is kept under the exact-parity decision. Draft protection would be new scope (*next*, if David wants it).

## Proposed Design

- In `FactReviewsPanel`, extract the step calculation from the `j`/`k` handler into `stepFrom(list, currentId, direction)`, returning the review to open or null when nothing would move. "Nothing would move" means the list is empty, or the result is the review already open. The key handler and the buttons both call it.
- `ReviewModal` gains `onPrevious?: () => void` and `onNext?: () => void`. The header's left group (icon, heading, badges) is unchanged. A small button pair sits before Close: "← Previous" with `k`, and "Next →" with `j`. Each is disabled when its callback is absent, and each has an accessible name ("Previous fact (k)", "Next fact (j)").
- The header row is made to wrap explicitly: today only the heading-and-badges group wraps. The button pair wraps as a unit, and Close stays at the far right. At phone width the pair, the badges and Close all stay visible and usable, with no sideways scroll.

## Admin/User UX Impact

Admin only: the moderation review window's header gains two buttons. No other screen changes.

## Testing Plan

Extend `artifacts/overhype-me/e2e/moderationKeyboard.spec.ts` (runs in required CI, `e2e:surfaces`). The stub keeps its two-review default and lets a test supply one or three reviews, so the existing tests are unchanged:

- **Clicks move one fact in displayed order**, mixed with keys: open the first fact with `j`, click Next (second fact), press `j` (third), click Previous (second).
- **Ends grey out, no wrap and no page change:** on the first fact Previous is disabled, and on the last Next is disabled, with the stub advertising a second page so the test shows Next does not cross it. A page of one review has both disabled.
- **The labels read as specified:** the displayed text, read with `useInnerText: true` so casing is what is on screen, is exactly "← Previous (k)" and "Next → (j)". The accessible names are checked separately.
- **The header fits at phone width:** a capture at 390 px shows the pair, the badges and Close visible, with no sideways scroll.
- **A decision still saving never disturbs the fact opened by Next:** accept the first fact with its answer held, click Next, type a note, release the answer, and the second fact stays open with its note.
- The existing keyboard tests, and PR #1848's failed-decision tests, pass unchanged.

A unit test of `stepFrom` covers the empty list, the single item, both ends, the middle, and the open review being absent from the list.

## Implementation Steps

1. `stepFrom` and its unit test; switch the `j`/`k` handler to it.
2. The `onPrevious`/`onNext` props and the header buttons.
3. The browser tests above.

## Risks and Mitigations

- **Labels shown in capitals** by the shared button style: casing is set locally, and the inner-text assertion catches a regression.
- **Header crowding on a phone:** the header wraps explicitly, and the phone-width capture checks it.

## Questions for David

None open. Q1 answered 2026-12-12: option 1.

## Definition of Done

The two buttons are in every review window's header and move exactly as `j`/`k` do. The tests above pass in CI. The PR carries its UAT section: one human step, whether the buttons are easy to find, read and use, plus the ci steps above. Codex review has returned for the head and every thread is resolved.
