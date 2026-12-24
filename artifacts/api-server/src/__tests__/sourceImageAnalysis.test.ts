/**
 * The source-photo analysis is the AI vision check alone (David, Q9, Issue
 * #945). The fal object detector it used to run first had no endpoint, so
 * every photo read as "no detectable subject", was refused as unusable, and
 * the vision check was never reached.
 */
import { describe, it, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, like } from "drizzle-orm";
import { db, uploadImageMetadataTable } from "@workspace/db";
import { SOURCE_IMAGE_ANALYZER_VERSION } from "@workspace/api-zod";
import {
  analyzeSourceImage, __setTier3ForTest, __photoCheckFailureStreakForTest, PHOTO_CHECK_ALERT_AFTER, PHOTO_CHECK_FAILED_WARNING,
} from "../lib/sourceImageAnalysis/index.js";
import { Tier3VisionError, photoCheckFailureKind } from "../lib/sourceImageAnalysis/tier3AiVisionFallback.js";
import { __setAlertCaptureForTest } from "../lib/operationalAlerts.js";
import { verdictOf, CHILD_PHOTO_REASON } from "../lib/photoSubjectCheck.js";

/** An error shaped as the OpenAI client throws it. */
function apiError(status: number, code: string | null, message: string): Error {
  return Object.assign(new Error(message), { status, code });
}

const PREFIX = `t-sia-${randomUUID().slice(0, 8)}`;
const FACE = {
  subjectKind: "human_face" as const,
  confidence: "high" as const,
  hasUsableHumanFace: true,
  hasUsableSubject: true,
  subjectCount: 1,
  subjectDescription: "a man smiling at the camera",
  suggestedRenderMode: "human_identity_i2i" as const,
  warnings: [],
  plainlyChild: false,
};

