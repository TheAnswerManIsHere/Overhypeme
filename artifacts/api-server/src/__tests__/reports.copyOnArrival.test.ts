/**
 * @purpose Issue #1635 (plan docs/plans/PLAN_PHASE9_COPY_ON_ARRIVAL.md, *Testing Plan*): an intimate image's identical copies are caught when they arrive. Uploads and Overhypes go through the real upload route and the real Overhype save; each property has its negative case.
 * @subsystem community
 */
import { PHOTO_CONFIRMATION, PHOTO_CONFIRMATION_HEADER } from "../lib/photoConfirmation.js";
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import request from "supertest";
import express from "express";
import type { Request } from "express";

import { db } from "@workspace/db";
import {
  adminActionsTable, contentReportsTable, contentRestrictionsTable, factsTable, imageProvenanceTable, overhypesTable, userAiImagesTable,
  reportMatchHashesTable, uploadImageMetadataTable, usersTable, type ContentReport,
} from "@workspace/db/schema";
import { and, eq, isNull, like, sql } from "drizzle-orm";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";

import storageRouter from "../routes/storage.js";
import adminReportsRouter from "../routes/adminReports.js";
import { createOverhypeRecord, CreateOverhypeError, type OverhypeAuthorizationDecisions } from "../lib/createOverhypeRecord.js";
import { submitReport, type ReportSubmission } from "../lib/reports/intake.js";
import { dismissReport, liftOneRestriction, upholdReport } from "../lib/reports/actions.js";
import { isRestricted, placeRestriction } from "../lib/reports/restrictions.js";
import { admitOverhype, enterCopyBoundary, recordPendingHashes } from "../lib/reports/copyMatching.js";
import { logger } from "../lib/logger.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { photoBackgrounds } from "./helpers/photoBackground.js";
import { waitForLockWaiters } from "./helpers/lockWaiters.js";

const PREFIX = "t-p9copy-";
const ALLOW_ALL: OverhypeAuthorizationDecisions = { overhype_private_visibility: true, overhype_rate_limit_high: true, remove_watermark: false };
const FACE = fs.readFileSync(new URL("../assets/test-face.jpg", import.meta.url));
const photos = photoBackgrounds();
let factId = 0;
let admin = "";
let falKey: string | undefined;
let falKeyAlt: string | undefined;

async function user(opts: { isAdmin?: boolean } = {}): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, displayName: "Someone", pronouns: "they/them", isAdmin: opts.isAdmin ?? false,
    membershipTier: "legendary", emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(),
  });
  return id;
}

/** A picture unique to one test: the face with a coloured border, so tests never match each other. */
async function picture(): Promise<Buffer> {
  const c = () => Math.floor(Math.random() * 256);
  return sharp(FACE).extend({ top: 4, bottom: 4, left: 4, right: 4, background: { r: c(), g: c(), b: c() } }).jpeg({ quality: 90 }).toBuffer();
}

/** Upload through the real route, as `userId`. */
async function upload(userId: string, bytes: Buffer): Promise<string> {
  const app = express();
  app.use((req, _res, next) => { (req as unknown as { log: typeof logger }).log = logger; next(); });
  app.use(buildTestApp({ kind: "authenticated", userId }, storageRouter));
  const res = await request(app).post("/api/storage/upload-overhype").set("Content-Type", "image/jpeg")
    .set(PHOTO_CONFIRMATION_HEADER, PHOTO_CONFIRMATION.version).send(bytes);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.objectPath as string;
}

async function overhypeFrom(userId: string, uploadKey: string): Promise<number> {
  const saved = await createOverhypeRecord({ userId, factId, imageSource: { type: "upload", uploadKey }, aspectRatio: "landscape", decisions: ALLOW_ALL });
  return saved.overhypeId;
}

const asReq = () => ({ user: undefined }) as unknown as Request;

async function reportIntimate(objectPath: string): Promise<ContentReport> {
  const input: ReportSubmission = {
    kind: "photo", key: objectPath, category: "about_me", intimate: true, details: null, form: { signature: "x", goodFaith: true }, intake: "legal",
    reporterUserId: null, reporterName: "A Person", reporterEmail: "person@test.local", addressHash: `addr-${randomUUID()}`, networkHash: null,
  };
  await submitReport(input, asReq());
  const [r] = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "photo"), eq(contentReportsTable.targetKey, objectPath)));
  assert.ok(r, "the report is recorded");
  return r;
}

