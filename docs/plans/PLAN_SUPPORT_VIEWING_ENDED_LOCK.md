# Plan: once a viewing as a member ends, only Exit works

Workstream #1690. Follows the support desk plan (`docs/plans/PLAN_ADMIN_USERS_SUPPORT.md`, #1615), increment 5 (PR #1671).

## Summary for David

1. **Problem.** When a viewing ends, for example because the member pressed Stop, the bar says so, but everything under it can still be clicked. Every click then lands on pages the server now refuses, and they show errors.
2. **What you get.**
   - **Lock on any ending.** The moment the tab learns the viewing has ended, for whatever reason, the page under the bar dims and stops responding to clicks and to the keyboard. Already-open menus and windows are included.
   - **Exit stays usable.** The bar stays on top with its message and Exit, Exit is the one thing that can be pressed, and keyboard focus moves to it.
   - **The reason still shows.** The bar still says which ending it was.
   - **The lock is immediate.** The first click refused after a Stop triggers the lock straight away, not after the bar's next 15-second check.
   - **No false locks.** A dropped connection or a server error does not lock the page. Neither does the bar's own countdown reaching zero. Only the server saying the viewing has ended does.
3. **What it leaves out.** Any server change. Increment 5's rules and Exit's full page load are unchanged.
4. **Questions for David.** None.
5. **How you'll check it.**
   - Start a viewing as your test member, and open a menu on one of their Library pictures.
   - In the member's inbox, press Stop.
   - Back in the viewing tab, click the page. Expect it to dim at once with only Exit working, and Exit to bring you back.
   - Your judgement is whether the locked screen reads clearly.
6. **Costs and risks that are yours.** None.

## Problem

David, 2026-12-07, after increment 5's UAT: "I revoked access and it worked by immediately switching state but when I attempted to continue navigating the site below, it started throwing content errors (which is by design, I know). However, what should happen is when access is revoked, the ONLY thing the admin should be able to click is the Exit button. The rest of the site should be locked so that no additional navigation clicks can do anything."

## Direction

The support desk's "sign in as a member, look only, with permission" (#1615, PR #1671). Increment 5's rule 8: a bar driven by the server's answer (`GET /api/support-viewing`). Its rule 7: Exit restores the admin by a full page load.

## Product Intent

- **The lock.** When the tab learns the viewing has ended, everything except the bar is dimmed and cannot be operated by pointer or keyboard. That covers the routed page, controls mounted outside the router, and already-open menus and dialogs portalled into the document body. The bar and its Exit stay operable. The bar still names the ending.
- **What counts as learning it has ended:**
  - the server's state answer says `ended`; or
  - any request from the tab is refused with `401 SUPPORT_VIEWING_ENDED` or `401 SUPPORT_VIEWING_INVALID`.
- **An immediate re-check.** A refusal of that kind starts an immediate re-read of the server's state, so the bar can name the reason.
- **Never lock on a guess.** None of these locks the page:
  - a network failure;
  - a 5xx;
  - any other 401;
  - a `403 SUPPORT_VIEWING_NOT_ALLOWED`, which is an ordinary look-only refusal;
  - a failed state read with no definite refusal;
  - the bar's countdown reaching zero on the client.

## Must Not Change

- Exit still restores the admin by a full page load (`exitViewing`), including its retry-safe handling of a lost answer.
- A live viewing behaves exactly as it does today.
- No server change. Increment 5's eight rules stand.

## Settled Decisions

- **Locks are sticky.** Once the lock is established it never lifts in that page: a later failed read, or a stale `live` answer that was already in flight, cannot reopen the page. Only Exit's full page load leaves. Reasoning: the server ends a viewing permanently (`ended_at` is written once), so a `live` answer read after an ending can only be stale.
- **Fall back to no reason when the re-read fails.** If a definite refusal locks the page and the state re-read then fails, the bar shows the ending without a reason ("This viewing has ended."). It never invents one.
- **Approach (settled in the loop).** The bar's state moves into one small shared store that both the bar and the lock read. The fetch interceptor in `main.tsx` feeds that store. The lock is the `inert` attribute on every direct child of `document.body` except the lock's own container, which holds the ended bar, fixed at the top above every layer. A `MutationObserver` makes any body child added later inert as well, which covers portals opened after the lock. Focus moves to Exit. A dim backdrop shows the page is locked.
- **Boundaries.**
  - Now: the lock, as above.
  - Next: nothing.
  - Never: locking without the server's answer or a definite support refusal.
