/**
 * Explicit bounds on every admin input — the router walk
 * (docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md, increment 6, "Explicit bounds on
 * every admin input"; Testing Plan: "every admin handler refuses an
 * out-of-bounds input before doing work (the router walk)").
 *
 * The inventory is the mounted application's router stack, walked at test
 * time (helpers/adminRouteWalk.ts), so a route added later without a bounded
 * schema fails here because the walk finds it.
 *
 * Proven here, for every route under /api/admin of every method:
 *  - its handlers run `requireAdmin`, then `bounded(...)`, before anything else;
 *  - its schema bounds everything it accepts: path parameters (exactly the
 *    path's own), query and body — every number a minimum and a maximum, every
 *    string a maximum length, every list a maximum size, every object strict;
 *  - an administrator's out-of-bounds request is refused with 400 by that
 *    middleware, and across the whole walk nothing is written: no admin
 *    action, no job enqueued, no AI cost recorded, no ledger row;
 *  - a non-administrator still gets 401/403 first, never the bounds answer.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { count, eq } from "drizzle-orm";
import type { z } from "zod";
import { db, usersTable } from "@workspace/db";
import { adminActionsTable, aiCostRecordsTable, asyncJobsTable, creditLedgerTable, membershipHistoryTable, sessionsTable } from "@workspace/db/schema";

import { createApp } from "../app.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { OUT_OF_BOUNDS, arrayMax, defOf, intId, qInt, qPage, unboundedLeaves, unwrap, type BoundedHandler } from "../lib/adminInputBounds.js";
import { requireAdmin } from "../routes/admin.js";
import { adminRoutes, type WalkedRoute } from "./helpers/adminRouteWalk.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { joinBySeedInvite } from "./helpers/seedInvite.js";

const RUN = randomUUID().slice(0, 8);

const boundsOf = (r: WalkedRoute): BoundedHandler | undefined =>
  r.handlers.find((h) => "boundsSpec" in (h as object)) as BoundedHandler | undefined;
const pathParams = (p: string): string[] => [...p.matchAll(/[:*]([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]!);
const label = (r: WalkedRoute) => `${r.method} ${r.path}`;


/**
 * A value outside `schema`'s bounds: a string one past its maximum length, a
 * number one past its maximum, a list one past its maximum size, an object
 * with every key out of bounds plus a key it does not accept.
 */
function outOfBounds(schema: z.ZodType): unknown {
  const d = defOf(schema);
  const inner = unwrap(d);
  if (inner) return outOfBounds(inner);
  const s = schema as unknown as { maxLength?: number; maxValue?: number };
  switch (d.type) {
    case "string": return "x".repeat((s.maxLength ?? 0) + 1);
    case "number": return (s.maxValue ?? 0) + 1;
    case "array": return Array.from({ length: (arrayMax(d) ?? 0) + 1 }, () => outOfBounds(d.element as z.ZodType));
    case "pipe": {
      // A digit string piped into a number: well-formed digits one past the numeric maximum.
      const out = d.out as z.ZodType;
      const max = (out as unknown as { maxValue?: number }).maxValue;
      return defOf(out).type === "number" && max != null ? String(max + 1) : outOfBounds(d.in as z.ZodType);
    }
    case "object": {
      // Every field out of bounds; an object that accepts nothing gets a key it does not accept.
      const shape = d.shape as Record<string, z.ZodType>;
      const out: Record<string, unknown> = Object.keys(shape).length === 0 ? { __not_accepted__: "x" } : {};
      for (const [k, v] of Object.entries(shape)) out[k] = outOfBounds(v);
      return out;
    }
    case "union": return outOfBounds((d.options as z.ZodType[])[0]!);
    case "enum": case "literal": return "__not_an_option__";
    case "boolean": return "not-a-boolean";
    default: return "x";
  }
}

/** Query values travel as strings; numbers become their decimal text. */
function asQuery(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) out[k] = Array.isArray(val) ? String(val[0]) : String(val);
  return out;
}

function urlFor(r: WalkedRoute, spec: BoundedHandler["boundsSpec"]): string {
  const bad = outOfBounds(spec.params) as Record<string, unknown>;
  return r.path.replace(/[:*]([A-Za-z_][A-Za-z0-9_]*)/g, (_m, name: string) => encodeURIComponent(String(bad[name] ?? "x")));
}

