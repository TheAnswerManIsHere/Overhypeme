/**
 * Usernames (launch Phase 6, increment 5; plan docs/plans/PLAN_PHASE6_THE_LOOP.md §5 and Testing Plan, "Usernames").
 *
 * @purpose Proves the handle rule: the format at its boundaries; reserved words, held equal to migration 0203's copy; uniqueness without regard to case, under a race of claims for one handle and of a rename against a claim; two changes per rolling 14 days; an old handle redirecting and held 30 days and free after; an admin's reassignment not counting and its old handle redirecting nowhere; a purged account's handle held, naming no one; the availability check answering "taken" alike for a current and a held handle; onboarding assigning a handle from the display name and refusing a chosen one that is taken; and the creator page not found for an unknown handle and for a suspended, leaving or purged account.
 * @subsystem accounts-auth
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

import express from "express";
import request from "supertest";
import { db } from "@workspace/db";
import { usersTable, handleHistoryTable, accountDeletionRequestsTable, factsTable, factGagsTable } from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { eq, inArray, like, sql } from "drizzle-orm";
import { EMPTY_VISUAL_STRATEGY_OVERRIDE, HANDLE_PATTERN, RESERVED_HANDLES, buildPlaceholderFactEnrichment, checkHandle, handleBaseFromName, handleWithSuffix } from "@workspace/api-zod";

import {
  HANDLE_HOLD_DAYS, claimHandle, handleAllowance, holdHandleAtPurge, judgeHandle, reassignHandle, resolveHandle, suggestHandle,
} from "../lib/handles.js";
import handlesRouter from "../routes/handles.js";
import ogRouter from "../routes/og.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { publicHandleOf } from "../lib/contentVisibility.js";
import { runRetentionWindowJobs } from "../lib/dataLifecycle.js";
import { withCast } from "./helpers/gagCast.js";

const PREFIX = "t-hdl-";
const RUN = randomUUID().replace(/-/g, "").slice(0, 6);
/** A handle unique to this run. */
const h = (s: string) => `${s}${RUN}`.slice(0, 20);
const DAY = 86_400_000;
const people: string[] = [];

async function user(opts: { handle?: string | null; name?: string; isAdmin?: boolean } = {}): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, displayName: opts.name ?? "Test Person", pronouns: "they/them", isAdmin: opts.isAdmin ?? false,
    membershipTier: opts.isAdmin ? "legendary" : "registered", emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(),
    handle: opts.handle ?? null,
  });
  people.push(id);
  return id;
}

function app(userId: string | null) {
  const auth = userId ? { kind: "authenticated" as const, userId } : { kind: "unauthenticated" as const };
  return buildTestApp(auth, express.Router().use(handlesRouter, ogRouter));
}

