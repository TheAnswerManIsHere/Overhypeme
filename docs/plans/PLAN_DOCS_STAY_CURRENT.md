# Plan: everything that explains the app stays in sync with the app (#1933)

## Summary for David

1. **Problem.** Help, the admin manual, the legal pages and the agents' reference docs are written by hand, with nothing linking them to the code they describe. Any page a change misses goes stale unnoticed. Today the membership help leaves out **No ads** and the daily meme allowance. Help and the admin manual still send people to a **Trending Topics** box that no longer exists. The admin manual says you can sign up without an invite, which the app no longer allows.
2. **What you get.**
   - **Perks come from one list.** Help gets Legendary's perks directly from the list Pricing uses.
   - **Help stays tied to the app.** A pull request that breaks a checked name in help, or changes code linked to a help or legal explanation, cannot merge until the affected wording has been checked.
   - **Agent docs go on a list.** Changes linked to the agents' reference docs go onto a lasting list worked at the weekly pass.
   - **The weekly pass reads cold.** Every time you run `/maintenance`, a few pages are read separately against the app, looking for missing links and other drift. Each find is corrected and gains a stronger check. A check that needs separate engineering work stays on the report until it is delivered.
   - **Today's drift is fixed.** Help looks exactly as it does now.
3. **What it leaves out.** Hypium amounts stay on Pricing alone until the pricing work makes one price list the source, and strategy and roadmap documents are out of scope. Nothing can check that a sentence is true: the checks make sure someone looked when the app changed, and the weekly read looks for the rest. Agent docs can be stale until the next pass you run.
4. **Questions for David.** None.
5. **How you'll check it.** Read the corrected membership help and admin chapter 10 for how they read, and read the first weekly doc report for whether it's useful. That the perk lists match Pricing is checked automatically.
6. **Costs and risks that are yours.** None.

## Problem

Explanatory text is hand-written and carries no link to the code it describes. A change that omits a page leaves it wrong with green CI.

- **The perks.** PR #1884 changed `legendaryPerks.ts` and updated `making-memes.md` and `overhypes.md`. It did not update `hypium-and-membership.md` ("What does Legendary give me?") or chapter 10. Both omit **No ads** and the daily meme save allowance, and apply the watermark and privacy perks to memes only.
- **Monthly-only Hypium.** `overhypes.md:36` and the membership passage say Legendary gives "Hypium every month", which is wrong for Annual. Pricing distinguishes "every month on Monthly" from "up front on Annual" (`Pricing.tsx:303–307`).
- **Astra's examples** (rounds 0 and 1):
  - **Trending Topics** is gone, but `home.md`, chapter 7, `public-site-and-sharing.md` and `glossary.md` still describe it.
  - Chapter 4 names the **Reading and taxonomy** tab, which `FactSheet.tsx` calls **Analysis and taxonomy**.
  - Chapter 10 still offers Legendary for Life. `glossary.md:1144–1149` still describes monthly-only Hypium and the older perk list; its lifetime entries, `glossary.md:1150–1151,1333–1336`, are accurate (Astra round 2).
  - `11-admin-console.md:308–309` says signup without an invite still works. `localAuth.ts:194` admits only through `admitBySeedInvite`, which refuses without a consumed invite (`seedInvites.ts:337–344`).
- **The names scan.** A strict scan of member help's 117 distinct bolded labels against the app's non-test source (2026-12-16) found 10 with no whole literal match. Some are composed in code and some are real drift.

## Direction

David, 2026-12-16: "propose a system that will ensure that all of this type of documentation stays up-to-date in the best way possible without me having to manually notice that something doesn't match", approved "for the whole system" on the proposal at https://github.com/TheAnswerManIsHere/Overhypeme/issues/1933#issuecomment-7778327032. This plan turns drift into something a pull request is refused for, or something a lasting worklist carries, rather than something a reader finds.

## Product Intent

Every explanatory statement in the four trees is held by one of four mechanisms. The trees are member help (`docs/manual/help/`, README included), admin help (`docs/manual/*.md`, README included), legal (`docs/legal/`), and the agent-facing subsystem docs and runbooks (`docs/ai-context/`, `docs/engineering/`).

