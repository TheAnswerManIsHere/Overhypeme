/**
 * @purpose A child-safety case holds every version its report recorded (Issue #2029; docs/plans/PLAN_CHILD_SAFETY_BOTH_VERSIONS.md, *Server invariants*): a failed or uncertain handoff leaves no half case and never deletes a committed case's file; one item has one case under concurrent confirmation; a later report adds only what the case lacks; deletion and disposal wait for the last file; a transfer sends one named file to an address of its own. Synthetic squares only.
 * @subsystem legal-safety
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import type { Request } from "express";
import { and, asc, eq, inArray, like, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  contentReportsTable, factsTable, ncmecReportsTable, ncmecSafetyAuditLogTable, pictureEnlargementsTable,
  quarantinedOverhypesTable, userAiImagesTable, usersTable, type EvidenceVersion,
} from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";

import { waitForLockWaiters } from "./helpers/lockWaiters.js";
import { photoBackgrounds, solidJpeg } from "./helpers/photoBackground.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { submitReport } from "../lib/reports/intake.js";
import { confirmChildSafety } from "../lib/reports/actions.js";
import { HandoffFiles, type HandoffStorage } from "../lib/reports/handoff.js";
import { lockReportTarget } from "../lib/reports/restrictions.js";
import { disposeChildSafetyMaterial } from "../lib/reports/childSafetyDisposal.js";
import { listSafetyCases, purgeChildSafetyEvidence, recordFiling, recoverMissingCaseRows, setHold } from "../lib/moderation/safetyCases.js";
import { transferEvidence } from "../lib/moderation/evidenceTransfer.js";

const PREFIX = "t-csboth-";
const photos = photoBackgrounds();
const storage = new ObjectStorageService();
const factIds: number[] = [];
const caseIds: number[] = [];
let factId = 0;
let admin = "";

async function user(isAdmin = false): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id, email: `${id}@test.local`, displayName: "Someone", pronouns: "they/them", isAdmin, membershipTier: "legendary", emailVerifiedAt: new Date(), onboardingCompletedAt: new Date() });
  return id;
}

/** A square of its own size and colour, stored. */
let made = 0;
async function stored(): Promise<string> {
  made++;
  return storage.uploadObjectBuffer({ subPath: `member-pictures/${randomUUID()}.jpg`, buffer: solidJpeg(32 + made, 32, `#${(made * 12345).toString(16).padStart(6, "0").slice(-6)}`), contentType: "image/jpeg" });
}
const bytesAt = async (path: string): Promise<Buffer> => (await (await storage.getObjectEntityFile(path)).download())[0];
const exists = async (path: string): Promise<boolean> => storage.getObjectEntityFile(path).then(() => true, () => false);

interface Pic { id: number; slug: string; owner: string; original: string; page: string; maxed: string | null }
async function maxIt(pic: Pic): Promise<string> {
  pic.maxed = await stored();
  await db.insert(pictureEnlargementsTable).values({
    imageId: pic.id, userId: pic.owner, requestId: randomUUID(), state: "done", periodRef: "day:2026-01-01", factor: 2,
    enlargedPath: await stored(), enlargedMarkedPath: pic.maxed, finishedAt: new Date(),
  });
  return pic.maxed;
}
async function aiImage(maxed = true): Promise<Pic> {
  const owner = await user();
  const slug = randomUUID().replace(/-/g, "").slice(0, 10);
  const [original, page] = [await stored(), await stored()];
  const [row] = await db.insert(userAiImagesTable).values({ userId: owner, factId, gender: "neutral", storagePath: original, markedPath: page, imageType: "member_picture", permalinkSlug: slug, isPublic: true } as never).returning({ id: userAiImagesTable.id });
  const pic: Pic = { id: row!.id, slug, owner, original, page, maxed: null };
  if (maxed) await maxIt(pic);
  return pic;
}

