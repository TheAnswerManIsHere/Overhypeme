# Buying something is an event: the five celebrations play after real purchases

Workstream: #2186
Acceptance lock: required

## Summary for David

1. **Problem.** Going Legendary, or buying Hypium, is answered by a small message that vanishes in eight seconds.
2. **What you get.**
   - After a verified purchase you're back where you were, and one of the five celebrations plays over that page, with your name and the real amount: a pack's Hy, or what your Legendary comes with (20 Hy a month, or 240 for the year).
   - They take turns: in one browser you see all five before any comes back, counted separately for Legendary and packs.
   - Legendary lasts about 12.5 seconds, a pack about 5.5. Playing with it near the end keeps it open.
   - Sound starts by itself, with the drawing screen's mute. If the phone holds it back, a small "Tap for sound" appears. Only motion needs your tap.
   - Close or Escape ends it at once, and so does Back (see Q9). Leave early and today's short message still says what you bought.
   - Reduced motion gets a still version, a weak phone a lighter one, and a screen reader hears what was bought, once.
   - The Forge looks richer.
3. **What it leaves out.** Turns remembered across your devices, and celebrating a switch from monthly to annual.
4. **Questions for David.**
   - **Q9: On some phones, may Back also leave the page if you haven't touched the celebration yet?** Some browsers don't let a page catch Back until you've touched it.
     1. **Accept it (recommended).** Before you've touched the celebration, Back may also take you to the page before. Your unfinished work is protected as usual, including Profile's warning. After one touch, Back closes only the celebration.
     2. **Ask for a tap before it starts.** Back then always works, but every celebration begins with "Tap to start".
   - **Q10: If the browser can't remember that you started this purchase, or you finish it in a different browser, may you get just today's short message?**
     1. **Yes (recommended).** An old payment can then never surprise you with a second celebration. It should be rare.
     2. **No, celebrate those too.** The server would then have to remember which purchases have celebrated, which means a database change.

   Astra recommends 1 for both as well.
5. **Answered on my recommendation.**
   - Phone on silent? It still plays, as the drawing screen's sound does.
   - Reload halfway through? It doesn't start again.
   - A pack and the motion question? A pack never asks. It leans if you've already allowed motion.
   - A picture still being drawn on that page? It stays quiet, and waits to move on until the celebration has gone.
   - No name on the account? It says YOU.
6. **How you'll check it.** On your iPhone, with test cards on the dev site: go Legendary from a half-made Overhype and find it untouched; buy packs and meet different celebrations; check sound starts by itself, and Back. The test page stays until you've judged all five there, The Forge above all, then goes.
7. **Costs and risks that are yours.** The phone decides whether sound may start by itself; after a reload, or a bank page in another tab, it may want one tap. This needs your approval, not my standing go-ahead, because it runs at the end of a payment and has two questions for you. Prices and charging don't change.

## Problem

`useAfterPurchase.ts` announces every verified purchase with an 8-second toast ("You're Legendary.", "10 Hy added. You now have 31 Hy."), or, when Pricing was opened on its own, leaves it to Profile's banner or Pricing's line. David, 2026-12-23: "Upgrading to Legendary should be an EXPERIENCE, not a tiny little message."

## Direction

