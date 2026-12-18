/**
 * @purpose The Invites screen's words (launch Phase 13, increment 4): every invite state and every per-person outcome is said in words, the invitee's name column (#1600), and only an invite with something to resend or stop offers that action.
 * @subsystem admin-console
 */
import { describe, expect, it } from "vitest";
import { admittedWords, canResend, canRevoke, inviteStateWords, inviteeNameWords, resendNeedsNames, sendOutcomeWords, sendSummary, stayInBox, type InviteStatus, type SendOutcome } from "./invitesModel";

const STATUSES: InviteStatus[] = ["sent", "opened", "joined", "revoked", "expired"];
const OUTCOMES: SendOutcome[] = ["sent", "already_member", "already_invited", "invalid", "invalid_name", "blocked", "failed"];

describe("invitesModel", () => {
  it("says every state in words, and a joined account that was deleted", () => {
    expect(STATUSES.map((status) => inviteStateWords({ status, joinedAccountDeleted: false }))).toEqual([
      "Sent, not yet opened", "Opened, not yet joined", "Joined", "Revoked", "Expired, never used",
    ]);
    expect(inviteStateWords({ status: "joined", joinedAccountDeleted: true })).toBe("Joined (account since deleted)");
  });

  it("says every send outcome in words", () => {
    const words = OUTCOMES.map(sendOutcomeWords);
    expect(new Set(words).size).toBe(OUTCOMES.length);
    expect(sendOutcomeWords("already_member")).toMatch(/Already a member/);
    expect(sendOutcomeWords("blocked")).toMatch(/asked not to receive invites/);
  });

  it("offers resend and revoke only where they do something", () => {
    expect(STATUSES.filter((status) => canResend({ status, email: "a@b.co" }))).toEqual(["sent", "opened", "expired"]);
    expect(canResend({ status: "expired", email: null })).toBe(false);
    expect(STATUSES.filter((status) => canRevoke({ status }))).toEqual(["sent", "opened", "expired"]);
  });

  it("counts what went out", () => {
    expect(sendSummary([{ address: "a@b.co", outcome: "sent" }, { address: "x", outcome: "invalid" }])).toBe("1 of 2 people sent an invite.");
    expect(sendSummary([{ address: "a@b.co", outcome: "sent" }])).toBe("1 of 1 person sent an invite.");
  });
});

describe("Admit words (issue #1828)", () => {
  it("names the invite on success, and Send points an existing member at Admit", () => {
    expect(admittedWords(9)).toBe("Admitted — invite #9");
    expect(sendOutcomeWords("already_member")).toMatch(/use Admit below/);
  });
});

describe("Names (#1600)", () => {
  it("shows the name, a dash where an invite never had one, and (deleted) once retention cleared it", () => {
    expect(inviteeNameWords({ firstName: "Sam", lastName: "Lee", email: "a@b.co" })).toBe("Sam Lee");
    expect(inviteeNameWords({ firstName: null, lastName: null, email: "a@b.co" })).toBe("—");
    expect(inviteeNameWords({ firstName: null, lastName: null, email: null })).toBe("(deleted)");
  });

  it("asks for names before resending an invite without them", () => {
    expect(resendNeedsNames({ firstName: null, lastName: null })).toBe(true);
    expect(resendNeedsNames({ firstName: "Sam", lastName: "Lee" })).toBe(false);
  });

  it("keeps only what another try could fix in the box", () => {
    expect(OUTCOMES.filter(stayInBox)).toEqual(["invalid", "invalid_name", "failed"]);
  });
});
