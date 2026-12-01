/**
 * Hands one child-safety case's evidence to its recipient, server-side
 * (launch Phase 14, increment 7; docs/engineering/child-safety-procedure.md,
 * "Handing evidence over"). Run only on David's instruction, with counsel.
 *
 *   pnpm --filter @workspace/api-server exec tsx scripts/transfer-child-safety-evidence.ts \
 *     --case <id> --to <recipient's https upload address> \
 *     --recipient "<who>" --reason "<the request it answers>" --admin <admin email>
 *
 * Nothing is downloaded to the machine running it and no link to our storage
 * is made: the bytes stream from storage to the recipient's address. The
 * transfer is written to the safety audit log, attributed to --admin.
 */
import { installStdioGuard } from "../src/lib/stdioGuard.js";
installStdioGuard();

import { db, usersTable } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { isReachableAdminSql } from "../src/lib/adminIdentity";
import { transferEvidence } from "../src/lib/moderation/evidenceTransfer";

function arg(name: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? (process.argv[i + 1] ?? "") : "";
}

async function main() {
  const caseId = Number(arg("case"));
  const adminEmail = arg("admin").trim().toLowerCase();
  if (!Number.isInteger(caseId) || caseId <= 0) throw new Error("--case <id> is required");
  if (!adminEmail) throw new Error("--admin <admin email> is required");
  const [admin] = await db.select({ id: usersTable.id, email: usersTable.email }).from(usersTable).where(and(eq(usersTable.email, adminEmail), isReachableAdminSql())).limit(1);
  if (!admin) throw new Error(`No active admin account with the email ${adminEmail}`);
  const result = await transferEvidence({
    caseId,
    uploadUrl: arg("to"),
    recipient: arg("recipient"),
    reason: arg("reason"),
    actor: { userId: admin.id, label: admin.email ?? `admin:${admin.id}` },
  });
  console.log(`Delivered case ${caseId}: ${result.bytes} bytes, sha256 ${result.sha256}, recipient answered HTTP ${result.status}. Attempt ${result.attemptId} is recorded in the audit log.`);
}

main().then(() => process.exit(0), (err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
