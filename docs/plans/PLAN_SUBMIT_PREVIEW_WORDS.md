# Submit's preview says plainly what we swapped and why (Issue #2190)

Acceptance lock: required

## Summary for David

**Problem.** Submit's Preview step shows your fact about a stranger and hardly says why. It even picked Raena, because you had typed David.

**What you get.**
- With one example, it is always David Franklin.
- The step says, in short plain words: we found the name you wrote, we swapped it as a test, and that's how your fact works for ANY name.
- **You wrote** sits above the swapped version, so the swap is easy to see.
- When other words are swapped too, it names one or two of them from their own fact, like "he" and "doesn't", and every swapped word is bold orange in all three examples.
- It ends with one question and what to do if the answer is no: press Edit.
- No name in the fact? It says so and tells them to add one. If only words like "he" were swapped, it shows those and says no name was found.

**What it leaves out.** The Write step's own words, the Advanced editor, and how facts are swapped or shown anywhere else.

**Questions for David.** Q1: are these the words? Recommendation: yes, as in the picture.

**Answered on my recommendation.**
- Somebody writes "David Franklin" themselves? They still see David Franklin, because you said always. The words and the orange still say what was tested.
- Does the no-name message stop them? No, they can still submit, as today. You said no extra step.
- When can't we show "You wrote"? When we can't be sure it's what made this preview: after a rewrite in the Advanced editor, or when a saved draft comes back. Then that box is left out.

**How you'll check it.** Preview two facts of your own on your phone, one with only a name and one with "he" or "she" in it, and see whether the step is obvious.

**Costs and risks that are yours.** None. Everything can be undone. It comes to you because the exact words are yours to judge.

## Problem

`PreviewExamples.tsx` picks the one example's name to differ from what the member typed (`exampleNameFor`), and explains the step in a line that does not say what was done or why. With three examples it speaks of grammar and pronouns, and only the name is coloured, so the other changed words are not shown.

## Direction

Launch Phase 17, the UX polish pass ([`PLAN_GET_TO_LAUNCH.md`](PLAN_GET_TO_LAUNCH.md) section 3): every user journey feels finished. This makes the Preview step of Submit explain itself.

## Product Intent

- PI-1 [increment 1]: When the preview shows one example, its person is David Franklin, whatever name the member typed, David included.
- PI-2 [increment 1]: For a fact with a name, the step says that we found the name they wrote, that we swapped it as a test (for David Franklin where there is one example), and that this is how the fact works for ANY name; and it shows the wording they sent beside the swapped version. That comparison is shown only when it is certain which wording produced the preview (see *Proposed Design*).
- PI-3 [increment 1]: When other words change with the person, the step says so in plain words, naming words that this fact really swaps, and every changed word, the name included, is marked in every example, by more than colour. A word that was not swapped is never marked, even when it is the same word as one that was.
- PI-4 [increment 1]: When no name was found, the step says so and points to Edit, and claims no name swap. If other words changed, it still says that and marks them.
- PI-5 [increment 1]: The step's main text (heading, explanation, labels, closing question) never says "token", "template", "placeholder", "grammar" or "pronoun".

## Must Not Change

- MNC-1 [increment 1]: A fact whose words change with the pronouns, verbs included, shows three people.
- MNC-2 [increment 1]: The similar-fact messages, and the refusal of identical wording, appear on Preview as today.
- MNC-3 [increment 1]: The Advanced editor opens, keeps what is typed, and an edit there updates the examples in the house style.
- MNC-4 [increment 1]: Preview then Submit is still the whole path: no added step, question to answer or block, a fact with no name included.
- MNC-5 [increment 1]: Fact text on every other screen reads the same and marks only the name, as today.
- MNC-6 [increment 1]: The wording sent for conversion is what the member typed, and the wording submitted is the converted fact, or their Advanced edit of it. The example names are never submitted.

## Settled Decisions

- **Scope** is David's, 2026-12-23, on Issue #2190. "It should use David Franklin", always; three people stay.
- **The words** are below, in *Admin/User UX Impact*. David judges them with the plan. The locked tests hold the facts the step must state and the words it must not use, never whole sentences, so a later wording change does not need the lock opened.
- **"You wrote" is shown, unmarked.** The server returns the converted fact, not where the name was, so marking the original would be a guess.
- **What the step says is read off the wording being previewed**, not what the server returned, so a restored draft and an Advanced edit are described truthfully. The words it quotes come from the same place: up to two of the fact's own swapped words, as David Franklin's example shows them.
- **No reassurance line.** "You're good" could stand beside the refusal of identical wording, so the closing question says only what to do if the answer is no.
- **Which words are marked comes from the substitution itself**, never from matching words in the finished sentence. One render path stays: the existing segment renderer in `render-fact.ts` gains the information, and its other callers' output is unchanged. `factTextHighlighting.guard.test.ts` already forbids the alternative.
- **A pair with the same word on both sides** (`{can|can}`) is not a change and is not marked, matching `wordsChangeWithPronouns`.
- **The affected surface**, from `git grep -ln "submit-preview\|right name was swapped\|three examples below\|adjusts grammar"`: the component, its unit test, `submitDuplicate.spec.ts`, `submitHouseStyle.spec.ts`, `docs/manual/help/submitting-facts.md` and its generated bundle; plus `docs/manual/2-content-lifecycle.md` and `analyticsOutbound.spec.ts`, which waits for today's heading.
- **Now:** the Preview step. **Next:** Issue #2189 (its own plan); the Write step's line "Our AI will convert it into a universal template", noted on the issue. **Never here:** the server, the tokenizer.
- **Tier:** production phase, product. The renderer is named for bugfix routing only, and its change is additive.