- **Ceremony.** Production-phase feature, frontend only, full ceremony.

## Proposed Design

**Today.** `SupportViewingBar` (`artifacts/overhype-me/src/components/supportViewing/SupportViewingBar.tsx`) reads `GET /api/support-viewing`:
- on mount, every 15 seconds while the tab is shown, and when the tab is shown again;
- it computes `live = answer.state === "live" && remaining > 0`, so a countdown at zero already shows "ended" text.

The server (`middlewares/supportGate.ts`, `refuseSupportRequest`) refuses an ended viewing's requests with `401 {code: "SUPPORT_VIEWING_ENDED"}` and an unknown credential with `401 {code: "SUPPORT_VIEWING_INVALID"}`. Off-list routes get `403 SUPPORT_VIEWING_NOT_ALLOWED`. The interceptor in `main.tsx` already inspects responses without consuming them (`inspectForReadOnly`).

**1. A store, `src/lib/supportViewingState.ts`.** A module-level store read with `useSyncExternalStore`, holding:
- `answer`: the last server answer, or null;
- `readFailed`: a boolean;
- `ended`: either null, or `{ reason: string | null }`, and sticky once set.

It exposes three operations:
- **`refresh()`** reads `GET /api/support-viewing`, with at most one read in flight; concurrent callers share it. Refusals are the exception to sharing an existing read: refusals share one fresh state read begun after the first refusal. A read already in flight before that refusal is superseded for this purpose; its eventual answer cannot reopen the page (the lock is sticky) and cannot stand in for the fresh re-check. Whether the superseded request is cancelled is an implementation choice.
  - A 200 `ended` answer sets `ended` with its reason.
  - A 200 `live` answer updates `answer`, but only while `ended` is null.
  - A 401 with either support code sets `ended` (reason null if it was not already known) and starts no further read.
  - Anything else sets `readFailed` and leaves `ended` alone.
- **`noteRefusal(code)`** is called by the interceptor for the two 401 codes. It sets `ended` (keeping any known reason) and calls `refresh()` once.
- **`subscribe` / `getSnapshot`**, for React.

**2. The interceptor.** Only while a support credential is present, `main.tsx` clones a 401 response and reads its JSON `code`:
- `SUPPORT_VIEWING_ENDED` or `SUPPORT_VIEWING_INVALID` calls `noteRefusal`;
- anything else is ignored.

The caller still gets the original response. Requests to `/api/support-viewing` are skipped here, because the store handles its own refusal, so there is no loop.

**3. The bar.** It reads the store instead of its own state.
- **Live:** shows today's text while `ended` is null and the answer is live. When the countdown reaches zero on the client, the bar shows "ending…" text and calls `refresh()`. It does not lock.
- **Ended:** shows the reason's words, or "This viewing has ended." when the reason is null, plus "Press Exit to return to your own account."

**4. The lock, `SupportViewingLock`.** It mounts once when the tab is viewing. When `ended` becomes non-null, it renders into its own body-level container (`data-support-viewing-lock`):
- a full-viewport dim backdrop, with `aria-hidden` and `pointer-events` absorbing clicks;
- the ended bar fixed at the top, with the highest z-index used by the app (above the `z-[9998]` ImageCard menus).

It then:
- sets `inert` on every other direct child of `document.body`;
- observes `document.body` for added children and makes each one inert too;
- moves focus to the lock's Exit.

`inert` stops interaction with the elements, but it does not unregister JavaScript listeners on `document`, and several exist: ImageCard's outside-click and Escape handlers, the Tab and Escape handling in `lib/dialogFocus.ts`, WelcomeModal's Escape (whose dismissal can navigate), and Radix's Escape listener, which runs in the document's capture phase. So while locked, the lock intercepts input before those handlers can act:
- listeners on `window` in the capture phase, which runs before the document's, stop every keyboard, pointer, mouse, touch and click event, including input that starts inside the lock container (Escape pressed on the focused Exit, a press on the backdrop or the bar), so none of it reaches handlers beneath;
- Tab and Shift+Tab keep focus on Exit;
- the one exception is Exit's own activation: a pointer click, Enter or Space on Exit still runs Exit, and that activation operates nothing beneath. The exception is Exit's activation, not the whole lock subtree.

