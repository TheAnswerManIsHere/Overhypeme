/**
 * Screen-size copies of pictures, Phase 1 (Issue #2017; plan docs/plans/PLAN_SCREEN_SIZE_COPIES.md, Testing
 * Plan). Member uploads only. Each block names the plan's invariant it proves; every block has negative cases.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express, { type Express } from "express";
import request from "supertest";
import sharp from "sharp";
import { and, eq, inArray, like, sql } from "drizzle-orm";

import { db } from "@workspace/db";
import {
  contentReportsTable, contentRestrictionsTable, imageProvenanceTable, pictureCopiesTable, pictureCopyAttemptsTable,
  preservationClaimsTable, storedFileDeletionsTable, uploadImageMetadataTable, usersTable, reportMatchHashesTable,
} from "@workspace/db/schema";

import storageRouter from "../routes/storage.js";
import adminProvenanceRouter from "../routes/adminProvenance.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { finishAndStore } from "../lib/provenance/records.js";
import { makeCopy, makeCopiesOf, __setCopyStoreForTest } from "../lib/pictureCopies/maker.js";
import { __setCopyFileForTest } from "../lib/pictureCopies/serve.js";
import { destroyStoredFiles } from "../lib/reports/preservation.js";
import { recoverCopyAttempts, dryRunMemberUploads, backfillMemberUploads, inAutomaticScope, __setObjectExistsForTest } from "../lib/pictureCopies/work.js";
import { parseSizeParam, resizeForSize, withinBound } from "../lib/pictureCopies/sizes.js";
import { copySourceOf } from "../lib/pictureCopies/paths.js";
import { destroyFiles, childSafetyRefusesPath } from "../lib/reports/preservation.js";
import { hashesOfPaths, itemsWithHashes } from "../lib/reports/targets.js";
import { photoBackgrounds, solidJpeg } from "./helpers/photoBackground.js";

const P = "t_pcopy_";
const photos = photoBackgrounds();
const storage = new ObjectStorageService();
const reportIds: number[] = [];

function app(): Express {
  const a = express();
  a.use(express.json());
  a.use(authMiddleware);
  a.use(storageRouter);
  return a;
}

async function member(): Promise<string> {
  const id = `${P}${randomUUID()}`;
  await db.insert(usersTable).values({ id, email: `${id}@test.local`, membershipTier: "registered" });
  return id;
}

async function bearer(userId: string): Promise<string> {
  return createSession({ user: { id: userId } as unknown as SessionData["user"], access_token: "t" }, userId);
}

/** A stored upload the way the site stores one: its provenance record, then its bytes with its ACL, then its row. */
async function upload(ownerId: string, bytes: Buffer, opts: { visibility?: "public" | "private"; purpose?: "friend"; deleted?: "restorable" | "purge-due" } = {}): Promise<string> {
  const meta = await sharp(bytes).metadata();
  const { objectPath } = await finishAndStore({
    store: storage, subPathFor: (ext) => `uploads/${P}${randomUUID()}.${ext}`, aclPolicy: { owner: ownerId, visibility: opts.visibility ?? "private" },
    bytes, kind: "upload", actor: { kind: "member", userId: ownerId, email: null }, stamp: false,
  });
  await db.insert(uploadImageMetadataTable).values({
    objectPath, userId: ownerId, width: meta.width ?? 0, height: meta.height ?? 0, fileSizeBytes: bytes.length,
    ...(opts.purpose ? { purpose: opts.purpose } : {}),
    ...(opts.deleted === "restorable" ? { deletedAt: new Date(), purgeAfter: new Date(Date.now() + 86_400_000) } : {}),
    ...(opts.deleted === "purge-due" ? { deletedAt: new Date(Date.now() - 2 * 86_400_000), purgeAfter: new Date(Date.now() - 86_400_000) } : {}),
  } as never);
  return objectPath;
}

async function copyRow(source: string, size: string) {
  const [row] = await db.select().from(pictureCopiesTable).where(and(eq(pictureCopiesTable.sourceObjectPath, source), eq(pictureCopiesTable.size, size as never)));
  return row ?? null;
}

async function readStored(path: string): Promise<Buffer> {
  const [bytes] = await (await storage.getObjectEntityFile(path)).download();
  return bytes;
}

