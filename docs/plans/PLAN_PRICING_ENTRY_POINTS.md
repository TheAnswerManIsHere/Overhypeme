# Plan: standing ways into the pricing page

Workstream: #1502

## Summary for David

1. **Problem.** No link you can always see leads to the pricing page. Today you only reach it after hitting a wall: running out of credits, or trying a Legendary-only feature. A member who wants credits before running out can't get there at all, and on a phone the top of Profile has no way in either.

2. **What you get.**
   - **Your credit balance in the header,** next to your avatar, on phone and desktop, whenever you're signed in. Tapping it takes you to the credit pack on the pricing page, already in view. While the balance is loading or can't be read, the chip says so rather than showing "0". It updates about every 30 seconds, and straight away after you make an Overhype or buy credits or a membership.
   - **"Get more credits" on Profile's Credits card,** for everyone, members included. It goes to the same place.
   - **"Pricing" in the footer,** signed in or out.
   - **"Go Legendary" at the top of Profile on phones,** as it already is on desktop, still only for non-members.
   - **The existing "Get more credits" link** in the Overhype maker now lands on the credit pack too. It used to open the top of the page.

3. **What it leaves out.** The nav tabs, the pricing page's contents, the purchase flow, and Legendary wording elsewhere (#1483).

4. **Questions for David.**
   - **Q2: Which pages get the footer "Pricing" link?** A few full-screen pages have no footer at all: account set-up and email-check, account-problem screens, page-not-found, and the admin console. (Sign-in and registration do have it, so they get the link.) **Recommendation: only the ordinary pages that already have the footer** (Astra agrees). Adding it to those full-screen pages would mean putting it on screens whose job is to finish one task.

5. **How you'll check it.** On your phone and on desktop, signed in: find the chip, tap it, and see the credit pack; tap "Get more credits" on Profile and see the same; find "Pricing" in the footer. On a free account on your phone, see "Go Legendary" at the top of Profile. Then judge whether each one is easy to find and clear.

6. **Costs and risks that are yours.** None. No paid AI runs, nothing irreversible, no shortfall to accept.

## Problem

Nothing permanent in the app links to `/pricing`. It is reached only from a wall: out of credits in the AI-picture flow (`AiPictureFlow.tsx:642`, a native anchor to `/pricing#credits`), a Legendary-only feature (`AccessGate.tsx`), the meme page's CTA bar (`CTABar.tsx`), and Profile's "Go Legendary" for non-members (`Profile.tsx:993`, desktop block only; `SubscriptionPanel.tsx:551`, lower on the page, both layouts). Profile's Credits card (`CreditsCard.tsx`) shows the balance and offers no way to buy. So a Legendary member who wants credits before running out has no route at all. A non-member on a phone has only the subscription panel far down Profile: they have a way in, but no easy one to find (Astra, scope exchange).

## Direction

Product strategy (`docs/ai-context/product-strategy.md`, approved 2026-11-11): credits, packs and membership are how the product makes money. This increment makes it true that someone who has already decided to buy is never blocked by navigation.

## Product Intent

Anyone who decides on their own to buy credits or a membership can reach the pricing page from wherever they are, on any screen size and whatever their tier:
1. **Header credits chip.** Signed-in users see their credit balance in the header beside the avatar, on mobile and desktop. Tapping it opens the credits section of the pricing page (`/pricing#credits`).
2. **Credits card button.** Profile's Credits card has a "Get more credits" action to `/pricing#credits`, for every tier, members included.
3. **Footer link.** The footer carries a "Pricing" link to `/pricing`, on every page that uses the site footer (Q2), signed in or out.
4. **Mobile "Go Legendary".** Profile's "Go Legendary" action for non-members appears in the mobile block as well as the desktop one.

## Must Not Change