1. **Derived.** A value or list the code already holds is written into the text from that source. It cannot drift.
2. **Anchored.** A name the text tells a reader to find is checked against the control that renders it on the screen the text names. A rename fails its PR.
3. **Covered.** Each section declares the code whose behaviour it describes. A PR changing that code must update the section or explicitly re-confirm it. This blocks merging for member help, admin help and legal. For agent-facing docs it is a lasting worklist for `/maintenance`.
4. **Audited.** At each `/maintenance`, a cold read of a rotating set of pages from all four trees, investigating their claims independently of what they declare. Every drift found is corrected and gains a mechanism 1–3 declaration. One that cannot gain it at once is tracked until it does.

Today's known drift is corrected.

Phases, each shippable alone:
- **Phase 1:** derived and anchored for member and admin help, plus the corrections.
- **Phase 2:** covered (blocking) for member help, admin help and legal.
- **Phase 3:** covered (worklist) for agent-facing docs, plus the audit.

## Must Not Change

- **The existing guards stay effective**, including over derived text:
  - generator guards: links and anchors, page and chapter sets, HelpTips, the member and Manual vocabularies, no executable content;
  - the currency-word check and the tuning-language check (`check-manual-tuning-language.mjs`);
  - `check-docs-accuracy.mjs` and the route-to-help maps' tests.
- **Pricing and every upsell** read `LEGENDARY_PERKS` and its siblings unchanged.
- **How help looks.** No change to existing bold, italics, links or other presentation, and no markdown outside the existing vocabularies.
- **Legal versioning.** `versions.lock.json` changes only when a legal page's expanded body changes. Confirming a legal section's coverage never changes it.

## Settled Decisions

