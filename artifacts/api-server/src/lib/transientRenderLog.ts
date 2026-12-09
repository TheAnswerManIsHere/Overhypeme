/**
 * Phase-4 audit logger for the transient render endpoints.
 *
 * Every call to /api/render-preview and /api/render-download — successful,
 * rejected, or errored — produces one row in `transient_renders`. Raw IPs
 * are never stored; we hash them with a server-side salt so source-IP queries
 * still work for abuse pattern detection without retaining PII (Phase-1
 * audit-PII principle).
 */

import type { Request } from "express";
import { db } from "@workspace/db";
import { transientRendersTable } from "@workspace/db/schema";
import { logger } from "./logger";
import { hashIp } from "./ipSalt";
import { clientAddress } from "./clientAddress";

/**
 * The caller's address for an audit row or a per-address limit. The reading —
 * `CF-Connecting-IP` believed only on a request that came through a Cloudflare
 * address, the connecting peer otherwise (Issue #1715) — lives in
 * `./clientAddress`; this name is kept because every per-address limit imports
 * it from here.
 */
export function ipFromRequest(req: Request): string {
  return clientAddress(req);
}

// Re-exported so existing callers keep importing the hash from the audit
// module. The implementation lives in ./ipSalt, whose import graph is free of
// `@workspace/db` so the boot assertion can run before the database loads.
export { hashIp };

export type TransientRenderEndpoint = "preview" | "download";
export type TransientRenderResult = "success" | "rejected" | "error";

export interface TransientRenderLogEntry {
  endpoint: TransientRenderEndpoint;
  factId?: number | null;
  userId?: string | null;
  ip: string;
  mode?: string | null;
  result: TransientRenderResult;
  rejectionReason?: string | null;
  latencyMs?: number | null;
}

/**
 * Insert a single row into `transient_renders`. Failures are logged at WARN
 * but never thrown — the audit table is best-effort metrics and must not fail
 * a user's render. Callers should always treat this as fire-and-forget.
 */
export async function logTransientRender(entry: TransientRenderLogEntry): Promise<void> {
  try {
    await db.insert(transientRendersTable).values({
      endpoint: entry.endpoint,
      factId: entry.factId ?? null,
      userId: entry.userId ?? null,
      ipHash: hashIp(entry.ip),
      mode: entry.mode ?? null,
      result: entry.result,
      rejectionReason: entry.rejectionReason ?? null,
      latencyMs: entry.latencyMs ?? null,
    });
  } catch (err) {
    logger.warn({ err, entry: { ...entry, ip: "<redacted>" } }, "[transientRenderLog] insert failed");
  }
}
