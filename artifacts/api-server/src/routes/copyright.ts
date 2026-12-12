/**
 * @purpose The copyright routes (launch Phase 9, increment 3). Public: the counter-notice page's two calls, reached by the single-purpose link in the poster's removal mail, needing no session and working from every account state. Admin (requireAdmin): the Copyright list with each notice's counter-notices, strike and the poster's strike standing ("third strike"); entering a notice or a counter-notice that came by email or post with its true receipt date; and the counter-notice decisions — accept (schedules restoration and sends it to the complainant), reject, sent by post, court action reported.
 * @subsystem community
 *
 * Plan docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md, *Copyright* and
 * *Security, Permissions, and Validation*: the counter-notice link is a
 * single-purpose token bound to one notice and grants nothing else; every
 * admin action is audited; nothing here destroys content.
 */
import { Router, type Request, type Response } from "express";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@workspace/db";
import { REPORT_TARGET_KINDS, type ContentReport } from "@workspace/db/schema";
import { requireAdmin } from "./admin";
import { checkSharedRateLimit } from "../lib/sharedRateLimiter";
import { ipFromRequest } from "../lib/transientRenderLog";
import { referenceFor } from "../lib/reports/mail";
import { ReportActionError, insertReportAudit } from "../lib/reports/common";
import { resolveTarget } from "../lib/reports/targets";
import { bounded, text, idParams } from "../lib/adminInputBounds";
import { Note, act, adminId, idParam, str } from "./reportRouteHelpers";
import { submitReport } from "../lib/reports/intake";
import { childSafetyHoldsTargetSql } from "../lib/reports/preservation";
import {
  acceptCounterNotice,
  counterNoticeContext,
  listNotices,
  type NoticeCursor,
  recordCounterPosted,
  rejectCounterNotice,
  reportCourtAction,
  strikeStanding,
  submitCounterNotice,
} from "../lib/reports/copyright";

const router = Router();

const HOUR = 3_600_000;
const COUNTER_NOTICE_LIMIT = { limit: 10, windowMs: HOUR } as const;

const affirmed = z.literal(true);

/** The counter-notice's elements, as the published Copyright policy lists them. */
const CounterFields = {
  name: z.string().trim().min(2).max(200),
  email: z.string().trim().toLowerCase().email().max(320),
  address: z.string().trim().min(5).max(500),
  phone: z.string().trim().min(5).max(40),
  signature: z.string().trim().min(2).max(200),
  material: z.string().trim().min(3).max(2000),
};

const CounterForm = z.object({
  token: z.string().min(10).max(200),
  ...CounterFields,
  mistake: affirmed,
  jurisdiction: affirmed,
  service: affirmed,
});

async function limited(req: Request, res: Response): Promise<boolean> {
  const r = await checkSharedRateLimit({ endpoint: "copyright.counter", ip: ipFromRequest(req) }, COUNTER_NOTICE_LIMIT);
  if (r.allowed) return false;
  res.status(429).json({ error: "Too many tries from here. Please try again later.", code: "RATE_LIMITED" });
  return true;
}

const NOT_FOUND = { error: "This link doesn't name a notice. Use the link in your email exactly as it was sent.", memberMessage: "This link doesn't name a notice. Use the link in your email exactly as it was sent." };

router.post("/copyright/counter-notice/lookup", async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "private, no-store");
  if (await limited(req, res)) return;
  const token = typeof req.body?.token === "string" ? req.body.token : "";
  const found = await counterNoticeContext(token);
  if (!found) { res.status(404).json(NOT_FOUND); return; }
  res.json(found.context);
});

router.post("/copyright/counter-notice", async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "private, no-store");
  if (await limited(req, res)) return;
  const parsed = CounterForm.safeParse(req.body ?? {});
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    res.status(400).json({ error: "Some of the form is missing or not filled in right.", memberMessage: "Some of the form is missing or not filled in right.", field: typeof field === "string" ? field : undefined });
    return;
  }
  const b = parsed.data;
  const found = await counterNoticeContext(b.token);
  if (!found) { res.status(404).json(NOT_FOUND); return; }
  try {
    await submitCounterNotice(found.noticeId, {
      name: b.name, email: b.email, address: b.address, phone: b.phone, signature: b.signature, material: b.material,
      receivedAt: new Date(), channel: "form", enteredBy: null,
    });
  } catch (err) {
    if (err instanceof ReportActionError) { res.status(err.status).json({ error: err.message }); return; }
    throw err;
  }
  res.status(201).json({ reference: found.context.reference });
});

// ─── Admin ──────────────────────────────────────────────────────────────────




const iso = (d: Date | null): string | null => d?.toISOString() ?? null;

