# An upgrade never costs a member their place or their work

Acceptance lock: required

Workstream: #1566 (Launch Phase 17), item W17.

## Summary for David

**Problem.** You upgraded halfway through an Overhype, landed on your Profile, and lost everything you had chosen.

**What you get.**
- Go Legendary or buy Hypium from anywhere, and you come back to the same place in the same page, with a short message saying what you bought.
- The Overhype page remembers everything: who, name, pronouns, photo, gag, style, shape, sharing, watermark, and the permission tick for that photo.
- The meme builder, fact submissions, comments, Profile edits, support messages and reports are kept too.
- It's all kept if you decide not to buy. Pricing gets a "Back to what you were doing" link.
- What you unlocked is ready to use, and nothing is chosen or made for you. (Rules that already exist still hold: Return, for one, works only on an Overhype delivered in your current membership month.)
- Signed out, Join and Buy take you through sign-in and straight on to the checkout you picked.

**What it leaves out.** The admin console, and the scrolling and sharing work that comes next.

**Questions for David.**
- **Q1: If a bank or a sign-up email finishes in a different tab, should private writing come back there too?** Overhypes, memes and photos will, in the same browser. This is about reports, counter-notices, support messages and Profile edits.
  1. **Keep them in the first tab only (recommended).** Closing that tab loses them, so nobody else at that computer can read a half-written report. The second tab says where your writing is, and "Check your email" says to keep the first tab open.
  2. **Keep them in the browser for a day,** so they come back in any tab. A half-written report could then be read by the next person at that computer. A counter-notice would still need its emailed link opened again.

  Astra recommends 1 as well.

**Answered on my recommendation.**
- How long is work kept? A day, in that browser, for your account only. The meme builder goes from an hour to a day.
- Are private reports and support messages kept too? Yes, because you said "anytime". Passwords are never kept.
- You hit the daily photo limit and upgrade: is the refused photo kept? Yes, on your device for up to a day, so you don't pick it again.
- Membership Hypium can arrive a few seconds after the payment. The page says it's on its way and updates by itself.

**How you'll check it.** On the dev site, fill in an Overhype for a friend, tap a locked style, go Legendary, and find everything as you left it, tick included. Do it again and back out. Then buy Hypium from a half-made meme.

**Costs and risks that are yours.** If a payment finishes in a different browser or on another device, you land on Profile or Pricing as today, and your unfinished work waits in the first browser. This needs your approval, not my standing go-ahead, because it touches checkout and sign-in and has a question for you; prices, charging and what you get for your money don't change.

## Problem

`UnifiedUpgradeModal.tsx` sends every offer to plain `/pricing`. `destinationAfter` (`checkoutFlow.ts`) then picks Profile or Pricing from the purchase kind alone. `AiPictureFlow.tsx` holds every choice in component state, so leaving destroys it. Signed out, `useCheckoutStart` returns the buyer to Pricing and drops the price they chose. David hit the first three on 2026-12-22.

## Direction

Launch Phase 17, David's ten-journey walk, first in his approved build order. This makes it true that deciding to pay never costs a member anything but the price.

## Product Intent

