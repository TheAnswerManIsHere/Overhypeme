/**
 * @purpose The Invites screen's pasted list (#1600; docs/plans/PLAN_INVITE_NAMES_PREFILL.md, *Testing Plan*): commas, spreadsheet tabs and multi-word last names parse into people; a line without all three fields, or whose last field is not an address, is reported, never guessed at.
 * @subsystem accounts-auth
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseInviteeLine, parseInviteeList } from "@workspace/api-zod";

describe("parseInviteeLine", () => {
  it("reads First, Last, email with commas", () => {
    assert.deepEqual(parseInviteeLine(" Sam , Lee , sam@example.com "), { firstName: "Sam", lastName: "Lee", email: "sam@example.com" });
  });
  it("reads a row copied from a spreadsheet, splitting on tabs only (a comma inside a cell stays)", () => {
    assert.deepEqual(parseInviteeLine("Ana\tde la Cruz, Jr\tana@example.com"), { firstName: "Ana", lastName: "de la Cruz, Jr", email: "ana@example.com" });
  });
  it("joins every middle field into the last name", () => {
    assert.deepEqual(parseInviteeLine("Ana, de la, Cruz, ana@example.com"), { firstName: "Ana", lastName: "de la Cruz", email: "ana@example.com" });
  });
  it("refuses a line short of three fields, or whose last field is not an address", () => {
    assert.equal(parseInviteeLine("sam@example.com"), null);
    assert.equal(parseInviteeLine("Sam, sam@example.com"), null);
    assert.equal(parseInviteeLine("Sam, Lee, not an address"), null);
    assert.equal(parseInviteeLine("Sam, , , sam@example.com"), null);
  });
});

describe("parseInviteeList", () => {
  it("keeps every non-blank line, in order, with what it parsed to", () => {
    const out = parseInviteeList("Sam, Lee, sam@example.com\r\n\n  bad line  \nKim\tPark\tkim@example.com\n");
    assert.deepEqual(out.map((l) => [l.line, l.invitee?.email ?? null]), [
      ["Sam, Lee, sam@example.com", "sam@example.com"],
      ["bad line", null],
      ["Kim\tPark\tkim@example.com", "kim@example.com"],
    ]);
  });
});
