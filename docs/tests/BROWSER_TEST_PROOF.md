# Does each browser test work, and does it deserve to exist?

David, 2026-12-23 (Q4: 2): *"I want proof that every test works and deserves to
exist. If it doesn't work or doesn't provide real value, remove it. Optimize by
improving how tests work and making sure they add the value they're supposed
to. If they don't, either fix them or remove them."* Tracked on Issue #1971.

## What a test has to show

1. **It works.** The product behaviour it protects is broken on purpose, on the
   page a person would meet it, and the test fails for that reason. A fault that
   turns out not to touch what the person sees is redone, never counted.
2. **Nothing cheaper already shows it.** The unit tests run against the same
   fault. Where one fails for the same reason, the browser copy goes, unless it
   also proves something only a browser can.
3. **The break would matter.** Someone loses money, access, privacy or work, or
   cannot use or understand a screen; or it breaks the law or a standard David
   set (WCAG 2.2 AA for customers, keyboard use for admin). A test of a
   detail nobody would act on goes, working or not.

One failing answer means **fix, move to a cheaper test, merge into another test,
or remove**. Each result is a row below with the fault used.

## What this does not decide

- **Locked acceptance tests** are held to the same three questions, and the
  verdict is recorded here. Changing or removing one still needs both
  assessors' agreement to that exact change (`planning-contract.md`, section 9).
- **The server's 5,573 written tests and the frontend unit tests** follow the browser tests,
  by an automatic fault tool on a sample first: they took about 14% of a week of CI
  together, and faulting each by hand would take weeks.

## Order

Most expensive first: the three page sweeps; then the screens, surfaces and
account suites; then captures; then the acceptance suites.

## Results

### The page sweeps (2026-12-23): 184 tests became 80

`a11yGuard`, `a11yKeyboard` and `buttonLabels` each opened every page again.
They are one visit per page now, in `a11yGuard.spec.ts`. On one machine, the
three took 1,124 seconds of test time and the one takes 492. (The three were
timed with a fault in place, whose failures take a little longer.)

The fault was put on a control of each page itself, inside its window where one is open.

| Check | Fault | Before | After |
|---|---|---|---|
| axe scan | the control's name removed; on admin pages, a positive `tabindex` | noticed on 74 of 74 | 69 of 69 |
| keyboard walk | the control taken out of the Tab order | 72 of 72 | 69 of 69 |
| button labels | a button made too narrow for its label | silent on 10 pages with no button of their own | noticed on all 37 with a visible label |

What was wrong, and what was done:

- **The counter-notice entry opened the page that says the link names no
  removal**, so none of the three saw the form. It opens the form now, and found
  the Send button's words too faint (2.93:1): fixed.
- **The picture builder and Search were exempt from the keyboard walk**, waiting
  on work that has since moved. They are walked now. The builder's Me / Someone
  Else choice did not answer the arrow keys: fixed.
- **The walk did not see words that act on a click but show no hand cursor**
  (Invite's Create my account, made so on purpose). It does now.
- **Five entries repeated another's page**: `home` (as `top-facts`),
  `hall-of-fame`, `admin-comments`, `admin-reviews`, `admin-config`. Removed; one test
  proves the four old addresses still arrive.

Kept, by question 3: WCAG 2.2 AA for customers and keyboard use for admin are
standards David set, and no cheaper test caught the sampled faults in either.

### Found along the way, not yet settled

- `layoutStep.spec.ts`, 320 px with a public meme, stays green with the
  scroll it protects removed; its private twin does not.
- `adminQueueHealth.spec.ts` failed on nine branches in a month. It holds the list of queues.
