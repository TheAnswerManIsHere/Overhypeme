/**
 * @purpose Fixtures for the Fact of the Day picture's suite and its scripted browser lane (Issue #1817): a local object-storage double, members, live facts with an approved example (with or without a placement), Overhypes of each subject kind, the picture route on a session-less app, and the clean-up.
 * @subsystem public-site
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import request from "supertest";
import sharp from "sharp";
import { db } from "@workspace/db";
import { factGagDescriptionsTable, factGagExamplesTable, factGagsTable, factsTable, imagePromptAttemptsTable, userAiImagesTable, usersTable } from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, EMPTY_VISUAL_STRATEGY_OVERRIDE } from "@workspace/api-zod";
import { eq, inArray, like } from "drizzle-orm";
import { buildTestApp } from "./buildTestApp.js";
import { withCast } from "./gagCast.js";
import { giveExampleSet } from "./gagExampleSets.js";

// The storage double, for this suite only (read at call time; restored after).
export const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "fotd-picture-"));
export const ENV = { STORAGE_BACKEND: "local-double", STORAGE_DOUBLE_DIR: ROOT, PRIVATE_OBJECT_DIR: "/test-bucket/private", PUBLIC_OBJECT_SEARCH_PATHS: "/test-bucket/public" };
const saved: Record<string, string | undefined> = {};

/** Point object storage at this suite's own double (read at call time), and put the environment back afterwards. */
export function useStorageDouble(): void {
  for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; }
}
export function restoreStorage(): void {
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  fs.rmSync(ROOT, { recursive: true, force: true });
}

const { ObjectStorageService } = await import("../../lib/objectStorage.js");
const { placeholderPicture } = await import("../../lib/factOfTheDayPicture.js");
export const { default: pictureRouter } = await import("../../routes/factOfTheDayPicture.js");

export const PREFIX = "t-fotdpic-";
export const factIds: number[] = [];
export const storage = () => new ObjectStorageService();

export async function png(w: number, h: number, colour: string): Promise<Buffer> {
  return sharp({ create: { width: w, height: h, channels: 3, background: colour } }).png().toBuffer();
}
export async function stored(bytes: Buffer): Promise<string> {
  return storage().uploadObjectBuffer({ subPath: `fotd-test/${randomUUID()}`, buffer: bytes, contentType: "image/png" });
}

export async function member(): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id, email: `${id}@test.local`, displayName: "Raena", pronouns: "she/her", emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01" });
  return id;
}

/** A live fact with one approved gag; `exampleBytes` gives its male example a stored picture, `placement` its cut-out. */
export async function fact(opts: { example?: boolean; placement?: boolean; exampleBytes?: Buffer } = {}): Promise<{ factId: number; exampleId: number | null }> {
  const f = await insertLiveFact(
    { text: `{NAME} out-stares the sun ${randomUUID().slice(0, 6)}`, enrichment: buildPlaceholderFactEnrichment() },
    withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} audits the sun." }),
  );
  factIds.push(f.id);
  if (opts.example === false) return { factId: f.id, exampleId: null };
  const ids = await giveExampleSet(f.id, f.gags[0]!.id, withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} poses." }), "approved", db, { placement: opts.placement !== false });
  const p = await stored(opts.exampleBytes ?? await png(800, 1200, "#3366aa"));
  await db.update(imagePromptAttemptsTable).set({ generatedImageObjectPath: p }).where(eq(imagePromptAttemptsTable.id, ids.male));
  return { factId: f.id, exampleId: ids.male };
}

export type Subject = { kind: "me" | "pet" | "someone"; name: string; pronouns: string | null } | null;
export const ME: Subject = { kind: "me", name: "Raena", pronouns: "she/her" };
export const FRIEND: Subject = { kind: "someone", name: "Sam", pronouns: "he/him" };
export const PET: Subject = { kind: "pet", name: "Rex", pronouns: null };

/** A finished Overhype with a stored picture; returns its slug and image id. */
export async function overhype(userId: string, factId: number, subject: Subject, opts: { isPublic?: boolean; extra?: object; bytes?: Buffer } = {}): Promise<{ slug: string; imageId: number }> {
  const [a] = await db.insert(imagePromptAttemptsTable).values({
    factId, userId, generationMode: "i2i", subjectRenderMode: subject?.kind === "pet" ? "nonhuman_subject_i2i" : "human_identity_i2i", targetEngine: "test",
    sourceImageAnalysis: {}, identityPolicy: {}, renderControls: {}, factEnrichmentSnapshot: {}, archetypeStrategyVersion: "test",
    memberRequestId: randomUUID(), memberRequestFingerprint: "x", memberSubject: subject,
  } as never).returning({ id: imagePromptAttemptsTable.id });
  const slug = randomUUID().replace(/-/g, "").slice(0, 12);
  const storagePath = await stored(opts.bytes ?? await png(600, 900, "#aa3366"));
  const [img] = await db.insert(userAiImagesTable).values({ userId, factId, gender: "neutral", storagePath, imageType: "member_picture", attemptId: a!.id, permalinkSlug: slug, isPublic: opts.isPublic ?? true, ...opts.extra } as never).returning({ id: userAiImagesTable.id });
  return { slug, imageId: img!.id };
}

export const app = () => buildTestApp({ kind: "unauthenticated" }, pictureRouter);
export async function fetchPicture(factId: number, slug?: string) {
  return request(app()).get(`/api/facts/${factId}/email-picture${slug ? `?overhype=${slug}` : ""}`).buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on("data", (c: Buffer) => chunks.push(c));
    res.on("end", () => cb(null, Buffer.concat(chunks)));
  });
}
export const isJpeg = (b: Buffer) => b[0] === 0xff && b[1] === 0xd8;
export async function isPlaceholder(b: Buffer): Promise<boolean> { return b.equals(await placeholderPicture()); }

export async function cleanup(): Promise<void> {
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
  if (factIds.length) {
    await db.update(factsTable).set({ isActive: false }).where(inArray(factsTable.id, factIds));
    const gags = db.select({ id: factGagsTable.id }).from(factGagsTable).where(inArray(factGagsTable.factId, factIds));
    await db.delete(factGagExamplesTable).where(inArray(factGagExamplesTable.gagId, gags));
    await db.delete(factGagDescriptionsTable).where(inArray(factGagDescriptionsTable.gagId, gags));
    await db.delete(factGagsTable).where(inArray(factGagsTable.factId, factIds));
    await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.factId, factIds));
    await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  }
}

