/**
 * Operations watch, Phase 1 (Issue #1982; plan `docs/plans/PLAN_OPS_CANARY.md`,
 * Testing Plan): the Stripe heartbeat, the development probe and the canary
 * part of the health verdict, each driven through injected dependencies with
 * a clock, an in-memory Stripe account and an in-memory record, so every
 * invariant and its negative case runs without a network or a database. The
 * signed-delivery path end to end, against the database and the fake driver,
 * is `deliveryChecks.delivery.test.ts`.
 */
import { describe, it, before, after, beforeEach } from "node:test";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import type Stripe from "stripe";
import type { DeliveryCheckResult } from "@workspace/db/schema";
import {
  runHeartbeat,
  __forgetReportedForTests,
  type Completion,
  type HeartbeatDeps,
  type HeartbeatStripe,
} from "../lib/deliveryChecks/heartbeat.js";
import { isDeliveryCheckEvent } from "../lib/deliveryChecks/table.js";
import { classifyProbe, knock, readDevCanary, runProbe, type HttpReading, type ProbeDeps } from "../lib/deliveryChecks/probe.js";
import { canaryHealth, canaryHealthy, isOverdue, raiseStoppedReports, wakeAllowanceEnds, __forgetStoppedForTests } from "../lib/deliveryChecks/health.js";
import {
  CANARY_ATTEMPT_KEY,
  CANARY_MARKER_KEY,
  DEV_SITE_BASE_URL,
  WAKE_ALLOWANCE_MS,
  previousAttemptId,
  attemptIdFor,
} from "../lib/deliveryChecks/table.js";
import type { DeliveryCheckPatch } from "../lib/deliveryChecks/record.js";
import { STRIPE_APP_TAG } from "../lib/stripeAppTag.js";

const here = dirname(fileURLToPath(import.meta.url));
const MIN = 60_000;
const OWN_URL = "https://site.example/api/stripe/webhook";
const ACCOUNT = "acct_isolated_fixture";

// ─── An in-memory Stripe account ─────────────────────────────────────────────

