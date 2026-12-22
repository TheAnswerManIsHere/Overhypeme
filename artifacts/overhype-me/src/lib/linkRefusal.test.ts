import { describe, it, expect } from "vitest";
import { takeLinkRefusedAddress, connectedElsewhereMessage } from "./linkRefusal";

describe("a Connect refused because the account is connected elsewhere (Issue #2069)", () => {
  it("names the refused address once, then clears it", () => {
    const doc = { cookie: "csrf_token=x; oh_link_refused=g%2B2069%40gmail.com" };
    expect(takeLinkRefusedAddress(doc)).toBe("g+2069@gmail.com");
    expect(doc.cookie).toContain("oh_link_refused=; Max-Age=0");
  });

  it("without the cookie there is no address, and the message is the plain refusal", () => {
    expect(takeLinkRefusedAddress({ cookie: "csrf_token=x" })).toBeNull();
    expect(connectedElsewhereMessage(null)).toBe("That account is connected to a different Overhype.me account, so it can't be connected here.");
  });

  it("an empty or malformed value names nothing", () => {
    expect(takeLinkRefusedAddress({ cookie: "oh_link_refused=" })).toBeNull();
    expect(takeLinkRefusedAddress({ cookie: "oh_link_refused=%E0%A4%A" })).toBeNull();
  });

  it("the message names the address and says how to pick another account", () => {
    expect(connectedElsewhereMessage("ov@gmail.com")).toBe(
      "ov@gmail.com is connected to a different Overhype.me account, so it can't be connected here. Connect again and choose a different account.",
    );
  });
});