async function exists(path: string): Promise<boolean> {
  try { await storage.getObjectEntityFile(path); return true; } catch { return false; }
}

async function report(kind: string, key: string, opts: { intimate?: boolean } = {}): Promise<number> {
  const [r] = await db.insert(contentReportsTable).values({
    targetKind: kind, targetKey: key, targetSnapshot: { existed: true } as never, category: opts.intimate ? "about_me" : "other",
    intimate: opts.intimate ?? false, intake: "member", status: "open", reporterEmail: "r@test.local", addressHash: `addr-${randomUUID()}`,
  } as never).returning({ id: contentReportsTable.id });
  reportIds.push(r!.id);
  return r!.id;
}

function pngWithAlpha(w: number, h: number): Promise<Buffer> {
  return sharp({ create: { width: w, height: h, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0.3 } } }).png().toBuffer();
}

async function animatedGif(w: number, h: number): Promise<Buffer> {
  const frame = (c: number) => sharp({ create: { width: w, height: h, channels: 3, background: { r: c, g: 0, b: 0 } } }).raw().toBuffer();
  const frames = Buffer.concat([await frame(0), await frame(200)]);
  return sharp(frames, { raw: { width: w, height: h * 2, channels: 3, pageHeight: h } as never }).gif().toBuffer();
}

async function cleanup(): Promise<void> {
  const users = await db.select({ id: usersTable.id }).from(usersTable).where(like(usersTable.id, `${P}%`));
  const ups = users.length ? await db.select({ p: uploadImageMetadataTable.objectPath }).from(uploadImageMetadataTable).where(inArray(uploadImageMetadataTable.userId, users.map((u) => u.id))) : [];
  const paths = ups.map((u) => u.p);
  if (paths.length) {
    await db.delete(pictureCopiesTable).where(inArray(pictureCopiesTable.sourceObjectPath, paths));
    await db.delete(pictureCopyAttemptsTable).where(inArray(pictureCopyAttemptsTable.sourceObjectPath, paths));
    await db.delete(uploadImageMetadataTable).where(inArray(uploadImageMetadataTable.objectPath, paths));
  }
  if (reportIds.length) {
    await db.delete(preservationClaimsTable).where(inArray(preservationClaimsTable.reportId, reportIds));
    await db.delete(contentReportsTable).where(inArray(contentReportsTable.id, reportIds));
    reportIds.length = 0;
  }
  await db.delete(contentRestrictionsTable).where(like(contentRestrictionsTable.targetKey, `%${P}%`));
  await db.delete(storedFileDeletionsTable).where(like(storedFileDeletionsTable.path, "/objects/picture-copies/%"));
  await db.delete(usersTable).where(like(usersTable.id, `${P}%`));
}

before(async () => { photos.setUp(); await cleanup(); });
after(async () => { await cleanup(); await photos.tearDown(); __setCopyStoreForTest(null); __setObjectExistsForTest(null); });

describe("sizes: the closed set", () => {
  it("accepts only the five names; anything else, a repeat included, is invalid; absent is no size", () => {
    assert.deepEqual(parseSizeParam(undefined), { ok: true, size: null });
    for (const s of ["avatar", "thumb", "tile", "screen", "og"]) assert.deepEqual(parseSizeParam(s), { ok: true, size: s });
    for (const bad of ["", "160", "THUMB", "huge", ["thumb", "tile"], {}]) assert.deepEqual(parseSizeParam(bad), { ok: false });
  });
  it("a source within a bound has no copy at that size; avatar is within only as a square at most 320", () => {
    assert.equal(withinBound("tile", 640, 400), true);
    assert.equal(withinBound("tile", 641, 400), false);
    assert.equal(withinBound("avatar", 320, 320), true);
    assert.equal(withinBound("avatar", 200, 300), false);
    assert.equal(withinBound("thumb", 160, 90), true);
  });
});

