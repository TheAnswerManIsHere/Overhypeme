/**
 * Personal-name and pronoun validation.
 *
 * The displayName / firstName / lastName fields end up rendered into LLM
 * prompts (gpt-4o-mini scene-prompt generator + image models). Anything we
 * accept here becomes a prompt-injection vector. Rules:
 *
 *   - Names follow the shared name rule (`checkPersonalName` in
 *     `@workspace/api-zod`, identity-flow Phase 2): letters and marks in any
 *     script, digits, space, `'`, `-`, `.`, ZWJ/ZWNJ; at most 50 visible
 *     characters; a disallowed character is refused, not stripped.
 *   - Optional denylist of regex patterns from admin_config (`name_denylist_patterns`).
 *
 * Pronouns share the stripping step but differ: a slash is allowed, up to four
 * tokens, the per-word length cap, and no denylist (sanitizeAndValidatePronouns).
 *
 * @purpose Prompt-safety sanitizer for stored names and pronouns: validates names under the shared name rule (refused, not stripped; 50 graphemes; no word cap) plus the admin_config denylist, which a caller may skip; the sync variant is the rule without the denylist; and pronouns also allow a slash, up to four tokens and no denylist.
 * @subsystem accounts-auth
 */

import { checkPersonalName, splitCustomPronounSet } from "@workspace/api-zod";
import { logger } from "../logger";
import { CODE_SETTINGS } from "../codeSettings";

export const NAME_VALIDATION_DEFAULT_MAX_CHARS_PER_WORD = CODE_SETTINGS.nameValidationMaxCharsPerWord;

/** Strip control chars and zero-width / formatting code points. */
function stripInvisibles(input: string): string {
  return input
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, "")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, "");
}

/** Collapse internal whitespace runs to a single space, trim ends. */
function normalizeWhitespace(input: string): string {
  return input.replace(/\s+/g, " ").trim();
}

/** Compiles denylist patterns; an invalid one is skipped and logged. */
function compileDenylist(items: readonly string[]): RegExp[] {
  return items.flatMap((item) => {
    if (!item) return [];
    try {
      return [new RegExp(item, "iu")];
    } catch (err) {
      logger.warn({ err, pattern: item }, "[validators/personalName] invalid denylist regex skipped");
      return [];
    }
  });
}

/** The denylist, in code since launch Phase 13, increment 6, compiled once. */
const DENY_PATTERNS: readonly RegExp[] = compileDenylist(CODE_SETTINGS.nameDenylistPatterns);
let _testDenyPatterns: readonly RegExp[] | null = null;

async function loadDenyPatterns(): Promise<readonly RegExp[]> {
  return _testDenyPatterns ?? DENY_PATTERNS;
}

/** Test seam: replace the denylist for this process; null restores the one in code. */
export function _setNameDenylistForTest(patterns: readonly string[] | null): void {
  _testDenyPatterns = patterns === null ? null : compileDenylist(patterns);
}

/** Restores the denylist in code. Test helper. */
export function _resetPersonalNameValidatorCache(): void {
  _testDenyPatterns = null;
}

export type NameValidationOk = { ok: true; value: string };
export type NameValidationErr = { ok: false; error: string };
export type NameValidationResult = NameValidationOk | NameValidationErr;

export interface NameValidationOptions {
  /** Skip the admin_config denylist check (useful for backfill where we already have a clean string). */
  skipDenylist?: boolean;
}

/**
 * Validate a personal name a person typed, under the shared name rule
 * (`checkPersonalName`, `@workspace/api-zod`): refused, never stripped, when it
 * holds a character the rule does not admit or is over 50 visible characters;
 * no word-count limit (identity-flow plan, Phase 2). Then the admin_config
 * denylist, unless skipped. Returns the normalized name on success, or an error
 * message safe to return to the caller. (Until Phase 2 this stripped other
 * characters and capped names at 3 words of 20; the admin_config keys
 * `name_validation_max_words` and the per-word cap no longer apply to names.)
 */
export async function sanitizeAndValidatePersonalName(
  raw: unknown,
  opts: NameValidationOptions = {},
): Promise<NameValidationResult> {
  const checked = checkPersonalName(raw);
  if (!checked.ok) return { ok: false, error: checked.error };
  if (!opts.skipDenylist) {
    const patterns = await loadDenyPatterns();
    for (const re of patterns) {
      if (re.test(checked.value)) return { ok: false, error: "Name contains disallowed text" };
    }
  }
  return { ok: true, value: checked.value };
}

/**
 * Whether text matches the admin's name denylist (admin_config
 * `name_denylist_patterns`). A handle is public text a member chose, so it
 * passes the same policy a display name passes (launch Phase 6, increment 5).
 */
export async function matchesNameDenylist(text: string): Promise<boolean> {
  const patterns = await loadDenyPatterns();
  return patterns.some((re) => re.test(text));
}

/**
 * A name the visitor did not type here — a Google or Apple first or last name —
 * accepted only whole and only past the denylist, exactly like a typed one; null
 * otherwise. Never a refusal: sign-in proceeds without the name, and onboarding
 * asks for it (#709; the provider's name is still user-chosen, at Google or at
 * Apple's first authorize, so it gets the same check).
 */