The lock container explicitly sets `pointer-events: auto`. An open Radix modal sets `document.body.style.pointerEvents = "none"`, which is inherited and would otherwise disable Exit; a higher z-index alone does not fix that. The in-flow bar stays under the lock, inert, as a spacer.

## Admin/User UX Impact

Admins only. While a viewing is live, nothing changes. Once it has ended, the page under the bar is dimmed and unresponsive, and the top bar says the viewing ended (with its reason when known) and offers Exit, already focused.

## Security, Permissions, and Validation

The change is client only and changes no authorization: the server already refuses everything after an ending. The lock is a usability boundary, not a security one.

## Testing Plan

Each invariant is proven by a test in the PR.

- **The store (vitest, `src/components/supportViewing/supportViewing.test.tsx` or a sibling):**
  - Invariant: only a server `ended` answer or one of the two support 401 codes establishes `ended`.
  - Negative cases that must not lock:
    - a network rejection;
    - a 500;
    - a plain 401;
    - a 403 `SUPPORT_VIEWING_NOT_ALLOWED`;
    - a live answer whose `endsAt` has passed on the client clock.
  - Invariant: `ended` is sticky. Once established, a later failed read or `live` answer does not clear it, including a live answer that arrives after the refusal.
  - Invariant: a refusal followed by a failed re-read keeps `ended` with reason null, and the bar shows the reasonless words.
  - Invariant: concurrent refusals start one state read, and a refused state read starts none.
  - Invariant, the ordered race: a scheduled state read starts while live; then a request returns `SUPPORT_VIEWING_ENDED`, and the lock is established at once; then the earlier read returns a stale `live`. The page stays locked, and a fresh state read begun after the refusal delivers the ending reason without waiting for the poll.
- **The interceptor (vitest):** a 401 carrying either code, from any route, notes the refusal, and the caller still receives the original response body. A refusal from `/api/support-viewing` is not routed back through `noteRefusal`.
- **The lock (vitest/jsdom):**
  - once ended, every body child except the lock container is `inert`;
  - a node appended to body afterwards is made `inert`;
  - Exit is focused, and pressing it calls `exitViewing`;
  - while live, nothing is inert.
- **The browser (Playwright, `e2e/supportViewingLock.spec.ts`, added to `e2e:surfaces`).** API stubs drive the viewing's state, the way `supportAccessPage.spec.ts` stubs its endpoint. With a viewing credential in sessionStorage, the state turns ended (a request answers 401 `SUPPORT_VIEWING_ENDED`) in two scenarios: with an ImageCard portal menu open, and with a real Radix dialog open (its body-level pointer suppression is the case that matters). In each:
  - a click on a page link does not navigate;
  - a click on the open surface's controls, Escape (including with Exit focused), and a press on the backdrop do nothing to the underlying surface, which stays open;
  - Tab and Shift+Tab keep focus on Exit;
  - Exit performs the full page load, both by a real pointer click and by keyboard activation.

  Run it in CI's `E2E Smoke (surfaces)` shard.
- **UAT.** One `human` step, judgement only: whether the locked screen reads clearly after a real Stop on the dev site.

Runners: `pnpm --filter @workspace/overhype-me test` and `pnpm --filter @workspace/overhype-me e2e:surfaces`.

## Implementation Steps

1. The store and its tests.
2. Move the bar onto the store, with the client-countdown change.
3. Add the interceptor hook and its tests.
4. Add the lock component and its jsdom tests, and mount it beside the bar in `App.tsx`.
5. Add the Playwright spec and put it in `e2e:surfaces`. Add an a11y inventory entry if the guard requires one.
6. /simplify, then the PR with its UAT section and Post-merge verification ("none needed beyond the build": no server change).

## Risks and Mitigations

- **Document-level handlers beneath act while locked** (menus' and dialogs' Escape, outside-click, Tab). The window-capture interception stops them; the browser test proves it with a real Radix dialog and an ImageCard menu.
- **An open Radix modal's body `pointer-events: none` disables Exit.** The lock container sets `pointer-events: auto`; a real pointer click on Exit with the dialog open proves it.
- **A stale answer reopens the page.** The lock is sticky, by test.
- **A false lock from a flaky connection.** Network and 5xx failures are negative tests.
- **A portal mounted after the lock.** The observer covers it, by test.

## Definition of Done

- Every invariant in the Testing Plan is proven by a test, and CI is green.
- On the dev site, a real Stop during a viewing locks the page on the next refused request or the next 15-second check, whichever comes first. Exit then brings the admin back.