describe("copy shape (Testing Plan 3)", () => {
  it("a JPEG tile is a JPEG, inside 640, never larger than its source", async () => {
    const c = await resizeForSize(solidJpeg(1200, 800), "tile");
    assert.equal(c.format, "jpeg");
    assert.deepEqual([c.width, c.height], [640, 427]);
    assert.equal((await sharp(c.bytes).metadata()).format, "jpeg");
  });
  it("an avatar is a centre square of at most 320, from the shorter side when smaller", async () => {
    const big = await resizeForSize(solidJpeg(1200, 800), "avatar");
    assert.deepEqual([big.width, big.height], [320, 320]);
    const small = await resizeForSize(solidJpeg(200, 300), "avatar");
    assert.deepEqual([small.width, small.height], [200, 200]);
  });
  it("a PNG keeps its transparency; a GIF keeps its animation", async () => {
    const png = await resizeForSize(await pngWithAlpha(900, 600), "tile");
    const pm = await sharp(png.bytes).metadata();
    assert.equal(pm.format, "png");
    assert.equal(pm.hasAlpha, true);
    const gif = await resizeForSize(await animatedGif(800, 400), "thumb");
    const gm = await sharp(gif.bytes, { animated: true }).metadata();
    assert.equal(gm.format, "gif");
    assert.equal(gm.pages, 2);
    assert.deepEqual([gif.width, gif.height], [160, 80]);
  });
  it("orientation is applied: an EXIF-rotated portrait comes out portrait", async () => {
    const landscapeStored = await sharp(solidJpeg(1200, 800)).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const c = await resizeForSize(landscapeStored, "tile");
    assert.ok(c.height > c.width, `expected portrait, got ${c.width}x${c.height}`);
  });
});

describe("making copies: write order, idempotency, eligibility", () => {
  it("publishes each applicable size once, with its own record chained to the source's and matching its bytes", async () => {
    const owner = await member();
    const src = await upload(owner, solidJpeg(1600, 1000));
    const out = await makeCopiesOf(src);
    assert.deepEqual(out, { avatar: "published", thumb: "published", tile: "published" });
    const tile = (await copyRow(src, "tile"))!;
    const bytes = await readStored(tile.objectPath!);
    const [rec] = await db.select().from(imageProvenanceTable).where(eq(imageProvenanceTable.id, tile.provenanceId!));
    const [srcRec] = await db.select().from(imageProvenanceTable).where(eq(imageProvenanceTable.objectPath, src));
    assert.equal(rec!.kind, "screen_copy");
    assert.equal(rec!.sourceProvenanceId, srcRec!.id);
    assert.equal(rec!.sha256, tile.sha256);
    assert.equal((await import("node:crypto")).createHash("sha256").update(bytes).digest("hex"), tile.sha256);
    const [attempt] = await db.select().from(pictureCopyAttemptsTable).where(eq(pictureCopyAttemptsTable.id, tile.attemptId!));
    assert.equal(attempt!.state, "published");
    // A second pass makes nothing.
    assert.deepEqual(await makeCopiesOf(src), {});
    assert.equal(await makeCopy(src, "tile"), "exists");
  });

  it("a source already within a size gets a within record, never a file; a size the kind lacks is not applicable", async () => {
    const owner = await member();
    const src = await upload(owner, solidJpeg(150, 100));
    const out = await makeCopiesOf(src);
    assert.equal(out.thumb, "within");
    assert.equal(out.tile, "within");
    assert.equal(out.avatar, "published");
    assert.equal((await copyRow(src, "thumb"))!.objectPath, null);
    assert.equal(await makeCopy(src, "screen"), "not_applicable");
    assert.equal(await makeCopy(src, "og"), "not_applicable");
  });

  it("refuses a friend's photo, a purge-due photo, a restricted photo and a held photo; a Recently deleted photo is eligible", async () => {
    const owner = await member();
    const friend = await upload(owner, solidJpeg(1000, 800), { purpose: "friend" });
    assert.equal(await makeCopy(friend, "tile"), "not_applicable");
    const due = await upload(owner, solidJpeg(1000, 800), { deleted: "purge-due" });
    assert.equal(await makeCopy(due, "tile"), "ineligible");
    const restricted = await upload(owner, solidJpeg(1000, 800));
    await db.insert(contentRestrictionsTable).values({ targetKind: "photo", targetKey: restricted, cause: "member_threshold" } as never);
    assert.equal(await makeCopy(restricted, "tile"), "ineligible");
    const held = await upload(owner, solidJpeg(1000, 800));
    const rid = await report("photo", held);
    await db.insert(preservationClaimsTable).values({ targetKind: "photo", targetKey: held, reportId: rid, kind: "hold", material: { objectPaths: [held], ownerId: owner } } as never);
    assert.equal(await makeCopy(held, "tile"), "ineligible");
    const restorable = await upload(owner, solidJpeg(1000, 800), { deleted: "restorable" });
    assert.equal(await makeCopy(restorable, "tile"), "published");
  });

  it("a source that becomes restricted between store and publish is not published, and its file is queued and removed", async () => {
    const owner = await member();
    const src = await upload(owner, solidJpeg(1000, 800));
    // A store that restricts the source the moment the copy's bytes are written.
    __setCopyStoreForTest({
      uploadObjectBuffer: async (args) => {
        const p = await storage.uploadObjectBuffer(args);
        await db.insert(contentRestrictionsTable).values({ targetKind: "photo", targetKey: src, cause: "member_threshold" } as never);
        return p;
      },
      readObject: (p) => readStored(p),
    });
    try {
      assert.equal(await makeCopy(src, "tile"), "ineligible");
    } finally {
      __setCopyStoreForTest(null);
    }
    assert.equal(await copyRow(src, "tile"), null);
    const [a] = await db.select().from(pictureCopyAttemptsTable).where(eq(pictureCopyAttemptsTable.sourceObjectPath, src));
    assert.equal(a!.state, "abandoned");
    assert.equal(await exists(a!.objectPath), false);
  });

  it("a store that fails leaves no published copy and queues the attempt's path", async () => {
    const owner = await member();
    const src = await upload(owner, solidJpeg(1000, 800));
    __setCopyStoreForTest({ uploadObjectBuffer: async () => { throw new Error("store down"); }, readObject: (p) => readStored(p) });
    try {
      assert.equal(await makeCopy(src, "tile"), "failed");
    } finally {
      __setCopyStoreForTest(null);
    }
    const [a] = await db.select().from(pictureCopyAttemptsTable).where(eq(pictureCopyAttemptsTable.sourceObjectPath, src));
    assert.equal(a!.state, "abandoned");
    const [q] = await db.select().from(storedFileDeletionsTable).where(eq(storedFileDeletionsTable.path, a!.objectPath));
    assert.equal(q!.reason, "copy_unpublished");
  });
});

