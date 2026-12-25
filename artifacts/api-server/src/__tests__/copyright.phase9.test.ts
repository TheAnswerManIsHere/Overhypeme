/**
 * @purpose Launch Phase 9, increment 3 (plan docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md, *Testing Plan*; Issue #1551): copyright notices, counter-notices, scheduled restoration and strikes, each invariant with its negative case — restoration date arithmetic across weekends and federal holidays counted from receipt (a notice entered late included), court action cancelling, restoration voiding the strike and lifting only its own restriction, the strike window, the counter-notice link working signed out, and nothing destroyed.
 * @subsystem community
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import type { Request } from "express";

import { db } from "@workspace/db";
import {
  commentsTable, contentReportsTable, contentRestrictionsTable, copyrightCounterNoticesTable, copyrightNoticesTable,
  copyrightStrikesTable, factsTable, overhypesTable, usersTable,
} from "@workspace/db/schema";
import { and, eq, inArray, isNull, like, sql } from "drizzle-orm";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";

import reportsRouter from "../routes/reports.js";
import copyrightRouter from "../routes/copyright.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { photoBackgrounds, solidJpeg } from "./helpers/photoBackground.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { postComment } from "../lib/comments/lifecycle.js";
import { submitReport, type ReportSubmission } from "../lib/reports/intake.js";
import { isRestricted, placeRestriction } from "../lib/reports/restrictions.js";
import { dismissReport, upholdReport } from "../lib/reports/actions.js";
import {
  acceptCounterNotice, hashCounterToken, listNotices, removalMailer, rejectCounterNotice, reportCourtAction, restoreCounterNotice,
  runCopyrightRestorations, strikeStanding, submitCounterNotice, type CounterSubmission,
} from "../lib/reports/copyright.js";
import { addBusinessDays, isBusinessDay, isFederalHoliday, restorationWindow } from "../lib/reports/businessDays.js";
import { removalMail, counterForwardMail, restoredOwnerMail, restoredComplainantMail, type RestoredState } from "../lib/reports/copyrightMail.js";
import { ownerNoticeEmail } from "../lib/reports/mail.js";
import { rejectComment } from "../lib/comments/lifecycle.js";
import { runReportsUpkeep, CONTACT_RETENTION_MS } from "../jobs/reportsUpkeep.js";
import { RECURRING_TASKS } from "../lib/recurringTasks.js";
import { openReportCounts } from "../lib/reports/counts.js";

const PREFIX = "t-p9cr-";
const RUN = randomUUID().slice(0, 6);
const photos = photoBackgrounds();
const storage = new ObjectStorageService();
const DAY = 86_400_000;
let factId = 0;
let admin = "";

async function user(opts: { isAdmin?: boolean } = {}): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, displayName: "Someone", pronouns: "they/them", isAdmin: opts.isAdmin ?? false,
    membershipTier: opts.isAdmin ? "legendary" : "registered", emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(),
  });
  return id;
}

async function overhype(ownerId: string): Promise<{ id: number; slug: string; filePath: string }> {
  const slug = `cr${randomUUID().replace(/-/g, "").slice(0, 10)}`;
  const filePath = await storage.uploadObjectBuffer({ subPath: `memes/${slug}.jpg`, buffer: solidJpeg(64, 64), contentType: "image/jpeg" });
  const [row] = await db.insert(overhypesTable).values({
    factId, createdById: ownerId, templateId: "legacy", renderedFactText: `Someone copies ${RUN}`, imageUrl: `/api/overhypes/${slug}/image`,
    permalinkSlug: slug, isPublic: true,
  } as never).returning({ id: overhypesTable.id });
  return { id: row!.id, slug, filePath };
}

const asReq = (userId: string | null) => ({ user: userId ? { id: userId, isRealAdmin: false } : undefined }) as unknown as Request;

function notice(over: Partial<ReportSubmission>): ReportSubmission {
  return {
    kind: "overhype", key: "", category: "copyright", intimate: false, details: null,
    form: { address: "1 Main St, Springfield", phone: "555-0100", work: "My photograph of a lighthouse", signature: "A. Owner", goodFaith: true, accurate: true },
    intake: "legal", reporterUserId: null, reporterName: "A. Owner", reporterEmail: "owner@test.local",
    addressHash: `addr-${randomUUID()}`, networkHash: null,
    ...over,
  };
}

/** File a notice about an Overhype and return its report and notice ids. */
async function fileNotice(overhypeSlug: string, over: Partial<ReportSubmission> = {}): Promise<{ reportId: number; noticeId: number }> {
  const r = await submitReport(notice({ key: overhypeSlug, ...over }), asReq(null));
  assert.equal(r.outcome, "received");
  const id = parseInt((r as { reference: string }).reference.slice(2), 36);
  const [n] = await db.select().from(copyrightNoticesTable).where(eq(copyrightNoticesTable.reportId, id));
  return { reportId: id, noticeId: n!.id };
}

