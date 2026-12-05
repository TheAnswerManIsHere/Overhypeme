/**
 * @purpose A friend's photo, increment 4 (plan docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md, *Testing Plan*, intents 9 and 10; Issue #1650): a "that's me" report on a Someone Else Overhype hides it and its memes at once, a dismissal lifts them and places nothing, an uphold turns Someone Else off for the uploader, hides the uploader's other pictures from the same photo file (Q51: 1), refuses the file for any account and is restored by David alone; work finishing afterwards arrives hidden. Each invariant with its negative case.
 * @subsystem legal-safety
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Request } from "express";

import { db } from "@workspace/db";
import {
  adminActionsTable, contentReportsTable, contentRestrictionsTable, factsTable, imagePromptAttemptsTable, memesTable,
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
async function overhype(ownerId: string, sha256: string | null, kind: "someone" | "me" = "someone"): Promise<number> {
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

/** A meme built on an Overhype (or, with `uploadKey`, on a photo). */
async function memeOn(ownerId: string, source: { aiImageId: number } | { uploadKey: string }, searchExcluded = "aiImageId" in source): Promise<{ id: number; slug: string }> {
  const slug = `se4m${randomUUID().replace(/-/g, "").slice(0, 10)}`;
  const imageSource = "aiImageId" in source ? { type: "ai_picture", aiImageId: source.aiImageId } : { type: "upload", uploadKey: source.uploadKey };
  const [row] = await db.insert(memesTable).values({
    factId, createdById: ownerId, templateId: "legacy", renderedFactText: "Someone lifts", imageUrl: `/api/memes/${slug}/image`,
    permalinkSlug: slug, isPublic: true, imageSource, searchExcluded,
  } as never).returning({ id: memesTable.id });
  return { id: row!.id, slug };
}

async function slugOf(aiImageId: number): Promise<string> {
  const [o] = await db.select({ slug: userAiImagesTable.permalinkSlug }).from(userAiImagesTable).where(eq(userAiImagesTable.id, aiImageId));
  return o!.slug!;
}

const asReq = { user: undefined } as unknown as Request;