describe("serving: access parity, never addressable alone (Testing Plan 1, 2, 8)", () => {
  it("an unknown size is a 400 before any read; no size behaves as before", async () => {
    const owner = await member();
    const src = await upload(owner, solidJpeg(1000, 800), { visibility: "public" });
    const url = `/storage/objects${src.replace(/^\/objects/, "")}`;
    assert.equal((await request(app()).get(`${url}?size=huge`)).status, 400);
    assert.equal((await request(app()).get(`/storage/objects/uploads/${P}nothing.jpg?size=huge`)).status, 400);
    const plain = await request(app()).get(url).buffer(true);
    assert.equal(plain.status, 200);
    assert.deepEqual(Buffer.from(plain.body), await readStored(src));
    assert.match(String(plain.headers["cache-control"]), /public/);
  });

  it("a ready copy is served with the source's cache decision; a not-ready one falls back to the source, no-store", async () => {
    const owner = await member();
    const src = await upload(owner, solidJpeg(1000, 800), { visibility: "public" });
    const url = `/storage/objects${src.replace(/^\/objects/, "")}`;
    const before = await request(app()).get(`${url}?size=tile`).buffer(true);
    assert.equal(before.status, 200);
    assert.deepEqual(Buffer.from(before.body), await readStored(src));
    assert.match(String(before.headers["cache-control"]), /no-store/);
    await makeCopy(src, "tile");
    const ready = await request(app()).get(`${url}?size=tile`).buffer(true);
    assert.equal(ready.status, 200);
    const tile = (await copyRow(src, "tile"))!;
    assert.deepEqual(Buffer.from(ready.body), await readStored(tile.objectPath!));
    assert.match(String(ready.headers["cache-control"]), /public/);
    // The copy's own path is refused as if it did not exist, with or without a size.
    const own = `/storage/objects${tile.objectPath!.replace(/^\/objects/, "")}`;
    assert.equal((await request(app()).get(own)).status, 404);
    assert.equal((await request(app()).get(`${own}?size=tile`)).status, 404);
  });

  it("a size already within its bound is a plain source response, never no-store", async () => {
    const owner = await member();
    const src = await upload(owner, solidJpeg(150, 100), { visibility: "public" });
    const res = await request(app()).get(`/storage/objects${src.replace(/^\/objects/, "")}?size=thumb`);
    assert.equal(res.status, 200);
    assert.match(String(res.headers["cache-control"]), /public/);
  });

  it("private, deleted and restricted sources answer every size exactly as unsized; a copy never leaks past them", async () => {
    const owner = await member();
    const stranger = await member();
    const ob = await bearer(owner);
    const sb = await bearer(stranger);
    const priv = await upload(owner, solidJpeg(1000, 800));
    const deleted = await upload(owner, solidJpeg(1000, 800), { deleted: "restorable" });
    const restricted = await upload(owner, solidJpeg(1000, 800), { visibility: "public" });
    for (const p of [priv, deleted, restricted]) await makeCopiesOf(p);
    await db.insert(contentRestrictionsTable).values({ targetKind: "photo", targetKey: restricted, cause: "member_threshold" } as never);
    const cases: Array<[string, string | null]> = [[priv, null], [priv, ob], [priv, sb], [deleted, ob], [deleted, sb], [restricted, null], [restricted, ob]];
    for (const [p, who] of cases) {
      const url = `/storage/objects${p.replace(/^\/objects/, "")}`;
      const send = (u: string) => (who ? request(app()).get(u).set("authorization", `Bearer ${who}`) : request(app()).get(u));
      const unsized = await send(url);
      for (const size of ["avatar", "thumb", "tile"]) {
        const sized = await send(`${url}?size=${size}`);
        assert.equal(sized.status, unsized.status, `${p} ${size} as ${who ? "member" : "anonymous"}`);
        const cc = String(sized.headers["cache-control"] ?? "");
        if (unsized.status === 200) assert.ok(!/public/.test(cc) || /public/.test(String(unsized.headers["cache-control"])), "never more cacheable than the source");
      }
    }
    // The owner's own deleted picture is served uncached at every size.
    const d = await request(app()).get(`/storage/objects${deleted.replace(/^\/objects/, "")}?size=tile`).set("authorization", `Bearer ${ob}`);
    assert.equal(d.status, 200);
    assert.match(String(d.headers["cache-control"]), /no-store/);
  });
});