- The pricing page itself (content, plans, purchase flow) — #1447's territory.
- Every existing wall-triggered entry point keeps working and goes where it goes today. The one deliberate improvement: a link to `/pricing#credits` now lands on the credit pack (Proposed Design).
- The primary nav keeps exactly its four destinations (Facts, Top Facts, Library, Activity).
- Tapping the avatar still opens Profile.
- No purchase, grant or balance logic changes; the chip only reads the balance that already exists.
- The mobile header still fits on a small phone without wrapping or hiding existing controls.
- Scrolling behaviour outside `/pricing#credits` is unchanged, including admin Help's own fragment scrolling (`useFragmentScroll.ts`).

## Settled Decisions

- No Pricing tab in the primary nav: those tabs are places to read facts (David, Q1: 1, 2026-12-03, on my recommendation).
- The chip and the Credits card button go to the credits section of the pricing page, not the top.
- **The chip's balance source is the member credit ledger read the Credits card already uses** (`GET /api/me/credits`, `artifacts/api-server/src/routes/memberCredits.ts:16`), asked for the smallest page. There is no new endpoint and no second source of truth for the balance. The other client read of the balance (`/api/member-pictures`, used by the pricing page's account line) returns the same balance: both sum `credit_ledger` for the user (`lib/credits/ledger.ts:32` `creditBalance`; `lib/credits/statement.ts:75`). This plan does not touch it.
- **Affected-surface inventory.** Class: every in-app link whose destination is the pricing page. Oracle: `git grep -nE '"/pricing' -- 'artifacts/overhype-me/src' ':!*.test.*'`. Run on `main` at `52c0579`, it returned `App.tsx` (the route), `AccessGate.tsx` (2), `SubscriptionPanel.tsx`, `AiPictureFlow.tsx` (the one `#credits` link), `UnifiedUpgradeModal.tsx`, `analytics.ts`, `Profile.tsx`, `CTABar.tsx` (2) and `upgradeDestination.ts` (re-run after Astra's round 1 corrected the earlier list). Only `AiPictureFlow.tsx` targets the credits section, so it is the one existing link whose landing changes. The rest keep going to the top of the page.
- **The footer lives in one place.** `Layout.tsx`'s footer is the only site footer, so one edit reaches every page that uses it. The pages without it (Q2) are known: `AccountStateShell.tsx`, the onboarding and check-email screens, `not-found.tsx` and the admin console (Astra, scope exchange).
- Now: the four entry points and the credits landing. Next: nothing scheduled (#1483 owns Legendary wording; Phase 10, #1494, owns money correctness). Never (this work): a Pricing nav tab; restoring the deleted account dropdown.
- Ceremony: production-phase product code, full loop, tier `product`.

## Proposed Design

**Header chip.** It appears only for a signed-in user, in both the mobile top bar and the desktop bar, immediately left of the avatar. It is a link and stays usable in every state.
- **Loaded:** the balance as a number with the credits mark. A negative balance, which the ledger allows, shows as negative. A large number is shown in full; it must still fit (Testing Plan).
- **Loading:** a neutral placeholder. Never a number.
- **Read failed:** the credits mark with no number, still linking to pricing. An unknown balance is never shown as zero.
- Its accessible name says what it is and where it goes, e.g. "12 credits, get more".
- **Freshness.** The chip agrees with the ledger to within the Credits card's existing refresh interval while it is on screen. It also refreshes immediately after events this client itself causes: an Overhype spend, a pack purchase confirmed on the pricing page, and a membership confirmed on Profile (Profile already refreshes the credits read). It uses the Credits card's query-key family, so the spend and purchase invalidations refresh both. Each refreshes periodically while mounted. The two may ask for different statement lengths and so make separate requests; that is accepted. The Credits card keeps its balance and its lines from one complete statement. Mount-time-only is not acceptable.

**Credits card button.** "Get more credits" sits on the card for every tier and stays available while the card is loading or showing an error.

**Footer link.** "Pricing", beside "Contact support", in `Layout.tsx`'s footer.

**Mobile Go Legendary.** Same action, same condition (`!isLegendaryMember`), added to Profile's mobile header block.

**Landing on the credits section.** Today `ScrollToTop` (`App.tsx:256`) scrolls to the top on every route change. Wouter changes routes through history without scrolling to fragments, and the pricing route loads lazily, so a correct URL alone does not land on the offer (Astra, C2). The landing is specific to `/pricing#credits`, not a general fragment handler, because admin Help already owns fragment scrolling inside its own container (`useFragmentScroll.ts`). Invariant: **once the pricing view has mounted, an arrival at `/pricing#credits` brings the credit-pack name, price and Buy action fully into the viewport, not under the sticky header.** That holds for an in-app link from another page (the lazy route included), a full page load (the existing native anchor), and a credits link activated while already on that destination, including after scrolling away without the URL changing, which repeats the landing. A pending landing is cancelled when the visitor leaves. The existing top reset yields for this destination only.

## Admin/User UX Impact

Four new visible controls, specified above. The chip's states are loaded (any whole number, negative included), loading and read-failed. The other three controls have no states. Read-only accounts see the controls: all four only navigate. Admins see the chip like any signed-in user. Copy: "Get more credits", "Pricing" and "Go Legendary", the last unchanged.

## Testing Plan

Runners: `pnpm --filter @workspace/overhype-me test` (vitest) and `pnpm --filter @workspace/overhype-me e2e <spec>` (Playwright).

Automated invariants:
- **Visibility by audience.** The chip is present exactly when signed in, in both bars. The Credits card button shows for every tier, Free, Legendary and admin included. Go Legendary shows in both Profile blocks exactly when the user is not a member. The footer link shows signed in and signed out. Each is checked with negative cases.
- **Chip states.** It never renders a number while loading or after a failed read. It renders a negative balance as negative. It stays a working link in all three states. It re-reads after the spend, pack and membership events.
- **Destinations.** The chip and the card button go to `/pricing#credits`; the footer link goes to `/pricing`. Every pre-existing pricing link's destination is unchanged.
- **Credits landing, in a browser.** At 390×844, 820×1180 and 1440×900 (the viewports `pricingFirstScreen.spec.ts` uses) and at 320×568: from another page via the chip, from `/pricing` scrolled to the bottom via the chip, by a full load of `/pricing#credits`, with the pricing view's first load delayed, and by a repeat click while the URL already carries `#credits`. Each time the pack's name, price and Buy action are inside the viewport and topmost at their points, using the same uncovered-check `pricingFirstScreen.spec.ts` uses. Negative case: a route change with no fragment still lands at the top.
- **Header fit, in a browser.** At 320×568 with balances `7`, `-3` and `123456`, the mobile top bar stays one row and the wordmark, search, chip and avatar each stay visible and clickable. Desktop at 768 and 1024 widths: the search field, name tag, chip and avatar don't overlap.

UAT (judgement only): whether each entry point is easy to find, and whether the chip reads as "my credits, get more".

## Implementation Steps

1. Fragment-aware landing, with its browser test.
2. Header chip, with its states, freshness and fit tests.
3. Credits card button, footer link and mobile Go Legendary, with their visibility tests.
4. The PR's UAT and Post-merge verification sections.

## Risks and Mitigations

- **The header crowds on a small phone.** Mitigated by the 320-wide fit test with a six-digit balance. If it fails, the chip drops its decoration before any existing control moves.
- **The chip's background reads add API load** on every page for signed-in users. It uses the smallest statement and the Credits card's existing interval. On Profile, where both show, there may be two bounded reads per interval; accepted rather than adding synchronisation machinery.
- **The landing could change other routes' scrolling.** It is scoped to `/pricing#credits`. The negative test pins that a route change with no fragment still opens at the top.

## Questions for David

- **Q2: Which pages get the footer "Pricing" link?**
  1. **Only the ordinary pages that already have the site footer (recommended).** The full-screen task pages (sign-up, email check, account-problem screens, page-not-found) and the admin console stay as they are.
  2. **Every screen.** Each of those layouts gets its own link.

  Astra's view: option 1, to keep this work on browsing and buying (scope exchange, C1). My view: option 1. Those screens exist to finish one step, and a pricing link there pulls people off it.

## Definition of Done

- All four entry points and the credits landing are live on the Repl's dev app and can be exercised there.
- Every invariant in the Testing Plan passes in CI.
- The PR carries the UAT section and the Post-merge verification section.
