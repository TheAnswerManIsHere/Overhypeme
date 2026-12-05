/**
 * @purpose The one matching rule for search and every list filter (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §3): a query is split into words, a leading "#" on a word is dropped, and an item matches when every word appears in one of its declared fields, in any order, case-insensitively and literally. Each reader declares only its fields. Also a fact's searchable words: what any reader sees, whoever is reading — identity tokens contribute nothing, a conjugation pair contributes both forms.
 * @subsystem public-site
 */
import { and, or, sql, type SQL, type AnyColumn } from "drizzle-orm";
import { factsTable } from "@workspace/db";
import { likeContains } from "./sqlLike";

/** The longest query any search or filter accepts. */
export const MAX_QUERY_LENGTH = 100;

/**
 * The words of a query as LIKE patterns that match literally. Every word
 * counts: the length bound limits the input, nothing drops a word.
 */
export function queryTerms(q: string | null | undefined): string[] {
  if (!q) return [];
  return q
    .slice(0, MAX_QUERY_LENGTH)
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/^#+/, ""))
    .filter((w) => w.length > 0)
    .map(likeContains);
}

/**
 * Every term appears in at least one of the fields a term maps to. With no
 * terms, undefined: no filter.
 */
export function allTermsMatch(terms: string[], fields: (pattern: string) => SQL[]): SQL | undefined {
  if (!terms.length) return undefined;
  return and(...terms.map((p) => or(...fields(p))!));
}

/**
 * A fact template's words as any reader sees them, independent of who reads:
 * `{flies|fly}` becomes both forms, and every other token (the name and the
 * pronoun placeholders, legacy ones included) becomes a space, so neither a
 * token's spelling nor any inserted name is ever matched.
 */
export function factWords(text: AnyColumn | SQL = factsTable.text): SQL<string> {
  return sql<string>`regexp_replace(regexp_replace(${text}, '\\{([^{}|]+)\\|([^{}|]+)\\}', '\\1 \\2', 'g'), '\\{[^{}]*\\}', ' ', 'g')`;
}

/** A pattern in the fact's words, or in one of its tag names. */
export function factFields(pattern: string, factId: AnyColumn = factsTable.id, text: AnyColumn = factsTable.text): SQL[] {
  return [
    sql`${factWords(text)} ILIKE ${pattern}`,
    sql`EXISTS (SELECT 1 FROM fact_hashtags fh JOIN hashtags h ON h.id = fh.hashtag_id WHERE fh.fact_id = ${factId} AND h.name ILIKE ${pattern})`,
  ];
}

/** The facts matching a query, by their words and tags. */
export function factMatches(q: string | null | undefined): SQL | undefined {
  return allTermsMatch(queryTerms(q), (p) => factFields(p));
}
