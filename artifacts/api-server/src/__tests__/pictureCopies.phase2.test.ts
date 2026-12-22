/**
 * Screen-size copies of pictures, Phase 2 (Issue #2017, sub-issue #2042; plan docs/plans/PLAN_SCREEN_SIZE_COPIES.md,
 * Implementation Step 6 and Amendment 1): memes' baked files and Overhypes' served files as copy sources, their
 * copies re-marked with their own record id, a marked kind's 256 px thumb, and `size` on `/memes/:slug/image`,
 * `/overhypes/:slug/image` and `/memes/ai-user/image`. Each block names the plan's invariant it proves; every block
 * has negative cases.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import sharp from "sharp";
import { and, eq, inArray, like, sql } from "drizzle-orm";

import { db } from "@workspace/db";
import {
  contentReportsTable, contentRestrictionsTable, imageProvenanceTable, memesTable, pictureCopiesTable, pictureCopyAttemptsTable,
  reportMatchHashesTable, userAiImagesTable, usersTable,
} from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, EMPTY_VISUAL_STRATEGY_OVERRIDE } from "@workspace/api-zod";

import memesRouter from "../routes/memes.js";
import overhypesRouter from "../routes/overhypes.js";
import ogRouter from "../routes/og.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { finishAndStore, newProvenanceId } from "../lib/provenance/records.js";
import { readWatermark, watermarkPixels, WATERMARK_SCHEME } from "../lib/provenance/watermark.js";
import { readStampedId } from "../lib/provenance/imageFile.js";
import { __setCopyFileForTest } from "../lib/pictureCopies/serve.js";
import { makeCopy, makeCopiesOf, sourceOf } from "../lib/pictureCopies/maker.js";
import { backfill, copyWorkHealth, dryRun, inAutomaticScope, memeBakePathSql, runCopySweep } from "../lib/pictureCopies/work.js";
import { listMemesPage, listRecentlyDeleted } from "../lib/myContent.js";
import { listCreatorMemes } from "../lib/creators.js";
import { __setObjectExistsForTest, storedMemePath } from "../lib/pictureCopies/memeFile.js";
import { ruleFor, withinBound } from "../lib/pictureCopies/sizes.js";
import { destroyStoredFiles } from "../lib/reports/preservation.js";
import { memeEnlargedKey, memeKey, memeObjectPaths } from "../lib/storageKeys.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { withCast } from "./helpers/gagCast.js";
import { photoBackgrounds } from "./helpers/photoBackground.js";

const P = "t_pcopy2_";
const photos = photoBackgrounds();
const storage = new ObjectStorageService();
const reportIds: number[] = [];
let factId = 0;

async function member(): Promise<string> {
  const id = `${P}${randomUUID()}`;
  await db.insert(usersTable).values({ id, email: `${id}@test.local`, membershipTier: "registered" });
  return id;
}

/** A picture with texture across its whole area, so the invisible watermark has something to sit in. */
async function texturedRgba(w: number, h: number): Promise<Buffer> {
  const px = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      px[i] = (x * 255) / w;
      px[i + 1] = (y * 255) / h;
      px[i + 2] = 128 + 100 * Math.sin(x / 23) * Math.cos(y / 31);
      px[i + 3] = 255;
    }
  }
  return px;
}

/** A marked file stored the way the site stores one: watermarked and stamped with its own record id. */
async function storeMarked(subPath: string, w: number, h: number, extra: { kind: "meme_bake" | "ai_marked"; memeSlug?: string; aiGenerated?: boolean }): Promise<{ path: string; id: number }> {
  const id = newProvenanceId();
  const px = await texturedRgba(w, h);
  await watermarkPixels(px, w, h, 4, id);
  const bytes = await sharp(px, { raw: { width: w, height: h, channels: 4 } }).removeAlpha().jpeg({ quality: 90 }).toBuffer();
  const done = await finishAndStore({
    store: storage, subPathFor: () => subPath, id, bytes, kind: extra.kind, actor: { kind: "system", userId: null, email: null },
    stamp: true, stampEngine: null, stampAiGenerated: extra.aiGenerated === true, watermarkScheme: WATERMARK_SCHEME,
    memeSlug: extra.memeSlug ?? null, factId,
  });
  return { path: done.objectPath, id };
}

const slugOf = () => randomUUID().replace(/-/g, "").slice(0, 12);

