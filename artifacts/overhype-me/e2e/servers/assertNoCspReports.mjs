/**
 * @purpose Fails the enforced-CSP E2E lane when the browser reported any Content Security Policy violation during the journeys, other than the probe page's deliberate one.
 * @subsystem security
 *
 * Launch Phase 15, increment 3f. Reads the JSON lines `builtSite.mjs` wrote to
 * each `CSP_REPORT_LOG` named on the command line. Every report is a
 * violation of the enforced policy, so something a journey loaded was
 * blocked; the one exception is the probe page (`PROBE_PATH`), whose
 * disallowed script `enforcedWebCsp.spec.ts` plants on purpose, and that
 * spec asserts its own report. A missing log means no report was sent, which
 * is clean.
 *
 * Usage: node assertNoCspReports.mjs <log> [<log> ...]
 */
import { existsSync, readFileSync } from "node:fs";

/** The probe page's path, where enforcedWebCsp.spec.ts plants its violation. */
export const PROBE_PATH = "/__csp-enforcement-probe";

/**
 * The violation a recorded report carries. Both policies report by
 * `report-uri` alone, so the browser sends the `csp-report` form; any other
 * shape yields `{}` and so is never mistaken for the probe's.
 */
export function cspReportOf(report) {
  const inner = report?.body?.["csp-report"];
  return inner && typeof inner === "object" ? inner : {};
}

/** True when the report came from the probe page. */
export function isProbeReport(report) {
  try {
    return new URL(String(cspReportOf(report)["document-uri"])).pathname === PROBE_PATH;
  } catch {
    return false;
  }
}

/** The reports in one log, parsed. */
export function readReports(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const files = process.argv.slice(2);
  if (files.length === 0) {
    console.error("assertNoCspReports: name at least one report log");
    process.exit(2);
  }
  const unexpected = [];
  for (const file of files) {
    for (const report of readReports(file)) if (!isProbeReport(report)) unexpected.push({ file, ...report });
  }
  if (unexpected.length > 0) {
    console.error(`::error::${unexpected.length} Content Security Policy violation(s) under the enforced web policy:`);
    for (const report of unexpected) console.error(JSON.stringify(report));
    process.exit(1);
  }
  console.log(`assertNoCspReports: no violation outside the probe page in ${files.join(", ")}`);
}
