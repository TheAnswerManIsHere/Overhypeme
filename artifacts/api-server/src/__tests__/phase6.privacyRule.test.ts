/**
 * @purpose Launch Phase 6, increment 1 (plan docs/plans/PLAN_PHASE6_THE_LOOP.md §1, Issue #1423): one privacy rule for Overhypes and AI Images (lib/overhypeVisibility.ts), proven on every surface that can reach someone other than an item's owner. Table-driven: kind × audience × state × viewer, each surface's answer and cache intent derived from the rule's four outcomes. Plus the class detector: a route file that reads Overhypes or AI Images is on this suite's surface list or named owner-only with its reason.
 * @subsystem studio
 */
import { liftRestrictions, placeRestriction } from "../lib/reports/restrictions";
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import express from "express";
import request from "supertest";

import { db } from "@workspace/db";
import {
  accountDeletionRequestsTable, activityFeedTable, factsTable, factGagsTable, imagePromptAttemptsTable, overhypesTable,
  reactionsTable, shareIntentsTable, userAiImagesTable, usersTable,
} from "@workspace/db/schema";
import { eq, inArray, like, sql } from "drizzle-orm";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { EMPTY_VISUAL_STRATEGY_OVERRIDE, buildPlaceholderFactEnrichment } from "@workspace/api-zod";

import overhypesRouter from "../routes/overhypes.js";
import aiImagesRouter from "../routes/aiImages.js";
import reactionsRouter from "../routes/reactions.js";
import ogRouter from "../routes/og.js";
import shareCopyRouter, { __resetShareCopyRateLimitForTests } from "../routes/shareCopy.js";
import shareIntentsRouter from "../routes/shareIntents.js";
import shareRouter, { __resetShareInviteGuardsForTests } from "../routes/share.js";
import storageRouter from "../routes/storage.js";
import handlesRouter from "../routes/handles.js";
import searchRouter from "../routes/search.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { deletionStamp } from "../lib/contentVisibility.js";
import { generatePermalinkSlug } from "../lib/permalinkSlug.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { photoBackgrounds, solidJpeg } from "./helpers/photoBackground.js";
import { withCast } from "./helpers/gagCast.js";

const PREFIX = "t-p6pr-";
const RUN = randomUUID().slice(0, 6);

type Viewer = "anon" | "other" | "owner" | "admin";
const VIEWERS: Viewer[] = ["anon", "other", "owner", "admin"];
/**
 * `restricted`: live, with an unlifted report restriction (launch Phase 9,
 * increment 2); `lifted`: restricted and then lifted, so served again;
 * `restricted_deleted`: owner-deleted while restricted.
 */
type State = "live" | "deleted" | "leaving" | "quarantined" | "restricted" | "lifted" | "restricted_deleted";
type Access = "viewable" | "private" | "removed" | "not_found";

/**
 * The rule, written out independently of the module under test: what a viewer
 * may know of an item in a given audience and state.
 */
function expected(isPublic: boolean, state: State, viewer: Viewer): Access {
  const audience = isPublic || viewer === "owner" || viewer === "admin";
  if (state === "quarantined") return "not_found"; // to every viewer, admins included
  // A report restriction: refused on every surface to every viewer, its owner and admins included.
  if (state === "restricted" || state === "restricted_deleted") return "not_found";
  const live = state === "live" || state === "lifted";
  if (!audience) return live ? "private" : "not_found";
  return live ? "viewable" : "removed";
}

const ids: Record<Viewer, string | null> = { anon: null, other: "", owner: "", admin: "" };
let leaver = "";
let factId = 0;
const factIds: number[] = [];
const photos = photoBackgrounds();

const apps = new Map<Viewer | "leaver", ReturnType<typeof buildTestApp>>();
/** One app per viewer, built once: each caches its user. */
function app(viewer: Viewer | "leaver") {
  let a = apps.get(viewer);
  if (!a) {
    const userId = viewer === "leaver" ? leaver : ids[viewer];
    const auth = userId ? { kind: "authenticated" as const, userId } : { kind: "unauthenticated" as const };
    a = buildTestApp(auth, express.Router().use(overhypesRouter, aiImagesRouter, reactionsRouter, ogRouter, shareCopyRouter, shareIntentsRouter, shareRouter, storageRouter, handlesRouter, searchRouter));
    apps.set(viewer, a);
  }
  return a;
}