/** Where a notice stands, from its report. */
function noticeStatus(r: ContentReport): "awaiting" | "accepted" | "rejected" {
  if (r.status !== "closed") return "awaiting";
  return r.resolution === "upheld" ? "accepted" : "rejected";
}

/** `?before=<receivedAt ISO>_<id>`: the page below that notice. */
function cursorParam(raw: unknown): NoticeCursor | null {
  if (typeof raw !== "string") return null;
  const m = /^(.{10,40})_(\d{1,16})$/.exec(raw);
  const at = m ? new Date(m[1]!) : null;
  return m && at && !Number.isNaN(at.getTime()) ? { receivedAt: at, id: Number(m[2]) } : null;
}

router.get("/admin/copyright", requireAdmin, bounded({
  query: z.strictObject({ before: text(100).optional() }),
}), async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const { rows, counters, strikes, next } = await listNotices(cursorParam(req.query["before"]));
  const nextBefore = next ? `${next.receivedAt.toISOString()}_${next.id}` : null;
  if (rows.length === 0) { res.json({ notices: [], nextBefore }); return; }
  const owners = rows.map((r) => str(r.report.targetSnapshot.ownerId)).filter((o): o is string => !!o);
  const targets = sql.join(rows.map((r) => sql`(${r.report.targetKind}, ${r.report.targetKey})`), sql`, `);
  const [standing, held] = await Promise.all([
    strikeStanding(owners),
    db.execute<{ k: string }>(sql`
      SELECT t.kind || ':' || t.key AS k FROM (VALUES ${targets}) AS t(kind, key)
      WHERE ${childSafetyHoldsTargetSql(sql`t.kind`, sql`t.key`)}`).then((r) => new Set(r.rows.map((x) => x.k))),
  ]);
  const strikeOf = new Map(strikes.map((x) => [x.noticeId, x]));
  const countersOf = new Map<number, typeof counters>();
  for (const c of counters) countersOf.set(c.noticeId, [...(countersOf.get(c.noticeId) ?? []), c]);
  res.json({
    notices: rows.map(({ notice, report }) => {
      const snap = report.targetSnapshot;
      const ownerId = str(snap.ownerId);
      const strike = strikeOf.get(notice.id);
      const hidden = held.has(`${report.targetKind}:${report.targetKey}`);
      return {
        id: notice.id,
        reportId: report.id,
        reference: referenceFor(report.id),
        receivedAt: notice.receivedAt.toISOString(),
        channel: notice.channel,
        enteredByAdmin: notice.enteredBy !== null,
        targetKind: report.targetKind,
        existed: snap.existed !== false,
        preview: hidden ? null : { text: str(snap.text), slug: str(snap.slug) },
        complainant: { name: report.reporterName, email: report.reporterEmail, address: str(report.form.address), phone: str(report.form.phone) },
        work: str(report.form.work),
        signature: str(report.form.signature),
        status: noticeStatus(report),
        decidedAt: iso(report.closedAt),
        strike: strike ? { struckAt: strike.struckAt.toISOString(), voidedAt: iso(strike.voidedAt) } : null,
        owner: ownerId ? { id: ownerId, ...(standing.get(ownerId) ?? { recent: 0, thirdStrike: false }) } : null,
        counterNotices: (countersOf.get(notice.id) ?? []).map((c) => ({
          id: c.id,
          receivedAt: c.receivedAt.toISOString(),
          channel: c.channel,
          name: c.name, email: c.email, address: c.address, phone: c.phone, signature: c.signature,
          material: str(c.statement.material),
          status: c.status,
          decidedAt: iso(c.decidedAt),
          decisionNote: c.decisionNote,
          forwardedAt: iso(c.forwardedAt),
          forwardedHow: c.forwardedHow,
          restoreAfter: iso(c.restoreAfter),
          restoreBy: iso(c.restoreBy),
          courtActionAt: iso(c.courtActionAt),
          courtActionNote: c.courtActionNote,
          restoredAt: iso(c.restoredAt),
          restoreNote: c.restoreNote,
        })),
      };
    }),
    nextBefore,
  });
});

