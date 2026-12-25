/**
 * @purpose What a member's Content and safety tab shows (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 4, "Pictures and Overhypes"): their pictures, uploads and Overhypes, read-only and newest first, each with its state — live items with an address the console reads through an admin route, and every other state (deleted, quarantined, held or preserved, restricted, rejected, a friend's temporary upload) as a line without one; picture attempts that are in progress or failed, each with what happened to its credit; counts of what they have made and done; and the safety records about them — reports about their content and by them, copyright strikes, quarantine records and child-safety cases — each linking to the page that owns it. Every list pages with a total; reads only.
 * @subsystem legal-safety
 *
 * The image boundary (plan, "Two boundaries") is decided here, once: an item
 * gets an image address only while `itemStateSql` reads `live`, and the admin
 * image route serves an item's bytes only when the same expression reads `live`
 * for it at the moment of the request. Quarantined, restricted, held and
 * preserved content never reaches the console through this tab.
 */
import { sql, type SQL } from "drizzle-orm";
import { db } from "@workspace/db";
import { imagePromptAttemptsTable, type ReportTargetKind } from "@workspace/db/schema";
import type { Page } from "./adminMemberBilling";
import { pictureHasLedgerRow } from "./credits/pictures";
import { memberFailureWords } from "./memberPictures/failures";
import { childSafetyHoldsTargetSql } from "./reports/preservation";
import { restrictedSql } from "./reports/restrictions";

/** Each list's page; Show more reads the next. */
export const CONTENT_LIST_PAGE = 25;

type Reader<T> = (userId: string, offset: number, limit: number) => Promise<Page<T>>;

/** The three kinds of stored picture a member owns, by their report-target kind. */
export const CONTENT_KINDS = ["ai_image", "photo", "overhype"] as const;
export type ContentKind = (typeof CONTENT_KINDS)[number];

export function isContentKind(v: string): v is ContentKind {
  return (CONTENT_KINDS as readonly string[]).includes(v);
}

/**
 * Where an item stands, in priority order: what governs it most comes first,
 * so a quarantined item that was also deleted reads `quarantined`.
 * `live` is the only state with an image.
 */
export type ItemState = "quarantined" | "child_safety" | "preserved" | "restricted" | "rejected" | "deleted" | "friend" | "live";

/** Each kind's table, its owner column, its key and its own quarantine and rejection terms (aliased `t`). */
const KIND_SQL: Record<ContentKind, { from: SQL; owner: SQL; key: SQL; quarantined: SQL; rejected: SQL; friend: SQL }> = {
  ai_image: {
    from: sql`user_ai_images t`, owner: sql`t.user_id`, key: sql`t.id::text`,
    quarantined: sql`false`, rejected: sql`false`, friend: sql`false`,
  },
  photo: {
    from: sql`upload_image_metadata t`, owner: sql`t.user_id`, key: sql`t.object_path`,
    // A known-material match quarantines an upload (lib/myContent.ts, uploadNotQuarantined).
    quarantined: sql`t.arachnid_match_type IS NOT NULL`, rejected: sql`false`, friend: sql`t.purpose IS NOT NULL`,
  },
  overhype: {
    from: sql`overhypes t`, owner: sql`t.created_by_id`, key: sql`t.id::text`,
    quarantined: sql`t.status = 'quarantined'`, rejected: sql`t.status = 'rejected'`, friend: sql`false`,
  },
};

/** The item's state, as a selected text column over KIND_SQL's `t`. */
function itemStateSql(kind: ContentKind): SQL<ItemState> {
  const k = KIND_SQL[kind];
  const kindText = sql`${kind}::text`;
  return sql<ItemState>`CASE
    WHEN ${k.quarantined} THEN 'quarantined'
    WHEN ${childSafetyHoldsTargetSql(kindText, k.key)} THEN 'child_safety'
    WHEN EXISTS (SELECT 1 FROM preservation_claims pc WHERE pc.target_kind = ${kindText} AND pc.target_key = ${k.key} AND pc.released_at IS NULL) THEN 'preserved'
    WHEN ${restrictedSql(kind satisfies ReportTargetKind, k.key)} THEN 'restricted'
    WHEN ${k.rejected} THEN 'rejected'
    WHEN t.deleted_at IS NOT NULL THEN 'deleted'
    WHEN ${k.friend} THEN 'friend'
    ELSE 'live' END`;
}

/** The address the console reads a live item's picture from: the admin route, never the object's own. */
export function adminImageUrl(memberId: string, kind: ContentKind, key: string): string {
  return `/api/admin/users/${encodeURIComponent(memberId)}/content/image?kind=${kind}&key=${encodeURIComponent(key)}`;
}

