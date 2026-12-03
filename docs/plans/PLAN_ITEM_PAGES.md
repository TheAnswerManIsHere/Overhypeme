# Plan — a meme's page and an Overhype's page: one design, one obvious next step

Workstream: #1544

## Summary for David

1. **Problem.** A meme's page and an Overhype's page do the same job and look nothing alike. The meme page shows a small picture, a "Saved" line that is wrong for visitors, and buttons (Free, Legendary, Browse more facts) that serve neither the person who made it nor the person who received it.
2. **What you get.**
   - Both pages share one layout: the picture on the left, shown whole and as large as the window allows; on the right, in the same order on both, the fact, who made it and when, reactions, one orange button, one next step, then "See the fact". On a phone the same order, stacked.
   - The orange button depends on who is looking: **Share** for its maker, **Make your own** for everyone else (with "Free to sign up. Your first Overhype is on us." when signed out, now on both pages).
   - The next step depends on what it is: an Overhype's maker gets **Turn this into a meme**; the maker of a meme on their own photo gets **Overhype it**; a meme already built on an Overhype has none. Everyone else gets **Share**.
   - A maker also gets Download (new on the Overhype page), the public/private switch, Delete as a quiet link, and a "What now?" box (new on the meme page).
   - A private item's orange button is **Make it public to share**.
   - On a meme built on an Overhype, Make your own leads to that fact's Overhype page (Q4: 1).
