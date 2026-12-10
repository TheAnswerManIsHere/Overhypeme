/**
 * @purpose The Fact of the Day email's picture (Issue #1817; plan docs/plans/PLAN_FOTD_PICTURE.md, Testing Plan): at queue time each recipient's newest public, live, unrestricted picture of themselves for the fact (Q3: 1), never a friend's, a pet's, a removed or a restricted one; at serving time, with no session, that picture while it is still public, else the example with the cut-out, else the placeholder — refused slugs answered exactly as an unknown one, withdrawals seen on the next request, a cut-out that cannot be drawn shown as the placeholder; public for at most five minutes and embeddable; and the email's HTML carrying the address while its plain text, buttons and footer stay as they were.
 * @subsystem public-site
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import request from "supertest";
import sharp from "sharp";

import { db } from "@workspace/db";
import { asyncJobsTable, contentRestrictionsTable, exampleFaceMasksTable, factGagDescriptionsTable, factGagExamplesTable, factGagsTable, factsTable, imagePromptAttemptsTable, userAiImagesTable, usersTable } from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, EMPTY_VISUAL_STRATEGY_OVERRIDE } from "@workspace/api-zod";
import { eq, inArray, like, sql } from "drizzle-orm";

import { buildTestApp } from "./helpers/buildTestApp.js";
import { withCast } from "./helpers/gagCast.js";
import { giveExampleSet } from "./helpers/gagExampleSets.js";

// The storage double, for this suite only (read at call time; restored after).
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "fotd-picture-"));
const ENV = { STORAGE_BACKEND: "local-double", STORAGE_DOUBLE_DIR: ROOT, PRIVATE_OBJECT_DIR: "/test-bucket/private", PUBLIC_OBJECT_SEARCH_PATHS: "/test-bucket/public" };
const saved: Record<string, string | undefined> = {};

const { ObjectStorageService } = await import("../lib/objectStorage.js");
const { default: pictureRouter } = await import("../routes/factOfTheDayPicture.js");
const { publicOwnPictureSlugs, factOfTheDayPictureUrl, forgetDrawnCutouts, placeholderPicture, EMAIL_PICTURE_MAX_WIDTH } = await import("../lib/factOfTheDayPicture.js");
const { buildFactOfTheDayEmail, queueFactOfTheDay } = await import("../jobs/factOfTheDay.js");

const PREFIX = "t-fotdpic-";
const factIds: number[] = [];
const storage = () => new ObjectStorageService();

async function png(w: number, h: number, colour: string): Promise<Buffer> {
  return sharp({ create: { width: w, height: h, channels: 3, background: colour } }).png().toBuffer();
}
async function stored(bytes: Buffer): Promise<string> {
  return storage().uploadObjectBuffer({ subPath: `fotd-test/${randomUUID()}`, buffer: bytes, contentType: "image/png" });
}

async function member(): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id, email: `${id}@test.local`, displayName: "Raena", pronouns: "she/her", emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01" });
  return id;
}

/** A live fact with one approved gag; `exampleBytes` gives its male example a stored picture, `placement` its cut-out. */
async function fact(opts: { example?: boolean; placement?: boolean; exampleBytes?: Buffer } = {}): Promise<{ factId: number; exampleId: number | null }> {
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

type Subject = { kind: "me" | "pet" | "someone"; name: string; pronouns: string | null } | null;
const ME: Subject = { kind: "me", name: "Raena", pronouns: "she/her" };
const FRIEND: Subject = { kind: "someone", name: "Sam", pronouns: "he/him" };
const PET: Subject = { kind: "pet", name: "Rex", pronouns: null };

/** A finished Overhype with a stored picture; returns its slug and image id. */
async function overhype(userId: string, factId: number, subject: Subject, opts: { isPublic?: boolean; extra?: object; bytes?: Buffer } = {}): Promise<{ slug: string; imageId: number }> {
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

const app = () => buildTestApp({ kind: "unauthenticated" }, pictureRouter);
async function fetchPicture(factId: number, slug?: string) {
  return request(app()).get(`/api/facts/${factId}/email-picture${slug ? `?overhype=${slug}` : ""}`).buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on("data", (c: Buffer) => chunks.push(c));
    res.on("end", () => cb(null, Buffer.concat(chunks)));
  });
}
const isJpeg = (b: Buffer) => b[0] === 0xff && b[1] === 0xd8;
async function isPlaceholder(b: Buffer): Promise<boolean> { return b.equals(await placeholderPicture()); }