## Proposed Design

The preview has four cases, decided from the wording on show by two facts: does it contain the name (possessive included), and do its words change with the person (`wordsChangeWithPronouns`)?

| Name | Words change | Examples | Says |
|---|---|---|---|
| yes | no | David Franklin | the name test |
| yes | yes | three people | the name test and the changed words |
| no | yes | three people | the changed words; no name found |
| no | no | the fact once, with no person | no name found |

The last case keeps showing the tidied wording, so the house style and an Advanced edit stay visible. It omits "You wrote", which would repeat the same sentence. "You wrote" is the wording as it was sent for this conversion, captured when the conversion starts, because the writing box stays editable while it runs. It is omitted whenever that link is not certain: a preview restored from a draft, and one the Advanced editor has since changed. Draft saving itself is not changed (Issue #1566's walk item W17 owns it).

The page renders one text for a fact whichever way it is drawn: with marks or without, the sentence is character for character what `renderFact` returns.

## Admin/User UX Impact

The Preview step only. The exact words (bold as shown; changed words are bold orange):

**Only a name**
> **Did we find the right name?**
> We found the name you wrote. As a test, we swapped it for **David Franklin**.
> That's how your fact will work for ANY name.
> YOU WROTE — "Alex counted to infinity. Twice."
> WE SWAPPED THE NAME — "**David Franklin** counted to infinity. Twice."
> Is **David Franklin** in the right spot? If not, press **Edit**.

**A name and other words**
> **Did we swap the right words?**
> We found the name you wrote. As a test, we swapped it for three test names.
> We also swapped words like "he" and "doesn't" to fit each person. *(the fact's own words; with one, "the word "his"")*
> That's how your fact will work for ANY name.
> YOU WROTE — …
> WE SWAPPED THE ORANGE WORDS — three examples, each with its pronouns and name above it, as today
> Do all three sound right? If not, press **Edit**.

**No name, nothing else to change**
> **We didn't find a name**
> So we can't swap in anybody else's. Press **Edit** and put somebody's name in your fact.
> YOUR FACT — …

**No name, but other words changed**
> **Did we swap the right words?**
> As a test, we swapped the word "he" to fit three different people.
> We didn't find a name. If you wrote one, press **Edit** and check it.
> then as in the second case

Changed words are exposed as marked text, not colour alone. The help tip and help page passage "What does Preview check?" say the same thing in the same terms, and the generated help bundle is rebuilt.

## Testing Plan

- **Acceptance** (`e2e/acceptance/submitPreviewWords.spec.ts`, acceptance job): drives Submit with a stubbed conversion, duplicate check and hashtag answer. Covers the four cases, David typed as the name, a possessive name, a fact whose only change is a verb, an unrelated literal "he" beside a swapped one, an Advanced edit moving from one case to another, typing on while a slow conversion runs, and submitting (stubbed) a fact with a name and one without, reading what was sent for conversion and what was submitted. MNC-5 is driven on the welcome screen with a fact holding a name, a pronoun and a changing verb.
- **Unit** (`PreviewExamples.test.tsx`, `render-fact` tests): marked and unmarked text are the same sentence across pronoun sets, contractions and the a/an rule; a mark covers whole words, `{does|do}n't` included; other callers' segments are unchanged.
- **Runners:** `pnpm --filter @workspace/overhype-me test`, `e2e:acceptance`, the jobs holding the two Submit specs, and `auth` and `csp-auth` for `analyticsOutbound.spec.ts`.
- **UAT:** one judgement step, whether the step is obvious to him on his phone, for a fact with only a name and one with "he" or "she".

## Implementation Steps

1. The acceptance PR: this plan, `.agents/acceptance/submit-preview-words.json`, the spec.
2. Increment 1: the renderer's extra information, the Preview step, help, Manual, existing specs.

## Risks and Mitigations

- **The marked rendering drifts from the plain one.** The equality property above is tested across the token set.
- **More text on a phone.** Each line is one short sentence, and the case with most text was drawn at 390 px before approval.

## Questions for David

- **Q1:** are these the words? Recommendation: yes, as drawn. They are his to judge by his own direction; a picture of all four cases at phone width goes with the ask.

## Definition of Done

- Every item above is `required` and passing; none is `pending`.
- A member can preview a fact of each of the four kinds and see the words above.
- Help and the Manual describe the step as it is.