/**
 * An invite email for an item's link (increment 2): sent only when the sender
 * may view the item, otherwise refused like a link to no page, which says
 * nothing of whether a private item exists. The captcha is skipped with no
 * secret outside production (lib/captcha), so a signed-out sender is covered.
 */
const INVITE_RECIPIENT = "tp6inv-";
async function invite(a: ReturnType<typeof app>, path: string) {
  __resetShareInviteGuardsForTests();
  return request(a).post("/api/share/invite").send({
    recipientEmail: `${INVITE_RECIPIENT}${randomUUID()}@test.local`,
    shareUrl: `https://whatever.example${path}`,
    captchaToken: "captcha-token",
    formStartedAt: Date.now() - 5000,
  });
}

/** What each Overhype surface answers for each outcome of the rule. */
const OVERHYPE_STATUS = { viewable: 200, private: 404, removed: 410, not_found: 404 } as const;

async function user(name: string, isAdmin = false): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, displayName: name, pronouns: "they/them", isAdmin,
    membershipTier: isAdmin ? "legendary" : "registered", emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(),
  });
  return id;
}

interface Item { slug: string; id: number; filePath?: string; storagePath?: string }

/** The restriction a state names, written as the reports subsystem writes it. */
async function restrictFor(kind: "overhype" | "ai_image", id: number, state: State): Promise<void> {
  if (state !== "restricted" && state !== "lifted" && state !== "restricted_deleted") return;
  const restrictionId = await placeRestriction(db, { kind, key: id, cause: "report" });
  if (state === "lifted") await liftRestrictions(db, { id: restrictionId }, { liftedBy: null, reason: "test" });
}

/** An Overhype whose file sits where a legacy Overhype's does, written with the public ACL legacy Overhypes carried. */
async function overhype(ownerId: string, isPublic: boolean, state: State): Promise<Item> {
  const slug = `p6${randomUUID().replace(/-/g, "").slice(0, 10)}`;
  const storage = new ObjectStorageService();
  const filePath = await storage.uploadObjectBuffer({ subPath: `memes/${slug}.jpg`, buffer: solidJpeg(64, 64), contentType: "image/jpeg" });
  await storage.trySetObjectEntityAclPolicy(filePath, { owner: ownerId, visibility: "public" });
  const [row] = await db.insert(overhypesTable).values({
    factId, createdById: ownerId, templateId: "legacy", renderedFactText: `Owner Name lifts ${RUN}`, imageUrl: `/api/overhypes/${slug}/image`,
    permalinkSlug: slug, isPublic,
    ...(state === "deleted" || state === "restricted_deleted" ? await deletionStamp() : {}),
    ...(state === "quarantined" ? { status: "quarantined" } : {}),
  } as never).returning({ id: overhypesTable.id });
  await restrictFor("overhype", row!.id, state);
  return { slug, id: row!.id, filePath };
}

async function aiImage(ownerId: string, isPublic: boolean, state: State): Promise<Item> {
  const storagePath = await photos.seed(ownerId);
  const [attempt] = await db.insert(imagePromptAttemptsTable).values({
    factId, userId: ownerId, renderJobId: randomUUID(), generatedImageObjectPath: storagePath,
    generationMode: "i2i", subjectRenderMode: "nonhuman_subject_i2i", targetEngine: "nano_banana_2",
    sourceImageAnalysis: {} as never, identityPolicy: {} as never,
    factEnrichmentSnapshot: buildPlaceholderFactEnrichment() as never, archetypeStrategyVersion: "v2",
    renderControls: { aspectRatio: "landscape", promptIdentity: { version: 1, name: "Rex", pronouns: "he/him", source: "pet" } } as never,
  } as never).returning({ id: imagePromptAttemptsTable.id });
  const slug = generatePermalinkSlug();
  const [row] = await db.insert(userAiImagesTable).values({
    userId: ownerId, factId, gender: "neutral", storagePath, imageType: "member_picture", attemptId: attempt!.id,
    permalinkSlug: slug, isPublic, ...(state === "deleted" || state === "restricted_deleted" ? await deletionStamp() : {}),
  }).returning({ id: userAiImagesTable.id });
  await restrictFor("ai_image", row!.id, state);
  return { slug, id: row!.id, storagePath };
}