async function cleanup(): Promise<void> {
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

describe("the Fact of the Day picture (Issue #1817)", () => {
  before(async () => {
    for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; }
    await cleanup();
  });
  after(async () => {
    await cleanup();
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(ROOT, { recursive: true, force: true });
  });

  describe("queue time: whose own picture", () => {
    it("takes the newest public picture of the member, past a newer private one (Q3: 1)", async () => {
      const u = await member();
      const { factId } = await fact();
      const older = await overhype(u, factId, ME);
      await overhype(u, factId, ME, { isPublic: false });
      const got = await db.transaction((tx) => publicOwnPictureSlugs(tx, factId, [u]));
      assert.equal(got.get(u), older.slug);
    });

    it("takes the newest of two public pictures", async () => {
      const u = await member();
      const { factId } = await fact();
      await overhype(u, factId, ME);
      const newer = await overhype(u, factId, ME);
      const got = await db.transaction((tx) => publicOwnPictureSlugs(tx, factId, [u]));
      assert.equal(got.get(u), newer.slug);
    });

    it("never takes a friend's, a pet's, a private, a removed, a restricted or another fact's picture", async () => {
      const u = await member();
      const { factId } = await fact();
      const other = await fact();
      await overhype(u, factId, FRIEND);
      await overhype(u, factId, PET);
      await overhype(u, factId, ME, { isPublic: false });
      await overhype(u, factId, ME, { extra: { deletedAt: new Date(), purgeAfter: new Date(Date.now() + 86_400_000) } });
      const r = await overhype(u, factId, ME);
      await db.insert(contentRestrictionsTable).values({ targetKind: "overhype", targetKey: String(r.imageId), cause: "member_threshold" } as never);
      await overhype(u, other.factId, ME);
      const got = await db.transaction((tx) => publicOwnPictureSlugs(tx, factId, [u]));
      assert.equal(got.has(u), false);
    });

    it("reads each recipient's own, in one batch", async () => {
      const [a, b, c] = [await member(), await member(), await member()];
      const { factId } = await fact();
      const pa = await overhype(a, factId, ME);
      const pb = await overhype(b, factId, ME);
      const got = await db.transaction((tx) => publicOwnPictureSlugs(tx, factId, [a, b, c]));
      assert.deepEqual([got.get(a), got.get(b), got.has(c)], [pa.slug, pb.slug, false]);
    });
  });

  describe("serving time, with no session", () => {
    it("serves the member's own public picture, publicly for at most five minutes, embeddable and unindexed", async () => {
      const u = await member();
      const { factId } = await fact();
      const bytes = await png(600, 900, "#11aa22");
      const o = await overhype(u, factId, ME, { bytes });
      const res = await fetchPicture(factId, o.slug);
      assert.equal(res.status, 200);
      assert.ok((res.body as Buffer).equals(bytes), "the Overhype's own bytes");
      const maxAge = Number(/max-age=(\d+)/.exec(String(res.headers["cache-control"]))?.[1]);
      assert.ok(/^public/.test(String(res.headers["cache-control"])) && maxAge <= 300, String(res.headers["cache-control"]));
      assert.ok(Number(/s-maxage=(\d+)/.exec(String(res.headers["cache-control"]))?.[1]) <= 300);
      assert.equal(res.headers["cross-origin-resource-policy"], "cross-origin");
      assert.equal(res.headers["access-control-allow-origin"], "*");
      assert.match(String(res.headers["x-robots-tag"]), /noindex/);
    });

    it("serves the example with the cut-out drawn on, whole, as JPEG, when the member has no picture", async () => {
      forgetDrawnCutouts();
      const { factId } = await fact({ exampleBytes: await png(1600, 2400, "#3366aa") });
      const res = await fetchPicture(factId);
      assert.equal(res.status, 200);
      assert.equal(res.headers["content-type"], "image/jpeg");
      const body = res.body as Buffer;
      assert.ok(isJpeg(body));
      const meta = await sharp(body).metadata();
      assert.equal(meta.width, EMAIL_PICTURE_MAX_WIDTH, "capped to the email's width");
      assert.equal(meta.height, 1800, "at the picture's own proportions");
      // The hole is dark where TEST_PLACEMENT put the oval (x 0.4–0.6, y 0.2–0.5): its centre.
      const { data } = await sharp(body).extract({ left: 600, top: 630, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
      assert.ok(data[0]! < 60 && data[1]! < 60 && data[2]! < 60, `the hole is dark (${[...data]})`);
      assert.equal(res.headers["cross-origin-resource-policy"], "cross-origin");
    });

    it("answers a private, a friend's, another fact's and an unknown slug exactly as no slug at all", async () => {
      const u = await member();
      const { factId } = await fact();
      const other = await fact();
      const priv = await overhype(u, factId, ME, { isPublic: false });
      const friend = await overhype(u, factId, FRIEND);
      const elsewhere = await overhype(u, other.factId, ME);
      const none = await fetchPicture(factId);
      for (const slug of [priv.slug, friend.slug, elsewhere.slug, "nosuchslug12"]) {
        const res = await fetchPicture(factId, slug);
        assert.equal(res.status, 200, slug);
        assert.ok((res.body as Buffer).equals(none.body as Buffer), `${slug} answers as no slug`);
        assert.equal(res.headers["content-type"], none.headers["content-type"]);
        assert.equal(res.headers["cache-control"], none.headers["cache-control"]);
      }
    });

    it("serves the placeholder for an example with no placement, a fact with no example, and a fact that is not public", async () => {
      const unplaced = await fact({ placement: false });
      const bare = await fact({ example: false });
      const hidden = await fact();
      await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, hidden.factId));
      for (const id of [unplaced.factId, bare.factId, hidden.factId, 2_000_000_000]) {
        const res = await fetchPicture(id);
        assert.equal(res.status, 200, String(id));
        assert.equal(res.headers["content-type"], "image/png");
        assert.ok(await isPlaceholder(res.body as Buffer), `fact ${id} gets the placeholder`);
        assert.equal(res.headers["cross-origin-resource-policy"], "cross-origin");
      }
    });

    it("sees a withdrawal on the next request: a picture made private, a placement cleared", async () => {
      forgetDrawnCutouts();
      const u = await member();
      const { factId, exampleId } = await fact();
      const o = await overhype(u, factId, ME);
      assert.equal((await fetchPicture(factId, o.slug)).headers["content-type"], "image/png", "their own picture first");
      await db.update(userAiImagesTable).set({ isPublic: false }).where(eq(userAiImagesTable.id, o.imageId));
      assert.equal((await fetchPicture(factId, o.slug)).headers["content-type"], "image/jpeg", "then the cut-out");
      await db.delete(exampleFaceMasksTable).where(eq(exampleFaceMasksTable.attemptId, exampleId!));
      assert.ok(await isPlaceholder((await fetchPicture(factId, o.slug)).body as Buffer), "then the placeholder");
    });

    it("serves the placeholder when the cut-out cannot be drawn", async () => {
      forgetDrawnCutouts();
      const { factId } = await fact({ exampleBytes: Buffer.from("not a picture") });
      const res = await fetchPicture(factId);
      assert.equal(res.status, 200);
      assert.ok(await isPlaceholder(res.body as Buffer));
    });

    it("refuses a malformed fact id without an image", async () => {
      const res = await request(app()).get("/api/facts/abc/email-picture");
      assert.equal(res.status, 400);
      assert.equal(res.headers["cache-control"], "no-store");
    });
  });

  describe("the email", () => {
    const LINKS = { preferencesUrl: "https://overhype.me/profile#email", unsubscribeUrl: "https://overhype.me/unsubscribe#t=T&topic=fact_of_the_day" };

    it("puts the picture above the fact, linked to the fact's page; the plain text is as it was", () => {
      const url = factOfTheDayPictureUrl("https://overhype.me/", 7, "abc123");
      assert.equal(url, "https://overhype.me/api/facts/7/email-picture?overhype=abc123");
      const withPicture = buildFactOfTheDayEmail("Raena wins.", 7, LINKS, url);
      const other = buildFactOfTheDayEmail("Raena wins.", 7, LINKS, factOfTheDayPictureUrl("https://overhype.me", 7, null));
      assert.ok(withPicture.html.includes(`<img src="${url}"`));
      assert.ok(withPicture.html.indexOf(url) < withPicture.html.indexOf("Raena wins."), "the picture comes before the fact");
      assert.match(withPicture.html, /<a href="[^"]*\/facts\/7" target="_blank"[^>]*><img src=/);
      assert.equal(withPicture.text, other.text, "the plain text does not depend on the picture");
      assert.ok(!withPicture.text.includes("email-picture"), "the plain text carries no picture");
    });

    it("queues each recipient's own address: the slug for a member with a public picture, none for the rest", async () => {
      const [a, b] = [await member(), await member()];
      const { factId } = await fact();
      const pa = await overhype(a, factId, ME);
      const [row] = await db.select({ id: factsTable.id, text: factsTable.text }).from(factsTable).where(eq(factsTable.id, factId));
      const recipients = (await db.select({ id: usersTable.id, email: usersTable.email, displayName: usersTable.displayName, pronouns: usersTable.pronouns }).from(usersTable).where(inArray(usersTable.id, [a, b]))) as never;
      const emails = (recipients as Array<{ id: string; email: string }>).map((r) => r.email);
      const emailOf = (id: string) => (recipients as Array<{ id: string; email: string }>).find((r) => r.id === id)!.email;
      await db.transaction(async (tx) => {
        await queueFactOfTheDay(tx, { id: row!.id, text: row!.text }, recipients, { insertUnderTestKey: true });
        const queued = await tx.select({ payload: asyncJobsTable.payload }).from(asyncJobsTable)
          .where(sql`${asyncJobsTable.queue} = 'email' AND ${asyncJobsTable.payload}->>'kind' = 'fact_of_the_day' AND ${asyncJobsTable.payload}->>'to' IN (${sql.join(emails.map((e) => sql`${e}`), sql`, `)})`);
        const htmlOf = (id: string) => String((queued.find((q) => (q.payload as { to?: string }).to === emailOf(id))?.payload as { html?: string } | undefined)?.html ?? "");
        assert.ok(htmlOf(a).includes(`/api/facts/${factId}/email-picture?overhype=${pa.slug}`), "a's own picture");
        assert.ok(htmlOf(b).includes(`/api/facts/${factId}/email-picture"`), "b's: the fact's");
        throw Object.assign(new Error("rollback"), { rollback: true });
      }).catch((e: { rollback?: boolean }) => { if (!e.rollback) throw e; });
    });
  });
});
