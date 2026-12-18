/**
 * @purpose The Invites screen's pasted list of people (#1600; docs/plans/PLAN_INVITE_NAMES_PREFILL.md): one person per line, `First, Last, email` or tab-separated as copied from a spreadsheet. Parsed once, in the browser, into the structured people the send request carries; the server validates every field and never sees the text.
 * @subsystem accounts-auth
 */

/** The most people one send takes (plan: "up to 50 at a time"); the server holds the same bound. */
export const INVITEE_BATCH_MAX = 50;

export interface Invitee {
  firstName: string;
  lastName: string;
  email: string;
}

export interface InviteeLine {
  /** The line as typed, trimmed: what goes back in the box when it was not sent. */
  line: string;
  invitee: Invitee | null;
}

/**
 * One line: split on tabs when it has any, else on commas. The last field is the
 * address; the first is the first name; everything between is the last name,
 * joined by a space ("Lee, Jr." becomes "Lee Jr.", since the name rule admits no
 * comma). Fewer than three non-empty
 * fields, or an address with no "@", is a line that does not parse.
 */
export function parseInviteeLine(raw: string): Invitee | null {
  const fields = (raw.includes("\t") ? raw.split("\t") : raw.split(","))
    .map((f) => f.trim())
    .filter((f) => f.length > 0);
  if (fields.length < 3) return null;
  const email = fields[fields.length - 1]!;
  if (!email.includes("@") || /\s/.test(email)) return null;
  const firstName = fields[0]!;
  const lastName = fields.slice(1, -1).join(" ");
  return { firstName, lastName, email };
}

/** Every non-blank line, in order, with what it parsed to (null when it did not). */
export function parseInviteeList(text: string): InviteeLine[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .map((line) => ({ line, invitee: parseInviteeLine(line) }));
}
