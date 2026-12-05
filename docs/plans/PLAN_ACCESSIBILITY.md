# Plan — Launch accessibility pass (Issue #1596)

## Summary for David

**Problem.** Nobody has looked at accessibility yet. Some controls can't be reached with the keyboard. Many screens hide where keyboard focus is. The main orange buttons put white text on orange, which is too faint to read reliably. Screen readers describe a meme only by its fact text, and an Overhype gets no description of the scene at all. Launch has no requirement covering any of this.

**What you get.**
- Every control on every page, admin included, can be used with the keyboard alone. Tab and Shift+Tab move through every form in the order you read it. Inside things like tabs and sliders the usual arrow keys work. You can always see where you are, and dialogs keep focus inside them and hand it back when they close.
- Every pull request is checked automatically on every listed page and state, including the meme and Overhype builders, for the problems a machine can detect. A new page cannot be added without joining that list. Separate keyboard tests protect each journey.
- On customer-facing pages: screen readers can name every button and field and describe every picture as it was made. A meme is described by its words as drawn and, where we know it, who it shows. An Overhype is described by the scene as it was drawn, even if the gag changes later. Render progress is announced as it happens.
- On customer-facing pages: text and controls are readable for contrast and still usable at 200% zoom and on a narrow phone. Animation stops for anyone who has asked their device for less motion; some screens already do this, and it extends to all.
- The emails we send, and the three standalone pages (unsubscribe, stop invites, unavailable), meet the same standard.
- A public accessibility statement page, with a way to report a barrier.
- A new launch readiness row: keyboard work done before Soft, everything else before Full (US).

**What it leaves out.** Formal certification, testing with disabled users, the stricter AAA level, and any "accessibility overlay" plug-in.

**Questions for David.**
- **Q4: The main orange buttons fail contrast. What changes?** 1. Dark text on the same orange: the orange stays exactly as it is, and the button reads 6.6:1 (the minimum is 4.5:1). 2. A darker orange with white text: this changes the brand colour across the site. **Recommendation: 1.** I'll show you both side by side before anything ships.
- **Q5: Some steps run on other companies' screens: the anti-bot check, Google and Apple sign-in, Stripe's payment page and Stripe's billing page.** 1. Keep the same bar for these steps. Rely on each company's own accessibility statement, check our side of each step (getting there, finishing, coming back), and bring you any real barrier we find, with the journey it blocks and a workaround. 2. Allow a standing exception: some customers might be unable to finish one of these steps. The statement page would say so, and the site would not be fully AA. **Recommendation: 1.**

**How you'll check it.** Each increment has a UAT, after the automated checks already pass. You judge whether it feels usable: a keyboard-only walk with no mouse through sign-up, making a meme and buying credits. For the screen-reader increment, you listen to the meme page, an Overhype page and the builder with your phone's or Mac's built-in screen reader.

**Costs and risks that are yours.** None paid. Screens still being rebuilt get their final keyboard sweep only after they merge, so increment 2 finishes after those rebuilds.

## Problem

