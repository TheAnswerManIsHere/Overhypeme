# Plan — Issue #1557: the name sheet gets a close button; a visitor who closes it sees the site as David Franklin

## Summary for David

**Problem.** The "What's your name?" sheet can't be closed without giving a name, so a visitor who doesn't want to give one can't use the site.

**What you get.**
- The sheet has a × in its corner on phones and desktops, and Escape also closes it.
- After closing it, the visitor sees every fact, card, and the Home page written about David Franklin (he/him), and the sheet stays away for the rest of that browser tab, reloads included.
- Opening the site fresh, or coming back another day, asks again. One exception, Q19 below: a tab the browser duplicates or restores keeps the close. David Franklin is never saved: not in the browser, and not to an account. Sign-up and onboarding start with an empty name, not David Franklin.
- Starting a meme or an Overhype opens the sheet again first (your Q16).
- A name the visitor typed always wins over David Franklin, and so does one someone deliberately sets to "David Franklin".
- Pages that never ask, and the shared meme and Overhype landing, behave exactly as today.

**What it leaves out.** Any on-page hint saying "you're seeing this as David Franklin" (agreed as next).

**Questions for David.**
- **Q18: a visitor who closed the sheet starts a meme, the sheet opens again, and they close it again. What happens?**
  1. The meme maker is cancelled and they go back to the fact page, still browsing as David Franklin. Trying again asks again.
  2. The meme maker opens as David Franklin.

  Recommendation: 1, and Astra agrees. Your Q16 answer settled that making something asks again; this settles what happens if they close it again. Option 2 would put David Franklin into memes people share.
- **Q19: browsers sometimes carry a tab's memory into a new tab: "Duplicate tab", reopening a closed tab or the whole browser after a restart, and some links that open a new tab. Is it OK for the close to carry over in those cases?**
  1. Yes. Those tabs keep browsing as David Franklin, and anything opened fresh asks again.
  2. No. Every new tab must ask again. That needs extra code to tell tabs apart, which is a lot of fiddly machinery for a small difference.

  Recommendation: 1, and Astra agrees.

**How you'll check it.** Signed out on your phone, close the sheet with the ×, browse a few facts and see David Franklin in them, then tap "Make a meme" and see the sheet come back.

**Costs and risks that are yours.** None. There's no paid AI run, nothing irreversible, and nothing in the database.

## Problem