describe("lifecycle: no copy outlives its source (Testing Plan 4)", () => {
  it("destroying a source removes its published copies and abandons its pending attempts", async () => {
    const owner = await member();
    const src = await upload(owner, solidJpeg(1000, 800));
    await makeCopiesOf(src);
    const tile = (await copyRow(src, "tile"))!;
    const [pending] = await db.insert(pictureCopyAttemptsTable).values({ sourceObjectPath: src, size: "thumb", objectPath: `/objects/picture-copies/${P}${randomUUID()}.jpg`, ownerToken: randomUUID() }).returning();
    const { kept } = await destroyFiles(storage, [src]);
    assert.deepEqual(kept, []);
    assert.equal(await exists(src), false);
    assert.equal(await exists(tile.objectPath!), false);
    assert.equal(await copyRow(src, "tile"), null);
    const [p] = await db.select().from(pictureCopyAttemptsTable).where(eq(pictureCopyAttemptsTable.id, pending!.id));
    assert.equal(p!.state, "abandoned");
    const [q] = await db.select().from(storedFileDeletionsTable).where(eq(storedFileDeletionsTable.path, pending!.objectPath));
    assert.equal(q!.reason, "copy_unpublished");
  });

  it("a preservation claim on the source keeps its copies; the copy path answers child safety as its source", async () => {
    const owner = await member();
    const src = await upload(owner, solidJpeg(1000, 800));
    await makeCopiesOf(src);
    const tile = (await copyRow(src, "tile"))!;
    const rid = await report("photo", src);
    await db.insert(preservationClaimsTable).values({ targetKind: "photo", targetKey: src, reportId: rid, kind: "hold", material: { objectPaths: [src], ownerId: owner } } as never);
    const { kept } = await destroyFiles(storage, [src, tile.objectPath!]);
    assert.deepEqual(kept.sort(), [src, tile.objectPath!].sort());
    assert.equal(await exists(tile.objectPath!), true);
    assert.ok(await copyRow(src, "tile"));
    assert.equal(await childSafetyRefusesPath(tile.objectPath!), true);
    assert.equal(await copySourceOf(db, tile.objectPath!), src);
  });

  it("recovery abandons a stopped worker's attempt, re-queues a late file, and discharges only an empty path", async () => {
    const owner = await member();
    const src = await upload(owner, solidJpeg(1000, 800));
    const path = `/objects/picture-copies/${P}${randomUUID()}.jpg`;
    const [a] = await db.insert(pictureCopyAttemptsTable).values({ sourceObjectPath: src, size: "tile", objectPath: path, ownerToken: randomUUID(), updatedAt: new Date(Date.now() - 3_600_000) } as never).returning();
    await recoverCopyAttempts();
    let [row] = await db.select().from(pictureCopyAttemptsTable).where(eq(pictureCopyAttemptsTable.id, a!.id));
    assert.equal(row!.state, "abandoned");
    // Its queued deletion ran on an absent path; then a late upload landed.
    await db.update(storedFileDeletionsTable).set({ doneAt: new Date() }).where(eq(storedFileDeletionsTable.path, path));
    await db.update(pictureCopyAttemptsTable).set({ abandonedAt: new Date(Date.now() - 2 * 3_600_000) }).where(eq(pictureCopyAttemptsTable.id, a!.id));
    __setObjectExistsForTest(async () => true);
    const late = await recoverCopyAttempts();
    assert.equal(late.requeued, 1);
    [row] = await db.select().from(pictureCopyAttemptsTable).where(eq(pictureCopyAttemptsTable.id, a!.id));
    assert.equal(row!.dischargedAt, null);
    await db.update(storedFileDeletionsTable).set({ doneAt: new Date() }).where(and(eq(storedFileDeletionsTable.path, path), sql`done_at IS NULL`));
    __setObjectExistsForTest(async () => false);
    const empty = await recoverCopyAttempts();
    __setObjectExistsForTest(null);
    assert.equal(empty.discharged, 1);
    [row] = await db.select().from(pictureCopyAttemptsTable).where(eq(pictureCopyAttemptsTable.id, a!.id));
    assert.ok(row!.dischargedAt);
  });
});