/** A baked meme of `ownerId`: its row and its stored, marked file. */
async function bakedMeme(ownerId: string, opts: { w?: number; h?: number; isPublic?: boolean; deleted?: "restorable" | "purge-due"; baked?: boolean } = {}) {
  const slug = slugOf();
  const baked = opts.baked !== false;
  const file = baked ? await storeMarked(memeKey(slug, "jpg"), opts.w ?? 1600, opts.h ?? 900, { kind: "meme_bake", memeSlug: slug }) : null;
  const [row] = await db.insert(memesTable).values({
    factId, createdById: ownerId, templateId: "photo_upload", imageUrl: `/api/memes/${slug}/image`, permalinkSlug: slug,
    isPublic: opts.isPublic ?? true, renderedFactText: "t",
    ...(baked ? { bakedAt: new Date() } : { imageSource: { type: "upload", uploadKey: "/objects/uploads/none.jpg" } }),
    ...(opts.deleted === "restorable" ? { deletedAt: new Date(), purgeAfter: new Date(Date.now() + 86_400_000) } : {}),
    ...(opts.deleted === "purge-due" ? { deletedAt: new Date(Date.now() - 2 * 86_400_000), purgeAfter: new Date(Date.now() - 86_400_000) } : {}),
  } as never).returning({ id: memesTable.id });
  return { id: row!.id, slug, path: file?.path ?? memeObjectPaths(slug)[0]!, recordId: file?.id ?? null };
}

/** A meme stored as a file before recipes: no recipe, never baked, its unmarked file under one of the older keys. */
async function legacyMeme(ownerId: string, opts: { form?: number; w?: number; h?: number; imageUrl?: string; isPublic?: boolean; stored?: boolean } = {}) {
  const slug = slugOf();
  const path = memeObjectPaths(slug)[opts.form ?? 3]!;
  if (opts.stored !== false) {
    const w = opts.w ?? 1500, h = opts.h ?? 1000;
    const img = sharp(await texturedRgba(w, h), { raw: { width: w, height: h, channels: 4 } });
    const png = path.endsWith(".png");
    await storage.uploadObjectBuffer({ subPath: path.replace("/objects/", ""), buffer: png ? await img.png().toBuffer() : await img.removeAlpha().jpeg().toBuffer(), contentType: png ? "image/png" : "image/jpeg" });
  }
  const [row] = await db.insert(memesTable).values({
    factId, createdById: ownerId, templateId: "legacy", imageUrl: opts.imageUrl ?? `/api/memes/${slug}/image`, permalinkSlug: slug,
    isPublic: opts.isPublic ?? true, renderedFactText: "t",
  } as never).returning({ id: memesTable.id });
  return { id: row!.id, slug, path };
}

