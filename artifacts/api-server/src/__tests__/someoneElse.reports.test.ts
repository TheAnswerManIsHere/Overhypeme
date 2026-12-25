/**
 * @purpose A friend's photo, increment 4 (plan docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md, *Testing Plan*, intents 9 and 10; Issue #1650): a "that's me" report on a Someone Else AI Image hides it and its Overhypes at once, a dismissal lifts them and places nothing, an uphold turns Someone Else off for the uploader, hides the uploader's other pictures from the same photo file (Q51: 1), refuses the file for any account and is restored by David alone; work finishing afterwards arrives hidden. Each invariant with its negative case.
 * @subsystem legal-safety
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Request } from "express";

import { db } from "@workspace/db";
import {
  adminActionsTable, contentReportsTable, contentRestrictionsTable, factsTable, imagePromptAttemptsTable, overhypesTable,
  someoneElseAccountRestrictionsTable, someoneElseRefusedPhotosTable, uploadImageMetadataTable, userAiImagesTable, usersTable, vendorFileCleanupsTable,
} from "@workspace/db/schema";
import { and, eq, inArray, isNull, like, sql } from "drizzle-orm";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";

import { submitReport, type ReportSubmission } from "../lib/reports/intake.js";
import { isRestricted } from "../lib/reports/restrictions.js";
import { dismissReport, liftOneRestriction, upholdReport } from "../lib/reports/actions.js";
import { restoreSomeoneElse } from "../lib/reports/someoneElse.js";
import { restrictOnArrival } from "../lib/reports/arrival.js";
import { isRefusedPhoto, someoneElseRefusal } from "../lib/memberPictures/someoneElse.js";
import { createOverhypeRecord, CreateOverhypeError } from "../lib/createOverhypeRecord.js";
import { MEMBER_PICTURE_IMAGE_TYPE } from "../lib/memberPictures/settlement.js";
import { someoneElseDefault, someoneElseOn } from "./helpers/someoneElseSwitch.js";

const PREFIX = "t-se4-";
const factIds: number[] = [];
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

/** A delivered member picture: Someone Else unless `kind` says otherwise, drawn from a file with `sha256`. */
async function aiImage(ownerId: string, sha256: string | null, kind: "someone" | "me" = "someone"): Promise<number> {
  const [a] = await db.insert(imagePromptAttemptsTable).values({
    factId, userId: ownerId, renderJobId: randomUUID(), memberRequestId: randomUUID(),
    generationMode: "i2i", subjectRenderMode: "human_identity_i2i", targetEngine: "nano_banana_2",
    sourceImageAnalysis: {} as never, sourceImageSha256: sha256, identityPolicy: {} as never, renderControls: {} as never,
    factEnrichmentSnapshot: buildPlaceholderFactEnrichment() as never, archetypeStrategyVersion: "v2",
    memberSubject: { kind, name: kind === "me" ? "Someone" : "Pat Friend", pronouns: "they/them" },
    generatedImageObjectPath: `/objects/ai-bg-v2/${factId}/${randomUUID()}.png`,
  } as never).returning({ id: imagePromptAttemptsTable.id });
  const [o] = await db.insert(userAiImagesTable).values({
    userId: ownerId, factId, gender: "neutral", storagePath: `/objects/member/${randomUUID()}.png`, imageType: MEMBER_PICTURE_IMAGE_TYPE,
    attemptId: a!.id, permalinkSlug: `se4${randomUUID().replace(/-/g, "").slice(0, 10)}`, isPublic: true,
  } as never).returning({ id: userAiImagesTable.id });
  return o!.id;
}

/** An Overhype built on an AI Image (or, with `uploadKey`, on a photo). */
async function overhypeOn(ownerId: string, source: { aiImageId: number } | { uploadKey: string }, searchExcluded = "aiImageId" in source): Promise<{ id: number; slug: string }> {
  const slug = `se4m${randomUUID().replace(/-/g, "").slice(0, 10)}`;
  const imageSource = "aiImageId" in source ? { type: "ai_picture", aiImageId: source.aiImageId } : { type: "upload", uploadKey: source.uploadKey };
  const [row] = await db.insert(overhypesTable).values({
    factId, createdById: ownerId, templateId: "legacy", renderedFactText: "Someone lifts", imageUrl: `/api/overhypes/${slug}/image`,
    permalinkSlug: slug, isPublic: true, imageSource, searchExcluded,
  } as never).returning({ id: overhypesTable.id });
  return { id: row!.id, slug };
}

