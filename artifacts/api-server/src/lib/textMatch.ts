/**
 * @purpose The one matching rule for search and every list filter (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §3): a query is split into words, a leading "#" on a word is dropped, and an item matches when every word appears in one of its declared fields, in any order, case-insensitively and literally. Each reader declares only its fields. Also a fact's searchable words: what any reader sees, whoever is reading — identity tokens contribute nothing, a conjugation pair contributes both forms.
 * @subsystem public-site
 */
import { and, or, sql, type SQL, type AnyColumn } from "drizzle-orm";
import { factsTable } from "@workspace/db";
import { MAX_QUERY_LENGTH, queryWords } from "@workspace/api-zod";
import { likeContains } from "./sqlLike";


/**
 * The words of a query as LIKE patterns that match literally. Every word
 * counts: the length bound limits the input, nothing drops a word. The words
 * are the shared rule's (`@workspace/api-zod` textMatch), so a list filtered
 * where it is already whole splits a query exactly as the server does.
 */
export function queryTerms(q: string | null | undefined): string[] {
  return queryWords(q).map(likeContains);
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

/** A fact's tag names, space-separated ("" when it has none): the tags `factFields` matches, as one string. */
export function factTagNames(factId: AnyColumn | SQL = factsTable.id): SQL<string> {
  return sql<string>`coalesce((SELECT string_agg(h.name, ' ') FROM fact_hashtags fh JOIN hashtags h ON h.id = fh.hashtag_id WHERE fh.fact_id = ${factId}), '')`;
}

/** A pattern in the fact's words, or in one of its tag names. */
export function factFields(pattern: string, factId: AnyColumn | SQL = factsTable.id, text: AnyColumn | SQL = factsTable.text): SQL[] {
  return [
    sql`${factWords(text)} ILIKE ${pattern}`,
    sql`EXISTS (SELECT 1 FROM fact_hashtags fh JOIN hashtags h ON h.id = fh.hashtag_id WHERE fh.fact_id = ${factId} AND h.name ILIKE ${pattern})`,
  ];
}

/** The facts matching a query, by their words and tags. */
export function factMatches(q: string | null | undefined): SQL | undefined {
  return allTermsMatch(queryTerms(q), (p) => factFields(p));
}

/**
 * A list's `q` parameter: absent, or one string within the length bound. A
 * list refuses anything else rather than guessing (plan §Security: query
 * length is bounded, as Submissions does).
 */
export function parseFilterParam(raw: unknown): { ok: true; q: string | undefined } | { ok: false } {
  if (raw === undefined) return { ok: true, q: undefined };
  if (typeof raw !== "string" || raw.length > MAX_QUERY_LENGTH) return { ok: false };
  return { ok: true, q: raw.trim() === "" ? undefined : raw };
}

/** The selection a list's match count reads. */
export const COUNT = { n: sql<number>`count(*)::int` };

/**
 * How many items a filtered list holds, read beside its first page so the
 * filter can show a match count; null with no filter, or on a later page.
 */
export async function matchCount(
  filter: SQL | undefined,
  cursor: unknown,
  count: () => PromiseLike<{ n: number }[]>,
): Promise<number | null> {
  if (!filter || cursor) return null;
  const [row] = await count();
  return row?.n ?? 0;
}