- PI-1 [increment 1]: After buying a membership or a Hypium pack from any offer or link inside the app, the member is back on the page they left, at its same address, and is told what they bought.
- PI-2 [increment 1]: On return, without a reload, the feature that was locked is usable wherever the existing rules allow it (a redo still needs a picture made in the current membership month), no longer shows as locked, and has not been selected, and nothing has been made, sent or changed.
- PI-3 [increment 1]: On return from a membership whose Hypium has not arrived, the page says it is on its way, does not offer to sell more, and becomes ready to use by itself when it arrives. When it has already arrived, it says nothing of the kind.
- PI-4 [increment 1]: Signed out, Join (the interval shown) and Buy go through signing in or creating an account to the checkout for that same choice, including after resetting a forgotten password.
- PI-5 [increment 1]: Pricing reached from inside the app offers a way back to that page without buying, and checkout's way back to Pricing, and backing out of signing in, keep it.
- PI-6 [increment 2]: An unfinished Overhype comes back with who, name, pronouns (a pet's too), photo, gag, style, shape, sharing and watermark as they were, bought or not.
- PI-7 [increment 2]: The friend's-photo permission tick comes back ticked for the same photo and person.
- PI-8 [increment 2]: An unfinished meme comes back with every choice as it was, including Someone Else with a part-typed name, and the watermark.
- PI-9 [increment 2]: On either making page the control whose offer was opened is on screen on return.
- PI-10 [increment 3]: A fact being submitted, a comment (on a fact's page or opened from its card), Profile's typed edits, a support message, a report and a counter-notice come back as typed, bought or not, even when the member leaves straight after the last keystroke.
- PI-11 [increment 3]: A photo refused by the daily upload limit is still there, with its framing, after the upgrade, ready to try again.
- PI-12 [increment 3]: Returning to a fact opens the gallery tab the member was on.

## Must Not Change

- MNC-1 [increment 1]: Pricing opened on its own ends on Profile (a membership) or Pricing (a pack), with today's confirmations, including after an earlier interrupted journey in the same tab.
- MNC-2 [increment 1]: Prices, purchase permissions, and when a purchase is confirmed and granted are unchanged. One purchase attempt still takes one payment.
- MNC-3 [increment 2]: Restoring never makes an Overhype or a meme. A request whose answer was lost before leaving is retried as the same request, so it is charged once.
- MNC-4 [increment 2]: A tick does not carry to a different photo, person or statement (a person's and a pet's differ, and so do wording versions), or to another Overhype.
- MNC-5 [increment 2]: No Overhype or meme draft is shown to a different account, and signing out removes them.
- MNC-6 [increment 2]: A link that names a gag or Someone Else opens on what it names.
- MNC-7 [increment 3]: No password and no one-use link token is stored in a draft or put in a return address, and Profile still asks before a typed password is lost.
- MNC-8 [increment 3]: No other form's draft, and no kept photo, is shown to a different account or to an unrelated later sign-in, and signing out removes them.

## Settled Decisions

- **The universal rule, the kept tick, and unlocked-but-not-chosen** are David's words of 2026-12-22 (Issue #1566, comment 7966531187, W17).
- **"Anytime" is read as written.** The Hypium chip and the footer's Pricing link are on every page, so every member form beneath them is in scope. Sensitive forms get tab-only storage, never passwords, cleared on sending, sign-out and tab close. Astra first proposed asking David, then agreed.
- **A refused photo is kept**, because the alternative is an exception to "I never lose anything". It is held on the device only; the server's photo-retention rules are untouched.
- **Every link to Pricing inside the app carries the page it was on**, the footer's and help's included. "On its own" means a typed, bookmarked or outside address.
- **Work is kept for 24 hours from the last edit**, the length comments and submissions use now and the time the server holds a friend's new photo (`friendPhoto.ts`, `FRIEND_PHOTO_OPEN_MS`).
- **Affected surface.** Class: every way from inside the app to `/pricing` or `/checkout`. Oracle: `grep -rnE '/pricing|/checkout|upgradeNavigation'` over `artifacts/overhype-me/src`, tests removed, at `de8023f8`. Ways in: `UnifiedUpgradeModal`, `CREDITS_HREF` (`CreditsChip`, `CreditsCard`, `OutOfCreditsOffer`), `OutOfCreditsOffer`, `AccessGate` (2), `SubscriptionPanel`, `Profile`, `Layout`'s footer, `Checkout` (2), `CreditPacks`, and two generated help pages opened through `MemberHelpView`'s `data-app-link`. Everything else it returned is a route declaration, a comparison, an API path, an import or a comment.
- **Screens with unsaved work under an offer** (read at `de8023f8`): the Overhype page (no draft); the meme builder (a draft missing the watermark and Someone Else before a name is typed); Submit and comments (24-hour drafts that drop a save still pending on leaving; Submit's is not tied to an account); Profile (asks, then loses); Support, Report and CounterNotice (nothing). The fact page's Mine tab is a place not in its address.
- **Now:** this rule everywhere a member can meet it. **Next:** the two making pages' scrolling (W15 onward), then sharing (W21). **Never here:** the admin console, server-side drafts, a changed checkout.
- **Ceremony:** feature mode, production phase, full loop, sensitive tier.

## Source-of-Truth Analysis

The return address lives in the address bar, from Pricing through sign-in and checkout. The browser keeps a copy per purchase attempt for a bank's page, below. Drafts live in the browser, one per account and thing being made. The server stays the only source for entitlements, balance, the photo's check, the permission wording, and whether an Overhype was admitted.

## Proposed Design

### One way to Pricing

One module builds every Pricing and checkout address and is the only place either path is written. It takes the current page's path and query as the return address, and a recognised Profile or help section fragment. Other fragments are dropped, because some carry one-use tokens. The raw query is used at each level, as `setup-redirect.ts` does, so nested addresses are not split. It accepts only what `getSafeReturnTo` accepts. Pricing, checkout and the sign-in pages are never return addresses (onboarding's photo step is the one exception, below): from Pricing or checkout, the address already being carried is kept. `#credits` still lands on the pack.

Using it also saves every open draft before leaving. If the browser refuses to store one, the member is told their work can't be kept and chooses whether to go; it never fails silently.

`scripts/check-pricing-route.mjs`, in the style of `check-no-new-tab.mjs`, fails the build on a Pricing or checkout address written anywhere else in member code. Its exceptions are named one by one with reasons. Generated help keeps its plain link, and `MemberHelpView` sends it through the module. The check's tests prove it catches a link, a router call, a full-page call and a template string.

### Through checkout and back

The return address travels with the price and attempt in checkout's address, so a reload, a fresh attempt after an expired one, and Back to pricing keep it. Signed out, Join and Buy send the buyer to sign in or sign up, by today's choice of side, with that checkout address as the destination. That already survives email verification in another browser.

The sign-in page's Go back uses the same `from` as its success destination, so from checkout it would open checkout and bounce to sign-in again. For a checkout destination, Go back leads to Pricing with the original page still carried.

The same holds for the other exits from a purchase's sign-in: "Not now" on connecting a Google or Apple account (`SignInConnect.tsx`, which goes home today), and a provider error the buyer can retry. Forgot password is another way out: today it drops the destination on going back and after the reset. A purchase's sign-in keeps its continuation in the browser under an opaque reference, which the reset journey and its emailed link carry; the page address and the reset credential never sit together. An unrelated reset or later sign-in never picks it up, and the reset's own protections are unchanged. Sign-ins that are not part of a purchase behave as today.

**A bank's own page.** Afterwards Stripe sends the buyer to an address the server builds from the price and attempt only (`checkoutReturnUrl`). That stays as it is: a page address can hold search words or what someone is reporting, and Stripe has no need of it. Once the buyer is signed in, checkout keeps the return address in the browser's lasting storage against the account and attempt, and reads it back for that attempt only. This works in another tab. With no record, the purchase ends as Pricing on its own does, and never uses another purchase's address. The server's checkout code is unchanged. The server additions are the read of whether a membership's Hypium has arrived and the opaque reference on a purchase's password-reset link.

### The successful purchase

Refreshing the account, the balance and the Overhype page's locked list, and counting the upgrade once, happen on the shared path after the verified confirmation and before returning, whatever the destination. Today Profile and Pricing do this for themselves. With no return address, they receive exactly today's parameters. If the refresh fails, the purchase still stands and the page is loaded afresh.

A pack's confirmation already returns the grant and the balance. Membership Hypium is granted by the paid-invoice webhook, before or after the confirmation. Whether it has arrived is read from the grant's own record for that purchase, never guessed from the balance, which other events move and which may already include it. The attempt read, already limited to the buyer's own attempt, answers it by the purchase's invoice. A read that fails is not taken as outstanding. The webhook stays the only granter.

While a grant is outstanding the page says so in place of the out-of-Hypium offer, and checks every few seconds for a minute, then at the balance's ordinary interval, until it arrives. On arrival it refreshes the balance **and** the Overhype page's own cost and locked list, which come from a different read, so Make it becomes usable.

### The Overhype draft

It is saved on every change while the form is showing, and holds every choice, which photo source was used and which picker tab was open. It is kept per account and fact in the browser's lasting storage, as comments and submissions are, so another tab can pick it up. The account is known before a draft is read or written, rather than relying on the later clean-up in `App.tsx`.

- **Two tabs on the same fact do not overwrite each other.** Each piece of work has its own draft, and leaving records which one the purchase belongs to, so the return restores that one. Opening the page afresh takes the newest. Finishing an Overhype removes only its own draft.
- **Defaults never beat a draft.** The picker's automatic first photo and the first-gag default apply only where the draft holds nothing. A gag the fact no longer offers falls back as today.
- **The address's gag, who and attempt are used once and then removed from it**, so returning does not reapply them over later choices, and a fresh link still wins (MNC-6).
- **The tick is stored with what it confirmed**: photo, person's name, whether the statement was for a person or a pet, and wording version. It shows as ticked only while all four match. Today's effect clears it whenever any of them changes, including while the options load, so it would clear every restored tick.
- **Someone Else waits for the server** to say it is offered, as now. If it no longer is, the page is on Me with its usual sentence.
- **A friend's photo past its server hold** is found on restoring, by checking the photo is still there without starting another paid check: today a cached good check would hide it. The page asks for the photo again; every other choice stays. An unresolved request is retried regardless, since the server answers a repeat even after the photo has closed.
- **An unresolved request is part of the draft**, with its id and body, saved when it is sent rather than when it fails, and Make it reads Try again as it does today. A late success removes the draft and does not bring it back. Without this, a restored form would send a second request and could spend a second Hypium.
- **A restored form is not replaced by another Overhype still drawing**, which stays listed above it. With no draft, the page opens on the drawing as today.
- It is removed when the Overhype is admitted. "Make another" keeps the choices but clears the tick and re-ticks the watermark, as now.

**Back at the same control.** Leaving records which control opened the offer (and which look). On return it is scrolled into view inside the page's own scrolling area. Where the offer itself has gone, its section is.

### The meme draft

The existing draft gains the watermark, Me or Someone Else as chosen (not inferred from the name), and the picker tabs, lasts 24 hours, and moves to the same per-account storage. A schema change discards older drafts, which is acceptable before launch. The rule that a watermark choice is not remembered between memes stands: this is the same meme.

### The other forms

They use the existing `useFormDraft`, with three repairs: leaving saves at once instead of dropping a pending save, a refused save is reported by these forms' stores instead of passing as saved, and Submit's draft is tied to its account. No draft is read until the account is known. The comment text `FactExpansionProvider` holds in memory is scoped the same way, and a comment opened from a card comes back open. The Facts page shuffles Discover on each load and starts at twenty facts, so leaving records which fact it was. If its card is not in the list on return, that fact is shown first, with the comment open. Submit's draft gains its step: today it reopens on the preview whenever one exists, which would show, and submit, wording the member had gone back to change. Support, Report, CounterNotice and Profile use a tab-only store. The challenge is never kept. Support, Report and CounterNotice work signed out. A signed-out draft follows the writer only through the sign-in that this journey started; any other sign-in in the tab clears it.

CounterNotice's token is a credential, not form content. It stays out of the draft and every address, and is held on its own in the tab for that interrupted journey only. Under Q1: 1, when a sign-up interrupted private writing, "Check your email" says to keep this tab open, in both its waiting and its verified wording; every other sign-up keeps today's words, so the locked tests of `verifyLinkSignsIn.spec.ts` stand. A return in another tab says the writing is in the first tab, and for a counter-notice to use the emailed link again if that tab is closed. The notice is looked up again before its fields are restored, and another notice never inherits them.
 Profile keeps name, pronouns, handle and email edits; with those kept, leaving for Pricing asks only when a password is typed.

The fact page's Mine tab goes into its address, as the Library's tabs already do.

A refused photo and its framing are kept in the browser's on-device database, tied to the account and the form it was for. The offer appears in five places: a friend's photo, the meme builder's and the Library's uploads, the profile photo (animated ones have no framing) and onboarding. It is written before leaving, never as the page unloads. It goes when the retry succeeds, another photo is chosen, the member signs out, or a day passes, abandoned ones being swept at the next visit. If the device can't hold it, the member is asked before leaving, as for any draft.

Onboarding's photo step comes after set-up is complete, and reopening `/onboard` finishes at once. With a photo waiting it reopens on that step, and finishing or skipping still goes where the person was headed.

## Admin/User UX Impact

- **Purchase message:** "You're Legendary." or "10 Hy added. You now have 12 Hy.", shown over the page returned to, and announced to screen readers.
- **On Pricing, arrived from a page:** "Back to what you were doing", beside the title.
- **Hypium on its way:** "Your Hypium is on its way. This updates by itself."
- **Writing in another tab (Q1: 1):** "What you were writing is in the tab you started in."
- **Can't keep work:** "Your browser won't let us save your work. If you leave now, you'll lose it." with Stay here and Leave anyway.
- Restoring is silent on the making pages: the work is simply there. Submit keeps its "Draft restored" message.

## Security, Permissions, and Validation

The return address is checked with `getSafeReturnTo` where it is written and again where it is used, so a crafted Pricing link cannot send a buyer off the site. It is never proof of anything: entitlement and grant stay with the verified confirmation. Drafts hold no passwords and no payment data.

## Testing Plan

Browser (the acceptance specs, one or more per item above):
- each making page and form: leave by its offer, buy, return; and leave, go back, return; including leaving straight after the last edit;
- both purchase kinds, a signed-out Annual choice and a signed-out pack, an expired attempt restarted, and a return from a bank's page;
- membership Hypium arriving before the confirmation, after it, and after the first minute, each ending with Make it usable;
- storage refused by the browser: the question is asked before leaving;
- a signed-out writer's draft through its own sign-in, and not through an unrelated one;
- a bank's return in a fresh tab; the address given to the stand-in Stripe holds only the price and attempt, from a report and from a search with punctuation;
- backing out of sign-in from the form and from the connect step;
- forgot password from a purchase: going back, finishing the reset from its email in another tab, and an unrelated sign-in afterwards;
- a signed-out report whose sign-up and payment finish in another tab, then recovered in the first (Q1: 1);
- a lost response where the picture finishes before the member returns;
- two tabs on one fact with different choices, one with an unanswered request: the right work returns, and one Hypium is spent;
- a comment on a card beyond the first page, and Submit after going back from the preview to change the words;
- restoring a meme saves nothing and spends nothing (a meme's own repeat-save protection is unchanged);
- a lost response, then leaving, returning and retrying: one Overhype and one Hypium spent;
- another account signing in to the same tab sees nothing of the first one's;
- Pricing opened alone after an interrupted journey ends as today.

The purchase in these tests must change the account on the server, or PI-2 and PI-3 prove nothing. The browser stubs only fake the answers, and the stand-in Stripe the shard already runs refuses to sell until a test installs an account in it. The acceptance PR adds a test-only launcher that installs one, pays a session, and holds or releases the invoice event on request, as `checkoutPage.attempts.test.ts` does in process. Its controls are never routes of the application. If this proves infeasible the plan comes back before anything is locked.

Unit: the address module (unsafe, nested, Pricing and sign-in inputs), the build check's bypasses, draft ownership, expiry and refused storage, and the tick's three conditions.

Commands: `pnpm --filter @workspace/overhype-me test`, `run e2e:acceptance`, `run e2e:billing`; `node scripts/check-pricing-route.mjs`.

Companion checks: the build check, the `decisions.md` entry, and `pricingEntryPoints.spec.ts` updated for addresses that now carry a return, keeping its landing coverage.

UAT, on David's phone: the Overhype journey bought and not bought, on a free account whose free picture is used (a first free picture unlocks every look), and a meme, opening Pricing from a locked control and choosing the pack.

## Implementation Steps

0. **Acceptance PR:** this plan, the manifest, and the tests for every item, merged before any build.
1. **Increment 1:** the address module and its check, every link moved onto it, the return through sign-in and checkout, the shared after-purchase work, and the rule in `decisions.md`.
2. **Increment 2:** the Overhype and meme drafts. `main` is merged first if chain 2's W13 has changed the photo picker.
3. **Increment 3:** the other forms, the Mine tab, and the refused photo.

Each increment is useful alone: after the first, the member is back on their page, and the meme builder's existing draft already returns.

## Risks and Mitigations

- **A draft shown to the wrong person** on a shared computer. Ownership is checked on reading, and sign-out clears every store.
- **A restored draft surprises someone who meant to start again.** It returns only for the same fact and account within a day, and every choice can be changed.
- **The other session edits the same files** (Pricing, checkout, the photo picker). `main` is merged before each increment and before each file is touched.
- **The making pages become pages of their own in the next unit.** Drafts belong to the forms and return addresses to the routes, so neither depends on today's overlay.

## Questions for David

- **Q1: If a bank or a sign-up email finishes in a different tab, should private writing come back there too?** Overhypes, memes and photos will, in the same browser. This is about reports, counter-notices, support messages and Profile edits.
  1. **Keep them in the first tab only (recommended).** Closing that tab loses them, so nobody else at that computer can read a half-written report. The second tab says where your writing is, and "Check your email" says to keep the first tab open.
  2. **Keep them in the browser for a day,** so they come back in any tab. A half-written report could then be read by the next person at that computer. A counter-notice would still need its emailed link opened again.

  Astra recommends 1 as well.

It affects PI-10 in the second tab only. In the tab the member left from, everything comes back either way.

## Definition of Done

- Every item above is `required` and passing, none `pending`.
- The build check is in CI and fails on a planted bypass.
- The rule is in `decisions.md`.
- The journeys can be walked on the dev site.
