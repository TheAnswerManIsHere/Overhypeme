/**
 * Launch Phase 17, plan 3, increment 2 — members-only looks
 * (docs/plans/PLAN_PHASE17_LOOKS_MAXIT.md, L1-L4, L7, Testing Plan "Looks";
 * Q80: 3), against the real command with the photo check and the engine copy
 * stood in:
 *
 *   - every (member kind × look kind × lot the spend draws) combination admits
 *     or refuses per L1: a free Hy opens every look; a bought, admin-granted or
 *     redo Hy (paid and unpaid) does not, without `styled_looks`;
 *   - two styled requests on one free and one bought Hy start one drawing and
 *     keep the bought Hy;
 *   - a replayed admitted request is answered, not refused;
 *   - a refusal the early check can see makes no AI call and spends nothing;
 *   - the options answer and the command agree for every combination;
 *   - migration 0237 writes the flags the code catalogue carries, and a re-run
 *     changes nothing;
 *   - the samples check (L7) finds a look with no sample, a private sample and
 *     an unreadable one, and passes a public picture.
 */
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import sharp from "sharp";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";

import { db, pool, usersTable, creditLedgerTable, factsTable } from "@workspace/db";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { imagePromptAttemptsTable, asyncJobsTable, lookStylesTable } from "@workspace/db/schema";
import { EMPTY_VISUAL_STRATEGY_OVERRIDE, buildPlaceholderFactEnrichment } from "@workspace/api-zod";

import { requestMemberPicture, MemberPictureError, type MemberPictureCommand } from "../lib/memberPictures/command.js";
import { STYLED_LOOK_REFUSED_MESSAGE } from "../lib/memberPictures/looks.js";
import { applyAdminAdjustment, creditBalance } from "../lib/credits/ledger.js";
import { __setTier3ForTest } from "../lib/sourceImageAnalysis/index.js";
import { __setReferenceFalUploadForTest } from "../lib/defaultReferenceResolver.js";
import { __setLookSampleStorageForTest, checkLookSamples } from "../lib/lookSamples.js";
import { IMAGE_STYLES } from "../config/imageStyles.js";
import { photoBackgrounds } from "./helpers/photoBackground.js";
import { withCast } from "./helpers/gagCast.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import memberPicturesRouter from "../routes/memberPictures.js";

const RUN = randomUUID().slice(0, 8);
const LOCKED_LOOK = `t-mol-${RUN}-locked`;
const OPEN_LOOK = `t-mol-${RUN}-open`;
const userIds: string[] = [];
const factIds: number[] = [];
const photos = photoBackgrounds();

const PERSON = {
  subjectKind: "human_face", confidence: "high", hasUsableHumanFace: true, hasUsableSubject: true,
  subjectCount: 1, warnings: [], suggestedRenderMode: "human_identity_i2i", plainlyChild: false,
} as const;
let photoChecks = 0;

type Lot = "free" | "pack" | "admin" | "redo_paid" | "redo_unpaid";
type Tier = "registered" | "legendary";

/** A verified member whose oldest open lot is `lot` (the free Hy spent first when it is not), plus `extra` admin Hy. */
async function member(lot: Lot, tier: Tier = "registered", extra = 0): Promise<string> {
  const id = `t-mol-${RUN}-${userIds.length}`;
  userIds.push(id);
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, isAdmin: false, membershipTier: tier,
    displayName: "Jordan Tester", pronouns: "she/her", emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(),
  });
  if (lot !== "free") {
    // The trigger granted the free Hy; an admin debit draws it, so the next lot is the one under test.
    await applyAdminAdjustment({ userId: id, credits: -1, note: "test: spend the free Hy", requestId: `t-${id}-debit`, admin: { id: "t-admin", label: "test" } });
    const ref = `t-${id}-${lot}`;
    if (lot === "pack") await db.insert(creditLedgerTable).values({ userId: id, kind: "pack_grant", credits: 1, ref: `pi_${ref}` });
    if (lot === "admin") await db.insert(creditLedgerTable).values({ userId: id, kind: "admin_grant", credits: 1, ref, note: "test", actorLabel: "test" });
    if (lot === "redo_paid" || lot === "redo_unpaid") {
      await db.insert(creditLedgerTable).values({
        userId: id, kind: "redo_grant", credits: 1, ref: `redo:${ref}`,
        redoImageId: 1, redoRequestId: `r-${randomUUID().slice(0, 8)}`, lotPaid: lot === "redo_paid",
      });
    }
  }
  for (let i = 0; i < extra; i++) {
    await db.insert(creditLedgerTable).values({ userId: id, kind: "admin_grant", credits: 1, ref: `t-${id}-x${i}`, note: "test", actorLabel: "test" });
  }
  return id;
}