async function report(pic: Pic): Promise<number> {
  await submitReport({
    kind: "ai_image", key: pic.slug, category: "minor", intimate: false, details: null, form: {}, intake: "legal", reporterUserId: null,
    reporterName: null, reporterEmail: null, addressHash: `addr-${randomUUID()}`, networkHash: null,
  }, { user: undefined } as unknown as Request);
  const [r] = await db.select({ id: contentReportsTable.id }).from(contentReportsTable)
    .where(and(eq(contentReportsTable.targetKind, "ai_image"), eq(contentReportsTable.targetKey, String(pic.id)))).orderBy(sql`id DESC`).limit(1);
  return r!.id;
}

const casesOf = (pic: Pic) => db.select().from(quarantinedOverhypesTable).where(sql`request_metadata->>'targetKind' = 'ai_image' AND request_metadata->>'targetKey' = ${String(pic.id)}`).orderBy(asc(quarantinedOverhypesTable.id));
async function caseOf(pic: Pic) {
  const all = await casesOf(pic);
  assert.equal(all.length, 1, "one item, one case");
  const [row] = await db.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.quarantineId, all[0]!.id));
  if (row) caseIds.push(row.id);
  return { q: all[0]!, versions: all[0]!.evidenceVersions as EvidenceVersion[], row: row! };
}
const auditOf = (caseId: number, action: string) => db.select().from(ncmecSafetyAuditLogTable)
  .where(and(eq(ncmecSafetyAuditLogTable.reportId, caseId), eq(ncmecSafetyAuditLogTable.action, action as never))).orderBy(asc(ncmecSafetyAuditLogTable.id));

/** Every restricted file named for a report. */
async function filesNamedFor(reportId: number): Promise<string[]> {
  const { storageClient } = await import("../lib/storageClient.js");
  const [files] = await storageClient().bucket("test-bucket").getFiles({ prefix: "private/restricted/quarantine/" });
  return files.map((f) => f.name).filter((n) => n.includes(`/report-${reportId}-`));
}

/** The storage service with some calls replaced. */
const storageWith = (over: Partial<HandoffStorage>): HandoffStorage => ({
  getObjectEntityFile: (p) => storage.getObjectEntityFile(p), downloadObject: (f, t) => storage.downloadObject(f, t),
  uploadRestrictedObjectBuffer: (i) => storage.uploadRestrictedObjectBuffer(i), deleteObject: (p, o) => storage.deleteObject(p, o), ...over,
});

