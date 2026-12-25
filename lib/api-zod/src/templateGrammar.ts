/**
 * The closed set of simple (non-conjugation) tokens the template grammar
 * accepts. Exported as the single source of truth so consumers that need to
 * recognise valid tokens — e.g. the tokenize route's `stripUnknownTokens`
 * cleanup — cannot drift from what `validateTemplate` accepts.
 *
 * @purpose The template grammar contract shared by server and browser: the closed token set, the validator, and the deterministic cleanup sequence every new-text ingress write applies.
 * @subsystem token-rendering
 */
export const ALLOWED_SIMPLE_TOKENS: ReadonlySet<string> = new Set([
  "NAME",
  "NAME_POSSESSIVE",
  "SUBJ", "Subj",
  "OBJ", "Obj",
  "POSS", "Poss",
  "POSS_PRO", "Poss_Pro",
  "REFL", "Refl",
]);

const CONJUGATION_PAIR_RE = /^[^|]+\|[^|]+$/;

/**
 * True when `text` carries a personalisation token the grammar accepts: a
 * name or pronoun token, or a conjugation pair (which reads by the pronouns).
 * The AI Image page's "Name in the image" is shown exactly for a gag whose
 * bubble text does (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §4).
 */
export function hasPersonalizationToken(text: string): boolean {
  for (const m of text.matchAll(/\{([^{}]+)\}/g)) {
    const inner = m[1]!;
    if (ALLOWED_SIMPLE_TOKENS.has(inner) || CONJUGATION_PAIR_RE.test(inner)) return true;
  }
  return false;
}
// "n't" (or "n’t") joined directly after a pair, as in `{does|do}n't`: both
// branches plus the ending are real words, so it is a legitimate join (the
// build report on PR #1145 found the glued-suffix rules refused it).
const NEGATIVE_CONTRACTION_AFTER_PAIR_RE = /^n['’]t(?![A-Za-z])/;

export interface GrammarValidationResult {
  valid: boolean;
  /** Written for the member who is editing the template: the advanced editor shows it as validation feedback (Phase 17, increment 1). */
  error?: string;
}

export function validateTemplate(template: string): GrammarValidationResult {
  if (!template || template.length === 0) {
    return { valid: false, error: "The template is empty. Write the fact first." };
  }

  let i = 0;
  while (i < template.length) {
    const openIdx = template.indexOf("{", i);
    if (openIdx === -1) break;

    if (template[openIdx + 1] === "{") {
      return { valid: false, error: "A token is inside another token. Close each { } before opening the next." };
    }

    const closeIdx = template.indexOf("}", openIdx + 1);
    if (closeIdx === -1) {
      return { valid: false, error: "A { has no closing }. Close it, or remove it." };
    }

    const inner = template.slice(openIdx + 1, closeIdx);

    if (inner.includes("{")) {
      return { valid: false, error: "A token is inside another token. Close each { } before opening the next." };
    }

    if (ALLOWED_SIMPLE_TOKENS.has(inner)) {
      i = closeIdx + 1;
      continue;
    }

    if (CONJUGATION_PAIR_RE.test(inner)) {
      const parts = inner.split("|");
      if (parts.length !== 2) {
        return { valid: false, error: `"{${inner}}" needs exactly two choices separated by one |, like {is|are}.` };
      }
      if (!parts[0] || !parts[1]) {
        return { valid: false, error: `"{${inner}}" has an empty choice. Fill in both sides of the |.` };
      }
      // A pair joined to the letters after it is refused, except a negative
      // contraction: `{does|do}n't` reads "doesn't"/"don't" for every set.
      if (/[A-Za-z]/.test(template[closeIdx + 1] ?? "") && !NEGATIVE_CONTRACTION_AFTER_PAIR_RE.test(template.slice(closeIdx + 1))) {
        return { valid: false, error: `"{${inner}}" runs into the letters after it. Each choice must be the whole word, like {run|runs}.` };
      }
      i = closeIdx + 1;
      continue;
    }

    return { valid: false, error: `"{${inner}}" isn't a token we know. Check its spelling against the token list.` };
  }

  const trailingOpen = template.lastIndexOf("{");
  if (trailingOpen !== -1) {
    const trailingClose = template.indexOf("}", trailingOpen);
    if (trailingClose === -1) {
      return { valid: false, error: "A { at the end has no closing }. Close it, or remove it." };
    }
  }

  const unmatched = (template.match(/\}/g) ?? []).length - (template.match(/\{/g) ?? []).length;
  if (unmatched > 0) {
    return { valid: false, error: "A } has no opening {. Remove it, or add the {." };
  }

  return { valid: true };
}

// ---------------------------------------------------------------------------
// Deterministic verb-conjugation safety net
//
// The LLM tokenizer is *told* to wrap a verb whose subject is the personalized
// person as a {singular|plural} pair, but it intermittently leaves one as plain
// text (e.g. "{Subj} keeps it" instead of "{Subj} {keeps|keep} it"), which then
// renders "They keeps" for they/them. This pass is the actual guarantee: it
// finds a present-tense 3rd-person-singular verb directly following a person
// subject token and rewrites it to the conjugation pair. It is deliberately
// narrow — it only fires right after {SUBJ}/{Subj}, so it can never
// mis-pluralize a verb whose subject is a literal name ("{NAME} gives…") or
// some other noun ("Sharks have…").
// ---------------------------------------------------------------------------

/** Irregular 3rd-person-singular → they/base form. Keys are lowercase. */
const IRREGULAR_THIRD_PERSON: Record<string, string> = {
  is: "are",
  was: "were",
  has: "have",
  does: "do",
  goes: "go",
  "isn't": "aren't",
  "wasn't": "weren't",
  "hasn't": "haven't",
  "doesn't": "don't",
};

/**
 * Lowercase words that end in -s but are nouns, not 3rd-person-singular verbs.
 * Without this a naive "strip the trailing s" rule would mangle a noun that
 * happens to follow {NAME} (e.g. "{NAME} news") into a bogus pair.
 */
const NOUN_STOPLIST: ReadonlySet<string> = new Set([
  "news", "games", "series", "species", "lens", "bus", "gas", "bias",
  "focus", "campus", "process", "class", "glass", "crisis",
]);

/**
 * Given a candidate word that directly follows a person subject token, return
 * its they/base form if it is a present-tense 3rd-person-singular verb, or
 * `null` if the word should be left untouched (not a conjugatable form, a
 * proper noun/title, or a risky noun ending).
 */
function thirdPersonToBase(word: string): string | null {
  // Only conjugate normally-cased (lowercase-initial) words. A capitalized word
  // after a subject token is a proper noun / title / label ("{NAME} News",
  // "{NAME} Fitness") or malformed input — leave it alone.
  if (word[0] !== word[0].toLowerCase()) return null;

  if (IRREGULAR_THIRD_PERSON[word]) return IRREGULAR_THIRD_PERSON[word];

  if (word.length <= 2) return null;
  if (!word.endsWith("s")) return null;          // past tense / base form — not 3rd-sing
  if (NOUN_STOPLIST.has(word)) return null;
  // -ss / -us / -is endings are overwhelmingly nouns (fitness, virus, status,
  // analysis), not verbs — never strip them. The copula "is" is handled by the
  // irregular map above, before this guard.
  if (/(?:ss|us|is)$/.test(word)) return null;

  // …consonant + ies → …y  (flies → fly, tries → try)
  if (/[bcdfghjklmnpqrstvwxz]ies$/.test(word)) return word.slice(0, -3) + "y";
  // …(ch|sh|x|z|o)es → strip "es"  (catches → catch, pushes → push, fixes → fix)
  if (/(?:ch|sh|x|z|o)es$/.test(word)) return word.slice(0, -2);
  // …sses → strip "es"  (passes → pass, misses → miss, kisses → kiss). Narrow on
  // purpose: single-s "-ses" (uses, raises, poses) is ambiguous with e-final bases
  // and correctly falls through to the default strip-"s" rule below.
  if (/sses$/.test(word)) return word.slice(0, -2);
  // default: strip trailing "s"  (keeps → keep, runs → run, loves → love)
  return word.slice(0, -1);
}

/**
 * Regex source for one skippable adverb between a subject token and its verb:
 * an "…ly" word or a known bare adverb. Exported as the single source of truth
 * because TWO passes must recognise the same adverb set to stay complementary —
 * `autoConjugatePersonSubjectVerbs` (creates pairs after {SUBJ}/{Subj}) and
 * `collapseNameSubjectConjugationPairs` (collapses pairs after {NAME}). If the
 * lists drifted, "{NAME} <new adverb> {gives|give}" would survive both passes
 * and render the plural branch after a singular name.
 */
export const SKIPPABLE_ADVERB_RE_SRC =
  "[A-Za-z]+ly|always|never|often|sometimes|still|just|also|secretly|once|only|really|simply";

// Zero or more skippable adverbs, each followed by whitespace.
const ADVERB_RUN_RE_SRC = `(?:(?:${SKIPPABLE_ADVERB_RE_SRC})\\s+)*`;

// A person-pronoun subject token, then whitespace, then any run of skippable adverbs
// (an "…ly" word or a known bare adverb), then the candidate verb. The candidate
// matcher allows a single internal apostrophe so contractions ("doesn't",
// "isn't") are captured; it cannot match a "{...}" token or an existing
// "{a|b}" pair (those start with "{", not a letter), which keeps the pass
// idempotent.
//
// The candidate is never itself a whole skippable adverb (#1421). Without that
// lookahead, an adverb before an existing pair ("{Subj} always {does|do}")
// leaves the adverb run nothing to end on, so the regex backtracks, matches
// an empty run and takes the adverb as the verb: "{always|alway}", which
// renders "They alway do".
const PERSON_SUBJECT_VERB_RE = new RegExp(
  `(\\{(?:SUBJ|Subj)\\}\\s+${ADVERB_RUN_RE_SRC})` +
    `(?!(?:${SKIPPABLE_ADVERB_RE_SRC})(?![A-Za-z'’]))` +
    `([A-Za-z]+(?:['’][A-Za-z]+)?)`,
  "g",
);

/**
 * Repair missed verb conjugations: wrap a present-tense 3rd-person-singular verb
 * that directly follows a person pronoun subject token ({SUBJ}/{Subj}) as a
 * {singular|plural} pair. Pure and idempotent — running it twice equals running
 * it once.
 */
export function autoConjugatePersonSubjectVerbs(template: string): string {
  if (!template) return template;
  return template.replace(PERSON_SUBJECT_VERB_RE, (full, prefix: string, word: string) => {
    const base = thirdPersonToBase(word);
    if (base === null || base === word) return full;
    return `${prefix}{${word}|${base}}`;
  });
}

// A conjugation pair whose two branches are byte-for-byte identical, e.g.
// {can|can}. The backreference \1 is what enforces "identical" — a real pair
// like {is|are} can never match. Matching is exact (no whitespace trimming): a
// weird `{can | can}` stays untouched until such input is actually observed.
const IDENTICAL_CONJUGATION_PAIR_RE = /\{([^|{}]+)\|\1\}/g;

/**
 * Collapse a conjugation token whose singular and plural branches are identical:
 * `{can|can}` → `can`. Non-conjugating verbs (modals like can/will/should/must)
 * have the same he/she and they form, so the LLM tokenizer sometimes wraps them
 * into a useless duplicate pair. Both branches render identically, so dropping the
 * braces is output-preserving. Pure and idempotent; legitimate pairs are untouched.
 */
export function collapseIdenticalConjugationBranches(template: string): string {
  if (!template) return template;
  return template.replace(IDENTICAL_CONJUGATION_PAIR_RE, "$1");
}

// ---------------------------------------------------------------------------
// Glued-suffix repair (#1131)
//
// The tokenizer sometimes wraps a verb as a pair and leaves the original word's
// ending in place after it: "adds" becomes "{adds|add}s", which renders "addss"
// (or "adds" for they/them by luck). When the letters glued after the pair are
// already the end of the singular branch, they are a leftover of that word, and
// dropping them is the only reading that yields real words in both branches.
// Any other glued shape is left alone for validateTemplate to refuse.
// ---------------------------------------------------------------------------

const GLUED_SUFFIX_PAIR_RE = /\{([^|{}]+)\|([^|{}]+)\}(?!n['’]t(?![A-Za-z]))([A-Za-z]+)/g;

/**
 * Drop letters glued directly after a conjugation pair when they repeat the
 * end of its singular branch: `{adds|add}s` → `{adds|add}`,
 * `{watches|watch}es` → `{watches|watch}`. Pure and idempotent.
 */
export function repairGluedConjugationSuffixes(template: string): string {
  if (!template) return template;
  return template.replace(GLUED_SUFFIX_PAIR_RE, (whole, singular: string, plural: string, glued: string) =>
    singular.endsWith(glued) ? `{${singular}|${plural}}` : whole,
  );
}

// ---------------------------------------------------------------------------
// Name-subject conjugation-pair collapse
//
// A {NAME} token renders as a literal singular name for EVERY pronoun set, so a
// verb whose subject is {NAME} must always use its singular form — a pair there
// is wrong by construction ("{NAME} {gives|give}" renders "David give" for
// they/them). The LLM tokenizer intermittently emits such pairs anyway (because
// {SUBJ} verbs DO need them), and older prompts actively required them, so this
// pass collapses each one to its left/singular branch. It lives here — next to
// its sibling grammar passes — so every template-writing path (tokenize route,
// direct fact insert, review submission, retokenize/backfill scripts) shares
// the same guarantee.
// ---------------------------------------------------------------------------

// A conjugation pair, e.g. "{gives|give}" — never one with a letter joined
// directly after it. A pair still glued to letters after the repair pass
// (`{adds|add}es`) is left with its braces, so validateTemplate sees it and
// refuses it; collapsing it here would turn it into an unrefusable non-word
// ("addses"), the hole Codex found on PR #1145 (#1131). The lookahead is part
// of the pattern both name-collapse expressions share, so it is evaluated
// against the template itself, not a captured substring. The one letter-run a
// pair may carry is a complete joined negative contraction (`{does|do}n't`,
// which reads "doesn't"/"don't"): the pattern CONSUMES that "n't" as part of
// the unit, so a coordination chain continues past it exactly as it would past
// the whole-branch spelling `{doesn't|don't}` (Codex, PR #1153). The collapse
// replaces only the braces, so the "n't" stays where it was.
const PAIR_RE_SRC = "\\{[^|{}]+\\|[^|{}]+\\}(?:n['’]t(?![A-Za-z])|(?![A-Za-z]))";
// One verb unit in a coordination chain: a plain word (contractions allowed) or
// a conjugation pair. "{...}" simple tokens like {Subj} match neither, which is
// what stops the chain before a new subject.
const VERB_UNIT_RE_SRC = `(?:[A-Za-z]+(?:['’][A-Za-z]+)?|${PAIR_RE_SRC})`;

// {NAME}, whitespace, optional adverbs, then a chain of verb units joined by
// coordinating conjunctions (each side may carry its own adverbs): this covers
// both "{NAME} {runs|run} and {hides|hide}" and "{NAME} runs and {hides|hide}".
// The chain stops at anything that is not a bare word or a pair — in particular
// at pronoun tokens — so "{NAME} {runs|run} or {SUBJ} {hides|hide}" collapses
// only the first pair and leaves the {SUBJ}-subject pair alone.
const NAME_SUBJECT_CONJUGATION_CHAIN_RE = new RegExp(
  `(\\{NAME\\}\\s+${ADVERB_RUN_RE_SRC})` +
    `(${VERB_UNIT_RE_SRC}(?:\\s+(?:and|or|but)\\s+${ADVERB_RUN_RE_SRC}${VERB_UNIT_RE_SRC})*)`,
  "g",
);

// Inside a matched chain: a pair with its singular branch captured.
const CHAIN_PAIR_RE = /\{([^|{}]+)\|[^|{}]+\}/g;

// ---------------------------------------------------------------------------
// {NAME}-subject conjugation-pair collapse — object-separated coordination
//
// The chain above only reaches a coordinated verb that is itself a bare word
// or pair joined DIRECTLY to the previous unit ("{NAME} runs and
// {hides|hide}"). It does not reach a pair separated from {NAME} by an object
// noun phrase ("{NAME} eats cake and {drinks|drink} soda") because "cake"
// breaks the verb-unit chain. This second, independent pass covers exactly
// that gap: it walks from {NAME} through plain text up to a coordinating
// conjunction and collapses a pair that sits directly after it (+ skippable
// adverbs). It only ever collapses a pre-existing pair — it never creates
// one — so it can never mis-target a pronoun-subject verb.
//
// The reach is deliberately narrow: the span between {NAME} and the
// conjunction must not cross a brace (a different subject token intervened,
// e.g. "{NAME} runs or {SUBJ} hides") or clause-boundary punctuation (`.`,
// `,`, `;`, `:`, `?`, `!`, newline, or a quote) — so "{NAME} eats cake, and
// {drinks|drink} soda" and "{NAME} eats cake. And {drinks|drink} soda" are
// left untouched (the comma/period reads as a new clause, not unambiguously
// the same coordinated predicate).
// ---------------------------------------------------------------------------

// A character allowed inside the plain span between {NAME} and the
// conjunction: anything except a brace (a token — a different subject — would
// have intervened) or clause-boundary punctuation.
const NAME_SAFE_SPAN_CHAR_RE_SRC = `[^{}.,;:?!\\n"“”]`;

const NAME_OBJECT_SEPARATED_PAIR_RE = new RegExp(
  `(\\{NAME\\}${NAME_SAFE_SPAN_CHAR_RE_SRC}*?\\s+(?:and|or|but)\\s+${ADVERB_RUN_RE_SRC})` +
    `(${PAIR_RE_SRC})`,
  "g",
);

/**
 * Collapse a {NAME}-subject conjugation pair separated from {NAME} by an
 * object/complement, when it sits directly after a coordinating conjunction:
 * "{NAME} eats cake and {drinks|drink} soda" → "... and drinks soda". Never
 * creates a pair, and stops at any brace or clause-boundary punctuation (see
 * above), so it can never reach past a different subject token or into a new
 * clause/sentence. Pure and idempotent.
 */
function collapseNameObjectSeparatedConjugationPair(template: string): string {
  if (!template) return template;
  // One match consumes everything from {NAME} to the pair it collapses, so a
  // single replace fixes one pair per {NAME}: "{NAME} eats cake and {drinks|drink}
  // soda and {sleeps|sleep} late" left the second pair (#1156). Repeat until
  // nothing changes. Each round only removes braces, never adds them, so it
  // ends within as many rounds as the template has pairs.
  let current = template;
  for (;;) {
    const next = current.replace(
      NAME_OBJECT_SEPARATED_PAIR_RE,
      (_match, prefix: string, pair: string) => `${prefix}${pair.replace(CHAIN_PAIR_RE, "$1")}`,
    );
    if (next === current) return current;
    current = next;
  }
}

/**
 * Collapse conjugation pairs whose grammatical subject is {NAME} to their
 * singular branch: "{NAME} {gives|give} you" → "{NAME} gives you", including
 * coordinated verbs ("{NAME} {runs|run} and {hides|hide}" → "{NAME} runs and
 * hides") and pairs separated from {NAME} by an object ("{NAME} eats cake and
 * {drinks|drink} soda" → "... and drinks soda"). Pairs after a different
 * subject ({SUBJ}/{Subj} or a literal noun) are untouched. Pure and
 * idempotent — running it twice equals running it once.
 */
export function collapseNameSubjectConjugationPairs(template: string): string {
  if (!template) return template;
  const chainCollapsed = template.replace(
    NAME_SUBJECT_CONJUGATION_CHAIN_RE,
    (_match, prefix: string, chain: string) => `${prefix}${chain.replace(CHAIN_PAIR_RE, "$1")}`,
  );
  return collapseNameObjectSeparatedConjugationPair(chainCollapsed);
}

// ---------------------------------------------------------------------------
// Subject-pronoun contraction expansion
//
// `{Subj}'s` / `{SUBJ}'s` is syntactically valid template text today ({Subj}
// is a valid simple token, followed by plain "'s"), but it renders "They's"
// for they/them — never valid English. The only safe fix is deterministic:
// expand the contraction into an explicit pair before storage, so the
// renderer never has to guess.
//
// "'s" is genuinely ambiguous in general ("he's fast" = is, "he's got it" =
// has), but a SMALL set of following words can only ever mean "has" — "is
// got"/"is been"/"is had" are not grammatical English. So "'s got"/"'s
// been"/"'s had" must expand to {has|have}, never the copula (else "{Subj}'s
// got the keys" would store as "They are got the keys" for they/them).
// Anything else — including genuinely ambiguous cases like "'s done", which
// can mean either "is done" [finished] or "has done" [completed] — defaults
// to the copula {is|are}: a valid sentence, even if occasionally the
// less-likely reading, beats guessing into a guaranteed-ungrammatical one.
// ---------------------------------------------------------------------------

/**
 * Words that can only follow "has"/"have", never "is"/"are", directly after a
 * subject-pronoun contraction — "is got"/"is been"/"is had" are not
 * grammatical English. Exported so the renderer's legacy-text fallback
 * (`render-fact.ts`) and the `They's` backfill can recognise the identical
 * signal set; keep the three in sync.
 */
export const HAS_ONLY_FOLLOWING_WORDS: ReadonlySet<string> = new Set(["got", "gotten", "been", "had"]);

// {Subj}'s or {SUBJ}'s, straight or curly apostrophe.
const SUBJECT_CONTRACTION_RE = /(\{(?:SUBJ|Subj)\})['’]s\b/g;

/**
 * Expand a subject-pronoun contraction into an explicit conjugation pair:
 * "{Subj}'s unstoppable" → "{Subj} {is|are} unstoppable", but "{Subj}'s got
 * the keys" → "{Subj} {has|have} got the keys" (see
 * `HAS_ONLY_FOLLOWING_WORDS`). Prevents the never-valid "They's" render. Pure
 * and idempotent — the output contains no more bare `{Subj}'s`/`{SUBJ}'s`
 * sequences to re-match.
 */
export function expandSubjectContractions(template: string): string {
  if (!template) return template;
  return template.replace(
    SUBJECT_CONTRACTION_RE,
    (match: string, subj: string, offset: number, full: string) => {
      const rest = full.slice(offset + match.length);
      const nextWord = /^\s+([A-Za-z]+)/.exec(rest)?.[1]?.toLowerCase();
      const aux = nextWord && HAS_ONLY_FOLLOWING_WORDS.has(nextWord) ? "has|have" : "is|are";
      return `${subj} {${aux}}`;
    },
  );
}

const PRONOUN_TOKEN_CAPITALIZED: Readonly<Record<string, string>> = {
  SUBJ: "Subj",
  OBJ: "Obj",
  POSS: "Poss",
  POSS_PRO: "Poss_Pro",
  REFL: "Refl",
};

// A lower-case pronoun token at the very start of the template, or after a
// sentence-ending mark and whitespace, with any opening quotes or brackets
// between. Group 1 is everything before the token; group 2 the token name.
const SENTENCE_INITIAL_PRONOUN_RE =
  /(^[\s"'“‘(\[]*|[.!?]["'”’)\]]*\s+["'“‘(\[]*)\{(SUBJ|OBJ|POSS|POSS_PRO|REFL)\}/g;

/**
 * Capitalize a pronoun token that starts a sentence: "{POSS} pin is…" →
 * "{Poss} pin is…", so it renders "His pin is…" rather than "his pin is…".
 * The tokenizer's prompt asks the model for the capitalized form there, and
 * the model does not always comply; this is the deterministic net. Pure and
 * idempotent — a capitalized token never re-matches.
 */
export function capitalizeSentenceInitialPronounTokens(template: string): string {
  if (!template) return template;
  return template.replace(
    SENTENCE_INITIAL_PRONOUN_RE,
    (_match: string, lead: string, token: string) => `${lead}{${PRONOUN_TOKEN_CAPITALIZED[token]}}`,
  );
}

const PRONOUN_TOKEN_LOWERCASE: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(PRONOUN_TOKEN_CAPITALIZED).map(([lower, cap]) => [cap, lower]),
);

// A capitalized pronoun token written mid-sentence: directly after a letter,
// a digit, a clause mark (, ; :) or the closing brace of another token, and
// whitespace. A token after a sentence end, an opening or closing quote, a
// bracket or a dash is left as written, since it may start a sentence.
// The lead is a lookbehind, never consumed, so in a run of adjacent tokens
// ("Give {Obj} {Poss} hat.") the closing brace one match ends on is still
// there as the next one's lead. Group 1 is the token name.
const MID_SENTENCE_CAPITALIZED_PRONOUN_RE =
  /(?<=[\p{L}\p{N},;:}]\s+)\{(Subj|Obj|Poss|Poss_Pro|Refl)\}/gu;

/**
 * Lower-case a capitalized pronoun token written mid-sentence: "What {is|are}
 * {Subj} listening to?" → "What {is|are} {SUBJ} listening to?", so it renders
 * "What is he listening to?" rather than "What is He…" (#1358). The renderer
 * prints a token's case as written; this is the reverse of
 * `capitalizeSentenceInitialPronounTokens`. Pure and idempotent: one call
 * reaches every eligible token, adjacent ones included, because no match
 * consumes the text the next one is recognised by; and a lower-case token
 * never matches again.
 */
export function lowercaseMidSentencePronounTokens(template: string): string {
  if (!template) return template;
  return template.replace(
    MID_SENTENCE_CAPITALIZED_PRONOUN_RE,
    (_match: string, token: string) => `{${PRONOUN_TOKEN_LOWERCASE[token]}}`,
  );
}

/**
 * A pronoun token's case follows its place in the sentence: capitalized where
 * it starts one, lower-case mid-sentence. Pure and idempotent.
 */
export function normalizePronounTokenCase(template: string): string {
  return capitalizeSentenceInitialPronounTokens(lowercaseMidSentencePronounTokens(template));
}

/**
 * The single canonical deterministic grammar-only cleanup sequence, run at
 * every template-writing ingress (and inside the AI tokenizer's own
 * post-processing, so the two paths can never drift): collapse
 * {NAME}-subject pairs, expand subject-pronoun contractions, auto-conjugate
 * missed person-subject verbs, collapse identical conjugation branches, then
 * give each pronoun token the case its place in the sentence asks for
 * (`normalizePronounTokenCase`: lower-case mid-sentence, capitalized at a
 * sentence start; #1193). Excludes `stripUnknownTokens` — hallucinated-token cleanup is model-specific
 * policy that write routes should not silently apply to admin/user input;
 * they should validate and reject unknown tokens instead. Pure and
 * idempotent.
 */
export function applyDeterministicGrammar(template: string): string {
  const nameCollapsed = collapseNameSubjectConjugationPairs(repairGluedConjugationSuffixes(template));
  const contractionExpanded = expandSubjectContractions(nameCollapsed);
  const conjugated = autoConjugatePersonSubjectVerbs(contractionExpanded);
  return normalizePronounTokenCase(collapseIdenticalConjugationBranches(conjugated));
}

// ─── House style ───────────────────────────────────────────────────────────
// Plan docs/plans/PLAN_FACT_HOUSE_STYLE.md, *The rule* (David, 2026-11-23 and
// 2026-11-24, Q3–Q5). Fact wording only: gag scenes, bubbles and other
// visual-strategy text never pass through it.

/** Openers skipped to find a fact's first character. */
const HOUSE_STYLE_OPENERS = new Set(['"', "'", "“", "‘", "(", "[", "«", "¿", "¡"]);
/** Closing quotes, always set aside to find a fact's last character. */
const HOUSE_STYLE_CLOSING_QUOTES = new Set(['"', "”", "»"]);
/** Closing brackets, set aside only when their own opener begins the fact
 *  (`("no")` → `("no.")`); a bracket closing a phrase takes the period after
 *  it (`zero (really)` → `zero (really).`). */
const HOUSE_STYLE_CLOSING_BRACKETS: Readonly<Record<string, string>> = { ")": "(", "]": "[" };
const HOUSE_STYLE_TERMINAL = new Set([".", "!", "?", "…"]);
/** A trailing mark that a period replaces (Q5). */
const HOUSE_STYLE_REPLACED_ENDING = new Set([",", ";", ":"]);
/** An emoji ending, left as written (Q4): a pictograph, a flag letter, a skin
 *  tone, a variation selector, a keycap, a joiner or a tag character. */
const HOUSE_STYLE_EMOJI_END_RE =
  /(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u{1F3FB}-\u{1F3FF}\uFE0F\u20E3\u200D\u{E0020}-\u{E007F}])$/u;
/** Text symbols Unicode counts as pictographs but a fact ending in one still
 *  takes a period: `Chuck Norris™.` */
const HOUSE_STYLE_NOT_EMOJI = new Set(["©", "®", "™"]);
/** Lower-case pronoun tokens a fact may start with, including the legacy
 *  forms the renderer still substitutes, mapped to their capitalized form. */
const HOUSE_STYLE_START_TOKENS: Readonly<Record<string, string>> = {
  ...PRONOUN_TOKEN_CAPITALIZED,
  he: "He", him: "Him", his: "His", himself: "Himself", "he's": "He's",
};

function upperFirstLetter(word: string): string {
  const first = String.fromCodePoint(word.codePointAt(0)!);
  if (!/^\p{Ll}$/u.test(first)) return word;
  const upper = first.toUpperCase();
  // A letter whose capital is not one character (ß → SS), or does not
  // lowercase back to it (µ → Μ → μ), is left as written: the rule never
  // changes a fact's length, and its SQL twin in migration 0165 makes the
  // same call from the database's own case tables.
  if ([...upper].length !== 1 || upper.toLowerCase() !== first) return word;
  return upper + word.slice(first.length);
}

function houseStyleStart(text: string): string {
  let i = 0;
  while (i < text.length && HOUSE_STYLE_OPENERS.has(text[i]!)) i++;
  if (i >= text.length) return text;
  const head = text.slice(0, i);
  const rest = text.slice(i);

  if (rest.startsWith("{")) {
    const close = rest.indexOf("}");
    if (close === -1) return text;
    const inner = rest.slice(1, close);
    const after = rest.slice(close + 1);
    const mapped = HOUSE_STYLE_START_TOKENS[inner];
    if (mapped) return `${head}{${mapped}}${after}`;
    if (CONJUGATION_PAIR_RE.test(inner)) {
      const [a, b] = inner.split("|") as [string, string];
      return `${head}{${upperFirstLetter(a)}|${upperFirstLetter(b)}}${after}`;
    }
    return text; // {NAME}, {NAME_POSSESSIVE}, an already-capitalized token
  }

  // Q3: a first word with a capital after its first letter stays as written.
  const firstWord = /^[^\s{]+/u.exec(rest)?.[0] ?? "";
  const firstLen = String.fromCodePoint(rest.codePointAt(0)!).length;
  if (/\p{Lu}/u.test(firstWord.slice(firstLen))) return text;
  return head + upperFirstLetter(rest);
}

/**
 * Whether the single quote at `pos` closes a quotation: it does only when an
 * opening single quote before it is still unclosed. Scanned left to right,
 * so an apostrophe (`don't`, `the Joneses'`) is never mistaken for a quote.
 */
function closesSingleQuote(text: string, pos: number): boolean {
  let open = 0;
  for (let i = 0; i < pos; i++) {
    const c = text[i]!;
    const prev = i > 0 ? text[i - 1]! : "";
    const next = text[i + 1] ?? "";
    const opener = c === "‘" || (c === "'" && (i === 0 || /[\s("“[]/u.test(prev)) && next !== "" && !/\s/u.test(next));
    if (opener) { open++; continue; }
    const closerShaped = (c === "'" || c === "’") && prev !== "" && !/\s/u.test(prev) && !/[\p{L}\p{N}]/u.test(next);
    if (closerShaped && open > 0) open--;
  }
  return open > 0;
}

/** The index of the opener a closing bracket at `pos` closes, nesting
 *  respected, or -1 when it closes none (the `)` of `:)`). */
function matchingOpener(text: string, pos: number): number {
  const close = text[pos]!;
  const open = HOUSE_STYLE_CLOSING_BRACKETS[close]!;
  let depth = 0;
  for (let i = pos; i >= 0; i--) {
    if (text[i] === close) depth++;
    else if (text[i] === open && --depth === 0) return i;
  }
  return -1;
}

function houseStyleEnd(text: string): string {
  let lead = 0;
  while (lead < text.length && HOUSE_STYLE_OPENERS.has(text[lead]!)) lead++;
  const closesQuote = (pos: number): boolean => {
    const c = text[pos]!;
    return HOUSE_STYLE_CLOSING_QUOTES.has(c) || ((c === "'" || c === "’") && closesSingleQuote(text, pos));
  };
  const isBracket = (pos: number): boolean => text[pos]! in HOUSE_STYLE_CLOSING_BRACKETS;

  // Is a mark already there? Asked behind every trailing closing quote and
  // bracket (the table's step 3), so `(Twice.)` and `(yes, really!)` are left.
  let probe = text.length;
  while (probe > 0 && (closesQuote(probe - 1) || isBracket(probe - 1))) probe--;
  if (probe === 0) return text;
  if (HOUSE_STYLE_TERMINAL.has(text[probe - 1]!)) return text;
  if (!HOUSE_STYLE_NOT_EMOJI.has(text[probe - 1]!) && HOUSE_STYLE_EMOJI_END_RE.test(text.slice(0, probe))) return text; // Q4

  // Where a new mark goes: inside closing quotes, and inside a bracket only
  // when its own opener begins the fact (`("no.")`); after any other bracket
  // (`(unlike others) … (really).`).
  let end = text.length;
  while (end > 0) {
    const wraps = isBracket(end - 1) && (() => { const o = matchingOpener(text, end - 1); return o >= 0 && o < lead; })();
    if (closesQuote(end - 1) || wraps) { end--; continue; }
    break;
  }
  const body = text.slice(0, end);
  const tail = text.slice(end);
  if (HOUSE_STYLE_REPLACED_ENDING.has(body[body.length - 1]!)) return `${body.slice(0, -1)}.${tail}`; // Q5
  return `${body}.${tail}`;
}

/**
 * The fact wording house style (plan PLAN_FACT_HOUSE_STYLE.md, *The rule*):
 * ends trimmed and runs of whitespace collapsed; the first letter a capital
 * (a lower-case pronoun token takes its capitalized form, a conjugation pair
 * both branches, a brand-style first word like `iPhone` is left); and a
 * terminal `.`, `!`, `?` or `…`, with a trailing `,` `;` `:` replaced by `.`,
 * an emoji ending left as written, and an added period placed inside closing
 * quotes and after closing brackets. Nothing between the first letter and the
 * ending changes. Pure and idempotent.
 */
export function applyHouseStyle(template: string): string {
  return houseStyleEnd(houseStyleStart(template.replace(/\s+/gu, " ").trim()));
}

// ─── Plain subject references ──────────────────────────────────────────────
// Shared by the server's tokenizer (its skip-the-model predicates) and the
// gag editor (which re-sends a stored scene that still holds one), so the two
// can never disagree about what still needs tokenizing.

/**
 * Mask every `{…}` brace span (replacing it with a single space) before doing
 * plain-text word matching, so a token like `{NAME}` or `{NAME_POSSESSIVE}`
 * is never mistaken for a literal plain-text occurrence of a subject who
 * happens to be named "Name", and a name inside a conjugation pair's
 * alternatives can't match either.
 */
function maskBraceSpans(text: string): string {
  return text.replace(/\{[^{}]*\}/g, " ");
}

function escapeForRegex(word: string): string {
  return word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Individual words (>=3 chars) drawn from every subject name, deduped. */
function subjectNameWords(subjectNames: readonly string[]): string[] {
  const words = new Set<string>();
  for (const name of subjectNames) {
    for (const word of name.split(/\s+/)) {
      const trimmed = word.trim();
      if (trimmed.length >= 3) words.add(trimmed);
    }
  }
  return [...words];
}

/** True when a word of a subject name appears in plain text, outside any brace span. */
export function containsPlainSubjectNameWord(text: string, subjectNames: readonly string[]): boolean {
  const masked = maskBraceSpans(text);
  return subjectNameWords(subjectNames).some((word) =>
    new RegExp(`\\b${escapeForRegex(word)}\\b`, "i").test(masked),
  );
}

// Deliberately small: pronouns that can refer to the personalized subject.
// A heuristic, not a grammar guarantee: a false positive costs one extra model
// call; a pronoun missing here is one the skip predicates may leave plain.
const SUBJECT_PRONOUN_WHITELIST = [
  "he", "him", "his", "she", "her", "hers",
  "they", "them", "their", "theirs",
  "himself", "herself", "themself", "themselves",
];

/** True when a pronoun that could name the subject appears in plain text, outside any brace span. */
export function containsSubjectPronoun(text: string): boolean {
  const masked = maskBraceSpans(text);
  return SUBJECT_PRONOUN_WHITELIST.some((pronoun) =>
    new RegExp(`\\b${pronoun}\\b`, "i").test(masked),
  );
}

/**
 * True when `text` may still refer to the personalized subject in plain words —
 * a subject-name word or a subject pronoun outside any token — so a tokenizer
 * pass could still change it.
 */
export function hasPlainSubjectReference(text: string, subjectNames: readonly string[] = []): boolean {
  return containsPlainSubjectNameWord(text, subjectNames) || containsSubjectPronoun(text);
}
