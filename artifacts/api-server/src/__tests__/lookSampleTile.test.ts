/**
 * The small picture of a look (docs/plans/PLAN_FREE_TASTE.md, *Small samples*;
 * Issue #2429): bounded, labelled as made with AI, recorded once however often
 * it is made, and never served when it could not be made or recorded.
 */
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { inArray, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { imageProvenanceTable } from "@workspace/db/schema";
import { __forgetLookSampleTilesForTest, isLookSample, lookSampleTile } from "../lib/lookSampleTile.js";
import { __setProvenanceInsertForTest, finishImage, SYSTEM_ACTOR } from "../lib/provenance/records.js";

const made: string[] = [];
const newPath = () => { const p = `/objects/look-samples/t-${randomUUID()}.png`; made.push(p); return p; };
const recordsOf = (path: string) => db.select().from(imageProvenanceTable).where(sql`${imageProvenanceTable.snapshot}->>'sourcePath' = ${path}`);

describe("a look's small picture (#2429)", () => {
  let sample: Buffer;
  before(async () => { sample = await sharp({ create: { width: 768, height: 1376, channels: 3, background: "#884422" } }).png().toBuffer(); });
  beforeEach(__forgetLookSampleTilesForTest);
  afterEach(() => __setProvenanceInsertForTest(null));
  after(async () => {
    const rows = await db.select({ id: imageProvenanceTable.id }).from(imageProvenanceTable).where(inArray(sql`${imageProvenanceTable.snapshot}->>'sourcePath'`, made));
    if (rows.length) await db.delete(imageProvenanceTable).where(inArray(imageProvenanceTable.id, rows.map((r) => r.id)));
  });

  it("is within 640 px, and its record names the sample it came from", async () => {
    const path = newPath();
    const source = await finishImage({ bytes: sample, kind: "comparison_cell", actor: SYSTEM_ACTOR, objectPath: path, stamp: false });
    const tile = await lookSampleTile(path, async () => sample);
    const { width, height } = await sharp(tile.bytes).metadata();
    assert.deepEqual([width, height], [357, 640]);
    const [row, ...more] = await recordsOf(path);
    assert.equal(more.length, 0);
    assert.equal(row!.kind, "screen_copy");
    assert.equal(row!.sourceProvenanceId, source.provenanceId);
    assert.equal(row!.sha256, createHash("sha256").update(tile.bytes).digest("hex"));
    await db.delete(imageProvenanceTable).where(inArray(imageProvenanceTable.id, [row!.id]));
    await db.delete(imageProvenanceTable).where(inArray(imageProvenanceTable.id, [source.provenanceId]));
  });

  it("is made once for requests that arrive together, and recorded once across restarts", async () => {
    const path = newPath();
    let reads = 0;
    const read = async () => { reads++; return sample; };
    const [a, b] = await Promise.all([lookSampleTile(path, read), lookSampleTile(path, read)]);
    assert.equal(reads, 1);
    assert.equal(a.sha256, b.sha256);
    __forgetLookSampleTilesForTest();
    assert.equal((await lookSampleTile(path, read)).sha256, a.sha256);
    assert.equal(reads, 2);
    assert.equal((await recordsOf(path)).length, 1);
  });

  it("is an error when it cannot be read, made or recorded, and the next request tries again", async () => {
    const path = newPath();
    await assert.rejects(lookSampleTile(path, async () => { throw new Error("gone"); }));
    await assert.rejects(lookSampleTile(path, async () => Buffer.from("not a picture")));
    __setProvenanceInsertForTest(async () => { throw new Error("no record"); });
    await assert.rejects(lookSampleTile(path, async () => sample));
    __setProvenanceInsertForTest(null);
    assert.ok((await lookSampleTile(path, async () => sample)).bytes.length > 0);
  });

  it("is for look samples alone", () => {
    assert.ok(isLookSample("/objects/look-samples/anime-1.png"));
    assert.ok(!isLookSample("/objects/uploads/look-samples/anime-1.png"));
  });
});