async function due(pic: Pic): Promise<number> {
  const { row } = await caseOf(pic);
  await db.update(ncmecReportsTable).set({ manuallyFiledAt: new Date(Date.now() - 400 * 86_400_000), submissionStatus: "filed_manually", manualReportId: "T1", evidenceRetentionUntil: new Date(Date.now() - 86_400_000) }).where(eq(ncmecReportsTable.id, row.id));
  return row.id;
}

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("childSafety.bothVersions", () => {
before(async () => {
  photos.setUp();
  const f = await insertLiveFact({ text: `${PREFIX}{NAME} keeps both ${randomUUID()}.`, canonicalText: "x", enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag());
  factId = f.id;
  factIds.push(f.id);
  admin = await user(true);
});
after(async () => {
  // Nothing this file made stays due, or unfiled, for another file's daily run.
  if (caseIds.length) await db.update(ncmecReportsTable).set({ evidenceDeletedAt: new Date(), submissionStatus: "not_reportable" }).where(inArray(ncmecReportsTable.id, caseIds));
  await db.execute(sql`DELETE FROM user_ai_images WHERE user_id LIKE ${`${PREFIX}%`}`);
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`)).catch(() => undefined);
  await db.delete(factsTable).where(inArray(factsTable.id, factIds)).catch(() => undefined);
  photos.tearDown();
});

describe("making a case", () => {
  it("holds each recorded version's own bytes, the larger first", async () => {
    const pic = await aiImage();
    await confirmChildSafety(await report(pic), admin, null);
    const { q, versions } = await caseOf(pic);
    assert.deepEqual(versions.map((v) => [v.version, v.source]), [["maxed", pic.maxed], ["page", pic.page]]);
    for (const v of versions) assert.ok((await bytesAt(v.path!)).equals(await bytesAt(v.source!)));
    assert.equal(q.evidenceObjectPath, versions[0]!.path, "the case's first path is its first stored file");
  });

  it("uses the picture's own original when only the marked page file is gone", async () => {
    const pic = await aiImage();
    const id = await report(pic);
    await storage.deleteObject(pic.page);
    await confirmChildSafety(id, admin, null);
    const { versions } = await caseOf(pic);
    assert.ok((await bytesAt(versions[1]!.path!)).equals(await bytesAt(pic.original)));
  });

  it("every version gone, a failed read, a failed store or a failed decision: no case, no file, and a retry carries both", async () => {
    const pic = await aiImage();
    const id = await report(pic);
    let uploads = 0;
    const failures: Record<string, Partial<HandoffStorage>> = {
      read: { downloadObject: async (f, t) => { if (f.name.endsWith(pic.page.split("/").pop()!)) throw new Error("storage down"); return storage.downloadObject(f, t); } },
      store: { uploadRestrictedObjectBuffer: async (i) => { if (++uploads % 2 === 0) throw new Error("storage down"); return storage.uploadRestrictedObjectBuffer(i); } },
    };
    for (const [what, over] of Object.entries(failures)) {
      await assert.rejects(confirmChildSafety(id, admin, null, storageWith(over)), /did not complete/, what);
      assert.equal((await casesOf(pic)).length, 0, `${what}: no case`);
      assert.deepEqual(await filesNamedFor(id), [], `${what}: no file`);
    }
    await db.execute(sql.raw(`CREATE OR REPLACE FUNCTION t_csboth_refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id = ${id} AND NEW.status = 'closed' THEN RAISE EXCEPTION 'refused'; END IF; RETURN NEW; END $$`));
    await db.execute(sql.raw("CREATE TRIGGER t_csboth_refuse BEFORE UPDATE ON content_reports FOR EACH ROW EXECUTE FUNCTION t_csboth_refuse()"));
    try { await assert.rejects(confirmChildSafety(id, admin, null)); } finally {
      await db.execute(sql.raw("DROP TRIGGER t_csboth_refuse ON content_reports"));
      await db.execute(sql.raw("DROP FUNCTION t_csboth_refuse()"));
    }
    assert.equal((await casesOf(pic)).length, 0, "the decision rolled back, and the case with it");
    assert.deepEqual(await filesNamedFor(id), []);
    await confirmChildSafety(id, admin, null);
    assert.equal((await caseOf(pic)).versions.filter((v) => v.path).length, 2);

    const lost = await aiImage();
    const lostId = await report(lost);
    for (const p of [lost.maxed!, lost.page, lost.original]) await storage.deleteObject(p);
    await assert.rejects(confirmChildSafety(lostId, admin, null), /did not complete/);
    assert.equal((await casesOf(lost)).length, 0);
  });

  it("a write still committing is waited for, and its files are never deleted; a write whose answer was lost is kept", async () => {
    const pic = await aiImage();
    const target = { id: await report(pic), targetKind: "ai_image" as const, targetKey: String(pic.id) };
    const files = new HandoffFiles(target);
    const path = await files.store({ bytes: solidJpeg(20, 20), contentType: "image/jpeg" });
    let commit!: () => void;
    const mayCommit = new Promise<void>((r) => { commit = r; });
    let holding!: () => void;
    const held = new Promise<void>((r) => { holding = r; });
    const writer = db.transaction(async (tx) => {
      await lockReportTarget(tx, target.targetKind, target.targetKey);
      await tx.insert(quarantinedOverhypesTable).values({ evidenceObjectPath: "/objects/restricted/quarantine/other.jpg", source: "human_report", reportIntent: false, evidenceVersions: [{ version: "maxed", source: "x", path: "/objects/restricted/quarantine/other.jpg" }, { version: "page", source: "y", path }] });
      holding();
      await mayCommit;
    });
    await held;
    let settled = false;
    const settling = files.settle().then(() => { settled = true; });
    try {
      await waitForLockWaiters(1);
      assert.equal(settled, false, "it waits for the writer");
    } finally {
      commit(); // released on a failure too, or the held transaction hangs the shard
    }
    await Promise.all([writer, settling]);
    assert.equal(await exists(path), true, "a committed case names it");

    const lost = new HandoffFiles(target, storageWith({ uploadRestrictedObjectBuffer: async (i) => { await storage.uploadRestrictedObjectBuffer(i); throw new Error("connection reset"); } }));
    const before = (await filesNamedFor(target.id)).length;
    await assert.rejects(lost.store({ bytes: solidJpeg(20, 20), contentType: "image/jpeg" }));
    await lost.settle();
    assert.equal((await filesNamedFor(target.id)).length, before + 1, "kept, and found by the report's id");
  });

  it("two reports confirmed at once make one case", async () => {
    const pic = await aiImage();
    const ids = [await report(pic), await report(pic)];
    const out = await Promise.all(ids.map((id) => confirmChildSafety(id, admin, null)));
    assert.equal(out[0]!.quarantineId, out[1]!.quarantineId);
    assert.equal(out.filter((o) => o.linked).length, 1);
    assert.equal((await caseOf(pic)).versions.length, 2);
  });

  it("only a member's report may carry a list", async () => {
    for (const [source, versions] of [["arachnid", [{ version: "page", source: null, path: "/x" }]], ["human_report", []]] as const) {
      await assert.rejects(db.insert(quarantinedOverhypesTable).values({ evidenceObjectPath: "/x", source, evidenceVersions: versions as never }),
        (e: Error & { cause?: { message?: string } }) => /evidence_versions_check/.test(`${e.message} ${e.cause?.message ?? ""}`));
    }
  });
});

describe("a later report on the same item", () => {
  it("the case's own report, confirmed again after a lost decision, only links", async () => {
    const pic = await aiImage(false);
    const id = await report(pic);
    const [q] = await db.insert(quarantinedOverhypesTable).values({ evidenceObjectPath: "/objects/restricted/quarantine/none.jpg", source: "human_report", reportIntent: true, requestMetadata: { contentReportId: id, targetKind: "ai_image", targetKey: String(pic.id) } }).returning({ id: quarantinedOverhypesTable.id });
    const out = await confirmChildSafety(id, admin, null);
    assert.deepEqual(out, { quarantineId: q!.id, linked: true });
    assert.equal((await casesOf(pic))[0]!.evidenceVersions, null, "nothing is added");
    await recoverMissingCaseRows();
    await caseOf(pic);
  });

  it("fills in a version that was gone, under its own number, and keeps the filed fact through a correction", async () => {
    const pic = await aiImage();
    const [first, second] = [await report(pic), await report(pic)];
    const bytes = await bytesAt(pic.maxed!);
    await storage.deleteObject(pic.maxed!);
    await confirmChildSafety(first, admin, null);
    let c = await caseOf(pic);
    assert.deepEqual(c.versions.map((v) => v.path !== null), [false, true]);
    const kept = c.versions[1]!.path;
    await recordFiling(c.row.id, { ncmecReportId: "111", ncmecReportIdConfirm: "111" }, { userId: admin, label: "t" });
    await storage.uploadObjectBuffer({ subPath: pic.maxed!.replace("/objects/", ""), buffer: bytes, contentType: "image/jpeg" });
    await confirmChildSafety(second, admin, null);
    c = await caseOf(pic);
    assert.equal(c.versions.length, 2);
    assert.ok((await bytesAt(c.versions[0]!.path!)).equals(bytes));
    assert.equal(c.versions[1]!.path, kept, "the other file keeps its number and its bytes");
    assert.equal(c.versions[0]!.goneReportId, first, "its history stays");
    const [entry] = await auditOf(c.row.id, "evidence_added");
    assert.deepEqual({ file: (entry!.afterState as { file: number }).file, filed: (entry!.afterState as { afterFiling: boolean }).afterFiling }, { file: 1, filed: true });
    await recordFiling(c.row.id, { ncmecReportId: "222", ncmecReportIdConfirm: "222", reason: "typo" }, { userId: admin, label: "t" });
    const shown = (await listSafetyCases()).find((x) => x.id === c.row.id)!;
    assert.equal(shown.files[0]!.addedAfterFiling, true);
  });

  it("an earlier case: what its report recorded names its file; different bytes are added; a held one gains, a deleted one only links", async () => {
    const earlier = async (pic: Pic, file: string, from: number | null) => {
      const path = `/objects/restricted/quarantine/${randomUUID()}.jpg`;
      await storage.uploadRestrictedObjectBuffer({ subPath: path.replace("/objects/", ""), buffer: await bytesAt(file), contentType: "image/jpeg" });
      await db.insert(quarantinedOverhypesTable).values({ evidenceObjectPath: path, source: "human_report", reportIntent: true, requestMetadata: { contentReportId: from, targetKind: "ai_image", targetKey: String(pic.id) } });
      await recoverMissingCaseRows();
      return (await caseOf(pic)).row.id;
    };
    // Identified by the report that made it.
    const named = await aiImage();
    const [a, b] = [await report(named), await report(named)];
    const namedCase = await earlier(named, named.maxed!, a);
    await setHold(namedCase, true, "a hold", { userId: admin, label: "t" });
    await confirmChildSafety(b, admin, null);
    assert.deepEqual((await caseOf(named)).versions.map((v) => v.version), ["maxed", "page"]);

    // Not identified, and no version matches: all of it is kept.
    const other = await aiImage();
    await earlier(other, await stored(), null);
    await confirmChildSafety(await report(other), admin, null);
    assert.deepEqual((await caseOf(other)).versions.map((v) => v.version), ["record", "maxed", "page"]);

    // Its evidence is deleted: the report links, and nothing is added.
    const gone = await aiImage();
    const id = await earlier(gone, gone.page, null);
    await db.update(ncmecReportsTable).set({ evidenceDeletedAt: new Date() }).where(eq(ncmecReportsTable.id, id));
    assert.equal((await confirmChildSafety(await report(gone), admin, null)).linked, true);
    assert.equal((await caseOf(gone)).versions, null);
  });

  it("an addition whose audit entry cannot be written is rolled back with the decision, and its file removed", async () => {
    const pic = await aiImage(false);
    const first = await report(pic);
    await maxIt(pic);
    const second = await report(pic);
    await confirmChildSafety(first, admin, null);
    await db.execute(sql.raw("CREATE OR REPLACE FUNCTION t_csboth_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action = 'evidence_added' THEN RAISE EXCEPTION 'refused'; END IF; RETURN NEW; END $$"));
    await db.execute(sql.raw("CREATE TRIGGER t_csboth_audit BEFORE INSERT ON ncmec_safety_audit_log FOR EACH ROW EXECUTE FUNCTION t_csboth_audit()"));
    try { await assert.rejects(confirmChildSafety(second, admin, null), /did not complete/); } finally {
      await db.execute(sql.raw("DROP TRIGGER t_csboth_audit ON ncmec_safety_audit_log"));
      await db.execute(sql.raw("DROP FUNCTION t_csboth_audit()"));
    }
    assert.equal((await caseOf(pic)).versions.length, 1);
    assert.deepEqual(await filesNamedFor(second), []);
    await confirmChildSafety(second, admin, null);
    assert.equal((await caseOf(pic)).versions.length, 2);
  });
});

describe("deletion", () => {
  it("is marked with the last file only; a hold in between protects the rest; the item's originals wait for it", async () => {
    const pic = await aiImage();
    await confirmChildSafety(await report(pic), admin, null);
    const id = await due(pic);
    const { versions } = await caseOf(pic);
    const only = [{ kind: "ai_image" as const, key: String(pic.id) }];
    const deleted: string[] = [];
    // Storage refuses the second file.
    await purgeChildSafetyEvidence(async (p) => { if (p === versions[1]!.path) throw new Error(`refused ${p}`); deleted.push(p); });
    let c = await caseOf(pic);
    assert.deepEqual(deleted.filter((p) => versions.some((v) => v.path === p)), [versions[0]!.path]);
    assert.equal(c.row.evidenceDeletedAt, null);
    assert.ok(c.versions[0]!.deletedAt && !c.versions[1]!.deletedAt);
    assert.equal((await disposeChildSafetyMaterial({ only })).destroyed, 0, "nothing of the item is destroyed while a file remains");
    assert.equal(await exists(pic.page), true);
    const shown = (await listSafetyCases()).find((x) => x.id === id)!;
    assert.equal(shown.evidenceDeletionFailed, true);
    assert.ok(!JSON.stringify(shown).includes("/objects/"), "the storage error is not shown");

    await setHold(id, true, "asked to", { userId: admin, label: "t" });
    await purgeChildSafetyEvidence(async () => {});
    assert.equal((await caseOf(pic)).row.evidenceDeletedAt, null);
    await setHold(id, false, "over", { userId: admin, label: "t" });
    await purgeChildSafetyEvidence(async () => {});
    c = await caseOf(pic);
    assert.ok(c.row.evidenceDeletedAt);
    assert.equal((await auditOf(id, "evidence_deleted")).length, 1, "one entry for the case");
    assert.equal((await disposeChildSafetyMaterial({ only })).destroyed, 1, "now the item goes");
  });

  it("a hold asked for while the first of two files is being deleted keeps the second", async () => {
    const pic = await aiImage();
    await confirmChildSafety(await report(pic), admin, null);
    const id = await due(pic);
    const { versions } = await caseOf(pic);
    let holding: Promise<void> | null = null, waitingOn: string[] = [];
    await purgeChildSafetyEvidence(async (p) => {
      if (p !== versions[0]!.path) return;
      holding = setHold(id, true, "asked to", { userId: admin, label: "t" });
      await waitForLockWaiters(1);
      // In a queue granted in the order asked. A row lock is not one: the deletion's next turn could be granted first (Issue #2266).
      const { rows } = await db.execute<{ kind: string }>(sql`SELECT l.locktype AS kind FROM pg_locks l JOIN pg_stat_activity a USING (pid) WHERE NOT l.granted AND a.datname = current_database()`);
      waitingOn = rows.map((r) => r.kind);
    });
    await holding;
    assert.deepEqual(waitingOn, ["advisory"]);
    const c = await caseOf(pic);
    // The hold was first in line for the case, so it is placed before the second file's turn.
    assert.deepEqual(c.versions.map((v) => Boolean(v.deletedAt)), [true, false]);
    assert.equal(c.row.evidenceDeletedAt, null);
  });

  it("a file added while the deletion waits for the case is seen, and a deletion under way finishes before an addition looks", async () => {
    const pic = await aiImage(false);
    const first = await report(pic);
    await maxIt(pic);
    const second = await report(pic);
    await confirmChildSafety(first, admin, null);
    const id = await due(pic);
    // The addition holds the case first; the deletion then finds two files.
    let resume!: () => void;
    const paused = new Promise<void>((r) => { resume = r; });
    let reached!: () => void;
    const storing = new Promise<void>((r) => { reached = r; });
    const adding = confirmChildSafety(second, admin, null, storageWith({ uploadRestrictedObjectBuffer: async (i) => { reached(); await paused; return storage.uploadRestrictedObjectBuffer(i); } }));
    await storing;
    const deleted: string[] = [];
    const purging = purgeChildSafetyEvidence(async (p) => { deleted.push(p); });
    try {
      await waitForLockWaiters(1);
      assert.equal(deleted.length, 0, "the deletion waits");
    } finally {
      resume();
    }
    await Promise.all([adding, purging]);
    let c = await caseOf(pic);
    assert.equal(c.versions.length, 2);
    assert.ok(c.versions.every((v) => v.deletedAt) && c.row.evidenceDeletedAt, "both files, then the mark");
    assert.equal(c.row.id, id);

    // The other order: the last deletion is under way, so the report only links.
    const next = await aiImage(false);
    const a = await report(next);
    await maxIt(next);
    const b = await report(next);
    await confirmChildSafety(a, admin, null);
    await due(next);
    let go!: () => void;
    const gate = new Promise<void>((r) => { go = r; });
    let inside!: () => void;
    const deleting = new Promise<void>((r) => { inside = r; });
    const purge = purgeChildSafetyEvidence(async () => { inside(); await gate; });
    await deleting;
    const linking = confirmChildSafety(b, admin, null);
    try {
      await waitForLockWaiters(1);
    } finally {
      go();
    }
    await purge;
    assert.equal((await linking).linked, true);
    c = await caseOf(next);
    assert.ok(c.row.evidenceDeletedAt);
    assert.equal(c.versions.length, 1, "nothing joins a deleted case");
  });
});

describe("handing over", () => {
  const open = async (path: string) => ({ stream: Readable.from([await bytesAt(path)]), contentType: "image/jpeg" });
  const put = (got: Array<{ url: string; bytes: Buffer }>, status = 200) => (async (url: URL, init: RequestInit) => {
    const chunks: Buffer[] = [];
    for await (const c of init.body as unknown as AsyncIterable<Uint8Array>) chunks.push(Buffer.from(c));
    got.push({ url: String(url), bytes: Buffer.concat(chunks) });
    return new Response(null, { status });
  }) as unknown as typeof fetch;
  const send = (caseId: number, uploadUrl: string, file: number | undefined, f: typeof fetch) =>
    transferEvidence({ caseId, uploadUrl, recipient: "Test", reason: "a test", actor: { userId: admin, label: "t" }, ...(file === undefined ? {} : { file }) }, open, f);

  it("needs a file named, sends that file's bytes, and says what is still owed", async () => {
    const pic = await aiImage();
    await confirmChildSafety(await report(pic), admin, null);
    const { row } = await caseOf(pic);
    const got: Array<{ url: string; bytes: Buffer }> = [];
    await assert.rejects(send(row.id, "https://r.example.test/a", undefined, put(got)), /holds 2 files/);
    await assert.rejects(send(row.id, "https://r.example.test/a", 3, put(got)), /no file 3/);
    assert.equal((await auditOf(row.id, "evidence_transfer_started")).length, 0, "a refusal is before the attempt");
    const one = await send(row.id, "https://r.example.test/a", 1, put(got));
    assert.deepEqual(one.undelivered, ["file 2 (page version)"]);
    assert.ok(got[0]!.bytes.equals(await bytesAt(pic.maxed!)));
    await assert.rejects(send(row.id, "https://r.example.test/a#x", 2, put(got)), /already used for another file/);
    await assert.rejects(send(row.id, "https://r.example.test/b", 2, put(got, 500)), /refused/);
    const two = await send(row.id, "https://r.example.test/b", 2, put(got));
    assert.deepEqual(two.undelivered, []);
    const entries = JSON.stringify(await auditOf(row.id, "evidence_transfer_started"));
    assert.ok(!entries.includes("r.example.test/"), "the address itself is never kept");
  });

  it("two runs at once to one address: one sends", async () => {
    const pic = await aiImage();
    await confirmChildSafety(await report(pic), admin, null);
    const { row } = await caseOf(pic);
    const got: Array<{ url: string; bytes: Buffer }> = [];
    const runs = await Promise.allSettled([1, 2].map((n) => send(row.id, "https://r.example.test/same", n, put(got))));
    assert.equal(runs.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(got.length, 1);
  });
});
});