/** Whether `key` is this member's item of `kind` and its state is `live` now: the image route's one test. */
export async function itemIsLiveFor(memberId: string, kind: ContentKind, key: string): Promise<boolean> {
  const k = KIND_SQL[kind];
  const r = await db.execute<{ state: ItemState }>(sql`
    SELECT ${itemStateSql(kind)} AS state FROM ${k.from} WHERE ${k.owner} = ${memberId} AND ${k.key} = ${key} LIMIT 1`);
  return r.rows[0]?.state === "live";
}

export interface ContentItem {
  key: string;
  state: ItemState;
  createdAt: string;
  deletedAt: string | null;
  /** Present only while `state` is `live`. */
  imageUrl: string | null;
  /** The public page, when it has one and is live. */
  slug: string | null;
  isPublic: boolean | null;
  /** What it is: an AI Image's type, an upload's role, an Overhype's template. */
  note: string | null;
  /** The report holding or hiding it, when one does: the Reports page's own link. */
  reportId: number | null;
}

/** Each kind's extra columns over `t`: its public slug, whether it is public, and a short note. */
const EXTRA: Record<ContentKind, { slug: SQL; isPublic: SQL; note: SQL; where: SQL }> = {
  ai_image: { slug: sql`t.permalink_slug`, isPublic: sql`t.is_public`, note: sql`t.image_type`, where: sql`true` },
  // Derived copies (a framing transform) are the member's upload made again, not another upload.
  photo: {
    slug: sql`NULL::text`, isPublic: sql`NULL::boolean`,
    note: sql`CASE WHEN t.is_profile THEN 'profile' WHEN t.purpose = 'friend' THEN 'friend' ELSE NULL END`,
    where: sql`t.transform IS NULL`,
  },
  overhype: { slug: sql`t.permalink_slug`, isPublic: sql`t.is_public`, note: sql`t.template_id`, where: sql`true` },
};

function itemsReader(kind: ContentKind): Reader<ContentItem> {
  const k = KIND_SQL[kind];
  const x = EXTRA[kind];
  type R = { key: string; state: ItemState; created_at: Date | string; deleted_at: Date | string | null; slug: string | null; is_public: boolean | null; note: string | null; report_id: string | number | null };
  return (userId, offset, limit) => pagedRows<R, ContentItem>({
    select: sql`${k.key} AS key, ${itemStateSql(kind)} AS state, t.created_at, t.deleted_at, ${x.slug} AS slug, ${x.isPublic} AS is_public, ${x.note} AS note,
      COALESCE(
        (SELECT pc.report_id FROM preservation_claims pc WHERE pc.target_kind = ${kind} AND pc.target_key = ${k.key} AND pc.released_at IS NULL ORDER BY pc.id DESC LIMIT 1),
        (SELECT cr.report_id FROM content_restrictions cr WHERE cr.target_kind = ${kind} AND cr.target_key = ${k.key} AND cr.lifted_at IS NULL AND cr.report_id IS NOT NULL ORDER BY cr.id DESC LIMIT 1)
      ) AS report_id`,
    from: k.from, where: sql`${k.owner} = ${userId} AND ${x.where}`, order: sql`t.created_at DESC, ${k.key} DESC`,
  }, offset, limit, (r) => {
    const live = r.state === "live";
    return {
      key: r.key, state: r.state, createdAt: iso(r.created_at)!, deletedAt: iso(r.deleted_at),
      imageUrl: live ? adminImageUrl(userId, kind, r.key) : null,
      slug: live ? r.slug : null, isPublic: r.is_public, note: r.note, reportId: r.report_id == null ? null : Number(r.report_id),
    };
  });
}

function iso(v: Date | string | null): string | null {
  return v == null ? null : new Date(v).toISOString();
}

type Row = Record<string, unknown>;

/**
 * One page of `select` over `from` and `where`, in `order`, with its total:
 * one query when the first page holds every row, a count beside it otherwise.
 */
async function pagedRows<R extends Row, T>(
  q: { select: SQL; from: SQL; where: SQL; order: SQL },
  offset: number, limit: number, map: (r: R) => T,
): Promise<Page<T>> {
  const { rows } = await db.execute<R>(sql`SELECT ${q.select} FROM ${q.from} WHERE ${q.where} ORDER BY ${q.order} LIMIT ${limit} OFFSET ${offset}`);
  const total = offset === 0 && rows.length < limit ? rows.length
    : (await db.execute<{ total: number }>(sql`SELECT count(*)::int AS total FROM ${q.from} WHERE ${q.where}`)).rows[0]?.total ?? 0;
  return { rows: (rows as R[]).map(map), total, offset, limit };
}