/** A delivered Overhype of `ownerId`: its unmarked original and its marked, served copy. */
async function overhype(ownerId: string, opts: { isPublic?: boolean } = {}) {
  const slug = slugOf();
  const original = await storage.uploadObjectBuffer({
    subPath: `ai-bg-v2/test/${P}${randomUUID()}.png`, buffer: await sharp(await texturedRgba(1024, 1536), { raw: { width: 1024, height: 1536, channels: 4 } }).png().toBuffer(), contentType: "image/png",
  });
  const marked = await storeMarked(`ai-bg-v2/test/${P}${randomUUID()}-marked.jpg`, 1024, 1536, { kind: "ai_marked", aiGenerated: true });
  const [row] = await db.insert(userAiImagesTable).values({
    userId: ownerId, factId, gender: "neutral", storagePath: original, markedPath: marked.path, imageType: "member_picture",
    permalinkSlug: slug, isPublic: opts.isPublic ?? true,
  } as never).returning({ id: userAiImagesTable.id });
  return { id: row!.id, slug, original, path: marked.path, recordId: marked.id };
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

async function report(kind: string, key: string): Promise<number> {
  const [r] = await db.insert(contentReportsTable).values({
    targetKind: kind, targetKey: key, targetSnapshot: { existed: true } as never, category: "about_me",
    intimate: true, intake: "member", status: "open", reporterEmail: "r@test.local", addressHash: `addr-${randomUUID()}`,
  } as never).returning({ id: contentReportsTable.id });
  reportIds.push(r!.id);
  return r!.id;
}

const memeApp = (userId: string | null) => buildTestApp(userId ? { kind: "authenticated", userId } : { kind: "unauthenticated" }, memesRouter);
const ogApp = () => buildTestApp({ kind: "unauthenticated" }, ogRouter);
const overhypeApp = (userId: string | null) => buildTestApp(userId ? { kind: "authenticated", userId } : { kind: "unauthenticated" }, overhypesRouter);

/** supertest's body for an image response, as bytes. */
const binary = (r: request.Test) => r.buffer(true).parse((res, cb) => {
  const chunks: Buffer[] = [];
  res.on("data", (c: Buffer) => chunks.push(c));
  res.on("end", () => cb(null, Buffer.concat(chunks)));
});

async function cleanup(): Promise<void> {
  const users = (await db.select({ id: usersTable.id }).from(usersTable).where(like(usersTable.id, `${P}%`))).map((u) => u.id);
  if (users.length) {
    const memes = await db.select({ id: memesTable.id, slug: memesTable.permalinkSlug }).from(memesTable).where(inArray(memesTable.createdById, users));
    const ais = await db.select({ id: userAiImagesTable.id, s: userAiImagesTable.storagePath, m: userAiImagesTable.markedPath }).from(userAiImagesTable).where(inArray(userAiImagesTable.userId, users));
    const paths = [...memes.flatMap((m) => memeObjectPaths(m.slug)), ...ais.flatMap((a) => [a.s, ...(a.m ? [a.m] : [])])];
    if (paths.length) {
      await db.delete(pictureCopiesTable).where(inArray(pictureCopiesTable.sourceObjectPath, paths));
      await db.delete(pictureCopyAttemptsTable).where(inArray(pictureCopyAttemptsTable.sourceObjectPath, paths));
    }
    const keys = [...memes.map((m) => String(m.id)), ...ais.map((a) => String(a.id))];
    if (keys.length) await db.delete(contentRestrictionsTable).where(inArray(contentRestrictionsTable.targetKey, keys));
    if (memes.length) await db.delete(memesTable).where(inArray(memesTable.id, memes.map((m) => m.id)));
    if (ais.length) await db.delete(userAiImagesTable).where(inArray(userAiImagesTable.id, ais.map((a) => a.id)));
  }
  if (reportIds.length) {
    await db.delete(reportMatchHashesTable).where(inArray(reportMatchHashesTable.reportId, reportIds));
    await db.delete(contentReportsTable).where(inArray(contentReportsTable.id, reportIds));
    reportIds.length = 0;
  }
  await db.delete(usersTable).where(like(usersTable.id, `${P}%`));
}

describe("screen-size copies, Phase 2: memes and Overhypes", () => {
  before(async () => {
    photos.setUp();
    await cleanup();
    const f = await insertLiveFact(
      { text: `{NAME} copies the moon ${randomUUID().slice(0, 6)}`, enrichment: buildPlaceholderFactEnrichment() },
      withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} copies the moon." }),
    );
    factId = f.id;
  });
  after(async () => {
    await cleanup();
    await photos.tearDown();
  });

  describe("sizes: a marked kind's thumb is 256 px (Amendment 1)", () => {
    it("memes and Overhypes bound thumb at 256; member uploads keep 160; every other size is unchanged", () => {
      assert.deepEqual(ruleFor("thumb", "meme_bake"), { crop: "none", w: 256, h: 256 });
      assert.deepEqual(ruleFor("thumb", "overhype"), { crop: "none", w: 256, h: 256 });
      assert.deepEqual(ruleFor("thumb", "member_upload"), { crop: "none", w: 160, h: 160 });
      assert.deepEqual(ruleFor("tile", "meme_bake"), ruleFor("tile", "member_upload"));
      assert.equal(withinBound("thumb", 256, 144, "meme_bake"), true);
      assert.equal(withinBound("thumb", 257, 144, "meme_bake"), false);
      assert.equal(withinBound("thumb", 200, 100, "member_upload"), false);
    });

    it("a baked meme's path in SQL is the key the site stores it under", async () => {
      for (const slug of ["abc", "Zx81yQ", slugOf()]) {
        const r = await db.execute(sql`SELECT ${memeBakePathSql("m")} AS p FROM (SELECT ${slug}::text AS permalink_slug) m`);
        assert.equal((r.rows[0] as { p: string }).p, memeObjectPaths(slug)[0]);
      }
    });
  });

  describe("what is a source", () => {
    it("a baked meme's file and an Overhype's marked copy are; a meme's larger file, an Overhype's unmarked original and an unbaked meme are not", async () => {
      const owner = await member();
      const m = await bakedMeme(owner);
      assert.deepEqual(await sourceOf(db, m.path), { kind: "meme_bake", target: { kind: "meme", key: String(m.id) } });
      assert.equal(await sourceOf(db, `/objects/${memeEnlargedKey(m.slug, 1, 1)}`), null);
      assert.equal(await sourceOf(db, memeObjectPaths(m.slug)[1]!), null, "a baked meme has one key");
      const o = await overhype(owner);
      assert.deepEqual(await sourceOf(db, o.path), { kind: "overhype", target: { kind: "overhype", key: String(o.id) } });
      assert.equal(await sourceOf(db, o.original), null, "the unmarked original is never copied");
      const unbaked = await bakedMeme(owner, { baked: false });
      assert.equal(await sourceOf(db, unbaked.path), null);
    });
  });

  describe("making copies: re-marked with their own record (Testing Plan 3, 7)", () => {
    it("a meme's copies are stamped and watermarked with their own id, chained to the bake's record, at 256 px thumb", async () => {
      const owner = await member();
      const m = await bakedMeme(owner, { w: 1600, h: 900 });
      const out = await makeCopiesOf(m.path);
      assert.deepEqual(out, { thumb: "published", tile: "published", screen: "within", og: "published" });
      for (const size of ["thumb", "tile", "og"] as const) {
        const row = (await copyRow(m.path, size))!;
        const bytes = await readStored(row.objectPath!);
        const meta = await sharp(bytes).metadata();
        const bound = size === "thumb" ? 256 : size === "tile" ? 640 : 1200;
        assert.equal(Math.max(meta.width!, meta.height!), bound, `${size} fits its bound`);
        assert.equal(readStampedId(bytes), row.provenanceId, `${size}: stamped with its own id`);
        assert.equal((await readWatermark(bytes))?.id, row.provenanceId, `${size}: watermarked with its own id`);
        const stripped = await sharp(bytes).jpeg({ quality: 90 }).toBuffer();
        assert.equal(readStampedId(stripped), null);
        assert.equal((await readWatermark(stripped))?.id, row.provenanceId, `${size}: traces to its own record once stripped`);
        const [rec] = await db.select().from(imageProvenanceTable).where(eq(imageProvenanceTable.id, row.provenanceId!));
        assert.equal(rec!.kind, "screen_copy");
        assert.equal(rec!.sourceProvenanceId, m.recordId);
        assert.equal(rec!.watermarkScheme, WATERMARK_SCHEME);
        assert.notEqual(row.provenanceId, m.recordId, "never the source's id");
      }
      assert.equal((await copyRow(m.path, "screen"))!.objectPath, null, "a 1,600 px bake is its own screen size");
      assert.equal(await makeCopy(m.path, "avatar"), "not_applicable", "a meme is never cropped");
    });

    it("an Overhype's copies keep its AI-generated label and trace to their own record; its screen is the file itself", async () => {
      const owner = await member();
      const o = await overhype(owner);
      const out = await makeCopiesOf(o.path);
      assert.deepEqual(out, { thumb: "published", tile: "published", og: "published" });
      const tile = (await copyRow(o.path, "tile"))!;
      const bytes = await readStored(tile.objectPath!);
      assert.equal((await sharp(bytes).metadata()).height, 640, "a portrait is bounded by its height");
      assert.equal((await readWatermark(bytes))?.id, tile.provenanceId);
      assert.match(bytes.toString("latin1"), /trainedAlgorithmicMedia/, "the standard AI-generated label");
      assert.equal(await makeCopy(o.path, "screen"), "not_applicable");
      assert.equal(await copyRow(o.original, "tile"), null);
    });

    it("refuses a restricted meme, a purge-due meme and a restricted Overhype; a Recently deleted meme is eligible", async () => {
      const owner = await member();
      const restricted = await bakedMeme(owner);
      await db.insert(contentRestrictionsTable).values({ targetKind: "meme", targetKey: String(restricted.id), cause: "member_threshold" } as never);
      assert.equal(await makeCopy(restricted.path, "tile"), "ineligible");
      const due = await bakedMeme(owner, { deleted: "purge-due" });
      assert.equal(await makeCopy(due.path, "tile"), "ineligible");
      const o = await overhype(owner);
      await db.insert(contentRestrictionsTable).values({ targetKind: "overhype", targetKey: String(o.id), cause: "member_threshold" } as never);
      assert.equal(await makeCopy(o.path, "tile"), "ineligible");
      const restorable = await bakedMeme(owner, { deleted: "restorable" });
      assert.equal(await makeCopy(restorable.path, "tile"), "published");
    });
  });

  describe("serving: /memes/:slug/image (Testing Plan 1, 2, 8)", () => {
    it("an unknown size is a 400 before any read, a made-up slug included; no size is unchanged", async () => {
      assert.equal((await request(memeApp(null)).get(`/api/memes/nosuchslug/image?size=huge`)).status, 400);
      const owner = await member();
      const m = await bakedMeme(owner);
      assert.equal((await request(memeApp(null)).get(`/api/memes/${m.slug}/image?size=huge`)).status, 400);
      assert.equal((await request(memeApp(null)).get(`/api/memes/${m.slug}/image?size=tile&size=og`)).status, 400);
      const unsized = await binary(request(memeApp(null)).get(`/api/memes/${m.slug}/image`));
      assert.equal(unsized.status, 200);
      assert.ok((unsized.body as Buffer).equals(await readStored(m.path)));
      assert.match(String(unsized.headers["etag"]), /meme-/);
    });

    it("a ready copy is served publicly with its own validator; before it is ready, the bake, no-store", async () => {
      const owner = await member();
      const m = await bakedMeme(owner);
      const early = await binary(request(memeApp(null)).get(`/api/memes/${m.slug}/image?size=tile`));
      assert.equal(early.status, 200);
      assert.match(String(early.headers["cache-control"]), /no-store/);
      assert.ok((early.body as Buffer).equals(await readStored(m.path)), "the fallback is the bake itself");
      await makeCopiesOf(m.path);
      const tile = (await copyRow(m.path, "tile"))!;
      const ready = await binary(request(memeApp(null)).get(`/api/memes/${m.slug}/image?size=tile`));
      assert.equal(ready.status, 200);
      assert.ok((ready.body as Buffer).equals(await readStored(tile.objectPath!)));
      assert.match(String(ready.headers["cache-control"]), /public/);
      assert.equal(ready.headers["etag"], `"${tile.sha256}"`);
      const again = await request(memeApp(null)).get(`/api/memes/${m.slug}/image?size=tile`).set("If-None-Match", `"${tile.sha256}"`);
      assert.equal(again.status, 304);
      const screen = await binary(request(memeApp(null)).get(`/api/memes/${m.slug}/image?size=screen`));
      assert.match(String(screen.headers["cache-control"]), /public/, "a size the bake is within is a plain response");
      assert.ok((screen.body as Buffer).equals(await readStored(m.path)));
    });

    it("a private or deleted meme answers every size exactly as unsized, and never into a shared cache", async () => {
      const owner = await member();
      const stranger = await member();
      const priv = await bakedMeme(owner, { isPublic: false });
      const gone = await bakedMeme(owner, { deleted: "restorable" });
      for (const m of [priv, gone]) {
        await makeCopiesOf(m.path);
        for (const who of [null, stranger]) {
          assert.equal((await request(memeApp(who)).get(`/api/memes/${m.slug}/image`)).status, 404);
          assert.equal((await request(memeApp(who)).get(`/api/memes/${m.slug}/image?size=tile`)).status, 404);
        }
        const mine = await request(memeApp(owner)).get(`/api/memes/${m.slug}/image?size=tile`);
        assert.equal(mine.status, 200);
        assert.match(String(mine.headers["cache-control"]), /no-store/);
      }
    });

    it("a sized request never takes the live render: a meme with no stored file is a 404 at a size", async () => {
      const owner = await member();
      const m = await bakedMeme(owner, { baked: false });
      assert.equal((await request(memeApp(null)).get(`/api/memes/${m.slug}/image?size=tile`)).status, 404);
    });
  });

  describe("serving: /overhypes/:slug/image and /memes/ai-user/image", () => {
    it("a public Overhype's ready copy is served publicly; a private one to its owner alone, no-store", async () => {
      const owner = await member();
      const stranger = await member();
      const pub = await overhype(owner);
      await makeCopiesOf(pub.path);
      const tile = (await copyRow(pub.path, "tile"))!;
      assert.equal((await request(overhypeApp(null)).get(`/api/overhypes/${pub.slug}/image?size=huge`)).status, 400);
      const r = await binary(request(overhypeApp(null)).get(`/api/overhypes/${pub.slug}/image?size=tile`));
      assert.equal(r.status, 200);
      assert.ok((r.body as Buffer).equals(await readStored(tile.objectPath!)));
      assert.match(String(r.headers["cache-control"]), /public/);
      const unsized = await binary(request(overhypeApp(null)).get(`/api/overhypes/${pub.slug}/image`));
      assert.ok((unsized.body as Buffer).equals(await readStored(pub.path)), "no size: the marked file, as before");

      const priv = await overhype(owner, { isPublic: false });
      await makeCopiesOf(priv.path);
      assert.equal((await request(overhypeApp(stranger)).get(`/api/overhypes/${priv.slug}/image?size=tile`)).status, 404);
      const mine = await request(overhypeApp(owner)).get(`/api/overhypes/${priv.slug}/image?size=tile`);
      assert.equal(mine.status, 200);
      assert.match(String(mine.headers["cache-control"]), /no-store/);
    });

    it("an owner's AI picture by path: owner-only, browser-cached only, its copy at a size; an unknown size is a 400", async () => {
      const owner = await member();
      const stranger = await member();
      const o = await overhype(owner);
      await makeCopiesOf(o.path);
      const thumb = (await copyRow(o.path, "thumb"))!;
      const q = `/api/memes/ai-user/image?storagePath=${encodeURIComponent(o.original)}`;
      assert.equal((await request(memeApp(null)).get(`${q}&size=huge`)).status, 400);
      assert.equal((await request(memeApp(stranger)).get(`${q}&size=thumb`)).status, 403);
      const r = await binary(request(memeApp(owner)).get(`${q}&size=thumb`));
      assert.equal(r.status, 200);
      assert.ok((r.body as Buffer).equals(await readStored(thumb.objectPath!)));
      assert.equal(r.headers["cache-control"], "private, max-age=3600");
    });
  });

  describe("link previews name the og copy and its real size (Testing Plan 8)", () => {
    it("a meme's card: provisional (no size, not cached) until its copy is ready, then that file's own size, publicly cached", async () => {
      const owner = await member();
      const m = await bakedMeme(owner, { w: 900, h: 1600 });
      const early = await request(ogApp()).get(`/api/og/m/${m.slug}?noredirect=1`);
      assert.equal(early.status, 200);
      assert.match(early.text, new RegExp(`/api/memes/${m.slug}/image\\?size=og`));
      assert.doesNotMatch(early.text, /og:image:width/);
      assert.match(String(early.headers["cache-control"]), /no-store/);
      await makeCopiesOf(m.path);
      const og = (await copyRow(m.path, "og"))!;
      assert.deepEqual([og.width, og.height], [675, 1200], "a portrait is bounded by its height");
      const ready = await request(ogApp()).get(`/api/og/m/${m.slug}?noredirect=1`);
      assert.match(ready.text, /<meta property="og:image:width" content="675" \/>/);
      assert.match(ready.text, /<meta property="og:image:height" content="1200" \/>/);
      assert.match(String(ready.headers["x-origin-cache-control"]), /^public\b/);
    });

    it("an Overhype's card names its og copy's size once ready", async () => {
      const owner = await member();
      const o = await overhype(owner);
      await makeCopiesOf(o.path);
      const og = (await copyRow(o.path, "og"))!;
      const card = await request(ogApp()).get(`/api/og/o/${o.slug}?noredirect=1`);
      assert.equal(card.status, 200);
      assert.match(card.text, new RegExp(`/api/overhypes/${o.slug}/image\\?size=og`));
      assert.match(card.text, new RegExp(`og:image:width" content="${og.width}"`));
      assert.match(card.text, new RegExp(`og:image:height" content="${og.height}"`));
    });

    it("a copy whose file cannot be served is provisional again: gone, it is repaired; unreadable, its row stays (review round 4)", async () => {
      const owner = await member();
      const m = await bakedMeme(owner);
      const o = await overhype(owner);
      const small = await bakedMeme(owner, { w: 600, h: 400 });
      for (const p of [m.path, o.path, small.path]) await makeCopiesOf(p);
      const card = (path: string) => request(ogApp()).get(`/api/og/${path}?noredirect=1`);
      const provisional = (r: request.Response) => {
        assert.match(r.text, /image\?size=og/);
        assert.doesNotMatch(r.text, /og:image:(width|height)/);
        assert.match(String(r.headers["cache-control"]), /no-store/);
        assert.doesNotMatch(String(r.headers["x-origin-cache-control"] ?? ""), /public/);
      };
      const settled = (r: request.Response) => {
        assert.match(r.text, /og:image:width/);
        assert.match(String(r.headers["x-origin-cache-control"]), /^public\b/);
      };
      const cards = [{ card: `m/${m.slug}`, path: m.path }, { card: `o/${o.slug}`, path: o.path }];

      __setCopyFileForTest(async () => ({ getMetadata: async () => { throw new Error("metadata read failed"); } }) as never);
      try {
        for (const c of cards) provisional(await card(c.card));
        settled(await card(`m/${small.slug}`));
      } finally { __setCopyFileForTest(null); }
      for (const c of cards) {
        const row = (await copyRow(c.path, "og"))!;
        assert.ok(row.objectPath, "a storage error leaves the row");
        settled(await card(c.card));

        await (await storage.getObjectEntityFile(row.objectPath)).delete();
        provisional(await card(c.card));
        for (let i = 0; i < 50 && await copyRow(c.path, "og"); i++) await new Promise((r) => setTimeout(r, 40));
        assert.equal(await copyRow(c.path, "og"), null, "a confirmed absence retires the row");
        await makeCopiesOf(c.path);
        settled(await card(c.card));
      }
      await db.execute(sql`DELETE FROM async_jobs WHERE queue = 'picture_copies'`);
    });
  });

  describe("a meme stored before recipes is a source everywhere (review round 2)", () => {
    it("is found under each older key; a recipe not baked yet and a meme with no file have none", async () => {
      const owner = await member();
      for (const form of [0, 1, 2, 3]) {
        const m = await legacyMeme(owner, { form, w: 60, h: 40 });
        assert.equal(await storedMemePath({ slug: m.slug, bakedAt: null, imageSource: null }), m.path);
        const r = await db.execute(sql`SELECT ${memeBakePathSql("m", "png")} AS p FROM memes m WHERE m.id = ${m.id}`);
        assert.equal((r.rows[0] as { p: string }).p, memeObjectPaths(m.slug)[1], "the hashed png key, in SQL");
      }
      const gone = await legacyMeme(owner, { stored: false });
      assert.equal(await storedMemePath({ slug: gone.slug, bakedAt: null, imageSource: null }), null);
      assert.equal(await storedMemePath({ slug: gone.slug, bakedAt: null, imageSource: { type: "upload" } }), null);
    });

    it("its preview is provisional until its copy is ready, then names the delivered file's size", async () => {
      const m = await legacyMeme(await member());
      const card = () => request(ogApp()).get(`/api/og/m/${m.slug}?noredirect=1`);
      const early = await card();
      assert.match(early.text, new RegExp(`/api/memes/${m.slug}/image\\?size=og`));
      assert.doesNotMatch(early.text, /og:image:width/);
      assert.match(String(early.headers["cache-control"]), /no-store/);
      await makeCopiesOf(m.path);
      const ready = await card();
      const sent = await binary(request(memeApp(null)).get(`/api/memes/${m.slug}/image?size=og`));
      const size = await sharp(sent.body as Buffer).metadata();
      assert.deepEqual([size.width, size.height], [1200, 800]);
      assert.match(ready.text, /og:image:width" content="1200"/);
      assert.match(ready.text, /og:image:height" content="800"/);
      assert.match(String(ready.headers["x-origin-cache-control"]), /^public\b/);
    });

    it("keeps today's card for a picture outside our storage, a meme with no file, an unbaked recipe and a storage error; a private one stays hidden", async () => {
      const owner = await member();
      const outside = await legacyMeme(owner, { imageUrl: "https://cdn.example.test/a.jpg" });
      const outsideCard = await request(ogApp()).get(`/api/og/m/${outside.slug}?noredirect=1`);
      assert.match(outsideCard.text, /og:image" content="https:\/\/cdn\.example\.test\/a\.jpg"/);
      const stored = await legacyMeme(owner);
      for (const m of [await legacyMeme(owner, { stored: false }), await bakedMeme(owner, { baked: false }), stored]) {
        if (m === stored) __setObjectExistsForTest(async () => { throw new Error("storage down"); });
        try {
          const c = await request(ogApp()).get(`/api/og/m/${m.slug}?noredirect=1`);
          assert.doesNotMatch(c.text, /size=og/);
          assert.match(c.text, /og:image:width" content="1920"/, "the nominal size, as before");
        } finally { __setObjectExistsForTest(null); }
      }
      const priv = await legacyMeme(owner, { isPublic: false });
      assert.equal((await request(ogApp()).get(`/api/og/m/${priv.slug}?noredirect=1`)).status, 404);
    });

    it("the dry run counts it, the write pass converts it once, and an interrupted one is picked up again by the sweep", async () => {
      const owner = await member();
      const m = await legacyMeme(owner);
      const small = await legacyMeme(owner, { w: 200, h: 100 });
      const gone = await legacyMeme(owner, { stored: false });
      const old = [m.id, small.id, gone.id];
      await db.update(memesTable).set({ createdAt: new Date("2020-01-01") } as never).where(inArray(memesTable.id, old));
      const [gate] = (await db.execute(sql`SELECT started_at, started_by FROM picture_copy_conversion WHERE kind = 'meme_bake'`)).rows as { started_at: string | null; started_by: string | null }[];
      try {
        await db.execute(sql`UPDATE picture_copy_conversion SET started_at = NULL, started_by = NULL WHERE kind = 'meme_bake'`);
        const dry = await dryRun("meme_bake", { checkStorage: true });
        assert.ok(dry.legacyMemes!.sources >= 3 && dry.legacyMemes!.noStoredFile >= 1);
        assert.ok(dry.eligible >= 2 && dry.missingFile! >= 1);
        assert.equal(dry.sources, dry.complete + dry.ineligible + dry.eligible + dry.missingFile!);
        await runCopySweep();
        const queued = async (p: string) => (await db.execute(sql`SELECT 1 FROM async_jobs WHERE dedupe_key = ${`copies:${p}`}`)).rows.length;
        assert.equal(await queued(m.path), 0, "nothing automatic before the write pass opens the gate");

        await backfill("meme_bake", { startedBy: "test" });
        for (const size of ["thumb", "tile", "og"]) assert.ok((await copyRow(m.path, size))?.objectPath, size);
        for (const size of ["thumb", "tile", "og", "screen"]) assert.equal((await copyRow(small.path, size))!.objectPath, null, "already small: recorded, no file");
        const again = await backfill("meme_bake", { startedBy: "test" });
        assert.equal(again.outcomes.published + again.outcomes.within, 0, "a second pass makes nothing");
        assert.ok(again.outcomes.missing >= 1);

        await db.delete(pictureCopiesTable).where(and(eq(pictureCopiesTable.sourceObjectPath, m.path), eq(pictureCopiesTable.size, "tile")));
        await runCopySweep();
        assert.equal(await queued(m.path), 1);
        assert.equal(await queued(small.path), 0);
      } finally {
        await db.execute(sql`DELETE FROM async_jobs WHERE dedupe_key LIKE 'copies:/objects/memes/%'`);
        await db.execute(sql`UPDATE picture_copy_conversion SET started_at = ${gate!.started_at}, started_by = ${gate!.started_by} WHERE kind = 'meme_bake'`);
      }
    });
  });

  describe("a recipe meme with no file yet keeps its unsized picture (review round 3)", () => {
    it("every list a browser draws it from marks its address until it is baked; a size of it stays a 404", async () => {
      const owner = await member();
      const m = await bakedMeme(owner, { baked: false });
      const gone = await bakedMeme(owner, { baked: false, deleted: "restorable" });
      const stored = await legacyMeme(owner);
      const own = `/api/memes/${m.slug}/image`;
      const addresses = async () => ({
        page: (await request(memeApp(null)).get(`/api/memes/${m.slug}`)).body.imageUrl as string,
        fact: ((await request(memeApp(owner)).get(`/api/facts/${factId}/memes?visibility=mine`)).body.memes as { id: number; imageUrl: string }[]).find((x) => x.id === m.id)?.imageUrl,
        library: (await listMemesPage(owner, { limit: 10 })).items.find((x) => x.id === m.id)?.imageUrl,
        creator: (await listCreatorMemes(owner, null)).items.find((x) => x.id === m.id)?.imageUrl,
      });
      const marked = `${own}#unsized`;
      assert.deepEqual(await addresses(), { page: marked, fact: marked, library: marked, creator: marked });
      const deleted = (await listRecentlyDeleted(owner)).items.find((x) => x.key === gone.slug);
      assert.equal(deleted?.kind === "meme" && deleted.imageUrl, `/api/memes/${gone.slug}/image#unsized`);
      assert.equal((await listMemesPage(owner, { limit: 10 })).items.find((x) => x.id === stored.id)?.imageUrl, `/api/memes/${stored.slug}/image`, "an older stored meme has a file, so it keeps its sizes");
      assert.equal((await request(memeApp(null)).get(`${own}?size=screen`)).status, 404);

      await db.update(memesTable).set({ bakedAt: new Date() }).where(eq(memesTable.id, m.id));
      assert.deepEqual(await addresses(), { page: own, fact: own, library: own, creator: own });
    });
  });

  describe("Queue Health lists a source still failing (review round 3)", () => {
    it("behind any number of newer recovered failures, however old, until its copies exist; and says when there are more than ten", async () => {
      const owner = await member();
      const failing = await bakedMeme(owner);
      const fixed = await bakedMeme(owner);
      await makeCopiesOf(fixed.path);
      const fail = (path: string, at: Date) => db.execute(sql`INSERT INTO async_jobs (queue, payload, status, updated_at) VALUES ('picture_copies', ${JSON.stringify({ sourcePath: path })}::jsonb, 'failed', ${at.toISOString()}::timestamptz)`);
      try {
        await db.execute(sql`DELETE FROM async_jobs WHERE queue = 'picture_copies'`);
        await fail(failing.path, new Date(Date.now() - 9 * 86_400_000));
        await fail(fixed.path, new Date());
        // Sources gone since: nothing outstanding, but no copy rows either, so only the per-source check drops them.
        for (let i = 0; i < 60; i++) await fail(`/objects/uploads/${P}gone-${i}.jpg`, new Date());
        const before = await copyWorkHealth();
        assert.deepEqual([before.failedSources, before.moreFailedSources], [[failing.path], false]);
        await makeCopiesOf(failing.path);
        assert.deepEqual((await copyWorkHealth()).failedSources, []);

        await db.delete(pictureCopiesTable).where(inArray(pictureCopiesTable.sourceObjectPath, [failing.path, fixed.path]));
        for (let i = 0; i < 9; i++) await fail((await bakedMeme(owner, { w: 64, h: 64 })).path, new Date());
        const many = await copyWorkHealth();
        assert.deepEqual([many.failedSources.length, many.moreFailedSources], [10, true]);
      } finally {
        await db.execute(sql`DELETE FROM async_jobs WHERE queue = 'picture_copies'`);
      }
    });
  });

  describe("reports, lifecycle and the conversion gate", () => {
    it("a copy published after a meme's report froze its hashes joins them", async () => {
      const owner = await member();
      const m = await bakedMeme(owner);
      const rid = await report("meme", String(m.id));
      await db.update(contentReportsTable).set({ hashState: "recorded" } as never).where(eq(contentReportsTable.id, rid));
      await makeCopy(m.path, "tile");
      const tile = (await copyRow(m.path, "tile"))!;
      const rows = await db.select().from(reportMatchHashesTable).where(eq(reportMatchHashesTable.reportId, rid));
      assert.ok(rows.some((r) => r.sha256 === tile.sha256));
    });

    it("destroying a meme's file removes its copies", async () => {
      const owner = await member();
      const m = await bakedMeme(owner);
      await makeCopiesOf(m.path);
      const files = (await db.select().from(pictureCopiesTable).where(eq(pictureCopiesTable.sourceObjectPath, m.path))).map((r) => r.objectPath).filter((p): p is string => p !== null);
      assert.ok(files.length >= 2);
      await db.transaction((tx) => destroyStoredFiles(tx, storage, [m.path]));
      for (const f of files) assert.equal(await exists(f), false);
      assert.equal((await db.select().from(pictureCopiesTable).where(eq(pictureCopiesTable.sourceObjectPath, m.path))).length, 0);
    });

    it("automatic work reaches memes and Overhypes made since the release only, until their conversion starts", async () => {
      const owner = await member();
      const fresh = await bakedMeme(owner);
      const old = await bakedMeme(owner);
      await db.update(memesTable).set({ createdAt: new Date("2020-01-01") } as never).where(eq(memesTable.id, old.id));
      const [conv] = (await db.execute(sql`SELECT started_at FROM picture_copy_conversion WHERE kind = 'meme_bake'`)).rows as { started_at: Date | null }[];
      assert.equal(await inAutomaticScope(fresh.path), true);
      if (conv?.started_at == null) assert.equal(await inAutomaticScope(old.path), false);
      const o = await overhype(owner);
      assert.equal(await inAutomaticScope(o.path), true);
      assert.equal(await inAutomaticScope(o.original), false);
      const dry = await dryRun("meme_bake");
      assert.equal(dry.kind, "meme_bake");
      assert.ok(dry.sources >= 2 && dry.eligible >= 2);
    });
  });
});
