# Plan — a friendly, one-click unsubscribe page (Issue #1471)

## Summary for David

1. **Problem.** The unsubscribe page works, but it failed your UAT step T3 for two reasons. It reads like a settings form, with "Undo" and checkboxes, rather than a clear "you're done". It also has no single way to leave everything.
2. **What you get.**
   - **Arrival.** Opening the link from an email turns that list off with no click and says so: *"You're unsubscribed from Fact of the Day"*. Next to it, the address it applies to: *"We won't send any more Fact of the Day emails to you@example.com. That's done — there's nothing else you need to do."*
   - **"Oops, don't unsubscribe"** turns that list straight back on.
   - **A large "Unsubscribe from all"** sits under that message.
     - One click, no confirmation.
     - Every list then shows **Unsubscribed** under a big *"You have been unsubscribed from all mailing lists"*.
     - Its own "Oops, don't unsubscribe" puts back exactly what was on before that click (Q10). "Before" means what the server had at that moment, so a change you made in another tab meanwhile is kept. There is one rare exception, Q11.
     - A line under the button says account emails, like password resets, still come.
   - **Below it, every list** sits under *"Below are all the different email lists you can subscribe to."*
     - Each list has a one-line description.
     - Each has a **Subscribed / Unsubscribed** pill and one button for the opposite action.
     - Each button works at once; there's nothing to save.
   - **The message always matches the lists.** Today, ticking Fact of the Day back on leaves the page saying "You're unsubscribed". That goes away.
   - **A failure never looks like success.** If a change can't be confirmed, the page says so and offers Try again.
   - **Your email address shows at the top**, whatever you've just done.
3. **What it leaves out.**
   - Profile → Email stays as it is (Q9).
   - Nothing slows leaving down: no confirmation, no "why are you leaving?" and no "pause instead".
4. **Questions for David.** None open. Q9, Q10 and Q11 are answered (2026-12-02):
   - **Q11 (answered: 1, accept the limit).** The case: a list changed in another tab, then "Unsubscribe from all" goes through but the page never hears back, then a retry, then Oops. Oops restores what this page last showed, which one click on that list fixes.
5. **How you'll check it.** On the dev app, open a Fact of the Day unsubscribe link and judge whether the page is friendly and clear. Then:
   - press "Oops, don't unsubscribe";
   - press "Unsubscribe from all";
   - press its "Oops";
   - try each list's button.
6. **Costs and risks that are yours.**
   - **The address.** The page now shows the email address, as you asked. That reverses the earlier rule that the link reveals nothing but your choices. Anyone who has the link can see the address, but they already have an email that was sent to it. It's recorded as your decision.
   - Q11's limit, which you accepted.
   - Nothing else: no paid runs, and nothing irreversible.

## Problem

David failed UAT step T3 of PR #1453 (Workstream #1445). The page's text matched the script, but it was not friendly or clear enough. His words are verbatim on #1471 and are the oracle.

In detail:
- The page says "Undo".
- The lists are bare checkboxes with no explanation.
- There is no way to leave everything at once.
- After landing, re-ticking the email's own list changes the choice, but the heading still says "You're unsubscribed", because only the Undo callback rewrites the heading (`unsubscribe.html`, `setTopic`).
- The page never says which address it is acting for. A member with several addresses cannot tell.

## Direction

This serves Launch Phase 12 (`docs/plans/PLAN_PHASE12_EMAIL_AND_LIST.md`), *Unsubscribing without signing in*. Afterwards, the standalone unsubscribe page meets David's bar: leaving takes one click and is never unclear.

## Product Intent

1. **On arrival from an email's unsubscribe link, that email's list is already off**, with no click, and the page says so plainly.
2. "Undo" becomes **"Oops, don't unsubscribe"**, which turns that list back on.
3. **Explanatory wording over the lists**: *"Below are all the different email lists you can subscribe to."*
4. **Each list shows a status pill and one button**:
   - the pill reads **Subscribed** or **Unsubscribed**;
   - the button does the opposite action, reading **Unsubscribe** or **Subscribe**;
   - this replaces the checkbox.