describe("Explicit bounds on every admin input (the router walk)", () => {
  const app = createApp();
  const routes = adminRoutes(app);
  // One listener for the ~450 requests below, rather than one per supertest call.
  const server = app.listen(0);
  let adminSid = "";
  let memberSid = "";
  const ids = { admin: `t_bounds_admin_${RUN}`, member: `t_bounds_member_${RUN}` };

  before(async () => {
    await db.insert(usersTable).values([
      { id: ids.admin, email: `${ids.admin}@test.local`, membershipTier: "legendary", isAdmin: true, emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01" },
      { id: ids.member, email: `${ids.member}@test.local`, membershipTier: "registered", isAdmin: false, emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01" },
    ]);
    for (const id of [ids.admin, ids.member]) await acceptCurrentLegal(id);
    // Invited, or the invite-only gate refuses the member's writes and the admin check is never asked.
    await joinBySeedInvite(ids.member);
    adminSid = await createSession({ user: { id: ids.admin } as unknown as SessionData["user"], access_token: "t" }, ids.admin);
    memberSid = await createSession({ user: { id: ids.member } as unknown as SessionData["user"], access_token: "t" }, ids.member);
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const id of [ids.admin, ids.member]) {
      await db.delete(sessionsTable).where(eq(sessionsTable.userId, id));
      await db.delete(usersTable).where(eq(usersTable.id, id));
    }
  });

  it("finds every admin route: at least the 106 write routes the plan counted", () => {
    const writes = routes.filter((r) => r.method !== "GET");
    assert.ok(writes.length >= 106, `the walk found only ${writes.length} write routes; it has fallen behind the router`);
  });

  it("every admin route runs requireAdmin, then bounded(...), before anything else", () => {
    const wrong = routes.filter((r) => r.handlers[0] !== requireAdmin || r.handlers[1] !== boundsOf(r)).map(label);
    assert.deepEqual(wrong, []);
  });

  it("every admin route's schema bounds every input it accepts, and its path parameters are exactly the path's", () => {
    const problems: string[] = [];
    for (const r of routes) {
      const b = boundsOf(r);
      if (!b) continue; // reported by the test above
      const { params, query, body } = b.boundsSpec;
      problems.push(...[
        ...unboundedLeaves(params, "params"), ...unboundedLeaves(query, "query"), ...(body ? unboundedLeaves(body, "body") : []),
      ].map((p) => `${label(r)} ${p}`));
      const declared = Object.keys(defOf(params).shape as object).sort();
      const inPath = pathParams(r.path).sort();
      if (JSON.stringify(declared) !== JSON.stringify(inPath)) problems.push(`${label(r)} params declares [${declared}] but the path has [${inPath}]`);
    }
    assert.deepEqual(problems, []);
  });

  it("refuses an administrator's out-of-bounds request with 400 before any work, on every route", async () => {
    const tally = async () => JSON.stringify(await Promise.all([adminActionsTable, asyncJobsTable, aiCostRecordsTable, creditLedgerTable, membershipHistoryTable]
      .map(async (t) => (await db.select({ n: count() }).from(t))[0]!.n)));
    const before = await tally();
    const notRefused: string[] = [];
    for (const r of routes) {
      const b = boundsOf(r);
      if (!b) continue;
      const { query, body } = b.boundsSpec;
      const url = urlFor(r, b.boundsSpec);
      const q = asQuery(outOfBounds(query));
      const method = r.method.toLowerCase() as "get" | "post" | "put" | "patch" | "delete";
      let req = request(server)[method](url).query(q).set("authorization", `Bearer ${adminSid}`);
      if (method !== "get") req = req.send((body ? outOfBounds(body) : { __not_accepted__: "x" }) as object);
      const res = await req;
      if (res.status !== 400 || res.body?.code !== OUT_OF_BOUNDS) notRefused.push(`${label(r)} → ${res.status} ${JSON.stringify(res.body).slice(0, 160)}`);
    }
    assert.deepEqual(notRefused, []);
    assert.equal(await tally(), before, "an out-of-bounds request did work: a write, a job or a paid call landed");
  });

  it("still answers a non-administrator 401/403 first, never the bounds answer", async () => {
    const wrong: string[] = [];
    for (const r of routes) {
      const b = boundsOf(r);
      if (!b) continue;
      const method = r.method.toLowerCase() as "get" | "post" | "put" | "patch" | "delete";
      const res = await request(server)[method](urlFor(r, b.boundsSpec)).set("authorization", `Bearer ${memberSid}`);
      if (![401, 403].includes(res.status)) wrong.push(`${label(r)} → ${res.status}`);
    }
    assert.deepEqual(wrong, []);
  });

  // PR #1698 round 2: a number in a path or query string is plain decimal digits,
  // so the value the bound checks is the value every handler's parseInt reads.
  it("a numeric path or query value is plain digits, so the handler reads the value the bound checked", () => {
    const refused = ["1000000000e-3", "2147483647000e-3", "1e3", "0x10", "0b11", "0o17", "", "  ", " 5", "+5", "5.0", "-1", "1".repeat(16)];
    for (const schema of [intId, qPage, qInt(0, 100)]) {
      for (const v of refused) assert.equal(schema.safeParse(v).success, false, `${JSON.stringify(v)} must be refused`);
    }
    for (const [schema, v] of [[qPage, "1"], [qPage, "1000000"], [intId, "2147483647"], [qInt(0, 100), "0"], [intId, "007"]] as const) {
      assert.equal(schema.safeParse(v).success, true, `${v} must be accepted`);
      assert.equal(Number.parseInt(v, 10), Number(v));
    }
    assert.equal(qPage.safeParse("1000001").success, false);
    assert.equal(intId.safeParse("2147483648").success, false);
  });

  it("refuses a page written to pass as in-range, through the mounted app, before any work", async () => {
    for (const url of ["/api/admin/reviews?page=1000000000e-3", "/api/admin/reviews/2147483647000e-3", "/api/admin/reviews/0x10"]) {
      const res = await request(server).get(url).set("authorization", `Bearer ${adminSid}`);
      assert.equal(res.status, 400, `${url}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.code, OUT_OF_BOUNDS, url);
    }
  });
});