function memStripe() {
  const s = {
    accountId: ACCOUNT,
    controller: "account" as string,
    endpoints: [{ id: "we_own", url: OWN_URL, status: "enabled" }] as Array<{ id: string; url: string; status: string }>,
    destinations: [{ id: "we_own", status: "enabled", type: "webhook_endpoint" }] as Array<{ id: string; status: string; type: string }>,
    customers: new Map<string, Stripe.Customer>(),
    events: [] as Stripe.Event[],
    keys: new Map<string, string>(),
    writes: 0,
    failUpdate: false,
    failEndpointList: false,
    clock: 0,
  };
  let n = 0;
  const client = {
    accounts: { retrieve: async () => ({ id: s.accountId, controller: { type: s.controller } }) },
    customers: {
      search: async ({ query }: { query: string }) => {
        const m = /^metadata\['([^']+)'\]:'([^']*)'$/.exec(query)!;
        return { data: [...s.customers.values()].filter((c) => c.metadata[m[1]!] === m[2]) };
      },
      create: async (p: { metadata: Record<string, string> }, o: { idempotencyKey: string }) => {
        const replay = s.keys.get(o.idempotencyKey);
        if (replay) return s.customers.get(replay)!;
        s.writes++;
        const c = { id: `cus_${++n}`, created: n, metadata: { ...p.metadata } } as unknown as Stripe.Customer;
        s.customers.set(c.id, c);
        s.keys.set(o.idempotencyKey, c.id);
        return c;
      },
      update: async (id: string, p: { metadata: Record<string, string> }, o: { idempotencyKey: string }) => {
        if (s.failUpdate) throw new Error("Stripe is down");
        const c = s.customers.get(id)!;
        if (s.keys.has(o.idempotencyKey)) return c;
        s.writes++;
        s.keys.set(o.idempotencyKey, id);
        c.metadata = { ...c.metadata, ...p.metadata };
        s.events.unshift({
          id: `evt_${++n}`, type: "customer.updated", created: Math.floor(s.clock / 1000),
          data: { object: JSON.parse(JSON.stringify(c)) },
        } as unknown as Stripe.Event);
        return c;
      },
    },
    events: {
      list: async (p: { created: { gte: number } }) => ({ data: s.events.filter((e) => e.created >= p.created.gte), has_more: false }),
    },
    webhookEndpoints: {
      list: async () => {
        if (s.failEndpointList) throw new Error("rate limited");
        return { data: s.endpoints, has_more: false };
      },
    },
    v2: { core: { eventDestinations: { list: async () => ({ data: s.destinations, next_page_url: null }) } } },
  } as unknown as HeartbeatStripe;
  return { s, client };
}

// ─── A harness around runHeartbeat ───────────────────────────────────────────

function harness(opts: { env?: "production" | "development"; startedAt?: Date } = {}) {
  const { s, client } = memStripe();
  const h = {
    s,
    now: new Date("2026-12-17T10:00:00Z"),
    record: null as DeliveryCheckResult | null,
    readFails: false,
    writeFails: false,
    /** A write that never completes: a stalled database. */
    writeHangs: false,
    liveMode: false,
    established: true,
    audit: new Map<string, Completion>(),
    reports: [] as Array<{ source: string; detail: Record<string, unknown> }>,
    deps: null as unknown as HeartbeatDeps,
  };
  h.deps = {
    now: () => h.now,
    environment: opts.env ?? "production",
    processStartedAt: opts.startedAt ?? new Date("2026-12-17T09:00:00Z"),
    stripe: async () => ({ client, liveMode: h.liveMode }),
    expectedAccountId: () => ACCOUNT,
    ownEndpoint: async () => ({ ok: true, endpointId: "we_own", url: OWN_URL }),
    isolationEstablished: () => h.established,
    read: async () => {
      if (h.readFails) throw new Error("database unavailable");
      return h.record ? { ...h.record } : null;
    },
    write: async (patch: DeliveryCheckPatch) => {
      if (h.writeHangs) return new Promise<boolean>(() => {});
      if (h.writeFails) return false;
      h.record = { ...(h.record ?? ({ checkId: "stripe_heartbeat", status: "never", failing: false } as DeliveryCheckResult)), ...patch };
      return true;
    },
    completion: async (id) => h.audit.get(id) ?? "none",
    report: (source, detail) => h.reports.push({ source, detail }),
  };
  const at = (iso: string) => {
    h.now = new Date(iso);
    s.clock = h.now.getTime();
  };
  const run = () => runHeartbeat(h.deps);
  /** Stripe's newest event, marked as arrived by the route given. */
  const arrive = (how: Completion = "delivered") => h.audit.set(s.events[0]!.id, how);
  return { h, s, at, run, arrive };
}

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("deliveryChecks", () => {
beforeEach(() => {
  __forgetReportedForTests();
  __forgetStoppedForTests();
});

describe("the heartbeat passes only on its own attempt's event arriving as a delivery", () => {
  it("passes on the early look when this hour's event arrived as a signed delivery", async () => {
    const { h, s, at, run, arrive } = harness();
    at("2026-12-17T10:00:00Z");
    const first = await run();
    assert.equal(first.outcome.kind, "pending");
    assert.equal(first.followUpMs, 3 * MIN);
    assert.equal(s.events.length, 1);
    assert.equal((s.events[0]!.data.object as Stripe.Customer).metadata[CANARY_ATTEMPT_KEY], "production:2026-12-17T10Z");
    arrive();
    at("2026-12-17T10:03:00Z");
    const second = await run();
    assert.equal(second.outcome.kind, "passed");
    assert.equal(h.record!.status, "passing");
    assert.equal(h.record!.failing, false);
    assert.deepEqual(h.reports, []);
  });

  it("before the threshold, a missing delivery is still pending; at fifteen minutes it fails and rings", async () => {
    const { h, at, run } = harness();
    at("2026-12-17T10:00:00Z");
    await run();
    at("2026-12-17T10:03:00Z");
    const early = await run();
    assert.equal(early.outcome.kind, "pending");
    assert.equal(early.followUpMs, 12 * MIN);
    assert.equal(h.record!.failing, false, "an early look never concludes a failure");
    at("2026-12-17T10:15:00Z");
    const final = await run();
    assert.equal(final.outcome.kind, "failed");
    assert.equal(h.record!.failing, true);
    assert.deepEqual(h.reports.map((r) => r.source), ["canary_production"]);
    assert.match(String(h.reports[0]!.detail.reason), /did not arrive at this site within 15 minutes/);
  });

  it("an event that was only replayed by an admin fails", async () => {
    const { h, at, run, arrive } = harness();
    at("2026-12-17T10:00:00Z");
    await run();
    arrive("replay_only");
    at("2026-12-17T10:15:00Z");
    assert.equal((await run()).outcome.kind, "failed");
    assert.match(h.record!.reason!, /only as an admin's replay/);
  });

  it("an earlier hour's success never satisfies a later attempt", async () => {
    const { h, at, run, arrive } = harness();
    at("2026-12-17T10:00:00Z");
    await run();
    arrive();
    at("2026-12-17T10:03:00Z");
    assert.equal((await run()).outcome.kind, "passed");
    at("2026-12-17T11:00:00Z");
    assert.equal((await run()).outcome.kind, "pending");
    at("2026-12-17T11:15:00Z");
    assert.equal((await run()).outcome.kind, "failed", "10:00's delivered event is not 11:00's");
    assert.equal(h.record!.failing, true);
  });

  it("a send Stripe refuses fails the attempt at once and rings", async () => {
    const { h, s, at, run } = harness();
    s.failUpdate = true;
    at("2026-12-17T10:00:00Z");
    const r = await run();
    assert.equal(r.outcome.kind, "failed");
    assert.match(h.record!.reason!, /Stripe refused this hour's change/);
    assert.equal(h.reports.length, 1);
  });

  it("evidence that cannot be read fails at the threshold", async () => {
    const { h, at, run } = harness();
    at("2026-12-17T10:00:00Z");
    await run();
    h.deps.completion = async () => {
      throw new Error("audit unreadable");
    };
    at("2026-12-17T10:15:00Z");
    assert.equal((await run()).outcome.kind, "failed");
    assert.match(h.record!.reason!, /record of received webhooks/);
  });
});

describe("an attempt the check could not record (round 1, Astra)", () => {
  it("a sent attempt whose record write fails is failed and rung at once, not lost to the next hour", async () => {
    const x = harness();
    x.h.writeFails = true;
    x.at("2026-12-17T10:58:00Z");
    const r = await x.run();
    assert.equal(x.s.events.length > 0, true, "the event was sent");
    assert.equal(r.outcome.kind, "failed");
    assert.match((r.outcome as { reason: string }).reason, /could not save that it did/);
    assert.equal(x.h.reports.length, 1);
  });
});

describe("one event per scheduled hour", () => {
  it("concurrent instances and a retry in the same hour make one Stripe event", async () => {
    const { s, at, run } = harness();
    at("2026-12-17T10:00:00Z");
    await Promise.all([run(), run(), run()]);
    at("2026-12-17T10:01:00Z");
    await run();
    assert.equal(s.events.length, 1);
    assert.equal(s.customers.size, 1, "one canary customer, however many instances ask");
  });

  it("an attempt whose record write was lost is re-sent under the same key: still one event, and it is judged", async () => {
    const { h, s, at, run, arrive } = harness();
    at("2026-12-17T10:00:00Z");
    h.writeFails = true;
    await run();
    h.writeFails = false;
    at("2026-12-17T10:05:00Z");
    await run();
    assert.equal(s.events.length, 1);
    arrive();
    at("2026-12-17T10:08:00Z");
    assert.equal((await run()).outcome.kind, "passed");
  });

  it("an attempt judged this hour waits for the next hour", async () => {
    const { s, at, run, arrive } = harness();
    at("2026-12-17T10:00:00Z");
    await run();
    arrive();
    at("2026-12-17T10:03:00Z");
    await run();
    at("2026-12-17T10:40:00Z");
    assert.equal((await run()).outcome.kind, "nothing_due");
    assert.equal(s.events.length, 1);
  });
});

describe("restart and sleep", () => {
  it("production judges an outstanding attempt across a restart, and an unestablished outcome fails", async () => {
    const { h, at, run } = harness({ env: "production", startedAt: new Date("2026-12-17T10:10:00Z") });
    at("2026-12-17T10:00:00Z");
    await run();
    at("2026-12-17T10:20:00Z");
    assert.equal((await run()).outcome.kind, "failed");
    assert.equal(h.reports.length, 1);
  });

  it("a development attempt interrupted by sleep is not judged, rings nothing and clears no failure", async () => {
    const { h, at, run } = harness({ env: "development" });
    at("2026-12-17T09:00:00Z");
    await run();
    at("2026-12-17T09:15:00Z");
    await run(); // fails: a failure is standing
    assert.equal(h.record!.failing, true);
    h.reports.length = 0;
    at("2026-12-17T10:00:00Z");
    await run(); // 10:00's attempt is sent, then the app sleeps
    h.deps.processStartedAt = new Date("2026-12-17T11:30:00Z");
    at("2026-12-17T11:32:00Z");
    const writes: string[] = [];
    const write = h.deps.write;
    h.deps.write = async (patch) => {
      if (patch.status) writes.push(patch.status);
      return write(patch);
    };
    await run();
    assert.equal(writes[0], "interrupted", "10:00's attempt is not judged");
    assert.equal(h.record!.failing, true, "an interrupted attempt clears nothing");
    assert.equal(h.record!.lastFailedAttemptId, "development:2026-12-17T09Z");
    assert.equal(h.reports.length, 0, "sleep is not a broken webhook");
  });

  it("development keeps a signed completion recorded before it slept", async () => {
    const { h, at, run, arrive } = harness({ env: "development" });
    at("2026-12-17T10:00:00Z");
    await run();
    arrive();
    h.deps.processStartedAt = new Date("2026-12-17T11:00:00Z");
    at("2026-12-17T11:02:00Z");
    await run();
    assert.equal(h.record!.lastPassAttemptId, "development:2026-12-17T10Z");
  });

  it("a lost outstanding attempt (the record unreadable) fails and rings", async () => {
    const { h, at, run } = harness();
    at("2026-12-17T10:00:00Z");
    await run();
    h.readFails = true;
    at("2026-12-17T10:15:00Z");
    assert.equal((await run()).outcome.kind, "failed");
    assert.equal(h.reports.length, 1);
  });
});

describe("the isolation gate: nothing is created or sent unless only this site can receive it", () => {
  const refused = async (setup: (x: ReturnType<typeof harness>) => void, pattern: RegExp) => {
    const x = harness();
    setup(x);
    x.at("2026-12-17T10:00:00Z");
    const r = await x.run();
    assert.equal(r.outcome.kind, "failed");
    assert.match(x.h.record!.reason!, pattern);
    assert.equal(x.s.writes, 0, "no customer created and no event sent");
    assert.equal(x.h.reports.length, 1, "a refusal is a named check failure");
    assert.match(x.h.record!.isolationDetail!, /^refused: /, "the refusal's diagnostic is kept, on the failure's own save");
  };

  it("a refusal rings while the database is stalled: no write stands between it and its report (round 1, 4958036954)", async () => {
    const x = harness();
    x.s.controller = "application";
    x.h.writeHangs = true;
    x.at("2026-12-17T10:00:00Z");
    void x.run();
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    assert.equal(x.h.reports.length, 1, "reported before any write completes");
    assert.equal(x.s.writes, 0);
  });

  it("another enabled webhook endpoint", () => refused((x) => x.s.endpoints.push({ id: "we_other", url: "https://elsewhere.example/hook", status: "enabled" }), /another webhook destination/));
  it("another event destination in Stripe's newer list", () => refused((x) => x.s.destinations.push({ id: "ed_bridge", status: "enabled", type: "amazon_eventbridge" }), /ed_bridge/));
  it("an endpoint list that cannot be read", () => refused((x) => { x.s.failEndpointList = true; }, /list of webhook destinations in full/));
  it("an account a Connect platform controls", () => refused((x) => { x.s.controller = "application"; }, /Connect platform/));
  it("an account nobody has established is free of installed apps", () => refused((x) => { x.h.established = false; }, /installed Stripe app/));
  it("a key for another account", () => refused((x) => { x.s.accountId = "acct_someone_else"; }, /belongs to a different account/));

  it("an account verified earlier is refused once its destinations change", async () => {
    const { h, s, at, run, arrive } = harness();
    at("2026-12-17T10:00:00Z");
    await run();
    arrive();
    at("2026-12-17T10:03:00Z");
    await run();
    const before = s.writes;
    s.endpoints.push({ id: "we_new", url: "https://elsewhere.example/hook", status: "enabled" });
    at("2026-12-17T11:00:00Z");
    assert.equal((await run()).outcome.kind, "failed");
    assert.equal(s.writes, before, "the earlier verification is not a reason to send");
    assert.equal(h.record!.failing, true);
  });

  it("a disabled extra endpoint receives nothing and is no reason to refuse", async () => {
    const x = harness();
    x.s.endpoints.push({ id: "we_off", url: "https://elsewhere.example/hook", status: "disabled" });
    x.at("2026-12-17T10:00:00Z");
    assert.equal((await x.run()).outcome.kind, "pending");
  });

  it("live mode sends nothing and rings nothing: 'not running in live mode'", async () => {
    const { h, s, at, run } = harness();
    h.liveMode = true;
    at("2026-12-17T10:00:00Z");
    const r = await run();
    assert.equal(r.outcome.kind, "not_running");
    assert.equal(s.writes, 0);
    assert.deepEqual(h.reports, []);
    assert.equal(h.record!.status, "not_running");
  });
});

describe("the canary customer", () => {
  it("carries the app tag and the canary marker, and never a member id", async () => {
    const { s, at, run } = harness();
    at("2026-12-17T10:00:00Z");
    await run();
    const [c] = [...s.customers.values()];
    assert.equal(c!.metadata[STRIPE_APP_TAG.key], STRIPE_APP_TAG.value);
    assert.equal(c!.metadata[CANARY_MARKER_KEY], "production");
    assert.equal(c!.metadata.userId, undefined);
  });

  it("is found again by its marker when its stored id is lost, never made twice", async () => {
    const { h, s, at, run } = harness();
    at("2026-12-17T10:00:00Z");
    await run();
    h.record = { ...h.record!, canaryCustomerId: null, outstandingAttemptId: null, outstandingEmittedAt: null };
    s.keys.clear(); // a day later: Stripe's idempotency keys have expired
    at("2026-12-17T11:00:00Z");
    await run();
    assert.equal(s.customers.size, 1);
  });
});

describe("episodes: one push per failure, re-armed by a genuine pass", () => {
  it("a continuing failure rings once; a pass re-arms; a gap rings again", async () => {
    const { h, at, run, arrive } = harness();
    for (const hour of ["10", "11", "12"]) {
      at(`2026-12-17T${hour}:00:00Z`);
      await run();
      at(`2026-12-17T${hour}:15:00Z`);
      await run();
    }
    assert.equal(h.reports.length, 1, "10:00, 11:00 and 12:00 are one episode");
    at("2026-12-17T13:00:00Z");
    await run();
    arrive();
    at("2026-12-17T13:03:00Z");
    assert.equal((await run()).outcome.kind, "passed");
    at("2026-12-17T14:00:00Z");
    await run();
    at("2026-12-17T14:15:00Z");
    await run();
    assert.equal(h.reports.length, 2, "a failure after a pass is a new episode");
    // No 15:00 attempt (the timer did not run); 16:00 fails: the gap means it is not known to continue.
    at("2026-12-17T16:00:00Z");
    await run();
    at("2026-12-17T16:15:00Z");
    await run();
    assert.equal(h.reports.length, 3);
  });

  it("a failure is still reported when the result record cannot be written", async () => {
    const { h, at, run } = harness();
    h.writeFails = true;
    h.s.failUpdate = true;
    at("2026-12-17T10:00:00Z");
    await run();
    assert.equal(h.reports.length, 1);
  });

  it("a pass whose write was lost is judged again, so the failure after it is reported, not suppressed", async () => {
    const { h, at, run, arrive } = harness();
    at("2026-12-17T10:00:00Z");
    await run();
    at("2026-12-17T10:15:00Z");
    await run(); // failing, alerted
    at("2026-12-17T11:00:00Z");
    await run();
    arrive();
    h.writeFails = true;
    at("2026-12-17T11:03:00Z");
    await run(); // passed, but the write was lost: the record still says 10:00 failed and was alerted
    h.writeFails = false;
    __forgetReportedForTests();
    at("2026-12-17T12:00:00Z");
    h.s.failUpdate = true;
    await run();
    // The lost write left 11:00 outstanding: it is judged again (a pass), which
    // re-arms, so 12:00's failure starts a new episode.
    assert.equal(h.record!.lastPassAttemptId, "production:2026-12-17T11Z");
    assert.equal(h.reports.length, 2);
  });

  it("previousAttemptId walks back one hour across midnight", () => {
    assert.equal(previousAttemptId("production:2026-12-18T00Z"), "production:2026-12-17T23Z");
    assert.equal(previousAttemptId("nonsense"), null);
  });
});

// ─── The development probe ───────────────────────────────────────────────────

const fixture = (name: string) => readFileSync(join(here, "fixtures", name), "utf8");
const answer = (status: number, body = "", location: string | null = null): HttpReading => ({ status, body, location });
const missingSignature = answer(400, '{"error":"Missing stripe-signature"}');

describe("the probe reads what Replit answered", () => {
  it("the route's own refusal is reachable", () => {
    assert.equal(classifyProbe(missingSignature, answer(200, '{"status":"ok"}')).kind, "reachable");
  });
  it("a redirect is intercepted, asleep or not (Private preview)", () => {
    const r = classifyProbe(answer(307, "", "https://replit.com/silent-auth?privateDevDomain=true"), answer(307));
    assert.equal(r.kind, "intercepted");
    assert.match((r as { detail: string }).detail, /Private preview/);
  });
  it("an app that is up while its payment route does not refuse is intercepted", () => {
    assert.equal(classifyProbe(answer(404, "Not Found"), answer(200, '{"status":"ok"}')).kind, "intercepted");
  });
  it("the measured asleep signatures: a bodyless 502, then Replit's page for a sleeping project", () => {
    assert.equal(classifyProbe(answer(502), answer(502)).kind, "asleep");
    const asleep = answer(404, fixture("replit-404-asleep.html"));
    assert.equal(classifyProbe(asleep, asleep).kind, "asleep");
  });
  it("an address naming no project is never read as asleep", () => {
    const gone = answer(404, fixture("replit-404-no-project.html"));
    assert.equal(classifyProbe(gone, gone).kind, "unchecked");
  });
  it("a timeout, or anything else, could not be judged", () => {
    assert.equal(classifyProbe({ error: "timed out" }, { error: "timed out" }).kind, "unchecked");
    assert.equal(classifyProbe(answer(500, "boom"), answer(503, "")).kind, "unchecked");
  });
  it("development's public verdict: overdue, failing, missing", () => {
    const part = (canary: unknown) => answer(200, JSON.stringify({ ok: true, canary }));
    assert.equal(readDevCanary(part({ state: "ok", failing: 0, overdue: 0 })).kind, "fine");
    assert.equal(readDevCanary(part({ state: "unhealthy", failing: 0, overdue: 1 })).kind, "overdue");
    assert.equal(readDevCanary(part({ state: "unhealthy", failing: 1, overdue: 0 })).kind, "failing");
    assert.equal(readDevCanary(answer(503, JSON.stringify({ ok: false }))).kind, "unreadable");
    assert.equal(readDevCanary(answer(200, "<html>")).kind, "unreadable");
  });
});

function probeHarness(responses: { webhook: HttpReading; healthz: HttpReading; alerts?: HttpReading }) {
  const h = {
    now: new Date("2026-12-17T10:05:00Z"),
    record: null as DeliveryCheckResult | null,
    responses,
    reports: [] as string[],
    deps: null as unknown as ProbeDeps,
  };
  h.deps = {
    now: () => h.now,
    devBaseUrl: "https://dev.example",
    get: async (url) =>
      url.endsWith("/api/stripe/webhook") ? h.responses.webhook : url.endsWith("/api/healthz") ? h.responses.healthz : h.responses.alerts ?? answer(500),
    read: async () => h.record,
    write: async (patch) => {
      h.record = { ...(h.record ?? ({ checkId: "dev_webhook_probe", failing: false } as DeliveryCheckResult)), ...patch };
      return true;
    },
    report: (source) => h.reports.push(source),
  };
  const hour = async (iso: string) => {
    h.now = new Date(iso);
    return runProbe(h.deps);
  };
  return { h, hour };
}

describe("knock reads a real answer, and an unread body is never an empty one (round 1, 4958036960)", () => {
  let server: Server;
  let base = "";
  before(async () => {
    server = createServer((req, res) => {
      if (req.url === "/clean502") { res.writeHead(502); res.end(); return; }
      if (req.url === "/cut502") { res.writeHead(502, { "content-length": "100" }); res.write("abc"); setTimeout(() => res.socket?.destroy(), 20); return; }
      if (req.url === "/cut307") { res.writeHead(307, { location: "https://replit.com/silent-auth", "content-length": "100" }); res.write("x"); setTimeout(() => res.socket?.destroy(), 20); return; }
      res.writeHead(404); res.end();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => new Promise<void>((r) => server.close(() => r())));

  it("a cleanly empty 502 on both addresses reads asleep", async () => {
    const a = await knock(`${base}/clean502`, "GET");
    assert.deepEqual(classifyProbe(a, a).kind, "asleep");
  });
  it("a 502 whose body is cut reads could-not-check, never asleep", async () => {
    const cut = await knock(`${base}/cut502`, "POST");
    assert.equal("bodyUnread" in cut && cut.bodyUnread, true);
    const reading = classifyProbe(cut, await knock(`${base}/clean502`, "GET"));
    assert.equal(reading.kind, "unchecked");
    assert.match((reading as { detail: string }).detail, /could not be read/);
  });
  it("a redirect whose body is cut is still intercepted", async () => {
    const cut = await knock(`${base}/cut307`, "POST");
    assert.equal(classifyProbe(cut, cut).kind, "intercepted");
  });
  it("through the probe, a cut 502 rings could-not-check once", async () => {
    const cut = await knock(`${base}/cut502`, "POST");
    const { h, hour } = probeHarness({ webhook: cut, healthz: cut });
    await hour("2026-12-17T10:05:00Z");
    assert.deepEqual(h.reports, ["dev_webhook_unchecked"]);
  });
});

describe("the probe's alerts", () => {
  it("intercepted rings once per episode and re-arms when the address is open again", async () => {
    const intercepted = { webhook: answer(307, "", "https://replit.com/silent-auth"), healthz: answer(307) };
    const { h, hour } = probeHarness(intercepted);
    await hour("2026-12-17T10:05:00Z");
    await hour("2026-12-17T11:05:00Z");
    assert.deepEqual(h.reports, ["dev_webhook_intercepted"]);
    h.responses = { webhook: missingSignature, healthz: answer(200), alerts: answer(200, JSON.stringify({ canary: { state: "ok", failing: 0, overdue: 0 } })) };
    await hour("2026-12-17T12:05:00Z");
    assert.equal(h.record!.status, "passing");
    h.responses = intercepted;
    await hour("2026-12-17T13:05:00Z");
    assert.deepEqual(h.reports, ["dev_webhook_intercepted", "dev_webhook_intercepted"]);
  });

  it("asleep rings nothing, and seven days of it rings one push", async () => {
    const { h, hour } = probeHarness({ webhook: answer(502), healthz: answer(502) });
    await hour("2026-12-10T10:05:00Z");
    assert.equal(h.record!.status, "asleep");
    await hour("2026-12-16T10:05:00Z");
    assert.deepEqual(h.reports, []);
    await hour("2026-12-17T10:05:00Z");
    await hour("2026-12-17T11:05:00Z");
    assert.deepEqual(h.reports, ["dev_uncheckable_week"]);
  });

  it("an open address whose development check has stopped rings 'stopped running'; one that is failing is development's own to report", async () => {
    const stopped = { webhook: missingSignature, healthz: answer(200), alerts: answer(503, JSON.stringify({ canary: { state: "unhealthy", failing: 0, overdue: 1 } })) };
    const { h, hour } = probeHarness(stopped);
    await hour("2026-12-17T10:05:00Z");
    assert.deepEqual(h.reports, ["canary_stopped_development"]);
    const x = probeHarness({ ...stopped, alerts: answer(503, JSON.stringify({ canary: { state: "unhealthy", failing: 1, overdue: 0 } })) });
    await x.hour("2026-12-17T10:05:00Z");
    assert.deepEqual(x.h.reports, []);
  });

  it("an unreadable delivery-check part, or an unrecognised answer, rings 'could not check'", async () => {
    const { h, hour } = probeHarness({ webhook: missingSignature, healthz: answer(200), alerts: answer(200, "{}") });
    await hour("2026-12-17T10:05:00Z");
    const y = probeHarness({ webhook: answer(404, fixture("replit-404-no-project.html")), healthz: answer(404, fixture("replit-404-no-project.html")) });
    await y.hour("2026-12-17T10:05:00Z");
    assert.deepEqual([...h.reports, ...y.h.reports], ["dev_webhook_unchecked", "dev_webhook_unchecked"]);
  });
});

// ─── The canary part of the health verdict ───────────────────────────────────

describe("the canary health part", () => {
  const started = new Date("2026-12-17T08:00:00Z");
  it("waking is not stalling: an old judgement is not overdue within the allowance after a start", () => {
    const lastNight = new Date("2026-12-16T22:00:00Z");
    assert.equal(isOverdue(lastNight, started, new Date(started.getTime() + WAKE_ALLOWANCE_MS - MIN)), false);
    assert.equal(isOverdue(lastNight, started, new Date(started.getTime() + WAKE_ALLOWANCE_MS + MIN)), true, "still silent while awake rings");
    assert.equal(isOverdue(null, started, new Date(started.getTime() + WAKE_ALLOWANCE_MS + MIN)), true, "never judged is overdue after the allowance");
    assert.equal(isOverdue(new Date("2026-12-17T09:00:00Z"), started, new Date("2026-12-17T10:30:00Z")), false);
    assert.equal(isOverdue(new Date("2026-12-17T09:00:00Z"), started, new Date("2026-12-17T11:01:00Z")), true);
  });

  const row = (over: Partial<DeliveryCheckResult>) =>
    ({ checkId: "stripe_heartbeat", status: "passing", failing: false, lastJudgedAt: new Date("2026-12-17T09:45:00Z"), ...over }) as DeliveryCheckResult;
  const judge = (r: DeliveryCheckResult) =>
    canaryHealth({ read: async () => new Map([["stripe_heartbeat", r]]), now: () => new Date("2026-12-17T10:00:00Z"), processStartedAt: started, runsHere: (id) => id === "stripe_heartbeat" });

  it("failing (an unverified destination inventory included) is unhealthy; live refusal and sleep interruption are not", async () => {
    assert.equal(canaryHealthy(await judge(row({ status: "failing", failing: true, reason: "Not sent: another destination…" }))), false);
    assert.equal(canaryHealthy(await judge(row({ status: "not_running" }))), true);
    assert.equal(canaryHealthy(await judge(row({ status: "interrupted" }))), true);
    assert.equal(canaryHealthy(await judge(row({ status: "pending" }))), true);
  });

  it("a failing knock on the development site never makes production unhealthy; its own heartbeat, or a knock that stopped, does", async () => {
    // 2026-12-21: development answered nothing, and the uptime check rang "site down" for a site that was up.
    const both = (probe: Partial<DeliveryCheckResult>, heartbeat: Partial<DeliveryCheckResult> = {}) =>
      canaryHealth({
        read: async () => new Map([["stripe_heartbeat", row(heartbeat)], ["dev_webhook_probe", row({ checkId: "dev_webhook_probe", ...probe })]]),
        now: () => new Date("2026-12-17T10:00:00Z"), processStartedAt: started, runsHere: () => true, environment: "production",
      });
    const unreachable = await both({ status: "failing", failing: true });
    assert.equal(canaryHealthy(unreachable), true);
    assert.equal(unreachable.checks.find((c) => c.id === "dev_webhook_probe")!.failing, true, "Operations still shows it failing");
    assert.equal(canaryHealthy(await both({ status: "asleep", failing: true })), true, "asleep after an unread answer");
    assert.equal(canaryHealthy(await both({}, { status: "failing", failing: true })), false, "production's own heartbeat");
    assert.equal(canaryHealthy(await both({ lastJudgedAt: new Date("2026-12-17T07:00:00Z") })), false, "a knock that stopped is production's own fault");
  });

  it("waking just after a same-hour attempt is not stalling until the next hour's attempt can be judged (round 6, 4969551005)", async () => {
    // 10:00's attempt is in flight when the app sleeps; it restarts at 10:05,
    // marks the attempt interrupted at 10:15, and may not try again until 11:00.
    const restart = new Date("2026-12-17T10:05:00Z");
    const lastNight = new Date("2026-12-16T22:00:00Z");
    const at = (iso: string, r: Partial<DeliveryCheckResult>, environment: "development" | "production" = "development") =>
      canaryHealth({ read: async () => new Map([["stripe_heartbeat", row({ lastJudgedAt: lastNight, ...r })]]), now: () => new Date(iso), processStartedAt: restart, runsHere: (id) => id === "stripe_heartbeat", environment });
    const interrupted = { status: "interrupted" as const };
    assert.equal(canaryHealthy(await at("2026-12-17T10:55:00Z", interrupted)), true, "past the fixed 45 minutes, still waiting on 11:00's attempt");
    assert.equal(canaryHealthy(await at("2026-12-17T11:05:00Z", { status: "pending" as const })), true, "what production's 11:05 probe reads");
    assert.equal(canaryHealthy(await at("2026-12-17T11:19:00Z", { status: "pending" as const })), true);
    assert.equal(canaryHealthy(await at("2026-12-17T11:21:00Z", { status: "pending" as const })), false, "silence past 11:00's threshold while awake still rings");
    assert.equal(canaryHealthy(await at("2026-12-17T10:55:00Z", { status: "failing" as const, failing: true })), false, "an earlier genuine failure stays visible");
    assert.equal(canaryHealthy(await at("2026-12-17T10:55:00Z", interrupted, "production")), false, "production's allowance is unchanged");
    // A start late in the hour keeps the fixed allowance, which already covers the next hour.
    assert.equal(wakeAllowanceEnds(new Date("2026-12-17T10:50:00Z"), "development"), new Date("2026-12-17T11:35:00Z").getTime());
    assert.equal(wakeAllowanceEnds(restart, "development"), new Date("2026-12-17T11:20:00Z").getTime());
    assert.equal(wakeAllowanceEnds(restart, "production"), new Date("2026-12-17T10:50:00Z").getTime());
  });

  it("production names a stopped check once per episode; development never does", async () => {
    const stopped = await canaryHealth({ read: async () => new Map(), now: () => new Date("2026-12-17T12:00:00Z"), processStartedAt: started, runsHere: () => true });
    const reports: string[] = [];
    raiseStoppedReports(stopped, "development", (s) => reports.push(s));
    assert.equal(reports.length, 0);
    raiseStoppedReports(stopped, "production", (s) => reports.push(s));
    raiseStoppedReports(stopped, "production", (s) => reports.push(s));
    assert.deepEqual(reports.sort(), ["canary_stopped_production", "probe_stopped"]);
  });
});

describe("the development address", () => {
  it("is the address dev-site.md gives people", () => {
    const doc = readFileSync(join(here, "../../../../docs/ai-context/dev-site.md"), "utf8");
    const m = /\*\*The dev site is (https:\/\/[^*\s]+)\*\*/.exec(doc);
    assert.ok(m, "dev-site.md names the dev site");
    assert.equal(DEV_SITE_BASE_URL, m![1]);
  });
  it("attempt ids are environment and hour", () => {
    assert.equal(attemptIdFor("development", new Date("2026-12-17T10:59:59Z")), "development:2026-12-17T10Z");
  });
});

describe("isDeliveryCheckEvent: the Billing label (Operations watch, Phase 1)", () => {
  const ev = (object: unknown) => ({ data: { object } });
  it("is true only for an object carrying the canary marker", () => {
    assert.equal(isDeliveryCheckEvent(ev({ metadata: { [CANARY_MARKER_KEY]: "1" } })), true);
    assert.equal(isDeliveryCheckEvent(ev({ metadata: { userId: "u_1" } })), false, "a member's customer is never labelled");
    assert.equal(isDeliveryCheckEvent(ev({ metadata: { [CANARY_MARKER_KEY]: 1 } })), false);
    assert.equal(isDeliveryCheckEvent(ev({})), false);
    assert.equal(isDeliveryCheckEvent({}), false);
  });
});

// ─── Issue #1997: every reason reads plainly, then says where to look ───────

/** A Stripe object id, or a URL: identifiers that belong after the plain sentence, never in it. */
const IDENTIFIER = /\b(?:we|ed|acct|evt|cus)_\w+|https?:\/\//;
/** The first sentence: up to the first full stop that ends one (not inside "e.g." or a host name). */
const firstSentence = (reason: string) => /^.*?[.!?](?=\s|$)/.exec(reason)?.[0] ?? reason;
/** The plain-reason contract (Issue #1997): one plain sentence naming the environment, no identifier in it, then what to do. */
function assertPlain(reason: string, label: string, opts: { needsNextStep: boolean }) {
  const first = firstSentence(reason);
  assert.match(first, /\b(production|development)\b/i, `${label}: the first sentence names the environment: ${reason}`);
  assert.doesNotMatch(first, IDENTIFIER, `${label}: no identifier before the plain sentence ends: ${reason}`);
  if (opts.needsNextStep) {
    assert.ok(reason.length > first.length + 10, `${label}: a failing reason goes on to say where to look or what to do: ${reason}`);
  }
}

describe("the delivery checks' reasons read plainly and say where to look (Issue #1997)", () => {
  it("the reported case: a second webhook destination in the Development sandbox is named once, after a plain sentence and a next step", async () => {
    const x = harness({ env: "development" });
    // Stripe lists a v1 webhook endpoint in both of its lists: once with its URL, once as an event destination.
    x.s.endpoints.push({ id: "we_1UnnviBYg36SqRmT8Pi70SNB", url: "https://example.com/uat-pr1985", status: "enabled" });
    x.s.destinations.push({ id: "we_1UnnviBYg36SqRmT8Pi70SNB", status: "enabled", type: "webhook_endpoint" });
    x.at("2026-12-17T10:00:00Z");
    assert.equal((await x.run()).outcome.kind, "failed");
    const reason = x.h.record!.reason!;
    assertPlain(reason, "extra destination", { needsNextStep: true });
    assert.match(firstSentence(reason), /Development Stripe sandbox/);
    assert.match(reason, /Developers → Webhooks/, "says where in Stripe to fix it");
    assert.equal(reason.split("we_1UnnviBYg36SqRmT8Pi70SNB").length - 1, 1, `the destination appears once: ${reason}`);
    assert.match(reason, /we_1UnnviBYg36SqRmT8Pi70SNB \(https:\/\/example\.com\/uat-pr1985\)/, "described by its address, the more useful of the two");
    assert.equal(x.h.reports[0]!.detail.reason, reason, "the push carries the same words");
    assert.match(x.h.record!.isolationDetail!, /^refused: /, "the technical diagnostic is still kept");
  });

  it("two other destinations are counted, each named once", async () => {
    const x = harness();
    x.s.endpoints.push({ id: "we_a", url: "https://a.example/hook", status: "enabled" });
    x.s.destinations.push({ id: "we_a", status: "enabled", type: "webhook_endpoint" }, { id: "ed_bridge", status: "enabled", type: "amazon_eventbridge" });
    x.at("2026-12-17T10:00:00Z");
    await x.run();
    const reason = x.h.record!.reason!;
    assert.match(firstSentence(reason), /2 other webhook destinations/);
    assert.equal(reason.split("we_a").length - 1, 1);
    assert.equal(reason.split("ed_bridge").length - 1, 1);
  });

  it("the class: every reason the heartbeat writes", async () => {
    type Setup = (x: ReturnType<typeof harness>) => void | Promise<void>;
    const cases: Array<[string, "production" | "development", Setup]> = [
      ["another destination", "production", (x) => { x.s.endpoints.push({ id: "we_other", url: "https://elsewhere.example/hook", status: "enabled" }); }],
      ["endpoint list unreadable", "production", (x) => { x.s.failEndpointList = true; }],
      ["Connect platform", "development", (x) => { x.s.controller = "application"; }],
      ["installed apps unconfirmed", "development", (x) => { x.h.established = false; }],
      ["another account's key", "production", (x) => { x.s.accountId = "acct_someone_else"; }],
      ["own endpoint wrong", "production", (x) => { x.h.deps.ownEndpoint = async () => ({ ok: false, detail: "no webhook endpoint is named (STRIPE_WEBHOOK_ENDPOINT_ID)" }); }],
      ["own endpoint repointed", "production", (x) => { x.s.endpoints[0]!.url = "https://elsewhere.example/hook"; }],
      ["account unreadable", "production", (x) => { (x.h.deps as { stripe: HeartbeatDeps["stripe"] }).stripe = async () => { throw new Error("connection reset"); }; }],
      ["Stripe refused the event", "development", (x) => { x.s.failUpdate = true; }],
      ["record unreadable", "production", (x) => { x.h.readFails = true; }],
    ];
    for (const [label, env, setup] of cases) {
      __forgetReportedForTests();
      const x = harness({ env });
      await setup(x);
      x.at("2026-12-17T10:00:00Z");
      const r = await x.run();
      assert.equal(r.outcome.kind, "failed", label);
      const reason = (r.outcome as { reason: string }).reason;
      assertPlain(reason, label, { needsNextStep: true });
      assert.match(firstSentence(reason), env === "production" ? /Production/ : /Development/, `${label}: names its own environment`);
    }

    // Judged outcomes: never arrived, replay only, audit unreadable, and the pass.
    for (const [label, how] of [["never arrived", "none"], ["replay only", "replay_only"], ["audit unreadable", "throw"]] as const) {
      __forgetReportedForTests();
      const x = harness({ env: "development" });
      x.at("2026-12-17T10:00:00Z");
      await x.run();
      if (how === "throw") x.h.deps.completion = async () => { throw new Error("database unavailable"); };
      else if (how !== "none") x.arrive(how);
      x.at("2026-12-17T10:15:00Z");
      const r = await x.run();
      assert.equal(r.outcome.kind, "failed", label);
      assertPlain((r.outcome as { reason: string }).reason, label, { needsNextStep: true });
    }
    const ok = harness();
    ok.at("2026-12-17T10:00:00Z");
    await ok.run();
    assertPlain(ok.h.record!.reason!, "pending", { needsNextStep: false });
    ok.arrive();
    ok.at("2026-12-17T10:03:00Z");
    await ok.run();
    assertPlain(ok.h.record!.reason!, "passing", { needsNextStep: false });
    const live = harness();
    live.h.liveMode = true;
    live.at("2026-12-17T10:00:00Z");
    await live.run();
    assertPlain(live.h.record!.reason!, "live mode", { needsNextStep: false });
  });

  it("the class: every reason the probe writes", async () => {
    const cases: Array<[string, { webhook: HttpReading; healthz: HttpReading; alerts?: HttpReading }, boolean]> = [
      ["redirect", { webhook: { status: 307, location: "https://replit.com/auth", body: "" }, healthz: { status: 307, location: "https://replit.com/auth", body: "" } }, true],
      ["up, route wrong", { webhook: { status: 404, location: null, body: "Not found" }, healthz: { status: 200, location: null, body: "ok" } }, true],
      ["could not check", { webhook: { error: "timed out" }, healthz: { error: "timed out" } }, true],
      ["dev check overdue", { webhook: { status: 400, location: null, body: "Missing stripe-signature" }, healthz: { status: 200, location: null, body: "ok" }, alerts: { status: 503, location: null, body: JSON.stringify({ canary: { state: "unhealthy", overdue: 1, failing: 0 } }) } }, true],
      ["dev verdict unreadable", { webhook: { status: 400, location: null, body: "Missing stripe-signature" }, healthz: { status: 200, location: null, body: "ok" }, alerts: { status: 500, location: null, body: "oops" } }, true],
      ["dev failing itself", { webhook: { status: 400, location: null, body: "Missing stripe-signature" }, healthz: { status: 200, location: null, body: "ok" }, alerts: { status: 503, location: null, body: JSON.stringify({ canary: { state: "unhealthy", overdue: 0, failing: 1 } }) } }, false],
      ["fine", { webhook: { status: 400, location: null, body: "Missing stripe-signature" }, healthz: { status: 200, location: null, body: "ok" }, alerts: { status: 200, location: null, body: JSON.stringify({ canary: { state: "ok", overdue: 0, failing: 0 } }) } }, false],
      ["asleep", { webhook: { status: 502, location: null, body: "" }, healthz: { status: 502, location: null, body: "" } }, false],
    ];
    for (const [label, responses, failing] of cases) {
      const { hour } = probeHarness(responses);
      const r = await hour("2026-12-17T10:05:00Z");
      assert.equal(r.status === "failing", failing, `${label}: ${r.status}`);
      assertPlain(r.reason, label, { needsNextStep: failing });
    }
  });
});
});
