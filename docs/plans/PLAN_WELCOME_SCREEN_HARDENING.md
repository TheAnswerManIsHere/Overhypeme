# Plan — The welcome screen: from prototype to production

Workstream: #1731 (Phase 17, #1566). Production phase since 2026-12-22 (registry PR #2125).
Scope agreed by David 2026-12-22 (oracle: `.agents/reviews/welcome-screen-hardening/oracle-welcome-screen-hardening.md`).
Acceptance lock: required

## Summary for David

1. **Problem.** The welcome screen you accepted still runs on prototype shortcuts. The worst one loses part of a visitor's name if the picture arrives while they are typing.
2. **What you get.**
   - **Typing is safe:** nothing typed or picked is lost, whatever loads meanwhile. An account that already has pronouns keeps them while its name is filled in.
   - **Facts that don't load:** "The facts didn't load." with a Try again button. The name box, "Hype me", "Just look around" and "Sign in" keep working.
   - **A missing or broken picture:** the screen's no-picture look, never a broken-image box.
   - **A slow connection:** the logo and "Loading…" instead of a blank page.
   - **Screen readers** hear which pronouns are chosen, here and everywhere else the pronoun picker appears.
   - **A lighter first visit:** the Facts page no longer loads behind the welcome screen.
   - **The look, the words and who sees it** stay as you accepted them.
3. **What it leaves out.** A redesign, the making pages' leftovers (handed to the session rebuilding them), and counting who skips the screen (next).
4. **Questions for David.** None.
5. **Answered on my recommendation.**
   - What does the failure line say? "The facts didn't load." It follows your rule that errors keep one plain line.
   - When does the loading screen appear? Only after half a second, so a normal visit never flashes it.
   - What if there are no facts at all? The same line and button.
6. **How you'll check it.** On your phone, signed out in a private window: open the site, type your name, and confirm it still looks and feels as you accepted. I'll show you pictures of the loading and failure screens. Tests cover the rest.
7. **Costs and risks that are yours.** None.

## Problem

The screen is live on `main` with the shortcuts its ledger records (`artifacts/overhype-me/src/components/welcome-prototype/LEDGER.md`). Observed 2026-12-22 at `de8023f`, the page's own code in Chromium at iPhone size with stand-in API answers:

- typing "Andrew" with the picture answering after "Andr": focus went from the name box to `BODY`, and the box still read "Andr";
- the facts request failing: an empty headline, no words, no retry;
- the picture failing: a grey frame with the browser's broken-image mark;
- the sign-in read slow: a page with nothing on it but the analytics strip and the help button.

By reading (not run): a nameless account's stored pronouns are discarded when the ask opens in a fresh browser (`WelcomeModal.tsx`, `userChosenRef.current = pronounsSupplied && !!startName`); a name saved in another tab remounts the open panel (`panelKey`) and drops pronouns picked in it; retrying a failed sign-in read turns `welcomeScreenState` from `show` to `wait`, which unmounts the screen and its draft; and a name alone saved in another tab hides the welcome screen and opens the ordinary ask in its place 600 ms later, a different form with an empty draft (`welcomeScreenState` hides on any held name; `shouldAskForIdentity` still asks for the pronouns). On a slow connection the page's own file is still downloading (`App.tsx` loads `Home` lazily, behind a blank fallback), so nothing inside `Home` can show a loading state in time.

## Direction

The first screen a stranger sees at launch (Phase 17, `docs/plans/PLAN_GET_TO_LAUNCH.md` §3). This increment makes the accepted screen dependable; the launch freeze waits for it.

## Product Intent

- PI-1 [increment 1]: nothing a visitor has typed or picked is lost, and the cursor stays in the name box, through the picture's arrival, a shape correction, a picture failure, the facts arriving or being retried, a retry of the sign-in check, and another tab saving part of an identity. This includes pronouns picked by hand, a half-filled custom set, and pronouns an account already holds when only its name is missing.
- PI-2 [increment 1]: when no facts can be shown, the screen says so in one plain line with a way to try again, and the name, "Hype me", "Just look around" and "Sign in" all work. Facts already showing stay if a refresh fails.
- PI-3 [increment 1]: when the #1 fact's picture is missing or fails to load, the screen uses its no-picture form with the same #1 fact.
- PI-4 [increment 1]: while the sign-in check is slow, a nameless visitor sees the logo and that the site is loading; a member never sees the welcome screen flash.
- PI-5 [increment 1]: assistive technology is told which pronouns are chosen, and every custom-pronoun box has a name, wherever the shared picker appears.
- PI-6 [increment 1]: the Facts page makes no requests and does no opening-tab navigation while the welcome screen shows or waits.

## Must Not Change

