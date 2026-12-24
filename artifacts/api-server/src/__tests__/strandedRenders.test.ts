/**
 * Issue #1020, item 2 — a moderation render never reads "Drawing…" for good.
 *
 * The queue commits an exhausted job's `failed` row and only then runs the
 * render's abandonment hook; a crash or database error at that moment leaves
 * the render with no failure written and nothing still working on it. The
 * stranded-render pass ends such a render with a plain-English reason, and
 * leaves alone every render that something can still finish or has finished.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, inArray, or } from "drizzle-orm";

import { db } from "@workspace/db";
import { usersTable, factsTable, imagePromptAttemptsTable, asyncJobsTable } from "@workspace/db/schema";

import { IMAGE_GENERATION_QUEUE, IMAGE_PROMPT_QUEUE, buildRenderStatusPayload, imageJobDedupeKey, promptJobDedupeKey } from "../lib/imagePromptAttempts.js";
import {
  runStrandedRenderPass, RENDER_STRANDED_AFTER_MS, RENDER_STRANDED_ERROR_CODE, RENDER_STRANDED_MESSAGE,
} from "../lib/strandedRenders.js";

const USER_PREFIX = "t-stranded-render-";
let userId: string;
let factId: number;
const attemptIds: number[] = [];

/** Past the stranded threshold, measured from now. */
const LATER = () => Date.now() + RENDER_STRANDED_AFTER_MS + 60_000;

async function render(values: Partial<typeof imagePromptAttemptsTable.$inferInsert> = {}): Promise<number> {
  const [row] = await db.insert(imagePromptAttemptsTable).values({
    factId,
    userId: null,
    renderJobId: randomUUID(),
    generationMode: "t2i",
    subjectRenderMode: "t2i_fallback",
    targetEngine: "nano_banana_2",
    sourceImageAnalysis: {} as never,
    identityPolicy: {} as never,
    renderControls: { aspectRatio: "portrait" } as never,
    factEnrichmentSnapshot: {} as never,
    archetypeStrategyVersion: "v2",
    ...values,
  }).returning({ id: imagePromptAttemptsTable.id });
  attemptIds.push(row!.id);
  return row!.id;
}

async function job(attemptId: number, stage: "prompt" | "image", status: string): Promise<void> {
  await db.insert(asyncJobsTable).values({
    queue: stage === "prompt" ? IMAGE_PROMPT_QUEUE : IMAGE_GENERATION_QUEUE,
    payload: { attemptId },
    dedupeKey: stage === "prompt" ? promptJobDedupeKey(attemptId) : imageJobDedupeKey(attemptId),
    status,
    attempts: status === "failed" ? 3 : 0,
    maxAttempts: 3,
    lastError: status === "failed" ? "the image service timed out" : null,
  });
}

async function load(attemptId: number) {
  const [row] = await db.select().from(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.id, attemptId));
  return row!;
}

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("strandedRenders", () => {
before(async () => {
  userId = `${USER_PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id: userId, email: `${userId}@test.local`, isAdmin: false, membershipTier: "registered",
    emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(),
  });
  const [fact] = await db.insert(factsTable)
    .values({ text: "{NAME} outdrew the sunset.", submittedById: userId, isActive: false })
    .returning({ id: factsTable.id });
  factId = fact!.id;
});

after(async () => {
  if (attemptIds.length) {
    await db.delete(asyncJobsTable).where(or(
      inArray(asyncJobsTable.dedupeKey, attemptIds.map(promptJobDedupeKey)),
      inArray(asyncJobsTable.dedupeKey, attemptIds.map(imageJobDedupeKey)),
    ));
    await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.id, attemptIds));
  }
  await db.delete(factsTable).where(eq(factsTable.id, factId));
  await db.delete(usersTable).where(eq(usersTable.id, userId));
});

describe("a render the queue gave up on, whose failure was never written", () => {
  it("ends failed with a plain-English reason once the pass runs, instead of reading Drawing… for good", async () => {
    const id = await render({ compiledPrompt: { prompt: "x" } as never });
    await job(id, "prompt", "completed");
    await job(id, "image", "failed"); // the queue's terminal row; its hook never ran
    assert.equal(buildRenderStatusPayload(await load(id)).status, "prompt_ready", "reads in progress before the pass");

    await runStrandedRenderPass(LATER());

    const row = await load(id);
    assert.equal(row.errorCode, RENDER_STRANDED_ERROR_CODE);
    assert.equal(row.error, RENDER_STRANDED_MESSAGE);
    assert.equal(buildRenderStatusPayload(row).status, "failed");
  });

  it("is left alone while it is younger than the threshold", async () => {
    const id = await render();
    await runStrandedRenderPass(Date.now());
    assert.equal((await load(id)).error, null);
  });

  for (const status of ["pending", "processing", "recovering"]) {
    it(`is left alone while a job for either stage is ${status}`, async () => {
      const prompt = await render();
      await job(prompt, "prompt", status);
      const image = await render({ compiledPrompt: { prompt: "x" } as never });
      await job(image, "prompt", "completed");
      await job(image, "image", status);
      await runStrandedRenderPass(LATER());
      assert.equal((await load(prompt)).error, null, "prompt stage still live");
      assert.equal((await load(image)).error, null, "image stage still live");
    });
  }

  it("never touches a finished picture, an already-failed render, a member's picture or a prompt-only preview", async () => {
    const drawn = await render({ generatedImageObjectPath: "/objects/drawn.png" });
    const failed = await render({ error: "the engine refused it", errorCode: "vendor_content_refused" });
    const preview = await render({ renderJobId: null, compiledPrompt: { prompt: "x" } as never });
    const member = await render({ memberRequestId: randomUUID() });
    await runStrandedRenderPass(LATER());
    assert.equal((await load(drawn)).error, null);
    assert.equal((await load(failed)).errorCode, "vendor_content_refused", "its own reason is kept");
    assert.equal((await load(preview)).error, null);
    assert.equal((await load(member)).error, null, "members' pictures settle on their own pass");
  });

  it("runs any number of times and ends a render once", async () => {
    const id = await render();
    await runStrandedRenderPass(LATER());
    const once = await load(id);
    assert.equal(once.errorCode, RENDER_STRANDED_ERROR_CODE);
    await runStrandedRenderPass(LATER());
    assert.deepEqual((await load(id)).updatedAt, once.updatedAt, "a second pass writes nothing");
  });
});
});