Launch Phase 17, UX polish (#1566), beside W17's rule that an upgrade never costs a member their place or work. This makes the moment of paying worth remembering without taking anything from that rule.

## Product Intent

- PI-1 [increment 1]: after a verified purchase this browser started of Legendary or Hypium that ends on the page the buyer left, a celebration covers the whole screen over that page, carrying the account's own name and the exact amount: a pack purchase's Hy, or the Hy the membership bought comes with, said as what it includes and never as having arrived.
- PI-2 [increment 1]: the same happens when Pricing was opened on its own, over the Profile or Pricing page the purchase ends on.
- PI-3 [increment 1]: any five celebrations of one kind (Legendary, or packs) shown in a row to one account in one browser are five different ones.
- PI-4 [increment 1]: untouched, a Legendary celebration ends by itself after about 12.5 seconds and a pack's after about 5.5; touching it before the invitation ("Now!") never shortens it, and touching it near the end holds it open for three seconds after the last touch.
- PI-5 [increment 1]: where the browser allows it, sound plays from the start with no tap inside the celebration; where the browser holds it, one invitation asks, and a tap starts it.
- PI-6 [increment 1]: the mute is the drawing screen's: muted there is silent here, and the other way round, across a reload.
- PI-7 [increment 1]: Close, Escape and Back each end it at once, with its sound, and do nothing else; for Back this holds from the buyer's first touch of the celebration, and before it as Q9 decides, with Profile's warning still asked if Back really leaves. Leaving before it would have ended by itself shows today's short message.
- PI-8 [increment 1]: with reduced motion, or without WebGL, a still version shows the same name, amount and words, with the same ways to leave, the finale's sound and the same mute.
- PI-9 [increment 1]: a device that cannot keep up is given lighter versions and then the still, and the celebration still ends on time.
- PI-10 [increment 1]: a screen reader is told once what was bought, amount included, whether it plays out, is left early or is a still; focus is on Close while it plays and returns to the page after it.
- PI-11 [increment 1]: each of the five answers a touch and, where motion is allowed, a lean; a tap in the invited moment sets off the finale.

## Must Not Change

- MNC-1 [increment 1]: the return is W17's in full: the page they left, its address, their unfinished work, and the control or section W17 brings into view, all as they would be with no celebration, after it ends, is closed, or the page is reloaded during it. (Where Q9 lets an untouched Back leave the page, the work is kept as W17 keeps it.)
- MNC-2 [increment 1]: it plays at most once per purchase: not on reload, Back or Forward, not when checkout's address is opened again however long after, not for a purchase completed before this shipped, and in one tab when two are open.
- MNC-3 [increment 1]: no celebration for a payment that is not verified: abandoned, expired, refused, or not yet known.
- MNC-4 [increment 1]: a purchase whose celebration cannot run (its code fails to load) is told in today's short message, and the page beneath is usable at once.
- MNC-5 [increment 1]: Pricing opened on its own still ends on Profile or Pricing with today's confirmation there.
- MNC-6 [increment 1]: Profile's unsaved-changes guard neither asks nor is bypassed because of a celebration.
- MNC-7 [increment 1]: a celebration is never shown to a different account.
- MNC-8 [increment 1]: a window W17 reopens on return (a refused photo's crop, with its framing) is there and usable when the celebration ends, and Escape during the celebration does not close it.
- MNC-9 [increment 1]: prices, one charge per purchase, what Legendary includes, and when and how much Hypium arrives are as they are today, with a celebration playing.
- MNC-10 [increment 1]: a picture still being drawn on the page returned to makes no sound during a celebration, keeps its true progress and any change of mute, and does not move the buyer on until the celebration has gone.

One server answer gains a read-only field, below. Nothing else on the server changes.

## Settled Decisions

- **All five, as approved in the lab** (Q5: 1), with their looks, motion, touch, tilt and sounds. `celebration-lab/questions.json` holds the answers; what must not drift moves into *What the lab settled*, so it survives the lab's removal.
- **Pace** (Q6): Legendary 20% longer than version 2; packs unchanged. `decisions.md`'s "about 10 seconds" is corrected.
- **Sound on by default** (Q8): "just like with the progress animations", so its rules are the drawing screen's: same mute, heard with the silent switch on, one invitation when held.
- **The Forge gets polish** (Q7): "probably the weakest but they're all pretty good". Its story and blows stay; what improves is the metal, the heat and the light. David judges it at UAT.
- **Affected surface.** Class: every place the web app learns that a purchase is verified. Oracle: `git grep -n "stripe/checkout/confirm" -- artifacts/overhype-me/src`, tests removed: `checkoutFlow.ts` (checkout, which both PI-1 and PI-2 pass through), `Profile.tsx` and `CreditPacks.tsx` (the confirmations of MNC-5, reached from checkout with the same session). Only checkout starts a celebration. An address of either page opened by hand, with an old session in it, shows today's confirmation and no celebration.
- **A switch from monthly to annual is not a checkout** and is *next*.
- **One increment for members**, and a cleanup one after it. Splitting by celebration would ship a turn order that changes under members; splitting off sound would ship what David rejected.
- **The locked W17 tests go on using the page right after a purchase**, within a 15-second limit that a 12.5-second layer nearly spends. A person would press Close, so they do the same: once told what was bought, they close a celebration if one is up. Many of them never pass through the kit's "back and told" step, so the close goes where each path does reach it, and never where a test of the celebration needs it left open. On today's product that step finds nothing and does nothing. It is an amendment to a locked helper and lands in the acceptance PR, with both assessors' agreement to that exact change. What those tests prove does not change.
- **Now / next / never.** Now: all above. Next: turns across devices; the annual switch. Never: a celebration that cannot be left, or that sells.
- **Ceremony:** production phase, full loop, sensitive tier: it runs at the end of a payment.

### What the lab settled

- Orange, off-white and steel on near-black; Oswald; no crowns, confetti or gold gradients.
- One coin for each Hy bought, 990 included, and the exact number always.
- The finale waits a short while for the buyer's tap ("Now!") and comes by itself.
- Sounds are made in code, low and dark; the crowd's roar and clap are the brightest.
- No more than three full-screen flashes in any second.
- Turn and lean are obvious: a coin pile slides, a light moves.

## Source-of-Truth Analysis

**What was bought is the server's word.** Today's confirmation answers success for more than a fresh purchase: a refreshed subscription, or an account that is Legendary for another reason. So its answer gains one read-only field, a description of the purchase to celebrate: its kind, its session, and its Hy (the pack's verified amount, or the amount and period frozen on that membership session by `membershipSnapshotFor`). It is present only when that session is paid and, for a membership, when that session's own subscription is what is active. Missing or inconsistent terms mean no field, never a guessed amount. Granting, invoices and W17's "on its way" notice are untouched. A membership's Hy is said as what it includes, never as having arrived.

The main words are `boughtWords`, everywhere. The celebration's strip adds one line: the buyer's name under a pack, the Hy included under Legendary. The name is the signed-in account's display name, never the name a fact is being shown for, which can be a friend's.

**Whether to play is this browser's.** Two records, per account: purchases in progress that may still be celebrated, and how many turns each kind has had. They grant nothing.

## Proposed Design

**The return comes first, the celebration on top.** `useAfterPurchase` does everything it does today, in the same order, then hands the description to one host outside the routes. Both of its endings do: the page the buyer left, and Profile or Pricing when Pricing was opened alone. Nothing in the return waits for the celebration. Its code loads on demand, fetched ahead while the buyer is on checkout. The short message needs none of it.

**A purchase earns its celebration when it is started here, and spends it once.** The browser that starts a new purchase remembers its fresh attempt: pressing Buy or Join, or checkout making a new attempt of its own. Nothing else creates that memory. Opening or resuming a checkout never does; the open form only ties an attempt already remembered to its account and session. So once spent it cannot come back, however late an answer arrives, and a second browser that resumes the same checkout has none. It is made before signing in when the buyer is signed out, and tied to the account that signs in.

A verified return spends it in one IndexedDB transaction, which the browser runs one at a time across its tabs, so of two tabs one wins, a bank's tab included.

| The return | The attempt's memory | The turn | The buyer sees |
| --- | --- | --- | --- |
| the page is there, visible, signed in to the same account, code ready | spent | spent | the celebration |
| code late (about a second) or failed | spent | kept | the short message |
| another tab spent it first | gone | kept | today's return and message |
| none: an old purchase, another browser, storage refused | none | kept | today's return and message (Q10) |
| signed out, another account, or moved on before it could play | spent | kept | nothing more |
| not verified yet | stays | kept | today's checkout |

A page in the background waits until it is looked at, then takes the first row. The time limit covers getting ready, never the spending: once the transaction that spends a turn has begun to commit, its answer is waited for and nothing else is chosen meanwhile, because a commit can no longer be undone. The return beneath is finished long before either. Attempts never paid are forgotten after 30 days, which can only cost a celebration, never repeat one.

**When returning needs a full page load**, the description is handed over as the words are today, in this tab's session storage, with its account. The account is checked when it would be shown, not when it was stored.

**It takes over the page for as long as it plays, and gives back exactly what it took.** It is shown in the browser's top layer as a modal. That settles what is drawn on top, not what the page is doing beneath, so three things on returning pages wait for it by name:

- A window that would reopen (W17's photo crop) opens after it, with its state intact. One that is already open keeps its state, and hears neither Escape nor focus until it ends.
- W17's bringing of a control or section into view must not mistake touches of the celebration for the buyer taking over the page. It finishes as it would have.
- A picture still being drawn goes on being drawn, silently, and its own moving-on waits.

**Leaving.** Close, Escape and Back end the picture, the sound and any vibration in the same moment, and nothing beneath hears of it: not the router, not Profile's unsaved-changes guard, not an open window.

*Back.* Where the browser offers a close signal for a modal (Android's Back does), that is used. Elsewhere a browser honours a history entry only if a touch has just happened, so the celebration adds its own, for the same address, at the buyer's first touch inside it. Back then consumes that entry and nothing else. Before that touch Back is the browser's, as Q9 decides. When the celebration ends any other way it removes its own entry, and only if that is still the current one. What can remain is a Forward step to the same address, which changes nothing. If the buyer has moved on, nothing pulls them back.

**Sound without a tap in the celebration.** Phones let a page make sound once the person has touched it, and keep that permission with the audio session that was opened in the touch. The buyer's last touch on our own page is the press that starts the purchase; the Pay button belongs to Stripe's frame. So that press opens the audio session, silently, and it is kept for the purchase and closed if the buyer leaves without paying. It claims nothing from other apps until the celebration plays. A muted buyer's press opens nothing. Where there was no such press in this page (a reload, a sign-in that loaded a new page, a bank's other tab) the celebration tries anyway and shows the invitation if held. This is measured on David's iPhone; if the kept session proves unreliable there, the invitation is what remains, and he is told.

**Motion** is asked for on the first tap inside a Legendary celebration, whose clock stops while the phone's question is up. A pack never asks.

**Time is the wall clock's.** The story follows real time however few frames are drawn, so a slow phone sees fewer frames and never a longer celebration.

**Stepping down** is the lab's: full, lighter, lightest, then the still, each after about half a second of unusable frames, or at once for a lost or missing WebGL context. The drawing screen's ladder is too slow for five seconds and stays as it is.

**Taking turns** uses the drawing screen's deal: a seed and two counts, kept per account in this browser. A turn is spent when a celebration is claimed.

**Names.** Whole words, up to three lines, a long double-barrelled one parting at its hyphen. A script the display face does not have falls back to the system's bold face. No name at all reads YOU.

**The test page** is pointed at the finished celebrations and stays until David has judged them, because meeting The Forge twice through real purchases could take ten of them. It is dev-only, as now. Then it goes, with the rest of `celebration-lab/`, as increment 2: cleanup only, with no member-facing item and every item of increment 1 still required. What the lab proved is rewritten to production standard in a folder of its own under `components/checkout/`.

## Admin/User UX Impact

| State | What the buyer sees |
| --- | --- |
| Verified, code ready | the page they left, covered by the celebration |
| Not remembered, or code late or failed | the page, with today's short message |
| Sound held by the phone | the celebration with "Tap for sound" |
| Ended by itself | the page as they left it |
| Left before it would have ended | the page, with today's short message |
| Reduced motion, no WebGL, or too slow | the still, same words, same ways to leave |
| Legendary's Hypium still on its way | the page's own notice, as today, once the celebration has gone |

The words stand on their own dark strip from the first frame. Close is at least 44 pixels, clear of the notch and the home bar.

## Security, Permissions, and Validation

No new route, permission or schema. A celebration grants nothing and reads no payment detail; a forged browser record can only play or suppress an animation. The confirmation's new field is returned only where the answer is returned today: to the account that owns the session.

## Testing Plan

**Acceptance** (merges first): `e2e/acceptance/purchaseCelebration.spec.ts` in the `acceptance-purchase` job, through real purchases on the fake Stripe, one or more tests per item. A test must be able to fail for the reason its item exists:

- *Amounts (PI-1)*: one pack, several in one payment, monthly and annual, bought while the unfinished Overhype is about somebody else; a delayed invoice; an account already Legendary for another reason.
- *Turns (PI-3)*: a run that crosses the fifth turn, with the two kinds interleaved and a failed and a duplicate presentation among them; the next one seen is still the right one. A second account starts its own.
- *Length (PI-4)*: the wall clock, untouched, touched early, tapped when invited, and touched near the end.
- *Sound (PI-5)*: loudness reaching the audio output. Payment completes without a click in our own document, which the stand-in form would otherwise lend and Stripe's real one does not. Separately, an audio session held by force: silence, the invitation, recovery on a tap, silence after leaving.
- *The five are alive (PI-11)*: two runs alike but for the gesture, for each celebration, as the drawing show's locked tests do. An animation that ignores the finger does not pass.
- *Once (MNC-2)*: reload during and after, Back, Forward, an old checkout address after a newer purchase, a delayed form answer that lands after the purchase was celebrated, the same checkout resumed in another browser, a bank's return in another tab of this one, storage refused, and two tabs verifying together.
- *Untouched return (MNC-1, MNC-8, MNC-10)*: the Overhype, meme and Profile pages compared with the same return without a celebration, the photo crop opening before and after it begins, and a picture that finishes being drawn during Legendary.
- *Not verified (MNC-3)*: abandoned, expired, and a payment whose confirmation itself is held; nothing until it is verified, then exactly one.
- *Weak device (PI-9)*: frame timing driven on purpose.
- *The guard (MNC-6)*: Profile with typed edits, Escape and Back pressed during the celebration, Back both before and after a touch.
- *Payments (MNC-9)*: one charge, and the ledger's grants, with a celebration on screen.

The stack's fake Stripe can already sell several packs, end a subscription and leave a session unsettled; the kit's controls are extended to reach each.

**Unit**: the clock; one coin for each Hy; the flash limit; the deal; line breaking; the table above in full, and a commit that answers late.

**Accessibility**: the scan entry and the keyboard journey the design guide requires.

**Enforced policy**: a celebration runs in the `csp` job.

**UAT**: Summary item 6, on David's iPhone, plus Back by its own gesture, touched and untouched, after an ordinary payment longer than ten seconds and once after a bank's page.

## Implementation Steps

1. **Acceptance PR**: this plan, `.agents/acceptance/purchase-celebration.json`, the spec, and the kit's Close step with its amendment. Before it opens, the lab's celebration is put behind a real purchase in a throwaway tree, so the tests and the Close step are known to work against something real.
2. **Implementation PR, increment 1**: the host, the five celebrations, the claim and turns, sound, the still, The Forge's polish, and the test page pointed at them. `/simplify`, then the review loop.
3. **Close-out**: merge, sync, live check, David's UAT.
4. **Increment 2, cleanup**: the test page's removal, after his verdict. The acceptance PR confirms the lock accepts an increment with no items of its own.

## Risks and Mitigations

- **It gets between a buyer and their work.** The return finishes first and never depends on it, and every failure falls back to today's message.
- **Retiming Legendary breaks a cue.** Every sound and motion cue is placed relative to the finale, not at a fixed second.
- **The phone refuses the kept sound.** The invitation; measured at UAT, and reported either way.
- **Something under it moves focus or opens a window.** A stated invariant, tested with a window opening mid-celebration.
- **Drawing on the CPU makes the tests slow.** Wall-clock time and the step-down keep each test's length fixed.
- **Going back.** Nothing is stored on the server. A fault is answered by a corrective PR; the short message is still in the code.

## Questions for David

- **Q9**, as in the Summary. What it rests on: Chromium skips, for the browser's own Back, entries a page added without a touch; WebKit asks for a touch within about ten seconds. A payment easily takes longer. The kept work is W17's decision; whether Back may leave the page is not settled by it. Both of us recommend option 1, because option 2 puts a step before every celebration to serve a rare press.
- **Q10**, as in the Summary. The scope says any verified purchase celebrates and none twice. In a browser that did not start the purchase, or keeps nothing, both cannot be had without a record on the server. We recommend once-only winning.

## Definition of Done

- Every acceptance item is `required` and passing on `main`, and the W17 suite passes.
- `git ls-files '*celebration-lab/*'` is empty, and `git grep -n "celebration-lab"` finds only history in `docs/`.
- The phase registry row and `membership-entitlements.md`'s account of what follows a purchase are current.
- A member can exercise all of it on the dev site, and David's UAT has a verdict.
