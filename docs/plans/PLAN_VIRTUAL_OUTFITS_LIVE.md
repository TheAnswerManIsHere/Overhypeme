# Virtual outfits go live as a Legendary perk (#2281)

Acceptance lock: required

## Summary for David

1. **Problem.** Outfits work only on the dev site, anyone there can use them, and the step takes up too much of the page.
2. **What you get.**
   - "Pick an outfit" is one short row showing what's chosen. Tap to open the outfits by type; tap again, or **Done** at the bottom, to fold it away. It opens folded for everyone.
   - Legendary members pick any outfit, at the normal price: 44 for people, nine for pets.
   - Standard members can open it and look at everything. The row says outfits come with Legendary, and tapping one opens the Go Legendary offer naming it. Nothing is chosen and no Hy is spent. After upgrading, they're back at the outfit they tapped, with their work intact.
   - A member's free first picture can wear any outfit, and the step says so.
   - Outfits appear in what Legendary includes, and Help explains them.
   - Picking an outfit no longer makes the longest scenes fail.
3. **What it leaves out.** Outfits in OHRs, tools to add outfits yourself, and naming the outfit on a finished picture.
4. **Questions for David.** None.
5. **Answered on my recommendation.**
   - If someone's chosen outfit becomes locked (their free picture is used, or their membership ends)? It stays shown, marked as Legendary. **Make it** waits until they go Legendary or switch to "Whatever the scene calls for". We never quietly draw something else.
   - Does it fold itself after a pick? No. It stays open so they can compare, until they close it.
   - The perk's words: "Virtual outfits: put the star of your Overhypes in any of our costumes, for people and pets".
6. **How you'll check it.** On your iPhone, on the dev site: the folded row, browsing and picking as Legendary, the offer as a standard member, and going Legendary from an outfit and landing back on it. You'll also see three real pictures, to judge whether the star's face and the outfit look right. I check the rest by machine.
7. **Costs and risks that are yours.** Each picture with an outfit costs us one to two cents more to draw; members still pay 1 Hy. Testing costs about $0.50, on top of about $6.10 so far. Most of the 53 outfits haven't been worn in a real picture yet, so an odd one may look wrong. I'd fix it, not drop it.

## Problem

The outfit step is a prototype. `isPublishedDeployment()` withholds it from the published site, no membership check exists, all 44 person outfits are laid open on the page (David, 2026-12-25: "takes up too much room by default"), and on the longest scenes the costume wording overflows the prompt's ceiling, so the picture fails and its Hy is returned.

## Direction

Legendary perks for Overhypes (`docs/ai-context/product-strategy.md`). This makes outfits something a member can buy Legendary for. David chose to build it before Seed (2026-12-25), over a recommendation to wait.

## Product Intent

- PI-1 [increment 1]: the outfit step is part of making an AI Image on the published site as on the dev site.
- PI-2 [increment 1]: the step opens folded for everyone: one row naming the current choice, with the outfit's picture when one is chosen. A member can unfold it to see the outfits that fit the photo, by type, and fold it again, by keyboard and by touch, at phone and computer widths.
- PI-3 [increment 1]: a Legendary member picks any outfit that fits their photo's kind, person or pet, their own or a friend's, on any fact, and gets a picture made with that outfit for the ordinary 1 Hy.
- PI-4 [increment 1]: a standard member whose next picture is not their free one is told on the step that outfits come with Legendary, can unfold it and see the same outfits, and choosing one opens the Go Legendary offer naming that outfit. Their choice does not change and no Hy is spent. Moving through the outfits with the keyboard does not open the offer; pressing one does.
- PI-5 [increment 1]: a member who goes Legendary from that offer returns to the unfolded outfits, now open to them, with the outfit they pressed in view and their unfinished work as it was, in another tab too when a bank finishes the payment there. Nothing is chosen or made for them.
- PI-6 [increment 1]: the picture a member's one free Hy pays for may wear any outfit, and the step says so. The next one may not.
- PI-7 [increment 1]: an outfit that has become locked since it was chosen stays shown, folded or not, as coming with Legendary. The picture cannot be made until the member chooses "Whatever the scene calls for" or goes Legendary.
- PI-8 [increment 1]: the server refuses an outfit the member may not wear, whatever the page sent, with no Hy spent and no picture started, and two requests at once cannot both ride one free Hy.
- PI-9 [increment 1]: outfits are named wherever the site lists what Legendary includes (Pricing, the offers, the short summaries, Help), and Help says how to use them.
- PI-10 [increment 1]: a scene that can be drawn without an outfit can be drawn with one, on the first engine and on its fallback.

