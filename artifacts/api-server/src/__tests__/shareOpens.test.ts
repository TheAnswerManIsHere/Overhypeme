/**
 * Friend-link opens (launch Phase 13, increment 1):
 *  - every link a share route hands out carries the share marker: a fact page,
 *    a meme and an Overhype;
 *  - POST /share/opened adds one to today's count and stores nothing else;
 *  - it is rate-limited per address;
 *  - a window that starts before the first counted day reads null ("not yet
 *    collected"), never zero.
 */
import { describe, it, beforeEach, after } from "node:test";
import assert from "node:assert/strict";

import request from "supertest";

import { db } from "@workspace/db";
import { shareLinkOpenDaysTable } from "@workspace/db/schema";
import { inArray } from "drizzle-orm";

import shareRouter, { __resetShareInviteGuardsForTests, canonicalShareUrl } from "../routes/share.js";
import { shareOpenDays } from "../lib/shareOpens.js";
import { utcDay } from "../lib/costLedger/record.js";
import { buildTestApp } from "./helpers/buildTestApp.js";

describe("the share marker", () => {
  it("is on every link a share hands out", () => {
    for (const target of [
      { kind: "page" as const, path: "/facts/12", pronouns: "she/her" },
      { kind: "meme" as const, path: "/m/abc", slug: "abc" },
      { kind: "overhype" as const, path: "/o/xyz", slug: "xyz" },
    ]) {
      const url = canonicalShareUrl(target, "Dana");
      assert.ok(url, target.kind);
      assert.equal(new URL(url).searchParams.get("s"), "1", target.kind);
    }
  });
});

describe("POST /share/opened", () => {
  const today = utcDay(new Date());

  beforeEach(() => { __resetShareInviteGuardsForTests(); });
  after(async () => { await db.delete(shareLinkOpenDaysTable).where(inArray(shareLinkOpenDaysTable.day, [today])); });

  it("adds one to today's count and answers with nothing", async () => {
    const before = (await db.select().from(shareLinkOpenDaysTable)).find((r) => r.day === today)?.opens ?? 0;
    const res = await request(buildTestApp({ kind: "unauthenticated" }, shareRouter)).post("/api/share/opened");
    assert.equal(res.status, 204);
    const rows = await db.select().from(shareLinkOpenDaysTable);
    assert.equal(rows.find((r) => r.day === today)?.opens, before + 1);
    // Nothing but the day and the count exists to be stored.
    assert.deepEqual(Object.keys(rows[0]!).sort(), ["day", "opens"]);
  });

  it("refuses an address past its hourly limit", async () => {
    const app = buildTestApp({ kind: "unauthenticated" }, shareRouter);
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await request(app).post("/api/share/opened")).status;
    assert.equal(last, 429);
  });

  it("reads a window before the first counted day as not yet collected", async () => {
    assert.equal(await shareOpenDays({ from: "2000-01-01", to: "2000-01-07" }), null);
    const n = await shareOpenDays({ from: today, to: today });
    assert.ok(n === null || n >= 1);
  });
});