// ── Picture attempts ─────────────────────────────────────────────────────────

export interface PictureAttempt {
  id: number;
  status: "in_progress" | "failed";
  reason: string | null;
  errorCode: string | null;
  /** What happened to its credit: spent and returned, spent and kept, or none taken. */
  credit: "returned" | "spent" | "none";
  createdAt: string;
  updatedAt: string;
}

/**
 * Their own picture requests (a member request id) that produced no picture:
 * still in progress, or failed (an error, or a credit returned). Delivered
 * ones are the Pictures list.
 */
const attempts: Reader<PictureAttempt> = (userId, offset, limit) => pagedRows<{ id: string | number; error: string | null; error_code: string | null; spent: boolean; returned: boolean; created_at: Date | string; updated_at: Date | string }, PictureAttempt>({
  select: sql`image_prompt_attempts.id, error, error_code, ${pictureHasLedgerRow("picture_spend", imagePromptAttemptsTable.id)} AS spent,
    ${pictureHasLedgerRow("picture_return", imagePromptAttemptsTable.id)} AS returned, created_at, updated_at`,
  from: sql`image_prompt_attempts`,
  where: sql`user_id = ${userId} AND member_request_id IS NOT NULL AND generated_image_object_path IS NULL
    AND NOT EXISTS (SELECT 1 FROM user_ai_images u WHERE u.attempt_id = image_prompt_attempts.id)`,
  order: sql`created_at DESC, image_prompt_attempts.id DESC`,
}, offset, limit, (r) => {
  const failed = r.error != null || r.returned;
  return {
    id: Number(r.id),
    status: failed ? "failed" : "in_progress",
    reason: failed ? memberFailureWords(r.error_code) : null,
    errorCode: r.error_code,
    credit: r.returned ? "returned" : r.spent ? "spent" : "none",
    createdAt: iso(r.created_at)!, updatedAt: iso(r.updated_at)!,
  };
});

// ── Safety records ───────────────────────────────────────────────────────────

export interface ReportLine {
  id: number;
  category: string;
  targetKind: string;
  status: string;
  resolution: string | null;
  createdAt: string;
  closedAt: string | null;
}

function reportsReader(where: (userId: string) => SQL): Reader<ReportLine> {
  return (userId, offset, limit) => pagedRows<{ id: string | number; category: string; target_kind: string; status: string; resolution: string | null; created_at: Date | string; closed_at: Date | string | null }, ReportLine>({
    select: sql`r.id, r.category, r.target_kind, r.status, r.resolution, r.created_at, r.closed_at`,
    from: sql`content_reports r`, where: where(userId), order: sql`r.created_at DESC, r.id DESC`,
  }, offset, limit, (r) => ({
    id: Number(r.id), category: r.category, targetKind: r.target_kind, status: r.status, resolution: r.resolution,
    createdAt: iso(r.created_at)!, closedAt: iso(r.closed_at),
  }));
}

/** Reports about their content: the owner the report recorded when it arrived (lib/reports/intake.ts). */
const reportsAbout = reportsReader((userId) => sql`r.target_snapshot->>'ownerId' = ${userId}`);
/**
 * Reports they made while signed in: a member report names them in
 * `reporter_user_id`; a legal one (copyright, a minor, about me) keeps that
 * column empty and names the signed-in account in its form (lib/reports/intake.ts).
 */
const reportsBy = reportsReader((userId) => sql`(r.reporter_user_id = ${userId} OR (r.intake = 'legal' AND r.form->>'signedInAs' = ${userId}))`);

export interface StrikeLine { id: number; reportId: number; struckAt: string; voidedAt: string | null; voidReason: string | null }

/** Copyright strikes against them, each with the notice's report. */
const strikes: Reader<StrikeLine> = (userId, offset, limit) => pagedRows<{ id: string | number; report_id: string | number; struck_at: Date | string; voided_at: Date | string | null; void_reason: string | null }, StrikeLine>({
  select: sql`s.id, n.report_id, s.struck_at, s.voided_at, s.void_reason`,
  from: sql`copyright_strikes s JOIN copyright_notices n ON n.id = s.notice_id`,
  where: sql`s.user_id = ${userId}`, order: sql`s.struck_at DESC, s.id DESC`,
}, offset, limit, (r) => ({ id: Number(r.id), reportId: Number(r.report_id), struckAt: iso(r.struck_at)!, voidedAt: iso(r.voided_at), voidReason: r.void_reason }));