const noStore = (res: request.Response) => /no-store/.test(String(res.headers["cache-control"])) && res.headers["x-origin-cache-control"] === undefined;
const publicIntent = (res: request.Response) => /^public\b/.test(String(res.headers["x-origin-cache-control"] ?? ""));

/** Which viewer stands for the owner: a leaving item's owner is the leaving account. */
const asViewer = (state: State, v: Viewer): Viewer | "leaver" => (state === "leaving" && v === "owner" ? "leaver" : v);

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("phase6.privacyRule", () => {
before(async () => {
  photos.setUp();
  const f = await insertLiveFact(
    { text: `${PREFIX}{NAME} lifts ${RUN}.`, enrichment: buildPlaceholderFactEnrichment() },
    withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} lifts." }),
  );
  factId = f.id;
  factIds.push(f.id);
  ids.other = await user("Other");
  ids.owner = await user("Owner Name");
  ids.admin = await user("Admin", true);
  leaver = await user("Leaving Owner");
  // requestedAt is written from the clock, as acceptAccountDeletion writes it.
  // Left to the column default (microseconds), it never equals the engine's
  // millisecond read-back, and a maintenance run in the same process would
  // try to advance it forever (Issue #1475).
  await db.insert(accountDeletionRequestsTable).values({ userId: leaver, requestedAt: new Date(), purgeAfter: new Date(Date.now() + 14 * 86_400_000), requestedBy: "self" } as never);
});

after(async () => {
  const people = [ids.other, ids.owner, ids.admin, leaver].filter(Boolean) as string[];
  await db.delete(reactionsTable).where(inArray(reactionsTable.userId, people));
  await db.delete(shareIntentsTable).where(inArray(shareIntentsTable.userId, people));
  await db.execute(sql`DELETE FROM async_jobs WHERE queue = 'email' AND payload->>'to' LIKE ${INVITE_RECIPIENT + "%"}`);
  await db.delete(overhypesTable).where(inArray(overhypesTable.createdById, people));
  await db.delete(userAiImagesTable).where(inArray(userAiImagesTable.userId, people));
  await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.userId, people));
  await db.delete(accountDeletionRequestsTable).where(inArray(accountDeletionRequestsTable.userId, people));
  await db.update(factsTable).set({ isActive: false }).where(inArray(factsTable.id, factIds));
  await db.delete(factGagsTable).where(inArray(factGagsTable.factId, factIds));
  await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  // Status changes tell owners in Activity (Phase 17, increment 6b); their entries go before they do.
  await db.delete(activityFeedTable).where(like(activityFeedTable.userId, `${PREFIX}%`));
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
  await photos.tearDown();
});

/**
 * The item's own page (Phase 17, increment 2): an item hidden while it was publicly available says why, with a
 * 410 and its status code (a restriction on a public live item: under review); anything else not shown answers
 * as not found, a deleted item included, which these rows create with no status record (the plan: nothing
 * hidden before status records existed is back-filled). Private keeps its own answer.
 */
function pageStatus(c: { isPublic: boolean; state: State }, want: string, v?: Viewer): number {
  if (want === "viewable") return 200;
  if (want === "private") return 403;
  // A deleted Overhype with no status record (written straight to the row here) answers as not found to everyone,
  // its owner included: nothing establishes who deleted it (round 1).
  void v;
  return c.isPublic && c.state === "restricted" ? 410 : 404;
}

