/**
 * The one matching rule's words (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §3), shared by the
 * server, which turns each word into a literal LIKE pattern, and by the two lists filtered where
 * they are already whole (the Library's History tab, and a credit statement's lines once their
 * balances are computed). A query is trimmed to the length bound and split on white space; a
 * leading "#" on a word is dropped; every remaining word counts.
 */

/** The longest query any search or filter accepts. */
export const MAX_QUERY_LENGTH = 100;

/** The words of a query, as typed (case kept), with a leading "#" dropped and empty words removed. */
export function queryWords(q: string | null | undefined): string[] {
  if (!q) return [];
  return q
    .slice(0, MAX_QUERY_LENGTH)
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/^#+/, ""))
    .filter((w) => w.length > 0);
}

/**
 * Whether every word of the query appears, case-insensitively and literally, in at least one of
 * the texts. With no words, everything matches.
 */
export function matchesAllWords(q: string | null | undefined, texts: readonly (string | null | undefined)[]): boolean {
  const words = queryWords(q).map((w) => w.toLowerCase());
  if (!words.length) return true;
  const hay = texts.filter((t): t is string => typeof t === "string").map((t) => t.toLowerCase());
  return words.every((w) => hay.some((t) => t.includes(w)));
}
