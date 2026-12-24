/**
 * @purpose Proves increment 6b of the Activity feed (launch Phase 17, plan 1; plan docs/plans/PLAN_PHASE17_UX_POLISH.md, *Increment 6* and Amendment 1, D): an owner is told when their public fact, meme or Overhype is hidden for review, removed, or back on the site, and when an Overhype's fact is taken off the site and put back — once per occurrence, with "back" only when the item is visible again under its page's own rule (overlapping holds tell nothing early), and nothing for a private item, the owner's own delete or restore, or a child-safety matter.
 * @subsystem community
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { db } from "@workspace/db";
import {
  activityFeedTable, contentReportsTable, contentRestrictionsTable, factsTable, imagePromptAttemptsTable,
  itemStatusRecordsTable, memesTable, userAiImagesTable, usersTable,
} from "@workspace/db/schema";
import { and, eq, inArray, like } from "drizzle-orm";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";

import { placeRestriction } from "../lib/reports/restrictions.js";
import { confirmChildSafety, dismissReport, notChildSafety, upholdReport } from "../lib/reports/actions.js";
import { deactivateFact } from "../lib/factLifecycle.js";
import { takeDownContent } from "../lib/contentTakedown.js";
import { settleFactStatus, withItemStatus } from "../lib/itemStatus.js";
import { formatActivity } from "../lib/activityFormat.js";

const PREFIX = "t-p17status-";
const factIds: number[] = [];
const reportIds: number[] = [];
const memeIds: number[] = [];
const overhypeIds: number[] = [];
let admin = "";

async function user(name: string, isAdmin = false): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, displayName: name, pronouns: "they/them", membershipTier: "legendary", isAdmin,
    emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(),
  });
  return id;
}

async function newFact(submitter: string | null = null): Promise<number> {
  const u = randomUUID();
  // Shaped as the item status suite's fact is, so a reactivation meets the go-live rule.
  const f = await insertLiveFact({ text: `${PREFIX}{NAME} vanishes ${u}`, enrichment: buildPlaceholderFactEnrichment(), canonicalText: `${PREFIX}They vanish ${u}`, aiMemeImages: null, submittedById: submitter }, buildPlaceholderGag());
  factIds.push(f!.id);
  return f!.id;
}

async function newMeme(owner: string, factId: number, isPublic = true): Promise<{ id: number; slug: string }> {
  const slug = `ps${randomUUID().replace(/-/g, "").slice(0, 10)}`;
  const [m] = await db.insert(memesTable).values({
    factId, templateId: "photo_upload", renderedFactText: "t", createdById: owner,
    permalinkSlug: slug, imageUrl: `/api/memes/${slug}/image`, isPublic,
  } as never).returning({ id: memesTable.id });
  memeIds.push(m!.id);
  return { id: m!.id, slug };
}

async function newOverhype(owner: string, factId: number, isPublic = true): Promise<{ id: number; slug: string }> {
  const [att] = await db.insert(imagePromptAttemptsTable).values({
    factId, userId: owner, generationMode: "i2i", subjectRenderMode: "human_identity_i2i", targetEngine: "test",
    sourceImageAnalysis: {}, identityPolicy: {}, renderControls: {}, factEnrichmentSnapshot: {}, archetypeStrategyVersion: "test",
    memberRequestId: randomUUID(), memberRequestFingerprint: "x", memberSubject: { kind: "me", name: "Owner", pronouns: "they/them" },
  } as never).returning({ id: imagePromptAttemptsTable.id });
  const slug = randomUUID().replace(/-/g, "").slice(0, 12);
  const [img] = await db.insert(userAiImagesTable).values({
    userId: owner, factId, gender: "neutral", storagePath: `/objects/${slug}.png`, imageType: "member_picture", attemptId: att!.id, permalinkSlug: slug, isPublic,
  } as never).returning({ id: userAiImagesTable.id });
  overhypeIds.push(img!.id);
  return { id: img!.id, slug };
}

async function openReport(kind: "meme" | "fact" | "overhype", key: number, category: string): Promise<number> {
  const [r] = await db.insert(contentReportsTable).values({
    targetKind: kind, targetKey: String(key), targetSnapshot: { existed: true } as never, category, intimate: false,
    intake: "member", status: "open", reporterEmail: "r@test.local", addressHash: `addr-${randomUUID()}`,
  } as never).returning({ id: contentReportsTable.id });
  reportIds.push(r!.id);
  return r!.id;
}

/** The owner's status entries, oldest first: kind and the item they name. */
async function told(owner: string): Promise<{ kind: string; itemId: unknown; category: unknown; key: string | null }[]> {
  const rows = await db.select().from(activityFeedTable).where(eq(activityFeedTable.userId, owner)).orderBy(activityFeedTable.id);
  return rows.map((r) => ({ kind: r.actionType, itemId: (r.metadata as Record<string, unknown>)["itemId"], category: (r.metadata as Record<string, unknown>)["category"], key: r.eventKey }));
}
/** Back on the site exactly as `reactivateFact` does once the go-live rule passes, which a test fact's renders cannot meet. */
const putBack = (factId: number) => db.transaction(async (tx) => {
  await tx.update(factsTable).set({ isActive: true }).where(eq(factsTable.id, factId));
  await settleFactStatus(tx, factId);
});
const kinds = async (owner: string) => (await told(owner)).map((e) => e.kind);

// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("activity status", () => {
  // One process runs a whole shard, so a hook at file level would reach every file in it.
  describe("phase17.activityStatus", () => {
  before(async () => {
    admin = await user("Admin", true);
  });

  after(async () => {
    await db.delete(activityFeedTable).where(like(activityFeedTable.userId, `${PREFIX}%`));
    for (const [kind, ids] of [["meme", memeIds], ["overhype", overhypeIds], ["fact", factIds]] as const) {
      if (!ids.length) continue;
      await db.delete(contentRestrictionsTable).where(and(eq(contentRestrictionsTable.targetKind, kind), inArray(contentRestrictionsTable.targetKey, ids.map(String))));
      await db.delete(itemStatusRecordsTable).where(and(eq(itemStatusRecordsTable.itemKind, kind), inArray(itemStatusRecordsTable.itemKey, ids.map(String))));
    }
    if (reportIds.length) await db.delete(contentReportsTable).where(inArray(contentReportsTable.id, reportIds));
    await db.delete(memesTable).where(like(memesTable.createdById, `${PREFIX}%`));
    if (overhypeIds.length) await db.delete(userAiImagesTable).where(inArray(userAiImagesTable.id, overhypeIds));
    await db.delete(imagePromptAttemptsTable).where(like(imagePromptAttemptsTable.userId, `${PREFIX}%`));
    if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
    await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
  });

  describe("Activity: hidden, removed, back on the site (Phase 17, increment 6b)", () => {
    it("hidden tells once with the report's category; an overlapping hold tells nothing; back only when nothing hides it", async () => {
      const owner = await user("Owner");
      const m = await newMeme(owner, await newFact());
      const first = await openReport("meme", m.id, "harassment");
      const second = await openReport("meme", m.id, "spam");
      await placeRestriction(db, { kind: "meme", key: m.id, cause: "report", reportId: first });
      await placeRestriction(db, { kind: "meme", key: m.id, cause: "member_threshold", reportId: second });
      await placeRestriction(db, { kind: "meme", key: m.id, cause: "report", reportId: first }); // a repeat delivery
      let e = await told(owner);
      assert.deepEqual(e.map((x) => x.kind), ["content_hidden"], "one stretch hidden, one entry");
      assert.equal(e[0]!.category, "harassment", "the earliest hold's reason");

      await dismissReport(first, admin, null);
      assert.deepEqual(await kinds(owner), ["content_hidden"], "still held by the other report: no false \"back\"");
      await dismissReport(second, admin, null);
      assert.deepEqual(await kinds(owner), ["content_hidden", "content_restored"]);

      // A second hiding is a second occurrence.
      const third = await openReport("meme", m.id, "spam");
      await placeRestriction(db, { kind: "meme", key: m.id, cause: "report", reportId: third });
      e = await told(owner);
      assert.deepEqual(e.map((x) => x.kind), ["content_hidden", "content_restored", "content_hidden"]);
      assert.notEqual(e[2]!.key, e[0]!.key, "its own identity");
    });

    it("an upheld report tells \"removed\" with its category, after \"hidden\"", async () => {
      const owner = await user("Owner");
      const m = await newMeme(owner, await newFact());
      const r = await openReport("meme", m.id, "sexual_violent");
      await placeRestriction(db, { kind: "meme", key: m.id, cause: "report", reportId: r });
      await upholdReport(r, admin, null);
      const e = await told(owner);
      assert.deepEqual(e.map((x) => x.kind), ["content_hidden", "content_removed"]);
      assert.equal(e[1]!.category, "sexual_violent");
    });

    it("a takedown tells \"removed\", once, with no reason", async () => {
      const owner = await user("Owner");
      const m = await newMeme(owner, await newFact());
      assert.equal((await takeDownContent({ kind: "meme", key: m.slug }, admin, "private admin note")).status, "ok");
      const e = await told(owner);
      assert.deepEqual(e.map((x) => x.kind), ["content_removed"]);
      assert.equal(e[0]!.category, undefined, "the admin's own note is never the owner's reason");
    });

    it("nothing for a private item, the owner's own delete and restore, or a child-safety matter", async () => {
      const owner = await user("Owner");
      const f = await newFact();
      const priv = await newMeme(owner, f, false);
      const r1 = await openReport("meme", priv.id, "harassment");
      await placeRestriction(db, { kind: "meme", key: priv.id, cause: "report", reportId: r1 });
      await dismissReport(r1, admin, null);

      // The owner's own delete and restore, through the status writer the routes use.
      const mine = await newMeme(owner, f);
      await db.transaction((tx) => withItemStatus(tx, "meme", mine.id, () => tx.update(memesTable).set({ deletedAt: new Date(), purgeAfter: new Date(Date.now() + 86_400_000) }).where(eq(memesTable.id, mine.id)), { deletedBy: "maker" }));
      await db.transaction((tx) => withItemStatus(tx, "meme", mine.id, () => tx.update(memesTable).set({ deletedAt: null, purgeAfter: null }).where(eq(memesTable.id, mine.id))));

      // A report about a minor: its uploader is never told.
      const child = await newMeme(owner, f);
      const r2 = await openReport("meme", child.id, "minor");
      await placeRestriction(db, { kind: "meme", key: child.id, cause: "report", reportId: r2 });
      await placeRestriction(db, { kind: "meme", key: child.id, cause: "child_safety", reportId: r2 });

      assert.deepEqual(await kinds(owner), []);
    });

    it("a fact taken off and put back: its public Overhype's owner is told each time; a private, deleted or held one is not", async () => {
      const submitter = await user("Submitter");
      const owner = await user("Owner");
      const f = await newFact(submitter);
      const pub = await newOverhype(owner, f);
      await newOverhype(owner, f, false);
      const gone = await newOverhype(owner, f);
      await db.update(userAiImagesTable).set({ deletedAt: new Date(), purgeAfter: new Date(Date.now() + 86_400_000) }).where(eq(userAiImagesTable.id, gone.id));
      const held = await newOverhype(owner, f);
      const r = await openReport("overhype", held.id, "spam");
      await placeRestriction(db, { kind: "overhype", key: held.id, cause: "report", reportId: r });
      assert.deepEqual(await kinds(owner), ["content_hidden"], "the held one's own hiding");

      assert.equal((await deactivateFact(f, admin)).kind, "done");
      let e = await told(owner);
      assert.deepEqual(e.map((x) => [x.kind, x.itemId]), [["content_hidden", held.id], ["overhype_fact_off", pub.id]]);
      assert.deepEqual(await kinds(submitter), ["content_removed"], "the fact's submitter: their fact was removed");

      await putBack(f);
      e = await told(owner);
      assert.deepEqual(e.map((x) => [x.kind, x.itemId]).slice(2), [["overhype_fact_back", pub.id]], "the held one stays hidden and is not called public");
      assert.deepEqual(await kinds(submitter), ["content_removed", "content_restored"]);

      // A second cycle is a second pair of occurrences.
      await deactivateFact(f, admin);
      await putBack(f);
      assert.deepEqual((await told(owner)).map((x) => x.kind).slice(3), ["overhype_fact_off", "overhype_fact_back"]);
    });

    it("a fact held by a report: its submitter is told it is hidden; its Overhypes' owners that the fact is off", async () => {
      const submitter = await user("Submitter");
      const owner = await user("Owner");
      const f = await newFact(submitter);
      const pub = await newOverhype(owner, f);
      const r = await openReport("fact", f, "harassment");
      await placeRestriction(db, { kind: "fact", key: f, cause: "report", reportId: r });
      assert.deepEqual(await kinds(submitter), ["content_hidden"]);
      assert.deepEqual((await told(owner)).map((x) => [x.kind, x.itemId]), [["overhype_fact_off", pub.id]]);
      await dismissReport(r, admin, null);
      assert.deepEqual(await kinds(submitter), ["content_hidden", "content_restored"]);
      assert.deepEqual(await kinds(owner), ["overhype_fact_off", "overhype_fact_back"]);
    });
  });

  describe("Activity: a fact's child-safety matter and a picture decided after its fact went off (6b, round 1)", () => {
    it("a fact held for a report about a minor: nobody with an Overhype on it is told, its submitter included, through confirmation, dismissal and a takedown", async () => {
      const submitter = await user("Submitter");
      const other = await user("Other owner");
      const f = await newFact(submitter);
      await newOverhype(submitter, f);
      const theirs = await newOverhype(other, f);
      const r = await openReport("fact", f, "minor");
      await placeRestriction(db, { kind: "fact", key: f, cause: "report", reportId: r });
      assert.deepEqual(await kinds(submitter), [], "the submitter: not through their fact, nor through their own Overhype on it");
      assert.deepEqual(await kinds(other), [], "another owner: not while it is a child-safety matter (Q95)");
      assert.equal((await takeDownContent({ kind: "overhype", key: theirs.slug }, admin, "note")).status, "ok");
      assert.deepEqual(await kinds(other), [], "a takedown of such an Overhype stays silent too");
      await confirmChildSafety(r, admin, null);
      assert.deepEqual([...(await kinds(submitter)), ...(await kinds(other))], [], "confirmation tells nobody");

      // A second fact, dismissed as not a child-safety matter: back tells nothing, since going told nothing.
      const g = await newFact(submitter);
      await newOverhype(other, g);
      const r2 = await openReport("fact", g, "minor");
      await placeRestriction(db, { kind: "fact", key: g, cause: "report", reportId: r2 });
      await notChildSafety(r2, admin, null);
      assert.deepEqual([...(await kinds(submitter)), ...(await kinds(other))], [], "no unmatched fact_back or restored");
    });

    it("an Overhype whose fact is off, then taken down: its owner is told the fact went off, then that the picture was removed, once", async () => {
      const owner = await user("Owner");
      const f = await newFact();
      const o = await newOverhype(owner, f);
      assert.equal((await deactivateFact(f, admin)).kind, "done");
      assert.equal((await takeDownContent({ kind: "overhype", key: o.slug }, admin, "note")).status, "ok");
      assert.deepEqual(await kinds(owner), ["overhype_fact_off", "content_removed"]);
      await db.transaction((tx) => settleFactStatus(tx, f)); // a repeat settle
      assert.deepEqual(await kinds(owner), ["overhype_fact_off", "content_removed"], "a repeat adds nothing");
      await putBack(f);
      assert.deepEqual(await kinds(owner), ["overhype_fact_off", "content_removed"], "the fact back never calls a removed picture public");
    });

    it("an Overhype whose fact is off, then reported and upheld: off, hidden, removed; the fact back says nothing", async () => {
      const owner = await user("Owner");
      const f = await newFact();
      const o = await newOverhype(owner, f);
      assert.equal((await deactivateFact(f, admin)).kind, "done");
      const r = await openReport("overhype", o.id, "spam");
      await placeRestriction(db, { kind: "overhype", key: o.id, cause: "report", reportId: r });
      assert.deepEqual(await kinds(owner), ["overhype_fact_off", "content_hidden"], "a picture its owner kept is hidden for review: told");
      await upholdReport(r, admin, null);
      const e = await told(owner);
      assert.deepEqual(e.map((x) => x.kind), ["overhype_fact_off", "content_hidden", "content_removed"]);
      assert.equal(e[2]!.category, "spam");
      await putBack(f);
      assert.deepEqual(await kinds(owner), ["overhype_fact_off", "content_hidden", "content_removed"]);
    });
  });

  describe("Activity: the wording of the status entries", () => {
    const row = (actionType: string, metadata: Record<string, unknown>) =>
      formatActivity({ id: 1, actionType: actionType as never, message: null, metadata, read: false, createdAt: new Date() });

    it("words each kind plainly, with the report's category as its reason", () => {
      const hidden = row("content_hidden", { itemKind: "meme", itemId: 1, href: "/m/x", category: "harassment" });
      assert.equal(hidden.text, "Your meme is hidden while we review a report about it.");
      assert.deepEqual(hidden.details, [{ label: "Reported as", value: "harassment or hate" }]);
      assert.deepEqual(hidden.link, { href: "/m/x", text: "See your meme" });
      const removed = row("content_removed", { itemKind: "overhype", itemId: 1, href: "/o/x" });
      assert.equal(removed.text, "We removed your Overhype from the site.");
      assert.deepEqual(removed.details, []);
      assert.deepEqual(removed.link, { href: "/library", text: "Open your Library" }, "a removed item cannot be opened: its owner's Library");
      assert.equal(row("content_restored", { itemKind: "fact", itemId: 1, href: "/facts/1" }).text, "Your fact is back on the site.");
      assert.equal(row("overhype_fact_off", { itemKind: "overhype", href: "/o/x" }).text, "The fact your Overhype is made from was taken off the site, so only you can see your Overhype now.");
      assert.equal(row("overhype_fact_back", { itemKind: "overhype", href: "/o/x" }).text, "The fact your Overhype is made from is back on the site, so everyone can see your Overhype again.");
    });
  });
  });
});
