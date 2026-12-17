/**
 * @purpose The production-mode launcher's Fact of the Day control (Issue #1513): a local-only HTTP endpoint that runs the real daily send for the next New York day, so a browser journey can follow sign-up → Fact of the Day → unsubscribe → the next day's send through the real job, queue, gate and mail sink. Test harness only: the launcher installs it, the deployment entrypoint never imports it.
 * @subsystem email
 *
 * Why it exists. The daily send runs at most once per New York day, and the
 * launcher's own scheduler spends the real day a few minutes after boot (on an
 * empty database it writes the day's mark with no fact to send). So a journey
 * that triggered the send twice on the real day would see the second answer
 * "already-sent" whatever the unsubscribe did, and its "no further send" could
 * never fail. Each call here runs `runDailyFactOfTheDay` itself, unchanged,
 * with `now` set to noon on the New York day after the latest send this
 * database has recorded (and never before tomorrow), so every call is a fresh
 * day for the guard and the picker.
 *
 * It also makes sure one active fact exists, since the production-mode
 * database is seeded with none, and answers only once that run's emails have
 * left the queue, so a journey can read the mail sink straight after.
 *
 * Bound to 127.0.0.1 on PORT + 1000 (8081 → 9081), so no setting is added to
 * the launcher's environment or to CI. The launcher refuses an unmarked
 * database before this module is ever imported.
 */
import { createServer, type Server } from "node:http";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";
import { db } from "@workspace/db";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { sql } from "drizzle-orm";

import { runDailyFactOfTheDay } from "../jobs/factOfTheDay";
import { logger } from "../lib/logger";

export const CONTROL_PORT_OFFSET = 1000;

/** The fact this control adds when the database has no active fact. */
export const CONTROL_FACT_TEXT = "{NAME} once unsubscribed from gravity, and it took the hint.";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The New York calendar date of an instant, as YYYY-MM-DD. */
function newYorkDay(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * The day after the later of today (New York) and the latest recorded send.
 * 17:00 UTC is 12:00 or 13:00 in New York, after that day's 08:00 send mark
 * and before the next, so it falls in the send period of that very day.
 */
async function nextSendInstant(): Promise<Date> {
  const result = await db.execute(sql`SELECT max(send_day)::text AS last FROM fact_of_the_day_sends`);
  const last = (result.rows[0] as { last: string | null } | undefined)?.last ?? null;
  const today = newYorkDay(new Date());
  const base = last && last > today ? last : today;
  return new Date(`${addDays(base, 1)}T17:00:00Z`);
}

async function ensureOneFact(): Promise<void> {
  const result = await db.execute(sql`SELECT 1 FROM facts WHERE is_active LIMIT 1`);
  // A live fact needs an approved gag (migration 0139); the shared fixture writes both.
  if (result.rows.length === 0) {
    await insertLiveFact({ text: CONTROL_FACT_TEXT, score: 1, enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag());
  }
}

/** Waits until every email job created after `afterId` has been claimed and finished. */
async function waitForEmailQueue(afterId: number, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const result = await db.execute(sql`
      SELECT count(*)::int AS open FROM async_jobs
       WHERE queue = 'email' AND id > ${afterId} AND status IN ('pending', 'processing')`);
    if (((result.rows[0] as { open: number }).open) === 0) return;
    if (Date.now() > deadline) throw new Error("the day's emails did not leave the queue within a minute");
    await new Promise((r) => setTimeout(r, 500));
  }
}

async function runNextDay(): Promise<Record<string, unknown>> {
  await ensureOneFact();
  const before = await db.execute(sql`SELECT coalesce(max(id), 0)::int AS id FROM async_jobs`);
  const afterId = (before.rows[0] as { id: number }).id;
  const now = await nextSendInstant();
  const result = await runDailyFactOfTheDay({ now });
  await waitForEmailQueue(afterId);
  return { ...result, sendDay: newYorkDay(now) };
}

export function installFactOfTheDayControl(apiPort: number): Server {
  const port = apiPort + CONTROL_PORT_OFFSET;
  const server = createServer((req, res) => {
    if (req.method !== "POST" || req.url !== "/fact-of-the-day/next-day") {
      res.writeHead(404).end();
      return;
    }
    runNextDay().then(
      (body) => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(body)),
      (err: unknown) => {
        logger.error({ err }, "[fact-of-the-day control] the run failed");
        res.writeHead(500, { "Content-Type": "application/json" }).end(JSON.stringify({ error: String(err) }));
      },
    );
  });
  server.listen(port, "127.0.0.1");
  return server;
}