describe("round 1: deletion stays one at a time; a copy that cannot be prepared falls back; each representation its own validator", () => {
  it("a source is deleted with its copies one after another, copies first, and a failure stops the chain and rolls back", async () => {
    const owner = await member();
    const src = await upload(owner, solidJpeg(1000, 800));
    await makeCopiesOf(src);
    const copyPaths = (await db.select().from(pictureCopiesTable).where(eq(pictureCopiesTable.sourceObjectPath, src))).map((r) => r.objectPath).filter(Boolean) as string[];
    assert.equal(copyPaths.length, 3);
    let inFlight = 0, maxInFlight = 0;
    const calls: string[] = [];
    const failing = {
      deleteObject: async (p: string) => {
        calls.push(p);
        inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 15));
        inFlight--;
        if (calls.length === 2) throw new Error("storage refused");
      },
    };
    await assert.rejects(db.transaction((tx) => destroyStoredFiles(tx, failing, [src])), /storage refused/);
    assert.equal(maxInFlight, 1, "one deletion in flight at a time");
    assert.equal(calls.length, 2, "nothing starts after the failure");
    assert.ok(!calls.slice(0, 2).includes(src), "copies go before their source");
    assert.equal((await db.select().from(pictureCopiesTable).where(eq(pictureCopiesTable.sourceObjectPath, src))).length, 3, "the copy rows roll back with the failure");
    // The next run completes, copies first and the source last.
    const order: string[] = [];
    await db.transaction((tx) => destroyStoredFiles(tx, { deleteObject: async (p: string) => { order.push(p); await storage.deleteObject(p); } }, [src]));
    assert.equal(order[order.length - 1], src);
    assert.deepEqual(new Set(order.slice(0, -1)), new Set(copyPaths));
    assert.equal(await exists(src), false);
  });

  it("a ready copy whose download cannot be prepared is answered with the source, no-store, and its row survives", async () => {
    const owner = await member();
    const src = await upload(owner, solidJpeg(1000, 800), { visibility: "public" });
    await makeCopy(src, "tile");
    __setCopyFileForTest(async () => ({ getMetadata: async () => { throw new Error("metadata read failed"); } }) as never);
    try {
      const res = await request(app()).get(`/storage/objects${src.replace(/^\/objects/, "")}?size=tile`).buffer(true);
      assert.equal(res.status, 200);
      assert.deepEqual(Buffer.from(res.body), await readStored(src));
      assert.match(String(res.headers["cache-control"]), /no-store/);
    } finally {
      __setCopyFileForTest(null);
    }
    assert.ok((await copyRow(src, "tile"))?.objectPath, "a transient failure does not retire the copy");
  });

  it("a sized response carries its own representation's validator and answers a matching If-None-Match; an unsized one carries none", async () => {
    const owner = await member();
    const src = await upload(owner, solidJpeg(1000, 800), { visibility: "public" });
    const url = `/storage/objects${src.replace(/^\/objects/, "")}`;
    const [srcRec] = await db.select().from(imageProvenanceTable).where(eq(imageProvenanceTable.objectPath, src));
    const fallback = await request(app()).get(`${url}?size=tile`);
    assert.equal(fallback.headers["etag"], `"${srcRec!.sha256}"`, "the fallback validates as the source");
    await makeCopy(src, "tile");
    const tile = (await copyRow(src, "tile"))!;
    const ready = await request(app()).get(`${url}?size=tile`);
    assert.equal(ready.headers["etag"], `"${tile.sha256}"`, "the copy validates as itself, never as the source");
    const again = await request(app()).get(`${url}?size=tile`).set("if-none-match", `"${tile.sha256}"`);
    assert.equal(again.status, 304);
    const stale = await request(app()).get(`${url}?size=tile`).set("if-none-match", `"${srcRec!.sha256}"`);
    assert.equal(stale.status, 200, "a validator for another representation does not match");
    const unsized = await request(app()).get(url);
    assert.equal(unsized.headers["etag"], undefined);
  });
});

