# Token Rendering and Grammar

> How a fact template personalizes correctly across pronoun sets. **The
> grammar/token contract lives in `lib/api-zod/src/templateGrammar.ts`** (shared
> with the frontend); **model + prompt policy is server-owned** in
> `artifacts/api-server/src/lib/factTokenizer.ts`; substitution happens in
> `artifacts/overhype-me/src/lib/render-fact.ts`. This separation is deliberate.

## Personalization tokens

The **closed set** an approved template may use (`ALLOWED_SIMPLE_TOKENS` in
`templateGrammar.ts`), each pronoun token having a lowercase base + a
capitalized sentence-start variant:

- `{NAME}`, `{NAME_POSSESSIVE}`
- `{SUBJ}`/`{Subj}`, `{OBJ}`/`{Obj}`, `{POSS}`/`{Poss}`, `{POSS_PRO}`/`{Poss_Pro}`,
  `{REFL}`/`{Refl}`
- Conjugation pairs matching `^[^|]+\|[^|]+$` — exactly two non-empty alternatives,
  e.g. `{laughs|laugh}`, `{doesn't|don't}`.

`validateTemplate()` rejects nested/unmatched braces and any token outside this
set. **Caveat:** the renderer *also* still substitutes some **legacy** tokens
(`{He}`, `{Him}`, `{His}`, `{Himself}`, `{He's}`/`{he's}`, …) for backward compat,
but those are NOT in the allowed set — new tokenization/validation must use the
closed set above.

## Pronoun sets

The renderer resolves a pronoun map from `KNOWN_MAPS` (he/she/they/ze/xe/ey/fae/it,
plus pipe-delimited custom and slash presets). **Plurality** is the branch that
flips verb conjugation: among the `KNOWN_MAPS` presets only they/them is plural,
**but plurality is not hardcoded to they/them** — a pipe-delimited custom pronoun
set carries its own plural flag (`parseCustom(...).plural`, the trailing `|p`/`|s`
field), and `resolveMap()` uses `custom.plural ? "plural" : "singular"`. So a custom
set can render plural too — don't assume only they/them conjugates plural.

## Verb conjugation pairs

A pair `{singular|plural}` renders its **left** branch for singular pronoun sets
(he/she) and its **right** branch for plural (they). Example: `{keeps|keep}` →
"He keeps" / "They keep". The renderer just picks a branch; it does no grammar
reasoning.

## Name tokens