- MNC-1 [increment 1]: the accepted design. One centred column on phone and desktop; one of the two welcome lines; the #1 G.O.A.T fact with its whole picture, beside the fact when tall or square and above it when wide; name, pronouns, "Hype me"; the #2 and #3 facts and the count; "Just look around"; "Sign in"; the legal links; the slim analytics strip.
- MNC-2 [increment 1]: all three facts rewrite as the visitor types, "Your Name" while empty; pronouns pick themselves, he/him when the name gives no clue; the visitor's own pick is never overridden.
- MNC-3 [increment 1]: nothing is stored before "Hype me"; "Just look around" stores no name and lasts the tab; either way the visitor lands on the address they came for, its tab, filter and fragment kept, at its top. A share link's name and pronouns still leave the address bar once applied.
- MNC-4 [increment 1]: only a signed-out visitor with no name on `/`, `/hot`, `/goat`, `/fresh` or `/discover` sees it. Everywhere else, asking follows the rule on `main` after PR #2124; a shared fact, meme or Overhype shows first.
- MNC-5 [increment 1]: the same panel is the ask on other pages and for a signed-in account missing its name or pronouns, and saves to the account.
- MNC-6 [increment 1]: a signed-out make button ends at Create account, which says why, with no name asked on the way.
- MNC-7 [increment 1]: a phone held sideways gets the turn-upright message, with its way past it, remembered for the tab.

## Settled Decisions