describe("a copy is never stored or served when it is not smaller than its source", () => {
  /** A noisy two-colour palette PNG: tiny as stored, while any resize anti-aliases it into many colours. */
  async function palettePng(w: number, h: number): Promise<Buffer> {
    const raw = Buffer.alloc(w * h * 3);
    for (let i = 0; i < w * h; i++) { const v = (i * 2654435761) % 7 < 3 ? 255 : 0; raw[i * 3] = v; raw[i * 3 + 1] = v; raw[i * 3 + 2] = v; }
    return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png({ palette: true, colours: 2, compressionLevel: 9 }).toBuffer();
  }

  it("a photo whose copy would be no smaller gets a no-file record, so the size serves the photo itself", async () => {
    const owner = await member();
    const bytes = await palettePng(1200, 900);
    const src = await upload(owner, bytes, { visibility: "public" });
    const would = await resizeForSize(bytes, "tile");
    assert.ok(would.bytes.length >= bytes.length, `fixture: the tile would be ${would.bytes.length} bytes against ${bytes.length}`);
    assert.equal(await makeCopy(src, "tile"), "within");
    const row = (await copyRow(src, "tile"))!;
    assert.equal(row.objectPath, null);
    const res = await request(app()).get(`/storage/objects${src.replace(/^\/objects/, "")}?size=tile`).buffer(true);
    assert.equal(res.status, 200);
    assert.deepEqual(Buffer.from(res.body), await readStored(src));
    assert.match(String(res.headers["cache-control"]), /public/, "a plain response, never the no-store fallback");
  });

  it("a stored copy no smaller than its photo is not served in its place", async () => {
    const owner = await member();
    const src = await upload(owner, solidJpeg(1000, 800), { visibility: "public" });
    await makeCopy(src, "tile");
    const [u] = await db.select({ size: uploadImageMetadataTable.fileSizeBytes }).from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.objectPath, src));
    // As a copy stored before this rule would read: its recorded size at or above the photo's.
    await db.update(pictureCopiesTable).set({ byteSize: u!.size }).where(and(eq(pictureCopiesTable.sourceObjectPath, src), eq(pictureCopiesTable.size, "tile")));
    const res = await request(app()).get(`/storage/objects${src.replace(/^\/objects/, "")}?size=tile`).buffer(true);
    assert.equal(res.status, 200);
    assert.deepEqual(Buffer.from(res.body), await readStored(src));
    assert.match(String(res.headers["cache-control"]), /public/);
  });
});