const CASES: Array<{ isPublic: boolean; state: State }> = [
  { isPublic: true, state: "live" }, { isPublic: false, state: "live" },
  { isPublic: true, state: "deleted" }, { isPublic: false, state: "deleted" },
  { isPublic: true, state: "leaving" }, { isPublic: false, state: "leaving" },
  { isPublic: true, state: "restricted" }, { isPublic: false, state: "restricted" },
  { isPublic: true, state: "lifted" }, { isPublic: false, state: "lifted" },
  { isPublic: true, state: "restricted_deleted" },
];

describe("the privacy rule holds on every Overhype surface", () => {
  for (const c of [...CASES, { isPublic: true, state: "quarantined" as State }, { isPublic: false, state: "quarantined" as State }]) {
    const label = `${c.isPublic ? "public" : "private"} ${c.state} Overhype`;
    it(label, async () => {
      const owner = c.state === "leaving" ? leaver : ids.owner!;
      const m = await overhype(owner, c.isPublic, c.state);
      /** Per byte or card surface, each viewer's status and whether it declared public cache intent. */
      const seen: Record<string, Array<{ v: Viewer; status: number; intent: boolean }>> = { image: [], file: [], card: [] };
      for (const v of VIEWERS) {
        const want = expected(c.isPublic, c.state, v);
        const a = app(asViewer(c.state, v));
        const who = `${label}, ${v}`;
        const isOwner = v === "owner";

        // The page: the one place "private" is said, and nothing more.
        const page = await request(a).get(`/api/overhypes/${m.slug}`);
        assert.equal(page.status, pageStatus(c, want, v), `page: ${who}`);
        if (page.status === 410) assert.equal(page.body.code, "ITEM_UNDER_REVIEW", `page says only why: ${who}`);
        if (want === "private") assert.deepEqual(Object.keys(page.body).sort(), ["error", "private"], `page says only "private": ${who}`);
        if (want !== "viewable" || !c.isPublic) assert.ok(!publicIntent(page), `page never publicly cached: ${who}`);

        // The image: refused like a missing one, except its owner's deleted Overhype (Recently deleted, uncached).
        const image = await request(a).get(`/api/overhypes/${m.slug}/image`);
        const ownerSeesDeleted = want === "removed" && isOwner;
        assert.equal(image.status, want === "viewable" || ownerSeesDeleted ? 200 : 404, `image: ${who}`);
        if (image.status === 200 && (!c.isPublic || ownerSeesDeleted)) assert.ok(noStore(image), `image no-store: ${who}`);
        if (image.status === 200 && c.isPublic && want === "viewable") assert.ok(publicIntent(image), `public image publicly cacheable: ${who}`);
        seen.image!.push({ v, status: image.status, intent: publicIntent(image) });

        // Its file read straight from storage.
        const file = await request(a).get(`/api/storage${m.filePath}`);
        assert.equal(file.status === 200, want === "viewable" || ownerSeesDeleted, `file: ${who} got ${file.status}`);
        if (file.status === 200 && (!c.isPublic || ownerSeesDeleted)) assert.ok(/no-store/.test(String(file.headers["cache-control"])), `file no-store: ${who}`);
        seen.file!.push({ v, status: file.status, intent: publicIntent(file) });

        // The preview card: rich only when viewable, never naming a hidden Overhype.
        const card = await request(a).get(`/api/og/o/${m.slug}?noredirect=1`);
        assert.equal(card.status, OVERHYPE_STATUS[want], `card: ${who}`);
        if (want !== "viewable") assert.doesNotMatch(card.text, new RegExp(RUN), `card hides it: ${who}`);
        if (want !== "viewable" || !c.isPublic) assert.ok(!publicIntent(card), `card never publicly cached: ${who}`);
        seen.card!.push({ v, status: card.status, intent: publicIntent(card) });

        // Anyone who can view it may share it, signed out included (Q13).
        __resetShareCopyRateLimitForTests();
        const copy = await request(a).get(`/api/share-copy/${m.slug}/copy_link`);
        assert.equal(copy.status, OVERHYPE_STATUS[want], `share copy: ${who}`);

        const mail = await invite(a, `/o/${m.slug}`);
        assert.equal(mail.status, want === "viewable" ? 200 : 400, `invite: ${who} got ${mail.status}`);

        if (v === "anon") continue; // the rest need an account

        for (const body of [{ kind: "overhype", id: m.slug, platform: "whatsapp" }]) {
          const intent = await request(a).post("/api/share-intents").send(body);
          assert.equal(intent.status < 300, want === "viewable", `share intent: ${who} got ${intent.status}`);
          if (want !== "viewable") assert.equal(intent.status, want === "removed" ? 410 : 404, `share intent: ${who}`);
        }

        const reaction = await request(a).put(`/api/reactions/overhypes/${m.id}`).send({ reaction: "fire", on: true });
        // Nobody reacts to their own (Phase 17, increment 3): the owner of a viewable item is refused, not hidden from.
        assert.equal(reaction.status, want === "viewable" ? (v === "owner" ? 403 : 200) : 404, `reaction: ${who}`);
      }

      // The edge cache keys by address alone (cloudflare/og-router), so whatever
      // any viewer's answer declares public must be what a signed-out visitor
      // gets from the same address: no privileged answer is ever cacheable.
      for (const [surface, rows] of Object.entries(seen)) {
        const anon = rows.find((r) => r.v === "anon")!;
        for (const r of rows) {
          if (r.intent) assert.equal(r.status, anon.status, `${surface}: ${label}, ${r.v}'s public answer is not the signed-out one`);
        }
      }

      // The fact's public listing holds exactly the public, live, unheld Overhypes.
      for (const mode of ["public", "community"]) {
        const listed = await request(app("other")).get(`/api/facts/${factId}/overhypes?visibility=${mode}`);
        const slugs = (listed.body.overhypes as Array<{ permalinkSlug: string }>).map((x) => x.permalinkSlug);
        assert.equal(slugs.includes(m.slug), c.isPublic && (c.state === "live" || c.state === "lifted"), `${mode} listing: ${label}`);
      }
    });
  }
});

