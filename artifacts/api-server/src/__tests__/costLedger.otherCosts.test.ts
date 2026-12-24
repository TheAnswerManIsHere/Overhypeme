/**
 * Every other cost of the platform (launch Phase 11, increment 3; plan
 * docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md, *Every other cost of the
 * platform*, Testing Plan; Issue #1460).
 *
 * Invariants proved here:
 *  - counted once: an imported fal bill with an entered development
 *    allocation totals the bill; a mixed Replit bill allocates; an entered
 *    estimate is replaced by the bill that follows; a share changed this month
 *    leaves last month unchanged;
 *  - a recurring entry spreads over its days; a share applies;
 *  - an inventory row with no amount shows as missing, an ended entry as
 *    ended, a shared vendor with no share as missing one (and counts nothing);
 *    a vendor not used is never missing;
 *  - the Stripe account's own fees count only through a share, this app's
 *    own fees wholly;
 *  - the API refuses anything that would add to a read bill, an out-of-bounds
 *    amount, a bill with no end, and a share for an earlier month; it refuses
 *    a member; every write lands in the change log with who and before/after;
 *  - the report's net is revenue less the whole ledger, and a removed entry
 *    stops counting.
 *
 * Report days are in 2001 (entries inserted directly; the API refuses days
 * that early) and test users are "tcl-oc-…", so nothing here meets another
 * test's rows.
 */
