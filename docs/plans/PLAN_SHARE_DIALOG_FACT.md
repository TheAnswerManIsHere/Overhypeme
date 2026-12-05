# Plan — The share dialog shows the fact being shared (Issue #1526)

## Summary for David

1. **Problem.** The share dialog asks who you're sharing with and offers the
   link, but never shows which fact goes out, so it reads like sharing the site.
   Worse, the text that goes out with a shared post carries the raw template —
   `"{NAME} can divide by zero."` — instead of the fact.
2. **What you get.** The fact sits in the dialog on both steps, written for the
   person you're sharing with. On the first step it changes as you type their
   name or pick pronouns ("Your friend can divide by zero." until you type, then
   "Raena can divide by zero."); on the second it shows the final version. The
   text that goes out on X, WhatsApp, Telegram and your phone's share sheet
   carries that same sentence. A long fact shows in full and the dialog scrolls.
3. **What it leaves out.** The meme share dialog, the share buttons and link,
   and how Facebook or LinkedIn preview the link (they take only the link).
4. **Questions for David.** None — Q1–Q3 were answered (both steps; personalise
   the share text; show long facts in full).
5. **How you'll check it.** On phone and desktop, open Share and judge whether
   the fact's placement, highlighting and readability make it clear what you're
   sending. Automated checks cover the live personalisation, the matching
   outgoing text, both ways in, reopening, the link still pointing at the fact,
   and scrolling through a long fact.
6. **Costs and risks that are yours.** None. Nothing paid, nothing irreversible.
   One existing behaviour is carried, not changed: with they/them, a verb after
   a name reads plural ("When Sam do pushups") — the cards already do this.

---

## Problem

`ShareModal` (the fact share dialog) never displays the fact it shares. Its
caller-built social copy, `factShareText(fact.text)`, wraps the **stored
template** — `fact.text` is the tokenized template (`{NAME}`, `{SUBJ}`,
`{does|do}`; see `api-server/src/data/seed-facts.ts`) — so every native share,
X, WhatsApp and Telegram post today carries raw tokens.

## Direction