describe("reports (Testing Plan 5)", () => {
  it("a report's hashes include the source's copies; copies are never items, so coinciding crops link nothing", async () => {
    const owner = await member();
    const a = await upload(owner, solidJpeg(1000, 800, "#112233"));
    const b = await upload(owner, solidJpeg(1000, 800, "#112233"));
    await makeCopiesOf(a);
    await makeCopiesOf(b);
    const aTile = (await copyRow(a, "tile"))!;
    const bTile = (await copyRow(b, "tile"))!;
    const hashes = await hashesOfPaths([a]);
    assert.ok(hashes.includes(aTile.sha256!));
    // The two crops coincide byte for byte, and still only an upload of those bytes is a copy, never b.
    if (aTile.sha256 === bTile.sha256) {
      const items = await itemsWithHashes([aTile.sha256!]);
      assert.ok(!items.some((i) => i.key === b), "b is not linked through its coinciding copy");
    }
    // An upload of the copy's exact bytes is matched exactly as the source's would be.
    const reup = await upload(owner, await readStored(aTile.objectPath!));
    const items = await itemsWithHashes([aTile.sha256!]);
    assert.ok(items.some((i) => i.kind === "photo" && i.key === reup));
  });

  it("a copy published after a report froze its hashes joins them", async () => {
    const owner = await member();
    const src = await upload(owner, solidJpeg(1000, 800));
    const rid = await report("photo", src, { intimate: true });
    await db.update(contentReportsTable).set({ hashState: "recorded" } as never).where(eq(contentReportsTable.id, rid));
    await makeCopy(src, "tile");
    const tile = (await copyRow(src, "tile"))!;
    const rows = await db.select().from(reportMatchHashesTable).where(eq(reportMatchHashesTable.reportId, rid));
    assert.ok(rows.some((r) => r.sha256 === tile.sha256));
  });
});

describe("Image Trace never previews a copy alone", () => {
  it("a copy's record answers with its source's record", async () => {
    const owner = await member();
    const src = await upload(owner, solidJpeg(1000, 800));
    await makeCopy(src, "tile");
    const tile = (await copyRow(src, "tile"))!;
    const [srcRec] = await db.select().from(imageProvenanceTable).where(eq(imageProvenanceTable.objectPath, src));
    const adminId = `${P}${randomUUID()}`;
    await db.insert(usersTable).values({ id: adminId, email: `${adminId}@test.local`, membershipTier: "registered", isAdmin: true } as never);
    const admin = express();
    admin.use(authMiddleware);
    admin.use("/api", adminProvenanceRouter);
    const res = await request(admin).get(`/api/admin/provenance/images/${tile.provenanceId}`).set("authorization", `Bearer ${await bearer(adminId)}`);
    assert.equal(res.status, 302);
    assert.equal(res.headers["location"], `/api/admin/provenance/images/${srcRec!.id}`);
    // A non-admin is refused before anything is read.
    const no = await request(admin).get(`/api/admin/provenance/images/${tile.provenanceId}`).set("authorization", `Bearer ${await bearer(owner)}`);
    assert.equal(no.status, 403);
  });
});

describe("the conversion gate and the backfill (Testing Plan 6)", () => {
  it("automatic work covers uploads since the release until the write pass starts the conversion; a second pass makes nothing", async () => {
    const owner = await member();
    const old = await upload(owner, solidJpeg(1000, 800));
    await db.update(uploadImageMetadataTable).set({ createdAt: new Date("2020-01-01") }).where(eq(uploadImageMetadataTable.objectPath, old));
    const fresh = await upload(owner, solidJpeg(1000, 800));
    const [conv] = (await db.execute(sql`SELECT started_at FROM picture_copy_conversion WHERE kind = 'member_upload'`)).rows as { started_at: Date | null }[];
    if (conv?.started_at == null) assert.equal(await inAutomaticScope(old), false);
    assert.equal(await inAutomaticScope(fresh), true);
    const dry = await dryRunMemberUploads();
    assert.ok(dry.sources >= 2 && dry.eligible >= 2);
    const first = await backfillMemberUploads({ startedBy: "test" });
    assert.ok(first.outcomes.published >= 6);
    assert.equal(await inAutomaticScope(old), true);
    const second = await backfillMemberUploads({ startedBy: "test" });
    assert.equal(second.outcomes.published, 0);
    // Leave the gate as other suites expect it.
    await db.execute(sql`UPDATE picture_copy_conversion SET started_at = NULL, started_by = NULL WHERE kind = 'member_upload'`);
  });
});
