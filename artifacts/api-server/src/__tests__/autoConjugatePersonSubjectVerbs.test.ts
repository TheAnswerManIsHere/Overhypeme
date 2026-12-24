import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { autoConjugatePersonSubjectVerbs, applyDeterministicGrammar } from "../lib/templateGrammar.js";

const conj = autoConjugatePersonSubjectVerbs;

describe("autoConjugatePersonSubjectVerbs — positive (wraps person-subject verbs)", () => {
  const cases: Array<[string, string]> = [
    ["{Subj} keeps it", "{Subj} {keeps|keep} it"],
    ["{Subj} is", "{Subj} {is|are}"],
    ["{SUBJ} catches", "{SUBJ} {catches|catch}"],
    ["{Subj} fixes", "{Subj} {fixes|fix}"],
    // Contractions (apostrophe-aware matcher + irregular map).
    ["{Subj} doesn't blink", "{Subj} {doesn't|don't} blink"],
    ["{Subj} isn't afraid", "{Subj} {isn't|aren't} afraid"],
    ["{Subj} hasn't moved", "{Subj} {hasn't|haven't} moved"],
    ["{Subj} wasn't ready", "{Subj} {wasn't|weren't} ready"],
    // Adverb between the subject token and the verb.
    ["{Subj} secretly keeps", "{Subj} secretly {keeps|keep}"],
    // Sibilant -sses verbs (thirdPersonToBase 'sses' rule).
    ["{Subj} passes", "{Subj} {passes|pass}"],
    ["{Subj} misses", "{Subj} {misses|miss}"],
    ["{Subj} kisses", "{Subj} {kisses|kiss}"],
    // Coordinated tail: the net is adjacency-only, so it still wraps the
    // IMMEDIATE person-subject verb even when a later coordinated verb has a
    // new (non-person) subject — it must not walk into that tail.
    ["{Subj} runs and dogs bark", "{Subj} {runs|run} and dogs bark"],
    ["{Subj} hides and alarms sound", "{Subj} {hides|hide} and alarms sound"],
    ["{Subj} wins but robots revolt", "{Subj} {wins|win} but robots revolt"],
  ];
  for (const [input, expected] of cases) {
    it(`${input} → ${expected}`, () => {
      assert.equal(conj(input), expected);
    });
  }

  it("repairs the exact reported failure", () => {
    const input = "{NAME} caught the Corona virus. {Subj} keeps it locked up in {POSS} back yard.";
    const expected = "{NAME} caught the Corona virus. {Subj} {keeps|keep} it locked up in {POSS} back yard.";
    assert.equal(conj(input), expected);
  });
});

describe("autoConjugatePersonSubjectVerbs — negative (leaves text unchanged)", () => {
  const unchanged = [
    // Past tense / base form — not a 3rd-person-singular present verb.
    "{NAME} caught",
    "{Subj} kept it",
    // Already a conjugation pair — must stay idempotent, never double-wrap.
    "{Subj} {keeps|keep}",
    // Subject is NOT the person → never our concern.
    // {NAME} renders as a literal singular name, not a pronoun, so verbs after
    // it must not become he/she-vs-they pairs.
    "{NAME} has",
    "{NAME} flies",
    "{NAME} pushes",
    "{NAME} always runs",
    "{NAME} gives you the finger",
    "Sharks have a {NAME} Week.",
    "time fears {Obj}",
    // Title-case nouns/labels after {NAME} (uppercase-initial guard).
    "{NAME} News starts now",
    "{NAME} Fitness matters",
    "{NAME} Status changes",
    "{NAME} Series",
    // Lowercase noun stoplist (proves the guard isn't just the uppercase rule).
    "{NAME} news starts now",
    // -ss / -us / -is noun endings.
    "{NAME} fitness wins",
    "{Subj} focus wins",
    "the Corona virus",
    // No whitespace after the token (possessive) — not matched.
    "{NAME}'s legend grows",
  ];
  for (const input of unchanged) {
    it(`leaves "${input}" unchanged`, () => {
      assert.equal(conj(input), input);
    });
  }
});

describe("autoConjugatePersonSubjectVerbs — idempotent", () => {
  it("running twice equals running once", () => {
    const input = "{Subj} keeps it and {NAME} has a {POSS} plan";
    const once = conj(input);
    assert.notEqual(once, input, "the first run must change something");
    assert.equal(conj(once), once);
  });
});

// Issue #1421: when the verb after an adverb was already a pair, the adverb
// run had nothing left to reach, so the regex backtracked and took the adverb
// itself as the verb: "{Subj} always {does|do}" → "{Subj} {always|alway} ...",
// which renders "They alway do". The invariant: a word in the skippable-adverb
// set is never the verb the net wraps, whatever follows it.
describe("autoConjugatePersonSubjectVerbs — never wraps a skippable adverb (#1421)", () => {
  // Every bare adverb in the shared set, plus "…ly" representatives.
  const adverbs = [
    "always", "never", "often", "sometimes", "still", "just", "also",
    "secretly", "once", "only", "really", "simply", "quickly", "nervously",
  ];

  it("leaves each adverb plain before an existing pair, a token, or the end", () => {
    for (const adv of adverbs) {
      for (const tail of [" {does|do} it.", " {is|are} late.", " {NAME}.", "."]) {
        const t = `{Subj} ${adv}${tail}`;
        assert.equal(conj(t), t, `wrapped "${adv}" in ${t}`);
      }
    }
  });

  it("leaves a run of adverbs plain before an existing pair", () => {
    assert.equal(conj("{Subj} really always {does|do}."), "{Subj} really always {does|do}.");
    assert.equal(conj("{SUBJ} still sometimes {wins|win}."), "{SUBJ} still sometimes {wins|win}.");
  });

  it("still wraps the plain verb after each adverb", () => {
    for (const adv of adverbs) {
      assert.equal(conj(`{Subj} ${adv} keeps it.`), `{Subj} ${adv} {keeps|keep} it.`, `after "${adv}"`);
    }
  });

  it("the full net renders real words for they/them and he/him", () => {
    for (const adv of ["always", "sometimes"]) {
      const out = applyDeterministicGrammar(`{Subj} ${adv} {does|do}.`);
      assert.equal(out, `{Subj} ${adv} {does|do}.`);
      assert.equal(applyDeterministicGrammar(out), out, "not idempotent");
    }
  });
});
