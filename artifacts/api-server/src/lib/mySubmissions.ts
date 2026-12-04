/**
 * @purpose The submitter's own view of what they submitted for moderation (plan PLAN_LIBRARY_SUBMISSIONS.md): one identity per submission, one status each — Under Review, Approved & Live, Declined, No longer live — and the counts, search and pages the Library's Submissions tab reads, all from the same predicates so they cannot disagree.
 * @subsystem public-site
 */
import { db } from "@workspace/db";
import { commentsTable, factsTable, pendingReviewsTable } from "@workspace/db/schema";
import { commentVisible } from "./comments/visibility";
import { rowRestricted } from "./reports/restrictions";
import type { Page } from "./myContent";
import { likeContains } from "./sqlLike";
import { and, asc, desc, eq, sql, type AnyColumn, type SQL } from "drizzle-orm";

export type SubmissionType = "facts" | "comments";
export type SubmissionStatus = "review" | "live" | "declined" | "gone";
type StatusCounts = Record<SubmissionStatus, number>;
type TypeCounts = Record<SubmissionType, StatusCounts>;

const r = pendingReviewsTable;
const f = factsTable;
const c = commentsTable;

// ── Identity and classification ────────────────────────────────────
//
// A fact submission is exactly one of: a fact the person submitted that was
// approved (or is live, which implies it), whatever reviews sit behind it; or
// a review the person submitted that is still pending or was rejected. An
// approved review is never listed (its fact is), and a never-approved staging
// fact is never listed (its review is). One comment is one submission.

/** The person's reviews that stand as submissions: pending or rejected. */
function reviewScope(userId: string): SQL {
  return and(eq(r.submittedById, userId), sql`${r.status} IN ('pending', 'rejected')`)!;
}

/** The person's facts that stand as submissions: approved, live or not. */
function factScope(userId: string): SQL {
  return and(eq(f.submittedById, userId), sql`(${f.isActive} OR ${f.approvedAt} IS NOT NULL)`)!;
}

function commentScope(userId: string): SQL {
  return eq(c.authorId, userId);
}

const REVIEW_STATUS = {
  review: sql`${r.status} = 'pending'`,
  declined: sql`${r.status} = 'rejected'`,
} as const;

const FACT_STATUS = {
  live: sql`${f.isActive}`,
  gone: sql`NOT ${f.isActive}`,
} as const;

/** Visible on the site, wherever its fact stands: approved and not restricted. */
const commentApprovedVisible = commentVisible();
const commentDeclined = sql`${c.status} = 'rejected'`;

/**
 * A comment's status. Under Review is written as "everything else", so the
 * four are total and disjoint by construction: an unrecognised status, or an
 * approved comment a report keeps hidden, can never read as live.
 */
const COMMENT_STATUS: Record<SubmissionStatus, SQL> = {
  declined: commentDeclined,
  live: sql`(${commentApprovedVisible} AND ${f.isActive})`,
  gone: sql`(${commentApprovedVisible} AND NOT ${f.isActive})`,
  review: sql`NOT (${commentDeclined} OR ${commentApprovedVisible})`,
};

// ── Search ─────────────────────────────────────────────────────────

/** At most this many words are matched; the rest of a long search is ignored. */
const MAX_TERMS = 8;

/**
 * The words of a search as LIKE patterns that match literally. A leading "#"
 * is dropped, so "#chin" and "chin" find the same.
 */
function searchTerms(q: string | undefined): string[] {
  if (!q) return [];
  return q
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/^#+/, ""))
    .filter((w) => w.length > 0)
    .slice(0, MAX_TERMS)
    .map(likeContains);
}

// Every term must appear. With no terms, `and()` is undefined: no filter.

/** In the fact's saved wording or one of its hashtags. */
function reviewSearch(terms: string[]): SQL | undefined {
  return and(...terms.map((p) => sql`(${r.submittedText} ILIKE ${p} OR EXISTS (
    SELECT 1 FROM jsonb_array_elements_text(coalesce(${r.hashtags}, '[]'::jsonb)) AS h(name) WHERE h.name ILIKE ${p}))`));
}

function factSearch(terms: string[]): SQL | undefined {
  return and(...terms.map((p) => sql`(${f.text} ILIKE ${p} OR EXISTS (
    SELECT 1 FROM fact_hashtags fh JOIN hashtags h ON h.id = fh.hashtag_id
     WHERE fh.fact_id = ${f.id} AND h.name ILIKE ${p}))`));
}

function commentSearch(terms: string[]): SQL | undefined {
  return and(...terms.map((p) => sql`${c.text} ILIKE ${p}`));
}

// ── Counts ─────────────────────────────────────────────────────────
//
// One pass per table counts each status, and, with a search, each status's
// matches beside it, from the same predicates the lists use.

const n = (...parts: (SQL | undefined)[]) => sql<number>`(count(*) FILTER (WHERE ${and(...parts) ?? sql`true`}))::int`;

type Pair = { totals: StatusCounts; matches: StatusCounts };

