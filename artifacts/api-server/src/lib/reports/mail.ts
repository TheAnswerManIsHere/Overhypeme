/**
 * @purpose The two report mails (launch Phase 9, increment 2): the owner's notice that their item is hidden while a report is reviewed, and its outcome; and a legal reporter's outcome (Q10: 1). Both go through the durable email queue; the owner's is delivered to a suspended account too (`SUSPENSION_PERMITTED_KINDS`). Each send is recorded on the report.
 * @subsystem community
 */
import { eq } from "drizzle-orm";
import { db } from "@workspace/db";
import { contentReportsTable, usersTable, type ContentReport, type ReportTargetKind } from "@workspace/db/schema";
import { sendEmail } from "../email";
import { logger } from "../logger";

export const NOUN: Record<ReportTargetKind, string> = {
  meme: "meme", overhype: "Overhype", photo: "photo", fact: "fact", comment: "comment",
};

export const CATEGORY_WORDS: Record<ContentReport["category"], string> = {
  spam: "spam",
  harassment: "harassment or hate",
  sexual_violent: "sexual or violent content",
  minor: "content involving a minor",
  about_me: "a picture of someone, or about them, without their permission",
  copyright: "copyright",
  other: "something else",
};

export type OwnerNotice = "hidden" | "removed" | "restored";

export function ownerNoticeEmail(kind: ReportTargetKind, category: ContentReport["category"], notice: OwnerNotice): { subject: string; text: string } {
  const noun = NOUN[kind];
  if (notice === "hidden") {
    return {
      subject: `Your ${noun} is hidden while we review a report`,
      text: [
        `Someone reported one of your ${noun}s on Overhype.me as ${CATEGORY_WORDS[category]}.`,
        `While we review it, it is hidden from everyone, you included. It stays in your Library, marked "Hidden while we review a report", and you can still delete it.`,
        `If you think this is a mistake, reply to this email and tell us why.`,
      ].join("\n\n"),
    };
  }
  if (notice === "removed") {
    return {
      subject: `Your ${noun} stays hidden after review`,
      text: [
        `We reviewed a report about one of your ${noun}s on Overhype.me (${CATEGORY_WORDS[category]}) and it will stay hidden.`,
        `It stays in your Library, marked, and you can still delete it. If you think we got this wrong, reply to this email and tell us why.`,
      ].join("\n\n"),
    };
  }
  return {
    subject: `A report about your ${noun} is closed`,
    text: `We reviewed a report about one of your ${noun}s on Overhype.me, and it is no longer hidden because of that report. Nothing else about it changed.`,
  };
}

/** The email of the account that owned a reported item, while it still exists. */
export async function ownerEmailOf(report: ContentReport): Promise<string | null> {
  const ownerId = typeof report.targetSnapshot.ownerId === "string" ? report.targetSnapshot.ownerId : null;
  if (!ownerId) return null;
  const [u] = await db.select({ email: usersTable.email }).from(usersTable).where(eq(usersTable.id, ownerId)).limit(1);
  return u?.email ?? null;
}

/** Tell an item's owner; recorded on the report. Never throws. */
export async function notifyOwner(report: ContentReport, notice: OwnerNotice): Promise<void> {
  try {
    const email = await ownerEmailOf(report);
    if (!email) return;
    await sendEmail({ to: email, kind: "report_owner_notice", ...ownerNoticeEmail(report.targetKind, report.category, notice) });
    await db.update(contentReportsTable).set({ ownerNotifiedAt: new Date() }).where(eq(contentReportsTable.id, report.id));
  } catch (err) {
    logger.warn({ err, reportId: report.id }, "[reports] owner notice not queued");
  }
}

export function reporterOutcomeEmail(reference: string, upheld: boolean): { subject: string; text: string } {
  return {
    subject: `Your report ${reference}: the outcome`,
    text: upheld
      ? `We reviewed your report ${reference} and the item is no longer shown on Overhype.me. Thank you for telling us.`
      : `We reviewed your report ${reference} and decided not to remove the item. If you have more to tell us, reply to this email.`,
  };
}

export function referenceFor(reportId: number): string {
  return `R-${reportId.toString(36).toUpperCase()}`;
}

/** Tell a legal reporter who left an address the outcome (Q10: 1); recorded on the report. Never throws. */
export async function notifyReporter(report: ContentReport, upheld: boolean): Promise<void> {
  if (report.intake !== "legal" || !report.reporterEmail) return;
  try {
    await sendEmail({ to: report.reporterEmail, kind: "report_outcome", ...reporterOutcomeEmail(referenceFor(report.id), upheld) });
    await db.update(contentReportsTable).set({ reporterNotifiedAt: new Date() }).where(eq(contentReportsTable.id, report.id));
  } catch (err) {
    logger.warn({ err, reportId: report.id }, "[reports] reporter outcome not queued");
  }
}
