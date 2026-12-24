/**
 * Launch Phase 7, increment 6 (Issue #1438; plan PLAN_PHASE7_IMAGE_OFFERING.md
 * §6): one site-wide sample per look. An admin makes an engine-evaluation
 * picture its look's sample; it is copied to a new public object and the
 * look's preview_image_path points at it. A picture of another look, one not
 * drawn on the styled engine members get, or one not ready is refused, and
 * nothing changes.
 */
import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import request from "supertest";
import { db } from "@workspace/db";
import {
  adminActionsTable,
  comparisonCellsTable,
  comparisonPanelsTable,
  comparisonSetsTable,
  factsTable,
  imageProvenanceTable,
  lookStylesTable,
  usersTable,
} from "@workspace/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import adminComparisonRouter from "../routes/adminComparison.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { VALID_ENRICHMENT } from "./helpers/validEnrichment.js";
import { blindToken } from "../lib/comparison/blindToken.js";
import { __setLookSampleStorageForTest, NOT_A_SAMPLE_PANEL } from "../lib/lookSamples.js";
import { getBlindSet } from "../lib/comparison/judging.js";
import { finishImage, SYSTEM_ACTOR } from "../lib/provenance/records.js";

const P = `t-ls-${randomUUID().slice(0, 6)}`;
const LOOK = `${P}-anime`;
const OTHER_LOOK = `${P}-caricature`;
let adminId = "";
let memberId = "";
let factId = 0;

const written: Array<{ subPath: string; buffer: Buffer; contentType: string; aclPolicy?: unknown }> = [];
let PNG: Buffer = Buffer.alloc(0);
// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("phase7.lookSamples", () => {
before(async () => {
  PNG = await sharp({ create: { width: 6, height: 4, channels: 3, background: { r: 200, g: 40, b: 40 } } }).png().toBuffer();
  adminId = `${P}-admin`;
  memberId = `${P}-member`;
  await db.insert(usersTable).values([
    { id: adminId, email: `${adminId}@test.local`, membershipTier: "legendary", isAdmin: true },
    { id: memberId, email: `${memberId}@test.local` },
  ]);
  await db.insert(lookStylesTable).values([
    { id: LOOK, label: "Test anime", promptSuffix: "s", promptSuffixReference: "s", sortOrder: 9001 },
    { id: OTHER_LOOK, label: "Test caricature", promptSuffix: "s", promptSuffixReference: "s", sortOrder: 9002 },
  ]);
  const [fact] = await db.insert(factsTable).values({ text: `${P} {NAME} lifts a mountain`, isActive: false, enrichment: VALID_ENRICHMENT as never }).returning({ id: factsTable.id });
  factId = fact!.id;
});

after(async () => {
  await db.delete(comparisonSetsTable).where(eq(comparisonSetsTable.label, P));
  await db.delete(adminActionsTable).where(eq(adminActionsTable.factId, factId));
  await db.delete(imageProvenanceTable).where(eq(imageProvenanceTable.factId, factId));
  await db.delete(factsTable).where(eq(factsTable.id, factId));
  await db.delete(lookStylesTable).where(inArray(lookStylesTable.id, [LOOK, OTHER_LOOK]));
  await db.delete(usersTable).where(inArray(usersTable.id, [adminId, memberId]));
});

beforeEach(async () => {
  written.length = 0;
  await db.update(lookStylesTable).set({ previewImagePath: null, isActive: true }).where(inArray(lookStylesTable.id, [LOOK, OTHER_LOOK]));
});

/** A prepared styled panel with one rendered cell per engine; returns each cell's blind token. */
async function styledPanel(lookStyleId: string, engines: Array<{ engineId: string; rendered: boolean; state?: string }>): Promise<{ setId: number; panelId: number; tokens: Record<string, string> }> {
  const [set] = await db.insert(comparisonSetsTable).values({
    label: P, round: 1, factIds: [factId], scenarioKeys: ["i2i_male_default"], lookStyleIds: [lookStyleId], engineFamilies: ["nano-banana", "gpt-image"],
  }).returning();
  const [panel] = await db.insert(comparisonPanelsTable).values({
    setId: set!.id, factId, scenarioKey: "i2i_male_default", lookStyleId, imageMode: "i2i", shuffleSeed: 7, state: "prepared",
  }).returning();
  const tokens: Record<string, string> = {};
  for (const e of engines) {
    const [cell] = await db.insert(comparisonCellsTable).values({
      panelId: panel!.id, engineId: e.engineId,
      ...(e.rendered ? { state: "rendered", imageObjectPath: `/objects/comparison/panel-${panel!.id}/${e.engineId}.png` } : e.state ? { state: e.state } : {}),
    }).returning();
    tokens[e.engineId] = blindToken(panel!, cell!.id);
  }
  return { setId: set!.id, panelId: panel!.id, tokens };
}