5. **A large, clear "Unsubscribe from all"** turns every list off in a single click, with no confirmation step.
6. **The page shows the full email address** whose lists it is changing (David, 2026-12-02).
7. **After "Unsubscribe from all"**, every list's status shows Unsubscribed, and a big, clear message reads **"You have been unsubscribed from all mailing lists"**, making plain there is nothing else to do (David, 2026-12-02).
8. **"Oops, don't unsubscribe" after "Unsubscribe from all"** restores exactly the lists that were on immediately before that click, and no others (Q10).
9. **The page always agrees with the server's last answer** — the heading, message, statuses and available actions — after every action.
   - A failed or unconfirmed request never shows a success.
   - Try again repeats the exact change that was asked for.
10. **Leaving never takes more than one click and is never unclear.** No confirmshaming, no "are you sure", no reason survey.

## Must Not Change

- **A GET never changes a choice.** The page's script makes the change with a POST, so a fetch with scripts off changes nothing.
- **The token is the whole authority.**
  - Every token request resolves the token and makes its change in one transaction, with the member's row held FOR SHARE (`resolveMemberListToken(tx, token, true)`).
  - "Unsubscribe from all", and undoing it, is **one request in one transaction** under that rule, never several requests strung together by the page.
- **An unknown, retired or other-kind token** answers identically: 404 `invalid_link`, with no address and no choices. A repeat reads like the first time.
- **The page stays standalone.**
  - One HTML response; its only other request is the token POST to `/api/email/unsubscribe`.
  - No analytics, and no cookies sent (`credentials: "omit"`).
  - It works where the Cloudflare rule closes the rest of the site, and for a member who is held at a sign-in step, suspended, or in read-only mode.
- **The RFC 8058 endpoint** `/api/email/unsubscribe/one-click` is unchanged.
- **History.** Each real change writes one history row with source `unsubscribe_link`; a no-op writes none.
- **Account email** is not a list and nothing here touches it.
- **Every turn-on is an ordinary requested choice on the server.** That covers Subscribe, Oops and the bulk restore. So the later rule that refuses turning a list back on while a complaint or hard-bounce suppression stands can apply to all of them at one server decision, with no page redesign.
- **The existing request shapes keep working:** `{ token }` reads the choices; `{ token, topic, subscribed }` sets one.

## Settled Decisions

- **Feature mode, production phase**: a behaviour change David decided in words.
- **David's quoted words are the copy** for: "Oops, don't unsubscribe", "Subscribed"/"Unsubscribed", "Unsubscribe"/"Subscribe", "Unsubscribe from all", and "You have been unsubscribed from all mailing lists". The research agent suggested rewording "Oops"; that was declined because these are David's words.
- **Q9 (David, 2026-12-02): Profile → Email is left unchanged.** It keeps its switches.
- **Q10 (David, 2026-12-02):** Oops after "Unsubscribe from all" restores exactly the lists that were on immediately before that click.
  - "Immediately before" is read on the server. The bulk request answers with `previous`, the member's choices as they stood inside the same locked transaction just before the change. So a change made in another tab (Profile, or a second copy of this page) between this page's render and the click is not undone by Oops.
  - **When the click's first attempt went unconfirmed and a retry confirmed it:**
    - If the retry's `previous` has any list on, the first attempt cannot have committed (it would have left every list off), so the retry's `previous` is the exact pre-click state and Oops uses it.
    - Only when the retry's `previous` is all off is it ambiguous: the first attempt may have committed with its answer lost. Then, and only then, Oops falls back to the page's last confirmed choices from before the click.
  - **The residual case is accepted by David (Q11: 1, 2026-12-02).** A change in another tab, then a bulk click that commits but whose answer is lost, then a retry and Oops. Oops can then restore what this page last showed, including turning back on a list the member had turned off elsewhere. Exact restoration there would need the server to keep the original operation's snapshot, keyed to a client-sent operation id. 
  - No server-side undo history.