export async function acceptProvidedPersonalNameChecked(raw: unknown): Promise<string | null> {
  const result = await sanitizeAndValidatePersonalName(raw);
  return result.ok ? result.value : null;
}

/** Synchronous variant: the shared rule without the denylist. For scripts and tests. */
export function sanitizePersonalNameSync(raw: unknown): NameValidationResult {
  const checked = checkPersonalName(raw);
  return checked.ok ? { ok: true, value: checked.value } : { ok: false, error: checked.error };
}

/**
 * The pronoun editor's custom set, `subj|obj|poss|possPro|refl|s|p`
 * (`serializeCustom`, artifacts/overhype-me/src/lib/pronouns.ts): a structure,
 * not text. `|` is accepted only as the delimiter between exactly six parts,
 * never inside one; each of the five forms passes the word allowlist (no
 * slash, no space) and the per-word cap, and may be empty as the editor allows,
 * but not all five; the sixth is the verb marker, `s` or `p`. Without this the
 * text path stripped the pipes and stored one garbage word (PR #801 round 1).
 */
function sanitizeCustomPronouns(raw: string, maxCharsPerWord: number): NameValidationResult {
  // The shape is the one shared parser's (splitCustomPronounSet), so a set the
  // server stores is exactly a set the browser and the resolver can read.
  const parts = raw.split("|");
  if (parts.length !== 6) return { ok: false, error: "A custom pronoun set must have five forms and a verb marker" };
  const split = splitCustomPronounSet(raw);
  if (!split) return { ok: false, error: "A custom pronoun set must end with s or p" };
  const marker = split.plural ? "p" : "s";
  const forms: string[] = [];
  for (const part of parts.slice(0, 5)) {
    const form = normalizeWhitespace(stripInvisibles(part).replace(/[^\p{L}\p{M}\p{N}'\- \t]/gu, ""));
    if (form.includes(" ")) return { ok: false, error: "Each custom pronoun form must be one word" };
    if (form.length > maxCharsPerWord) {
      return { ok: false, error: `Each pronoun word must be ${maxCharsPerWord} characters or fewer` };
    }
    forms.push(form);
  }
  if (forms.every((f) => f === "")) return { ok: false, error: "Pronouns cannot be empty" };
  const value = [...forms, marker].join("|");
  // users.pronouns is varchar(80).
  if (value.length > 80) return { ok: false, error: "That pronoun set is too long" };
  return { ok: true, value };
}

/**
 * Pronouns reuse the same pipeline. We additionally accept `/` as a
 * separator (e.g. `she/her`) and tolerate up to four whitespace-separated
 * tokens (`they/them or she/her`). The slash is not allowed in name fields
 * but is required in pronouns.
 */
export async function sanitizeAndValidatePronouns(raw: unknown): Promise<NameValidationResult> {
  const maxCharsPerWord = CODE_SETTINGS.nameValidationMaxCharsPerWord;
  return sanitizePronounsWithCap(raw, maxCharsPerWord);
}

/**
 * The upper bound admin_config allows for `name_validation_max_chars_per_word`
 * (its `max_value`). A synchronous caller that cannot read the configured cap
 * uses this, so it accepts every value an account write could have accepted.
 */
export const PRONOUN_WORD_CAP_UPPER_BOUND = 80;

/**
 * The pronoun pipeline with an explicit per-word cap, synchronous. The Overhype
 * request schema uses it with `PRONOUN_WORD_CAP_UPPER_BOUND`, so an Overhype accepts
 * any pronouns the account accepts (identity-flow Phase 2).
 */
export function sanitizePronounsWithCap(raw: unknown, maxCharsPerWord: number): NameValidationResult {
  if (typeof raw !== "string") return { ok: false, error: "Pronouns must be a string" };
  if (raw.includes("|")) return sanitizeCustomPronouns(raw, maxCharsPerWord);

  let value = stripInvisibles(raw);
  // Allow letters, marks, numbers, apostrophe, hyphen, slash, whitespace.
  value = value.replace(/[^\p{L}\p{M}\p{N}'\-/ \t]/gu, "");
  value = normalizeWhitespace(value);
  if (value.length === 0) return { ok: false, error: "Pronouns cannot be empty" };

  // Allow up to 4 tokens (e.g. "they/them or she/her").
  const tokens = value.split(" ");
  if (tokens.length > 4) return { ok: false, error: "Pronouns must be 4 tokens or fewer" };
  for (const t of tokens) {
    // Slash-separated forms are common (she/her). Each side is its own "word".
    for (const part of t.split("/")) {
      if (part.length > maxCharsPerWord) {
        return { ok: false, error: `Each pronoun word must be ${maxCharsPerWord} characters or fewer` };
      }
    }
  }
  // users.pronouns is varchar(80).
  if (value.length > 80) return { ok: false, error: "Those pronouns are too long" };
  return { ok: true, value };
}