const admin = () => buildTestApp({ kind: "authenticated", userId: adminId }, adminComparisonRouter);
const path = (panelId: number) => `/api/admin/comparison/panels/${panelId}/look-sample`;
const previewOf = async (id: string) => (await db.select({ p: lookStylesTable.previewImagePath }).from(lookStylesTable).where(eq(lookStylesTable.id, id)))[0]?.p ?? null;

describe("a look's sample comes from an evaluation picture drawn in that look on the styled engine", () => {
  // The storage stand-in is this suite's alone, set and cleared around it: under one process per shard, a
  // file-level hook would be undone by another suite that sets and clears the same stand-in around its own tests.
  before(() => {
    __setLookSampleStorageForTest({
      async read() { return PNG; },
      store: { async uploadObjectBuffer(args) { written.push(args); return `/objects/${args.subPath}`; } },
      async isPublic() { return true; },
    });
  });
  after(() => __setLookSampleStorageForTest(null));

  it("sets the look's sample to a new public copy of the picture, with its own provenance record, and records who did it", async () => {
    const { panelId, tokens } = await styledPanel(LOOK, [{ engineId: "nano-banana-2-1-edit", rendered: true }]);
    const [cell] = await db.select().from(comparisonCellsTable).where(and(eq(comparisonCellsTable.panelId, panelId), eq(comparisonCellsTable.engineId, "nano-banana-2-1-edit")));
    const source = await finishImage({ bytes: PNG, kind: "comparison_cell", actor: SYSTEM_ACTOR, stamp: false, comparisonCellId: cell!.id, objectPath: cell!.imageObjectPath, factId });
    const res = await request(admin()).post(path(panelId)).send({ token: tokens["nano-banana-2-1-edit"] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.lookStyleId, LOOK);
    assert.match(res.body.previewImagePath, new RegExp(`^/objects/look-samples/${LOOK}-[0-9a-f-]{36}\\.png$`));
    assert.equal(await previewOf(LOOK), res.body.previewImagePath);
    assert.equal(written.length, 1);
    assert.deepEqual(written[0]!.aclPolicy, { owner: "system", visibility: "public" }, "the sample is public");
    const meta = await sharp(written[0]!.buffer).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height], ["png", 6, 4], "the chosen picture is what is stored");
    const [record] = await db.select().from(imageProvenanceTable).where(eq(imageProvenanceTable.objectPath, res.body.previewImagePath));
    assert.ok(record, "the public copy has its own provenance record");
    assert.equal(record.sha256, createHash("sha256").update(written[0]!.buffer).digest("hex"), "the record is of exactly the stored bytes");
    assert.equal(record.sourceProvenanceId, source.provenanceId, "it names the evaluation picture it copies");
    assert.equal(record.actorUserId, adminId);
    assert.equal(record.engineId, "nano-banana-2-1-edit");
    const [action] = await db.select().from(adminActionsTable).where(and(eq(adminActionsTable.factId, factId), eq(adminActionsTable.action, "look_sample_set")));
    assert.equal(action?.actorId, adminId);
    assert.equal((action?.detail as Record<string, unknown>)["lookStyleId"], LOOK);
  });

  it("a later choice replaces the sample with a new object", async () => {
    const { panelId, tokens } = await styledPanel(LOOK, [{ engineId: "nano-banana-2-1-edit", rendered: true }]);
    const first = await request(admin()).post(path(panelId)).send({ token: tokens["nano-banana-2-1-edit"] });
    const second = await request(admin()).post(path(panelId)).send({ token: tokens["nano-banana-2-1-edit"] });
    assert.equal(second.status, 200);
    assert.notEqual(second.body.previewImagePath, first.body.previewImagePath);
    assert.equal(await previewOf(LOOK), second.body.previewImagePath);
  });

  it("on a panel drawn by more than one engine, every picture gets the same refusal, naming no engine, and nothing changes (blind judging)", async () => {
    const { panelId, tokens } = await styledPanel(LOOK, [{ engineId: "nano-banana-2-1-edit", rendered: true }, { engineId: "gpt-image-2-6-edit", rendered: true }]);
    const nano = await request(admin()).post(path(panelId)).send({ token: tokens["nano-banana-2-1-edit"] });
    const gpt = await request(admin()).post(path(panelId)).send({ token: tokens["gpt-image-2-6-edit"] });
    assert.equal(nano.status, 409);
    assert.deepEqual([gpt.status, gpt.body], [nano.status, nano.body], "the two pictures cannot be told apart by the answer");
    assert.equal(nano.body.refusal, NOT_A_SAMPLE_PANEL);
    assert.equal(await previewOf(LOOK), null);
    assert.equal(written.length, 0);
  });

  it("a mixed panel stays refused when the other engine's picture was lost, so the survivor is not singled out", async () => {
    const { panelId, tokens } = await styledPanel(LOOK, [{ engineId: "nano-banana-2-1-edit", rendered: true }, { engineId: "gpt-image-2-6-edit", rendered: false, state: "failed" }]);
    const res = await request(admin()).post(path(panelId)).send({ token: tokens["nano-banana-2-1-edit"] });
    assert.equal(res.status, 409);
    assert.equal(res.body.refusal, NOT_A_SAMPLE_PANEL);
    assert.equal(await previewOf(LOOK), null);
  });

  it("the judging page is told per panel, never per picture, whether its pictures can become a sample", async () => {
    const mixed = await styledPanel(LOOK, [{ engineId: "nano-banana-2-1-edit", rendered: true }, { engineId: "gpt-image-2-6-edit", rendered: true }]);
    const nanoOnly = await styledPanel(LOOK, [{ engineId: "nano-banana-2-1-edit", rendered: true }]);
    const unstyled = await styledPanel("none", [{ engineId: "nano-banana-2-1-edit", rendered: true }]);
    const flag = async (setId: number) => (await getBlindSet(setId))!.panels[0]!.lookSampleable;
    assert.equal(await flag(mixed.setId), false);
    assert.equal(await flag(nanoOnly.setId), true);
    assert.equal(await flag(unstyled.setId), false);
    const blind = await getBlindSet(mixed.setId);
    for (const img of blind!.panels[0]!.images as unknown as Array<Record<string, unknown>>) {
      assert.deepEqual(Object.keys(img).sort(), ["src", "token"], "no per-picture field is added to the blind payload");
    }
  });

  it("refuses a picture that is not ready", async () => {
    const { panelId, tokens } = await styledPanel(LOOK, [{ engineId: "nano-banana-2-1-edit", rendered: false }]);
    const res = await request(admin()).post(path(panelId)).send({ token: tokens["nano-banana-2-1-edit"] });
    assert.equal(res.status, 409);
    assert.match(res.body.refusal, /not ready/);
    assert.equal(await previewOf(LOOK), null);
  });

  it("refuses a look no longer offered", async () => {
    const { panelId, tokens } = await styledPanel(LOOK, [{ engineId: "nano-banana-2-1-edit", rendered: true }]);
    await db.update(lookStylesTable).set({ isActive: false }).where(eq(lookStylesTable.id, LOOK));
    const res = await request(admin()).post(path(panelId)).send({ token: tokens["nano-banana-2-1-edit"] });
    assert.equal(res.status, 409);
    assert.equal(await previewOf(LOOK), null);
  });

  it("a panel with no look, or a token from another panel, sets nothing", async () => {
    const none = await styledPanel("none", [{ engineId: "nano-banana-2-1-edit", rendered: true }]);
    const res = await request(admin()).post(path(none.panelId)).send({ token: none.tokens["nano-banana-2-1-edit"] });
    assert.equal(res.status, 409);
    const other = await styledPanel(OTHER_LOOK, [{ engineId: "nano-banana-2-1-edit", rendered: true }]);
    const mine = await styledPanel(LOOK, [{ engineId: "nano-banana-2-1-edit", rendered: true }]);
    const cross = await request(admin()).post(path(mine.panelId)).send({ token: other.tokens["nano-banana-2-1-edit"] });
    assert.equal(cross.status, 409);
    assert.equal(await previewOf(LOOK), null);
    assert.equal(await previewOf(OTHER_LOOK), null);
  });

  it("is admin-only and validates its body", async () => {
    const { panelId, tokens } = await styledPanel(LOOK, [{ engineId: "nano-banana-2-1-edit", rendered: true }]);
    const member = buildTestApp({ kind: "authenticated", userId: memberId }, adminComparisonRouter);
    const refused = await request(member).post(path(panelId)).send({ token: tokens["nano-banana-2-1-edit"] });
    assert.ok(refused.status === 401 || refused.status === 403, `member got ${refused.status}`);
    assert.equal((await request(admin()).post(path(panelId)).send({ token: "nope" })).status, 400);
    assert.equal((await request(admin()).post(path(999999999)).send({ token: tokens["nano-banana-2-1-edit"] })).status, 404);
    assert.equal(await previewOf(LOOK), null);
  });
});
});
