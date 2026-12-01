/**
 * @purpose The one way child-safety evidence leaves the system (plan S-f): streams one case's preserved bytes, server-side, to an upload address the recipient supplies (NCMEC, or law enforcement under legal process, with counsel), requiring the case, the recipient and a reason, and records the transfer in the audit log. Run only on David's instruction, from the operator script; no screen calls it.
 * @subsystem legal-safety
 */
import { createHash } from "node:crypto";
import { PassThrough, Readable } from "node:stream";
import { db } from "@workspace/db";
import { ncmecReportsTable, ncmecSafetyAuditLogTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";

export interface EvidenceTransferInput {
  caseId: number;
  /** The recipient's own upload address. HTTPS only; never one of ours. */
  uploadUrl: string;
  /** Who receives it, e.g. "NCMEC" or the agency and case number. */
  recipient: string;
  reason: string;
  /** The admin running the transfer, as the audit log attributes it. */
  actor: { userId: string | null; label: string };
}

export interface EvidenceTransferResult {
  bytes: number;
  sha256: string;
  status: number;
}

/** Opens the evidence for reading. Replaced in tests. */
export type EvidenceOpener = (evidenceUri: string) => Promise<{ stream: Readable; contentType: string | null }>;

async function openFromStorage(evidenceUri: string): Promise<{ stream: Readable; contentType: string | null }> {
  const { ObjectStorageService } = await import("../objectStorage");
  const file = await new ObjectStorageService().getObjectEntityFile(evidenceUri);
  const [meta] = await file.getMetadata();
  return { stream: file.createReadStream(), contentType: (meta.contentType as string | undefined) ?? null };
}

export class EvidenceTransferError extends Error {}

export async function transferEvidence(input: EvidenceTransferInput, open: EvidenceOpener = openFromStorage, doFetch: typeof fetch = fetch): Promise<EvidenceTransferResult> {
  const recipient = input.recipient.trim();
  const reason = input.reason.trim();
  if (!recipient) throw new EvidenceTransferError("Name the recipient.");
  if (!reason) throw new EvidenceTransferError("Give the reason (the request or legal process it answers).");
  if (!input.actor.label.trim()) throw new EvidenceTransferError("The transfer must be attributed to the admin running it.");
  let url: URL;
  try { url = new URL(input.uploadUrl); } catch { throw new EvidenceTransferError("The upload address is not a URL."); }
  if (url.protocol !== "https:") throw new EvidenceTransferError("The upload address must be HTTPS.");

  const [row] = await db.select({ evidenceUri: ncmecReportsTable.evidenceUri, evidenceDeletedAt: ncmecReportsTable.evidenceDeletedAt }).from(ncmecReportsTable).where(eq(ncmecReportsTable.id, input.caseId)).limit(1);
  if (!row) throw new EvidenceTransferError(`No case ${input.caseId}.`);
  if (row.evidenceDeletedAt) throw new EvidenceTransferError(`Case ${input.caseId}'s evidence was deleted on ${row.evidenceDeletedAt.toISOString()}.`);

  const { stream, contentType } = await open(row.evidenceUri);
  // Hash and count the bytes as they pass through to the recipient.
  const hash = createHash("sha256");
  let bytes = 0;
  const counted = new PassThrough({ transform(chunk: Buffer, _enc, done) { hash.update(chunk); bytes += chunk.length; done(null, chunk); } });
  stream.pipe(counted);
  const res = await doFetch(url, {
    method: "PUT",
    headers: { "Content-Type": contentType ?? "application/octet-stream" },
    body: Readable.toWeb(counted) as unknown as RequestInit["body"],
    duplex: "half",
  } as RequestInit);
  const sha256 = hash.digest("hex");

  // Recorded whatever the answer, so an attempt that sent bytes is never unlogged.
  // The address itself is not recorded: it may carry the recipient's token.
  await db.insert(ncmecSafetyAuditLogTable).values({
    reportId: input.caseId,
    actorUserId: input.actor.userId,
    actorLabel: input.actor.label,
    action: "evidence_transferred",
    reason,
    afterState: { recipient, host: url.host, bytes, sha256, status: res.status, ok: res.ok },
  });
  if (!res.ok) throw new EvidenceTransferError(`The recipient refused the upload (HTTP ${res.status}). The attempt is recorded.`);
  return { bytes, sha256, status: res.status };
}