/** A date David types for when an email or letter arrived: a calendar date or an instant, not in the future. */
const ReceivedAt = z.string().trim().min(8).max(40)
  .transform((s) => new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T12:00:00Z` : s))
  .refine((d) => !Number.isNaN(d.getTime()) && d.getTime() <= Date.now() + 60_000, "Give the date it arrived, not a future one.");

const EnteredNotice = z.object({
  kind: z.enum(REPORT_TARGET_KINDS),
  key: z.string().trim().min(1).max(300),
  channel: z.enum(["email", "post"]),
  receivedAt: ReceivedAt,
  name: z.string().trim().min(2).max(200),
  email: z.string().trim().toLowerCase().email().max(320).optional(),
  address: z.string().trim().min(5).max(500),
  phone: z.string().trim().max(40).optional(),
  work: z.string().trim().min(3).max(2000),
  signature: z.string().trim().min(2).max(200),
  details: z.string().trim().max(4000).optional(),
});

router.post("/admin/copyright/notices", requireAdmin, bounded({
  body: z.strictObject({
    kind: z.enum(REPORT_TARGET_KINDS).optional(),
    key: text(2000).optional(),
    channel: z.enum(["email", "post"]).optional(),
    receivedAt: text(100).optional(),
    name: text(1000).optional(),
    email: text(1000).optional(),
    address: text(5000).optional(),
    phone: text(500).optional(),
    work: text(10000).optional(),
    signature: text(1000).optional(),
    details: text(20000).optional(),
  }),
}), async (req, res) => {
  const parsed = EnteredNotice.safeParse(req.body ?? {});
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Fill in every required field.", field: typeof field === "string" ? field : undefined });
    return;
  }
  const b = parsed.data;
  const result = await submitReport({
    kind: b.kind, key: b.key, category: "copyright", intimate: false, details: b.details ?? null,
    // David checked the statements on the notice he received; the form records that he entered it.
    form: { address: b.address, phone: b.phone ?? null, work: b.work, signature: b.signature, goodFaith: true, accurate: true, enteredByAdmin: true },
    intake: "legal", reporterUserId: null, reporterName: b.name, reporterEmail: b.email ?? null,
    addressHash: null, networkHash: null,
    notice: { receivedAt: b.receivedAt, channel: b.channel, enteredBy: adminId(req) },
  }, req);
  if (result.outcome !== "received") { res.status(409).json({ error: "That notice was not recorded." }); return; }
  await insertReportAudit(db, {
    // The notice names the item as entered (a meme by its link); the member is read from the item it resolves to.
    kind: b.kind, key: (await resolveTarget(b.kind, b.key)).key,
    actorId: adminId(req), action: "copyright_notice_entered",
    detail: { reference: result.reference, kind: b.kind, key: b.key, channel: b.channel, receivedAt: b.receivedAt.toISOString() },
  });
  res.status(201).json({ reference: result.reference });
});

const EnteredCounter = z.object({
  ...CounterFields,
  email: CounterFields.email.optional(),
  channel: z.enum(["email", "post"]),
  receivedAt: ReceivedAt,
});

router.post("/admin/copyright/notices/:id/counter-notices", requireAdmin, bounded({
  params: idParams,
  body: z.strictObject({
    channel: z.enum(["email", "post"]).optional(),
    receivedAt: text(100).optional(),
    name: text(1000).optional(),
    email: text(1000).optional(),
    address: text(5000).optional(),
    phone: text(500).optional(),
    signature: text(1000).optional(),
    material: text(10000).optional(),
  }),
}), async (req, res) => {
  const id = idParam(req);
  const parsed = EnteredCounter.safeParse(req.body ?? {});
  if (id === null || !parsed.success) {
    const field = parsed.success ? undefined : parsed.error.issues[0]?.path[0];
    res.status(400).json({ error: parsed.success ? "Invalid request" : (parsed.error.issues[0]?.message ?? "Fill in every required field."), field: typeof field === "string" ? field : undefined });
    return;
  }
  const b = parsed.data;
  await act(res, async () => ({
    counterNoticeId: await submitCounterNotice(id, {
      name: b.name, email: b.email ?? null, address: b.address, phone: b.phone, signature: b.signature, material: b.material,
      receivedAt: b.receivedAt, channel: b.channel, enteredBy: adminId(req),
    }),
  }));
});


function counterAction(path: string, run: (id: number, adminId: string, note: string | null) => Promise<unknown>): void {
  router.post(`/admin/copyright/counter-notices/:id/${path}`, requireAdmin, bounded({
    params: idParams,
    body: z.strictObject({ note: text(10000).optional() }),
  }), async (req, res) => {
    const id = idParam(req);
    const b = Note.safeParse(req.body ?? {});
    if (id === null || !b.success) { res.status(400).json({ error: "Invalid request" }); return; }
    await act(res, () => run(id, adminId(req), b.data.note ?? null));
  });
}

counterAction("accept", acceptCounterNotice);
counterAction("reject", rejectCounterNotice);
counterAction("posted", (id, admin) => recordCounterPosted(id, admin));

router.post("/admin/copyright/counter-notices/:id/court-action", requireAdmin, bounded({
  params: idParams,
  body: z.strictObject({ note: text(10000).optional() }),
}), async (req, res) => {
  const id = idParam(req);
  const b = z.object({ note: z.string().trim().min(3).max(2000) }).safeParse(req.body ?? {});
  if (id === null || !b.success) { res.status(400).json({ error: "Say what was reported: who filed, and where." }); return; }
  await act(res, () => reportCourtAction(id, adminId(req), b.data.note));
});

export default router;