async function handleOf(id: string): Promise<string | null> {
  const [r] = await db.select({ handle: usersTable.handle }).from(usersTable).where(eq(usersTable.id, id));
  return r?.handle ?? null;
}

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("handles", () => {
after(async () => {
  await db.delete(handleHistoryTable).where(like(handleHistoryTable.handle, `%${RUN}%`));
  await db.delete(handleHistoryTable).where(inArray(handleHistoryTable.userId, people.length ? people : ["-"]));
  await db.delete(accountDeletionRequestsTable).where(inArray(accountDeletionRequestsTable.userId, people.length ? people : ["-"]));
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
});

describe("the format rule", () => {
  it("holds at its boundaries", () => {
    for (const ok of ["abc", "a".repeat(20), "a_b", "a.b", "a1_.2b", "007", "x__y"]) assert.ok(checkHandle(ok).ok, ok);
    for (const bad of ["ab", "a".repeat(21), "_ab", "ab_", ".ab", "ab.", "a-b", "a b", "ab!", "", "abé"]) {
      const r = checkHandle(bad);
      assert.ok(!r.ok && r.reason === "format", bad);
    }
    // Typed with an @ or capitals, it is stored lowercase.
    assert.deepEqual(checkHandle("@ChuckNorris"), { ok: true, handle: "chucknorris" });
  });

  it("is the database's CHECK", async () => {
    const id = await user();
    await assert.rejects(db.update(usersTable).set({ handle: "Upper" }).where(eq(usersTable.id, id)));
    await assert.rejects(db.update(usersTable).set({ handle: "_ab" }).where(eq(usersTable.id, id)));
    assert.ok(HANDLE_PATTERN.test("ab.c"));
  });

  it("refuses reserved words, and migration 0203's copy of them is the same list", () => {
    for (const w of ["admin", "Support", "overhype"]) {
      const r = checkHandle(w);
      assert.ok(!r.ok && r.reason === "reserved", w);
    }
    const sqlText = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../../lib/db/migrations/0203_handles.sql"), "utf8");
    const block = /reserved text\[\] := ARRAY\[([\s\S]*?)\];/.exec(sqlText)![1]!;
    const words = [...block.matchAll(/'([a-z0-9_.]+)'/g)].map((m) => m[1]).sort();
    assert.deepEqual(words, [...RESERVED_HANDLES].sort(),
      "a reserved word added since 0203 is not avoided by its backfill: decide what happens to an account already holding it, then update this test");
  });

  it("derives a base from a display name", () => {
    assert.equal(handleBaseFromName("Chuck Norris"), "chucknorris");
    assert.equal(handleBaseFromName("Chück Nörris"), "chucknorris");
    assert.equal(handleBaseFromName("José María de la Santísima Trinidad"), "josemariadelasantisi");
    assert.equal(handleBaseFromName("Al"), null);
    assert.equal(handleBaseFromName("Admin"), null);
    assert.equal(handleBaseFromName("李小龍"), null);
    assert.equal(handleWithSuffix("josemariadelasantisi", 12), "josemariadelasanti12");
  });
});

describe("claiming", () => {
  it("is unique without regard to case, and a suggestion steps past a taken base", async () => {
    const a = await user();
    const b = await user();
    const name = h("dup");
    assert.ok((await claimHandle(a, name.toUpperCase(), { mode: "first" })).ok);
    assert.equal(await handleOf(a), name);
    const r = await claimHandle(b, name, { mode: "first" });
    assert.ok(!r.ok && r.reason === "taken");
    assert.equal(await suggestHandle(name, b), handleWithSuffix(name, 2));
  });

  it("lets exactly one of many racing claims for one handle win", async () => {
    const racers = await Promise.all(Array.from({ length: 6 }, () => user()));
    const name = h("race");
    const results = await Promise.all(racers.map((id) => claimHandle(id, name, { mode: "first" })));
    assert.equal(results.filter((r) => r.ok).length, 1);
    const [{ n }] = (await db.execute(sql`SELECT count(*)::int AS n FROM users WHERE handle = ${name}`)).rows as Array<{ n: number }>;
    assert.equal(n, 1);
  });

  it("never lets a rename and a claim of the handle it releases both win", async () => {
    for (let i = 0; i < 4; i++) {
      const old = h(`ren${i}x`);
      const renamer = await user({ handle: old });
      const claimer = await user();
      const [renamed, claimed] = await Promise.all([
        claimHandle(renamer, h(`new${i}x`), { mode: "change" }),
        claimHandle(claimer, old, { mode: "first" }),
      ]);
      assert.ok(renamed.ok, "the rename itself succeeds");
      // Before the rename commits the handle is current, after it is held:
      // under the one lock there is no moment it is free.
      assert.ok(!claimed.ok, "a released handle is never claimed");
      assert.notEqual(await handleOf(claimer), old);
    }
  });
});

describe("changes", () => {
  it("two per rolling 14 days; the old handle redirects and is held 30 days, then is free", async () => {
    const t0 = new Date();
    const me = await user({ handle: h("one") });
    assert.ok((await claimHandle(me, h("two"), { mode: "change", now: t0 })).ok);
    assert.ok((await claimHandle(me, h("three"), { mode: "change", now: new Date(t0.getTime() + DAY) })).ok);
    const third = await claimHandle(me, h("four"), { mode: "change", now: new Date(t0.getTime() + 2 * DAY) });
    assert.ok(!third.ok && third.reason === "limit");
    assert.equal(third.nextChangeAt, new Date(t0.getTime() + 14 * DAY).toISOString());
    const allowance = await handleAllowance(me, new Date(t0.getTime() + 2 * DAY));
    assert.equal(allowance.changesLeft, 0);
    // The first change leaves the window after 14 days.
    assert.equal((await handleAllowance(me, new Date(t0.getTime() + 14 * DAY + 1000))).changesLeft, 1);

    // Both old handles redirect to the current one while held.
    assert.deepEqual(await resolveHandle(h("one"), new Date(t0.getTime() + 2 * DAY)), { kind: "redirect", userId: me, handle: h("three") });
    assert.deepEqual(await resolveHandle(h("two"), new Date(t0.getTime() + 2 * DAY)), { kind: "redirect", userId: me, handle: h("three") });
    // Held: nobody else can claim it, and the check says "taken" exactly as for a current handle.
    const other = await user();
    const held = await judgeHandle(h("one"), other, new Date(t0.getTime() + 2 * DAY));
    const current = await judgeHandle(h("three"), other, new Date(t0.getTime() + 2 * DAY));
    assert.deepEqual(held, current, "a hold is never told apart from a current handle");
    assert.ok(!held.ok && held.reason === "taken");
    // After the hold, it is free and redirects nowhere.
    const after = new Date(t0.getTime() + (HANDLE_HOLD_DAYS + 1) * DAY);
    assert.deepEqual(await resolveHandle(h("one"), after), { kind: "none" });
    assert.ok((await claimHandle(other, h("one"), { mode: "first", now: after })).ok);
  });

  // PR #1543 round 1: a held handle "cannot be claimed" for 30 days (plan §5),
  // by its former owner too, so going back and forth can never undo a counted change.
  it("a former owner cannot take back a held handle, and every change stays counted", async () => {
    const t0 = new Date();
    const me = await user({ handle: h("aa") });
    assert.ok((await claimHandle(me, h("bb"), { mode: "change", now: t0 })).ok);
    const back = await claimHandle(me, h("aa"), { mode: "change", now: new Date(t0.getTime() + 1000) });
    assert.ok(!back.ok && back.reason === "taken", "the former owner is refused while it is held");
    assert.deepEqual(await judgeHandle(h("aa"), me, new Date(t0.getTime() + 1000)), back.ok ? null : { ok: false, reason: "taken", message: back.message });
    assert.ok((await claimHandle(me, h("cc"), { mode: "change", now: new Date(t0.getTime() + 2000) })).ok);
    const third = await claimHandle(me, h("dd"), { mode: "change", now: new Date(t0.getTime() + 3000) });
    assert.ok(!third.ok && third.reason === "limit", "two real changes exhaust the allowance");
    // The cleanup cannot reopen it: a change's row lives for its 30-day hold, past the 14-day window.
    await runRetentionWindowJobs(new Date(t0.getTime() + 13 * DAY));
    assert.equal((await handleAllowance(me, new Date(t0.getTime() + 13 * DAY))).changesLeft, 0);
    // After its hold the old handle is free to anyone, its former owner included.
    const after = new Date(t0.getTime() + (HANDLE_HOLD_DAYS + 1) * DAY);
    assert.ok((await claimHandle(me, h("aa"), { mode: "change", now: after })).ok);
  });

  it("an admin's reassignment does not count, and its old handle redirects nowhere but is held", async () => {
    const admin = await user({ isAdmin: true });
    const me = await user({ handle: h("rude") });
    const res = await request(app(admin)).post(`/api/admin/users/${me}/handle/reassign`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.from, h("rude"));
    assert.match(res.body.to, /^member\d{6}$/);
    assert.equal((await handleAllowance(me)).changesLeft, 2);
    assert.deepEqual(await resolveHandle(h("rude")), { kind: "none" });
    const [row] = await db.select().from(handleHistoryTable).where(eq(handleHistoryTable.handle, h("rude")));
    assert.equal(row!.kind, "admin");
    assert.equal(row!.actorId, admin, "the history row names the admin: the audit record");
    const other = await user();
    assert.ok(!(await claimHandle(other, h("rude"), { mode: "first" })).ok);
    // Not an admin: refused.
    assert.equal((await request(app(other)).post(`/api/admin/users/${me}/handle/reassign`)).status, 403);
  });

  it("a purged account's handle is held, naming no one", async () => {
    const me = await user({ handle: h("gone") });
    await db.transaction(async (tx) => {
      await holdHandleAtPurge(tx, me);
      await tx.delete(usersTable).where(eq(usersTable.id, me));
    });
    const [row] = await db.select().from(handleHistoryTable).where(eq(handleHistoryTable.handle, h("gone")));
    assert.equal(row!.kind, "purged");
    assert.equal(row!.userId, null);
    assert.deepEqual(await resolveHandle(h("gone")), { kind: "none" });
    const other = await user();
    assert.ok(!(await claimHandle(other, h("gone"), { mode: "first" })).ok);
    assert.equal((await request(app(null)).get(`/api/creators/${h("gone")}`)).status, 404);
  });
});

describe("routes", () => {
  it("the check and the change need a signed-in member, and the change reports what is left", async () => {
    assert.equal((await request(app(null)).get(`/api/handles/check?handle=abc`)).status, 401);
    const me = await user({ handle: h("rt") });
    const check = await request(app(me)).get(`/api/handles/check?handle=${h("rtfree")}`);
    assert.deepEqual(check.body, { available: true, handle: h("rtfree") });
    assert.match(String(check.headers["cache-control"]), /no-store/);
    const res = await request(app(me)).put("/api/users/me/handle").send({ handle: h("rtfree") });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.changesLeft, 1);
    const bad = await request(app(me)).put("/api/users/me/handle").send({ handle: "a-b" });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.code, "HANDLE_FORMAT");
  });

  it("the creator page is not found for an unknown handle, a suspended account and a leaving one", async () => {
    assert.equal((await request(app(null)).get(`/api/creators/${h("nobodyhere")}`)).status, 404);
    const shown = await user({ handle: h("shown"), name: "Shown Person" });
    const page = await request(app(null)).get(`/api/creators/${h("shown")}`);
    assert.equal(page.status, 200);
    assert.equal(page.body.creator.handle, h("shown"));
    assert.equal(page.body.creator.displayName, "Shown Person");
    assert.equal(page.body.creator.userId, undefined, "the account id is not public");
    assert.match(String(page.headers["cache-control"]), /no-store/);
    assert.deepEqual(await resolveHandle(h("shown")), { kind: "account", userId: shown, handle: h("shown") });

    const suspended = await user({ handle: h("susp") });
    await db.update(usersTable).set({ suspendedAt: new Date(), suspendedReason: "test" }).where(eq(usersTable.id, suspended));
    const leaving = await user({ handle: h("leav") });
    await db.insert(accountDeletionRequestsTable).values({ userId: leaving, requestedAt: new Date(), purgeAfter: new Date(Date.now() + 14 * DAY), requestedBy: "self" } as never);
    for (const [id, handle] of [[suspended, h("susp")], [leaving, h("leav")]] as const) {
      assert.equal((await request(app(null)).get(`/api/creators/${handle}`)).status, 404, handle);
      assert.equal((await request(app(null)).get(`/api/creators/${handle}/facts`)).status, 404, handle);
      assert.equal((await request(app(null)).get(`/api/og/creators/${handle}`)).status, 404, handle);
      assert.deepEqual(await resolveHandle(handle), { kind: "none" }, `${id}: a hidden account's handle resolves to nothing`);
      const [row] = await db.select({ handle: publicHandleOf() }).from(usersTable).where(eq(usersTable.id, id));
      assert.equal(row!.handle, null, "a name never links to a hidden page");
    }
    // An old handle in its hold: the header answers with the current one, and
    // the lists keep serving the account, so a page opened before the rename
    // keeps working (PR #1543 round 1).
    await claimHandle(shown, h("shown2"), { mode: "change" });
    assert.deepEqual((await request(app(null)).get(`/api/creators/${h("shown")}`)).body, { redirectTo: h("shown2") });
    for (const kind of ["overhypes", "ai-images", "facts"]) {
      const list = await request(app(null)).get(`/api/creators/${h("shown")}/${kind}`);
      assert.equal(list.status, 200, kind);
      assert.ok(Array.isArray(list.body.items), `${kind}: a list, never a redirect`);
    }
  });

  it("lists approved facts newest first, a page at a time, to the end", async () => {
    const me = await user({ handle: h("facts") });
    const made: number[] = [];
    for (let i = 0; i < 26; i++) {
      const text = `t${RUN} {NAME} fact ${i}`;
      if (i === 3) {
        const [f] = await db.insert(factsTable).values({ text, canonicalText: `fact ${i}`, submittedById: me, isActive: false } as never).returning({ id: factsTable.id });
        made.push(f!.id);
      } else {
        made.push((await insertLiveFact({ text, canonicalText: `fact ${i}`, submittedById: me, enrichment: buildPlaceholderFactEnrichment() } as never, withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} lifts." }))).id);
      }
    }
    try {
      const first = await request(app(null)).get(`/api/creators/${h("facts")}/facts`);
      assert.equal(first.body.items.length, 24);
      assert.ok(first.body.next);
      const second = await request(app(null)).get(`/api/creators/${h("facts")}/facts?before=${first.body.next}`);
      assert.equal(second.body.next, null);
      const ids = [...first.body.items, ...second.body.items].map((i: { id: number }) => i.id);
      assert.deepEqual(ids, made.filter((_, i) => i !== 3).reverse(), "newest first, the inactive fact left out, nothing repeated or skipped");
    } finally {
      await db.update(factsTable).set({ isActive: false }).where(inArray(factsTable.id, made));
      await db.delete(factGagsTable).where(inArray(factGagsTable.factId, made));
      await db.delete(factsTable).where(inArray(factsTable.id, made));
    }
  });
});
});