async function upload(): Promise<string> {
  const objectPath = `${PREFIX}/${randomUUID()}.jpg`;
  await db.insert(uploadImageMetadataTable).values({ objectPath, width: 800, height: 600, fileSizeBytes: 1234 });
  return objectPath;
}
const cached = async (objectPath: string) =>
  (await db.select().from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.objectPath, objectPath)))[0]!;

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("sourceImageAnalysis", () => {
afterEach(() => __setTier3ForTest(null));
after(async () => {
  await db.delete(uploadImageMetadataTable).where(like(uploadImageMetadataTable.objectPath, `${PREFIX}/%`));
});

describe("analyzeSourceImage: the AI vision check decides", () => {
  it("classifies a photo by the vision check, once, and caches the verdict under the current version", async () => {
    let calls = 0;
    __setTier3ForTest(async () => { calls++; return FACE; });
    const objectPath = await upload();
    const first = await analyzeSourceImage({ uploadedObjectPath: objectPath, imageUrl: "https://example.test/a.jpg" });
    assert.equal(first.subjectKind, "human_face");
    assert.equal(first.suggestedRenderMode, "human_identity_i2i", "a usable face is drawn from, not refused");
    assert.equal(first.classificationMethod, "ai_vision_fallback");
    assert.equal(calls, 1, "the vision check is called directly");
    const row = await cached(objectPath);
    assert.equal(row.sourceImageAnalysisVersion, SOURCE_IMAGE_ANALYZER_VERSION);
    await analyzeSourceImage({ uploadedObjectPath: objectPath, imageUrl: "https://example.test/a.jpg" });
    assert.equal(calls, 1, "a cached verdict is reused");
  });

  it("a stored verdict without the child reading is checked again at its next use; one with it is reused (friend-photo protections, intent 4)", async () => {
    let calls = 0;
    __setTier3ForTest(async () => { calls++; return FACE; });
    const objectPath = await upload();
    const { plainlyChild: _drop, ...older } = FACE;
    await db.update(uploadImageMetadataTable).set({
      sourceImageAnalysis: { ...older, classificationMethod: "ai_vision_fallback", analyzerVersion: SOURCE_IMAGE_ANALYZER_VERSION, detections: [] } as never,
      sourceImageAnalysisVersion: SOURCE_IMAGE_ANALYZER_VERSION,
    }).where(eq(uploadImageMetadataTable.objectPath, objectPath));
    const again = await analyzeSourceImage({ uploadedObjectPath: objectPath, imageUrl: "https://example.test/c.jpg" });
    assert.equal(calls, 1, "the stored verdict predates the reading, so the photo is checked again");
    assert.equal(again.plainlyChild, false);
    await analyzeSourceImage({ uploadedObjectPath: objectPath, imageUrl: "https://example.test/c.jpg" });
    assert.equal(calls, 1, "now it carries the reading, it is reused");
  });

  it("a photo that plainly shows a child is unusable, with its own reason, never a person", () => {
    const child = verdictOf({ classificationMethod: "ai_vision_fallback", suggestedRenderMode: "human_identity_i2i", warnings: [], plainlyChild: true });
    assert.deepEqual(child, { state: "checked", subject: "unusable", reason: CHILD_PHOTO_REASON });
    const adult = verdictOf({ classificationMethod: "ai_vision_fallback", suggestedRenderMode: "human_identity_i2i", warnings: [], plainlyChild: false });
    assert.deepEqual(adult, { state: "checked", subject: "person" });
    const older = verdictOf({ classificationMethod: "ai_vision_fallback", suggestedRenderMode: "human_identity_i2i", warnings: [] });
    assert.deepEqual(older, { state: "checked", subject: "person" }, "a stored verdict without the reading still reads; its next use checks again");
  });

  it("a verdict cached by the old detector's version is not reused", async () => {
    __setTier3ForTest(async () => FACE);
    const objectPath = await upload();
    await db.update(uploadImageMetadataTable).set({
      sourceImageAnalysis: { subjectKind: "scene_no_clear_subject", suggestedRenderMode: "t2i_fallback" } as never,
      sourceImageAnalysisVersion: "v2",
    }).where(eq(uploadImageMetadataTable.objectPath, objectPath));
    const result = await analyzeSourceImage({ uploadedObjectPath: objectPath, imageUrl: "https://example.test/b.jpg" });
    assert.equal(result.subjectKind, "human_face");
    assert.notEqual(SOURCE_IMAGE_ANALYZER_VERSION, "v2");
  });

  it("a failed or skipped check claims no subject and is not cached, so the next analysis asks again", async () => {
    const objectPath = await upload();
    __setTier3ForTest(async () => { throw new Tier3VisionError("model unavailable"); });
    const failed = await analyzeSourceImage({ uploadedObjectPath: objectPath, imageUrl: "https://example.test/c.jpg" });
    assert.equal(failed.classificationMethod, "not_analyzed");
    assert.equal(failed.hasUsableSubject, false);
    assert.match(failed.warnings[0] ?? "", /not working right now/);
    assert.equal(failed.checkFailure, "passing");
    assert.doesNotMatch(failed.warnings[0] ?? "", /AI vision/, "no internal name in wording a member could see");

    let called = false;
    __setTier3ForTest(async () => { called = true; return FACE; });
    const skipped = await analyzeSourceImage({ uploadedObjectPath: objectPath, imageUrl: "https://example.test/c.jpg" }, { skipAiFallback: true });
    assert.equal(skipped.classificationMethod, "not_analyzed");
    assert.equal(called, false, "a skip does not call the check");
    assert.equal((await cached(objectPath)).sourceImageAnalysis, null, "neither was cached");

    const retried = await analyzeSourceImage({ uploadedObjectPath: objectPath, imageUrl: "https://example.test/c.jpg" });
    assert.equal(retried.subjectKind, "human_face");
  });
});

describe("a failed photo check: passing or lasting, and an alert when the check keeps failing (Issue #1204)", () => {
  const alerts: Array<{ message: string; source: unknown; extra: Record<string, unknown> }> = [];
  const capture = () => __setAlertCaptureForTest((message, context) => {
    const c = (context ?? {}) as { tags?: Record<string, unknown>; extra?: Record<string, unknown> };
    alerts.push({ message, source: c.tags?.alert_source, extra: c.extra ?? {} });
  });
  afterEach(() => { __setAlertCaptureForTest(null); alerts.length = 0; __photoCheckFailureStreakForTest(true); });

  it("names a failure about the photo lasting, and everything else passing", () => {
    assert.equal(photoCheckFailureKind(apiError(400, "invalid_image_url", "Error while downloading https://x/y.jpg.")), "lasting");
    assert.equal(photoCheckFailureKind(apiError(400, "image_parse_error", "You uploaded an unsupported image.")), "lasting");
    assert.equal(photoCheckFailureKind(apiError(400, null, "Invalid image format.")), "passing", "no code: nothing is known about the photo");
    assert.equal(photoCheckFailureKind(apiError(400, "invalid_image_url", "Timeout while downloading https://x/y.jpg.")), "passing", "our storage may be slow for a moment");
    assert.equal(photoCheckFailureKind(apiError(400, "invalid_request_error", "max_tokens is too large")), "passing", "a request we built wrong is not about the photo");
    for (const status of [401, 403, 404, 429, 500, 503]) {
      assert.equal(photoCheckFailureKind(apiError(status, null, "image could not be processed")), "passing", `status ${status}`);
    }
    assert.equal(photoCheckFailureKind(new Tier3VisionError("tier3 returned non-JSON content")), "passing");
    assert.equal(photoCheckFailureKind(new Error("socket hang up")), "passing");
  });

  it("a lasting failure says to try a different photo, is not cached, and raises no alert however often it happens", async () => {
    capture();
    __setTier3ForTest(async () => { throw apiError(400, "invalid_image_url", "Error while downloading the image."); });
    const objectPath = await upload();
    for (let i = 0; i < PHOTO_CHECK_ALERT_AFTER * 2; i++) {
      const a = await analyzeSourceImage({ uploadedObjectPath: objectPath, imageUrl: "https://example.test/d.jpg" });
      assert.equal(a.classificationMethod, "not_analyzed");
      assert.equal(a.checkFailure, "lasting");
      assert.deepEqual(a.warnings, [PHOTO_CHECK_FAILED_WARNING.lasting]);
    }
    assert.equal((await cached(objectPath)).sourceImageAnalysis, null);
    assert.equal(alerts.length, 0);
  });

  it("every third passing failure in a row raises the photo_check_failing alert; an answer resets the count", async () => {
    capture();
    const objectPath = await upload();
    __setTier3ForTest(async () => { throw apiError(401, "invalid_api_key", "Incorrect API key provided"); });
    const ask = () => analyzeSourceImage({ uploadedObjectPath: objectPath, imageUrl: "https://example.test/e.jpg" }, { bypassCache: true });
    for (let i = 1; i < PHOTO_CHECK_ALERT_AFTER; i++) await ask();
    assert.equal(alerts.length, 0, "below the threshold: no alert");
    await ask();
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0]!.source, "photo_check_failing");
    assert.deepEqual(alerts[0]!.extra, { consecutiveFailures: PHOTO_CHECK_ALERT_AFTER, status: 401, error: "Error" });

    __setTier3ForTest(async () => FACE);
    await ask();
    assert.equal(__photoCheckFailureStreakForTest(), 0, "an answer resets the count");
    __setTier3ForTest(async () => { throw new Error("outage"); });
    for (let i = 1; i < PHOTO_CHECK_ALERT_AFTER; i++) await ask();
    assert.equal(alerts.length, 1, "a new streak starts from zero");
    __setTier3ForTest(async () => { throw apiError(400, "invalid_image_url", "Error while downloading the image."); });
    await ask();
    assert.equal(__photoCheckFailureStreakForTest(), 0, "a lasting failure means the check answered: the count resets");
  });
});
});