async function reportRow(id: number): Promise<ContentReport> {
  const [r] = await db.select().from(contentReportsTable).where(eq(contentReportsTable.id, id));
  return r!;
}

const copyKeys = (r: ContentReport) => r.knownCopies.map((c) => `${c.kind}:${c.key}:${c.found ?? "receipt"}`).sort();

async function activeCopyRestriction(kind: "photo" | "overhype", key: string, reportId: number): Promise<number | null> {
  const [x] = await db.select({ id: contentRestrictionsTable.id }).from(contentRestrictionsTable).where(and(
    eq(contentRestrictionsTable.targetKind, kind), eq(contentRestrictionsTable.targetKey, key),
    eq(contentRestrictionsTable.reportId, reportId), eq(contentRestrictionsTable.cause, "known_copy"), isNull(contentRestrictionsTable.liftedAt),
  ));
  return x?.id ?? null;
}

async function resetLimits(): Promise<void> {
  await db.execute(sql`DELETE FROM rate_limit_counters WHERE key_raw LIKE '%reports.%'`);
}

// The hooks are this file's own: with test isolation off, a file-wide hook that
// removes the fal key would run while another file's tests do (PR #1800).
describe("copy matching on arrival (Issue #1635)", () => {
  before(async () => {
    falKey = process.env["FAL_AI_API_KEY"];
    falKeyAlt = process.env["FAL_KEY"];
    delete process.env["FAL_AI_API_KEY"];
    delete process.env["FAL_KEY"];
    photos.setUp();
    await resetLimits();
    const f = await insertLiveFact({ text: `${PREFIX}{NAME} {lifts|lift} a mountain.`, canonicalText: "x", enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag());
    factId = f.id;
    admin = await user({ isAdmin: true });
  });

  after(async () => {
    await db.execute(sql`DELETE FROM overhypes WHERE created_by_id LIKE ${`${PREFIX}%`}`);
    await db.execute(sql`DELETE FROM image_provenance WHERE actor_user_id LIKE ${`${PREFIX}%`}`);
    await db.execute(sql`DELETE FROM upload_image_metadata WHERE user_id LIKE ${`${PREFIX}%`}`);
    await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`)).catch(() => undefined);
    await db.delete(factsTable).where(eq(factsTable.id, factId)).catch(() => undefined);
    await photos.tearDown();
    if (falKey === undefined) delete process.env["FAL_AI_API_KEY"]; else process.env["FAL_AI_API_KEY"] = falKey;
    if (falKeyAlt === undefined) delete process.env["FAL_KEY"]; else process.env["FAL_KEY"] = falKeyAlt;
  });

  describe("the three arrival cases", () => {
    it("an open report gains copies that arrive, unrestricted; uphold hides them; a copy after uphold is hidden at once, recorded and audited; the upload itself succeeds", async () => {
      await resetLimits();
      const bytes = await picture();
      const [owner, other, third] = [await user(), await user(), await user()];
      const original = await upload(owner, bytes);
      const r = await reportIntimate(original);
      assert.equal(r.hashState, "recorded", "intake records the picture's hashes");

      const early = await upload(other, bytes);
      const earlyOverhype = await overhypeFrom(other, early);
      let row = await reportRow(r.id);
      assert.deepEqual(copyKeys(row), [`overhype:${earlyOverhype}:before_decision`, `photo:${early}:before_decision`].sort());
      assert.equal(await isRestricted("photo", early), false, "a copy of an open report waits for the decision");
      assert.equal(await isRestricted("overhype", earlyOverhype), false);

      await upholdReport(r.id, admin, "confirmed");
      assert.equal(await isRestricted("photo", early), true);
      assert.equal(await isRestricted("overhype", earlyOverhype), true);

      const late = await upload(third, bytes);
      assert.equal(await isRestricted("photo", late), true, "hidden the moment it is stored (Q21: 1)");
      row = await reportRow(r.id);
      assert.ok(copyKeys(row).includes(`photo:${late}:after_decision`));
      assert.equal(row.status, "closed", "nothing reopens");
      const audit = await db.select().from(adminActionsTable).where(and(eq(adminActionsTable.action, "known_copy_restricted"), sql`${adminActionsTable.detail}->>'key' = ${late}`));
      assert.equal(audit.length, 1);
      assert.equal(audit[0]!.actorId, null, "the system acted, not David");
    });

    it("a different picture, a re-encoded copy and a dismissed report's picture are all left alone", async () => {
      await resetLimits();
      const bytes = await picture();
      const owner = await user();
      const uploader = await user();
      const original = await upload(owner, bytes);
      const r = await reportIntimate(original);
      await upholdReport(r.id, admin, "confirmed");

      const different = await upload(uploader, await picture());
      const reencoded = await upload(uploader, await sharp(bytes).jpeg({ quality: 70 }).toBuffer());
      assert.equal(await isRestricted("photo", different), false);
      assert.equal(await isRestricted("photo", reencoded), false, "only byte-identical copies match; nothing perceptual");

      const dismissedBytes = await picture();
      const d = await reportIntimate(await upload(owner, dismissedBytes));
      await dismissReport(d.id, admin, "not this");
      const afterDismiss = await upload(uploader, dismissedBytes);
      assert.equal(await isRestricted("photo", afterDismiss), false, "a dismissed report matches nothing");
      assert.equal((await reportRow(d.id)).knownCopies.length, 0);
    });
  });

  describe("Q22: 1 — lifting", () => {
    it("lifting a copy releases only it and tells nobody; it is not re-hidden; a new Overhype from it is hidden; lifting the reported picture stops matching", async () => {
      await resetLimits();
      const bytes = await picture();
      const [owner, uploader] = [await user(), await user()];
      const original = await upload(owner, bytes);
      const r = await reportIntimate(original);
      await upholdReport(r.id, admin, "confirmed");
      await db.update(contentReportsTable).set({ ownerNotifiedAt: null }).where(eq(contentReportsTable.id, r.id));

      const copy = await upload(uploader, bytes);
      const x = await activeCopyRestriction("photo", copy, r.id);
      assert.ok(x);
      await liftOneRestriction(x, admin, "this one is fine");
      assert.equal(await isRestricted("photo", copy), false);
      assert.equal(await isRestricted("photo", original), true, "the original stays hidden");
      assert.equal((await reportRow(r.id)).ownerNotifiedAt, null, "lifting a copy sends no restored mail");

      const fromCopy = await overhypeFrom(uploader, copy);
      assert.equal(await isRestricted("overhype", fromCopy), true, "a new Overhype from a lifted copy is a new copy while the report stands");
      assert.equal(await isRestricted("photo", copy), false, "the lifted copy is not hidden again");

      // Lifting the reported picture itself reverses the report: nothing new matches.
      const [own] = await db.select({ id: contentRestrictionsTable.id }).from(contentRestrictionsTable).where(and(
        eq(contentRestrictionsTable.targetKind, "photo"), eq(contentRestrictionsTable.targetKey, original),
        eq(contentRestrictionsTable.reportId, r.id), isNull(contentRestrictionsTable.liftedAt),
      ));
      await liftOneRestriction(own!.id, admin, "reversed");
      const afterReversal = await upload(uploader, bytes);
      assert.equal(await isRestricted("photo", afterReversal), false);
      assert.equal(await isRestricted("overhype", fromCopy), true, "copies already hidden stay hidden until lifted one by one");
    });
  });

  describe("matching outlives the original, and catches up", () => {
    it("still matches after the original and its provenance are gone", async () => {
      await resetLimits();
      const bytes = await picture();
      const [owner, uploader] = [await user(), await user()];
      const original = await upload(owner, bytes);
      const r = await reportIntimate(original);
      await upholdReport(r.id, admin, "confirmed");
      await db.delete(imageProvenanceTable).where(eq(imageProvenanceTable.objectPath, original));
      await db.delete(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.objectPath, original));
      const copy = await upload(uploader, bytes);
      assert.equal(await isRestricted("photo", copy), true);
    });

    it("an old-format report is recorded by the next upload before it matches; uphold records its own first and finds a copy the old release admitted", async () => {
      await resetLimits();
      const [owner, uploader] = [await user(), await user()];

      const bytesA = await picture();
      const a = await reportIntimate(await upload(owner, bytesA));
      // As the previous release would have left it: no hashes, pending.
      await db.delete(reportMatchHashesTable).where(eq(reportMatchHashesTable.reportId, a.id));
      await db.update(contentReportsTable).set({ hashState: null }).where(eq(contentReportsTable.id, a.id));
      const copyA = await upload(uploader, bytesA);
      assert.equal((await reportRow(a.id)).hashState, "recorded");
      assert.ok(copyKeys(await reportRow(a.id)).includes(`photo:${copyA}:before_decision`));

      const bytesB = await picture();
      const b = await reportIntimate(await upload(owner, bytesB));
      await db.delete(reportMatchHashesTable).where(eq(reportMatchHashesTable.reportId, b.id));
      await db.update(contentReportsTable).set({ hashState: null }).where(eq(contentReportsTable.id, b.id));
      // A copy the old release admitted: its rows, with no admission.
      const oldCopy = await photos.seed(uploader);
      const sha = (await db.select({ h: imageProvenanceTable.sha256 }).from(imageProvenanceTable).where(eq(imageProvenanceTable.objectPath, b.targetKey)))[0]!.h;
      await db.insert(imageProvenanceTable).values({ id: Date.now() * 1000 + 7, kind: "upload", actorKind: "system", snapshot: {}, byteSize: 1, objectPath: oldCopy, sha256: sha, mime: "image/jpeg" } as never);
      await upholdReport(b.id, admin, "confirmed");
      assert.equal((await reportRow(b.id)).hashState, "recorded");
      assert.equal(await isRestricted("photo", oldCopy), true, "uphold's own catch-up finds and hides it");
    });

    it("a report with no recoverable hash is unmatchable, never left pending", async () => {
      const owner = await user();
      const seeded = await photos.seed(owner);
      const r = await reportIntimate(seeded);
      assert.equal(r.hashState, "unmatchable", "a seeded file with no provenance has nothing to match on");
      const pending = await db.transaction(async (tx) => { await enterCopyBoundary(tx); return recordPendingHashes(tx); });
      assert.ok(!pending.unmatchable.includes(r.id), "a final state is not revisited");
    });
  });

  describe("overlaps", () => {
    it("an upload waiting on the boundary while uphold runs ends hidden, in either order; two uploads at once are both listed", async () => {
      await resetLimits();
      const bytes = await picture();
      const [owner, u1, u2, u3] = [await user(), await user(), await user(), await user()];
      const r = await reportIntimate(await upload(owner, bytes));

      // Hold the boundary, start an upload and the uphold behind it, release.
      let release!: () => void;
      const held = new Promise<void>((res) => { release = res; });
      let locked!: () => void;
      const isLocked = new Promise<void>((res) => { locked = res; });
      const holder = db.transaction(async (tx) => { await enterCopyBoundary(tx); locked(); await held; });
      await isLocked;
      const racing = upload(u1, bytes);
      const deciding = upholdReport(r.id, admin, "confirmed");
      await waitForLockWaiters(2).finally(release);
      await holder;
      const [racedPath] = await Promise.all([racing, deciding]);
      assert.equal(await isRestricted("photo", racedPath), true, "found by uphold, or hidden on arrival after it");

      const [p2, p3] = await Promise.all([upload(u2, bytes), upload(u3, bytes)]);
      const keys = copyKeys(await reportRow(r.id));
      for (const p of [racedPath, p2, p3]) assert.ok(keys.some((k) => k.startsWith(`photo:${p}:`)), `${p} is listed`);
    });

    it("an Overhype whose source is hidden between its checks and its insert is refused", async () => {
      await resetLimits();
      const uploader = await user();
      const key = await upload(uploader, await picture());
      await db.transaction((tx) => placeRestriction(tx, { kind: "photo", key, cause: "report", reportId: null, placedBy: admin }));
      // userOwnsUpload refuses a restricted upload first; the insert's own re-check is the backstop for the window between.
      await assert.rejects(overhypeFrom(uploader, key), (e: unknown) => e instanceof CreateOverhypeError && e.status === 403);
    });
  });

  describe("a report about nothing (Codex, PR #1661 round 1)", () => {
    it("a report whose key only collides with a real AI Image's id gains no Overhype while open and hides none on uphold", async () => {
      const owner = await user();
      const [o] = await db.insert(userAiImagesTable).values({
        userId: owner, factId, gender: "neutral", storagePath: `/objects/${randomUUID()}.png`, imageType: "member_picture", permalinkSlug: `p9c${randomUUID().slice(0, 8)}`,
      } as never).returning({ id: userAiImagesTable.id });
      const overhypeOf = async () => (await db.insert(overhypesTable).values({
        factId, createdById: owner, templateId: "legacy", renderedFactText: "x", imageUrl: "/x", permalinkSlug: `p9m${randomUUID().replace(/-/g, "").slice(0, 10)}`,
        isPublic: true, imageSource: { type: "ai_picture", aiImageId: o!.id },
      } as never).returning({ id: overhypesTable.id }))[0]!.id;
      const before = await overhypeOf();
      // The reporter typed the AI Image's number, not its link: nothing by that link existed.
      await submitReport({
        kind: "ai_image", key: String(o!.id), category: "about_me", intimate: true, details: null, form: { signature: "x", goodFaith: true }, intake: "legal",
        reporterUserId: null, reporterName: "A Person", reporterEmail: "person@test.local", addressHash: `addr-${randomUUID()}`, networkHash: null,
      }, asReq());
      const [r] = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "ai_image"), eq(contentReportsTable.targetKey, String(o!.id))));
      assert.equal(r!.targetSnapshot.existed, false);

      const during = await overhypeOf();
      await db.transaction(async (tx) => { await enterCopyBoundary(tx, "admission"); await admitOverhype(tx, during, { kind: "ai_image", key: String(o!.id) }); });
      assert.equal((await reportRow(r!.id)).knownCopies.length, 0, "an open report about nothing gains no copy");

      await upholdReport(r!.id, admin, "upheld anyway");
      assert.equal(await isRestricted("overhype", before), false);
      assert.equal(await isRestricted("overhype", during), false);
      assert.equal((await reportRow(r!.id)).knownCopies.length, 0);
    });
  });

  describe("the Reports page", () => {
    it("opens a closed report by id outside the latest 200, with each copy's state and its own restriction; child safety shows no lift", async () => {
      await resetLimits();
      const bytes = await picture();
      const [owner, uploader] = [await user(), await user()];
      const r = await reportIntimate(await upload(owner, bytes));
      await upholdReport(r.id, admin, "confirmed");
      const copy = await upload(uploader, bytes);
      const governed = await upload(uploader, bytes);
      await db.transaction((tx) => placeRestriction(tx, { kind: "photo", key: governed, cause: "child_safety", reportId: null, placedBy: admin }));
      // Push it out of the closed list's first page.
      await db.update(contentReportsTable).set({ closedAt: new Date("2000-01-01") }).where(eq(contentReportsTable.id, r.id));

      const app = buildTestApp({ kind: "authenticated", userId: admin }, express.Router().use(adminReportsRouter));
      const res = await request(app).get(`/api/admin/reports?report=${r.id}`);
      assert.equal(res.status, 200);
      assert.equal(res.body.reports.length, 1);
      const copies = res.body.reports[0].copies as Array<{ key: string; found: string; restriction: { id: number; active: boolean } | null; childSafety: boolean }>;
      const c = copies.find((x) => x.key === copy)!;
      assert.equal(c.found, "after_decision");
      assert.equal(c.restriction?.active, true);
      assert.equal(c.restriction?.id, await activeCopyRestriction("photo", copy, r.id));
      assert.equal(copies.find((x) => x.key === governed)!.childSafety, true);
      const ref = (c as unknown as { ref: { slug: string | null; owner: { id: string } | null } }).ref;
      assert.equal(ref.owner?.id, uploader, "each copy names its owner beside its Lift");

      await liftOneRestriction(c.restriction!.id, admin, "fine");
      const again = await request(app).get(`/api/admin/reports?report=${r.id}`);
      const lifted = (again.body.reports[0].copies as typeof copies).find((x) => x.key === copy)!;
      assert.equal(lifted.restriction?.active, false, "the row shows it lifted");
      assert.equal((await request(app).get("/api/admin/reports?report=nope")).status, 400);
    });
  });
});