Serves Launch Phase 17 — UX polish pass (#1566), which #1526 blocks. This
increment makes a fact share read as *this fact, about this person*.

## Product Intent

1. The fact share dialog, from both openers (a fact card's Share; the fact page,
   including the email's `?share=1` arrival), shows the fact rendered with the
   recipient's name and pronouns.
2. Both steps show it (Q1: 1): step 1 as a live preview following the name and
   pronoun inputs, with a stand-in phrase before a name is typed; step 2 the final version.
3. The social share text carries the same rendered fact (Q2: 1).
4. A long fact shows in full; the dialog scrolls (Q3: 1).

## Must Not Change

- The pronoun guess stays in the browser; the recipient's name is never sent to
  a server or model to render or guess.
- The link (`/facts/<id>?displayName=…&pronouns=…` plus share marker), the
  share-intent record and the share counter (`ShareOptions`).
- PR #1630's phone position (top-anchored, keyboard-clear) and the existing
  scroll container.
- No new request, endpoint, schema or migration.
- The sender's own name never appears in the preview or the outgoing text.

## Settled Decisions

- Q1: 1, Q2: 1, Q3: 1 (David, 2026-12-05).
- Production-phase feature, full ceremony; not a display fix (renders data in a
  shared component).
- **Affected-surface oracle:** `git grep -n "<ShareModal"` → two call sites, both
  fact shares (`FactActionCluster.tsx:192`, `FactDetail.tsx:263`);
  `git grep -n factShareText` → those two plus its definition
  (`FactActionCluster.tsx:76`). The site-wide account-menu invite no longer exists.
  `MemeShareModal` is a different dialog.
- **The modal receives the template, not a rendered sentence** (Astra, scope
  exchange): a caller's rendered text would carry the *sender's* identity.
- **Stand-in phrase is "your friend"**, through the renderer's existing
  `nameIsFallback` option (capitalised at sentence start), matching the Someone
  Else convention in `AiPictureFlow`. The renderer's own empty-name fallback
  (`___`) is not used.
- **Pronouns in the preview are the dialog's current pronoun value** — the one
  the editor shows — so preview and editor never disagree. Before a name is
  typed that is the editor's existing default; the default is not changed here.
- Verb agreement after a name with they/them follows the renderer as today
  (pronoun plurality drives `{does|do}`); fixing that is renderer work, not this.
- Boundaries — **now:** both steps of `ShareModal` and the outgoing text; **next:**
  none; **never:** server- or AI-side rendering of the recipient's name. Out of
  scope: `MemeShareModal`, share platforms/link shape, OG/unfurl text.
- Coordination: PR #1648 (Report button) edits the same `<ShareModal>` element in
  `FactDetail.tsx`; this plan's edit there is one prop line plus one import line.
- Ceremony tier: product.

## Proposed Design

**Prop change.** `ShareModal` replaces `shareText?: string` with
`factTemplate?: string` (the stored template). Both callers pass `fact.text`.
`factShareText` moves out of `FactActionCluster` into a neutral helper beside
the modal (`components/share/factShareText.ts`), taking the already-rendered
sentence; importing it from `FactActionCluster` into the modal would create a
cycle (`FactActionCluster` imports `ShareModal`).

**One derived value.** Inside the modal, computed each render (no extra state):

```
const trimmed = recipientName.trim();
const renderedFact = factTemplate
  ? renderFact(factTemplate, trimmed || "your friend", recipientPronouns, { nameIsFallback: !trimmed })
  : null;
```

- Step 1 shows `renderedFact` under the description, above the name field, in
  the fact-card quote style, using `HighlightedFactText` (same segments
  renderer, name in brand colour) fed the same three inputs, so the visible
  text equals `renderedFact`.
- Step 2 shows it under "Personalised for …", above `ShareOptions`.
- Outgoing text: `factShareText(renderedFact)` on step 2 (where the name is always
  non-empty — Next is disabled otherwise), falling back to the existing generic
  sentence when no template was given. The native share `title` is unchanged.
- `ShareOptions` passes `text` to native share, X, WhatsApp and Telegram;
  Facebook and LinkedIn take only the URL — the completion claim is about the
  text this app supplies.

**Lifecycle.** Reset-on-open already clears name and pronouns, so a reopened
dialog previews the stand-in again; "← Change name / pronouns" returns to step 1
with the inputs and preview intact.

**Layout.** Full text, no clamp. The dialog's existing
`max-h`/`overflow-y-auto` and phone top-anchoring are untouched; the preview is
a block inside the scroll container, so a long fact scrolls with the inputs.

## Admin/User UX Impact

- Step 1: header, description, **fact preview**, name, pronouns, Cancel/Next.
- Step 2: header, "Personalised for …", **fact**, share options, back/Done.
- No loading, empty or error state is introduced: rendering is synchronous and
  local. With no template (no current caller), nothing is shown and the generic
  text is used.

## Testing Plan

Component tests (`pnpm --filter @workspace/overhype-me test`, extending
`ShareModal.factShare.test.tsx`), each an invariant:

- **The preview is the template rendered for the recipient, live**: before
  typing it reads the stand-in ("Your friend …"); after typing a name and after
  changing pronouns (preset and a full custom set) it equals
  `renderFact(template, name, pronouns)`; no `{` token survives.
- **The sender's identity never appears**: with a different visitor identity
  set, neither step nor the outgoing text contains it.
- **Outgoing text carries exactly the displayed fact**: the X/WhatsApp/Telegram
  URL and the native-share payload contain the step-2 sentence, and no raw token.
- **Back and reopen**: back keeps the inputs and preview; close and reopen shows
  the stand-in again.
- Existing assertions kept: personalised URL, share marker, intent record,
  counter, browser-only pronoun guess.
- Callers: a `FactActionCluster` test and the fact page's `?share=1` path prove
  each passes the template (the dialog shows the rendered fact).

E2E (`e2e/aiPictureFlow.spec.ts`, the "Send this to a friend" test): the dialog
shows the stand-in fact, then the named one, and a generated share link from
that dialog carries `/facts/<id>`, the recipient parameters and the share
marker (C1: no unit test catches a caller dropping `path`). One phone-viewport check with a
long fact: the full fact, name field and Next are reachable by scrolling.

UAT residue: David's look at the preview's placement and style on phone and desktop.

## Implementation Steps

1. Move `factShareText` to `components/share/factShareText.ts`; update its imports.
2. `ShareModal`: `factTemplate` prop, derived `renderedFact`, preview block on
   both steps, outgoing text from it.
3. Callers pass `factTemplate={fact.text}`; drop `shareText`.
4. Tests as above; e2e step; phone/desktop screenshots for the PR.

## Risks and Mitigations

- **Merge overlap with PR #1648** on the `<ShareModal>` element in
  `FactDetail.tsx` (C1): keep the edit narrow and coordinate so the fact path
  survives whichever lands first. #1648 at `a84b1c2` removes that element's
  `path` prop, which would make the email arrival share the homepage. The
  `?share=1` e2e journey inspects a generated share link and asserts the fact
  path, recipient parameters and share marker; if #1648 lands with the path
  removed, this PR restores it during integration.
- **Visible/outgoing divergence**: both derive from one `renderedFact`; a test
  asserts equality.

## Definition of Done

- Both openers show the recipient-rendered fact on both steps, live on step 1.
- No raw template token in any outgoing share text.
- Testing Plan green in `Frontend Test` and `E2E Smoke`; screenshots at phone and
  desktop width in the PR.
- The behaviour can be exercised in the product from a card and from Fact of the
  Day's email link.
