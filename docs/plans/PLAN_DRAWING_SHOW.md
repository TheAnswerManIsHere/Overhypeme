# The Overhype drawing screen becomes a show

Workstream: #1370

## Summary for David

1. **Problem.** While an Overhype is drawn, the member watches a bar that says nothing about how long it will take, a ticking clock, and a picture that is not theirs. The wait is dead time, and it varies a lot by engine.
2. **What you get.**
   - A line under the fact: "Usually takes about 45 seconds", measured from the last 50 finished pictures on this picture's engine, counted to the moment the picture is ready (from where is Q9). It appears once the engine has 10 finished pictures; before that the line is simply absent. A picture keeps the estimate it started with, so the bar never rewinds if the member leaves and comes back.
   - A bar that moves steadily to four-fifths at the typical time, slows only if the picture runs long, and finishes only when the picture is really ready.
   - One of the eight animations from the demo in place of the example picture, ending with a flash into the member's finished picture. The member then lands on the Overhype's page about two seconds later than today, because the reveal plays first.
   - One of the twelve phrase progressions, worded for who is drawn, with "Sharpening the pencils" while queued and extra lines if it runs long.
   - A different animation and phrase set each time: nobody sees an animation twice until they have seen all eight, or a phrase set twice until they have seen all twelve.
   - A pet-shaped figure in the six animations that form a figure, when the picture is of a pet.
   - No clock. "Taking longer than usual" appears when this picture is slower than nine in ten on its engine; before the engine has 10 finished pictures it does not appear at all.
   - With reduced motion turned on in the device settings: a still frame, the phrases and the bar.
3. **What it leaves out.** The browser tab title changing to "Ready", a line of its own when the engine falls back, more phrase sets, and the small in-progress tiles in the Library and the meme builder, which stay as they are.
4. **Questions for David — answered at approval (2026-11-30).**
   - **Q6 — Ship in two parts or one?** One (David, Q6: 2).
   - **Q7 — "Taking longer than usual" before an engine has 10 finished pictures?** No: nothing about "usual" until it is measured (David, Q7: 2).
   - **Q8 — Which engine a fallback's time counts toward?** The engine it was first sent to (David, Q8: 1).
   - **Q9 — Where the measured wait starts?** When the drawing screen appears (David, Q9: 1).
5. **How you'll check it.** You judge what only a person can: whether each animation is entertaining and reads clearly on the iPad and a phone, whether the pet figure reads as a pet, and whether the phrases are funny and fit who is drawn. Automated checks prove the rest (no repeats, resuming after leaving, the estimate's arithmetic), so you are not asked to establish those with paid pictures.
6. **Costs and risks that are yours.** The check uses a handful of real picture runs, well under the paid-run stops. Nothing irreversible. Two things to accept: until an engine has 10 finished pictures there is no typical-time line for it; and a member with more than one picture being drawn at the very moment this ships will see the same animation and phrase set on those pictures.

## Problem

The drawing screen (`DrawingProgress`, built by `PLAN_OVERHYPE_WHO.md` C6) shows the gag's example, an indeterminate bar, a clock from `createdAt`, and a fixed 90-second "taking longer than usual" line. It deliberately claims nothing unmeasured. Render time differs by engine, nothing records it, and the member has no expectation to hold.

## Direction

`docs/ai-context/product-strategy.md`: Overhypes made about the member or a friend, on credits. This increment makes the wait for one entertaining and honest about its usual length.

## Product Intent