`{NAME}` is the person; `{NAME_POSSESSIVE}` its possessive. Both the server
canonical renderer (`renderCanonical.ts`, via `possessive()`) and the
user-facing renderer (`render-fact.ts`, via `possessiveName()`) substitute
`{NAME_POSSESSIVE}` by **always appending `'s`** — including for names already
ending in `s` (`James` → `James's`) — so the rule is
unambiguous and viewer-independent (product decision). In the segmented
renderer (`renderFactSegments`) `{NAME}` and `{NAME_POSSESSIVE}` use **two
distinct placeholder sentinels** so each becomes the right text (name vs.
possessive), both still flagged `isName: true`. Asked with
`markSwapped`, it also returns each other swapped word as its own `isSwapped`
segment (Submit's preview; a contraction such as `{does|do}n't` whole), with the
text unchanged. The renderer also fixes
**indefinite-article agreement at render time** (`a {NAME}` → "an Alex")
because it depends on the viewer's actual name and can't be tokenized ahead of
time. Rare phonetic exceptions ("a Uma"/"an Hugo") are not special-cased.

## Tokenizer responsibilities

`factTokenizer.ts` turns **free English → a template**. It is server-owned policy:
model `gpt-5.4-mini` (low reasoning effort), code-owned allowlist
`{gpt-5.4-mini, gpt-5.5}` (deliberately NOT admin-editable). The LLM proposes the
template, then **deterministic post-processing is the correctness guarantee**
(`postProcessTokenizedTemplate`): `stripUnknownTokens` (hallucinated non-tokens
like `{When}`/`{The}` get their braces removed rather than 422-ing), then the
shared **`applyDeterministicGrammar`** sequence below.

Each rewrite pass returns its own scoped flag
(`nameCollapsed`/`contractionExpanded`/`conjugated`/`collapsed`) and the tokenize
route logs each one, so a silent prompt regression shows up in the logs. **The
deterministic net, not the model, guarantees grammar.** Don't move correctness
into the prompt.

### Shared core: fact submission AND admin Visual-Concept authoring (PR #206)

`tokenizePlainTextToTemplate()` is the **one** exported core both ingresses
call — extracted verbatim from what used to be `/ai/tokenize-fact`'s inline
logic. `/ai/tokenize-fact` (public, captcha-gated, fact submission) is now a
thin wrapper around it; the admin-only batch route `POST
/ai/tokenize-enrichment` (`requireAdmin`, no captcha, path/kind-validated
before any LLM call, bounded concurrency) calls the same core to auto-tokenize
a moderator's plain-English **Visual Strategy Override** fields on Save — see
[`visual-pipeline.md`](./visual-pipeline.md#visual-strategy-override-authoring-auto-tokenize-on-save)
for the authoring-side behavior. One core means the tokenizer prompt, the
deterministic net, and the grammar guarantee can never drift between the two
call sites.

For the admin route, `opts.purpose: "visual_strategy"` + `opts.subjectNames`
prepends a JSON-encoded (never raw-interpolated) hint to the user message —
*"The personalized subject may be referred to by these names: […]. Only
replace those names and their pronouns…"* — since VSO prose may also name
non-personalized secondary characters (a fact template never does). This is a
soft disambiguation hint, not a hard guarantee: a second *named* character can
still be left literal (mitigated by the authoring rule below, not enforced).

Two cost-skip predicates (`isAlreadyTokenizedNoPlainName`,
`hasNoLikelySubjectReference`) let the admin batch route run the deterministic
net only, skipping the LLM call, when nothing personalizable is left to find.
**Both mask every `{…}` brace span before matching** so a token like `{NAME}`
is never mistaken for a plain occurrence of a subject literally named "Name."
**Both must check every personalization signal, not just the most obvious
one** — see the "cost-skip heuristic" entry in
[`known-failure-patterns.md`](./known-failure-patterns.md) for the real bug
this produced (a plain-name check alone let a mixed, partially-tokenized field
with a leftover plain pronoun skip re-tokenization forever).

### The single deterministic sequence: `applyDeterministicGrammar`

`applyDeterministicGrammar(template)` (in `templateGrammar.ts`) is the one
canonical grammar-only cleanup, run in this exact order:

0. `repairGluedConjugationSuffixes` — `{adds|add}s` → `{adds|add}` (#1131).
   The tokenizer sometimes wraps a verb and leaves the word's ending glued
   after the pair, which renders "addss". Letters glued after a pair are dropped
   only when they repeat the end of its singular branch; any other glued shape
   is left, and `validateTemplate` refuses a pair followed directly by a letter,
   so it is never stored. The one join allowed is a negative contraction,
   `{does|do}n't` (doesn't / don't): it is valid, the repair leaves it, and the
   name collapse turns `{NAME} {does|do}n't` into `{NAME} doesn't`.
1. `collapseNameSubjectConjugationPairs` — `{NAME} {gives|give}` → `{NAME} gives`
   (a name is a singular literal for every pronoun set, so a pair after `{NAME}`
   is wrong by construction). Covers adjacent coordinated verbs AND a pair
   separated from `{NAME}` by an object when it sits directly after a
   coordinating conjunction (`{NAME} eats cake and {drinks|drink} soda` → `…
   and drinks soda`); the object-separated reach stops at any brace or
   clause-boundary punctuation (`. , ; : ? ! newline "`), so it can't cross a
   different subject token or into a new clause. It repeats until nothing
   changes, so every such pair after one `{NAME}` collapses in one call
   (`… and {drinks|drink} soda and {sleeps|sleep} late`, #1156). A pair with a letter joined
   directly after it is never collapsed here (#1131, PR #1145 round 1): it keeps
   its braces so `validateTemplate` refuses it, instead of becoming a non-word
   such as "addses" that nothing could catch.
2. `expandSubjectContractions` — `{Subj}'s`/`{SUBJ}'s` → `{Subj} {is|are}` (see
   "Retiring `They's`" below).
3. `autoConjugatePersonSubjectVerbs` — wraps pronoun-subject verbs into pairs.
   **Adjacency-only**: fires on the verb immediately after `{SUBJ}`/`{Subj}`
   (through skippable adverbs). It does NOT walk a coordination chain to wrap a
   later verb, because a regex can't tell a shared-subject verb from a new
   lowercase noun subject — `{Subj} runs and dogs bark` correctly becomes
   `{Subj} {runs|run} and dogs bark` (first verb wrapped, `dogs bark` left
   alone). Coordinated `{Subj}` verbs are the AI prompt's job (it has an example
   for them); the net doesn't retro-repair the tail.
4. `collapseIdenticalConjugationBranches` — `{can|can}` → `can`.
5. `normalizePronounTokenCase` — first `lowercaseMidSentencePronounTokens`
   (below: `The second time {Subj} did it` → `The second time {SUBJ} did it`,
   #1193), then `capitalizeSentenceInitialPronounTokens` — `{POSS} pin is…` → `{Poss} pin
   is…`: a lower-case pronoun token at the start of the template, or after
   `.`/`!`/`?` and whitespace (through an opening quote or bracket), takes its
   capitalized variant. The renderer prints a token's case as written, so
   without this a model that ignores the prompt's capitalization rule ships
   "his pin…" into every preview. Name tokens are untouched.

   **The lower-casing half** (`lowercaseMidSentencePronounTokens`, #1358;
   in the fact sequence since #1193): a capitalized pronoun token directly
   after a letter, a digit, `,`/`;`/`:` or another token's closing brace, and
   whitespace, takes its lower-case form (`What {is|are} {Subj} listening to?`
   → `What {is|are} {SUBJ} listening to?`). One after a quote, a bracket or a
   dash is left as written, since it may start a sentence. Its lead is a
   lookbehind, so a run of adjacent tokens (`Give {Obj} {Poss} hat.`) is
   lowered in one call. The image compiler (`compileDirect`'s
   `renderIdentityTokens`) also applies `normalizePronounTokenCase` before
   filling the tokens, without rewriting the stored text, so a gag stored
   before this rule or edited by hand is still drawn with the right case. A
   fact template stored before #1193 keeps its case until it is next written;
   the rule is not backfilled.

The tokenizer prompt also keeps a **possessive name as the name**: "David's
pin…" is `{NAME_POSSESSIVE} pin…`, never `{Poss} pin…`. A pronoun token is
used only where the input has a pronoun — the reported case had the model
replace the name with "his" outright, so the rendered fact named nobody.

`applyDeterministicGrammar` deliberately **excludes** `stripUnknownTokens` — that
is model-hallucination cleanup owned by the AI route; the other write routes
should validate-and-reject unknown tokens, not silently strip them.

### Every ingress runs the same sequence

Because `validateTemplate` accepts any well-formed pair position-independently,
an already-tokenized submission (`{Subj} keeps it`, `{Subj}'s fast`) could
otherwise validate and store unrepaired. So **every** ingress of new template
text runs the full `applyDeterministicGrammar` sequence, then validates, through one
of the two variants of the shared server helper in
`artifacts/api-server/src/lib/normalizeFactTemplateForStorage.ts`. Both return a
discriminated union on `valid`.

- **`normalizeFactTemplateForPendingReview(text)`** — normalize and validate, no
  fact-only metadata. Every route that writes new text to
  `pending_reviews.submittedText` uses it: `POST /facts/submit-review`
  (422 on invalid; the only way a fact enters since the bulk imports were
  removed, 2026-11-21).
- **`normalizeFactTemplateForStorage(text)`** — the same, plus, on success, the
  derived `facts` columns (`canonicalText`, `splitTokenIndex`, `hasPronouns`)
  computed from the FINAL normalized text. Its one route caller is
  `PATCH /admin/facts/:id`, which only compares a submitted wording with the
  stored one, since a fact's wording is locked once accepted
  (`moderation-workflow.md`, *The wording locks at triage*); the triage edit
  uses the pending-review variant; the legacy-fixture builder
  (`artifacts/api-server/src/testing/legacyFixture/placeholderFacts.ts`) also
  calls it and consumes all three derived columns.

After the grammar sequence both variants apply the **fact wording house
style** (next section), so what is saved, validated and derived from is the
tidied wording.

A pending review's metadata is derived when it becomes a staging fact:
`ensureStagingFact` (`artifacts/api-server/src/lib/moderationStaging.ts`) computes
the three columns itself from the already-normalized `submittedText`, without
the helper. Two paths re-enter moderation with text that is already stored and
use neither variant: `POST /admin/facts/:id/send-back-to-review`
(`sendBackToReview.ts`) and `POST /admin/facts/:id/resubmit-for-moderation`
(`resubmitForModeration.ts`) copy the fact's own text into
`pending_reviews.submittedText`, and because those reviews already point at a
staging fact, `ensureStagingFact` returns that fact untouched. Normalization
runs BEFORE dedupe/canonical/embedding so stored text and derived metadata
never drift.

The authoritative server-side `hasPronouns` detector for storage is
`hasFactPronounMarkersForStorage` (same module) — it must NOT treat `{NAME}` or
`{NAME_POSSESSIVE}` alone as pronoun-bearing. Do not import the frontend
`wordsChangeWithPronouns` from `render-fact.ts` (that one compares the
rendered words, so `{can|can}` counts as no change; the frontend asks it
whether a fact needs pronouns at all).

Stored rows created under the old contract were repaired by one-off backfill
scripts (name pairs, subject contractions, verb conjugation, identical branches,
re-tokenising). A fact's wording is now locked once accepted, and the database
refuses any change to it (`facts_text_is_locked`, migration 0141;
`moderation-workflow.md`, *The wording locks at triage*), so those scripts could
only fail and were removed (in git history before PR #960's follow-up). A future
repair to stored wording is its own migration that lifts the rule, on David's
say; the subject-contraction transform it would reuse stays, tested, in
`artifacts/api-server/src/lib/expandSubjectContractionBackfill.ts`.
The first such repair is migration 0165, the house style's one-time pass
(above).

### The fact wording house style: `applyHouseStyle`

Every fact starts with a capital and ends with terminal punctuation, applied by
the system and never asked of the submitter (plan
`docs/plans/PLAN_FACT_HOUSE_STYLE.md`; David, 2026-11-23 and 2026-11-24). One
pure, idempotent function in `lib/api-zod/src/templateGrammar.ts`, shared by
the server and the submit page:

- **Spacing:** ends trimmed, runs of whitespace collapsed to one space.
- **Start** (after any opening quote or bracket): a lower-case letter becomes
  its capital; a lower-case pronoun token takes its capitalized form
  (`{SUBJ}` → `{Subj}`); a conjugation pair has both branches capitalized
  (`{does|do}` → `{Does|Do}`); `{NAME}`, digits and symbols are left; a
  brand-style first word with a capital inside it (`iPhone`, `eBay`) is left
  as written (Q3); a letter whose capital is more than one character (`ß`) or
  does not lowercase back to it (`µ`) is left as written.
- **End:** whether a mark is already there is read behind every trailing
  closing quote and bracket, so `.` `!` `?` `…` there are kept, including one
  inside a final aside (`(Twice.)`, `(yes, really!)`); an emoji ending is left
  as written (Q4), though `©` `®` `™` are not emoji here and take a period;
  a trailing `,` `;` `:` becomes `.` (Q5); anything else gets
  a `.`, inside closing quotes (`said "no."`), after a bracket that closes a
  phrase (`zero (really).`), inside a bracket only when that bracket's own
  opener begins the fact (`("no.")`, `({NAME} wins (really).)`), and never
  inside a token. A closer with no opener is not a bracket (`:)` → `:).`). A final `'` is a closing quote only when an
  earlier opening single quote is unclosed; otherwise it is an apostrophe
  (`the Joneses'.`).
- **Nothing between** the first letter and the ending changes.

It is **separate from the grammar sequence on purpose**: grammar repair
rewrites verbs and contractions, while the house style may only touch a
capital, an ending and spacing. It runs on **fact wording only** — submission
and the triage edit (both normalizer variants), acceptance
(`ensureStagingFact`, so a wording saved by a release without it is still
locked in tidied), and the `POST /ai/tokenize-fact` response — never on gag
scenes, bubbles or other visual-strategy text that shares the tokenizer. The
submit page's preview renders `applyHouseStyle(template)` without rewriting the
advanced editor's text. It changes nothing the duplicate check compares
(`duplicateMatchText` ignores case and punctuation), the caption split or the
has-pronouns flag (`factHouseStyle.test.ts`).

**Its SQL twin** is `pg_temp.house_style` in migration 0165, the one-time pass
that brought every stored fact and pending submission to the rule.
`houseStyleParity.test.ts` holds the two equal over the rule's table, a
generated corpus, the emoji set over every code point and capitalization over
every Latin letter; letter case elsewhere comes from the database's locale
and can differ on a few letters of other scripts. A change to
`applyHouseStyle` after that pass changes nothing stored, and any fact it
would now tidy differently keeps its draft ideas only while the record below
still matches.

Draft gag-idea sets record the wording they were drafted for
(`factTextUsed` on the candidates blob); the freshness check hashes that
wording in place of the fact's while the fact's wording is exactly its house
style form (`factTextForFreshness`), so tidying a fact does not stale its
ideas.

## Retiring `They's`

`{Subj}'s`/`{SUBJ}'s` is valid template *syntax* (`{Subj}` is a valid token, `'s`
is plain text) but renders the never-valid **"They's"** for they/them. `'s` is
also ambiguous (is/has) — but NOT always: a small, fixed set of following words
can only ever mean "has" (`HAS_ONLY_FOLLOWING_WORDS` = `got`, `gotten`, `been`,
`had`), because "is got"/"is been"/"is had" are not grammatical English. The fix
is deterministic at ingress: `expandSubjectContractions` peeks at the word
immediately after the contraction and rewrites to `{Subj} {has|have}` when it's
one of those, otherwise to `{Subj} {is|are}` — genuinely ambiguous cases like
`'s done` ("is done" [finished] vs. "has done" [completed]) deliberately default
to the copula, since a valid-but-possibly-wrong-reading sentence beats a
guaranteed-ungrammatical one. This runs before validation/storage, so a stored
template should never contain the bare contraction. As defense-in-depth for
legacy/stale text, the renderer (`subjectContraction` in `render-fact.ts`, with
its own copy of the same word set — keep them in sync) renders `{Subj}'s`/
`{SUBJ}'s` and the legacy `{He's}`/`{he's}` tokens plurality- and has/is-safely:
singular sets keep the bare contraction (`He's` — valid English either way,
no lookup needed), plural sets expand to `They have` when the following word
signals "has", otherwise the copula (`They are`) — never a bare `'s`.
`tokenizeFact` (the non-AI path) and the `They's` backfill
(`expandSubjectContractionBackfill.ts`) apply the identical has/is check when
producing a stored pair; the AI prompt is instructed to make the same call
itself for `he's`/`she's`.

## Renderer responsibilities

`render-fact.ts` is pure **substitution** for a given viewer: resolve the pronoun
map, pick singular/plural branch by plurality, fix article agreement, substitute
all tokens (and legacy tokens). It never reasons about grammar and never sees the
tokenizer's logic. **Boundary:** tokenizer decides *which* verbs are wrapped and
*where* tokens go (structure); renderer decides *what* each token/branch becomes
(content).

## The core conjugation invariant

> **Only wrap a verb when the personalized PERSON is the grammatical subject AND
> the verb form changes across pronoun sets.**

Enforced by `autoConjugatePersonSubjectVerbs()` + `PERSON_SUBJECT_VERB_RE`, which
fires **only** immediately after `{SUBJ}`/`{Subj}` (through skippable adverbs) —
so it can never mis-pluralize a verb whose subject is a different noun. This is
the **adjacency-only** rule above: the net wraps the immediate verb even inside a
coordination (`{Subj} runs and dogs bark` → `{Subj} {runs|run} and dogs bark`)
but never walks into the coordinated tail, because "and `<word>`" can't be
distinguished from "and `<new subject>` `<verb>`" by regex. A verb whose subject
is `{NAME}` is NOT wrapped: the name renders as a singular literal for every
pronoun set, so those verbs stay plain singular text, and
`collapseNameSubjectConjugationPairs()` collapses any pair the model emits there
anyway (including one separated from `{NAME}` by an object — see the sequence
above). The two passes share one exported adverb pattern
(`SKIPPABLE_ADVERB_RE_SRC`) so their reach can't drift apart.
`thirdPersonToBase()` handles irregulars (is→are, has→have, does→do, goes→go, +
contractions), the sibilant `-sses` rule (passes→pass, misses→miss, kisses→kiss),
and has guards (`NOUN_STOPLIST`, `-ss/-us/-is`, uppercase-initial for proper
nouns).

## Known failure modes

- LLM leaves a person-subject verb unwrapped → would render "They keeps"; the net
  repairs it.
- LLM wraps a **non-person** subject's verb ("Sharks has…") → prevented by prompt
  rule + the narrow anchor.
- LLM wraps a verb whose subject is `{NAME}` (`{NAME} {gives|give}`) → would
  render "David give" for they/them; collapsed to the singular branch.
- LLM wraps a non-conjugating modal (`{can|can}`) → collapsed.
- LLM hallucinates non-token braces → stripped.
- Noun after `{NAME}` ending in `-s` (news, fitness, virus) → false-positive
  pluralization risk, handled by the stoplist/suffix/case guards.
- Sibilant 3rd-person verb after `{Subj}` (passes/misses/kisses) → the `-sses`
  rule yields the correct base (pass/miss/kiss), not `passe`/`misse`.
- Subject-pronoun `'s` (`{Subj}'s`) → would render "They's"; expanded to
  `{Subj} {is|are}` at ingress, rendered plurality-safe as a fallback.
- A skip-LLM heuristic checks only "is there a plain subject name left" and not
  "is there a plain subject pronoun left" → a mixed/partially-tokenized field
  (chip-inserted `{NAME}` but a bare "his"/"her"/"their" left over) reports
  "nothing left to do" and permanently skips the only pass that would fix the
  pronoun. See `isAlreadyTokenizedNoPlainName` above and
  [`known-failure-patterns.md`](./known-failure-patterns.md).

## Regression examples (must stay green)

| Input intent | Wrong | Right | Why |
| --- | --- | --- | --- |
| `{Subj} keeps …` for they/them | "They keeps" | **"They keep"** | person is subject, form changes → wrap `{keeps|keep}` |
| `Sharks have a {NAME} Week` | "Sharks has an Alex Week" | **"Sharks have a … Week"** | *Sharks* is the subject, not the person → leave plain |
| `{NAME} can …` | `{can|can}` | **`can`** | modal doesn't change form → collapse |
| `{NAME} gives …` | `{gives|give}` | **`gives`** | name is a singular literal for every pronoun set → collapse to singular |
| `a {NAME}` where NAME="Alex" | "a Alex" | **"an Alex"** | article agreement fixed at render time |
| `{NAME}'s …` possessive | (mis-wrap) | left plain | possessive of the name, not a verb |
| `{NAME_POSSESSIVE}` where NAME="James" | raw token / "James'" | **"James's"** | always append `'s`; renderer substitutes the token |
| `{Subj} passes` for they/them | "They pass**e**" / "They passes" | **"They pass"** | sibilant `-sses` → strip `es` |
| `{Subj}'s unstoppable` for they/them | "They's unstoppable" | **"They are unstoppable"** | expand contraction to `{is|are}` |
| `{Subj} eats cake and {drinks|drink} soda` (subj={NAME}) | "David drink soda" | **collapse to `drinks`** | object-separated `{NAME}` pair collapse |
| `{Subj} runs and dogs bark` | "They run and dog bark" | **"They run and dogs bark"** | adjacency-only: never wrap the coordinated tail's new subject |

**Prove the general invariant, not just the reported example** — a fix that only
patches the one bad sentence is a known failure pattern (see
[`known-failure-patterns.md`](./known-failure-patterns.md#one-example-bug-fixes)).

## Files to inspect before grammar/token work

- `lib/api-zod/src/templateGrammar.ts` — closed token set, `validateTemplate`,
  `autoConjugatePersonSubjectVerbs`, `collapseIdenticalConjugationBranches`,
  `collapseNameSubjectConjugationPairs`, `expandSubjectContractions`,
  `applyDeterministicGrammar` (single source of truth).
- `artifacts/api-server/src/lib/factTokenizer.ts` — model policy, system prompt,
  post-processing (`postProcessTokenizedTemplate` = strip + `applyDeterministicGrammar`),
  the shared `tokenizePlainTextToTemplate()` core, and the cost-skip predicates
  `isAlreadyTokenizedNoPlainName` / `hasNoLikelySubjectReference`.
- `artifacts/api-server/src/routes/ai.ts` — `/ai/tokenize-fact` (thin wrapper)
  and the admin-only batch route `/ai/tokenize-enrichment`.
- `artifacts/api-server/src/lib/normalizeFactTemplateForStorage.ts` — the shared
  normalize → validate → derive contract every write route uses, plus
  `hasFactPronounMarkersForStorage`.
- `artifacts/overhype-me/src/lib/render-fact.ts` (+ `@/lib/pronouns`) — the
  renderer, pronoun maps, article agreement, `{NAME_POSSESSIVE}` +
  subject-contraction fallback.
- `artifacts/api-server/src/lib/expandSubjectContractionBackfill.ts` — the
  `They's` repair transform, for a future migration (its script was removed
  with the wording lock).

## Testing expectations

- `artifacts/api-server/src/__tests__/factTokenizer.test.ts` — model policy,
  `stripUnknownTokens`, post-process flags (incl. `contractionExpanded`),
  `{can|can}` collapse, and the parity check
  (`postProcess(raw).template === applyDeterministicGrammar(stripUnknownTokens(raw))`).
- `artifacts/api-server/src/__tests__/autoConjugatePersonSubjectVerbs.test.ts` —
  positive wraps, irregulars, sibilant `-sses`, adverb-between, coordinated-tail
  boundary (`… and dogs bark` stays), the reported failures, and negatives
  (past tense, "Sharks have …", possessives, noun stoplist), plus idempotency.
- `artifacts/api-server/src/__tests__/templateGrammar.test.ts` — object-separated
  `{NAME}` collapse (positive + punctuation/token-boundary negatives),
  `expandSubjectContractions`, `applyDeterministicGrammar` ordering.
- `artifacts/api-server/src/__tests__/expandSubjectContractionBackfill.test.ts` —
  the pure backfill transform (both contraction forms, idempotency, validity).
- `artifacts/overhype-me/src/__tests__/renderFact.test.ts` — `{NAME_POSSESSIVE}`
  (incl. `James's`, blank, segments), and "never renders they's" across he/she/they
  + a custom plural set.
- Route tests (`routes.{facts,reviews,admin,import}.test.ts`) — already-tokenized
  input is repaired before storage; invalid templates are rejected/reported.

Any change to tokenizer/renderer must add cases that assert the **invariant** —
include `They keep`, `Sharks have`, name possessives, and the pronoun sets that
exercise the changed branch.