async function countFacts(userId: string, terms: string[]): Promise<Pair> {
  const rs = reviewSearch(terms);
  const fs = factSearch(terms);
  const [[reviews], [facts]] = await Promise.all([
    db.select({
      review: n(REVIEW_STATUS.review), declined: n(REVIEW_STATUS.declined),
      reviewMatch: n(REVIEW_STATUS.review, rs), declinedMatch: n(REVIEW_STATUS.declined, rs),
    }).from(r).where(reviewScope(userId)),
    db.select({
      live: n(FACT_STATUS.live), gone: n(FACT_STATUS.gone),
      liveMatch: n(FACT_STATUS.live, fs), goneMatch: n(FACT_STATUS.gone, fs),
    }).from(f).where(factScope(userId)),
  ]);
  return {
    totals: { review: reviews!.review, live: facts!.live, declined: reviews!.declined, gone: facts!.gone },
    matches: { review: reviews!.reviewMatch, live: facts!.liveMatch, declined: reviews!.declinedMatch, gone: facts!.goneMatch },
  };
}

async function countComments(userId: string, terms: string[]): Promise<Pair> {
  const s = commentSearch(terms);
  const [row] = await db.select({
    review: n(COMMENT_STATUS.review), live: n(COMMENT_STATUS.live),
    declined: n(COMMENT_STATUS.declined), gone: n(COMMENT_STATUS.gone),
    reviewMatch: n(COMMENT_STATUS.review, s), liveMatch: n(COMMENT_STATUS.live, s),
    declinedMatch: n(COMMENT_STATUS.declined, s), goneMatch: n(COMMENT_STATUS.gone, s),
  }).from(c).innerJoin(f, eq(c.factId, f.id)).where(commentScope(userId));
  return {
    totals: { review: row!.review, live: row!.live, declined: row!.declined, gone: row!.gone },
    matches: { review: row!.reviewMatch, live: row!.liveMatch, declined: row!.declinedMatch, gone: row!.goneMatch },
  };
}

/** Totals per type and status, and with a search term, the matches too. */
export async function countMySubmissions(userId: string, q?: string): Promise<{ totals: TypeCounts; matches: TypeCounts | null }> {
  const terms = searchTerms(q);
  const [facts, comments] = await Promise.all([countFacts(userId, terms), countComments(userId, terms)]);
  return {
    totals: { facts: facts.totals, comments: comments.totals },
    matches: terms.length ? { facts: facts.matches, comments: comments.matches } : null,
  };
}

// ── Pages ──────────────────────────────────────────────────────────

/** The cursor: the last row's sort date, at full precision, and its id. */
function encodeCursor(key: string, id: number): string {
  return Buffer.from(JSON.stringify([key, id])).toString("base64url");
}

function decodeCursor(cursor: string | undefined): [string, number] | null {
  if (!cursor) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (
      Array.isArray(parsed) && parsed.length === 2 &&
      typeof parsed[0] === "string" && !Number.isNaN(Date.parse(parsed[0])) &&
      Number.isSafeInteger(parsed[1])
    ) {
      return parsed as [string, number];
    }
  } catch { /* an unreadable cursor reads as the first page */ }
  return null;
}

/** Rows after the cursor in the list's own order, (date, id) descending or ascending. */
function afterCursor(key: SQL, id: AnyColumn, cursor: [string, number] | null, oldest: boolean): SQL | undefined {
  if (!cursor) return undefined;
  return oldest
    ? sql`(${key}, ${id}) > (${cursor[0]}::timestamptz, ${cursor[1]})`
    : sql`(${key}, ${id}) < (${cursor[0]}::timestamptz, ${cursor[1]})`;
}

export type FactRow = typeof factsTable.$inferSelect;

/** One submission as listed. A live fact carries its row, for the full fact card. */
export type SubmissionRow =
  | {
      kind: "review"; id: number; text: string; hashtags: string[]; createdAt: string;
      decidedAt: string | null; progress: "first_look" | "preparing" | null;
      reason: string | null; teamNote: string | null;
    }
  | { kind: "fact"; id: number; text: string; createdAt: string; decidedAt: string | null; row: FactRow }
  | { kind: "fact_gone"; id: number; text: string; hashtags: string[]; createdAt: string; decidedAt: string | null }
  | {
      kind: "comment"; id: number; text: string; createdAt: string;
      factId: number; factText: string; factLive: boolean; hidden: boolean; teamNote: string | null;
    };

interface ListOptions {
  type: SubmissionType;
  status: SubmissionStatus;
  q?: string;
  oldest: boolean;
  cursor?: string;
  limit: number;
}

const iso = (key: string | null) => (key ? new Date(key).toISOString() : null);

/** A page from rows fetched one past the limit, its cursor taken from the last row kept. */
function toPage<R extends { key: string; id: number }, T>(rows: R[], limit: number, toItem: (row: R) => T): Page<T> {
  const kept = rows.slice(0, limit);
  const last = kept[kept.length - 1];
  return { items: kept.map(toItem), nextCursor: rows.length > limit && last ? encodeCursor(last.key, last.id) : null };
}

