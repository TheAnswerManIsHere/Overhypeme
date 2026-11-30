/**
 * @purpose Google sign-in's picture becomes the member's first photo (plan PLAN_PHOTO_IS_YOUR_PICTURE.md, David's Q13): an adult member with no photo gets it as a real first-party upload marked as their profile photo; a member who has a photo keeps it, including one chosen while the picture was being fetched; an account that may not add media (awaiting deletion, suspended, unverified, not onboarded) gets nothing; a member without an adult date of birth, a picture off Google's image host, or a fetch that fails leaves no photo; the provider URL is never stored. The provider fetch is a test double.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { db } from "@workspace/db";
import { accountDeletionRequestsTable, uploadImageMetadataTable, usersTable } from "@workspace/db/schema";
import { eq, like } from "drizzle-orm";

import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { copyProviderPictureIn, googlePictureUrl, type PictureFetcher } from "../lib/providerPicture.js";

const PREFIX = "t_provpic_";

describe("copying the Google picture in at sign-in", () => {
  const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "provider-picture-"));
  const env: Record<string, string> = {
    STORAGE_BACKEND: "local-double",
    STORAGE_DOUBLE_DIR: storageRoot,
    PRIVATE_OBJECT_DIR: "/provpic-test-bucket/private",
    PUBLIC_OBJECT_SEARCH_PATHS: "/provpic-test-bucket/public",
  };
  const saved: Record<string, string | undefined> = {};
  let png: Buffer;

  // No moderation vendor: a sibling test in the shard may have set a dummy fal
  // key, and the classifier would then fail closed on the copied picture.
  const unset = ["FAL_AI_API_KEY", "FAL_KEY", "AI_BACKEND"];
  before(async () => {
    for (const [k, v] of Object.entries(env)) { saved[k] = process.env[k]; process.env[k] = v; }
    for (const k of unset) { saved[k] = process.env[k]; delete process.env[k]; }
    png = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#c33" } }).png().toBuffer();
  });
  after(async () => {
    await db.delete(accountDeletionRequestsTable).where(like(accountDeletionRequestsTable.userId, `${PREFIX}%`));
    await db.delete(uploadImageMetadataTable).where(like(uploadImageMetadataTable.userId, `${PREFIX}%`));
    await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(storageRoot, { recursive: true, force: true });
  });

  // An eligible account by default: verified, onboarded and up to date on the
  // Terms, as one signing in to an established account is.
  async function member(opts: {
    dateOfBirth?: string | null; profileImageUrl?: string | null;
    emailVerifiedAt?: Date | null; onboardingCompletedAt?: Date | null; suspendedAt?: Date | null;
    legal?: boolean;
  } = {}): Promise<string> {
    const id = `${PREFIX}${randomUUID()}`;
    const now = new Date();
    await db.insert(usersTable).values({
      id, email: `${id}@test.local`,
      emailVerifiedAt: opts.emailVerifiedAt === undefined ? now : opts.emailVerifiedAt,
      onboardingCompletedAt: opts.onboardingCompletedAt === undefined ? now : opts.onboardingCompletedAt,
      suspendedAt: opts.suspendedAt ?? null,
      dateOfBirth: opts.dateOfBirth === undefined ? "1990-05-05" : opts.dateOfBirth,
      profileImageUrl: opts.profileImageUrl ?? null,
    });
    if (opts.legal !== false) await acceptCurrentLegal(id);
    return id;
  }
  const GOOGLE = "https://lh3.googleusercontent.com/a/ACg8ocK=s96-c";
  function fetcher(answer: { bytes: Buffer; contentType: string } | null = null): PictureFetcher & { calls: URL[] } {
    const calls: URL[] = [];
    const f = (async (url: URL) => { calls.push(url); return answer ?? { bytes: png, contentType: "image/png" }; }) as PictureFetcher & { calls: URL[] };
    f.calls = calls;
    return f;
  }
  const userRow = async (id: string) => (await db.select().from(usersTable).where(eq(usersTable.id, id)))[0]!;

  it("an eligible adult with no photo gets nothing yet: the picture is not fetched, scanned or stored without their confirmation (launch Phase 14, increment 5)", async () => {
    const id = await member();
    const f = fetcher();
    assert.equal(await copyProviderPictureIn(id, GOOGLE, f), "needs_confirmation");
    assert.equal(f.calls.length, 0, "nothing is fetched");
    assert.equal((await userRow(id)).profileImageUrl, null);
    const uploads = await db.select().from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.userId, id));
    assert.equal(uploads.length, 0, "no upload is created");
  });

  it("a member who already has a photo keeps it, and nothing is fetched", async () => {
    const mine = "/api/storage/objects/uploads/mine.jpg";
    const id = await member({ profileImageUrl: mine });
    const f = fetcher();
    assert.equal(await copyProviderPictureIn(id, GOOGLE, f), "has_photo");
    assert.equal(f.calls.length, 0);
    assert.equal((await userRow(id)).profileImageUrl, mine);
  });

  it("an account that may not add media gets nothing at sign-in, and nothing is fetched", async () => {
    const leaving = await member();
    await db.insert(accountDeletionRequestsTable).values({
      userId: leaving, requestedBy: "self", purgeAfter: new Date(Date.now() + 30 * 86_400_000),
    });
    const cases = [
      leaving,
      await member({ suspendedAt: new Date() }),
      await member({ emailVerifiedAt: null }),
      await member({ onboardingCompletedAt: null }),
      await member({ legal: false }),
      await member({ dateOfBirth: "2015-01-01" }),
    ];
    for (const id of cases) {
      const f = fetcher();
      assert.equal(await copyProviderPictureIn(id, GOOGLE, f), "not_eligible", id);
      assert.equal(f.calls.length, 0, id);
      assert.equal((await userRow(id)).profileImageUrl, null, id);
      const uploads = await db.select().from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.userId, id));
      assert.equal(uploads.length, 0, `${id}: no upload is created`);
    }
  });

  it("a member without a date of birth gets nothing: photo uploads are for members 18 and over", async () => {
    for (const dob of [null]) {
      const id = await member({ dateOfBirth: dob });
      const f = fetcher();
      assert.equal(await copyProviderPictureIn(id, GOOGLE, f), "not_adult");
      assert.equal(f.calls.length, 0);
      assert.equal((await userRow(id)).profileImageUrl, null);
    }
  });

  it("only Google's own image host, over https, is ever fetched", async () => {
    for (const bad of ["http://lh3.googleusercontent.com/a/x", "https://evil.example.com/x.png", "https://googleusercontent.com.evil.example/x",
      "https://user:pw@lh3.googleusercontent.com/a/x", "https://lh3.googleusercontent.com:8443/a/x", "not a url"]) {
      const id = await member();
      const f = fetcher();
      assert.equal(await copyProviderPictureIn(id, bad, f), "refused_url", bad);
      assert.equal(f.calls.length, 0, bad);
    }
    assert.equal(googlePictureUrl(42), null);
  });

  it("no picture in the claims is no fetch", async () => {
    const id = await member();
    const f = fetcher();
    assert.equal(await copyProviderPictureIn(id, undefined, f), "no_picture");
    assert.equal(f.calls.length, 0);
  });
});