describe("the privacy rule holds on every AI Image surface", () => {
  for (const c of CASES) {
    const label = `${c.isPublic ? "public" : "private"} ${c.state} AI Image`;
    it(label, async () => {
      const owner = c.state === "leaving" ? leaver : ids.owner!;
      const o = await aiImage(owner, c.isPublic, c.state);
      for (const v of VIEWERS) {
        // An AI Image's surfaces answer "removed" as not found.
        const raw = expected(c.isPublic, c.state, v);
        const want = raw === "removed" ? "not_found" : raw;
        const a = app(asViewer(c.state, v));
        const who = `${label}, ${v}`;

        const page = await request(a).get(`/api/ai-images/${o.slug}`);
        assert.equal(page.status, pageStatus(c, want), `page: ${who}`);
        if (page.status === 410) assert.equal(page.body.code, "ITEM_UNDER_REVIEW", `page says only "under review": ${who}`);
        if (want === "private") assert.deepEqual(Object.keys(page.body).sort(), ["error", "private"], `page says only "private": ${who}`);
        assert.ok(!publicIntent(page), `page never publicly cached: ${who}`);

        const image = await request(a).get(`/api/ai-images/${o.slug}/image`);
        assert.equal(image.status, want === "viewable" ? 200 : 404, `image: ${who}`);
        if (image.status === 200) assert.equal(publicIntent(image), c.isPublic, `image cache intent: ${who}`);
        if (image.status === 200 && !c.isPublic) assert.ok(noStore(image), `private image no-store: ${who}`);

        // A rich card only for a public, viewable one, owner included.
        const card = await request(a).get(`/api/og/i/${o.slug}?noredirect=1`);
        assert.equal(card.status, want === "viewable" && c.isPublic ? 200 : 404, `card: ${who}`);
        if (card.status !== 200) assert.ok(!publicIntent(card) && !/Rex, Overhyped/.test(card.text), `card hides it: ${who}`);

        __resetShareCopyRateLimitForTests();
        const copy = await request(a).get(`/api/share-copy/i/${o.slug}/copy_link`);
        assert.equal(copy.status, want === "viewable" ? 200 : 404, `share copy: ${who}`);

        const mail = await invite(a, `/i/${o.slug}`);
        assert.equal(mail.status, want === "viewable" ? 200 : 400, `invite: ${who} got ${mail.status}`);

        if (v === "anon") continue;
        const intent = await request(a).post("/api/share-intents").send({ kind: "ai_image", id: o.slug, platform: "telegram" });
        assert.equal(intent.status, want === "viewable" ? 204 : 404, `share intent: ${who}`);

        // The owner-only byte route (Recently deleted, the picker): a
        // restricted AI Image is refused to its owner too (Q8: 1).
        if (v === "owner") {
          const own = await request(a).get(`/api/overhypes/ai-user/image?storagePath=${encodeURIComponent(o.storagePath!)}`);
          const restricted = c.state === "restricted" || c.state === "restricted_deleted";
          // The route answers anything not the caller's own as 403.
          if (restricted) assert.equal(own.status, 403, `owner byte route refuses a restricted AI Image: ${who}`);
          else assert.notEqual(own.status, 403, `owner byte route serves an unrestricted AI Image: ${who} got ${own.status}`);
        }
        const reaction = await request(a).put(`/api/reactions/ai-images/${o.id}`).send({ reaction: "mindblown", on: true });
        // Nobody reacts to their own (Phase 17, increment 3): the owner of a viewable item is refused, not hidden from.
        assert.equal(reaction.status, want === "viewable" ? (v === "owner" ? 403 : 200) : 404, `reaction: ${who}`);
      }
    });
  }

  it("an AI Image whose fact is not live is its owner's alone: not found to anyone else, an admin included (Phase 17 plan 1, Amendment 1)", async () => {
    const f = await insertLiveFact(
      { text: `${PREFIX}{NAME} retires ${RUN}.`, enrichment: buildPlaceholderFactEnrichment() },
      withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} retires." }),
    );
    factIds.push(f.id);
    const saved = factId;
    factId = f.id;
    const o = await aiImage(ids.owner!, true, "live");
    factId = saved;
    await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, f.id));
    for (const v of VIEWERS) {
      const page = await request(app(v)).get(`/api/ai-images/${o.slug}`);
      const image = await request(app(v)).get(`/api/ai-images/${o.slug}/image`);
      if (v === "owner") {
        // Its owner keeps it: the page says why its fact is off, and the picture is never shared-cached.
        assert.equal(page.status, 200, v);
        assert.equal(page.body.factOff, "pulled");
        assert.notEqual(image.status, 404, v);
        assert.match(String(image.headers["cache-control"] ?? ""), /no-store/);
      } else {
        assert.equal(page.status, 404, v);
        assert.equal(image.status, 404, v);
      }
      if (v !== "anon") assert.equal((await request(app(v)).put(`/api/reactions/ai-images/${o.id}`).send({ reaction: "like", on: true })).status, 404, `reaction: ${v}`);
      // Nothing that puts it in front of anyone else, its owner included (Amendment 1, A): no invite, no share intent.
      assert.equal((await invite(app(v), `/i/${o.slug}`)).status, 400, `invite: ${v}`);
      if (v !== "anon") assert.equal((await request(app(v)).post("/api/share-intents").send({ kind: "ai_image", id: o.slug, platform: "telegram" })).status, 404, `share intent: ${v}`);
    }
  });
});

