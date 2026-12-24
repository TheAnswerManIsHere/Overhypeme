/**
 * The AI cost record's seam (launch Phase 11, increment 1; plan
 * docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md, *The unit is one provider
 * submission*; Issue #1435).
 *
 * The invariant: every transmission of a paid submission to a provider leaves
 * exactly one row, retries included, whatever its outcome; a free call (a
 * status read, a result, pricing) leaves none; the row carries the ambient
 * kind, initiator and funding. Talks to the test database; each test uses its
 * own endpoint name ("tcl-…") and deletes its rows.
 */
import { describe, it, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import OpenAI from "openai";
import { db } from "@workspace/db";
import { aiCostRecordsTable } from "@workspace/db/schema";
import { eq, like } from "drizzle-orm";

import { classifyPaidRequest, ledgerFetch } from "../lib/costLedger/fetch.js";
import { flushCostWrites, noteWriteResult, __resetCostEpisodesForTests } from "../lib/costLedger/record.js";
import { withCostContext, runWithJobCostContext, currentCostContext, parseStoredCostContext } from "../lib/costLedger/context.js";
import { openAiAnswerCost } from "../lib/costLedger/pricing.js";

const rowsFor = (endpoint: string) => db.select().from(aiCostRecordsTable).where(eq(aiCostRecordsTable.endpoint, endpoint));

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("costLedger.seam", () => {
afterEach(async () => {
  await flushCostWrites();
  await db.delete(aiCostRecordsTable).where(like(aiCostRecordsTable.endpoint, "%tcl-%"));
  __resetCostEpisodesForTests();
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("which requests are paid submissions", () => {
  it("counts OpenAI generation and embedding POSTs and fal submissions, nothing else", () => {
    const post = (body: unknown = {}) => ({ method: "POST", body: JSON.stringify(body) });
    assert.equal(classifyPaidRequest("https://api.openai.com/v1/chat/completions", post({ model: "m" }))?.provider, "openai");
    assert.equal(classifyPaidRequest("https://api.openai.com/v1/responses", post({ model: "m" }))?.openAiPath, "responses");
    assert.equal(classifyPaidRequest("https://api.openai.com/v1/embeddings", post({ model: "m" }))?.openAiPath, "embeddings");
    assert.equal(classifyPaidRequest("https://queue.fal.run/fal-ai/nano-banana-2/edit", post())?.endpoint, "fal-ai/nano-banana-2/edit");
    assert.equal(classifyPaidRequest("https://fal.run/fal-ai/imageutils/nsfw", post())?.provider, "fal");
    // Free: status, result, cancel, pricing, history, a GET of anything.
    assert.equal(classifyPaidRequest("https://queue.fal.run/fal-ai/x/requests/abc/status", { method: "GET" }), null);
    assert.equal(classifyPaidRequest("https://queue.fal.run/fal-ai/x/requests/abc/cancel", post()), null);
    assert.equal(classifyPaidRequest("https://api.fal.ai/v1/models/pricing?endpoint_id=x", { method: "GET" }), null);
    assert.equal(classifyPaidRequest("https://api.openai.com/v1/models", { method: "GET" }), null);
    assert.equal(classifyPaidRequest("https://example.com/v1/chat/completions", post({ model: "m" })), null);
  });
});

describe("one row per transmission", () => {
  it("records each of an SDK's own retries, then the answer", async () => {
    const model = `tcl-${randomUUID()}`;
    let n = 0;
    const base = (async () => (++n < 3 ? json({ error: { message: "busy" } }, 500) : json({ id: "x", object: "chat.completion", choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } }))) as typeof fetch;
    const client = new OpenAI({ apiKey: "test", baseURL: "https://api.openai.com/v1", fetch: ledgerFetch(base), maxRetries: 2 });
    await client.chat.completions.create({ model, messages: [{ role: "user", content: "hi" }] });
    await flushCostWrites();
    const rows = await rowsFor(model);
    assert.equal(n, 3, "the SDK retried twice");
    assert.deepEqual(rows.map((r) => r.outcome).sort(), ["answered", "failed", "failed"]);
  });

  it("records a fal queue submission with its request id, and nothing for reading its result", async () => {
    const endpoint = `tcl/${randomUUID()}`;
    const base = (async (input: Parameters<typeof fetch>[0]) =>
      String(input).includes("/requests/") ? json({ status: "COMPLETED" }) : json({ request_id: "req-tcl-1" })) as typeof fetch;
    const f = ledgerFetch(base);
    await f(`https://queue.fal.run/${endpoint}`, { method: "POST", body: JSON.stringify({ prompt: "p" }) });
    await f(`https://queue.fal.run/${endpoint}/requests/req-tcl-1/status`, { method: "GET" });
    await f(`https://queue.fal.run/${endpoint}/requests/req-tcl-1`, { method: "GET" });
    await flushCostWrites();
    const rows = await rowsFor(endpoint);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.providerRequestId, "req-tcl-1");
    assert.equal(rows[0]!.outcome, "answered");
    assert.ok(Number(rows[0]!.recordedCostUsd) > 0, "an unpriced fal call is recorded at an estimate, never zero");
  });

  it("records a transmission whose outcome is unknown as uncertain, and still throws", async () => {
    const endpoint = `tcl/${randomUUID()}`;
    const base = (async () => {
      throw new TypeError("socket hang up");
    }) as typeof fetch;
    await assert.rejects(ledgerFetch(base)(`https://queue.fal.run/${endpoint}`, { method: "POST", body: "{}" }), /socket hang up/);
    await flushCostWrites();
    const rows = await rowsFor(endpoint);
    assert.deepEqual(rows.map((r) => r.outcome), ["uncertain"]);
  });

  it("records an answer the caller will reject as answered, at its usage (Issue #1307's class)", async () => {
    const model = `tcl-${randomUUID()}`;
    const base = (async () => json({ choices: [{ message: { content: "not json at all" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } })) as typeof fetch;
    await ledgerFetch(base)("https://api.openai.com/v1/chat/completions", { method: "POST", body: JSON.stringify({ model }) });
    await flushCostWrites();
    assert.deepEqual((await rowsFor(model)).map((r) => r.outcome), ["answered"]);
  });
});

describe("the day a row is dated (increment 2: the bills date a request when it is sent)", () => {
  it("dates a call sent before midnight UTC and answered after it on the day it was sent", async () => {
    const endpoint = `tcl/${randomUUID()}`;
    const sent = new Date(Date.UTC(2026, 11, 2, 23, 59, 59, 900));
    mock.timers.enable({ apis: ["Date"], now: sent });
    try {
      const base = (async () => {
        mock.timers.tick(600); // the provider answers at 00:00:00.5 the next day
        return json({ request_id: "r" });
      }) as typeof fetch;
      await ledgerFetch(base)(`https://queue.fal.run/${endpoint}`, { method: "POST", body: "{}" });
    } finally {
      mock.timers.reset();
    }
    await flushCostWrites();
    const [row] = await rowsFor(endpoint);
    assert.equal(row!.day, "2026-12-02");
    assert.equal(row!.occurredAt.toISOString(), sent.toISOString());
  });
});

describe("the context a row carries", () => {
  it("takes kind, initiator and funding from where the work began", async () => {
    const endpoint = `tcl/${randomUUID()}`;
    const base = (async () => json({ request_id: "r" })) as typeof fetch;
    await withCostContext({ kind: "member_picture", initiator: "member", funding: "paid" }, () =>
      ledgerFetch(base)(`https://queue.fal.run/${endpoint}`, { method: "POST", body: "{}" }),
    );
    await flushCostWrites();
    const [row] = await rowsFor(endpoint);
    assert.equal(row!.kind, "member_picture");
    assert.equal(row!.initiator, "member");
    assert.equal(row!.funding, "paid");
  });

  it("is the system's unpaid, unlabelled work when nothing set it", async () => {
    const endpoint = `tcl/${randomUUID()}`;
    await ledgerFetch((async () => json({ request_id: "r" })) as typeof fetch)(`https://queue.fal.run/${endpoint}`, { method: "POST", body: "{}" });
    await flushCostWrites();
    const [row] = await rowsFor(endpoint);
    assert.deepEqual([row!.kind, row!.initiator, row!.funding], ["unlabelled", "system", "unpaid"]);
  });

  it("restores a job's stored context, takes the queue's kind when none was named, and never reads paid from garbage", () => {
    const seen = runWithJobCostContext("gag_prefill", { initiator: "admin", funding: "paid" }, () => currentCostContext());
    assert.deepEqual([seen.kind, seen.initiator, seen.funding], ["gag_writing", "admin", "paid"]);
    const named = runWithJobCostContext("image_generation", { kind: "member_picture", initiator: "member", funding: "unpaid" }, () => currentCostContext());
    assert.equal(named.kind, "member_picture");
    assert.deepEqual(parseStoredCostContext({ funding: "PAID", initiator: "root" }), { initiator: "system", funding: "unpaid" });
    assert.deepEqual(parseStoredCostContext(null), { initiator: "system", funding: "unpaid" });
  });
});

describe("pricing from reported usage", () => {
  it("prices a known model by its tokens, and an unknown one at the estimate", () => {
    const priced = openAiAnswerCost("chat", "gpt-6-luna", { usage: { prompt_tokens: 1_000_000, completion_tokens: 1_000_000 } }, false);
    assert.equal(priced.basis, "usage");
    assert.ok(Math.abs(priced.usd - 0.6) < 1e-9);
    assert.equal(openAiAnswerCost("chat", "no-such-model", { usage: { prompt_tokens: 1, completion_tokens: 1 } }, false).basis, "estimate");
  });
});

describe("the persistent-failure alert (David, 2026-12-02)", () => {
  it("never rings on one failure, rings at three in a row however far apart, once per episode", () => {
    const t0 = Date.UTC(2026, 11, 2);
    const hour = 3_600_000;
    assert.equal(noteWriteResult("seam", "fal", false, t0), false);
    assert.equal(noteWriteResult("seam", "fal", false, t0 + 5 * hour), false);
    assert.equal(noteWriteResult("seam", "fal", false, t0 + 10 * hour), true, "low traffic still rings");
    assert.equal(noteWriteResult("seam", "fal", false, t0 + 11 * hour), false, "once per episode");
  });

  it("a recovered stream's next run of failures rings again (PR #1436 round 1)", () => {
    const t0 = Date.UTC(2026, 11, 2);
    const min = 60_000;
    const seq = (ok: boolean[], start: number, step: number) => ok.map((o, i) => noteWriteResult("seam", "fal", o, start + i * step)).filter(Boolean).length;
    assert.equal(seq([false, false, false], t0, min), 1);
    assert.equal(seq([true], t0 + 4 * min, min), 0, "one success ends the run");
    assert.equal(seq([false, false, false], t0 + 5 * min, min), 1, "the next run rings, in the same half hour");
    assert.equal(seq([false, false, false], t0 + 3 * 3_600_000, 3_600_000), 0, "a continuing run rings once");
    assert.equal(seq([true], t0 + 10 * 3_600_000, min), 0);
    assert.equal(seq([false, false, false], t0 + 20 * 3_600_000, 3_600_000), 1, "and hours apart");
  });

  it("does not ring on every lone failure between successes once it has rung", () => {
    const t0 = Date.UTC(2026, 11, 3);
    const min = 60_000;
    const pattern = [false, false, false, false, false, false, true, false, true, false, true, false];
    const rings = pattern.map((ok, i) => noteWriteResult("seam", "openai", ok, t0 + i * min)).filter(Boolean).length;
    assert.equal(rings, 1);
  });

  it("is per stream: a healthy provider does not hide a failing one", () => {
    const t0 = Date.UTC(2026, 11, 2);
    for (let i = 0; i < 20; i++) noteWriteResult("seam", "openai", true, t0 + i);
    noteWriteResult("seam", "fal", false, t0 + 100);
    noteWriteResult("seam", "fal", false, t0 + 200);
    assert.equal(noteWriteResult("seam", "fal", false, t0 + 300), true);
  });

  it("rings when failures outnumber successes five times in 30 minutes, and again only after recovery", () => {
    const t0 = Date.UTC(2026, 11, 2);
    const min = 60_000;
    let rang = false;
    // Alternating, so never three in a row: fail, ok, fail, ok, fail, fail, ok, fail, fail
    const seq = [false, true, false, true, false, false, true, false, false];
    seq.forEach((ok, i) => {
      if (noteWriteResult("seam", "fal", ok, t0 + i * min)) rang = true;
    });
    assert.equal(rang, true);
    // Recovery: successes take the window back; then a new episode rings again.
    for (let i = 0; i < 20; i++) noteWriteResult("seam", "fal", true, t0 + 10 * min + i * min);
    noteWriteResult("seam", "fal", false, t0 + 40 * min);
    noteWriteResult("seam", "fal", false, t0 + 41 * min);
    assert.equal(noteWriteResult("seam", "fal", false, t0 + 42 * min), true);
  });
});

describe("every job queue names its kind of work", () => {
  it("lists every queue the server registers, so none records as unlabelled", async () => {
    const { readFileSync, readdirSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { QUEUE_COST_KIND } = await import("../lib/costLedger/context.js");
    const src = join(import.meta.dirname, "..");
    const files: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        if (n === "__tests__" || n === "node_modules") continue;
        const f = join(d, n);
        if (statSync(f).isDirectory()) walk(f);
        else if (f.endsWith(".ts")) files.push(f);
      }
    };
    walk(src);
    // Code only: a doc comment's example registration is not a queue.
    const text = files.map((f) => readFileSync(f, "utf8")).join("\n").split("\n").filter((l) => !/^\s*(\*|\/\/)/.test(l)).join("\n");
    const constants = new Map([...text.matchAll(/\b([A-Z_]+QUEUE[A-Z_]*)\s*=\s*"([a-z_]+)"/g)].map((m) => [m[1]!, m[2]!]));
    const queues = new Set<string>();
    for (const m of text.matchAll(/registerJobHandler\(\s*("([a-z_]+)"|([A-Z_]+))/g)) {
      const q = m[2] ?? constants.get(m[3]!);
      assert.ok(q, `could not resolve the queue ${m[3]}`);
      queues.add(q!);
    }
    assert.ok(queues.size >= 10, `found only ${queues.size} queues`);
    for (const q of queues) assert.ok(q in QUEUE_COST_KIND, `queue "${q}" has no kind of work in QUEUE_COST_KIND`);
  });
});
});