As agreed in the scope (issue #1370; oracle `oracle-drawing-show.md`): a measured typical time per engine; a bar paced by it; eight animations in place of the example, ending in the finished picture; twelve fixed phrase progressions worded for the subject; animations and phrase sets dealt per member without repeats; a pet figure for pet pictures; no running clock.

## Must Not Change

- Queued → Drawing → Ready are the server's states, shown as today, derived as today (`statesFor`).
- No percentage number.
- Leaving and returning resumes where the picture really is.
- Failure explanations, the credit-returned message and "Couldn't check — retrying" are unchanged.
- Switching between two active attempts shows each one's own state.
- How pictures are made, charged, moderated, stored or routed to engines is untouched.
- The Library's and the meme builder picker's own in-flight displays are untouched.

## Settled Decisions

- **Rolling median of the last 50 per engine, plus the 90th percentile** (David, Q2), over a mean of the first 25.
- **Pet-shaped figure for pet pictures** (David, Q4: 2). **No running clock** (David, Q5: 1).
- **Reverses two lines of `PLAN_OVERHYPE_WHO.md` C6 knowingly**: the "no 'usually under a minute'" rule (the time is now measured) and the example on this screen. "No percentage" stands.
- **A dedicated delivery timestamp, not `updated_at`.** The attempt has no finished-at. `updated_at` is written at delivery (`settlement.ts`, `deliverMemberPicture`) but is a general-purpose column any later write may move; one such write would turn a 40-second render into a multi-day one in the sample. The measurement gets its own column, written once.
- **The deal is derived, not stored** (the pacing, below, is stored)**.** Which animation and phrase set a picture gets is a pure function of the member and the picture's position among that member's picture credit spends; nothing new is stored for it.
- **A picture's pacing is recorded once, at its creation.** The median and 90th percentile chosen for it (or nothing, when its engine has fewer than 10 samples) are stored on the attempt and every read reuses them. Deriving them on each read was tried and dropped: deleting a fact removes its attempts, so the samples behind a derived estimate can change under a picture in flight (Astra, assess-2).
- **A fallback's time counts toward the engine the picture was routed to** (David, Q8: 1, 2026-11-30), amending the scope's "per engine that drew it".
- **The measured wait starts at the attempt's `created_at`**, when the drawing screen's own count begins (David, Q9: 1, 2026-11-30), amending the scope's "from the member asking". The photo check and reference upload before the attempt exists are not counted.
- **No "longer than usual" before an engine is measured** (David, Q7: 2, 2026-11-30): with no stored pacing, the long-wait line does not appear.
- **One pull request** (David, Q6: 2, 2026-11-30).
- **Human or pet comes from the attempt's subject render mode, not `member_subject.kind`.** A friend's pet is stored with kind `someone` (`command.ts`, `subjectFor`), so kind alone would draw a human figure for it. Wording still takes kind, name and pronouns.
- **Affected-surface inventory.** `git grep -n "DrawingProgress\|ai-picture-drawing\|ai-picture-elapsed\|ai-picture-long-wait" -- artifacts` finds the component, its one caller (`AiPictureFlow.tsx`), its unit test (`AiPictureFlow.test.tsx`) and the e2e spec (`aiPictureFlow.spec.ts`). `MemberPictureState` is built in one place (`routes/memberPictures.ts`, `statesFor`) and mirrored by hand in `pictureApi.ts`; it is not a generated API type.
- **Now:** the seven scope items. **Next:** tab title "Ready"; a fallback-engine line; more phrase sets. **Never:** a countdown.
- **Ceremony:** product tier, production phase; the migration adds the migration review.

## Source-of-Truth Analysis

- **When a member picture was delivered** gains exactly one source: the new column. `user_ai_images.created_at` remains what it is (the gallery row's age) and is not read for timing.
- **The typical time** has one producer (a server function over delivered attempts) and one stored copy per picture, written once at its creation and carried to the screen in the picture's state; the client computes nothing about engines.
- **Which animation and phrase set** has one producer: a pure client function of (member id, ordinal). The server supplies only the ordinal, read from the credit ledger.

## Proposed Design

### Measurement

- `image_prompt_attempts.member_delivered_at`, nullable timestamp, set in `deliverMemberPicture` in the same update that stores the picture's path. Set once: the already-delivered and returned branches do not touch it.
- **A sample** is a member picture (`member_request_id` set) with `member_delivered_at` set: one per successfully delivered Overhype, never a failed attempt, a moderation render or an engine-comparison run. Its duration is `member_delivered_at − created_at`: queueing, retries, a fallback and the download, check and store after the engine finishes are all inside it. Its engine is the one it was routed to: `engine_fallback.routedEngineId` when a fallback happened, else `actual_image_engine_id`.
- **A picture's typical time** is chosen when the picture is created: the median and the 90th percentile of the 50 most recently delivered samples on its routed engine at that moment, or none when there are fewer than 10. It is stored on the attempt (`member_pacing`) in the insert that creates it and never rewritten: later deliveries, the deletion of contributing samples, retries and a fallback do not change it. A picture already in flight when this ships has none and runs on the default pace.
- A picture's state carries the typical time for the engine it was routed to, or null; the server's current time; the picture's ordinal; and its figure (human or pet). A fallback mid-wait changes none of these: the bar keeps its pacing and simply runs into its tail. None of these changes between reads of the same picture.
- The engine's current statistics, from which a new picture's pacing is chosen, may be cached in the server process for about a minute.

### Time base and the bar

- Elapsed time is `serverNow − createdAt` at the moment of the read, advanced by the client's own monotonic clock since that read. The client's wall clock is never compared with a server timestamp, so a wrong device clock cannot move the bar.
- The bar is a pure function of (elapsed, median, p90): linear from 0 to 0.80 at the median; beyond it `0.80 + 0.17 × (1 − e^(−(t−median)/(p90−median)))`. It reaches 1 only when the state is `done`.
- With no typical time, the bar is paced by a fixed internal default (45 s and 90 s), no number is shown, and the long-wait line does not appear (Q7).
- When the median and the 90th percentile are equal, the tail uses a small floor so the curve stays defined.
- **The bar never rewinds**, within a viewing or across leaving and returning, because elapsed time only grows and the picture's pacing is stored.
- "Taking longer than usual" shows when elapsed exceeds the picture's stored p90, and never when it has none.
- Rounding for the line: nearest 5 s under 60 s ("about 45 seconds"); from 60 s, nearest half minute ("about a minute", "about 1½ minutes").

### The deal

- A picture's **ordinal** is zero-based: the number of that member's `picture_spend` ledger rows written before this picture's own, counting only spends at or after the **show epoch**, a constant instant set in the code when the show ships. Every member picture writes exactly one such row in the transaction that creates it (`imagePromptAttempts.ts`, `spendPictureCredit`), a retried command writes no second one, failed and returned pictures keep theirs, and the ledger is removed only with the account. So the first picture a member makes after the show ships is ordinal 0, whatever they made before.
- A picture created before the epoch (in flight when the show ships) is dealt each deck's **last** card of the first cycle without consuming it, so the member then sees every other card before that one comes round again. Two such pictures of one member share it; that is the accepted exception in the Summary.
- For a deck of size n, cycle `floor(ordinal / n)` is a permutation of the n items from a generator seeded by (member id, deck name, cycle); the item is the permutation's entry at `ordinal mod n`. If a cycle's first item equals the previous cycle's last, the first two are swapped. Animations (n = 8) and phrase sets (n = 12) are separate decks.
- **Property:** from ordinal 0, every item of a deck appears once before any appears twice, cycle after cycle, and no item appears twice in a row across a cycle boundary. Enforced by construction of the function and its zero-based ordinal.
- **Why derived and not stored on the attempt** (Astra first proposed persisting both selections; it then pointed at the ledger as a durable source, adopted here): the ordinal is the same on every device and read, survives the deletion of any fact or attempt, and adds no write to the path that spends the credit.

### The screen

- The example picture and the clock are removed. The fact text, the typical-time line, the animation, the phrase, the bar, and the three real stages remain, in the demo's layout.
- **Animations:** Vortex, Mist, Smoke sketch, Constellation, Shards, Neon sign, Tuning in, Gold dust, each a function of (bar value, reveal value, time). The visual reference David reviewed is committed beside this plan as `docs/plans/assets/drawing-show-demo.html` (a self-contained page; open it in a browser). It fixes what each animation looks like and how it paces against the bar; it is a reference, not code to port line for line, and its human figure is the only figure it shows.
- **Figure:** the six figure-forming animations take a figure: pet when the attempt's subject render mode is a pet mode (the member's own pet and a friend's pet alike), else the human hero.
- **Phrases:** the twelve sets of seven in the appendix, advancing at fixed bar thresholds; the queued phrase while the state is `queued`; overrun phrases rotating once elapsed passes 1.25 × median; "Overhype complete!" on `done`. Wording takes the subject kind. A picture with no recorded subject is worded as "me".
- **Everything on screen is a function of the picture's state and elapsed time**, so returning mid-draw shows the same animation and phrase set at the right point.
- **Reveal, and the handoff it changes.** Today `AiPictureFlow` shows the drawing screen only while a picture is in flight and navigates to `/o/:slug` the moment it reads `done`. The flow, not the drawing component alone, owns the new sequence: on the transition to `done` while the screen is showing, it keeps the screen up, the bar completes, the final phrase shows, the animation reveals the finished picture (about two seconds), and then the existing navigation runs. Only the server's `done` starts any of this. **The navigation cannot be stranded:** it runs after a fixed upper bound whether or not the picture loaded or the animation ran. **A reveal belongs to one attempt:** if the member switches to another attempt or leaves the page while it plays, its timer and image callback are cancelled and navigate nowhere. A picture already `done` when the screen opens plays no reveal and goes straight to its result, as today. A `done` picture with no page of its own shows the reveal and then today's in-place status; a failure plays no reveal and shows today's message.
- **Reduced motion** (`useReducedMotion`, the app's convention): a still frame of the animation's formed figure at low intensity, with phrases and bar.
- **Accessibility:** the canvas is hidden from assistive technology; the phrase and stage text carry the status as today (`role="status"`).
- **Cost on the device:** the animation stops drawing while the page is hidden, and the canvas resolution is capped.

## Data Model and Migration Impact

- One expand-only migration on `image_prompt_attempts`: `member_delivered_at timestamp with time zone` and `member_pacing jsonb` (the median and p90 in milliseconds), both nullable, no default, **never backfilled**; and an index serving the sample query (delivered member pictures by routed engine, most recent first), its exact shape settled with the migration review.
- Row states, `member_delivered_at`: delivered before the migration → null, never a sample; delivered after → set; failed, returned, in flight → null. `member_pacing`: created before the migration, or with fewer than 10 samples on its engine → null (default pace, no line); otherwise set at creation. The previous release neither reads nor writes the column.
- Rollback: the column and index are inert if the code is reverted.
- Observability: the admin can see nothing new; the sample size per engine is logged when a typical time is computed.

## Admin/User UX Impact

- States: queued (queued phrase, bar creeping), drawing (phrases advance), running long (overrun phrases, long-wait line), done with reveal, done on return (no reveal), failed (today's message, animation gone), status read failing (today's line; animation continues on its own clock).
- No typical time yet: the line is absent, nothing else changes.

## Security, Permissions, and Validation

The three new state fields ride the existing owner-only member-picture routes. The typical time is an aggregate across members' pictures on one engine: two numbers, no identity, no content.

## Testing Plan

- **Server** (`pnpm --filter @workspace/api-server test`): delivery sets the timestamp once and only on delivery; the sample excludes non-member attempts and undelivered ones, and a fallback counts for the engine it was routed to; a picture's pacing does not change when later pictures are delivered (including across the tenth-sample threshold), when a fact holding contributing samples is deleted, on a retried command, or on a fallback; the figure is pet for the member's own pet and for a friend's pet; the ordinal is zero-based from the epoch, counts only that member's spends, is unchanged by a retried or concurrent command, and is unchanged when an earlier fact and its attempts are deleted.
- **Client unit** (`pnpm --filter @workspace/overhype-me test`): the bar function is monotonic, hits 0.80 at the median, stays under 0.97 before done; rounding at its boundaries; the deal's property from ordinal 0 through several cycles over many members, a new member's first full deck included; every phrase set has seven phrases for each subject kind; the screen shows the line only with a typical time, no clock, no example, the long-wait line past p90 and never without pacing; elapsed is unaffected by a skewed device clock; the bar does not rewind on return; reduced motion draws a still frame.
- **Journeys** (component tests on `AiPictureFlow`, and `aiPictureFlow.spec.ts` end to end): the picture finishes and the page arrives at `/o/:slug` after the reveal, including when the finished picture fails to load; returning to an unfinished picture shows the same animation, phrase set and progression, including after samples were added or deleted meanwhile; switching between two active attempts with different subjects and statuses shows each one's own show; switching away or leaving during one attempt's reveal navigates nowhere on its behalf; the failure, credit-returned and status-read-failure messages appear as today while the new presentation is active.
- **UAT, judgement only:** whether each animation is entertaining and legible on iPad and phone, whether the pet figure reads as a pet, whether the phrases are funny and fit the subject. `capture` steps hold each animation mid-way and at its reveal, for both figures.

## Implementation Steps

One pull request (Q6: 2):

1. The migration, the delivery write, the pacing recorded at creation; the typical-time function; the state's new fields and the ordinal.
2. The bar, the typical-time line and the p90 long-wait line; the clock and the example removed.
3. Figures, the eight animations, the phrase sets, the deal, the reveal and its handoff, reduced motion.

## Risks and Mitigations

- **Animations stutter on older phones.** Capped resolution, stop when hidden; the UAT covers a phone.
- **A slow engine day makes "usually" wrong for a while.** The window is 50 renders, so it self-corrects; the p90 line covers the member meanwhile.
- **The reveal delays the member's arrival at their picture by about two seconds.** That is the design; the picture is shown by the reveal itself.

## Questions for David

All answered at approval (2026-11-30): Q6: 2, Q7: 2, Q8: 1, Q9: 1. See Settled Decisions.

## Definition of Done

- The Testing Plan's checks pass in CI.
- A member can make an Overhype in the product and see the typical-time line (once measured), the bar, a dealt animation and phrase set, and the reveal into their picture; a pet picture forms the pet figure.
- The example picture and the clock are gone from the drawing screen.

## Appendix: the phrase copy David reviewed

`{o}` is "you" / "them" / "your sidekick" and `{p}` is "your" / "their" / "their" for me / someone else / a pet. Each phrase is shown with a trailing ellipsis.

- **Queued:** Sharpening the pencils
- **Running long (rotating):** Perfection takes a moment · Still adding awesome. There's a lot of it · One more pass. The artist insists
- **Done:** Overhype complete!

1. **The artist:** Checking {o} out · Looking {o} up and down · Building the scene · Drawing with stick figures · Adding details · Enhancing the awesomeness · Rendering perfection
2. **The hype machine:** Warming up the hype machine · Studying {p} legend · Exaggerating responsibly · Exaggerating irresponsibly · Adding dramatic lighting · Turning it up to eleven · Polishing the legend
3. **The film crew:** Scouting the location · Casting the lead (it's you / it's them / four legs, no notes) · Hiring stunt doubles · Firing the stunt doubles · Cueing the explosions · Walking away in slow motion · Calling it a masterpiece
4. **The physicist:** Measuring {p} awesomeness · Recalibrating the instruments · Bending the laws of physics · Apologizing to physics · Adding lens flare · Removing all traces of weakness · Signing the masterpiece
5. **The chef:** Preheating the legend · Chopping up the ordinary · Adding a pinch of thunder · Seasoning with confidence · Letting the glory simmer · Garnishing with lightning · Plating perfection
6. **The trainer:** Stretching the truth · Warming {o} up · Lifting the impossible · Adding one more rep · Skipping nothing. Especially leg day · Flexing for the camera · Towelling off the glory
7. **The wizard:** Lighting the candles · Consulting the ancient scrolls · Summoning {p} legend · Stirring the cauldron · Adding a dash of dragon · Ignoring the safety warnings · Sealing the spell
8. **The newsroom:** Stopping the presses · Verifying the unbelievable · Interviewing eyewitnesses · Eyewitnesses still speechless · Writing the headline · Making the headline bigger · Going to print
9. **Mission control:** Running pre-flight checks · Fueling the legend · Counting down from ten · Skipping straight to liftoff · Leaving the atmosphere · Planting the flag · Radioing back the good news
10. **The sculptor:** Finding a big enough block of marble · Chiseling the heroic pose · Adding extra muscles · Running out of room for muscles · Polishing to a blinding shine · Building a taller pedestal · Unveiling the statue
11. **The red carpet:** Rolling out the red carpet · Fitting the cape · Starting the wind machine · Turning the wind machine up · Briefing the paparazzi · Practicing the hero pose · Cueing the spotlight
12. **The historian:** Opening the history books · Finding {p} chapter · Making the chapter longer · Adding footnotes nobody will believe · Carving it in stone · Notifying the other legends · Updating the record books