/** One page of the person's submissions of one type in one status. */
export async function listMySubmissions(userId: string, opts: ListOptions): Promise<Page<SubmissionRow>> {
  const terms = searchTerms(opts.q);
  const cursor = decodeCursor(opts.cursor);
  const dir = opts.oldest ? asc : desc;
  /** The list's own order, (date, id), and where the cursor left off in it. */
  const window = (key: SQL, id: AnyColumn) => ({
    after: afterCursor(key, id, cursor, opts.oldest),
    order: [dir(key), dir(id)] as const,
  });

  if (opts.type === "facts" && (opts.status === "review" || opts.status === "declined")) {
    // Under Review is ordered by when it was sent; Declined by when it was
    // declined (when it was sent, where no decision date was recorded).
    const declined = opts.status === "declined";
    const key = declined ? sql`coalesce(${r.reviewedAt}, ${r.createdAt})` : sql`${r.createdAt}`;
    const w = window(key, r.id);
    const rows = await db.select({
      key: sql<string>`(${key})::text`,
      id: r.id, text: r.submittedText, hashtags: r.hashtags, createdAt: r.createdAt,
      reviewedAt: r.reviewedAt, workflowStage: r.workflowStage, reason: r.reason, adminNote: r.adminNote,
    })
      .from(r)
      .where(and(reviewScope(userId), REVIEW_STATUS[opts.status], reviewSearch(terms), w.after))
      .orderBy(...w.order)
      .limit(opts.limit + 1);
    return toPage(rows, opts.limit, (row): SubmissionRow => ({
      kind: "review",
      id: row.id,
      text: row.text,
      hashtags: row.hashtags ?? [],
      createdAt: row.createdAt.toISOString(),
      decidedAt: declined ? (row.reviewedAt?.toISOString() ?? null) : null,
      // The step name stays on the server: a first look, or past it and
      // being prepared. Neither promises publication.
      progress: declined ? null : row.workflowStage === "triage" ? "first_look" : "preparing",
      // Before a decline both columns hold the moderator's unsaved draft,
      // which is not the submitter's to read (Issue #1057).
      reason: declined ? (row.reason ?? null) : null,
      teamNote: declined ? (row.adminNote ?? null) : null,
    }));
  }

  if (opts.type === "facts") {
    const live = opts.status === "live";
    const key = sql`coalesce(${f.approvedAt}, ${f.createdAt})`;
    const w = window(key, f.id);
    const rows = await db.select({ key: sql<string>`(${key})::text`, id: f.id, row: f })
      .from(f)
      .where(and(factScope(userId), live ? FACT_STATUS.live : FACT_STATUS.gone, factSearch(terms), w.after))
      .orderBy(...w.order)
      .limit(opts.limit + 1);
    const tags = live ? new Map<number, string[]>() : await hashtagsOf(rows.slice(0, opts.limit).map((k) => k.id));
    return toPage(rows, opts.limit, ({ key: k, row }): SubmissionRow => {
      const base = { id: row.id, text: row.text, createdAt: row.createdAt.toISOString(), decidedAt: iso(k) };
      return live ? { kind: "fact", ...base, row } : { kind: "fact_gone", ...base, hashtags: tags.get(row.id) ?? [] };
    });
  }

  const key = sql`${c.createdAt}`;
  const w = window(key, c.id);
  const rows = await db.select({
    key: sql<string>`(${key})::text`,
    id: c.id, text: c.text, createdAt: c.createdAt, status: c.status, restricted: rowRestricted("comment"),
    flagReason: c.flagReason, factId: c.factId, factText: f.text, factLive: f.isActive,
  })
    .from(c)
    .innerJoin(f, eq(c.factId, f.id))
    .where(and(commentScope(userId), COMMENT_STATUS[opts.status], commentSearch(terms), w.after))
    .orderBy(...w.order)
    .limit(opts.limit + 1);
  return toPage(rows, opts.limit, (row): SubmissionRow => ({
    kind: "comment",
    id: row.id,
    text: row.text,
    createdAt: row.createdAt.toISOString(),
    factId: row.factId,
    factText: row.factText,
    factLive: row.factLive,
    hidden: row.status === "approved" && row.restricted,
    // On a declined comment this is the moderator's note to the author; on
    // any other it can be an automated flag's explanation, not theirs.
    teamNote: row.status === "rejected" ? (row.flagReason ?? null) : null,
  }));
}

async function hashtagsOf(factIds: number[]): Promise<Map<number, string[]>> {
  const out = new Map<number, string[]>();
  if (!factIds.length) return out;
  const rows = await db.execute<{ fact_id: number; name: string }>(sql`
    SELECT fh.fact_id, h.name FROM fact_hashtags fh JOIN hashtags h ON h.id = fh.hashtag_id
     WHERE fh.fact_id IN (${sql.join(factIds.map((id) => sql`${id}`), sql`, `)})
     ORDER BY h.name`);
  for (const row of rows.rows) {
    const list = out.get(row.fact_id) ?? [];
    list.push(row.name);
    out.set(row.fact_id, list);
  }
  return out;
}
