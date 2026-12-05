/**
 * The Fact of the Day volume measurement (launch Phase 12, increment 2; plan
 * docs/plans/PLAN_PHASE12_EMAIL_AND_LIST.md, *Fact of the Day*, "Volume").
 *
 * Against a TEST database only (it refuses anything else), it seeds N
 * synthetic members with Fact of the Day on, runs the real daily batch
 * (runDailyFactOfTheDay: the real picker, recipient query and one
 * transaction), queues one password reset right behind it, and drains the
 * queue through the real email worker lanes into an in-memory sink. It
 * reports: how long the batch took to queue, how long the queue took to
 * drain, how long the password reset waited, and — with a simulated provider
 * rate limit — how many sends were refused and how they recovered.
 *
 *   cd artifacts/api-server
 *   DATABASE_URL=<test db> N=5000 LATENCY_MS=0 RATE_PER_S=0 TIMEOUT_S=3600 \
 *     node --import tsx/esm scripts/measure-fotd-volume.ts
 *
 * LATENCY_MS: a delay per send standing in for the provider's API call.
 * RATE_PER_S: a per-second send limit; a send over it gets a 429-shaped error
 *   with a one-second `retry-after` (Resend's default is 10 per second per
 *   team, docs read 2026-12-02). Since Issue #1469 such a refusal uses none of
 *   an email's tries.
 * RETRY_DELAY_MS: shortens the email queue's retry delays for this run only
 *   (written to admin config, restored at the end), so recovery fits a run.
 * TIMEOUT_S: how long to wait for the queue to drain (default 3600: the default
 *   5,000 drains in about 2,500 s, so the old 1,800 cut it short).
 *
 * Everything it writes is deleted at the end: the members (and with them
 * their choices and tokens), their queue rows, the fact, the day's send
 * record, and the config it changed.
 */
import { randomUUID } from "node:crypto";
import { testDatabaseRefusal } from "@workspace/db/test-database";

const refusal = await testDatabaseRefusal(process.env);
if (refusal) {
  process.stderr.write(`[measure-fotd-volume] refusing to run: ${refusal}\n`);
  process.exit(1);
}

const N = Number(process.env.N ?? 5000);
const LATENCY_MS = Number(process.env.LATENCY_MS ?? 0);
const RATE_PER_S = Number(process.env.RATE_PER_S ?? 0);
const RETRY_DELAY_MS = process.env.RETRY_DELAY_MS ? Number(process.env.RETRY_DELAY_MS) : null;
const TIMEOUT_S = Number(process.env.TIMEOUT_S ?? 3600);
const RUN = `fotdload${randomUUID().slice(0, 6)}`;
const DOMAIN = `${RUN}.example.test`;
const RESET_TO = `reset-${RUN}@${DOMAIN}`;
// A day no test uses: its period's mark and send record are this run's alone.
const NOW = new Date("2035-06-15T12:00:05Z");

const { db } = await import("@workspace/db");
const { asyncJobsTable, adminConfigTable, emailListChoicesTable, factOfTheDaySendsTable, factsTable, usersTable, workerLaneHeartbeatsTable } =
  await import("@workspace/db/schema");
const { and, eq, inArray, like, sql } = await import("drizzle-orm");
const email = await import("../src/lib/email");
const { runAsyncJobsWorker } = await import("../src/lib/asyncJobs");
const { runDailyFactOfTheDay } = await import("../src/jobs/factOfTheDay");
const { TASK_INSTANCE_ID, taskLane } = await import("../src/lib/recurringTasks");
const { insertLiveFact } = await import("@workspace/db/live-fact-fixture");
const { buildPlaceholderFactEnrichment, buildPlaceholderGag } = await import("@workspace/api-zod");

// ── The sink: counts, times, and an optional limit ──────────────────────────
const delivered = new Map<string, number>(); // to -> first delivery time
let refused429 = 0;
let resetDeliveredAt: number | null = null;
const windowStarts: number[] = [];
email.installEmailTransportForTestHarness({
  async send(message) {
    if (LATENCY_MS > 0) await new Promise((r) => setTimeout(r, LATENCY_MS));
    if (RATE_PER_S > 0) {
      const now = Date.now();
      while (windowStarts.length && now - windowStarts[0]! >= 1000) windowStarts.shift();
      if (windowStarts.length >= RATE_PER_S) {
        refused429++;
        return {
          error: { name: "rate_limit_exceeded", statusCode: 429, message: "Too many requests. You can only make 10 requests per second." },
          headers: { "retry-after": "1" },
        };
      }
      windowStarts.push(now);
    }
    const to = Array.isArray(message.to) ? message.to[0]! : message.to;
    if (!delivered.has(to)) delivered.set(to, Date.now());
    if (to === RESET_TO && resetDeliveredAt === null) resetDeliveredAt = Date.now();
    return { data: { id: randomUUID() } };
  },
});
email.registerEmailHandler();

// ── Seed ─────────────────────────────────────────────────────────────────────
const retryKeys = [1, 2, 3, 4].map((i) => `async_job_email_retry_delay_${i}_ms`);
const priorConfig = await db.select().from(adminConfigTable).where(inArray(adminConfigTable.key, retryKeys));

