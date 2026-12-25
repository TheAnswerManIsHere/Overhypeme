/**
 * Friend-link opens (launch Phase 13, increment 1):
 *  - every link a share route hands out carries the share marker: a fact page,
 *    an Overhype and an AI Image;
 *  - POST /share/opened adds one to today's count and stores nothing else;
 *  - it is rate-limited per address;
 *  - a window that starts before the first counted day reads null ("not yet
 *    collected"), never zero.
 */
import { describe, it, beforeEach, after, mock } from "node:test";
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
      { kind: "overhype" as const, path: "/o/abc", slug: "abc" },
      { kind: "ai_image" as const, path: "/i/xyz", slug: "xyz" },
    ]) {
      const url = canonicalShareUrl(target, "Dana");
      assert.ok(url, target.kind);
      assert.equal(new URL(url).searchParams.get("s"), "1", target.kind);
    }
  });
});

describe("POST /share/opened", () => {
  // Every UTC day a test may have counted under. The day is read when it is
  // needed, never once when this file loads: the route stamps the day of the
  // request, and a run that crosses midnight would otherwise look for the
  // count under yesterday (Issue #1875).
  const touched = new Set<string>();
  const nowDay = (): string => { const d = utcDay(new Date()); touched.add(d); return d; };

  /** The opens counted under the given days, in a snapshot of the table. */
  const opensOn = (rows: Array<{ day: string; opens: number }>, days: string[]): number =>
    rows.filter((r) => days.includes(r.day)).reduce((n, r) => n + r.opens, 0);

  /**
   * One open, counted across the day the test started in and the day its
   * request ended in: the row lands under whichever the route saw.
   */
  async function postOneOpen(): Promise<{ before: number; after: number; status: number }> {
    const startDay = nowDay();
    const snapshot = await db.select().from(shareLinkOpenDaysTable);
    const res = await request(buildTestApp({ kind: "unauthenticated" }, shareRouter)).post("/api/share/opened");
    const days = [...new Set([startDay, nowDay()])];
    return { before: opensOn(snapshot, days), after: opensOn(await db.select().from(shareLinkOpenDaysTable), days), status: res.status };
  }

  beforeEach(() => { __resetShareInviteGuardsForTests(); });
  after(async () => { await db.delete(shareLinkOpenDaysTable).where(inArray(shareLinkOpenDaysTable.day, [...touched])); });

  it("adds one to today's count and answers with nothing", async () => {
    const { before, after: afterOpens, status } = await postOneOpen();
    assert.equal(status, 204);
    assert.equal(afterOpens, before + 1);
    // Nothing but the day and the count exists to be stored.
    const rows = await db.select().from(shareLinkOpenDaysTable);
    assert.deepEqual(Object.keys(rows[0]!).sort(), ["day", "opens"]);
  });

  it("counts an open whose request crosses midnight UTC under the day the request saw", async () => {
    // Regression for Issue #1875: the clock is pinned 1 ms before midnight,
    // the test reads its day, and the clock passes midnight before the
    // request. Judging the count under the start day alone would miss it.
    mock.timers.enable({ apis: ["Date"], now: new Date(Date.UTC(2001, 2, 4, 23, 59, 59, 999)) });
    try {
      const startDay = utcDay(new Date());
      const snapshot = await db.select().from(shareLinkOpenDaysTable);
      mock.timers.tick(2);
      const res = await request(buildTestApp({ kind: "unauthenticated" }, shareRouter)).post("/api/share/opened");
      const endDay = utcDay(new Date());
      assert.equal(res.status, 204);
      assert.deepEqual([startDay, endDay], ["2001-03-04", "2001-03-05"]);
      const rows = await db.select().from(shareLinkOpenDaysTable);
      assert.equal(opensOn(rows, [endDay]), opensOn(snapshot, [endDay]) + 1, "stamped with the day of the request");
      assert.equal(opensOn(rows, [startDay, endDay]), opensOn(snapshot, [startDay, endDay]) + 1, "counted once across the two days");
      assert.equal(opensOn(rows, [startDay]), opensOn(snapshot, [startDay]), "a day read before the request alone would have missed it");
    } finally {
      mock.timers.reset();
      await db.delete(shareLinkOpenDaysTable).where(inArray(shareLinkOpenDaysTable.day, ["2001-03-04", "2001-03-05"]));
    }
  });

  it("refuses an address past its hourly limit", async () => {
    nowDay();
    const app = buildTestApp({ kind: "unauthenticated" }, shareRouter);
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await request(app).post("/api/share/opened")).status;
    assert.equal(last, 429);
    nowDay();
  });

  it("reads a window before the first counted day as not yet collected", async () => {
    assert.equal(await shareOpenDays({ from: "2000-01-01", to: "2000-01-07" }), null);
    const days = [...touched, nowDay()].sort();
    const n = await shareOpenDays({ from: days[0]!, to: days[days.length - 1]! });
    assert.ok(n === null || n >= 1);
  });
});
