/**
 * @purpose The Invites screen's words (launch Phase 13, increment 4): every invite state, every per-person send outcome, the invitee's name column and an admission's success and lost-connection lines (issue #1828) said in plain words, and which actions an invite offers.
 * @subsystem admin-console
 */
import { formatShortDate } from "@/lib/formatDate";

export type InviteStatus = "sent" | "opened" | "joined" | "revoked" | "expired";
export type SendOutcome = "sent" | "already_member" | "already_invited" | "invalid" | "invalid_name" | "blocked" | "failed";

export interface InviteRow {
  id: number;
  email: string | null;
  /** The invitee's names (#1600); null on an admission, on an invite sent before invites had names, and once retention clears the row. */
  firstName: string | null;
  lastName: string | null;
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
  /** For `invalid_name`: the name rule's own words. */
  error?: string;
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
    case "invalid_name": return "Needs a first and last name, nothing sent";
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

/**
 * The name column (#1600): the invitee's name; a dash where the invite never had
 * one (an admission, or an invite sent before names); "(deleted)" once retention
 * cleared the address, and the names with it.
 */
export function inviteeNameWords(row: Pick<InviteRow, "firstName" | "lastName" | "email">): string {
  const name = [row.firstName, row.lastName].filter((n) => n != null && n !== "").join(" ");
  if (name !== "") return name;
  return row.email == null ? "(deleted)" : "—";
}

/** Resend greets the person by name, so an invite without names asks for them first. */
export function resendNeedsNames(row: Pick<InviteRow, "firstName" | "lastName">): boolean {
  return !row.firstName || !row.lastName;
}

/** Outcomes that leave the person's line in the box for another try. */
export function stayInBox(outcome: SendOutcome): boolean {
  return outcome === "invalid" || outcome === "invalid_name" || outcome === "failed";
}

/** A date for the list: the day, in the admin's own time zone, or a dash. */
export function shortDate(iso: string | null): string {
  return iso ? formatShortDate(iso) : "—";
}

/** The send summary line: how many of how many went out. */
export function sendSummary(results: SendResultRow[]): string {
  const sent = results.filter((r) => r.outcome === "sent").length;
  return `${sent} of ${results.length} ${results.length === 1 ? "person" : "people"} sent an invite.`;
}

/** A successful admission (issue #1828), with the invite number to add to the Seed roster. A refusal shows the server's own words. */
export function admittedWords(inviteId: number | null | undefined): string {
  return inviteId != null ? `Admitted — invite #${inviteId}` : "Admitted";
}

/**
 * A lost connection may have lost the server's answer after it did the work,
 * so none of these four says nothing changed (Issue #2292).
 */
export const ADMIT_CONNECTION_LOST =
  "The connection failed, so we don't know whether the account was admitted. Refresh the list below, or check the member's History in Admin → Users, before trying again.";
export const SEND_CONNECTION_LOST =
  "The connection failed, so we don't know whether the invites were sent. Refresh the list below before trying again.";
export const RESEND_CONNECTION_LOST =
  "The connection failed, so we don't know whether the invite was sent again. Refresh the list below before trying again: another resend stops the link in the last email working.";
export const REVOKE_CONNECTION_LOST =
  "The connection failed, so we don't know whether the invite was revoked. Refresh the list below before trying again.";
