/**
 * @purpose Proves the failure-copy invariant (Phase 17, increment 1): for each condition a member can meet — an unhandled server failure, a dropped connection, a coded refusal, an uncoded refusal — the words come from our table or the surface's line, never from a response body's error/message or an exception's message; the one way server text reaches a member is the declared member-facing field.
 * @subsystem frontend-shell
 */
import { describe, expect, it } from "vitest";
import {
  FailedRequest, NO_CONNECTION, SIGNED_OUT, TOO_MANY_TRIES, failureCopy, failureFromResponse, failureOf, readFailure,
} from "./failure-copy";
import { READ_ONLY_REFUSED_FULL } from "./readOnlyCopy";

const SURFACE = { fallback: "That didn't save. Try again." };
const RAW = "TypeError: cannot read properties of undefined (reading 'id') at db.ts:42";

/** The generated client's ApiError shape: status, data, and a message built from the body. */
const apiError = (status: number, data: unknown) => Object.assign(new Error(`HTTP ${status}: ${RAW}`), { status, data });

describe("no raw error reaches a member", () => {
  it("an unhandled server failure gets our words, not the server's or the exception's", () => {
    for (const err of [
      apiError(500, { error: RAW, code: "INTERNAL" }),
      apiError(500, { error: RAW }),
      apiError(502, `<html>${RAW}</html>`),
      new FailedRequest(failureOf(500, { error: RAW, message: RAW })),
    ]) {
      const words = failureCopy(err, SURFACE);
      expect(words).not.toContain(RAW);
      expect(words).not.toMatch(/HTTP|500|Internal server error/);
    }
    expect(failureCopy(apiError(500, { error: RAW, code: "INTERNAL" }), SURFACE)).toBe("Something went wrong on our side. Try again in a moment.");
    expect(failureCopy(apiError(503, { error: RAW }), SURFACE)).toBe(SURFACE.fallback);
  });

  it("a dropped connection says so", () => {
    expect(failureCopy(new TypeError("Failed to fetch"), SURFACE)).toBe(NO_CONNECTION);
    expect(failureCopy(new TypeError("NetworkError when attempting to fetch resource."), SURFACE)).toBe(NO_CONNECTION);
  });

  it("a coded refusal is worded by its code: the surface's line first, then the shared table", () => {
    expect(failureCopy(apiError(429, { error: RAW, code: "RATE_LIMITED" }), SURFACE)).toBe(TOO_MANY_TRIES);
    expect(failureCopy(apiError(403, { error: RAW, code: "X" }), { ...SURFACE, codes: { X: "Our line for X." } })).toBe("Our line for X.");
    expect(failureCopy(apiError(409, { error: RAW }), { ...SURFACE, codes: { "status:409": "Our line for a conflict." } })).toBe("Our line for a conflict.");
    // A legacy machine token in `error` is read as the code; a sentence in `error` never is.
    expect(failureOf(409, { error: "photo_confirmation_required" }).code).toBe("photo_confirmation_required");
    expect(failureOf(400, { error: "Name contains disallowed text" }).code).toBeNull();
  });

  it("an uncoded refusal gets the surface's plain line, never the server's sentence", () => {
    expect(failureCopy(apiError(400, { error: "Invalid input types" }), SURFACE)).toBe(SURFACE.fallback);
    expect(failureCopy(apiError(404, { error: "User not found", message: "User not found" }), SURFACE)).toBe(SURFACE.fallback);
  });

  it("the status class speaks where no code does: signed out, too many tries, the read-only pause", () => {
    expect(failureCopy(apiError(401, { error: "Unauthorized" }), SURFACE)).toBe(SIGNED_OUT);
    expect(failureCopy(apiError(429, { error: "Too many requests. Please slow down." }), SURFACE)).toBe(TOO_MANY_TRIES);
    expect(failureCopy(apiError(503, { error: RAW, code: "READ_ONLY_MODE" }), SURFACE)).toBe(READ_ONLY_REFUSED_FULL);
  });

  it("the declared member-facing field is the one path server text takes, and it wins over the shared table", () => {
    const why = "Sorry, we can't use this as your profile picture: no clear subject.";
    expect(failureCopy(apiError(422, { error: RAW, memberMessage: why, code: "photo_unusable" }), SURFACE)).toBe(why);
    expect(failureCopy(apiError(422, { error: RAW, code: "photo_unusable" }), SURFACE)).toBe("We can't use this photo. Try a photo with one clear face or pet.");
  });

  it("a refusal naming a field gets the surface's own line for that field, never the key (PR #1846 round 1)", () => {
    const surface = { ...SURFACE, fields: { phone: "Check your telephone number." } };
    expect(failureCopy(apiError(400, { error: RAW, memberMessage: "Some of the form is missing.", field: "phone" }), surface)).toBe("Check your telephone number.");
    expect(failureCopy(apiError(400, { error: RAW, memberMessage: "Some of the form is missing.", field: "unknownKey" }), surface)).toBe("Some of the form is missing.");
    expect(failureCopy(apiError(400, { error: RAW, field: "unknownKey" }), surface)).not.toContain("unknownKey");
  });

  it("anything else a catch can hold gets the surface's line", () => {
    expect(failureCopy(new Error(RAW), SURFACE)).toBe(SURFACE.fallback);
    expect(failureCopy(RAW, SURFACE)).toBe(SURFACE.fallback);
    expect(failureCopy(undefined, SURFACE)).toBe(SURFACE.fallback);
    expect(readFailure(new Error(RAW)).memberMessage).toBeNull();
  });

  it("reads a failed Response once, without throwing on a body that is not JSON", async () => {
    const f = await failureFromResponse(new Response(`<!DOCTYPE html>${RAW}`, { status: 404 }));
    expect(f).toMatchObject({ kind: "refused", status: 404, code: null, memberMessage: null });
    expect(failureCopy(f, SURFACE)).toBe(SURFACE.fallback);
  });

  it("a FailedRequest's own message is a developer label that names no server text", () => {
    const err = new FailedRequest(failureOf(400, { error: RAW, code: "X" }));
    expect(err.message).not.toContain(RAW);
  });
});