export interface QuarantineLine { id: number; source: string; classification: string | null; contentOrigin: string | null; createdAt: string; deletedAt: string | null; caseId: number | null }

/** Quarantine records naming them, each with the child-safety case it opened, if any. Never the evidence. */
const quarantines: Reader<QuarantineLine> = (userId, offset, limit) => pagedRows<{ id: string | number; source: string; classification: string | null; content_origin: string | null; created_at: Date | string; deleted_at: Date | string | null; case_id: string | number | null }, QuarantineLine>({
  select: sql`q.id, q.source, q.classification, q.content_origin, q.created_at, q.deleted_at,
    (SELECT min(n.id) FROM ncmec_reports n WHERE n.quarantine_id = q.id) AS case_id`,
  from: sql`quarantined_overhypes q`, where: sql`q.user_id = ${userId}`, order: sql`q.created_at DESC, q.id DESC`,
}, offset, limit, (r) => ({
  id: Number(r.id), source: r.source, classification: r.classification, contentOrigin: r.content_origin,
  createdAt: iso(r.created_at)!, deletedAt: iso(r.deleted_at), caseId: r.case_id == null ? null : Number(r.case_id),
}));

export interface CaseLine { id: number; status: string; createdAt: string; finishedAt: string | null }

/** Child-safety cases naming them. Never the evidence. */
const cases: Reader<CaseLine> = (userId, offset, limit) => pagedRows<{ id: string | number; submission_status: string; created_at: Date | string; finished_at: Date | string | null }, CaseLine>({
  select: sql`n.id, n.submission_status, n.created_at, n.finished_at`,
  from: sql`ncmec_reports n`, where: sql`n.user_id = ${userId}`, order: sql`n.created_at DESC, n.id DESC`,
}, offset, limit, (r) => ({ id: Number(r.id), status: r.submission_status, createdAt: iso(r.created_at)!, finishedAt: iso(r.finished_at) }));

// ── Counts ───────────────────────────────────────────────────────────────────

export interface ContentCounts {
  submissionsPending: number;
  submissionsRejected: number;
  facts: number;
  comments: number;
  reactions: number;
  shares: number;
  someonePermissions: number;
}

async function counts(userId: string): Promise<ContentCounts> {
  const r = await db.execute<{ [K in keyof ContentCounts]: number }>(sql`SELECT
    (SELECT count(*)::int FROM pending_reviews WHERE submitted_by_id = ${userId} AND status = 'pending') AS "submissionsPending",
    (SELECT count(*)::int FROM pending_reviews WHERE submitted_by_id = ${userId} AND status = 'rejected') AS "submissionsRejected",
    (SELECT count(*)::int FROM facts WHERE submitted_by_id = ${userId} AND (is_active OR approved_at IS NOT NULL)) AS facts,
    (SELECT count(*)::int FROM comments WHERE author_id = ${userId}) AS comments,
    (SELECT count(*)::int FROM reactions WHERE user_id = ${userId}) AS reactions,
    (SELECT count(*)::int FROM share_intents WHERE user_id = ${userId}) AS shares,
    (SELECT count(*)::int FROM someone_permission_events WHERE user_id = ${userId}) AS "someonePermissions"`);
  const row = r.rows[0];
  return {
    submissionsPending: row?.submissionsPending ?? 0, submissionsRejected: row?.submissionsRejected ?? 0, facts: row?.facts ?? 0,
    comments: row?.comments ?? 0, reactions: row?.reactions ?? 0, shares: row?.shares ?? 0, someonePermissions: row?.someonePermissions ?? 0,
  };
}

// ── The tab's read, and its lists by name ────────────────────────────────────

const pictures = itemsReader("ai_image");
const uploads = itemsReader("photo");
const overhypes = itemsReader("overhype");

/** Every paged list of the Content and safety tab, by the name its route takes. */
export const CONTENT_LISTS = {
  pictures, uploads, overhypes, attempts,
  "reports-about": reportsAbout, "reports-by": reportsBy, strikes, quarantines, cases,
} satisfies Record<string, Reader<unknown>>;

export async function readMemberContent(userId: string) {
  const first = <T>(r: Reader<T>) => r(userId, 0, CONTENT_LIST_PAGE);
  const [p, u, m, a, about, by, s, q, c, n] = await Promise.all([
    first(pictures), first(uploads), first(overhypes), first(attempts),
    first(reportsAbout), first(reportsBy), first(strikes), first(quarantines), first(cases), counts(userId),
  ]);
  return { pictures: p, uploads: u, overhypes: m, attempts: a, reportsAbout: about, reportsBy: by, strikes: s, quarantines: q, cases: c, counts: n };
}