async function slugOf(aiImageId: number): Promise<string> {
  const [o] = await db.select({ slug: userAiImagesTable.permalinkSlug }).from(userAiImagesTable).where(eq(userAiImagesTable.id, aiImageId));
  return o!.slug!;
}

const asReq = { user: undefined } as unknown as Request;

function thatsMe(kind: "ai_image" | "overhype", key: string, over: Partial<ReportSubmission> = {}): ReportSubmission {
  return {
    kind, key, category: "about_me", intimate: false, details: "This is me and I never agreed.", form: {}, intake: "legal",
    reporterUserId: null, reporterName: "Pat Friend", reporterEmail: "pat@test.local", addressHash: `addr-${randomUUID()}`, networkHash: null,
    ...over,
  };
}

async function reportFor(kind: string, key: string): Promise<typeof contentReportsTable.$inferSelect> {
  const [r] = await db.select().from(contentReportsTable)
    .where(and(eq(contentReportsTable.targetKind, kind as never), eq(contentReportsTable.targetKey, key)))
    .orderBy(sql`${contentReportsTable.id} DESC`).limit(1);
  return r!;
}

const hash = () => randomUUID().replace(/-/g, "").padEnd(64, "0").slice(0, 64);

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("someoneElse.reports", () => {
before(async () => {
  await db.execute(sql`DELETE FROM rate_limit_counters WHERE key_raw LIKE '%reports.%'`);
  const f = await insertLiveFact({ text: `${PREFIX}{NAME} lifts.`, canonicalText: "x", enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag());
  factId = f.id;
  factIds.push(f.id);
  admin = await user({ isAdmin: true });
});

after(async () => {
  await someoneElseDefault();
  await db.execute(sql`DELETE FROM overhypes WHERE created_by_id LIKE ${`${PREFIX}%`}`);
  await db.execute(sql`DELETE FROM user_ai_images WHERE user_id LIKE ${`${PREFIX}%`}`);
  await db.execute(sql`DELETE FROM image_prompt_attempts WHERE user_id LIKE ${`${PREFIX}%`}`);
  await db.execute(sql`DELETE FROM upload_image_metadata WHERE user_id LIKE ${`${PREFIX}%`}`);
  await db.execute(sql`DELETE FROM vendor_file_cleanups WHERE user_id LIKE ${`${PREFIX}%`}`);
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`)).catch(() => undefined);
  await db.delete(factsTable).where(inArray(factsTable.id, factIds)).catch(() => undefined);
});

describe("a \"that's me\" report on a Someone Else AI Image", () => {
  it("hides the AI Image and every Overhype made from it at once; a report on a Me AI Image hides nothing", async () => {
    const owner = await user();
    const o = await aiImage(owner, hash());
    const m1 = await overhypeOn(owner, { aiImageId: o });
    const m2 = await overhypeOn(await user(), { aiImageId: o });
    await submitReport(thatsMe("ai_image", await slugOf(o)), asReq);
    assert.equal(await isRestricted("ai_image", o), true);
    assert.equal(await isRestricted("overhype", m1.id), true, "an Overhype made from it, by its owner");
    assert.equal(await isRestricted("overhype", m2.id), true, "an Overhype made from it, by anyone");
    const r = await reportFor("ai_image", String(o));
    assert.ok(r.targetSnapshot["someoneElse"], "recorded as a Someone Else report");

    const mine = await aiImage(owner, hash(), "me");
    await submitReport(thatsMe("ai_image", await slugOf(mine)), asReq);
    assert.equal(await isRestricted("ai_image", mine), false, "a non-intimate report on a Me AI Image waits for review");
  });

  it("a report on an Overhype made from one hides the Overhype, the AI Image and its other Overhypes", async () => {
    const owner = await user();
    const o = await aiImage(owner, hash());
    const reported = await overhypeOn(await user(), { aiImageId: o });
    const sibling = await overhypeOn(owner, { aiImageId: o });
    await submitReport(thatsMe("overhype", reported.slug), asReq);
    for (const [kind, key] of [["overhype", reported.id], ["ai_image", o], ["overhype", sibling.id]] as const) {
      assert.equal(await isRestricted(kind, key), true, `${kind} ${key}`);
    }
  });

  it("a dismissal brings the AI Image and its Overhypes back and places nothing on the account or the file", async () => {
    const owner = await user();
    const sha = hash();
    const o = await aiImage(owner, sha);
    const m = await overhypeOn(owner, { aiImageId: o });
    await submitReport(thatsMe("ai_image", await slugOf(o)), asReq);
    const r = await reportFor("ai_image", String(o));
    await dismissReport(r.id, admin, "not them");
    assert.equal(await isRestricted("ai_image", o), false);
    assert.equal(await isRestricted("overhype", m.id), false);
    assert.equal(await someoneElseRefusal(null, owner).then((x) => x === "account"), false);
    const refused = await db.select().from(someoneElseRefusedPhotosTable).where(eq(someoneElseRefusedPhotosTable.sha256, sha));
    assert.equal(refused.length, 0, "a dismissed report blocks nothing");
  });
});

describe("round 1 corrections", () => {
  it("an earlier urgent report from the same address hid the item only; a \"that's me\" report still hides the lineage", async () => {
    const owner = await user();
    const o = await aiImage(owner, hash());
    const m = await overhypeOn(owner, { aiImageId: o });
    const addressHash = `addr-${randomUUID()}`;
    await submitReport(thatsMe("ai_image", await slugOf(o), { category: "minor", addressHash }), asReq);
    assert.equal(await isRestricted("ai_image", o), true);
    assert.equal(await isRestricted("overhype", m.id), false, "a minor report hides the item only");
    await submitReport(thatsMe("ai_image", await slugOf(o), { addressHash }), asReq);
    assert.equal(await isRestricted("overhype", m.id), true, "the lineage is hidden despite the address limit");
    const holds = await db.select().from(contentRestrictionsTable).where(and(
      eq(contentRestrictionsTable.targetKind, "ai_image"), eq(contentRestrictionsTable.targetKey, String(o)), isNull(contentRestrictionsTable.liftedAt)));
    assert.equal(holds.length, 1, "the item itself still takes one urgent hold per address");
  });

  it("a report on an Overhype whose source AI Image is gone hides its siblings, and upholding it turns the uploader's Someone Else off", async () => {
    await someoneElseOn();
    const owner = await user();
    const o = await aiImage(owner, hash());
    const reported = await overhypeOn(owner, { aiImageId: o });
    const sibling = await overhypeOn(owner, { aiImageId: o });
    await db.delete(userAiImagesTable).where(eq(userAiImagesTable.id, o));
    await submitReport(thatsMe("overhype", reported.slug), asReq);
    assert.equal(await isRestricted("overhype", reported.id), true);
    assert.equal(await isRestricted("overhype", sibling.id), true, "a sibling found by the recorded source id");
    await upholdReport((await reportFor("overhype", String(reported.id))).id, admin, null);
    assert.equal(await someoneElseRefusal(null, owner), "account");
    await someoneElseDefault();
  });
});

describe("round 2 corrections", () => {
  before(someoneElseOn);
  after(someoneElseDefault);

  it("lifting an open report's hold before the decision keeps what the uphold needs", async () => {
    const owner = await user();
    const sha = hash();
    const o = await aiImage(owner, sha);
    const sameFile = await aiImage(owner, sha);
    await submitReport(thatsMe("ai_image", await slugOf(o)), asReq);
    const r = await reportFor("ai_image", String(o));
    const [hold] = await db.select().from(contentRestrictionsTable).where(and(
      eq(contentRestrictionsTable.reportId, r.id), eq(contentRestrictionsTable.cause, "report"), isNull(contentRestrictionsTable.liftedAt)));
    await liftOneRestriction(hold!.id, admin, "lifted while open");
    await upholdReport(r.id, admin, null);
    const refused = await db.select().from(someoneElseRefusedPhotosTable).where(eq(someoneElseRefusedPhotosTable.sha256, sha));
    assert.equal(refused.length, 1, "the file is refused");
    assert.equal(await isRestricted("ai_image", sameFile), true, "the uploader's other picture from the file is hidden");
  });

  it("reports from one address on an AI Image and on its Overhype each keep their own hold when the other is dismissed", async () => {
    for (const order of ["ai-image-first", "overhype-first"] as const) {
      const owner = await user();
      const o = await aiImage(owner, hash());
      const m = await overhypeOn(owner, { aiImageId: o });
      const addressHash = `addr-${randomUUID()}`;
      const subs = [thatsMe("ai_image", await slugOf(o), { addressHash }), thatsMe("overhype", m.slug, { addressHash })];
      if (order === "overhype-first") subs.reverse();
      for (const sub of subs) await submitReport(sub, asReq);
      const first = subs[0]!.kind === "ai_image" ? await reportFor("ai_image", String(o)) : await reportFor("overhype", String(m.id));
      await dismissReport(first.id, admin, "dismissed");
      assert.equal(await isRestricted("ai_image", o), true, `${order}: the AI Image stays hidden while a report on it waits`);
      assert.equal(await isRestricted("overhype", m.id), true, `${order}: the Overhype stays hidden while a report on it waits`);
    }
    const o = await aiImage(await user(), hash());
    const addressHash = `addr-${randomUUID()}`;
    await submitReport(thatsMe("ai_image", await slugOf(o), { addressHash }), asReq);
    await submitReport(thatsMe("ai_image", await slugOf(o), { addressHash, reporterEmail: "other@test.local" }), asReq);
    const holds = await db.select().from(contentRestrictionsTable).where(and(
      eq(contentRestrictionsTable.targetKind, "ai_image"), eq(contentRestrictionsTable.targetKey, String(o)), eq(contentRestrictionsTable.cause, "report"), isNull(contentRestrictionsTable.liftedAt)));
    assert.equal(holds.length, 1, "a repeat on the same item from the same address places no second hold");
  });
});

describe("upholding it", () => {
  before(someoneElseOn);
  after(someoneElseDefault);

  it("turns Someone Else off for the uploader only, audited, until David restores it, and the restore changes nothing else", async () => {
    const owner = await user();
    const other = await user();
    const o = await aiImage(owner, hash());
    await submitReport(thatsMe("ai_image", await slugOf(o)), asReq);
    const r = await reportFor("ai_image", String(o));
    assert.equal(await someoneElseRefusal(null, owner), null, "nothing changes before the uphold");
    await upholdReport(r.id, admin, null);
    assert.equal(await someoneElseRefusal(null, owner), "account");
    assert.equal(await someoneElseRefusal(null, other), null, "another account is untouched");
    const audit = await db.select().from(adminActionsTable).where(and(eq(adminActionsTable.subjectMemberId, owner), eq(adminActionsTable.action, "someone_else_account_restricted")));
    assert.equal(audit.length, 1);

    assert.equal(await db.transaction((tx) => restoreSomeoneElse(tx, owner, admin, "mistaken")), true);
    assert.equal(await someoneElseRefusal(null, owner), null);
    assert.equal(await isRestricted("ai_image", o), true, "the restore leaves the picture hidden");
    assert.equal(await db.transaction((tx) => restoreSomeoneElse(tx, owner, admin, "again")), false, "nothing to restore twice");
    const [row] = await db.select().from(someoneElseAccountRestrictionsTable).where(eq(someoneElseAccountRestrictionsTable.userId, owner));
    assert.equal(row!.liftedBy, admin);
    assert.equal(row!.liftReason, "mistaken");
  });

  it("hides every AI Image and Overhype that uploader made from the same photo file, never another member's, never another file's (Q51: 1)", async () => {
    const owner = await user();
    const stranger = await user();
    const sha = hash();
    const reported = await aiImage(owner, sha);
    const sameFile = await aiImage(owner, sha);
    const sameFileMe = await aiImage(owner, sha, "me");
    const otherFile = await aiImage(owner, hash());
    const strangersSameFile = await aiImage(stranger, sha);
    const overhypeOnSameFile = await overhypeOn(stranger, { aiImageId: sameFile });
    const photoPath = `/objects/uploads/${PREFIX}${randomUUID()}.jpg`;
    await db.insert(uploadImageMetadataTable).values({ objectPath: photoPath, userId: owner, width: 10, height: 10, fileSizeBytes: 10, arachnidSha256Hex: sha } as never);
    const directOverhype = await overhypeOn(owner, { uploadKey: photoPath }, false);
    const copyUrl = `https://v3b.fal.media/files/test/${randomUUID()}.jpg`;
    await db.insert(vendorFileCleanupsTable).values({ fileUrl: copyUrl, userId: owner, uploadObjectPath: photoPath, kind: "member_photo", holdUntil: new Date(Date.now() + 86_400_000) } as never);

    await submitReport(thatsMe("ai_image", await slugOf(reported)), asReq);
    await upholdReport((await reportFor("ai_image", String(reported))).id, admin, null);

    for (const [kind, key, label] of [["ai_image", sameFile, "Someone Else, same file"], ["ai_image", sameFileMe, "any AI Image from the same file"], ["overhype", overhypeOnSameFile.id, "an Overhype built on one"], ["overhype", directOverhype.id, "an Overhype the uploader made from the photo itself"]] as const) {
      assert.equal(await isRestricted(kind, key), true, label);
    }
    assert.equal(await isRestricted("ai_image", otherFile), false, "another file of the uploader's");
    assert.equal(await isRestricted("ai_image", strangersSameFile), false, "another member's picture from the same file is not removed");
    const [copy] = await db.select().from(vendorFileCleanupsTable).where(eq(vendorFileCleanupsTable.fileUrl, copyUrl));
    assert.ok(copy!.holdUntil! <= new Date(), "the uploader's engine copy of the photo is released for cleanup at once");
  });

  it("refuses the photo file for Someone Else from any account while any upheld removal of it stands, then keeps no hash (round 1)", async () => {
    const owner = await user();
    const later = await user();
    const sha = hash();
    const path = `/objects/uploads/${PREFIX}${randomUUID()}.jpg`;
    await db.insert(uploadImageMetadataTable).values({ objectPath: path, userId: later, width: 10, height: 10, fileSizeBytes: 10, arachnidSha256Hex: sha } as never);
    const first = await aiImage(owner, sha);
    const second = await aiImage(await user(), sha);
    assert.equal(await isRefusedPhoto(path), false);
    const ids: number[] = [];
    for (const o of [first, second]) {
      await submitReport(thatsMe("ai_image", await slugOf(o)), asReq);
      const r = await reportFor("ai_image", String(o));
      await upholdReport(r.id, admin, null);
      ids.push(r.id);
    }
    assert.equal(await isRefusedPhoto(path), true, "another account's upload of the same file");
    // Nor does it back an Overhype made on the photo itself (PLAN_ONE_BUILDER.md, PI-28).
    await db.update(uploadImageMetadataTable).set({ purpose: "friend", friendDeadline: new Date(Date.now() + 3_600_000) }).where(eq(uploadImageMetadataTable.objectPath, path));
    await assert.rejects(
      createOverhypeRecord({ userId: later, factId: 1, imageSource: { type: "upload", uploadKey: path }, decisions: { overhype_private_visibility: true, overhype_rate_limit_high: true, remove_watermark: true } }),
      (err: unknown) => err instanceof CreateOverhypeError && err.body["error"] === "photo_refused",
    );

    const holdOf = async (reportId: number) => (await db.select().from(contentRestrictionsTable).where(and(
      eq(contentRestrictionsTable.reportId, reportId), eq(contentRestrictionsTable.cause, "report"), isNull(contentRestrictionsTable.liftedAt))))[0]!;
    const snapSha = async (reportId: number) => ((await reportFor("ai_image", String(reportId === ids[0] ? first : second))).targetSnapshot["someoneElse"] as { sha256: string | null }).sha256;

    await liftOneRestriction((await holdOf(ids[0]!)).id, admin, "reversed");
    assert.equal(await isRefusedPhoto(path), true, "the second upheld removal still refuses the file");
    assert.equal(await snapSha(ids[0]!), null, "the reversed report keeps no hash");
    assert.equal(await snapSha(ids[1]!), sha);

    await liftOneRestriction((await holdOf(ids[1]!)).id, admin, "reversed");
    assert.equal(await isRefusedPhoto(path), false, "refused only while a removal stands");
    const rows = await db.select().from(someoneElseRefusedPhotosTable).where(eq(someoneElseRefusedPhotosTable.sha256, sha));
    assert.equal(rows.length, 0, "no refusal row keeps the hash");
  });

  it("a dismissed report keeps no photo file's hash (round 1)", async () => {
    const o = await aiImage(await user(), hash());
    await submitReport(thatsMe("ai_image", await slugOf(o)), asReq);
    const r = await reportFor("ai_image", String(o));
    await dismissReport(r.id, admin, null);
    const after = await reportFor("ai_image", String(o));
    assert.equal((after.targetSnapshot["someoneElse"] as { sha256: string | null }).sha256, null);
  });

  it("a Someone Else picture from a refused file that finishes afterwards arrives hidden; a Me picture does not", async () => {
    const owner = await user();
    const sha = hash();
    const o = await aiImage(owner, sha);
    await submitReport(thatsMe("ai_image", await slugOf(o)), asReq);
    await upholdReport((await reportFor("ai_image", String(o))).id, admin, null);
    const late = await aiImage(await user(), sha);
    const lateMe = await aiImage(await user(), sha, "me");
    await db.transaction(async (tx) => {
      assert.equal(await restrictOnArrival(tx, late, sha, { kind: "someone" }), true);
      assert.equal(await restrictOnArrival(tx, lateMe, sha, { kind: "me" }), false);
    });
    assert.equal(await isRestricted("ai_image", late), true);
    assert.equal(await isRestricted("ai_image", lateMe), false);
  });
});
});