## Must Not Change

- MNC-1 [increment 1]: with no outfit chosen, the prompt, the engine request and the request's identity are what they are today, and "Whatever the scene calls for" is the default.
- MNC-2 [increment 1]: prices, the redo, who may use which look, and every other Legendary perk.
- MNC-3 [increment 1]: a finished picture keeps its outfit when membership ends, one being drawn finishes, and resending an accepted request returns that picture without a second charge.
- MNC-4 [increment 1]: the step sits after the look and before the layout, and an unfinished picture keeps its outfit through leaving the page.
- MNC-5 [increment 1]: photo confirmation, consent and safety checks come before an outfit picture as before any other, the photo is the engine's first picture, and the star's face is preserved.

## Settled Decisions

- **All 53 outfits stay, in ten types**, 44 for a person and nine for a pet (David, 2026-12-25). One that draws badly has its design or wording corrected and is checked again; removing one would change the agreed scope. Any outfit goes on any fact; one that fights the joke is funny (same day). Person and pet outfits stay apart, as in the version he judged, and changing to a photo of the other kind puts back the default.
- **The free picture may wear any outfit** (David, 2026-12-24, Issue #2281: "A member's free first OHP may use any outfit, as with looks"). Astra recommended locking outfits there too; it had not been shown this decision.
- **Now, before Seed** (David, 2026-12-25).
- **A finished picture's outfit survives the end of membership**, as members-only looks do (`docs/ai-context/membership-entitlements.md`).
- **Outfits stay a list in code**, all members-only. No table, no admin screen.
- **Affected surface.** Class: every place that treats outfits as a prototype. Oracle: `git grep -il outfit -- artifacts lib docs`, read against this plan. Class: every list of Legendary's perks. Oracle: `git grep -n "LEGENDARY_PERK\|LEGENDARY_GIST" -- artifacts/overhype-me/src`, with the generated Help and Manual lists that derive from it.
- **Now / next / never.** Now: the above. Next: outfits in Overhype Reels, admin tools, the outfit's name on a finished picture. Never here: recognisable characters or brands, outfits sold one at a time.
- **Ceremony:** production phase, sensitive tier (a membership entitlement), one increment after its acceptance PR.

## Source-of-Truth Analysis

Who may wear an outfit is the feature grid's answer (`featureAccess.ts`) and nothing else's; the page shows what the server says and never works it out from the tier. "Free picture" keeps its one definition: the spend drew the member's `free_grant` lot. What a picture wears is what its own record froze.

## Proposed Design

**A separate entitlement.** The grid gains `virtual_outfits`, held by Legendary and admin. It is not `styled_looks` under another name: the two are sold and could be opened separately. Beyond that it follows members-only looks exactly, and shares the rule rather than copying it: a member may use a members-only choice when they hold its entitlement or when the picture is the one their free Hy pays for. A free picture may use both a drawn look and an outfit.

**Where it is decided.** Three places read that one rule, as looks do:
1. The picture options, which give the catalogue and, separately, whether outfits are locked for this member and whether their free picture opens them.
2. An early refusal, before the photo is sent anywhere or paid for.
3. The spend, inside the account-locked transaction, on the kind of lot actually drawn. A refusal rolls the whole admission back.
The entitlement is read once, at admission. Recognising an already accepted request comes before every one of these refusals, and again after a lost race, so a resend is never refused for a membership that has since ended.

A refused outfit has its own code and words, which the page answers by opening the offer naming the outfit and re-reading what is locked. A member lacking both a look and an outfit sees one offer, for whichever the server named.

**The step.** Folded is a page state, not kept with the draft; the choice is. The one exception to opening folded is the return from the outfit offer (PI-5), which unfolds the step because that is the place the member left. The outfit whose offer was opened is remembered apart from the outfit chosen, as a one-use place carried by the purchase return itself, so it survives a bank finishing in another tab. Once the photo and the catalogue are ready the step unfolds and brings that outfit into view, in its row and on the page. Returning from the offer opened by the step's own Go Legendary button unfolds the step. Every other visit starts folded. Locked outfits are things to press, not choices to move between, so arrow keys browse them without activating. The row's own words carry the state for a screen reader: what is chosen, whether it is locked, and whether it is open.

**Room for the costume wording.** The prompt's ceiling of 10,150 characters protects the scene and the guardrails, and stays. When a picture wears an outfit, the ceiling rises by the length of that picture's costume wording and its separator, and by nothing else, so everything that fitted without the outfit still fits with it, in full. The raised ceiling governs every decision the old one did, the fitting of optional wording included, not only the final overflow check. Both engines take far more: 32,000 characters for GPT Image 2.6 and 50,000 for Nano Banana 2.1 (Astra read both current schemas; I re-read them before building). The same allowance applies to the fallback's compile. Scene authoring limits are untouched.

**The published site.** The withholding on published deployments is removed in the same release that adds the lock, never before it.

## Data Model and Migration Impact

One expand-only migration adds the `virtual_outfits` label row to `feature_flags`, which the read-only Features page shows, with `ON CONFLICT DO NOTHING`. The grid itself is code. No existing row changes, nothing is backfilled, and the previous release never reads the row. Pictures already made with an outfit on the dev site keep their record and need nothing.

## Admin/User UX Impact

- **Folded:** a small picture (or the shirt mark), the choice's name, "Legendary" where locked, and a chevron.
- **Unfolded, no photo yet:** today's line asking for a photo first.
- **Unfolded, open to them:** "Whatever the scene calls for", the types, Done.
- **Unfolded, locked:** the same outfits, each marked Legendary, under a line saying so with **Go Legendary**.
- **Free picture:** "Your free AI Image can wear any outfit. After that, outfits come with Legendary."
- **Chosen, then locked:** the row says that outfit comes with Legendary, and the line over **Make it** says why it waits.
- The offer's headline: "Go Legendary to wear the Giant Taco." The words say AI Image and Overhype as the rest of the page does (`PLAN_ONE_BUILDER.md`).
- The admin Features page lists the new row. No moderation change.

## Security, Permissions, and Validation

The page sends an outfit id only. An unknown id, one that does not fit the photo, and one the member may not wear are each refused by the server before any Hy is spent. The entitlement comes from `principalFromRequest`, never from the request. No new route.

## Testing Plan

- **Acceptance (locked), driving the real server with scripted AI answers:** every item.
  - PI-2 to PI-7 at a phone's width, PI-2 also at a computer's. PI-5 uses an outfit far down the list and off its row's first screen, and a payment finished in another tab. PI-6 uses a member whose free Hy is truly unspent.
  - PI-1: an eligible member is offered the outfits in the builder, and the catalogue and the admission decision are checked with the published flag set, in isolation. The acceptance launcher and the scripted AI both refuse to run as a published deployment, and stay that way.
  - PI-8: two different requests race with one free Hy and one ordinary Hy to hand, so a refusal for lack of Hy cannot hide a missing check: one picture starts and the ordinary Hy remains.
  - PI-10 and MNC-1: from the engine input the server stores before it submits. A scene near the ceiling is drawn without an outfit, then with one, whole both times; and a default drawing sends the photo alone.
  - The catalogue holds at least 44 outfits for a person and nine for a pet, in ten types, each with its pictures.
- **API tests:** the lot rule for outfits across free, bought, granted and redo Hy, two requests racing for one free Hy, an ended membership with a resend; MNC-1's prompt and engine request, byte for byte; PI-10 as a property: for scenes at the ceiling, in both render modes and on both recipes, everything in the prompt without an outfit is in the prompt with one, on the real fallback path too.
- **Component tests** only for what the browser cannot reach cheaply.
- **Live, on the dev site:** three real pictures (a person, a pet, and a scene near the ceiling), about $0.25, with a worst case of $0.50 if one is repeated.
- **UAT (David):** whether the star is recognisable and the outfit right in the live pictures (a machine can prove what was sent, never likeness), whether the folded row feels right on his phone, whether the locked version makes a standard member want Legendary, and the return from upgrading.

## Implementation Steps

1. **Acceptance PR:** this plan, `.agents/acceptance/virtual-outfits-live.json`, and the tests, each item `pending` or `required` as today's product proves.
2. **Increment 1:** the entitlement and its three decisions; the costume wording's room; the step; the offer and the return; the perk lists, Help and the Manual; the published site; the prototype's marks, ledger and questions removed, with what they settled kept in `decisions.md` and the subsystem docs.

## Risks and Mitigations

- **Another workstream is changing the same page** (One builder, #2295; its increment 3 is open). This branch takes `main` before each push, and the acceptance tests use the words and roles that plan settled.
- **An outfit nobody has worn turns out badly.** Its design or wording is corrected and it is drawn again; pictures already made keep their record.
- **The offer grows by a line**, so its buttons are checked at a short phone's height.
- **Longer prompts reach the engines** only with an outfit, by about 700 characters. The live check includes one.

## Definition of Done

Every item is `required` and passing; David has judged the star's face and the outfits in the live pictures; a standard and a Legendary member can each do all of the above on the dev site; Help, the Manual and the membership docs say so; no `PROTOTYPE` mark for #2281 remains.