async function cleanup(): Promise<void> {
  await db.delete(asyncJobsTable).where(and(eq(asyncJobsTable.queue, "email"), sql`${asyncJobsTable.payload}->>'to' LIKE ${"%@" + DOMAIN}`));
  await db.delete(usersTable).where(like(usersTable.id, `${RUN}_%`));
  await db.delete(factOfTheDaySendsTable).where(eq(factOfTheDaySendsTable.sendDay, "2035-06-15"));
  await db.delete(factsTable).where(like(factsTable.text, `${RUN}%`));
  await db.delete(workerLaneHeartbeatsTable).where(and(
    eq(workerLaneHeartbeatsTable.instanceId, TASK_INSTANCE_ID),
    eq(workerLaneHeartbeatsTable.lane, taskLane("fact_of_the_day")),
  ));
  if (RETRY_DELAY_MS !== null) {
    await db.delete(adminConfigTable).where(inArray(adminConfigTable.key, retryKeys));
    if (priorConfig.length) await db.insert(adminConfigTable).values(priorConfig);
  }
}

// ── Run ──────────────────────────────────────────────────────────────────────
let exitCode = 0;
try {
  const tSeed = Date.now();
  const ids = Array.from({ length: N }, (_, i) => `${RUN}_${String(i).padStart(5, "0")}`);
  for (let i = 0; i < ids.length; i += 1000) {
    const chunk = ids.slice(i, i + 1000);
    await db.insert(usersTable).values(chunk.map((id, j) => ({
      id,
      email: `${id}@${DOMAIN}`,
      emailVerifiedAt: new Date(),
      dateOfBirth: "1990-01-01",
      displayName: `Member ${i + j}`,
      pronouns: (i + j) % 2 ? "she/her" : "he/him",
      onboardingCompletedAt: new Date("2035-01-01T00:00:00Z"),
      marketingConsentAt: new Date("2035-01-01T00:00:00Z"),
      marketingConsentMethod: "ticked",
      marketingConsentWordingVersion: "measure",
    })));
    await db.insert(emailListChoicesTable).values(chunk.flatMap((userId) => [
      { userId, topic: "fact_of_the_day", subscribed: true, source: "signup", changedAt: new Date("2035-01-01T00:00:00Z") },
      { userId, topic: "product_news", subscribed: false, source: "signup", changedAt: new Date("2035-01-01T00:00:00Z") },
    ]));
  }
  await insertLiveFact({ text: `${RUN} {NAME} once out-stared the sun.`, score: 2_000_000_000, enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag());
  if (RETRY_DELAY_MS !== null) {
    await db.delete(adminConfigTable).where(inArray(adminConfigTable.key, retryKeys));
    await db.insert(adminConfigTable).values(retryKeys.map((key) => ({ key, value: String(RETRY_DELAY_MS), label: "measurement (temporary)" })));
  }
  console.log(`[measure] seeded ${N} members in ${Date.now() - tSeed} ms (latency ${LATENCY_MS} ms, limit ${RATE_PER_S || "none"}/s, retry delay ${RETRY_DELAY_MS ?? "default"})`);

  // Other members already in the test database are recipients too; only ours are counted.
  runAsyncJobsWorker();
  const t0 = Date.now();
  const out = await runDailyFactOfTheDay({ now: NOW });
  const t1 = Date.now();
  console.log(`[measure] batch: ${JSON.stringify(out)} — queued in ${t1 - t0} ms`);

  await email.sendEmail({ to: RESET_TO, kind: "password_reset", subject: "Reset (measurement)", text: "reset", html: "<p>reset</p>" });
  const tReset = Date.now();

  const ours = () => [...delivered.keys()].filter((to) => to.endsWith(`@${DOMAIN}`) && to !== RESET_TO).length;
  let lastLog = 0;
  while (Date.now() - t1 < TIMEOUT_S * 1000) {
    await new Promise((r) => setTimeout(r, 500));
    if (Date.now() - lastLog > 15_000) {
      lastLog = Date.now();
      console.log(`[measure]   +${Math.round((Date.now() - t1) / 1000)} s: ${ours()} / ${N} delivered, ${refused429} refused (429)`);
    }
    if (ours() >= N && resetDeliveredAt !== null) break;
  }
  const states = await db.execute(sql`
    SELECT status, count(*)::int AS n, max(attempts)::int AS max_attempts
      FROM async_jobs WHERE queue = 'email' AND payload->>'to' LIKE ${"%@" + DOMAIN}
     GROUP BY status ORDER BY status`);
  const lastDelivery = Math.max(...[...delivered.values()]);
  console.log("[measure] RESULT", JSON.stringify({
    recipients: N,
    latencyMs: LATENCY_MS,
    ratePerSecond: RATE_PER_S || null,
    queueMs: t1 - t0,
    delivered: ours(),
    drainMs: ours() >= N ? lastDelivery - t1 : null,
    passwordResetWaitMs: resetDeliveredAt === null ? null : resetDeliveredAt - tReset,
    refused429,
    rowStates: states.rows,
  }));
  if (ours() < N) exitCode = 2;
} finally {
  await cleanup();
}
process.exit(exitCode);
