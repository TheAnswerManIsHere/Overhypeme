/**
 * @purpose The web app's reading of the invite gate (launch Phase 18): a 403 carrying INVITE_REQUIRED notifies the listener, without consuming the response; any other refusal does not.
 * @subsystem accounts-auth
 */
import { describe, expect, it, vi } from "vitest";
import { inspectForInviteRefusal, onInviteRefusal } from "./inviteOnly";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("inspectForInviteRefusal", () => {
  it("notifies on a 403 carrying INVITE_REQUIRED, and the caller can still read the body", async () => {
    const heard = vi.fn();
    const stop = onInviteRefusal(heard);
    const res = json(403, { code: "INVITE_REQUIRED", error: "x" });
    await inspectForInviteRefusal(res);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(((await res.json()) as { code: string }).code).toBe("INVITE_REQUIRED");
    stop();
  });

  it("stays quiet for any other refusal, and for a body that is not JSON", async () => {
    const heard = vi.fn();
    const stop = onInviteRefusal(heard);
    await inspectForInviteRefusal(json(403, { code: "TERMS_ACCEPTANCE_REQUIRED" }));
    await inspectForInviteRefusal(json(400, { code: "INVITE_REQUIRED" }));
    await inspectForInviteRefusal(new Response("nope", { status: 403 }));
    expect(heard).not.toHaveBeenCalled();
    stop();
  });
});