async function liveFact(): Promise<number> {
  const f = await insertLiveFact(
    { text: `{NAME} out-paints a sunset ${RUN} ${randomUUID().slice(0, 6)}`, enrichment: buildPlaceholderFactEnrichment() },
    withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} paints a sunset that blushes." }),
  );
  factIds.push(f.id);
  return f.id;
}

async function command(userId: string, factId: number, extra: Partial<MemberPictureCommand> = {}): Promise<MemberPictureCommand> {
  return {
    userId, requestId: `req-${randomUUID()}`, factId, gagId: null,
    uploadKey: extra.uploadKey ?? (await photos.seed(userId)), lookStyleId: LOCKED_LOOK,
    subject: { kind: "me" }, aspectRatio: "portrait", ...extra,
  };
}

const refusedForLook = (e: unknown) => e instanceof MemberPictureError && e.code === "look_members_only" && e.status === 403
  && e.message === STYLED_LOOK_REFUSED_MESSAGE;

// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("members-only looks", () => {
  before(async () => {
    photos.setUp();
    process.env["FAL_AI_API_KEY"] ??= "test-fal-key";
    await db.insert(lookStylesTable).values([
      { id: LOCKED_LOOK, label: "Test locked look", promptSuffix: "Rendered as a mosaic.", promptSuffixReference: "Remade as a mosaic.", sortOrder: 9101 },
      { id: OPEN_LOOK, label: "Test open look", promptSuffix: "Rendered as a fresco.", promptSuffixReference: "Remade as a fresco.", sortOrder: 9102, membersOnly: false },
    ]);
  });

  beforeEach(() => {
    photoChecks = 0;
    __setTier3ForTest(async () => { photoChecks++; return { ...PERSON } as never; });
    __setReferenceFalUploadForTest(async () => "https://example.test/member-reference.jpg");
  });
  afterEach(() => {
    __setTier3ForTest(null);
    __setReferenceFalUploadForTest(null);
  });

  after(async () => {
    if (factIds.length) {
      const attempts = await db.select({ id: imagePromptAttemptsTable.id }).from(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.factId, factIds));
      if (attempts.length) {
        await db.delete(asyncJobsTable).where(inArray(asyncJobsTable.dedupeKey, attempts.flatMap((a) => [`image_prompt:attempt:${a.id}`, `image_generation:attempt:${a.id}`])));
      }
    }
    if (userIds.length) await db.delete(usersTable).where(inArray(usersTable.id, userIds));
    if (factIds.length) {
      await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.factId, factIds));
      await db.update(factsTable).set({ isActive: false }).where(inArray(factsTable.id, factIds));
    }
    await db.delete(lookStylesTable).where(inArray(lookStylesTable.id, [LOCKED_LOOK, OPEN_LOOK]));
    await photos.tearDown();
  });

  describe("Phase 17 plan 3, L1-L3: a members-only look is admitted with Legendary, or on the free Hy", () => {
    const lots: Lot[] = ["free", "pack", "admin", "redo_paid", "redo_unpaid"];
    for (const tier of ["registered", "legendary"] as const) {
      for (const lot of lots) {
        for (const look of ["locked", "open", "photoreal"] as const) {
          const admitted = tier === "legendary" || lot === "free" || look !== "locked";
          it(`${tier}, ${lot} Hy, ${look} look: ${admitted ? "admitted" : "refused"}`, async () => {
            const userId = await member(lot, tier);
            const factId = await liveFact();
            const cmd = await command(userId, factId, {
              lookStyleId: look === "locked" ? LOCKED_LOOK : look === "open" ? OPEN_LOOK : null,
              // As the route resolves it: Legendary holds `styled_looks`.
              mayUseStyledLooks: tier === "legendary",
            });
            const before = await creditBalance(userId);
            if (admitted) {
              const handle = await requestMemberPicture(cmd);
              assert.equal(handle.created, true);
              assert.equal(await creditBalance(userId), before - 1, "one Hy spent");
            } else {
              await assert.rejects(requestMemberPicture(cmd), refusedForLook);
              assert.equal(await creditBalance(userId), before, "nothing spent");
              assert.equal(photoChecks, 0, "refused before the photo check: no AI call");
            }
          });
        }
      }
    }

    it("a command with no entitlement given is refused on a bought Hy: the check fails closed", async () => {
      const userId = await member("pack");
      const factId = await liveFact();
      const cmd = await command(userId, factId);
      delete cmd.mayUseStyledLooks;
      await assert.rejects(requestMemberPicture(cmd), refusedForLook);
    });

    it("two styled requests on one free and one bought Hy start one drawing and keep the bought Hy (L1, decided at the spend)", async () => {
      const userId = await member("free", "registered", 1);
      const factId = await liveFact();
      const key = await photos.seed(userId);
      const results = await Promise.allSettled([
        requestMemberPicture(await command(userId, factId, { uploadKey: key })),
        requestMemberPicture(await command(userId, factId, { uploadKey: key })),
      ]);
      const made = results.filter((r) => r.status === "fulfilled");
      const refused = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
      assert.equal(made.length, 1, JSON.stringify(results.map((r) => (r.status === "rejected" ? String(r.reason) : "ok"))));
      assert.equal(refused.length, 1);
      assert.ok(refusedForLook(refused[0]!.reason), String(refused[0]!.reason));
      assert.equal(await creditBalance(userId), 1, "the bought Hy is kept");
      const attempts = await db.select({ id: imagePromptAttemptsTable.id }).from(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.userId, userId));
      assert.equal(attempts.length, 1, "the refused one left no attempt behind");
    });

    it("a retry of the free styled picture, after its Hy is spent, returns that picture rather than refusing (L2, replay first)", async () => {
      const userId = await member("free", "registered", 1);
      const factId = await liveFact();
      const cmd = await command(userId, factId);
      const first = await requestMemberPicture(cmd);
      const checks = photoChecks;
      const again = await requestMemberPicture(cmd);
      assert.equal(again.created, false);
      assert.equal(again.attemptId, first.attemptId);
      assert.equal(photoChecks, checks, "the replay made no AI call");
      // A new styled command now meets the bought Hy and is refused.
      await assert.rejects(requestMemberPicture(await command(userId, factId)), refusedForLook);
      assert.equal(await creditBalance(userId), 1);
    });
  });

  describe("Phase 17 plan 3, L4: the options answer agrees with the command", () => {
    const app = (userId: string) => buildTestApp({ kind: "authenticated", userId }, memberPicturesRouter);

    for (const [tier, lot] of [["registered", "free"], ["registered", "pack"], ["registered", "admin"], ["legendary", "pack"], ["legendary", "free"]] as const) {
      it(`${tier} on a ${lot} Hy: the locked list says exactly what the command refuses`, async () => {
        const userId = await member(lot, tier);
        const factId = await liveFact();
        const res = await request(app(userId)).get(`/api/facts/${factId}/picture-options`);
        assert.equal(res.status, 200, JSON.stringify(res.body));
        const locked: string[] = res.body.looks.locked;
        const refuses = tier === "registered" && lot !== "free";
        assert.equal(locked.includes(LOCKED_LOOK), refuses, "the members-only look");
        assert.equal(locked.includes(OPEN_LOOK), false, "an open look is never locked");
        assert.equal(res.body.looks.freePictureOpensLooks, tier === "registered" && lot === "free", "the free-picture line");

        // The command, through the route, which resolves `styled_looks` itself.
        const post = await request(app(userId)).post(`/api/facts/${factId}/member-pictures`).send({
          requestId: `req${randomUUID().replace(/-/g, "")}`.slice(0, 40), uploadKey: await photos.seed(userId),
          lookStyleId: LOCKED_LOOK, subject: { kind: "me" }, aspectRatio: "portrait",
        });
        if (refuses) {
          assert.equal(post.status, 403, JSON.stringify(post.body));
          assert.equal(post.body.error, "look_members_only");
          assert.equal(post.body.memberMessage, STYLED_LOOK_REFUSED_MESSAGE, "the member reads why, in words");
        } else {
          assert.equal(post.status, 202, JSON.stringify(post.body));
        }
      });
    }
  });

  describe("Phase 17 plan 3: migration 0237 and the code catalogue agree", () => {
    it("photoreal is open and the five looks are members-only, in code and after the migration; a re-run changes nothing", async () => {
      assert.deepEqual(
        IMAGE_STYLES.map((s) => [s.id, s.membersOnly]),
        [["none", false], ["anime", true], ["3d-cartoon", true], ["caricature", true], ["retro-photo", true], ["oil-painting", true]],
      );
      const sqlOf = (file: string) => readFileSync(new URL(`../../../../lib/db/migrations/${file}`, import.meta.url), "utf8").split("--> statement-breakpoint").join("\n");
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        // The catalogue as 0188 writes it, then a row set the wrong way each side, as a hand edit would leave it.
        await client.query(sqlOf("0188_look_catalogue_short_list.sql"));
        await client.query(`UPDATE look_styles SET members_only = (id = 'none') WHERE id IN ('none', 'anime')`);
        await client.query(sqlOf("0237_members_only_looks.sql"));
        const read = async () => Object.fromEntries((await client.query<{ id: string; members_only: boolean }>(
          `SELECT id, members_only FROM look_styles WHERE id = ANY($1)`, [IMAGE_STYLES.map((s) => s.id)],
        )).rows.map((r) => [r.id, r.members_only]));
        const expected = Object.fromEntries(IMAGE_STYLES.map((s) => [s.id, s.membersOnly]));
        assert.deepEqual(await read(), expected);
        await client.query(sqlOf("0237_members_only_looks.sql"));
        assert.deepEqual(await read(), expected, "a re-run changes nothing");
        const [label] = (await client.query(`SELECT key FROM feature_flags WHERE key = 'styled_looks'`)).rows;
        assert.ok(label, "the Features page has a label for the new feature");
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
    });
  });

  describe("Phase 17 plan 3, L7: the samples check", () => {
    let png: Buffer;
    const files = new Map<string, { bytes: Buffer; isPublic: boolean }>();
    before(async () => {
      png = await sharp({ create: { width: 600, height: 600, channels: 3, background: "#a33" } }).png().toBuffer();
      __setLookSampleStorageForTest({
        async read(path) { const f = files.get(path); if (!f) throw new Error("no such object"); return f.bytes; },
        async isPublic(path) { return files.get(path)?.isPublic ?? false; },
        store: { async uploadObjectBuffer() { throw new Error("the check writes nothing"); } },
      });
    });
    after(() => __setLookSampleStorageForTest(null));

    it("names a members-only look with no sample, a private one, a non-picture and an unreadable one, and passes a public picture", async () => {
      const mine = async () => (await checkLookSamples()).find((l) => l.lookStyleId === LOCKED_LOOK)!;
      const set = (p: string | null) => db.update(lookStylesTable).set({ previewImagePath: p }).where(eq(lookStylesTable.id, LOCKED_LOOK));
      try {
        await set(null);
        assert.deepEqual([(await mine()).loads, (await mine()).problem], [false, "no sample is set"]);
        files.set("/objects/look-samples/a.png", { bytes: png, isPublic: false });
        await set("/objects/look-samples/a.png");
        assert.equal((await mine()).loads, false);
        assert.match((await mine()).problem ?? "", /not public/);
        files.set("/objects/look-samples/b.png", { bytes: Buffer.from("not a picture"), isPublic: true });
        await set("/objects/look-samples/b.png");
        assert.match((await mine()).problem ?? "", /not a picture/);
        await set("/objects/look-samples/missing.png");
        assert.match((await mine()).problem ?? "", /could not be read/);
        files.set("/objects/look-samples/c.png", { bytes: png, isPublic: true });
        await set("/objects/look-samples/c.png");
        assert.deepEqual([(await mine()).loads, (await mine()).problem], [true, null]);
        assert.equal((await checkLookSamples()).some((l) => l.lookStyleId === OPEN_LOOK), false, "an open look needs no sample to pass");
      } finally {
        await set(null);
      }
    });
  });
});