The identity sheet is a gate: it cannot be dismissed without saving a name (PLAN_IDENTITY_FLOW.md, *The prompt is the welcome sheet*). David reversed that on 2026-12-03 (Issue #1557):

> Actually, I changed my mind. We really do need a close button. If someone closes it without setting a name, default to "David Franklin" "he/him".

## Direction

PLAN_IDENTITY_FLOW.md (the identity flow), amended by this reversal. David Franklin (he/him) is the system's default example person (PLAN_983_EXAMPLE_PEOPLE.md).

## Product Intent

Anyone can dismiss the name sheet. Once they have, the site renders as David Franklin (he/him) instead of blocking them. The fallback lasts for that browser tab (Q15 = 1). An action that puts the visitor's name into something made opens the sheet again first (Q16 = 1). A signed-in member whose account lacks a name gets the same tab-only fallback, and nothing is written to the account (Q17 = 1).

## Must Not Change

- The pages that never ask (`SUPPRESSED_ROOTS`), and the route-classification guard (#1547).
- The landing exception on `/m/:slug` and `/o/:slug`.
- A name the visitor typed, or a share link supplied, always wins over the fallback, including a half-completed identity.
- An account is never given a name or pronouns the person did not choose.
- Signed out, the visitor's name never leaves the browser (#719).
- A fact is never shown as "__": the fact page waits until there is a rendering identity, whether chosen or fallback.

## Settled Decisions

- **The fallback is a rendering identity, not a chosen one** (Astra, scope exchange). The identity module derives it. Dismissal makes rendering possible but never makes the chosen identity complete. It is identified by its source (a dismissed tab with no chosen name), never by comparing the string "David Franklin", so a visitor who deliberately types David Franklin is a chosen identity like any other. (The provider's one-time migration that clears a stored legacy "David Franklin" without the explicit flag is untouched: this plan never stores the fallback, so it never meets that migration.)
- **Tab lifetime means `sessionStorage`**, written only on a dismissal. A reload of the same tab keeps it, and a freshly opened tab or a later visit asks again. Browser session semantics also carry it into a duplicated tab, a restored tab or session, and a new tab opened with an opener (Astra, C5; MDN, *Window.sessionStorage*). David accepted that (Q19 = 1, 2026-12-03). It is independent of the landing exception's page-load lifetime. Signing out clears it with the rest of the browser identity.
- **Every reader of the name is classified once.** Oracle: `git grep -n "usePersonName()" -- artifacts/overhype-me/src ':!*.test.*'` at `origin/main` 4b76a2b returns 12 files.
  - Rendering, which switches to the rendering identity: FactCard, FactDetail, Home's hero and cold-mode check, Navbar's cold-mobile check, NameTag's displayed label.
  - Chosen, which stays on the chosen identity: Login's registration prefill, Onboard's starting name, AccountIdentityMirror, NameTag's editor draft, WelcomeModal's drafts, the gate's completeness and builder seed, and sign-out.
  - The provider's own exports are unchanged. The rendering identity is a new, separately named read, so a chosen-identity reader cannot get the fallback by accident. That is enforced by construction: no existing field changes meaning.
- **Three decisions, owned by the identity module** (Astra, scope exchange, C2). Today's single "should ask" splits into:
  - *may render*: chosen identity complete, or dismissed in this tab;
  - *should ask*: incomplete, not dismissed, or on a creation route;
  - *may start creation*: chosen identity complete.

  `mustWaitForIdentity` stays derived from *should ask* with an action pending, and dismissal does not satisfy it for creation. A pending in-page action is never released by a dismissal; it runs only when its own rule says so (below).
- **The creation boundary is the builder routes, not the in-page callbacks.** Oracle: `git grep -n "builderReady" -- artifacts/overhype-me/src ':!*.test.*'` returns the gate itself (`use-identity-gate.ts`, which defines it) and one consumer, `FactDetail.tsx`, for `/facts/:id/meme` and `/facts/:id/overhype` (and the old `/picture`, which redirects). Of the 19 `askBefore` call sites, none puts the visitor's name into made content: sorting, galleries, search, lightbox, copy, delete, opening share (the share dialog takes the recipient's name), comments (signed-out goes to sign-in), and downloading an existing picture. After a dismissal they run at once with the fallback. Before a dismissal they behave exactly as today. A future callback that does consume the name is marked as creation at its call site; this plan adds none.
- **Closing the sheet on a creation route cancels the creation and returns to the fact page** (Q18 = 1, David, 2026-12-03). This holds whether the visitor arrived by tapping "Make a meme" or by opening the URL directly. It also marks the tab dismissed, so the fact page does not ask again. Nothing pending runs later, and there is no reopen loop.
- **The close control**: an accessible × button in both responsive layouts, inside the focus trap (#723), labelled "Close". Escape also closes. A tap on the backdrop does not, so an accidental tap does not dismiss. Closing never saves a draft the visitor half-typed. Closing never sends a personalisation analytics event.
- **Signed in with an incomplete account** (Q17 = 1): the same dismissal and rendering, and the account save path is never called on close.
- **No database, API, or server change.** Ceremony tier: product, production phase, the full loop.
- Now / next / never: **now** the ×, the fallback rendering, and the ask-again rules. **Next** a "seeing this as David Franklin" hint. **Never** saving the fallback to a browser or account.

## Source-of-Truth Analysis

The chosen identity stays the single source of truth: browser storage signed out, the account signed in. Dismissal is a separate per-tab flag. The rendering identity is derived on read from the two and stored nowhere, so nothing can drift.

## Proposed Design

- **Identity module** (`lib/identity.ts`): add the dismissal input and the three decisions above. `shouldAskForIdentity` gains "not dismissed, unless on a creation route or an action pending for creation". `canShowPersonalizedContent` admits a dismissed tab. A new `isCreationRoute(path)` covers `/facts/:id/meme`, `/facts/:id/overhype` and `/facts/:id/picture`.
- **Dismissal store**: module-level, like `landingLapsed` and `pendingAction`, backed by `sessionStorage` behind the same never-throwing wrapper, and subscribable.
- **Rendering read** (`use-identity-gate.ts`, `useRenderIdentity()`, which has both the auth state and the browser copy): it returns `{ name, pronouns, isFallback }`. Signed in, each half resolves account first, then the browser copy, the same precedence WelcomeModal uses today. Today the browser mirror (`AccountIdentityMirror`) copies nothing for an account with no name, so an account with no name but she/her must still render she/her (Astra, C4). The fallback ("David Franklin", he/him) fills only a half still missing after that, and only in a dismissed tab. It writes nothing and changes neither completeness nor the builder seed. The rendering readers switch to it.
- **Sheet** (`WelcomeModal.tsx`): the × and Escape call one `dismiss()`. On a creation route that also navigates to the fact page.
- **Pending actions**: a pending action stays pending through a dismissal only if it is for creation. A non-creation pending action runs once the tab is dismissed, because the rule says it may run with the fallback.

## Testing Plan

- Unit (`identity.test.ts` and the gate tests): the rendering read's half-by-half precedence (signed-in account with pronouns but no name renders she/her with David Franklin; a typed name with no pronouns renders the name with he/him); the three decisions across loading / signed out / signed in × dismissed / not × creation route / suppressed / landing; the fallback identified by source, so a typed "David Franklin" is chosen; the dismissal survives in `sessionStorage` and clears on sign-out.
- Component: the × and Escape close the sheet without saving; the drafts reopen empty; the account save is never called on close.
- Browser (`identityFlow.spec.ts`), at phone and desktop width:
  - × releases the page and a fact renders with David Franklin, he/him;
  - a reload keeps it, and a new context asks again; a second page in the same context, opened the way `identityFlow.spec.ts` already opens one, follows Q19's answer;
  - a non-creation action waiting on the sheet runs exactly once on dismissal, and saving a name afterwards replaces the fallback and lets creation start;
  - "Make a meme" and a direct builder URL ask again, and closing returns to the fact page;
  - registration and onboarding prefill stay empty;
  - suppressed pages and the shared-meme landing are unchanged.

## Implementation Steps

One increment, one PR: the identity-module decisions and dismissal store with their unit tests; the provider's rendering read and the reader switch; the sheet's × and Escape; the creation-route cancel; the browser tests; the `decisions.md` override entry and a note in PLAN_IDENTITY_FLOW.md pointing at it.

## Risks and Mitigations

- **A rendering reader is missed, so it shows "__" or a cold layout after dismissal.** The classification above is drawn from the grep, and the browser test walks Home, a fact page and a card list after dismissal.
- **A chosen-identity reader starts reading the fallback.** Prevented by construction, because the fallback has its own read. The registration and onboarding prefill tests check it.

## Questions for David

- **Q18: a visitor who closed the sheet starts a meme, the sheet opens again, and they close it again. What happens?**
  1. The meme maker is cancelled and they go back to the fact page, still browsing as David Franklin. Trying again asks again.
  2. The meme maker opens as David Franklin.

  Recommendation: 1 (Astra agrees). Q16 settled that creation asks again; Q18 settles what happens if that request is dismissed. Option 2 puts David Franklin into memes people share.
- **Q19: browsers sometimes carry a tab's memory into a new tab: "Duplicate tab", reopening a closed tab or the whole browser after a restart, and some links that open a new tab. Is it OK for the close to carry over in those cases?**
  1. Yes. Those tabs keep browsing as David Franklin, and anything opened fresh asks again.
  2. No. Every new tab must ask again, which needs tab-detection machinery.

  Recommendation: 1 (Astra agrees: ordinary browser session semantics, no tab-detection machinery).

## Definition of Done

All three PR gates are green with the tests above, Codex review has run, and David's UAT passes the phone walk-through in the Summary.