Accessibility has never been addressed, and nothing about it is in the launch definition. Measured at `985fc85` by searching `artifacts/overhype-me/src`:
- 11 `<div onClick>` handlers in 9 files, which a keyboard cannot reach.
- 58 files apply `outline-none`, one of them with no replacement focus indicator (`ImageCard.tsx:552`, from Astra's scope assessment).
- Custom modal overlays (`fixed inset-0`) in 7 files outside `components/ui/`, which lack the shared dialog's focus trap and focus return.
- No focus handoff on route change (`App.tsx:272` handles scrolling only).
- No skip link. Reduced-motion handling exists in only 7 files (`git grep -lE "useReducedMotion|reducedMotion|reduced-motion"`: Home, WelcomeModal, Button, FactCard, DrawingProgress, the show animations and their test).
- The meme page's image alternative is the fact text (`MemePage.tsx:246`), not the caption as drawn.
- No automated accessibility scan anywhere in the test suites or CI.

Contrast, computed from `src/index.css` tokens with the WCAG relative-luminance formula:
- `--primary-foreground` white on `--primary` orange: **2.94:1**.
- White on `--destructive`: **3.78:1**.
- `--border` on `--background`: **1.48:1**.

## Direction

Get to Launch (#628, `docs/ai-context/launch-definition.md`). This plan adds accessibility as a launch requirement and makes it true. A readiness row is added by an amendment to `PLAN_GET_TO_LAUNCH.md`. Keyboard operability must be true before Soft. WCAG 2.2 AA on customer-facing surfaces must be true before Full (US).

## Product Intent

David, 2026-12-04: "I do want keyboard shortcuts to work everywhere. Specifically, tabbing should always move logically through any data input fields."

- **Q1: 1.** WCAG 2.2 level AA is the target.
- **Q2: 1.** Customer-facing surfaces meet WCAG 2.2 AA in full. That means every route a visitor or member can reach, the standalone public pages, and the emails we send. Admin and moderation screens must be fully keyboard-operable, with visible focus and a logical tab order. They are not held to the rest of the standard.
- **Q3: 2.** Before Soft: the automated guard plus the keyboard work. Before Full (US): the rest of AA on customer surfaces, plus a public accessibility statement.

## Must Not Change

- **The brand look.** It changes only where a token fails contrast, and every colour change is shown to David (Q4), never silently swapped.
- **Moderation keyboard review.** Its shortcuts (`moderation-workflow.md`, *Keyboard review*) keep working as documented.
- **The async-status rule** (`async-ui-status.md`). Visible status stays. Announcement is added to it and never replaces it.
- **Route-scroll exceptions.** The Profile sections and credit-pack arrivals keep their current scroll behaviour. Focus handoff respects the same exceptions.
- **Review and testing.** Codex review and the write-gate apply to every PR, and every increment that changes what users see gets a UAT.
- **No new external vendor.** `@axe-core/playwright` is an open-source dev dependency that runs in CI only, never in the shipped app.

## Settled Decisions

- **The three scope answers.** Standard, admin bar and staging are Q1: 1, Q2: 1 and Q3: 2, as above.
- **One automated scanner: axe-core through the existing Playwright suites.** No second framework. The scanner detects some failures and proves none absent, so it is one of three evidence kinds, never the definition of done. The other two are keyboard journeys and the per-criterion map (Proposed Design).
- **Coverage is a construct, not a list I remember.**
  - The guard's inventory covers every route declaration in `App.tsx`, including the expression-based creator route, the routes generated from `LEGAL_SLUGS` and the pathless not-found fallback, plus the `public/*.html` pages.
  - A coverage check fails when a declaration maps to no scan entry, and when it meets a declaration it cannot map.
  - A route that serves materially different surfaces has an entry per surface. `/facts/:id/:sub?` serves the fact, the meme builder and the Overhype builder (`FactDetail.tsx:71`), so it gets three.
  - Each entry names a representative URL and the account and data state it needs.
  - Each scan first asserts that its intended surface rendered, not a loading shell or an access gate, before it runs axe.
  - Inventory at `985fc85`: 54 literal paths, 24 of them under `/admin` (`git grep -oE 'path="[^"]+"' artifacts/overhype-me/src/App.tsx | sort -u | wc -l`, and the same with `/admin`), plus the creator pattern, the legal routes, the fallback and 3 standalone pages.
- **Existing findings live in a committed baseline that can only shrink.** Each entry is keyed by route, state, rule and element, and names the stage it must be gone by (Soft or Full (US)). The guard fails on any finding missing from the baseline. It also fails on any baseline entry that no longer occurs, so a fixed item must be deleted. Whole-rule disables and count comparisons are refused. At the Soft go/no-go no keyboard-related entry may remain; at Full (US), no entry at all. This is checked by the guard reading the entries' stage field against a stage setting the launch runbook flips. That makes it a construct, not a promise.
- **Admin screens are scanned for keyboard-relevant rules only.** They get keyboard journeys and are not held to the customer rule set (Q2: 1).
- **A text alternative describes the saved artifact, from what was recorded when it was drawn.** The viewer's identity, later profile edits and later gag edits never change it.
  - A meme's words come from the caption as drawn, which its provenance snapshot records (`provenance/meme.ts`, `memeSnapshot`: `caption`, `identity`, `imageSource`).
  - The picture's subject comes from the image's own subject data, never from the caption's name, because the builder lets the two differ (`createMemeRecord.ts:265`). Where the subject is unknown, the alternative names no one.
  - An Overhype's scene comes from the content version used to draw it, which the image attempt's content snapshot records (`imagePromptAttempts.ts:165`). It never comes from `publishedDescriptions`, which returns the gag's current text (`gags/descriptions.ts:110`).
  - A meme drawn on an Overhype background carries that background's scene, plus any bubble words the picture holds.
  - **The browser sees the alternative, not the record.** The server composes it and adds it to the meme and Overhype read responses; raw provenance never reaches the browser.
  - **Old or incomplete records** fall back, in order, to the saved rendered fact text and then a generic name of the artifact's kind. The guard's tests cover that fallback.
  - **A generic fallback is recovery behaviour, not evidence that an informative image meets AA.** Increment 3's trace establishes whether launch content has adequate alternatives. Any remaining shortfall keeps the relevant criterion outstanding, and accepting it is David's decision. The fresh production database before Seed (`PLAN_GET_TO_LAUNCH.md:425`) limits how many old records reach launch.
  - Decorative images get `alt=""`. A selection thumbnail is named for what choosing it does.
  - No new AI step and no new authoring. Whether any storage must be added is settled by increment 3's first step (Proposed Design). A product choice arising there would come to David under a new question ID before that increment builds.
- **The photo crop editor gains a non-dragging pointer alternative** (WCAG 2.5.7): nudge and zoom buttons that serve keyboard and pointer alike. The editor is not replaced.
- **External steps:** Turnstile, Google and Apple sign-in (`Login.tsx:271`), Stripe Checkout and the Stripe billing portal (`routes/stripe.ts:677`). Q5 is David's.
  - Under the recommendation, the agreed bar is unchanged. Evidence is each vendor's current statement (Cloudflare states Turnstile meets WCAG 2.2 AA) plus checks of our integration: reaching the step by keyboard, finishing it and returning.
  - A demonstrated barrier comes to David with its journey and a workaround.
  - Naming a step on the statement page never counts as conformance.
- **Never: an overlay widget.**
- **Next:** certification or a VPAT, testing with assistive-technology users, AAA.
- **Tier:** `product`. This is feature mode with full ceremony, and not a sensitive subsystem.

## Proposed Design

**Sequencing with the rebuilds.** Member screens are still changing (Phases 6, 9, 10 and 13, #1549 and #1521), and Phase 17 (#1566) waits for them. This plan does not wait. Increment 1 is screen-independent and lands now, so every screen that merges afterwards is held to the guard from day one. Increment 2 fixes stable screens immediately and runs its final sweep once Phase 17's walk-through trigger (Q15: 2 on #1566) is met. Increments 3 and 4 follow, and need not finish before Seed.

**Increment 1 — Guard and shared foundation (now).**
- **The guard.**
  - A Playwright spec scans every inventory entry with axe. Customer entries use the WCAG 2.0, 2.1 and 2.2 A/AA tags; admin entries use keyboard-relevant rules.
  - It scans signed-out and signed-in states, including first-visit states. The suite's default of starting with the analytics notice dismissed (`playwright.config.ts:19`) is overridden for those entries.
  - It also scans the meaningful open states of a page: menus, dialogs and validation errors.
  - The baseline and the coverage construct work as Settled Decisions describes.
  - It runs inside the existing required `E2E Smoke` job, through the filtered package scripts that job actually calls (`build.yml:813`, `package.json:19`). The same change makes those scripts select the moderation shortcut spec (`moderationKeyboard.spec.ts`), which they omit today. Acceptance is the job's own log showing both ran.
- **Shared fixes.**
  - One visible focus indicator, defined in the design tokens and applied by the shared primitives. Every `outline-none` that removes focus without a replacement is replaced.
  - A skip-to-content link.
  - Focus moves to the new page's main heading on route change. Where a route arrives at a section (Profile sections, credit-pack arrivals), focus lands in that section, so Tab continues from where the reader is. Focus is never taken while a dialog is open, and never lost while a lazily loaded page is still arriving.
  - Every custom modal overlay moves to the shared dialog primitive, or gains the same focus containment and focus return.
  - Every pointer-only action becomes a real button or link. Click-delegating containers stay, such as help content (`MemberHelpView.tsx:157`) and modal containers that stop propagation, and every backdrop dismissal has a keyboard equivalent (Escape).
  - Reduced-motion support is extended from the 7 files that have it to every animation.
- **Docs.**
  - Readiness row 12 in `launch-definition.md` and the amendment to `PLAN_GET_TO_LAUNCH.md`.
  - One line in the `overhype-design` skill: a new surface ships with its scan entry and, if it has a form, a keyboard journey.

**Increment 2 — Keyboard everywhere (before Soft).**
- **A keyboard journey for every form and multi-step flow, customer and admin.**
  - Tab and Shift+Tab move between components in reading order.
  - Inside each component the standard keys work (W3C's ARIA Authoring Practices): Enter and Space on buttons, arrows within tabs, sliders, menus and radio groups, and Escape to dismiss.
  - Focus is never hidden or lost to the page body.
  - Dialogs contain focus and return it.
  - A pointer-only control fails a journey. That is the negative case.
- **Moderation keyboard review keeps its own tests.**
- **What it fixes.** Anything those journeys expose: positive `tabIndex` is banned (0 today; the guard keeps it at 0), CSS reordering that splits visual order from tab order, and custom widgets.
- **External steps.** The five named in Settled Decisions are exercised to the boundary Q5 sets.

**Increment 3 — Screen readers (before Full (US)).**
- **Names and labels.** Every control and field gets an accessible name, and error messages are tied to their fields.
- **Text alternatives,** as Settled Decisions describes.
  - First step: a trace of four representative records — a photo meme, a meme on an AI background with bubbles, an Overhype whose gag later changed, and an old record missing snapshot data. It also confirms that a saved meme keeps its background's scene after the source Overhype is deleted. The trace settles whether any storage must be added; if so, that part takes migration ceremony.
- **Structure.** Landmarks and a heading outline on every customer page.
- **Live announcements.** Async status (renders, uploads, purchases) is announced through polite live regions while staying visible.
- **The crop editor** gets its non-dragging controls.

**Increment 4 — Visual, email and statement (before Full (US)).**
- **Contrast fixes** per Q4. They cover the destructive button, plus the input boundaries, which need 3:1 against their surroundings or a fill difference.
- **Layout.** Reflow at 320 CSS pixels and at 200% zoom, and target size of at least 24 px (2.5.8).
- **Emails and standalone pages.** Language, image alternatives, headings and meaningful link text, plus the three standalone pages.
- **The accessibility statement page,** linked from the footer, naming the standard, known limitations, the three external steps (Q5) and the support route for reporting a barrier.
- **The per-criterion map** (`docs/ai-context/accessibility.md`): each applicable WCAG 2.2 AA criterion → the surfaces it covers → its evidence (scan, journey, test or UAT step). It becomes the subsystem doc. The criterion count is fixed by W3C's list, so a criterion with no row is visible by inspection.

## Admin/User UX Impact

- **Visible.** The focus ring everywhere, the skip link (shown on focus only), the focus moving to the heading on navigation, the button text colour (Q4), the crop editor's nudge buttons, the statement page and its footer link.
- **Unchanged.** Admin screens look the same apart from the focus ring.
- **Reduced motion.** Under reduced motion the punch and slide animations are skipped.

## Testing Plan

- **The guard spec and the keyboard journeys** run in the required `E2E Smoke` job: `pnpm --filter @workspace/overhype-me exec playwright test`, per `docs/tests/TESTING.md`.
- **Tests for the text-alternative composer.**
  - The alternative is read from the saved snapshot. Changing the viewer, the creator's profile or the gag after drawing leaves it unchanged.
  - A caption name that differs from the picture's subject does not name the subject.
  - Old records take the fallback.
  - Adequacy beyond these properties is the screen-reader UAT's judgement.
- **Negative cases.**
  - A route declaration added to `App.tsx` with no scan entry fails the coverage check, as does a declaration the check cannot map.
  - A stale baseline entry fails the guard.
  - A pointer-only control fails a keyboard journey.
- **UAT, the judgement residue only.** David's keyboard-only walk (increment 2), the screen-reader listen (increment 3), and his eye on the contrast change (increment 4, Q4).

## Implementation Steps

1. Increment 1: the guard, its baseline and its coverage construct; the shared fixes; the readiness row and the launch plan amendment; the design-skill line.
2. Increment 2a: keyboard journeys and fixes on screens not being rebuilt.
3. Increment 2b: once #1566's trigger is met, journeys on the rebuilt screens; no keyboard entries left in the baseline.
4. Increment 3: names, alternatives, structure, live regions, crop controls.
5. Increment 4: contrast, reflow, targets, emails, standalone pages, statement, criterion map; the baseline empty.

## Risks and Mitigations

- **Rebuilds land after the scan and add findings.** The guard rejects them in their own PRs, so they never reach the baseline.
- **The scanner gives false confidence.** It is one of three evidence kinds, and the criterion map names which kind proves each criterion.
- **The guard slows CI.** It reuses the existing shards, and its scans run in the browser sessions the suites already open.

## Questions for David

- **Q4: Contrast on the main orange buttons.** 1. Dark text (`--background`, 6.55:1) on the unchanged orange. 2. A darker orange with white text. **Recommendation: 1**, because it keeps the brand colour exactly. A side-by-side goes to David before the PR merges.
- **Q5: Third-party steps** (Turnstile, Google and Apple sign-in, Stripe Checkout, the Stripe billing portal).
  - **1. Keep the agreed bar.** Use vendor evidence plus checks of our integration, and bring any demonstrated barrier to David with the journey and a workaround.
  - **2. A standing exception.** Customers could remain unable to finish an affected journey. The statement says so, and the site is not described as fully AA.
  - **Recommendation: 1.** Evidence exists for at least Turnstile, and option 2 changes the agreed outcome.

## Definition of Done

- The guard covers every router path and standalone page by construct, and runs in required CI.
- Before Soft: every keyboard journey passes and no keyboard-related baseline entry remains.
- Before Full (US): the baseline is empty, the criterion map has every applicable criterion with evidence, and the statement page is live.
- David's UATs are accepted.
- The intended behaviour can be exercised in the product.