3. **What it leaves out.** Greeting the friend it was made about; "Make it move" and merch, which become next steps here after launch.
4. **Questions for David.**
   - **Q5: the name in orange inside the fact text on a meme's page.** A meme stores its fact text already written out, without the name it was written with, so the page cannot tell which words are the name.
     1. Leave it plain on the meme page for now; the Overhype page keeps the orange name. (Recommended: the meme's own caption already carries the fact, and the alternative is a database change for one colour.)
     2. Start storing the name with each new meme, as its own later increment; older memes stay plain.
5. **How you'll check it.** Open one of your memes and one of your Overhypes, then each again signed out and as a second account, on an iPad and a phone: is the picture as big as it can be, and is the next step obvious each time?
6. **Costs and risks that are yours.** None.

## Problem

`/m/:slug` and `/o/:slug` are the pages a shared item lands on. They were built at different times: the meme page has two separate layouts (phone, desktop), a picture capped at 520px in a half-width pane, a "✓ Saved · size · ready to download" line shown to every viewer, tier teasers, and four per-viewer action bars of which two differ in one link; the Overhype page has one layout and a different set and order of actions. Neither chooses its actions from what the item is.

## Direction

[`product-strategy.md`](../ai-context/product-strategy.md), *Direction*: the loop — someone makes one about a friend, sends it, and the friend arrives and makes one. This increment makes both landing pages put the loop's next step first, in one design.

## Product Intent

David, 2026-12-03: "The image on the left should maximize the space. The Free and Legendary buttons don't really make sense there … The two should really be the same format and layout." And: "We want the page to dynamically understand how it came to be, who created it, who is viewing it, and then what the next logical thing to do is." "The two aren't identical because it's logical to turn an Overhype into a meme and it's logical to turn a non-overhyped meme into an overhyped one."

The page has two jobs: for its maker, send it; for anyone arriving, make one. The approved matrix:

| Who is looking | What it is | Primary | Next step |
|---|---|---|---|
| Its maker | Overhype | Share | Turn this into a meme |
| Its maker | Meme on their own photo | Share | Overhype it |
| Its maker | Meme built on an Overhype | Share | none |
| Anyone else, signed in | any | Make your own | Share |
| Anyone else, signed out | any | Make your own + the free sign-up line | Share |

Maker's extras: Download, the public/private switch, Delete as a quiet link, a "What now?" box. A private item's primary is "Make it public to share". One layout from one shared frame; picture left, whole, as large as the window allows, nothing above it; right column in the order fact, byline, reactions, primary, next step, maker's extras, "See the fact"; the same order stacked on a phone.

## Must Not Change

- Who can see a private item, and every server rule about visibility, sharing and deletion: no route changes.
- Where "Make your own" leads, apart from Q4.
- The share sheet (`MemeShareModal`) and who may open it: anyone who can view a public item (Phase 6, Q13); a non-maker never gets Share on a non-public item.
- Download and making stay behind an account; Download stays the maker's.
- The private, removed and not-found screens of both pages.
- "Made with AI" on the picture, including the overlay label on an unmarked older Overhype.
- Admin media info on the meme page.
- "Turn this into a meme" keeps its hand-off (the Overhype, its shape, the name and pronouns it was drawn with) into a fresh builder.
- Every action that writes stays paused in read-only mode exactly where it is today.
- A meme whose fact is gone still opens; its "Make your own" stays without a destination, as today.
- An admin viewing someone else's item is not its maker.

## Settled Decisions

- **Q1: 1** (David, 2026-12-03) — the "Saved" line is removed.
- **Q4: 1** (David, 2026-12-03, "for now") — a meme built on an Overhype sends "Make your own" to the fact's Overhype page.
- **Removed from the meme page**, approved with the design: the Free and Legendary boxes, "Browse more facts", the "What's next?" headline, "Back to Fact".
- **What a meme was built on is read from its stored recipe** (`imageSource.type === "ai_picture"`), which the save path keeps after baking and `GET /api/memes/:slug` already returns (Astra, scope exchange; `createMemeRecord.ts`, `routes/memes.ts`). Never from the picture's URL or `templateId`. A meme with no recipe (stored before recipes) is a meme on a photo.
- **"Overhype it"** leads to the fact's Overhype page (`/facts/:id/overhype`), the existing creation flow; no new builder.
- **"Make it public to share"** performs the existing visibility change; on success the primary is Share; on failure the item stays private, the server's message shows, and nothing advances. Failure means a server refusal or a request that never completes: both show a message and return the controls. Two existing gaps are closed for this and no wider: the meme page's owner request shows nothing when the request itself fails, and the Overhype client reads a refusal's explanation from the wrong field, so shows generic text (Astra, round 1, C3).
- **Both creation destinations on a meme page — "Make your own" and the maker's "Overhype it" — are usable only once the meme's fact has loaded.** A fact that is gone never blocks viewing or managing the meme (Astra, round 1, C2).
- **Download on the Overhype page uses the picture as it is served today.** An older Overhype without a drawn-in mark is not re-marked (`PLAN_OVERHYPE_WHO_2.md`).
- **One delete confirmation for both**: the meme page's in-place two-step with its restore message; the Overhype page's browser confirm dialog goes.
- **The public/private control is the Overhype page's switch on both**, with the upgrade prompt for a member without the perk, replacing the meme page's "private is Legendary" link.
- **Byline**: "Overhyped by {name} · {date}" and "Made by {name} · {date}", shown to every viewer when the name is known.
- **Members and Legendary members see the same actions** on someone else's item; the four viewer cells collapse to maker / signed-in / signed-out.
- **Affected-surface inventory.** Class: code that names a part of either page. Oracle, run 2026-12-03: `git grep -n -E "tier-ladder|cta-(anon|registered|legendary)-other|cta-own|saved-chip|dims-meta|browse-more-facts|own-(download|custom-share|make-private|make-public|private-upsell|delete)|meme-made-on|meme-share|overhype-(share|owner|what-now|turn-into-meme|delete|image|fact)|resolveViewerCell|CTABar" -- artifacts docs/tests scripts`, excluding the two pages and `pages/memePage/`. Result: `CTABar.test.tsx`, `useViewerCell.test.ts`, `MemePage.test.tsx`, `OverhypePage.test.tsx`, `e2e/aiPictureFlow.spec.ts`, `e2e/loopJourney.spec.ts`, `e2e/capture/overhypeGuidance.capture.spec.ts`, and one hit each in `routes/shareCopy.ts` and `MemeShareModal.tsx` (to be read at build: a name match, expected to be a comment). All are tests of these two pages; no other screen renders these parts.
- **Now / next / never.** Now: the above. Next: the friend greeting; the name in orange on a meme (Q5); "Make it move"; merch. Never: none.
- **Ceremony tier:** product.

## Proposed Design

**One decision, in one pure module.** A function takes what the item is (`overhype` | `meme-on-photo` | `meme-on-overhype`), who is looking (`maker` | `signed-in` | `signed-out`) and whether the item is public, and returns the primary, the next step and whether the maker's extras show. Both pages render what it returns and decide nothing themselves. It replaces `useViewerCell` and the four `CTABar` variants. The matrix above is this function's whole contract; "maker" is ownership as each API already reports it (`isOwner`; `createdById` equal to the signed-in user), never a role.

**One frame.** A shared presentational component gives both pages the grid, the picture box and the right column's slots in the agreed order. The picture is shown whole at its own proportions (contain, never cover), bounded by its column's width and by the window's height less the header, so a portrait item neither crops nor pushes the actions off-screen on desktop. One responsive tree: no duplicated phone markup, so every test id exists once.

**Each page keeps its own operations** and passes them to the frame: the meme page its download, visibility and delete requests; the Overhype page its visibility, delete and builder hand-off. Download on the Overhype page saves the picture as displayed (the marked copy), never the unmarked original route.

**Q4** is one extra argument to the existing destination helper's call site: a meme on an Overhype asks for the `overhype` destination. The signed-out path through sign-up is unchanged.

**The meme page's stale local type** for the stored recipe gains `ai_picture`.

**Fact text.** Overhype: the highlighted renderer, as today. Meme: the stored text, plain, in the same type (Q5).

## Admin/User UX Impact

- Loading, private, removed, not-found: unchanged.
- "Make it public to share" and Delete show a busy state while the request runs and the server's message on failure (the existing toasts).
- "Make your own" keeps its "Loading…" state while the meme's fact loads.
- Copy added: "Overhype it"; "Make it public to share"; the meme "What now?" box — share it (or, private, make it public to share); Overhype it, only for a meme on a photo; change who can see it or delete it; kept in Library → My Memes. "Custom share" becomes "Share".
- No moderation implication.

## Testing Plan

- **Unit** (`pnpm --filter @workspace/overhype-me test`): the decision function over its full input space — every kind × viewer × public/private — asserting the matrix, and the invariants that exactly one primary is returned, a non-maker never gets maker's extras, and a non-maker on a non-public item gets no Share.
- **Page tests**: each page renders the function's answer for maker, signed-in and signed-out; removed parts are absent; a failed "make public" — a server refusal in its real shape, and a rejected request — shows a message, returns the controls and leaves the private primary in place; "Overhype it" has no destination while the fact is unavailable; Q4's destination, signed in and through sign-up.
- **Browser** (`E2E Smoke`): the existing journeys (`loopJourney`, `aiPictureFlow`) updated to the new controls; the portrait-clipping regression (`publicScreens`) kept through the new frame; the whole picture keeps its proportions and reaches either its column's available width or the available height, whichever limits it, for a portrait and a landscape picture on both pages at desktop and phone width; one check that the right column's order is the same at phone and desktop width; the guidance capture re-pointed.
- **UAT (judgement only):** does the picture dominate; is the next step obvious for each viewer, on an iPad and a phone.

## Implementation Steps

1. The decision module and its tests.
2. The shared frame; the Overhype page moved onto it with no change in behaviour beyond the agreed additions (Download, the sign-up line, private primary, in-place delete confirm).
3. The meme page rebuilt on the frame; `CTABar` and `useViewerCell` and their tests removed.
4. Browser tests and the capture updated; both pages opened at phone, iPad and desktop width.
5. `/simplify`, PR with the UAT section.

## Risks and Mitigations

- **A lost behaviour in the rebuild** (read-only pausing, the identity ask before Download, cache invalidations after a visibility change or delete): each is listed under Must Not Change and covered by a page test before the old code is removed.
- **An old meme with no recipe** is treated as a meme on a photo, so its maker is offered "Overhype it" — correct for every such meme, since AI-picture backgrounds postdate recipes.

## Questions for David

- **Q5: the name in orange inside the fact text on a meme's page.** The approved design said the name is orange on both pages; a meme stores only the finished text (`rendered_fact_text`), not the name it was written with, so the meme page cannot find the name.
  1. Leave it plain on the meme page for now. *(Recommended.)*
  2. Store the name with each new meme, as its own later increment (a schema change); older memes stay plain.

## Definition of Done

- Both pages render from the one frame and the one decision function; the matrix holds for every viewer, exercised in the product.
- Everything under Must Not Change still holds; the Testing Plan's checks pass in CI.
- The PR carries its UAT section and post-merge verification.