- **The design is accepted** (David, Q30: 1 and Q31: 1 on #1566, 2026-12-10). The questions file's eight questions are retired by his declaration of 2026-12-22.
- **The account wins** (`PLAN_IDENTITY_FLOW.md`, Phase 2) already settles a nameless account's pronouns; no new behaviour.
- **An untouched field still takes up what another tab saves**, and a completed identity in another tab still closes the ask (`identityFlow.spec.ts`). Only touched fields are protected.
- **A lower fact is never substituted for the #1 fact** (`PLAN_WELCOME_SCREEN.md` §2).
- **Every ledger line has a disposition**, which is what complete means here:

| Ledger line | Disposition |
| --- | --- |
| Slow or failed loads | PI-2, PI-3, PI-4 |
| Random welcome line, no memory | Kept; recorded in `decisions.md` |
| Desktop is the phone column | Kept; recorded |
| Facts page queries behind the screen | PI-6 |
| One panel for every ask; `requestIdentity` | Panel kept; the explicit request is removed (below) |
| Panel takes starting values at mount; another tab redraws it | PI-1 |
| he/him fallback lives in this panel only | Kept; recorded |
| Slim analytics strip everywhere | Kept; recorded; sits at the foot while waiting too |
| Pronoun chips carry no pressed state | PI-5 |
| Picture ratio guessed until loaded; lettering fitted by measuring | Kept as the way "picture whole, no broken words" is met; PI-1 covers the redraw |
| Sideways message shared with the Facts page | Kept; MNC-7 |
| Form moves beside a tall picture and loses focus | PI-1 |
| Make button passes through the fact page | Handed to the making-pages session (W17, then W11) |
| Unreachable guest photo panel | Handed to the same session |
| Back from Create account asks on the fact page | Kept: the existing landing rule; recorded |
| "Make it about you" removed | Kept; `decisions.md` corrected |

- **The explicit-request mechanism is dead code.** `git grep -n "requestIdentity(" -- artifacts/overhype-me/src` prints only its declaration, `hooks/use-identity-gate.ts: export function requestIdentity(then?: () => void)`; nothing else sets an `IdentityRequest`. It goes, with its branches in the ask and `nameIsOwn`, whose only readers are those branches (`git grep -n nameIsOwn`: `WelcomeModal.tsx` and its own provider). `askBefore`'s pending action is separate and stays.
- **Surfaces the shared pronoun picker reaches** (`git grep -l PronounEditor -- artifacts/overhype-me/src`): the panel, onboarding, Profile's identity card, the name tag, the share dialog and the admin member sheet. PI-5 changes what they expose, never how they look or what they save.
- **Preflight.** Bounded by the ledger plus the agreed intents; recognised complete when every row above is done and no acceptance item is `pending`.
- **Now:** PI-1 to PI-6, the records and the cleanup. **Next:** counting views and skips. **Never here:** a redesign, other walk items, a new table, endpoint or setting, publishing.
- **Ceremony:** production phase, product tier; no schema, payment or sign-in change.

## Source-of-Truth Analysis

- **When to ask** stays in `lib/identity.ts` (`welcomeScreenState`, `shouldAskForIdentity`). No second route policy.
- **The draft** gets one owner for both places the panel is drawn. Today the panel and `WelcomeModal` each hold a copy of the name, the pronouns and "did the visitor choose", which is why a pick made in one is unknown to the other. The duplicated "are these pronouns complete" rule becomes one.

## Proposed Design

**One draft.** It holds the name, the pronouns, and where each came from: supplied (by the account, else this browser), typed or picked here, or suggested from the name. The rules, for the front door and the ask alike:
- a typed or picked value is replaced only by the visitor;
- supplied pronouns count as chosen whether or not a name is held, so typing a name never re-picks them;
- a value another tab saves fills only a field the visitor has not touched, without re-creating the panel;
- otherwise pronouns follow the name;
- nothing is written before the save, and closing discards it.

**One mounted panel, held at route level.** One host, in the already-loaded application shell where `WelcomeModal` is mounted today, draws every ask: the front door's screen, the ordinary ask over a page, and the waiting state. The one identity decision still says which applies; the host adds no route rule of its own. When a name saved in another tab turns the front door's ask into the ordinary one, only the presentation around the panel changes: same draft, same fields, same focus, no second opening delay. The front door never takes focus by itself, as today; only the ordinary ask does, when it opens, and not from a field already in use. Completion, dismissal or a page that does not ask closes it, as today. The front door stays a page (nothing of the site behind it, no dialog role); the ordinary ask stays a dialog that holds focus.

**Focus is placed once, when an ask opens.** Today it is placed again whenever a name arrives, which would pull a visitor out of a custom-pronoun box. Holding focus inside the dialog, and returning it on close, are unchanged.

**The pronoun picker shows what will be saved.** It keeps its own copy of a custom set, taken when it mounts, so a set arriving later can show different words from the ones saved. What arrives, what shows, what is marked chosen and what is saved agree; a visitor's unfinished edit is kept, and the picker's other callers behave as now.

**One mounted form.** The name field and pronoun picker are the same elements from the screen's first paint to its last, in every arrangement: no picture yet, tall, square, wide, failed. The arrangement changes around them. If a rearrangement would carry the focused field off the screen, it is brought back into view. A half-filled custom set is part of the draft and survives like the rest.

**A sign-in retry keeps the screen.** Once shown, the welcome screen (or an open ask) stays up while the sign-in read is retried, and goes only when the answer says it should. A first load with the answer unknown still waits, so a member never sees it flash.

**The shell chooses before the Facts page is loaded.** The already-loaded shell makes the choice for the existing Facts routes, using the same identity decision as the host. While the front door waits or shows the welcome screen, the route renders nothing and does not mount the lazily loaded Facts page; the host owns the screen, with no full-height fallback ahead of it. Two reasons: today's fallback would push the host's screen below the first view, and `lib/lazy-retry.ts` reloads the document when a page file fails twice, which would lose what is being typed. Once the front door lets go, the page mounts as today, with its existing fallback and recovery. The idle prefetch is independent and never reloads.

The Facts page's hooks begin only then. The opening-tab lookup and its address change therefore happen on leaving the welcome screen, with today's rule (Hot Now once ten facts are hot, else G.O.A.T, G.O.A.T on failure) and the query and fragment kept. The share-link cleanup (`stripShareParams`) drops the fragment today; it keeps it. The welcome screen's own top-three request and the #1 fact's picture are its only page requests; services that run on every page are unaffected. The scroll hold that keeps the turn-upright message in view lives among the Facts page's effects today and runs behind the welcome screen; it is shared so both keep it.

**Facts and picture states.**

| State | Shown |
| --- | --- |
| Facts loading | Today's empty headline and gradient; the form works |
| Facts failed, none held; or an empty list | "The facts didn't load." and Try again, in the fact's place; the form works; Try again shows it is trying |
| A refresh failed, facts held | The facts, unchanged |
| One or two facts | Those shown; no empty rows; no count |
| Picture lookup pending, failed or empty | The no-picture form with the #1 fact |
| Picture file failed | The no-picture form; a different picture later still shows |
| Picture shown, cut-out could not be drawn | The plain picture, as the shared component does today |

**Waiting.** On the welcome screen's own addresses, for a nameless visitor whose sign-in answer is not in: blank for the first half second, then the logo and "Loading…", announced politely, with the analytics strip at the very foot. The host draws it, so it does not wait for the page's own file. Other pages keep their fallback. A failed sign-in read is still treated as signed out for a nameless visitor (#866).

**Names and records.** `components/welcome-prototype/` becomes `components/welcome/`, and comments stop calling the feature a prototype. `LEDGER.md` and `questions.json` go once the table above is in `decisions.md`. The 2026-12-08 decision is corrected: no "Make it about you" prompt, and make buttons go straight to Create account. Also updated: the registry row's path, the cold-visitor account in `public-site-and-sharing.md`, `docs/doc-coverage/coverage.json` and its lock.

**Handed over.** A comment on #1566 gives the making-pages session the two ledger lines it now owns, with the files.

## Admin/User UX Impact

The states above are the whole visible change. Nothing about moderation, email or the admin console's behaviour changes; the admin member sheet's pronoun picker gains the same accessible names.

## Testing Plan

**Acceptance tests** (`artifacts/overhype-me/e2e/acceptance/`, the `acceptance` job, dev stack): at least one per item, on a phone-size screen, with desktop beside it for MNC-1. Browser-level control of answers and of the page's own file makes slow, failed and late cases repeatable.
- PI items start `pending` where today's product fails them. Where part of an item already holds (a member seeing no flash), that part is asserted outside the obligation step, so a pending failure shows only the missing behaviour.
- MNC items start `required`, and pass on `main` before the build.
- PI-1 is proved by continued keyboard input **without refocusing**, not only by the final value, past the time any delayed focus would have fired. It uses a real second tab, at the front door and on an ordinary ask: a name alone, a whole identity (which closes the ask), touched and untouched fields, a half-filled custom set, an arriving complete custom set. The account case reads the pronouns submitted, with a stored choice that differs from the name's suggestion.
- PI-4 withholds both the page's file and the sign-in answer, and finds the logo and the loading words inside the first view without scrolling. Answered "signed in", the intended page opens and the welcome screen never appeared. Answered "signed out", the welcome screen works while the page's file is still missing: typing holds and the document does not reload.
- PI-6 counts requests from before the first navigation, and then proves the intended list opens, from a filtered address with a fragment, and from a link carrying pronouns only with a filter and a fragment (whose fragment is lost today, so it belongs to this pending item and not to MNC-3).
- MNC-1 includes a browser with empty storage, since the usual setup starts with the analytics strip dismissed.
- MNC-6 asserts the destination, its reason and no name ask, and neither requires nor forbids the brief step through the fact page.
- Each initial state (`pending` or `required`) is set from a run against `main`, not by expectation.

**Invariants under them** (component and unit):
- the draft rules, as a table over: supplied, typed, picked, suggested; name first or pronouns first; another tab's name, pronouns or both; signed in or out;
- an account with pronouns and no name, in a browser that holds nothing, saves its own pronouns unless changed;
- every arrangement change keeps the same field element;
- each facts and picture state in the table.

**Kept green:** `identityFlow`, `loopJourney`, `publicScreens`, `a11yJourneys`, `routeLoadSmoke` and `factsPhone`. Tests in `identityFlow` that feed an empty facts list and expect a headline are given a real fact; what they assert about identity, scrolling and keyboard stays. The welcome screen's described-screen checks run in the nightly `Rendering` workflow only, so they are run by hand before the implementation PR opens and reported in it.

Commands: `pnpm typecheck`; `pnpm --filter @workspace/overhype-me run test`; `pnpm --filter @workspace/overhype-me run e2e:acceptance`, `e2e:smoke`, `e2e:screens`, `e2e:surfaces`, `e2e:loop`, `e2e:rendering`; `node scripts/acceptance-lock.mjs hash`; the doc-coverage and anchor checks.

**UAT:** one step for David, the screen on his own phone as he accepted it, and a look at captured pictures of the loading and failure states. The rest is `ci`.

## Implementation Steps

0. Wait for PR #2124 (W27) to merge.
1. **Acceptance PR:** this plan, the manifest `.agents/acceptance/welcome-screen.json`, the tests. Full review; merges before any product change.
2. **Implementation PR, increment 1**, on the `main` of that day, in this order: the draft, the host and the single form; states; the shell's choice; the picker's names; the dead code; the rename and records. The PR body names the whole feature's files, so the review reads the prototype code already on `main`, not only the diff.
3. Close-out, UAT, and the hand-over comment.

## Risks and Mitigations

- **W8 (the tag rail) edits `Home.tsx` in another session.** The choice moves to the shell, so this work only removes the two welcome lines there and shares the scroll hold. Whichever merges second takes `main` in.
- **The rebuilt arrangement could drift from the accepted look.** Before-and-after pictures of all five arrangements, at phone and desktop width, are compared before the PR opens; MNC-1 locks what is measurable.
- **Moving every ask into one host touches pages beyond the front door.** The decision of when to ask is not changed, and the existing identity suites, which cover each page's ask, hold it.
- **Safari's keyboard and focus differ from Chromium's.** The design never re-creates the field, which holds in any browser; the feel is David's UAT step.
- **Removing the request mechanism could touch the live pending action.** They are separate stores; the existing `askBefore` suites stay unchanged.

## Definition of Done

- [ ] Every row of the ledger table is done, recorded or handed over, and `welcome-prototype/` no longer exists.
- [ ] No item of the feature is `pending`, and every named suite passes in CI.
- [ ] The screen works on the dev site's `/` for a signed-out visitor with no name, and David's UAT step passes.