- **Showing the address reverses an earlier plan line (David, 2026-12-02).** The parent plan's credential sentence "It grants no session and reveals nothing but those choices" becomes "…reveals nothing but those choices and the address they belong to".
  - Reasoning: the token reaches the visitor only inside an email sent to that address, and the address is the member's current one, checked under the same lock. So anyone holding the link already holds a message addressed to it.
  - The address is the member's current `users.email` as stored, read in the same locked transaction. It equals the token's address by construction: `resolveMemberListToken` refuses otherwise.
  - Recorded in `decisions.md`.
- **Research basis** (vendor and regulator pages, checked 2026-12-02; summary on #1471). Each finding is kept apart from the decision it informed:
  - **Unsubscribe on arrival, then offer a resubscribe.**
    - Findings: Braze unsubscribes "when the unsubscribe URL is requested, before the confirmation page is shown" (https://www.braze.com/docs/user_guide/channels/email/subscriptions). Postmark redirects to a success page that offers a re-subscribe (https://postmarkapp.com/support/article/1208-how-to-add-an-unsubscribe-link). The UK ICO says an opt-out "must not require them to take action to confirm their opt-out" (https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guidance-on-direct-marketing-using-electronic-mail/respect-peoples-preferences/).
    - Decision: already the page's behaviour; kept.
  - **Unsubscribe from all.**
    - Findings: the FTC says "you must include the option to stop all marketing messages from you" (https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business). NN/g: "always provide a clear and salient Unsubscribe from all option at the top of the page" (https://www.nngroup.com/articles/unsubscribe-mistakes/).
    - Decision: it goes above the lists.
  - **A name and description per list.**
    - Findings: HubSpot (https://knowledge.hubspot.com/marketing-email/customize-email-subscription-pages) and SendGrid (https://www.twilio.com/docs/sendgrid/ui/sending-email/recipient-subscription-preferences) show each subscription type by name and description. Both use a Save or confirm step.
    - Decision: the description lines are taken from these. Instant changes with no Save button follow David's requirement, not the research.
  - **Say what keeps coming.**
    - Findings: HubSpot states that unsubscribing "will not unsubscribe the contact from transactional emails" (same page).
    - Decision: hence the account-email line.
  - **The address.**
    - Findings: NN/g says to "clearly display the email address that will be removed at the top".
    - Decision: David's, and the two agree.
  - **Tone.**
    - Findings: NN/g says "Don't use a tone of voice that is condescending, whiny, or offensive". deceptive.design names confirmshaming as an anti-pattern (https://www.deceptive.design/types/confirmshaming).
    - Decision: no guilt copy.
- **Accessibility basis:**
  - The pill states status in words, not colour alone (WCAG 1.4.1).
  - Each button's label changes with state, so per the ARIA APG it carries no `aria-pressed`. It has an accessible name that includes the list ("Unsubscribe from Product news").
  - Results are announced through a `role="status"` region (WCAG 4.1.3).
- **Affected-surface inventory** (`git grep`, on `main` at `fc5201b`):
  - `POST /api/email/unsubscribe` is called by `public/unsubscribe.html` and `phase12.emailChoices.test.ts` only, and the browser spec stands in for it.
  - `resolveMemberListToken` is called by the route and that test file only.
  - The page's copy is described only in `PLAN_PHASE12_EMAIL_AND_LIST.md` (*Unsubscribing without signing in*); no `docs/ai-context` or Manual page describes it.
  - Response bodies are not logged: the request logger serialises the request body (`app.ts`), and the route clears that.
- **Boundaries:**
  - **Now:** the page, the endpoint's bulk form and its `address` field, the two test suites, and the plan and `decisions.md` lines.
  - **Next / elsewhere:** Phase 12 increment 2 (#1466); suppressions and the complaint block (a later increment).
  - **Never:** a confirmation step, a reason survey, or a "pause instead" offer in the way of leaving.
- **Ceremony:** product code, production phase. Plan, Astra review, David's approval, then PR and Codex review.

## Proposed Design

### The endpoint (`routes/emailUnsubscribe.ts`)

**A third request shape: `{ token, choices }`.**
- `choices` is an object mapping one or more list topics to booleans.
- It must not be combined with `topic`/`subscribed`. An empty object, an unknown topic, a non-boolean value, or a mix of shapes is a 400 `invalid_request`, decided before any database work, as today's validation is.

**Applying it, inside the existing transaction:**
- after `resolveMemberListToken(tx, token, true)`, it calls `setChoice` once per named topic, in `EMAIL_LIST_TOPICS` order, with source `unsubscribe_link`;
- then it reads the choices.

**Properties this gives:**
- **All or none.** A failure part-way rolls the whole request back, so no choice changes. That is the transaction, a construct.
- **No deadlocks between requests.** Choice rows are locked FOR UPDATE in a fixed topic order. Two bulk requests for one member, or a bulk request and a delivery (which reads the member row and then one choice row FOR SHARE), cannot wait on each other in a cycle.
- **History.** Each topic that actually changes writes its one history row. One that is already at the requested value writes none (`setChoice`'s existing no-op).

**A `{ token, choices }` answer also carries `previous`**, the state the bulk change actually replaced:
- After the token resolves, the request locks every one of the member's choice rows FOR UPDATE in `EMAIL_LIST_TOPICS` order and reads them.
- It holds those locks through every `setChoice` to commit, so no other writer can commit a choice between that read and the change.
- An unlocked read is not enough: Read Committed lets a later locking read see a newer version.
- A topic with no row reads as off, as today. Every onboarded member has both rows (the backfill), and a non-onboarded member has no list email to stop.

The other shapes do not carry `previous`.

**Every successful answer gains `address`**: the member's current email as stored. `resolveMemberListToken` returns it beside `userId`, from the row it already reads FOR SHARE. The 404 answer is unchanged and carries no address.

**Rate limits are unchanged.** A bulk change is one request, so it costs one of the per-token ten a minute.

### The page (`public/unsubscribe.html`)

Still one self-contained file, with the same dark palette and type.

**Rendering:**
- The page keeps `choices` and `address` from the server's last answer, plus the **last confirmed action**.
- It renders everything from those three on every answer. It never patches the DOM optimistically.
- **A persistent line under the brand** reads *"Email preferences for **{address}**"* in every confirmed state. So the address is visible whatever the last action was, as well as inside the messages that name it.

**Layout, top to bottom (`done` state):**
1. **The result panel**, a `role="status"` region: a large heading and one paragraph. Their content comes from the last confirmed action:

   | Last confirmed action | Heading | Paragraph |
   | --- | --- | --- |
   | Arrival, list X turned off | You're unsubscribed from X | We won't send any more X emails to **{address}**. That's done — there's nothing else you need to do. |
   | Arrival with no list (preferences link) | Your email lists | These are the emails we can send to **{address}**. |
   | Unsubscribe from all | You have been unsubscribed from all mailing lists | We won't send any more list emails to **{address}**. That's done — there's nothing else you need to do. |
   | Oops after arrival (X back on) | You're still subscribed to X | We'll keep sending X emails to **{address}**. |
   | Oops after Unsubscribe from all | Your email lists are back as they were | (the lists below show what's on) |
   | A row's Unsubscribe (X off) | You're unsubscribed from X | We won't send any more X emails to **{address}**. |
   | A row's Subscribe (X on) | You're subscribed to X | We'll send X emails to **{address}**. |

2. **"Oops, don't unsubscribe"** is shown only while the last confirmed action is the arrival unsubscribe or "Unsubscribe from all".
   - After the arrival unsubscribe, it sends `{ topic: X, subscribed: true }`.
   - After "Unsubscribe from all", it sends `{ choices: <that request's previous> }`. If that request's first attempt went unconfirmed, it sends the page's last confirmed choices from before the click instead (Settled Decisions, Q10).
   - Any other action hides it, because each row's own button is then the way back.
3. **"Unsubscribe from all"** is a full-width primary button, larger than everything else.
   - Under it: *"Stops every email list below. You'll still get emails about your account, like password resets."*
   - It sends `{ choices: { every topic: false } }`.
   - It is shown while any list is on. When every list is already off there is nothing for it to do. The heading then says which action got there, and the pills all read Unsubscribed.
4. **The lists.** A heading *"Your email lists"*, then the line *"Below are all the different email lists you can subscribe to. Each button works straight away — there's nothing to save."* Then one row per list:
   - the name, and one line on what it is and how often:
     - Fact of the Day: "One fact a day, made about you."
     - Product news: "Occasional news about Overhype.me — none sent yet."
   - a pill reading **Subscribed** or **Unsubscribed**: text, with colour only as a second signal;
   - one button reading **Unsubscribe** or **Subscribe**, with an accessible name that includes the list.

**Requests:**
- While any request is in flight, every action button is disabled, and a quiet "Saving…" shows in the status line. So two clicks cannot interleave.
- **On failure (an error, or no answer):**
  - nothing is re-rendered as changed: the page stays at the last *confirmed* answer, which may be behind the server if a write committed and its answer was lost;
  - the status line says *"We couldn't confirm that change. Try again."*;
  - a Try again button there repeats the exact request body.
  - A retry keeps the action's identity: a retried "Unsubscribe from all" stays an "Unsubscribe from all", and its undo fallback snapshot is the one taken before the first attempt, never re-taken.
  - Every request is an explicit assignment, not a toggle, so repeating one after a lost response cannot reverse the visitor's choice.
- The arrival request's failure keeps today's "That didn't work" state with Try again.
- An `invalid_link` answer at any point shows the invalid state, which carries no address.

**The `working`, `invalid` and `failed` states keep their current copy.**

## Admin/User UX Impact

Covered above. There is no admin surface.

**Mobile:** the page is single-column at 30rem max, the bulk button is full width, and each row's pill and button wrap under the name below about 22rem.

**Focus:**
- After a row action, focus stays on that row's button, whose label has changed.
- When the activated control disappears — "Unsubscribe from all" once every list is off, or Oops after use — focus moves to the result heading, which is focusable (`tabindex="-1"`).
- The status region announces the result.

## Security, Permissions, and Validation

**Same route, same gates.** It stays outside sessions, CSRF and the read-only gate, as today.

**Validation of the new shape is strict and happens before the transaction:**
- a plain object;
- one to `EMAIL_LIST_TOPICS.length` keys;
- every key `isListTopic`;
- every value boolean;
- not combined with `topic`/`subscribed`.

**What the token now reveals:** the member's current address, a deliberate change (Settled Decisions).
- It is shown only for a token that resolves under the lock, so a retired or replaced token reveals nothing.
- The response stays `cache-control: no-store`, and the page keeps `referrer: no-referrer` and the token in the fragment.
- The address is not logged.

## Testing Plan

**API suite (`artifacts/api-server/src/__tests__/phase12.emailChoices.test.ts`, real database).** Each test is named for the invariant it proves:

- **The bulk form answers `previous` as the state it replaced, under lock.**
  - A choice changed by another writer before the request shows in `previous`.
  - With a competing choice update held open while the bulk request starts, then committed, the bulk request waits. Its `previous` and its writes both reflect the committed update.
- **The bulk form sets exactly the named topics in one request.** Every topic off, one topic on, and a restore snapshot each land exactly. Each real change writes one `unsubscribe_link` history row; a topic already at its value writes none.
- **The bulk form is all-or-none.** A failure forced on the second topic's write leaves the first unchanged, with no history.
- **The bulk form holds the token rule.** With the member's row locked by an address change in another transaction, the bulk request waits; once the change commits, it answers `invalid_link` and changes nothing. This mirrors the existing single-topic lock test.
- **Malformed bulk bodies are refused before any work** (400): an empty object, an unknown topic, a non-boolean, a mixed shape.
- **Every successful answer carries the member's current address. No failure answer carries one:** not an unknown token, a retired token, an invite token, or a 400.
- The existing read, single-topic, repeat and one-click tests keep passing unchanged.

**Browser suite (`artifacts/overhype-me/e2e/emailUnsubscribe.spec.ts`, against the blocked-visitor stand-in, which gains the bulk shape and `address`):**

- **Arrival.**
  - The heading names the list.
  - The address is shown.
  - The list's pill reads Unsubscribed, with a Subscribe button; the other list reads Subscribed, with an Unsubscribe button.
  - "Oops, don't unsubscribe" turns it back on, and the heading changes.
- **Unsubscribe from all**, in one click:
  - exactly one request, carrying every topic false;
  - every pill reads Unsubscribed;
  - the heading reads "You have been unsubscribed from all mailing lists";
  - no dialog appears.
- **Its Oops restores exactly the server's pre-click choices.** The case: arrival turned Fact of the Day off, then all, then Oops. Only Product news comes back on.
  - A variant where the stand-in's choices change behind the page before the click shows that Oops restores the server's `previous`, not the page's stale view.
- **A lost response is never shown as success, and recovery is exact.** The stand-in applies the bulk assignment and then aborts the response. The page shows "We couldn't confirm that change" with the lists unchanged. Try again sends the identical body, and the page then renders all-off. Oops restores the pre-first-attempt snapshot.
- **The page always agrees with the last answer.** After any row action following arrival, the heading matches that action. There is no stale "You're unsubscribed" for a list that is on.
- **A failed bulk request (500 before any change) shows no success.** Pills stay as before, Try again repeats the same body, and on success the page renders.
- **Keyboard focus.** After a row action, focus stays on that row's button. After "Unsubscribe from all" or Oops, focus is on the result heading.
- **What stays the same:** the scripts-off fetch makes no request; the invalid link shows no address and no sign-in prompt; no cookie is sent; nothing outside the excepted paths loads.

**Runners:**
- `pnpm --filter @workspace/api-server test` (the API suite against the local test database).
- `pnpm --filter @workspace/overhype-me run e2e:surfaces` (the browser lane).
- CI's Build, Test, Frontend Test and E2E Smoke.

**UAT (judgement only):** T3 resumes on #1445 after merge. David judges whether the page is friendly and clear, clicking through: arrival, Oops, Unsubscribe from all, its Oops, and each row's button.

## Implementation Steps

1. `resolveMemberListToken` returns `{ userId, email }`.
2. In the route:
   - validate the bulk shape;
   - apply it in topic order in the existing transaction;
   - add `address` to the success answer.
3. API tests for each invariant above.
4. Rewrite the page's `done` section and script as designed. Keep the other three states and the standalone constraints.
5. Extend the stand-in and the browser spec.
6. Docs:
   - The parent plan's *Unsubscribing without signing in* gets the credential sentence above and a line for the bulk form and the page's shape.
   - `decisions.md` records David's 2026-12-02 decisions: the address, Q9 and Q10.

## Risks and Mitigations

- **The address on screen.** Covered under Settled Decisions; it is David's choice, and it is shown only under a token that resolves under the lock.
- **A link scanner that runs scripts would unsubscribe on arrival.** This is unchanged from increment 1, which the parent plan settled. It is mitigated by the prominent "Oops" and recorded there, not reopened here.

## Questions for David

None open. Answered on 2026-12-02:
- **Q11:** the residual limit on bulk undo after a lost answer (Settled Decisions, Q10) is accepted: answer 1.
- **Q9:** Profile → Email stays as it is.
- **Q10:** Oops after "Unsubscribe from all" restores the snapshot of what was on before that click.

## Definition of Done

- Each Product Intent item can be exercised on the dev app's `/unsubscribe` page with a real token.
- The Testing Plan's invariants pass in both suites, and CI is green.
- The parent plan and `decisions.md` say what this plan settled.
- T3 on #1445 is ready to resume.