function thatsMe(kind: "overhype" | "meme", key: string, over: Partial<ReportSubmission> = {}): ReportSubmission {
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

before(async () => {
  await db.execute(sql`DELETE FROM rate_limit_counters WHERE key_raw LIKE '%reports.%'`);
  const f = await insertLiveFact({ text: `${PREFIX}{NAME} lifts.`, canonicalText: "x", enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag());
  factId = f.id;
  factIds.push(f.id);
  admin = await user({ isAdmin: true });
});

after(async () => {
  await someoneElseDefault();
  await db.execute(sql`DELETE FROM memes WHERE created_by_id LIKE ${`${PREFIX}%`}`);
  await db.execute(sql`DELETE FROM user_ai_images WHERE user_id LIKE ${`${PREFIX}%`}`);
  await db.execute(sql`DELETE FROM image_prompt_attempts WHERE user_id LIKE ${`${PREFIX}%`}`);
  await db.execute(sql`DELETE FROM upload_image_metadata WHERE user_id LIKE ${`${PREFIX}%`}`);
  await db.execute(sql`DELETE FROM vendor_file_cleanups WHERE user_id LIKE ${`${PREFIX}%`}`);
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`)).catch(() => undefined);
  await db.delete(factsTable).where(inArray(factsTable.id, factIds)).catch(() => undefined);
});

describe("a \"that's me\" report on a Someone Else Overhype", () => {
  it("hides the Overhype and every meme made from it at once; a report on a Me Overhype hides nothing", async () => {
    const owner = await user();
    const o = await overhype(owner, hash());
    const m1 = await memeOn(owner, { aiImageId: o });
    const m2 = await memeOn(await user(), { aiImageId: o });
    await submitReport(thatsMe("overhype", await slugOf(o)), asReq);
    assert.equal(await isRestricted("overhype", o), true);
    assert.equal(await isRestricted("meme", m1.id), true, "a meme made from it, by its owner");
    assert.equal(await isRestricted("meme", m2.id), true, "a meme made from it, by anyone");
    const r = await reportFor("overhype", String(o));
    assert.ok(r.targetSnapshot["someoneElse"], "recorded as a Someone Else report");

    const mine = await overhype(owner, hash(), "me");
    await submitReport(thatsMe("overhype", await slugOf(mine)), asReq);
    assert.equal(await isRestricted("overhype", mine), false, "a non-intimate report on a Me Overhype waits for review");
  });

  it("a report on a meme made from one hides the meme, the Overhype and its other memes", async () => {
    const owner = await user();
    const o = await overhype(owner, hash());
    const reported = await memeOn(await user(), { aiImageId: o });
    const sibling = await memeOn(owner, { aiImageId: o });
    await submitReport(thatsMe("meme", reported.slug), asReq);
    for (const [kind, key] of [["meme", reported.id], ["overhype", o], ["meme", sibling.id]] as const) {
      assert.equal(await isRestricted(kind, key), true, `${kind} ${key}`);
    }
  });

  it("a dismissal brings the Overhype and its memes back and places nothing on the account or the file", async () => {
    const owner = await user();
    const sha = hash();
    const o = await overhype(owner, sha);
    const m = await memeOn(owner, { aiImageId: o });
    await submitReport(thatsMe("overhype", await slugOf(o)), asReq);
    const r = await reportFor("overhype", String(o));
    await dismissReport(r.id, admin, "not them");
    assert.equal(await isRestricted("overhype", o), false);
    assert.equal(await isRestricted("meme", m.id), false);
    assert.equal(await someoneElseRefusal(null, owner).then((x) => x === "account"), false);
    const refused = await db.select().from(someoneElseRefusedPhotosTable).where(eq(someoneElseRefusedPhotosTable.sha256, sha));
    assert.equal(refused.length, 0, "a dismissed report blocks nothing");
  });
});

describe("upholding it", () => {
  before(someoneElseOn);
  after(someoneElseDefault);

  it("turns Someone Else off for the uploader only, audited, until David restores it, and the restore changes nothing else", async () => {
    const owner = await user();
    const other = await user();
    const o = await overhype(owner, hash());
    await submitReport(thatsMe("overhype", await slugOf(o)), asReq);
    const r = await reportFor("overhype", String(o));
    assert.equal(await someoneElseRefusal(null, owner), null, "nothing changes before the uphold");
    await upholdReport(r.id, admin, null);
    assert.equal(await someoneElseRefusal(null, owner), "account");
    assert.equal(await someoneElseRefusal(null, other), null, "another account is untouched");
    const audit = await db.select().from(adminActionsTable).where(and(eq(adminActionsTable.subjectMemberId, owner), eq(adminActionsTable.action, "someone_else_account_restricted")));
    assert.equal(audit.length, 1);

    assert.equal(await db.transaction((tx) => restoreSomeoneElse(tx, owner, admin, "mistaken")), true);
    assert.equal(await someoneElseRefusal(null, owner), null);
    assert.equal(await isRestricted("overhype", o), true, "the restore leaves the picture hidden");
    assert.equal(await db.transaction((tx) => restoreSomeoneElse(tx, owner, admin, "again")), false, "nothing to restore twice");
    const [row] = await db.select().from(someoneElseAccountRestrictionsTable).where(eq(someoneElseAccountRestrictionsTable.userId, owner));
    assert.equal(row!.liftedBy, admin);
    assert.equal(row!.liftReason, "mistaken");
  });

  it("hides every Overhype and meme that uploader made from the same photo file, never another member's, never another file's (Q51: 1)", async () => {
    const owner = await user();
    const stranger = await user();
    const sha = hash();
    const reported = await overhype(owner, sha);
    const sameFile = await overhype(owner, sha);
    const sameFileMe = await overhype(owner, sha, "me");
    const otherFile = await overhype(owner, hash());
    const strangersSameFile = await overhype(stranger, sha);
    const memeOnSameFile = await memeOn(stranger, { aiImageId: sameFile });
    const photoPath = `/objects/uploads/${PREFIX}${randomUUID()}.jpg`;
    await db.insert(uploadImageMetadataTable).values({ objectPath: photoPath, userId: owner, width: 10, height: 10, fileSizeBytes: 10, arachnidSha256Hex: sha } as never);
    const directMeme = await memeOn(owner, { uploadKey: photoPath }, false);
    const copyUrl = `https://v3b.fal.media/files/test/${randomUUID()}.jpg`;
    await db.insert(vendorFileCleanupsTable).values({ fileUrl: copyUrl, userId: owner, uploadObjectPath: photoPath, kind: "member_photo", holdUntil: new Date(Date.now() + 86_400_000) } as never);

    await submitReport(thatsMe("overhype", await slugOf(reported)), asReq);
    await upholdReport((await reportFor("overhype", String(reported))).id, admin, null);

    for (const [kind, key, label] of [["overhype", sameFile, "Someone Else, same file"], ["overhype", sameFileMe, "any Overhype from the same file"], ["meme", memeOnSameFile.id, "a meme built on one"], ["meme", directMeme.id, "a meme the uploader made from the photo itself"]] as const) {
      assert.equal(await isRestricted(kind, key), true, label);
    }
    assert.equal(await isRestricted("overhype", otherFile), false, "another file of the uploader's");
    assert.equal(await isRestricted("overhype", strangersSameFile), false, "another member's picture from the same file is not removed");
    const [copy] = await db.select().from(vendorFileCleanupsTable).where(eq(vendorFileCleanupsTable.fileUrl, copyUrl));
    assert.ok(copy!.holdUntil! <= new Date(), "the uploader's engine copy of the photo is released for cleanup at once");
  });

  it("refuses the photo file for Someone Else from any account, and lifting the upheld report's own hold lifts the refusal", async () => {
    const owner = await user();
    const later = await user();
    const sha = hash();
    const path = `/objects/uploads/${PREFIX}${randomUUID()}.jpg`;
    await db.insert(uploadImageMetadataTable).values({ objectPath: path, userId: later, width: 10, height: 10, fileSizeBytes: 10, arachnidSha256Hex: sha } as never);
    const o = await overhype(owner, sha);
    assert.equal(await isRefusedPhoto(path), false);
    await submitReport(thatsMe("overhype", await slugOf(o)), asReq);
    const r = await reportFor("overhype", String(o));
    await upholdReport(r.id, admin, null);
    assert.equal(await isRefusedPhoto(path), true, "another account's upload of the same file");

    const [hold] = await db.select().from(contentRestrictionsTable).where(and(
      eq(contentRestrictionsTable.reportId, r.id), eq(contentRestrictionsTable.cause, "report"), isNull(contentRestrictionsTable.liftedAt)));
    await liftOneRestriction(hold!.id, admin, "reversed");
    assert.equal(await isRefusedPhoto(path), false, "kept only while the removal stands");
  });

  it("a Someone Else picture from a refused file that finishes afterwards arrives hidden; a Me picture does not", async () => {
    const owner = await user();
    const sha = hash();
    const o = await overhype(owner, sha);
    await submitReport(thatsMe("overhype", await slugOf(o)), asReq);
    await upholdReport((await reportFor("overhype", String(o))).id, admin, null);
    const late = await overhype(await user(), sha);
    const lateMe = await overhype(await user(), sha, "me");
    await db.transaction(async (tx) => {
      assert.equal(await restrictOnArrival(tx, late, sha, { kind: "someone" }), true);
      assert.equal(await restrictOnArrival(tx, lateMe, sha, { kind: "me" }), false);
    });
    assert.equal(await isRestricted("overhype", late), true);
    assert.equal(await isRestricted("overhype", lateMe), false);
  });
});
