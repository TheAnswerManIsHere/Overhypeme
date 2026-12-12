/**
 * @purpose The Invites screen's words (launch Phase 13, increment 4): every invite state, every per-address send outcome and every Admit outcome (issue #1828) said in plain words, and which actions an invite offers.
 * @subsystem admin-console
 */
import { formatShortDate } from "@/lib/formatDate";

export type InviteStatus = "sent" | "opened" | "joined" | "revoked" | "expired";
export type SendOutcome = "sent" | "already_member" | "already_invited" | "invalid" | "blocked" | "failed";

export interface InviteRow {
  id: number;
  email: string | null;
  status: InviteStatus;
  sentAt: string;
  openedAt: string | null;
  joinedAt: string | null;
  joinedEmail: string | null;
  joinedAccountDeleted: boolean;
  revokedAt: string | null;
  expiresAt: string;
}

export interface SendResultRow {
  address: string;
  outcome: SendOutcome;
}

/** The invite's state, as the list shows it. */
export function inviteStateWords(row: Pick<InviteRow, "status" | "joinedAccountDeleted">): string {
  switch (row.status) {
    case "sent": return "Sent, not yet opened";
    case "opened": return "Opened, not yet joined";
    case "joined": return row.joinedAccountDeleted ? "Joined (account since deleted)" : "Joined";
    case "revoked": return "Revoked";
    case "expired": return "Expired, never used";
  }
}

/** What happened to one address of a send. */
export function sendOutcomeWords(outcome: SendOutcome): string {
  switch (outcome) {
    case "sent": return "Invite sent";
    case "already_member": return "Already a member, nothing sent. If they can't take part, use Admit below";
    case "already_invited": return "Already invited, nothing sent. Use Resend in the list below";
    case "invalid": return "Not a valid email address";
    case "blocked": return "This address asked not to receive invites, nothing sent";
    case "failed": return "Could not be sent. Try this address again";
  }
}

/** Resend makes a new link and restarts the time; it needs the address and an invite nobody has used or withdrawn. */
export function canResend(row: Pick<InviteRow, "status" | "email">): boolean {
  return row.email != null && (row.status === "sent" || row.status === "opened" || row.status === "expired");
}

/** Revoke stops the link working; a joined or already revoked invite has nothing to stop. */
export function canRevoke(row: Pick<InviteRow, "status">): boolean {
  return row.status === "sent" || row.status === "opened" || row.status === "expired";
}

/** A date for the list: the day, in the admin's own time zone, or a dash. */
export function shortDate(iso: string | null): string {
  return iso ? formatShortDate(iso) : "—";
}

/** The send summary line: how many of how many went out. */
export function sendSummary(results: SendResultRow[]): string {
  const sent = results.filter((r) => r.outcome === "sent").length;
  return `${sent} of ${results.length} ${results.length === 1 ? "address" : "addresses"} sent an invite.`;
}

/** What Admit (issue #1828) can answer: the account admitted, or why not. */
export type AdmitOutcome = "admitted" | "invalid" | "no_account" | "ambiguous" | "admin" | "already_in" | "leaving";

/** One admission's result, in words. The server sends the same words for a refusal; these are the screen's own copy. */
export function admitOutcomeWords(outcome: AdmitOutcome, inviteId?: number | null): string {
  switch (outcome) {
    case "admitted": return inviteId != null ? `Admitted — invite #${inviteId}` : "Admitted";
    case "invalid": return "Not a valid email address.";
    case "no_account": return "No account uses this address. Send an invite instead.";
    case "ambiguous": return "More than one account uses this address. Find the right one in Admin → Users.";
    case "admin": return "This is an admin account. It doesn't need an invite.";
    case "already_in": return "This account already has an invite recorded.";
    case "leaving": return "This account is being deleted.";
  }
}

/** A lost connection may have lost an admission's answer after it committed, so it never says nothing changed. */
export const ADMIT_CONNECTION_LOST =
  "The connection failed, so we don't know whether the account was admitted. Refresh the list below, or check the member's History in Admin → Users, before trying again.";
