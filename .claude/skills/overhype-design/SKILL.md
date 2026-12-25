---
name: overhype-design
description: Use when building, editing, or styling any frontend for overhype.me — React components, pages, fact cards, Overhype layouts, modals, navigation, or UI copy (admin pages included, for copy). Defines brand tokens (colors, typography, spacing), component patterns, and anti-patterns to avoid.
---

# overhype.me Design System

## Brand identity

overhype.me is a personalized "impossible facts" platform whose facts become Overhypes, captioned pictures. The aesthetic is **dark, cinematic, hyperbolic** — movie poster meets locker-room legend, not SaaS dashboard. Tagline: *"Where legends are made up."*

The visual language exists to support hyperbole. Type should feel oversized and confident. Layouts should feel composed, not utilitarian. Spacing should be generous. The interface should feel like it takes itself seriously enough to be funny.

## Design tokens

**Colors**
- `#ff6b35` — fire orange (primary accent, CTAs, key emphasis)
- `#111` — near-black (primary background)
- Pure `#000` is too flat; pure white text is too clinical — use `#f5f5f5` or similar off-white for body
- Reserve orange for moments that matter (CTAs, active states, key tokens). Overuse kills its punch.

**Typography**
- **Bebas Neue** — display only. Headlines, fact text, hero copy. All caps reads as movie-poster confidence. Tighten tracking at large sizes.
- **DM Sans** — body, UI labels, paragraph copy. Modern, comfortable, doesn't compete with Bebas.
- **JetBrains Mono** — metadata only. Timestamps, IDs, generation telemetry, debug info. Signals "system value, not editorial copy."

Never mix these roles. Body copy in Bebas reads as shouting; headlines in DM Sans read as a dashboard.

**Spacing**
- Lean generous. Mobile-first, but don't cram. A fact card should breathe — the fact is the point, not the chrome around it.

## LEGEND tier visual treatment

LEGEND is framed as **identity acquisition**, not feature unlock. Visual treatment should reflect that:
- Subtle, not gaudy. No gold gradients, no crowns, no sparkles.
- A small mark or badge near the user's name is more powerful than a colored border around their content.
- LEGEND-only affordances (e.g., private Overhypes) should feel earned, not stamped.

## Component patterns

**Fact cards** — the atomic unit. Hierarchy: personalized fact text (Bebas, large, dominant) → attribution / personalization context → engagement row (vote, comment icon, share). Tapping the comment icon expands the card in place to show top 2–3 comments + quick reply. The detail page remains canonical for full threads.

**Overhype grid** — visual-first. Image dominates; text overlay is the joke. Default sort is Wilson-score ranking; sort controls visible but secondary.

**Pronoun tokens in admin/edit views** — the five tokens (`{SUBJ}`, `{OBJ}`, `{POSS}`, `{POSS_PRO}`, `{REFL}`) and verb-conjugation pairs (`{singular|plural}`) should render as styled inline pills, not raw text. Three-pronoun preview is the confirmation pattern.

**Scrolling areas** — anything that scrolls inside a page is a `Scroller` (`src/components/ui/Scroller.tsx`), or a dialog with `scrolls`: it fades and shows an arrow wherever there is more. `scripts/check-scroll-areas.mjs` fails the build on one made with `overflow-*-auto`; to cut content off, use `overflow-hidden` or `overflow-x-clip`.

## Interaction guidelines

- Detect hover capability with `@media (hover: hover) and (pointer: fine)`, never viewport width. Touch devices should not get hover-only affordances.
- Captcha appears inline at the moment of action for unauthenticated users, not as a gate before they see content.
- Errors are short, direct, in-context. No generic "Something went wrong."
- **Err on the side of being too clear** (David, 2026-12-07, failing a UAT step on terse admin counts). Every number, status and label says what it counts and why it exists, in plain words a reader meeting the page cold understands: use the reader's words, never an internal nickname (on an admin page, that includes naming the outside service a number is about), spell out each state ("still needed", "waiting to be deleted", "could not be deleted yet") rather than shorthand like "1 in use", and add a sentence of explanation and a "when to worry" line where a reader would otherwise have to guess whether to act. Admin pages included; brevity never wins over being understood.
- **Every password field has an eye** on its right that shows the password as it is typed (David, 2026-12-22): use `<PasswordInput>` (`components/ui/PasswordInput.tsx`). `src/__tests__/passwordEye.guard.test.ts` fails a field without one.
- **A new surface ships with its accessibility scan entry** (`artifacts/overhype-me/e2e/a11y/inventory.ts`) and, if it has a form or a multi-step flow, a keyboard journey (`e2e/a11yJourneys.spec.ts`); the keyboard walk (`a11yKeyboard.spec.ts`) covers its entry by itself. The guard fails a route with no entry and any finding not already in its baseline, which only shrinks (Issue #1596). Keep the focus indicator (never `outline-none` without a replacement ring), build windows on the shared dialog or `FocusedDialog` (with `onEscape`), make every clickable thing a button or link and never take a usable control out of the Tab order, give a hand-built tab list or radio group `rovingKeys` and `rovingTabIndex` (`lib/rovingFocus.ts`), let a result that replaces a form take focus (`useFocusWhenLost`), give a button that swaps itself for an inline confirmation or form `useRevealFocus` (focus in, and back to the button on Cancel), and let animation follow `prefers-reduced-motion`.

- **Build every member surface as if it were already an installed phone app** (David, 2026-12-10: after launch the site becomes an app on the phone, where "multiple browser tabs doesn't translate well"). A member stays inside the product: a picture, a detail or a choice opens in a modal or a sheet over the page, closed by a large, easy-to-find X or Close, never in a new browser tab; a step that must leave (an outside payment page, a link out to another site) is the exception and says so. `decisions.md`, 2026-12-10.

- **A moment meant to delight comes in several versions that take turns** (David, 2026-12-23): at least three, aim for five, dealt with `dealShow` (`ai-picture/show/deal.ts`) so none repeats until all are seen. Give people time to take it in, and a large Close for the impatient. `decisions.md`, 2026-12-23.

## Anti-patterns to avoid

- **Generic AI-tech aesthetic**: gradient blobs, glassmorphism, "neural" iconography, purple-to-blue gradients. None of these fit the brand.
- **Bootstrap-y card stacks**: rounded white cards with subtle drop shadows on light gray. We're the inverse.
- **Emoji as decoration** (🔥, 💯, 👑 etc.): cheapens the joke. The joke is the fact text itself.
- **Sans-serif everywhere**: collapsing Bebas/DM Sans/JetBrains Mono into one face destroys the visual hierarchy that makes the UI feel composed.

## Reference files in this repo

Before designing a new component, study the existing ones:
- `tailwind.config.js` (or `.ts`) — authoritative source for tokens
- Existing fact card component — pattern to extend, not reinvent
- Existing Overhype grid — for image-first layout reference

**If a token, font, or pattern in this doc conflicts with the Tailwind config or an existing shipped component, the shipped code wins — update this doc rather than the code.**
