/**
 * @purpose The Facts page hero card's picture choice (Issue #1673, prototype; plan PLAN_FACTS_HERO_CARD.md §3 `ci` lane): the member's own finished Overhype of themselves wins over newer ones of a friend or a pet and over more than twenty newer pictures; an older picture with no recorded subject counts only when drawn as a person; with none, no own picture (the example, then the page's placeholder).
 * @subsystem public-site
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";

import { db } from "@workspace/db";
import { factsTable, imagePromptAttemptsTable, userAiImagesTable, usersTable } from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, EMPTY_VISUAL_STRATEGY_OVERRIDE } from "@workspace/api-zod";
import { inArray, like } from "drizzle-orm";

import factsRouter from "../routes/facts.js";
import { heroPictures, ownHeroPictures } from "../lib/heroPictures.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { withCast } from "./helpers/gagCast.js";

const PREFIX = "t-hero-";
const factIds: number[] = [];

async function member(): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, displayName: "Member", pronouns: "they/them",
    emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01",
  });
  return id;
}

async function fact(): Promise<number> {
  const f = await insertLiveFact(
    { text: `{NAME} out-stares a hero ${randomUUID().slice(0, 6)}`, enrichment: buildPlaceholderFactEnrichment() },
    withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} audits the sun." }),
  );
  factIds.push(f.id);
  return f.id;
}

type Subject = { kind: "me" | "pet" | "someone"; name: string; pronouns: string | null } | null;

/** A finished, live Overhype: its attempt and its delivered image. Returns the image's storage path. */
async function overhype(userId: string, factId: number, subject: Subject, renderMode = "human_identity_i2i"): Promise<string> {
  const [a] = await db.insert(imagePromptAttemptsTable).values({
    factId, userId, generationMode: "i2i", subjectRenderMode: renderMode, targetEngine: "test",
    sourceImageAnalysis: {}, identityPolicy: {}, renderControls: {}, factEnrichmentSnapshot: {}, archetypeStrategyVersion: "test",
    memberRequestId: randomUUID(), memberRequestFingerprint: "x", memberSubject: subject,
  } as never).returning({ id: imagePromptAttemptsTable.id });
  const storagePath = `/objects/${randomUUID()}.png`;
  await db.insert(userAiImagesTable).values({ userId, factId, gender: "neutral", storagePath, imageType: "member_picture", attemptId: a!.id, permalinkSlug: randomUUID().slice(0, 12) } as never);
  return storagePath;
}

const urlOf = (storagePath: string) => `/api/memes/ai-user/image?storagePath=${encodeURIComponent(storagePath)}`;
const ME: Subject = { kind: "me", name: "Member", pronouns: "they/them" };
const FRIEND: Subject = { kind: "someone", name: "Sam", pronouns: "he/him" };
const PET: Subject = { kind: "pet", name: "Rex", pronouns: null };

async function cleanup(): Promise<void> {
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
  if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
}

describe("the hero card's picture (Issue #1673)", () => {
  before(cleanup);
  after(cleanup);

  it("an Overhype of the member wins over newer ones of a friend and a pet, and over twenty-one newer pictures", async () => {
    const userId = await member();
    const f = await fact();
    const mine = await overhype(userId, f, ME);
    await overhype(userId, f, FRIEND);
    await overhype(userId, f, PET, "nonhuman_subject_i2i");
    const other = await fact();
    for (let i = 0; i < 21; i++) await overhype(userId, other, FRIEND);
    const got = await ownHeroPictures(userId, [f]);
    assert.equal(got.get(f), urlOf(mine));
  });

  it("the newest of the member's own pictures is the one shown", async () => {
    const userId = await member();
    const f = await fact();
    await overhype(userId, f, ME);
    const newer = await overhype(userId, f, ME);
    assert.equal((await ownHeroPictures(userId, [f])).get(f), urlOf(newer));
  });

  it("an older picture with no recorded subject counts only when it was drawn as a person", async () => {
    const userId = await member();
    const person = await fact();
    const pet = await fact();
    const old = await overhype(userId, person, null, "human_identity_i2i");
    await overhype(userId, pet, null, "nonhuman_subject_i2i");
    const got = await ownHeroPictures(userId, [person, pet]);
    assert.equal(got.get(person), urlOf(old));
    assert.equal(got.has(pet), false);
  });

  it("only friends' pictures, or another member's, leave no own picture", async () => {
    const userId = await member();
    const someoneElse = await member();
    const f = await fact();
    await overhype(userId, f, FRIEND);
    await overhype(someoneElse, f, ME);
    assert.equal((await ownHeroPictures(userId, [f])).has(f), false);
    const [p] = await heroPictures([f], userId);
    assert.notEqual(p!.source, "own");
  });

  it("signed out, the route answers each fact with the example or nothing, never an own picture", async () => {
    const userId = await member();
    const f = await fact();
    await overhype(userId, f, ME);
    const app = buildTestApp({ kind: "unauthenticated" }, factsRouter);
    const res = await request(app).get(`/api/facts/hero-pictures?ids=${f}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.pictures.length, 1);
    assert.equal(res.body.pictures[0].factId, f);
    assert.notEqual(res.body.pictures[0].source, "own");
    const bad = await request(app).get("/api/facts/hero-pictures?ids=abc");
    assert.equal(bad.status, 400);
  });
});