/**
 * The creator page (increment 5): one row of this suite. Every viewer, the
 * owner and an admin included, sees the same list: exactly the public, live
 * items, which is the rule's "listable to the public" and nothing else. A
 * leaving account has no page at all.
 */
describe("the creator page lists only what the rule calls listable", () => {
  it("Overhypes and AI Images in every audience and state; a leaving account's page is not found", async () => {
    const handleOf = (id: string) => `p6${id.slice(-12).replace(/-/g, "")}`.toLowerCase();
    await db.update(usersTable).set({ handle: handleOf(ids.owner!) }).where(eq(usersTable.id, ids.owner!));
    await db.update(usersTable).set({ handle: handleOf(leaver) }).where(eq(usersTable.id, leaver));
    const made: Array<{ kind: "overhype" | "ai_image"; id: number; listed: boolean }> = [];
    for (const c of [...CASES, { isPublic: true, state: "quarantined" as State }]) {
      const owner = c.state === "leaving" ? leaver : ids.owner!;
      // Listable exactly when the rule shows it to a signed-out visitor.
      const listed = expected(c.isPublic, c.state, "anon") === "viewable";
      made.push({ kind: "overhype", id: (await overhype(owner, c.isPublic, c.state)).id, listed });
      if (c.state !== "quarantined") made.push({ kind: "ai_image", id: (await aiImage(owner, c.isPublic, c.state)).id, listed });
    }
    const want = (kind: "overhype" | "ai_image") => made.filter((m) => m.kind === kind && m.listed).map((m) => m.id).sort();
    for (const v of VIEWERS) {
      const overhypes = await request(app(v)).get(`/api/creators/${handleOf(ids.owner!)}/overhypes`);
      assert.equal(overhypes.status, 200, v);
      assert.ok(noStore(overhypes), `${v}: the creator page's data is never cached`);
      const seenOverhypes = (overhypes.body.items as Array<{ id: number }>).map((i) => i.id).filter((id) => made.some((m) => m.id === id && m.kind === "overhype"));
      assert.deepEqual(seenOverhypes.sort(), want("overhype"), `${v}: Overhypes`);
      const ohs = await request(app(v)).get(`/api/creators/${handleOf(ids.owner!)}/ai-images`);
      const seenOhs = (ohs.body.items as Array<{ id: number }>).map((i) => i.id).filter((id) => made.some((m) => m.id === id && m.kind === "ai_image"));
      assert.deepEqual(seenOhs.sort(), want("ai_image"), `${v}: AI Images`);
      const header = await request(app(v)).get(`/api/creators/${handleOf(ids.owner!)}`);
      // The counts are the lists' lengths (earlier suites left the owner other public, live items).
      assert.equal(header.body.creator.counts.overhypes, overhypes.body.items.length, `${v}: Overhype count`);
      assert.equal(header.body.creator.counts["ai-images"], ohs.body.items.length, `${v}: AI Image count`);
      for (const path of [`/api/creators/${handleOf(leaver)}`, `/api/creators/${handleOf(leaver)}/overhypes`, `/api/og/creators/${handleOf(leaver)}`]) {
        assert.equal((await request(app(v)).get(path)).status, 404, `${v}: ${path}`);
      }
    }
  });
});