import { describe, it, before, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { db } from "@workspace/db";
import {
  costLedgerChangesTable,
  revenueDailyTotalsTable,
  usersTable,
  vendorCostEntriesTable,
  vendorCostSharesTable,
} from "@workspace/db/schema";
import { and, eq, gte, like, lt } from "drizzle-orm";

import { VENDORS, type Vendor } from "../lib/costLedger/inventory.js";
import { foldLedger, type LedgerEntry, type LedgerInput, type LedgerShare } from "../lib/costLedger/ledger.js";
import { buildCostsReport } from "../lib/costLedger/report.js";
import { utcDay, utcDaysBetween } from "../lib/costLedger/record.js";
import { createApp } from "../app.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { joinBySeedInvite } from "./helpers/seedInvite.js";

const USER_PREFIX = "tcl-oc-";
const NOV = utcDaysBetween("2001-11-01", "2001-11-30");
const DEC = utcDaysBetween("2001-12-01", "2001-12-31");
const near = (a: number, b: number, msg?: string) => assert.ok(Math.abs(a - b) < 1e-6, `${msg ?? ""} expected ${b}, got ${a}`);

const v = (id: string): Vendor => VENDORS.find((x) => x.id === id)!;
let nextId = 1;
const entry = (e: Partial<LedgerEntry> & Pick<LedgerEntry, "vendor" | "entryType" | "amountUsd" | "startDay">): LedgerEntry => ({
  id: nextId++, category: v(e.vendor).category, label: "x", period: e.entryType === "bill" ? null : "month", endDay: null, ...e,
});

function fold(over: Partial<LedgerInput> & { vendors: readonly Vendor[] }) {
  return foldLedger({ days: NOV, today: "2002-01-01", entries: [], shares: [], ai: new Map(), stripe: new Map(), ...over });
}

describe("the ledger fold", () => {
  it("an imported fal bill with an entered development allocation totals the bill", () => {
    const ai = new Map(NOV.map((d) => [`fal|${d}`, { usd: 3, billed: true }]));
    const r = fold({ vendors: [v("fal")], ai, entries: [entry({ vendor: "fal", entryType: "allocation", category: "building", amountUsd: 30, startDay: "2001-11-01" })] });
    const fal = r.vendors[0]!;
    near(fal.totalUsd, 90, "the bill, not the bill plus the allocation");
    near(fal.byCategory.building, 30);
    near(fal.byCategory.running_variable, 60);
    assert.equal(fal.basisDays.bill, 30);
    assert.equal(fal.missing, null);
  });

  it("an allocation larger than the bill moves the whole bill and adds nothing", () => {
    const ai = new Map(NOV.map((d) => [`fal|${d}`, { usd: 1, billed: true }]));
    const r = fold({ vendors: [v("fal")], ai, entries: [entry({ vendor: "fal", entryType: "allocation", category: "building", amountUsd: 300, startDay: "2001-11-01" })] });
    near(r.vendors[0]!.totalUsd, 30);
    near(r.vendors[0]!.byCategory.building, 30);
  });

  it("a mixed Replit bill allocates the Agent to building", () => {
    const r = fold({
      vendors: [v("replit")],
      entries: [
        entry({ vendor: "replit", entryType: "bill", amountUsd: 120, startDay: "2001-11-01", endDay: "2001-11-30", category: "running_fixed" }),
        entry({ vendor: "replit", entryType: "allocation", amountUsd: 45, startDay: "2001-11-01", category: "building", label: "Agent" }),
      ],
    });
    const rep = r.vendors[0]!;
    near(rep.totalUsd, 120);
    near(rep.byCategory.building, 45);
    near(rep.byCategory.running_fixed, 75);
  });

  it("an entered estimate is replaced by the bill that follows, day by day", () => {
    const r = foldLedger({
      days: [...NOV, ...DEC], today: "2002-01-01", vendors: [v("resend")], shares: [], ai: new Map(), stripe: new Map(),
      entries: [
        entry({ vendor: "resend", entryType: "recurring", amountUsd: 20, startDay: "2001-11-01" }),
        entry({ vendor: "resend", entryType: "bill", amountUsd: 35, startDay: "2001-11-01", endDay: "2001-11-30" }),
      ],
    });
    const resend = r.vendors[0]!;
    near(resend.totalUsd, 35 + 20, "November is the bill alone; December is still the estimate");
    assert.equal(resend.basisDays.bill, 30);
    assert.equal(resend.basisDays.entered, 31);
    for (const d of NOV) near(r.perDay.get(d)!, 35 / 30);
  });

  it("a recurring entry spreads over its days, and a year's over the year", () => {
    const r = foldLedger({
      days: DEC, today: "2002-01-01", vendors: [v("sentry"), v("domain")], shares: [], ai: new Map(), stripe: new Map(),
      entries: [
        entry({ vendor: "sentry", entryType: "recurring", amountUsd: 31, startDay: "2001-12-16" }),
        entry({ vendor: "domain", entryType: "recurring", period: "year", amountUsd: 365, startDay: "2001-01-01" }),
      ],
    });
    near(r.vendors[0]!.totalUsd, 16, "a dollar a day from the 16th");
    near(r.vendors[1]!.totalUsd, 31, "a dollar a day all month");
    assert.equal(r.vendors[0]!.missing?.reason, "gap");
    assert.equal(r.vendors[0]!.missing?.days, 15);
    near(r.perDay.get("2001-12-20")!, 2);
  });

  it("a share changed this month leaves last month unchanged", () => {
    const r = foldLedger({
      days: [...NOV, ...DEC], today: "2002-01-01", vendors: [v("cloudflare")], ai: new Map(), stripe: new Map(),
      entries: [entry({ vendor: "cloudflare", entryType: "recurring", amountUsd: 30, startDay: "2001-11-01" })],
      shares: [{ vendor: "cloudflare", fromDay: "2001-12-01", percent: 50 }],
    });
    near(r.vendors[0]!.totalUsd, 30 + 15);
    assert.equal(r.vendors[0]!.sharePercent, 50);
    for (const d of NOV) near(r.perDay.get(d)!, 1);
  });

  it("a shared vendor counts nothing until its share is set, and says so", () => {
    const shared = fold({ vendors: [v("github")], entries: [entry({ vendor: "github", entryType: "recurring", amountUsd: 30, startDay: "2001-11-01" })] });
    near(shared.vendors[0]!.totalUsd, 0);
    assert.deepEqual(shared.vendors[0]!.missing, { reason: "no_share", days: 30, since: "2001-11-01" });
    const set = fold({
      vendors: [v("github")],
      entries: [entry({ vendor: "github", entryType: "recurring", amountUsd: 30, startDay: "2001-11-01" })],
      shares: [{ vendor: "github", fromDay: "2001-11-01", percent: 20 }],
    });
    near(set.vendors[0]!.totalUsd, 6);
    assert.equal(set.vendors[0]!.missing, null);
  });

  it("the Stripe account's own fees count only through a share; this app's fees wholly", () => {
    const stripe = new Map(NOV.map((d) => [d, { appUsd: 1, accountUsd: 2 }]));
    const noShare = fold({ vendors: [v("stripe")], stripe });
    near(noShare.vendors[0]!.totalUsd, 30);
    assert.equal(noShare.vendors[0]!.missing?.reason, "no_share");
    const withShare = fold({ vendors: [v("stripe")], stripe, shares: [{ vendor: "stripe", fromDay: "2001-11-16", percent: 25 }] });
    near(withShare.vendors[0]!.totalUsd, 30 + 15 * 2 * 0.25, "the share applies from its own day only");
  });

  it("marks an inventory row with no amount missing, an ended entry ended, and never a vendor not in use", () => {
    const r = foldLedger({
      days: DEC, today: "2001-12-20", vendors: [v("posthog"), v("pushover"), v("anthropic"), v("apple")], shares: [], ai: new Map(), stripe: new Map(),
      entries: [entry({ vendor: "pushover", entryType: "recurring", amountUsd: 5, startDay: "2001-11-01", endDay: "2001-12-10" })],
    });
    const [posthog, pushover, anthropic, apple] = r.vendors;
    assert.deepEqual(posthog!.missing, { reason: "no_entry", days: 20, since: "2001-12-01" }, "only days up to today");
    assert.equal(pushover!.missing?.reason, "ended");
    assert.equal(pushover!.missing?.since, "2001-12-11");
    assert.equal(anthropic!.missing, null);
    assert.equal(apple!.missing?.reason, "no_entry");
  });

  it("counts only days up to today, each still at its month's or bill's rate (PR #1463 round 1, 4774375942)", () => {
    const r = foldLedger({
      days: DEC, today: "2001-12-02", vendors: [v("sentry"), v("resend"), v("replit")], shares: [], ai: new Map(), stripe: new Map(),
      entries: [
        entry({ vendor: "sentry", entryType: "recurring", amountUsd: 31, startDay: "2001-12-01" }),
        entry({ vendor: "resend", entryType: "bill", amountUsd: 62, startDay: "2001-12-01", endDay: "2001-12-31" }),
        entry({ vendor: "replit", entryType: "recurring", amountUsd: 62, startDay: "2001-12-01" }),
        entry({ vendor: "replit", entryType: "allocation", category: "building", amountUsd: 31, startDay: "2001-12-01" }),
      ],
    });
    near(r.vendors[0]!.totalUsd, 2, "$31 a month is $2 by the 2nd, not $31");
    near(r.vendors[1]!.totalUsd, 4, "a bill spread over the month, two days of it");
    near(r.vendors[2]!.byCategory.building, 2);
    near(r.vendors[2]!.byCategory.running_fixed, 2);
    near(r.totalUsd, 10, "2 + 4 + Replit's 4");
    near([...r.perDay.values()].reduce((a, b) => a + b, 0), r.totalUsd, "the days and the total agree");
    near(r.perDay.get("2001-12-20")!, 0);
  });

  it("gives a wholly future period no spending and no error", () => {
    const r = foldLedger({
      days: DEC, today: "2001-11-15", vendors: VENDORS, shares: [{ vendor: "github", fromDay: "2001-11-01", percent: 50 }], ai: new Map(), stripe: new Map(),
      entries: [entry({ vendor: "sentry", entryType: "recurring", amountUsd: 31, startDay: "2001-11-01" })],
    });
    near(r.totalUsd, 0);
    assert.ok(r.vendors.every((x) => x.missing == null && x.totalUsd === 0));
    assert.equal(r.vendors.find((x) => x.id === "github")!.sharePercent, 50);
  });

  it("keeps Claude and ChatGPT as two line items, each with its own share (UAT of PR #1463)", () => {
    const r = fold({
      vendors: [v("claude"), v("chatgpt")],
      entries: [
        entry({ vendor: "claude", entryType: "recurring", amountUsd: 30, startDay: "2001-11-01" }),
        entry({ vendor: "chatgpt", entryType: "recurring", amountUsd: 30, startDay: "2001-11-01" }),
      ],
      shares: [{ vendor: "claude", fromDay: "2001-11-01", percent: 50 }, { vendor: "chatgpt", fromDay: "2001-11-01", percent: 20 }],
    });
    near(r.vendors[0]!.byCategory.building, 15);
    near(r.vendors[1]!.byCategory.building, 6);
    assert.equal(v("chatgpt").name, "ChatGPT (with Codex)");
    assert.equal(VENDORS.some((x) => x.id === "agent_tools"), false);
  });

  it("totals every category across vendors, and per day", () => {
    const ai = new Map(NOV.map((d) => [`openai|${d}`, { usd: 2, billed: false }]));
    const r = fold({ vendors: [v("openai"), v("claude")], ai,
      entries: [entry({ vendor: "claude", entryType: "recurring", amountUsd: 300, startDay: "2001-11-01" })],
      shares: [{ vendor: "claude", fromDay: "2001-11-01", percent: 50 }] as LedgerShare[] });
    near(r.byCategory.running_variable, 60);
    near(r.byCategory.building, 150);
    near(r.totalUsd, 210);
    near(r.perDay.get("2001-11-05")!, 7);
    assert.equal(r.vendors[0]!.basisDays.record, 30);
  });
});

async function clean(): Promise<void> {
  await db.delete(vendorCostEntriesTable).where(like(vendorCostEntriesTable.createdBy, `${USER_PREFIX}%`));
  await db.delete(vendorCostEntriesTable).where(eq(vendorCostEntriesTable.label, "tcl-oc"));
  await db.delete(vendorCostSharesTable).where(like(vendorCostSharesTable.setBy, `${USER_PREFIX}%`));
  await db.delete(costLedgerChangesTable).where(like(costLedgerChangesTable.actorId, `${USER_PREFIX}%`));
  await db.delete(revenueDailyTotalsTable).where(and(gte(revenueDailyTotalsTable.day, "2001-01-01"), lt(revenueDailyTotalsTable.day, "2002-01-01")));
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
}

describe("entering costs and shares", () => {
  before(clean);
  afterEach(clean);

  async function sid(isAdmin: boolean): Promise<{ id: string; token: string }> {
    const id = `${USER_PREFIX}${randomUUID()}`;
    await db.insert(usersTable).values({ id, email: `${id}@test.local`, emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), isAdmin, dateOfBirth: "1990-01-01" });
    await acceptCurrentLegal(id);
    return { id, token: await createSession({ user: { id } as unknown as SessionData["user"], access_token: "t" }, id) };
  }
  // The month is read inside each test, never once when this file loads: the
  // server judges a month against the day of the request, and a run that
  // crosses a month boundary would otherwise send last month (Issue #1875).
  const currentMonth = (): string => utcDay(new Date()).slice(0, 7);

  it("adds, changes, ends and removes an entered cost, logging each with who and before/after", async () => {
    const app = createApp();
    const thisMonth = currentMonth();
    const admin = await sid(true);
    const auth = { authorization: `Bearer ${admin.token}` };
    const added = await request(app).post("/api/admin/costs/entries").set(auth)
      .send({ vendor: "sentry", entryType: "recurring", label: "Team plan", amountUsd: 26.004, period: "month", startDay: `${thisMonth}-01` });
    assert.equal(added.status, 200, JSON.stringify(added.body));
    assert.equal(added.body.amountUsd, "26.00");
    assert.equal(added.body.category, "running_fixed", "the vendor's own category by default");
    const id = added.body.id as number;

    const changed = await request(app).patch(`/api/admin/costs/entries/${id}`).set(auth).send({ amountUsd: 29 });
    assert.equal(changed.status, 200);
    assert.equal(changed.body.amountUsd, "29.00");

    const ended = await request(app).post(`/api/admin/costs/entries/${id}/end`).set(auth).send({ endDay: `${thisMonth}-15` });
    assert.equal(ended.status, 200);
    assert.equal(ended.body.endDay, `${thisMonth}-15`);

    const removed = await request(app).delete(`/api/admin/costs/entries/${id}`).set(auth);
    assert.equal(removed.status, 200);
    const [row] = await db.select().from(vendorCostEntriesTable).where(eq(vendorCostEntriesTable.id, id));
    assert.ok(row!.removedAt, "kept, hidden");
    const again = await request(app).patch(`/api/admin/costs/entries/${id}`).set(auth).send({ amountUsd: 1 });
    assert.equal(again.status, 404);

    const log = await db.select().from(costLedgerChangesTable).where(eq(costLedgerChangesTable.entryId, id)).orderBy(costLedgerChangesTable.id);
    assert.deepEqual(log.map((l) => l.action), ["entry_added", "entry_changed", "entry_ended", "entry_removed"]);
    assert.ok(log.every((l) => l.actorId === admin.id));
    assert.equal((log[1]!.before as { amountUsd: string }).amountUsd, "26.00");
    assert.equal((log[1]!.after as { amountUsd: string }).amountUsd, "29.00");
  });

  it("refuses what would add to a read bill, out-of-bounds amounts, a bill with no end, and an unknown vendor", async () => {
    const app = createApp();
    const thisMonth = currentMonth();
    const auth = { authorization: `Bearer ${(await sid(true)).token}` };
    const post = (body: object) => request(app).post("/api/admin/costs/entries").set(auth).send(body);
    const base = { label: "x", amountUsd: 10, period: "month", startDay: `${thisMonth}-01` };
    const cases: Array<[object, RegExp]> = [
      [{ ...base, vendor: "fal", entryType: "recurring" }, /only divide that bill/],
      [{ ...base, vendor: "stripe", entryType: "recurring" }, /only divide that bill/],
      [{ ...base, vendor: "resend", entryType: "recurring", amountUsd: -1 }, /negative/],
      [{ ...base, vendor: "resend", entryType: "recurring", amountUsd: 2_000_000 }, /at most/],
      [{ ...base, vendor: "resend", entryType: "recurring", amountUsd: "ten" }, /number of dollars/],
      [{ ...base, vendor: "resend", entryType: "bill", period: undefined }, /last day it covers/],
      [{ ...base, vendor: "resend", entryType: "bill", period: undefined, endDay: "2030-01-01" }, /at most 366 days|no later than/],
      [{ ...base, vendor: "resend", entryType: "recurring", period: undefined }, /per month or per year/],
      [{ ...base, vendor: "acme", entryType: "recurring" }, /not in the inventory/],
      [{ ...base, vendor: "anthropic", entryType: "recurring" }, /not used/],
      [{ ...base, vendor: "resend", entryType: "recurring", startDay: "2001-02-30" }, /does not exist/],
      [{ ...base, vendor: "resend", entryType: "recurring", endDay: "2020-01-01" }, /before the first/],
      [{ ...base, vendor: "resend", entryType: "recurring", extra: 1 }, /./],
    ];
    for (const [body, why] of cases) {
      const res = await post(body);
      assert.equal(res.status, 400, `${JSON.stringify(body)} → ${res.status} ${JSON.stringify(res.body)}`);
      assert.match(res.body.error, why);
    }
    const allocation = await post({ ...base, vendor: "fal", entryType: "allocation", category: "building", label: "Development runs" });
    assert.equal(allocation.status, 200, "an allocation divides fal's bill");
    assert.equal(await db.$count(vendorCostEntriesTable, like(vendorCostEntriesTable.createdBy, `${USER_PREFIX}%`)), 1, "only the allocation was written");
  });

  it("sets a share from this month on, never for an earlier month, and replaces the same month's", async () => {
    const app = createApp();
    const thisMonth = currentMonth();
    const admin = await sid(true);
    const auth = { authorization: `Bearer ${admin.token}` };
    const last = new Date();
    last.setUTCDate(1);
    last.setUTCMonth(last.getUTCMonth() - 1);
    const refused = await request(app).put("/api/admin/costs/shares").set(auth).send({ vendor: "stripe", percent: 40, fromMonth: utcDay(last).slice(0, 7) });
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /never rewrites an earlier month/);
    assert.equal((await request(app).put("/api/admin/costs/shares").set(auth).send({ vendor: "stripe", percent: 140, fromMonth: thisMonth })).status, 400);
    const first = await request(app).put("/api/admin/costs/shares").set(auth).send({ vendor: "stripe", percent: 40, fromMonth: thisMonth });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.fromDay, `${thisMonth}-01`);
    const second = await request(app).put("/api/admin/costs/shares").set(auth).send({ vendor: "stripe", percent: 35, fromMonth: thisMonth });
    assert.equal(second.status, 200);
    const rows = await db.select().from(vendorCostSharesTable).where(eq(vendorCostSharesTable.vendor, "stripe"));
    assert.equal(rows.filter((r) => r.fromDay === `${thisMonth}-01`).length, 1);
    assert.equal(rows.find((r) => r.fromDay === `${thisMonth}-01`)!.percent, "35.00");
    const log = await db.select().from(costLedgerChangesTable).where(and(eq(costLedgerChangesTable.actorId, admin.id), eq(costLedgerChangesTable.action, "share_set")));
    assert.equal(log.length, 2);
    assert.deepEqual(log.find((l) => l.before)!.before, { fromDay: `${thisMonth}-01`, percent: "40.00" });
  });

  it("refuses a member every write", async () => {
    const app = createApp();
    const member = await sid(false);
    // Invited, or the invite-only gate answers 403 first and the admin check is never asked.
    await joinBySeedInvite(member.id);
    const auth = { authorization: `Bearer ${member.token}` };
    assert.equal((await request(app).post("/api/admin/costs/entries").set(auth).send({})).status, 403);
    assert.equal((await request(app).patch("/api/admin/costs/entries/1").set(auth).send({})).status, 403);
    assert.equal((await request(app).post("/api/admin/costs/entries/1/end").set(auth).send({})).status, 403);
    assert.equal((await request(app).delete("/api/admin/costs/entries/1").set(auth)).status, 403);
    assert.equal((await request(app).put("/api/admin/costs/shares").set(auth).send({})).status, 403);
  });

  it("the report's net is revenue less the whole ledger, and a removed entry stops counting", async () => {
    await db.insert(revenueDailyTotalsTable).values({ day: "2001-06-10", livemode: false, currency: "usd", charges: 1, grossMinor: 10_000, refundsMinor: 0, disputesMinor: 0, appFeesMinor: 300, accountFeesMinor: 400 });
    const [cf] = await db.insert(vendorCostEntriesTable).values({ vendor: "cloudflare", entryType: "recurring", category: "running_fixed", label: "tcl-oc", amountUsd: "30.00", period: "month", startDay: "2001-06-01" }).returning();
    await db.insert(vendorCostEntriesTable).values({ vendor: "resend", entryType: "bill", category: "running_fixed", label: "tcl-oc", amountUsd: "15.00", period: null, startDay: "2001-06-01", endDay: "2001-06-30" });
    const period = { from: "2001-06-01", to: "2001-06-30" };
    const report = await buildCostsReport(period, new Date("2001-07-15T00:00:00Z"));
    const by = (id: string) => report.ledger.vendors.find((x) => x.id === id)!;
    near(by("cloudflare").totalUsd, 30);
    near(by("resend").totalUsd, 15);
    near(by("stripe").totalUsd, 3, "this app's fees; the account's own wait for a share");
    assert.equal(by("stripe").missing?.reason, "no_share");
    assert.equal(by("sentry").missing?.reason, "no_entry");
    near(report.ledger.totalUsd, 48 + report.ai.topLineUsd);
    near(report.netUsd!, 100 - report.ledger.totalUsd);
    near(report.days.reduce((a, d) => a + d.costUsd, 0), report.ledger.totalUsd);
    assert.ok(report.entries.some((e) => e.id === cf!.id));

    await db.update(vendorCostEntriesTable).set({ removedAt: new Date() }).where(eq(vendorCostEntriesTable.id, cf!.id));
    const after = await buildCostsReport(period, new Date("2001-07-15T00:00:00Z"));
    near(after.ledger.vendors.find((x) => x.id === "cloudflare")!.totalUsd, 0);
    assert.ok(!after.entries.some((e) => e.id === cf!.id));
  });
});
