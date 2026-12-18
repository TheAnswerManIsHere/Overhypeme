// slow-test-reporter.mjs — a node:test reporter that writes one JSON line per
// finished test: its name, file and duration. The sharded runner gives each
// shard one of these alongside the TAP it prints, then check-slow-tests.mjs
// reads them to list the slowest tests and fail any over the ceiling.
//
// Why: a test that reaches a real production wait (a timer meant for minutes)
// with no test clock installed passes, so nothing failed when one did — it just
// added six minutes to every `Test` run (phase17.maxIt.test.ts, Issue #1971).
//
// Describe blocks (details.type === "suite") are left out: their time is the sum
// of their tests, which are reported themselves.
export default async function* slowTestReporter(source) {
  for await (const event of source) {
    if (event.type !== "test:pass" && event.type !== "test:fail") continue;
    const { name, file, details } = event.data;
    if (details?.type === "suite") continue;
    yield `${JSON.stringify({ name, file: file ?? null, ms: details?.duration_ms ?? 0, failed: event.type === "test:fail" })}\n`;
  }
}