/**
 * Global search (plan docs/plans/PLAN_SEARCH_AND_FILTER.md, Security;
 * increment 4): public-only for every caller, owners and admins included. An
 * Overhype or AI Image is found, and counted, exactly when the rule lists it to a
 * signed-out visitor; a fact only when it is public; and neither by the name
 * of whoever it is about (Q8 part 1).
 */
describe("global search finds only what the rule calls listable", () => {
  it("Overhypes, AI Images and facts in every audience and state, for every viewer", async () => {
    const f = await insertLiveFact(
      { text: `${PREFIX}{NAME} searches ${RUN} far.`, enrichment: buildPlaceholderFactEnrichment() },
      withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} searches." }),
    );
    factIds.push(f.id);
    const saved = factId;
    factId = f.id;
    const made: Array<{ kind: "overhype" | "ai_image"; id: number; listed: boolean }> = [];
    try {
      for (const c of [...CASES, { isPublic: true, state: "quarantined" as State }]) {
        const owner = c.state === "leaving" ? leaver : ids.owner!;
        const listed = expected(c.isPublic, c.state, "anon") === "viewable";
        made.push({ kind: "overhype", id: (await overhype(owner, c.isPublic, c.state)).id, listed });
        if (c.state !== "quarantined") made.push({ kind: "ai_image", id: (await aiImage(owner, c.isPublic, c.state)).id, listed });
      }
    } finally {
      factId = saved;
    }
    // A fact that is not live, and one restricted by a report: never found, nor their tag-free words.
    const off = await insertLiveFact(
      { text: `${PREFIX}{NAME} vanishes ${RUN} offline.`, enrichment: buildPlaceholderFactEnrichment() },
      withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} vanishes." }),
    );
    const held = await insertLiveFact(
      { text: `${PREFIX}{NAME} vanishes ${RUN} restricted.`, enrichment: buildPlaceholderFactEnrichment() },
      withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} vanishes." }),
    );
    factIds.push(off.id, held.id);
    await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, off.id));
    await placeRestriction(db, { kind: "fact", key: held.id, cause: "report" });

    const want = (kind: "overhype" | "ai_image") => made.filter((m) => m.kind === kind && m.listed).map((m) => m.id).sort();
    const mine = (kind: "overhype" | "ai_image", items: Array<{ id: number }>) =>
      items.map((i) => i.id).filter((id) => made.some((m) => m.id === id && m.kind === kind)).sort();
    for (const v of VIEWERS) {
      const res = await request(app(v)).get("/api/search").query({ q: `searches ${RUN}`, limit: "24" });
      assert.equal(res.status, 200, v);
      assert.ok(noStore(res), `${v}: search is never cached`);
      const { overhypes, "ai-images": aiImages, facts } = res.body.groups;
      assert.deepEqual(mine("overhype", overhypes.items), want("overhype"), `${v}: Overhypes`);
      assert.deepEqual(mine("ai_image", aiImages.items), want("ai_image"), `${v}: AI Images`);
      // The totals count nothing the rows would not show (earlier cases left no other item on this fact).
      assert.equal(overhypes.total, want("overhype").length, `${v}: Overhype total`);
      assert.equal(aiImages.total, want("ai_image").length, `${v}: AI Image total`);
      assert.deepEqual(facts.items.map((x: { id: number }) => x.id), [f.id], `${v}: the public fact`);

      const gone = await request(app(v)).get("/api/search").query({ q: `vanishes ${RUN}` });
      for (const [type, g] of Object.entries(gone.body.groups) as Array<[string, { total: number }]>) {
        assert.equal(g.total, 0, `${v}: a fact that is not public is found by no ${type}`);
      }

      // The name of whoever it is about: an Overhype's caption ("Owner Name"), an AI Image's subject ("Rex").
      for (const name of ["Owner", "Rex"]) {
        const byName = await request(app(v)).get("/api/search").query({ q: `${name} ${RUN}` });
        assert.equal(byName.body.groups.overhypes.total + byName.body.groups["ai-images"].total, 0, `${v}: "${name}" finds nothing`);
      }
    }
  });
});