- Pre-launch, help and legal text changes ship as editorial changes: no notice, no re-accept (David, 2026-11-28; `decisions.md`).
- `/maintenance` is a backstop, and the per-PR checks are primary (David, 2026-12-16).
- Product-intent documents are out of scope: `product-strategy.md`, brief, direction, roadmap, launch definition, `decisions.md`, plans, `docs/retired/`.
- Never reword prose automatically; never a check that judges whether a sentence is true.
- **Monthly versus annual Hypium is hand-written** (David, 2026-12-13): Monthly gives Hypium every month, Annual gives it up front. `LEGENDARY_CREDITS_PERK` ("Hypium every month") is **not** derived into help, because it is wrong for Annual. Changing it is outside this work: Pricing and upsells must not change. Hypium amounts are **next**, until the launch catalogue governs Pricing (a later increment of `PLAN_PHASE17_HYPIUM_PRICES.md`; #1930 landed the read-only comparison).
- **Blocking checks run in the always-on Build job**, beside `check:help-content` and `check:legal-content` (`.github/workflows/build.yml:299`, `:305`). `scripts/classify-ci-paths.mjs` treats `docs/**` as inert, so a docs-only PR skips the heavy suites.
- **Derived regions are checked in, readable markdown.** The text between `<!-- derived: <name> -->` and `<!-- /derived -->` in the source is written by a sync script and verified in check mode. The help generators keep reading plain markdown and stay read-only over `docs/`, so every existing guard applies to derived text.
- **No presentation change for anchoring.** Names on screen are distinguished from emphasis in the anchor manifest, never by reformatting (Astra C2; the oracle's "how help looks").
- **Coverage metadata lives outside the documents**, under `docs/doc-coverage/` (Astra S3). Legal bodies are hashed for versioning, and one rule covers all trees.
- **Explicit sources are the primary coverage mechanism; subsystem tags only supplement them.** The map is unadopted (`.agents/map/config.json`: `adopted: false`, `enabled: false`). In the last 30 app changes, 62 of 234 distinct files touched had no `@subsystem` tag (Astra round 1, C4). `stripe.ts`, `membershipSources.ts` and `membershipRefresh.ts` are among them.
- **The weekly consumer is this repo's `CLAUDE.md` overlay**, naming a repo-owned procedure.
  - **It runs at every `/maintenance` invocation**, independent of step 6a's Type 2 harvest. That harvest has been deferred to Seed since 2026-11-01 (`deferred-work.md:1141`) and keeps its own window from 2026-10-12. The doc-currency work shares the maintenance docs PR, and neither clears nor advances that window (Astra round 2, C4).
  - **The shared rules can't hold it.** The skill, `document` and `documentation-workflow.md` are KITT-synced (their `SYNCED FROM KITT` headers, checked 2026-12-16). A generic KITT consumer hook is **next**.
- **Affected-surface inventory.** Oracles run against this revision with the generators' own markdown parser (Astra round 1, C2):

  | Surface | Distinct bolds | Second-level headings |
  | --- | ---: | ---: |
  | Member pages (+README) | 117 | 93 |
  | Admin chapters | 262 | 61 |
  | Admin README | 65 | 9 |
  | Legal pages | — | 33 |

  Each document also has an introduction before its first heading. Agent-facing docs hold 1,042 second- and third-level headings. Names written outside bold, such as chapter 11's **Resume admin** and **Admin Panel**, are not mechanically findable. The initial classification reads for them, and afterwards the audit does. A number search of member help for restated values (2026-12-16) found only "1 Hy" per Overhype, which has no single exported constant, and the daily save limit inside the perk.
- **Now / next / never.** Now: Phases 1–3. Next: Hypium amounts derived; a KITT `maintenance` consumer hook; map adoption, so tags can carry more of the coverage. Never: automatic rewording; a truth-judging check.
- **Ceremony:** production phase; the standard review loop on each phase's PR.

## Source-of-Truth Analysis

- **Legendary's perks:** `LEGENDARY_PERKS` stays the one source. Help's derived regions read it.
- **Names on screen:** the rendering source stays the truth. `docs/doc-coverage/anchors.json` records where each name is rendered and what composes it, and nothing restates what it says.
- **Coverage:** `docs/doc-coverage/coverage.json` holds the hand-written declarations, and `coverage.lock.json` the tool-written fingerprints. They are new and the only record.
- **Rotation:** `docs/doc-coverage/audit-rotation.json` holds the audit's position, written by the maintenance PR.
- **Route-to-help maps:** `memberHelpMap.ts` and `helpMap.ts` stay the truth for which page answers which screen.

## Proposed Design

### Phase 1 — derived and anchored, member and admin help

**Derived regions.** `generate:doc-regions` (in `artifacts/overhype-me`, under `tsx`, importing the app's own modules) rewrites every region across `docs/manual/**`. A registry maps each region name to a function producing markdown in the member vocabulary, and to the places it must appear.

`legendary-perks` produces the five perks of `LEGENDARY_PERKS` as a list. It must appear in `hypium-and-membership.md` under "What does Legendary give me?" and in chapter 10 under "What it does". The hand-written monthly/annual sentence sits beside it.

`check:doc-regions` fails when:
- a region differs from what the generator would write;
- a region names an unknown source or has unbalanced markers;
- a required region is missing from its designated section, so deleting the markers while keeping the prose fails.

**Tuning language.** A derived line holding a generated value carries the line-level `<!-- tuning-ok -->` exception, written by the generator, never by hand. Without it, "Save up to 200 memes a day" trips the `batch-cap` rule: Astra ran it through `scanText`. Astra verified that the comment passes the scanner and is dropped from the rendered HTML. The Manual's authoring guidance gains one line distinguishing generated values, which carry the generator's exception, from hand-written tuning claims.

**Anchors.** `check:doc-anchors` reads `docs/doc-coverage/anchors.json`. Entries are per **instruction**, keyed by document, section and occurrence, never by wording alone: `facts.md` names **Top** and **Newest** once for comments (`FactComments.tsx`) and once for memes (`FactDetail.tsx`), and those are two entries for two controls. Every bold in member help, the admin chapters and both READMEs has an entry, and so does every plain-text name the initial classification found. Bolds are parsed with the generators' own markdown stack, so multiline bold counts. The Manual's `**Next:**` chapter footer, being generator-owned structure, is exempt by its exact form.

Each entry is one of:
- `name`: an instruction to find a control, giving:
  - `screen`: the route the text names, checked against the app router;
  - `render`: the source file holding the control's use on that screen;
  - `wording`: the control's wording as help gives it;
  - `channel`: the part of the control that supplies that wording to the reader: its visible text, placeholder or accessible name.
- `asserted`: a control whose connection to the wording static inspection cannot establish, such as an icon-only button. `home.md` names **×** for a button `ReturningStrip.tsx` renders as an `X` icon labelled "Dismiss". The entry names a focused rendered assertion tied to the instruction. The assertion must render the control **as part of the named screen** (its route's page or component tree), not the component in isolation. An isolated test of a component the screen no longer renders cannot satisfy it. The check verifies that the test exists, names the wording and renders through the screen's route component.
- `not-a-name`: emphasis, a term or structure, with a one-word reason.

**How a name is checked.** In the `render` file, the checker looks only at uses in the declared `channel`. For visible text that is a JSX element's children; for a placeholder or accessible name, the `placeholder`, `aria-label` or `title` attribute. It compares each use's **complete resolved wording**, normalised for case and whitespace, with `wording`. A match in another channel or elsewhere in the file cannot satisfy it. Where the file has a stable control identifier (`data-testid`), the entry names it and the use must be inside that element. Identifiers are resolved through imports and re-exports to their literal definitions, using the repository's own TypeScript compiler. So `Buy {HYPIUM}` resolves through `creditWord.ts` to `lib/api-zod/src/creditLedger.ts` and reads "Buy Hypium". A caller-supplied value is resolved at the call site the entry names as a further part. The number of matching uses is recorded, and a change fails. No React evaluation is attempted: an expression the checker cannot resolve statically fails with "use an `asserted` entry".

Reachability from `screen` to `render` follows successive static and dynamic imports. `FactDetail.tsx` reaches `OutOfCreditsOffer.tsx` only through a dynamic import of `AiPictureFlow`. It is supporting evidence that the file belongs to that screen, not the binding.

The check fails when:
- a bold or classified name has no entry, or an entry's instruction is gone from its document;
- `render` is missing, a test file, outside the app's shipped source, or unreachable from `screen`;
- the count of uses resolving to `wording` in the declared channel changes. These all fail, even though every earlier literal and constant still exists:
  - swapping `Buy {HYPIUM}` for `Buy {HYPIUM_PACK}`, or appending "packs";
  - changing the link's visible text to "Get more" while its `aria-label` keeps "Buy Hypium";
- an `asserted` entry's test is missing or no longer names the wording.

The error says which instruction broke, and to update help, or the entry after checking the screen.

**Corrections.** Every entry the check cannot satisfy is fixed in the help text, or the entry is corrected against the control that really renders it. This includes:
- the ten member labels;
- **Continue with Google/Apple**, anchored to `Login.tsx` for registration, not `EmailAddressCard.tsx`;
- **Trending Topics** in `home.md`, chapter 7, `public-site-and-sharing.md` and `glossary.md`;
- **See it drawn** in `facts.md:16`. `FactDetail.tsx:335–342` replaced that block with the hero picture, and `e2e/aiPictureFlow.spec.ts` asserts its absence; `FactExamples.tsx` still holds the wording and its isolated test still passes. Reachability fails it;
- chapter 4's tab name, with `taxonomy-and-enrichment.md` and `glossary.md`;
- Legendary for Life in chapter 10 (the glossary's lifetime entries are accurate and stay);
- monthly-only Hypium and the older perk list in `overhypes.md:36`, the membership passage and `glossary.md:1144–1149`.

### Phase 2 — covered sections, blocking

**Declarations.** `docs/doc-coverage/coverage.json` holds one entry per section of member help (README included), admin help (README included) and the four legal pages. A section is a second-level heading with everything under it. `_intro` is the text before a document's first heading. A section may be subdivided at third level where its parts describe unrelated behaviour.

Each entry is one of:
- `covers`: the behaviour-producing sources the section depends on, shared helpers included where their behaviour matters. Each source is one of:
  - a whole file;
  - `file#symbol`, a named top-level declaration;
  - `file#METHOD /literal/path`, an Express route registration, found with the route recognition `scripts/map.mjs` already implements and used without map adoption. #1915's two changed checkout handlers are unnamed inline route callbacks in `stripe.ts`, which no symbol selector can reach.
- `none`: a one-line reason the section makes no claim about code.

A missing or ambiguous selection fails visibly.

**Fingerprints.** `coverage.lock.json` records each section's source identities and their content hashes at last confirmation. A symbol or route is hashed over its own text as the compiler parses it; any other source over the whole file.

**`check:doc-coverage`** (blocking, in Build) fails when:
- a section has no entry, or an entry names a section that no longer exists;
- a declared source is missing or ambiguous;
- a section's fingerprint differs from its lock. It lists each such section by document and heading, with the sources that changed and the confirm command.

**`docs:confirm <doc#section>…`** re-fingerprints exactly the sections named. It accepts no wildcard and no "all". A refresh naming many sections shows in the diff beside the code change, where Codex reads it. Editing a section's text does not confirm it, and it requires a confirmation. The lock also records each section's text hash, so new prose under an existing heading cannot bring in a new behavioural claim without its sources being reconsidered. #1856's expansion of chapter 11's tuning section is the case.

**Legal.** Confirmation writes only under `docs/doc-coverage/`, so a legal confirmation leaves the legal bodies, their generated module and `versions.lock.json` byte-identical by construction.

**The initial mapping verifies what it confirms.** Choosing each section's sources means reading the code behind its claims. Every claim found false is corrected in the same PR: the invite-signup claim in chapter 11, and whatever else the reading finds. A first confirmation is never a blanket stamp.

**Granularity is measured.** The PR replays the last 30 merged PRs that touched app code and reports, for each, the sections it would have required confirming, sorted into three kinds:
- **missed relevant sections**, repaired by adding sources;
- **unrelated dependencies**, narrowed away by subdividing or tightening sources;
- **confirmations from a change inside a genuinely relevant source that leaves the text true**, kept. #1920 changed only styling inside `CreditsCard()`, which `your-profile.md` truthfully depends on.

Coverage is preserved wherever narrowing further would lose a meaningful dependency. The remaining burden is reported as median and maximum per PR. If relevant coverage cannot be kept at a burden comparable to editing the docs by hand, the PR says so and the design is revisited rather than coverage cut. #1915 must flag the sections describing checkout, mixed ones included, and no section that describes only cancellation or switching.

### Phase 3 — the worklist and the audit

**Agent-facing coverage.** Each subsystem doc in `docs/ai-context/` and each runbook in `docs/engineering/` is declared in the same `coverage.json`, under an agent tree.
- **Grain.** Per document by default, or per section where sections depend on unrelated sources.
- **Sources** are files, directories, symbols or routes as in Phase 2. An `@subsystem` tag may supplement them, and a tag resolving to no file is reported.
- **Exclusions.** The product-intent documents, process contracts and every `SYNCED FROM KITT` file are listed. The check verifies the list against the directories, so a new document must be declared or excluded.
- **Validation.** The initial declarations are checked against the same 30-change replay, untagged files included. Every agent doc whose subject a change touched must appear for it.

`check:doc-coverage` reports stale agent docs as a worklist and does not fail on them. The worklist is computed from current sources against the lock, so it survives omitted passes and includes changes that left no harvest comment. Confirming in the harvest PR clears an item.

**The weekly pass.** `docs/engineering/doc-currency.md` is repo-owned. The `CLAUDE.md` overlay requires it at **every** `/maintenance` invocation, including passes where step 6a's Type 2 harvest is deferred (it is, until Seed) or has no eligible features. It shares the maintenance docs PR and neither clears nor advances the harvest's separately recorded window.
1. **Work the worklist.** Re-read each stale document against its changed sources, correct it in the maintenance docs PR, and confirm it.
2. **Audit.** Read three documents cold, drawn in rotation across all four trees. Position is kept in `audit-rotation.json` and advanced by each completed pass, so an omitted week skips nothing. Each read investigates the page's claims against the app, independently of its declared sources, so it can find a missing dependency in a clean document. It is a bounded, stateless investigation, the work the contract already routes to a Sonnet subagent, given the page and its route-to-help screens. Findings are judged in the main loop.
3. **Convert each finding.** It gets a correction and a declaration that would now catch it: a derived region, an anchor entry or a coverage source. A finding needing a code or check change is opened as an issue labelled `doc-drift`, carried through the existing implementation process outside the docs PR. It stays open, and is listed in every later report, until its protection lands.

The maintenance report carries: worklist items worked, documents audited, drift found, declarations added, and open `doc-drift` issues.

## Admin/User UX Impact

- **Member help.** "What does Legendary give me?" lists all five perks as Pricing words them, beside a sentence on Monthly versus Annual Hypium. Corrected names, Trending Topics, and monthly-only Hypium in `overhypes.md` are fixed.
- **Admin help.** Chapter 10 lists the perks and stops offering Legendary for Life. Chapter 11's invite claim, chapter 4's tab name and chapter 7's Trending Topics are corrected.
- **Unchanged.** Presentation is unchanged everywhere, and no app screen changes.

## Testing Plan

- **Unit tests per check**, on fixtures, in `scripts/__tests__/` or the app's script tests (the shape of `check-currency-word.test.mjs`):
  - **Regions:** a hand-edited region fails, and a removed required region fails.
  - **Anchors:** these fail:
    - a rename on the declared render file while the words survive in another component or a test;
    - a changed caller-supplied part or constant part;
    - a rename of one of two occurrences in a file;
    - an undeclared bold;
    - a render file not reachable from its screen;
    - a stale entry.
  - **Coverage:** an edit inside a declared symbol or route fails and an edit outside it in the same file passes. A new heading with no entry fails. Confirm refuses a wildcard. A legal confirmation leaves `versions.lock.json` and the generated legal module byte-identical.
  - **Worklist:** an untagged checkout change produces an agent-doc item, the item survives a simulated omitted pass, and confirmation clears it.
  - **Anchors, round-2 cases:** these fail:
    - swapping `Buy {HYPIUM}` for another existing constant, or appending to it;
    - renaming either the comments or the memes **Top** control alone, which fails only that instruction;
    - an `asserted` entry whose test is removed, or which renders the component outside its screen;
    - a visible-text change that leaves the old wording in an `aria-label`;
    - an entry for a control its screen no longer renders (the **See it drawn** case).
  - **Section edits:** editing the text of a covered section without confirming it fails.
- **The first pass** is run with the Type 2 harvest still deferred, a stale untagged agent doc and a clean document in the rotation. It works the item, audits the clean document, advances the rotation and leaves the harvest's window untouched.
- **Automated perk check.** A test asserts the generated member and admin help content contains every `LEGENDARY_PERKS` entry and the Monthly/Annual distinction, and passes the tuning-language and currency checks. This settles mechanically what a UAT comparison would ask David to eyeball (`uat-doc-format.md`, *Lanes*).
- **Real trees.** Every check passes in Build on each phase's head, and Phase 2's replay report is in its PR body.
- **UAT, judgement only.** Phase 1: whether the corrected membership help and chapter 10 read naturally. Phase 3: whether the first doc report is useful.

## Implementation Steps

1. **Phase 1a:** derived regions, the generator-owned tuning exception, required regions; the perks regions; the monthly/annual and Legendary for Life corrections; the automated perk check.
2. **Phase 1b:** the anchor check and member-help anchors; member corrections.
3. **Phase 1c:** admin anchors (a classification of every admin bold and the plain-text names found); admin and agent-doc name corrections.
4. **Phase 2:** coverage declarations for member, admin and legal with verified claims; the lock, check and confirm; the replay report.
5. **Phase 3:** agent-doc declarations and exclusions; the worklist; `doc-currency.md`, `audit-rotation.json`, the `doc-drift` label and the overlay line; the first pass run.

Each is its own PR in the standard loop, with its checks wired into Build in that PR.

## Risks and Mitigations

- **Confirmation becomes a rubber stamp.** Mitigation: per-section explicit confirmation is visible in the diff, and the audit reads clean pages regardless.
- **Sources too broad.** Mitigation: route and symbol selectors, subdivision, and the measured replay.
- **Names outside bold.** Mitigation: the initial classification reads for them, and the audit converts each later find into an entry.
- **Screen reachability is approximate for shared components.** A component rendered on many screens is reachable from each. Mitigation: `screen` plus `parts` pins the wording source, and reachability rules out a file from an unrelated flow.
- **Agent-doc coverage without the map.** Mitigation: explicit sources, the replay validation, and the audit's rotation through agent docs.

## Questions for David

None. Presentation is unchanged, text corrections are editorial under the 2026-11-28 decision, and every other choice here is technical.

## Definition of Done

- All three phases merged. `check:doc-regions`, `check:doc-anchors` and `check:doc-coverage` run in Build and pass on `main`, and the Testing Plan's tests pass.
- Every bold and classified name in both helps has an anchor entry. Every section of member help, admin help and legal has a coverage entry, and every agent doc in scope is declared or excluded.
- The first weekly doc pass has run under `doc-currency.md`, and its report shows the worklist, the audit and open `doc-drift` issues.
