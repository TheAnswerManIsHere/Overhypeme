/**
 * @purpose The one way child-safety evidence leaves the system (plan S-f): streams one case's preserved bytes, server-side, to an upload address the recipient supplies (NCMEC, or law enforcement under legal process, with counsel), requiring the case, the recipient and a reason, and records the transfer in the audit log. Run only on David's instruction, from the operator script; no screen calls it.
 * @subsystem legal-safety
 */
import { createHash, randomUUID } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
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
  attemptId: string;
  bytes: number;
  sha256: string;
  status: number;
}

/** Opens the evidence for reading. Replaced in tests. */
export type EvidenceOpener = (evidenceUri: string) => Promise<{ stream: Readable; contentType: string | null }>;

/** Opens a case's preserved evidence for reading, in-process. The automated filing reads through it too. */
export async function openFromStorage(evidenceUri: string): Promise<{ stream: Readable; contentType: string | null }> {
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

  // The attempt is committed before a byte is read, so evidence never leaves
  // without a record. If this write fails, nothing is sent. The outcome is a
  // second, paired row (the ledger is append-only): an attempt with no
  // outcome row is an unresolved transfer, findable by its attempt id.
  // Neither row holds the address, which may carry the recipient's token.
  const attemptId = randomUUID();
  const audit = (action: "evidence_transfer_started" | "evidence_transferred", afterState: Record<string, unknown>) =>
    db.insert(ncmecSafetyAuditLogTable).values({
      reportId: input.caseId, actorUserId: input.actor.userId, actorLabel: input.actor.label, action, reason, attemptId, afterState,
    });
  await audit("evidence_transfer_started", { recipient, host: url.host });

  const hash = createHash("sha256");
  let bytes = 0;
  let res: Response | null = null;
  let failure: string | null = null;
  const abort = new AbortController();
  try {
    const { stream, contentType } = await open(row.evidenceUri);
    // Hash and count the bytes as they pass through to the recipient.
    const counted = new Transform({ transform(chunk: Buffer, _enc, done) { hash.update(chunk); bytes += chunk.length; done(null, chunk); } });
    // A storage failure aborts the upload; a failed upload ends the read.
    const reading = pipeline(stream, counted).catch((err: unknown) => { abort.abort(err); throw err; });
    try {
      [res] = await Promise.all([
        doFetch(url, {
          method: "PUT",
          headers: { "Content-Type": contentType ?? "application/octet-stream" },
          body: Readable.toWeb(counted) as unknown as RequestInit["body"],
          duplex: "half",
          signal: abort.signal,
        } as RequestInit),
        reading,
      ]);
    } catch (err) {
      stream.destroy();
      counted.destroy();
      throw err;
    }
  } catch (err) {
    // Only the error's kind is kept: a network error's message can carry the address.
    failure = err instanceof Error ? (err as { code?: string }).code ?? err.name : "error";
  }
  const sha256 = hash.digest("hex");
  // A failure after bytes left is not proof that nothing arrived.
  const outcome = res ? (res.ok ? "delivered" : "refused") : bytes > 0 ? "uncertain" : "not_sent";
  try {
    await audit("evidence_transferred", { recipient, host: url.host, outcome, bytes, sha256, status: res?.status ?? null, failure });
  } catch {
    throw new EvidenceTransferError(`Transfer attempt ${attemptId} ended "${outcome}" (${bytes} bytes), but its outcome could not be recorded. The attempt row stands; record the outcome by hand.`);
  }
  if (outcome !== "delivered") {
    throw new EvidenceTransferError(
      outcome === "refused"
        ? `The recipient refused the upload (HTTP ${res!.status}). Attempt ${attemptId} is recorded.`
        : `The transfer failed (${failure}) after ${bytes} bytes; delivery is ${outcome === "uncertain" ? "uncertain" : "not made"}. Attempt ${attemptId} is recorded.`,
    );
  }
  return { attemptId, bytes, sha256, status: res!.status };
}