/** Accept a notice and give it a known counter-notice token (the real one only travels in the mail). */
async function accepted(overhypeSlug: string): Promise<{ reportId: number; noticeId: number; token: string }> {
  const f = await fileNotice(overhypeSlug);
  await upholdReport(f.reportId, admin, "valid notice");
  const token = `tok-${randomUUID()}`;
  await db.update(copyrightNoticesTable).set({ counterTokenHash: hashCounterToken(token) }).where(eq(copyrightNoticesTable.id, f.noticeId));
  return { ...f, token };
}

const counter = (over: Partial<CounterSubmission> = {}): CounterSubmission => ({
  name: "Poster Person", email: "poster@test.local", address: "2 Side St, Shelbyville", phone: "555-0199", signature: "Poster Person",
  material: "the Overhype", receivedAt: new Date(), channel: "form", enteredBy: null, ...over,
});

async function strikeOf(noticeId: number) {
  const [s] = await db.select().from(copyrightStrikesTable).where(eq(copyrightStrikesTable.noticeId, noticeId));
  return s;
}

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("copyright.phase9", () => {
before(async () => {
  await db.execute(sql`DELETE FROM rate_limit_counters WHERE key_raw LIKE '%copyright.%' OR key_raw LIKE '%reports.%'`);
  photos.setUp();
  const f = await insertLiveFact({ text: `${PREFIX}{NAME} copies ${RUN}.`, canonicalText: "x", enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag());
  factId = f.id;
  admin = await user({ isAdmin: true });
});

after(async () => {
  await db.execute(sql`DELETE FROM comments WHERE author_id LIKE ${`${PREFIX}%`}`);
  await db.execute(sql`DELETE FROM overhypes WHERE created_by_id LIKE ${`${PREFIX}%`}`);
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`)).catch(() => undefined);
  await db.delete(factsTable).where(eq(factsTable.id, factId)).catch(() => undefined);
  await photos.tearDown();
});

describe("the business-day calendar", () => {
  it("skips weekends and the federal holidays, observed days included", () => {
    assert.equal(isFederalHoliday({ y: 2026, m: 11, d: 26 }), true, "Thanksgiving 2026");
    assert.equal(isFederalHoliday({ y: 2026, m: 7, d: 3 }), true, "4 July 2026 is a Saturday: observed Friday the 3rd");
    assert.equal(isFederalHoliday({ y: 2022, m: 12, d: 26 }), true, "Christmas 2022 is a Sunday: observed Monday the 26th");
    assert.equal(isFederalHoliday({ y: 2021, m: 12, d: 31 }), true, "New Year's Day 2022 is a Saturday: observed 31 December 2021");
    assert.equal(isFederalHoliday({ y: 2027, m: 1, d: 18 }), true, "Martin Luther King Jr. Day 2027");
    assert.equal(isFederalHoliday({ y: 2026, m: 12, d: 24 }), false, "Christmas Eve is not a federal holiday");
    assert.equal(isBusinessDay({ y: 2026, m: 12, d: 5 }), false, "a Saturday");
    assert.equal(isBusinessDay({ y: 2026, m: 12, d: 7 }), true, "a Monday");
  });

  it("counts from the day of receipt in New York: day 10 ends the waiting, day 14 ends the window", () => {
    // Received Thursday 3 December 2026, 3pm New York.
    assert.deepEqual(addBusinessDays({ y: 2026, m: 12, d: 3 }, 10), { y: 2026, m: 12, d: 17 });
    const w = restorationWindow(new Date("2026-12-03T20:00:00Z"));
    assert.equal(w.restoreAfter.toISOString(), "2026-12-18T05:00:00.000Z", "midnight in New York after business day 10");
    assert.equal(w.restoreBy.toISOString(), "2026-12-24T05:00:00.000Z", "midnight after business day 14");

    // Across Christmas and New Year: received Monday 21 December 2026.
    const xmas = restorationWindow(new Date("2026-12-21T15:00:00Z"));
    // 22,23,24 | 25 holiday | 28,29,30,31 | 1 Jan holiday | 4,5,6 → day 10 is Wednesday 6 January.
    assert.equal(xmas.restoreAfter.toISOString(), "2027-01-07T05:00:00.000Z");

    // Late in the evening in New York is still that day there, though it is the next day in UTC.
    const late = restorationWindow(new Date("2026-12-04T03:30:00Z")); // 10:30pm Thursday 3 December in New York
    assert.equal(late.restoreAfter.toISOString(), w.restoreAfter.toISOString());

    // Received on a Saturday: the first business day is the Monday.
    const sat = restorationWindow(new Date("2026-12-05T15:00:00Z"));
    assert.equal(sat.restoreAfter.toISOString(), "2026-12-19T05:00:00.000Z", "Monday 7 → day 10 is Friday 18 December");
  });

  it("across a daylight-saving change the window still opens at midnight in New York", () => {
    const w = restorationWindow(new Date("2027-03-01T15:00:00Z"));
    assert.equal(w.restoreAfter.toISOString(), "2027-03-16T04:00:00.000Z", "after the change, midnight is 04:00 UTC");
  });
});

describe("notices", () => {
  it("the form's notice needs the statutory address and telephone, and is recorded as received now, by the form", async () => {
    await db.execute(sql`DELETE FROM rate_limit_counters WHERE key_raw LIKE '%reports.%'`);
    const app = buildTestApp({ kind: "unauthenticated" }, express.Router().use(reportsRouter));
    const owner = await user();
    const m = await overhype(owner);
    const base = { kind: "overhype", key: m.slug, category: "copyright", name: "A. Owner", email: "owner@test.local", work: "My photograph", signature: "A. Owner", goodFaith: true, accurate: true, captchaToken: "XXXX.DUMMY.TOKEN.XXXX" };
    const missing = await request(app).post("/api/reports/legal").send(base);
    assert.equal(missing.status, 400);
    assert.equal(missing.body.field, "address");

    const before = Date.now();
    const f = await fileNotice(m.slug);
    const [n] = await db.select().from(copyrightNoticesTable).where(eq(copyrightNoticesTable.id, f.noticeId));
    assert.equal(n!.channel, "form");
    assert.ok(n!.receivedAt.getTime() >= before - 1000);
    assert.equal(await isRestricted("overhype", m.id), false, "a notice awaiting David's check leaves the item up");
  });

  it("a notice David enters carries its true receipt date and who entered it", async () => {
    const owner = await user();
    const m = await overhype(owner);
    const arrived = new Date(Date.now() - 6 * DAY);
    const f = await fileNotice(m.slug, { notice: { receivedAt: arrived, channel: "post", enteredBy: admin } });
    const [n] = await db.select().from(copyrightNoticesTable).where(eq(copyrightNoticesTable.id, f.noticeId));
    assert.equal(n!.receivedAt.toISOString(), arrived.toISOString());
    assert.equal(n!.channel, "post");
    assert.equal(n!.enteredBy, admin);
  });

  it("accepting a notice removes the item, strikes the poster once and issues the counter-notice link; rejecting does neither", async () => {
    const owner = await user();
    const m = await overhype(owner);
    const f = await fileNotice(m.slug);
    await upholdReport(f.reportId, admin, null);
    assert.equal(await isRestricted("overhype", m.id), true);
    const s = await strikeOf(f.noticeId);
    assert.equal(s?.userId, owner);
    const [n] = await db.select().from(copyrightNoticesTable).where(eq(copyrightNoticesTable.id, f.noticeId));
    assert.match(n!.counterTokenHash ?? "", /^[0-9a-f]{64}$/);
    const [r] = await db.select().from(contentReportsTable).where(eq(contentReportsTable.id, f.reportId));
    assert.ok(r!.ownerNotifiedAt, "the poster was mailed");

    const m2 = await overhype(owner);
    const g = await fileNotice(m2.slug);
    await dismissReport(g.reportId, admin, "not a valid notice");
    assert.equal(await isRestricted("overhype", m2.id), false);
    assert.equal(await strikeOf(g.noticeId), undefined, "a rejected notice records no strike");
    const [n2] = await db.select().from(copyrightNoticesTable).where(eq(copyrightNoticesTable.id, g.noticeId));
    assert.equal(n2!.counterTokenHash, null);
  });
});

describe("counter-notices", () => {
  it("the link works signed out, shows nothing of the complainant, and a wrong link names nothing", async () => {
    await db.execute(sql`DELETE FROM rate_limit_counters WHERE key_raw LIKE '%copyright.%'`);
    const owner = await user();
    const m = await overhype(owner);
    const a = await accepted(m.slug);
    const app = buildTestApp({ kind: "unauthenticated" }, express.Router().use(copyrightRouter));

    const look = await request(app).post("/api/copyright/counter-notice/lookup").send({ token: a.token });
    assert.equal(look.status, 200);
    assert.equal(look.body.open, true);
    assert.equal(look.body.work, "My photograph of a lighthouse");
    assert.ok(!JSON.stringify(look.body).includes("owner@test.local"), "the complainant's address is not shown");
    assert.equal((await request(app).post("/api/copyright/counter-notice/lookup").send({ token: "not-a-real-token-at-all" })).status, 404);

    const body = { token: a.token, name: "Poster Person", email: "poster@test.local", address: "2 Side St", phone: "555-0199", signature: "Poster Person", material: "the Overhype", mistake: true, jurisdiction: true, service: true };
    assert.equal((await request(app).post("/api/copyright/counter-notice").send({ ...body, jurisdiction: false })).status, 400, "every statement must be affirmed");
    const sent = await request(app).post("/api/copyright/counter-notice").send(body);
    assert.equal(sent.status, 201);
    const rows = await db.select().from(copyrightCounterNoticesTable).where(eq(copyrightCounterNoticesTable.noticeId, a.noticeId));
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.status, "received");
    assert.equal(rows[0]!.channel, "form");
  });

  it("a counter-notice is refused on a notice that removed nothing", async () => {
    const owner = await user();
    const m = await overhype(owner);
    const f = await fileNotice(m.slug);
    await assert.rejects(submitCounterNotice(f.noticeId, counter()), /not open to a counter-notice/);
  });

  it("accepting schedules restoration from receipt; nothing happens before the window; then the item returns, the strike is voided, once", async () => {
    const owner = await user();
    const m = await overhype(owner);
    const a = await accepted(m.slug);
    // Entered late: it arrived by post three days ago.
    const receivedAt = new Date(Date.now() - 3 * DAY);
    const id = await submitCounterNotice(a.noticeId, counter({ receivedAt, channel: "post", enteredBy: admin }));
    const out = await acceptCounterNotice(id, admin, null);
    const w = restorationWindow(receivedAt);
    assert.equal(out.restoreAfter, w.restoreAfter.toISOString(), "counted from receipt, not from entry");
    assert.equal(out.forwarded, true, "the complainant left an email, so it went to them");
    const [c] = await db.select().from(copyrightCounterNoticesTable).where(eq(copyrightCounterNoticesTable.id, id));
    assert.ok(c!.forwardedAt);

    assert.equal(await restoreCounterNotice(id, new Date(w.restoreAfter.getTime() - 1000)), false, "not before 10 business days");
    assert.equal(await isRestricted("overhype", m.id), true);

    const run = await runCopyrightRestorations(new Date(w.restoreAfter.getTime() + 1000));
    assert.ok(run.restored >= 1);
    assert.equal(await isRestricted("overhype", m.id), false, "restored");
    const s = await strikeOf(a.noticeId);
    assert.ok(s!.voidedAt, "restoration voids the notice's strike");
    assert.equal(await restoreCounterNotice(id, new Date(w.restoreBy.getTime())), false, "a second run changes nothing");
    const [overhype2] = await db.select({ id: overhypesTable.id }).from(overhypesTable).where(eq(overhypesTable.id, m.id));
    assert.ok(overhype2, "nothing was destroyed");
    assert.ok(await storage.getObjectEntityFile(m.filePath).then(() => true, () => false), "the file is still there");
  });

  it("court action reported cancels the restoration and keeps the strike", async () => {
    const owner = await user();
    const m = await overhype(owner);
    const a = await accepted(m.slug);
    const id = await submitCounterNotice(a.noticeId, counter());
    await acceptCounterNotice(id, admin, null);
    await reportCourtAction(id, admin, "Complainant filed in N.D. Cal.");
    const far = new Date(Date.now() + 60 * DAY);
    assert.equal(await restoreCounterNotice(id, far), false);
    assert.equal(await isRestricted("overhype", m.id), true);
    assert.equal((await strikeOf(a.noticeId))!.voidedAt, null);
    await assert.rejects(reportCourtAction(id, admin, "again"), /already recorded/);
  });

  it("restoration lifts only its own notice's restriction: another report keeps the item hidden", async () => {
    const owner = await user();
    const m = await overhype(owner);
    const a = await accepted(m.slug);
    const other = await placeRestriction(db, { kind: "overhype", key: m.id, cause: "report", reportId: null, placedBy: admin });
    const id = await submitCounterNotice(a.noticeId, counter());
    await acceptCounterNotice(id, admin, null);
    assert.equal(await restoreCounterNotice(id, new Date(Date.now() + 60 * DAY)), true);
    assert.equal(await isRestricted("overhype", m.id), true, "the other restriction stands");
    const [x] = await db.select().from(contentRestrictionsTable).where(eq(contentRestrictionsTable.id, other));
    assert.equal(x!.liftedAt, null);
    assert.match(restoredOwnerMail("overhype", "R-1", "still_hidden").text, /stays hidden/);
  });

  it("an item its owner deleted meanwhile stays deleted, and the counter-notice records it", async () => {
    const owner = await user();
    const m = await overhype(owner);
    const a = await accepted(m.slug);
    const id = await submitCounterNotice(a.noticeId, counter());
    await acceptCounterNotice(id, admin, null);
    await db.update(overhypesTable).set({ deletedAt: new Date() } as never).where(eq(overhypesTable.id, m.id));
    assert.equal(await restoreCounterNotice(id, new Date(Date.now() + 60 * DAY)), true);
    const [c] = await db.select().from(copyrightCounterNoticesTable).where(eq(copyrightCounterNoticesTable.id, id));
    assert.match(c!.restoreNote ?? "", /deleted before restoration/);
    const [row] = await db.select({ deletedAt: overhypesTable.deletedAt }).from(overhypesTable).where(eq(overhypesTable.id, m.id));
    assert.ok(row!.deletedAt, "still deleted");
  });

  it("only one counter-notice per notice is accepted; a rejected one schedules nothing", async () => {
    const owner = await user();
    const m = await overhype(owner);
    const a = await accepted(m.slug);
    const first = await submitCounterNotice(a.noticeId, counter());
    const second = await submitCounterNotice(a.noticeId, counter());
    await rejectCounterNotice(first, admin, "No signature.");
    const [r] = await db.select().from(copyrightCounterNoticesTable).where(eq(copyrightCounterNoticesTable.id, first));
    assert.equal(r!.status, "rejected");
    assert.equal(r!.restoreAfter, null);
    await acceptCounterNotice(second, admin, null);
    const third = await submitCounterNotice(a.noticeId, counter());
    await assert.rejects(acceptCounterNotice(third, admin, null), /already accepted/);
  });

  it("a restored comment counts on its fact again", async () => {
    const owner = await user();
    const c = await postComment({ factId, authorId: owner, text: `copied lyrics ${RUN} ${randomUUID()}`, isAdmin: true });
    const countOf = async () => (await db.select({ n: factsTable.commentCount }).from(factsTable).where(eq(factsTable.id, factId)))[0]!.n;
    const before = await countOf();
    const r = await submitReport(notice({ kind: "comment", key: String(c.id) }), asReq(null));
    const reportId = parseInt((r as { reference: string }).reference.slice(2), 36);
    await upholdReport(reportId, admin, null);
    assert.equal(await countOf(), before - 1);
    const [n] = await db.select().from(copyrightNoticesTable).where(eq(copyrightNoticesTable.reportId, reportId));
    const id = await submitCounterNotice(n!.id, counter());
    await acceptCounterNotice(id, admin, null);
    await restoreCounterNotice(id, new Date(Date.now() + 60 * DAY));
    assert.equal(await countOf(), before);
    const [row] = await db.select({ status: commentsTable.status }).from(commentsTable).where(eq(commentsTable.id, c.id));
    assert.equal(row!.status, "approved");
  });

  it("a sender's contact details go 3 years after the matter closes, not before", async () => {
    const owner = await user();
    const m = await overhype(owner);
    const a = await accepted(m.slug);
    const id = await submitCounterNotice(a.noticeId, counter());
    await rejectCounterNotice(id, admin, null);
    await runReportsUpkeep(new Date(Date.now() + CONTACT_RETENTION_MS - DAY));
    let [c] = await db.select().from(copyrightCounterNoticesTable).where(eq(copyrightCounterNoticesTable.id, id));
    assert.equal(c!.name, "Poster Person");
    await runReportsUpkeep(new Date(Date.now() + CONTACT_RETENTION_MS + DAY));
    [c] = await db.select().from(copyrightCounterNoticesTable).where(eq(copyrightCounterNoticesTable.id, id));
    assert.equal(c!.name, null);
    assert.equal(c!.address, null);
    assert.ok(c!.contactClearedAt);
  });
});

describe("strikes", () => {
  async function strikeAt(userId: string, at: Date, voided = false): Promise<void> {
    const owner = await user();
    const m = await overhype(owner);
    const f = await fileNotice(m.slug);
    await db.insert(copyrightStrikesTable).values({ noticeId: f.noticeId, userId, struckAt: at, voidedAt: voided ? new Date() : null });
  }

  it("three active strikes within twelve months show 'third strike'; older or voided ones do not; nothing ends the account", async () => {
    const now = Date.now();
    const three = await user();
    for (const d of [10, 100, 300]) await strikeAt(three, new Date(now - d * DAY));
    const spread = await user();
    for (const d of [10, 200, 400]) await strikeAt(spread, new Date(now - d * DAY));
    const voided = await user();
    for (const [d, v] of [[10, false], [20, false], [30, true]] as const) await strikeAt(voided, new Date(now - d * DAY), v);
    // Three within a twelve-month span long ago still show: "any twelve months".
    const past = await user();
    for (const d of [800, 850, 900]) await strikeAt(past, new Date(now - d * DAY));

    const s = await strikeStanding([three, spread, voided, past]);
    assert.deepEqual(s.get(three), { recent: 3, thirdStrike: true });
    assert.deepEqual(s.get(spread), { recent: 2, thirdStrike: false }, "the third is more than twelve months from the others");
    assert.deepEqual(s.get(voided), { recent: 2, thirdStrike: false }, "a voided strike does not count");
    assert.equal(s.get(past)?.thirdStrike, true);
    const [u] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, three));
    assert.ok(u, "the account is untouched: ending it is David's");
  });
});

describe("mail and the recurring task", () => {
  it("the removal mail carries the counter-notice link and the strike; the forward carries the window", () => {
    const m = removalMail("overhype", "R-9", "a photograph", "https://overhype.me/copyright/counter-notice#t=abc", true);
    assert.match(m.text, /counter-notice#t=abc/);
    assert.match(m.text, /Three strikes in any twelve months/);
    const f = counterForwardMail("R-9", { name: "P", address: "A", phone: "1", email: "e@x", signature: "P", material: "the Overhype" },
      new Date("2026-12-03T20:00:00Z"), new Date("2026-12-18T05:00:00Z"), new Date("2026-12-24T05:00:00Z"));
    assert.match(f.text, /between Friday, December 18, 2026 and Wednesday, December 23, 2026/);
    assert.match(f.text, /penalty of perjury/);
  });

  it("restoration is a recurring task on the inventory, so a stopped one reads as overdue", () => {
    const t = RECURRING_TASKS.find((x) => x.id === "copyright_restoration");
    assert.ok(t);
    assert.ok(t!.cadenceMs() <= 15 * 60_000);
  });
});

describe("round 1 corrections (Codex, PR #1556)", () => {
  it("an urgent report from the complainant's own address holds the item itself, so restoration cannot expose it", async () => {
    for (const urgent of [{ category: "about_me" as const, intimate: true }, { category: "minor" as const, intimate: false }]) {
      const owner = await user();
      const m = await overhype(owner);
      const addressHash = `addr-${randomUUID()}`;
      const f = await fileNotice(m.slug, { addressHash });
      await upholdReport(f.reportId, admin, null);
      // The same person, from the same address, now reports it as urgent.
      await submitReport(notice({ key: m.slug, category: urgent.category, intimate: urgent.intimate, addressHash, form: {} }), asReq(null));
      const own = await db.select().from(contentRestrictionsTable).where(and(
        eq(contentRestrictionsTable.targetKind, "overhype"), eq(contentRestrictionsTable.targetKey, String(m.id)), isNull(contentRestrictionsTable.liftedAt),
      ));
      assert.equal(own.length, 2, `${urgent.category}: the urgent report placed its own hold beside the copyright one`);
      const id = await submitCounterNotice(f.noticeId, counter());
      await acceptCounterNotice(id, admin, null);
      assert.equal(await restoreCounterNotice(id, new Date(Date.now() + 60 * DAY)), true);
      assert.equal(await isRestricted("overhype", m.id), true, `${urgent.category}: still hidden while the urgent report is open`);
      assert.ok((await strikeOf(f.noticeId))!.voidedAt, "the strike is still voided");
    }
  });

  it("a comment reported as involving a minor stays hidden, and uncounted, after its copyright restoration", async () => {
    const owner = await user();
    const c = await postComment({ factId, authorId: owner, text: `lyrics ${RUN} ${randomUUID()}`, isAdmin: true });
    const countOf = async () => (await db.select({ n: factsTable.commentCount }).from(factsTable).where(eq(factsTable.id, factId)))[0]!.n;
    const addressHash = `addr-${randomUUID()}`;
    const r = await submitReport(notice({ kind: "comment", key: String(c.id), addressHash }), asReq(null));
    const reportId = parseInt((r as { reference: string }).reference.slice(2), 36);
    await upholdReport(reportId, admin, null);
    await submitReport(notice({ kind: "comment", key: String(c.id), category: "minor", addressHash, form: {} }), asReq(null));
    const hiddenCount = await countOf();
    const [n] = await db.select().from(copyrightNoticesTable).where(eq(copyrightNoticesTable.reportId, reportId));
    const id = await submitCounterNotice(n!.id, counter());
    await acceptCounterNotice(id, admin, null);
    await restoreCounterNotice(id, new Date(Date.now() + 60 * DAY));
    assert.equal(await isRestricted("comment", c.id), true);
    assert.equal(await countOf(), hiddenCount, "the fact's count does not move");
  });

  it("accepting a notice and queueing the poster's mail commit together: a refused queue changes nothing", async () => {
    const owner = await user();
    const m = await overhype(owner);
    const f = await fileNotice(m.slug);
    const real = removalMailer.enqueue;
    let queued = 0;
    removalMailer.enqueue = async () => { throw new Error("queue down"); };
    try {
      await assert.rejects(upholdReport(f.reportId, admin, null), /could not be queued/);
    } finally {
      removalMailer.enqueue = real;
    }
    assert.equal(await isRestricted("overhype", m.id), false, "no removal");
    assert.equal(await strikeOf(f.noticeId), undefined, "no strike");
    const [n] = await db.select().from(copyrightNoticesTable).where(eq(copyrightNoticesTable.id, f.noticeId));
    assert.equal(n!.counterTokenHash, null, "no token");
    const [r] = await db.select().from(contentReportsTable).where(eq(contentReportsTable.id, f.reportId));
    assert.equal(r!.status, "open", "the notice still waits");

    removalMailer.enqueue = async (tx, payload) => { queued++; assert.match(payload.text, /counter-notice#t=/); return real(tx, payload); };
    try {
      await upholdReport(f.reportId, admin, null);
    } finally {
      removalMailer.enqueue = real;
    }
    assert.equal(queued, 1);
    assert.equal(await isRestricted("overhype", m.id), true);
    const [after] = await db.select().from(contentReportsTable).where(eq(contentReportsTable.id, f.reportId));
    assert.ok(after!.ownerNotifiedAt, "recorded as told, in the same commit");
  });

  it("every notice stays reachable, page by page, however many arrive after it", async () => {
    const owner = await user();
    const m = await overhype(owner);
    const base = Date.now() + 365 * DAY; // newer than any other test's notices
    const made: number[] = [];
    for (let i = 0; i < 7; i++) {
      const f = await fileNotice(m.slug, { notice: { receivedAt: new Date(base + (i % 3) * 1000), channel: "post", enteredBy: admin } });
      made.push(f.noticeId);
    }
    const seen: number[] = [];
    let before: { receivedAt: Date; id: number } | null = null;
    for (let page = 0; page < 10; page++) {
      const out = await listNotices(before, 3);
      seen.push(...out.rows.map((r) => r.notice.id));
      before = out.next;
      if (!before || made.every((id) => seen.includes(id))) break;
    }
    for (const id of made) assert.ok(seen.includes(id), `notice ${id} reached`);
    assert.equal(new Set(seen).size, seen.length, "no notice twice");
  });
});

describe("round 2 corrections (Codex, PR #1556)", () => {
  /** Accept a notice about a comment and give it a known counter-notice token. */
  async function acceptedComment(): Promise<{ commentId: number; noticeId: number; token: string }> {
    const owner = await user();
    const c = await postComment({ factId, authorId: owner, text: `held words ${RUN} ${randomUUID()}`, isAdmin: true });
    const r = await submitReport(notice({ kind: "comment", key: String(c.id) }), asReq(null));
    const reportId = parseInt((r as { reference: string }).reference.slice(2), 36);
    await upholdReport(reportId, admin, null);
    const [n] = await db.select().from(copyrightNoticesTable).where(eq(copyrightNoticesTable.reportId, reportId));
    const token = `tok-${randomUUID()}`;
    await db.update(copyrightNoticesTable).set({ counterTokenHash: hashCounterToken(token) }).where(eq(copyrightNoticesTable.id, n!.id));
    return { commentId: c.id, noticeId: n!.id, token };
  }

  it("the counter-notice link shows nothing of an item a minor report holds or child safety governs, and still takes a counter-notice", async () => {
    await db.execute(sql`DELETE FROM rate_limit_counters WHERE key_raw LIKE '%copyright.%'`);
    const app = buildTestApp({ kind: "unauthenticated" }, express.Router().use(copyrightRouter));
    const a = await acceptedComment();
    const key = String(a.commentId);
    const look = async () => {
      const res = await request(app).post("/api/copyright/counter-notice/lookup").send({ token: a.token });
      assert.equal(res.status, 200);
      return res.body as { reference: string; kind: string; removedOn: string | null; what: string | null; work: string | null; open: boolean };
    };

    const plain = await look();
    assert.match(plain.what ?? "", /held words/, "an ordinary notice shows its item");

    // A report that the comment involves a minor holds it.
    await submitReport(notice({ kind: "comment", key, category: "minor", form: {} }), asReq(null));
    const [{ held }] = (await db.execute<{ held: boolean }>(sql`SELECT EXISTS (SELECT 1 FROM preservation_claims WHERE target_kind = 'comment' AND target_key = ${key} AND kind = 'hold' AND released_at IS NULL) AS held`)).rows as [{ held: boolean }];
    assert.equal(held, true, "the minor report holds the item");
    const whileHeld = await look();
    assert.equal(whileHeld.what, null, "no preview while a minor report holds it");
    assert.deepEqual({ ...whileHeld, what: plain.what }, plain, "everything else is unchanged");

    // Child safety governs it once the hold is released into a restriction.
    await db.execute(sql`UPDATE preservation_claims SET released_at = now() WHERE target_kind = 'comment' AND target_key = ${key} AND kind = 'hold'`);
    await placeRestriction(db, { kind: "comment", key: a.commentId, cause: "child_safety", placedBy: admin });
    assert.equal((await look()).what, null, "no preview while child safety governs it");

    const body = { token: a.token, name: "Poster Person", email: "poster@test.local", address: "2 Side St", phone: "555-0199", signature: "Poster Person", material: "my comment", mistake: true, jurisdiction: true, service: true };
    assert.equal((await request(app).post("/api/copyright/counter-notice").send(body)).status, 201, "a counter-notice is still accepted");

    await db.update(contentRestrictionsTable).set({ liftedAt: new Date() }).where(and(
      eq(contentRestrictionsTable.targetKind, "comment"), eq(contentRestrictionsTable.targetKey, key), eq(contentRestrictionsTable.cause, "child_safety"),
    ));
    assert.match((await look()).what ?? "", /held words/, "the preview returns once nothing holds it");
  });

  it("a held picture's link is withheld too", async () => {
    await db.execute(sql`DELETE FROM rate_limit_counters WHERE key_raw LIKE '%copyright.%'`);
    const app = buildTestApp({ kind: "unauthenticated" }, express.Router().use(copyrightRouter));
    const owner = await user();
    const m = await overhype(owner);
    const a = await accepted(m.slug);
    const before = await request(app).post("/api/copyright/counter-notice/lookup").send({ token: a.token });
    assert.match(before.body.what, new RegExp(m.slug));
    await placeRestriction(db, { kind: "overhype", key: m.id, cause: "child_safety", placedBy: admin });
    const after = await request(app).post("/api/copyright/counter-notice/lookup").send({ token: a.token });
    assert.equal(after.body.what, null);
  });
});

describe("the Reports count (merged with launch Phase 13's shared count)", () => {
  it("a counter-notice waiting on David counts among the other reports, and leaves once decided", async () => {
    const owner = await user();
    const m = await overhype(owner);
    const a = await accepted(m.slug);
    const before = await openReportCounts();
    const id = await submitCounterNotice(a.noticeId, counter());
    const waiting = await openReportCounts();
    assert.equal(waiting.other.count - before.other.count, 1, "the waiting counter-notice is counted");
    assert.equal(waiting.urgent.count, before.urgent.count, "never as urgent");
    assert.ok(waiting.other.oldest, "the row has an oldest date");
    await rejectCounterNotice(id, admin, null);
    assert.equal((await openReportCounts()).other.count, before.other.count, "a decided counter-notice leaves the count");
  });
});

describe("round 6 correction (Codex 4793544833, PR #1556)", () => {
  const CLAIMS_VISIBLE = /visible again|is back|is restored|have restored|restored the material/i;

  it("no restoration mail claims the item is visible: lifting a hold says what was lifted, never what shows", () => {
    for (const kind of ["comment", "fact", "overhype", "ai_image", "photo"] as const) {
      for (const state of ["lifted", "gone", "still_hidden"] as RestoredState[]) {
        const m = restoredOwnerMail(kind, "R-1", state);
        assert.doesNotMatch(`${m.subject}\n${m.text}`, CLAIMS_VISIBLE, `${kind}/${state}`);
        assert.match(m.text, /strike is removed|removed the strike/, `${kind}/${state} still says the strike is removed`);
      }
      const r = ownerNoticeEmail(kind, "spam", "restored");
      assert.doesNotMatch(`${r.subject}\n${r.text}`, CLAIMS_VISIBLE, `${kind}: the dismiss-or-lift notice`);
      assert.match(r.text, /no longer hidden because of that report/);
    }
    const c = restoredComplainantMail("R-1");
    assert.doesNotMatch(`${c.subject}\n${c.text}`, CLAIMS_VISIBLE);
    assert.match(c.text, /the removal your copyright notice R-1 asked for has ended/);
    assert.match(restoredOwnerMail("comment", "R-1", "lifted").text, /lifted the copyright removal from your comment/);
  });

  it("a comment rejected while its copyright removal stood stays rejected after restoration, and its strike is voided", async () => {
    const owner = await user();
    const c = await postComment({ factId, authorId: owner, text: `rejected later ${RUN} ${randomUUID()}`, isAdmin: true });
    const r = await submitReport(notice({ kind: "comment", key: String(c.id) }), asReq(null));
    const reportId = parseInt((r as { reference: string }).reference.slice(2), 36);
    await upholdReport(reportId, admin, null);
    await rejectComment(c.id, "separate decision");
    const [n] = await db.select().from(copyrightNoticesTable).where(eq(copyrightNoticesTable.reportId, reportId));
    const id = await submitCounterNotice(n!.id, counter());
    await acceptCounterNotice(id, admin, null);
    assert.equal(await restoreCounterNotice(id, new Date(Date.now() + 60 * DAY)), true);
    const [after] = await db.select({ status: commentsTable.status }).from(commentsTable).where(eq(commentsTable.id, c.id));
    assert.equal(after!.status, "rejected", "restoration leaves the separate decision alone");
    assert.ok((await strikeOf(n!.id))!.voidedAt, "the strike is voided");
    assert.equal(await isRestricted("comment", c.id), false, "the copyright hold is lifted");
  });
});
});