/**
 * The class detector (plan §1): every route file that reads Overhypes or
 * AI Images is either a surface above or owner-only, with its reason. It
 * catches a route file nobody added here; it cannot catch a new route inside
 * a file already listed, which is why each surface above is a route, not a file.
 */
describe("every route file that reads Overhypes or AI Images is accounted for", () => {
  const SURFACES = ["overhypes.ts", "aiImages.ts", "og.ts", "reactions.ts", "share.ts", "shareCopy.ts", "shareIntents.ts", "storage.ts", "handles.ts", "search.ts"];
  const OWNER_ONLY: Record<string, string> = {
    "memberPictures.ts": "an AI Image's making and its result, scoped to req.user.id",
    "adminReports.ts": "admin only (requireAdmin): the Reports page names an intimate-image report's copies, their pages and owners (#1635); no member reads it",
  };
  it("no unlisted route file names an Overhype or AI Image table, or the rule", () => {
    const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "routes");
    const pattern = /overhypesTable|userAiImagesTable|overhypeVisibility|lib\/ai-images|lib\/creators|lib\/globalSearch|contentRowOfObject/;
    const found = fs.readdirSync(dir).filter((f) => f.endsWith(".ts") && pattern.test(fs.readFileSync(path.join(dir, f), "utf8")));
    for (const f of found) {
      assert.ok(SURFACES.includes(f) || f in OWNER_ONLY, `routes/${f} reads Overhypes or AI Images: add its surfaces to this suite, or name it owner-only with the reason`);
    }
    assert.ok(found.includes("overhypes.ts") && found.includes("aiImages.ts") && found.includes("search.ts"), "the detector finds the files it is meant to find");
  });
});
});
