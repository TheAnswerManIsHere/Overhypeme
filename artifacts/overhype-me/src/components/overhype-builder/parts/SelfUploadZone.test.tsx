/**
 * @purpose The photo box's words when the server refuses a photo (Issue #2318): a refusal of the account is said in its own words, never as a dropped connection, with no other photo offered; one a new try can get past keeps the button.
 * @subsystem studio
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/lib/photo-size", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/photo-size")>()),
  readPhotoSize: vi.fn(async () => ({ width: 1200, height: 900 })),
}));
vi.mock("@/hooks/use-refused-photo", () => ({ useRefusedPhoto: () => ({ waiting: null, known: true, refused: () => {}, forget: () => {} }) }));
vi.mock("@/hooks/use-writer", () => ({ useWriter: () => "u1" }));
import { SelfUploadZone } from "./SelfUploadZone";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** Chooses a photo the server answers with `status` and `body`; the box, once it has said so. */
async function choose(status: number, body: unknown) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));
  const { container } = render(<SelfUploadZone photoFor="test" onUploaded={() => {}} />);
  fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [new File([new Uint8Array([0xff, 0xd8, 0xff])], "me.jpg", { type: "image/jpeg" })] } });
  await vi.waitFor(() => expect(container.querySelector(".text-destructive")).not.toBeNull());
  return container.querySelector(".text-destructive")!.textContent!;
}
const another = () => screen.queryByRole("button", { name: "Try another" });

describe("a photo the server refuses", () => {
  it.each([
    ["INVITE_REQUIRED", /invite-only for now/],
    ["ACCOUNT_SUSPENDED", /suspended/],
    ["ADULT_REQUIRED", /18 and over/],
    ["SOMETHING_NEW", /didn't upload/],
  ])("because of the account (403 %s) says why, not the connection, and offers no other photo", async (code, words) => {
    const said = await choose(403, { code, error: "server words never shown" });
    expect(said).toMatch(words);
    expect(said).not.toMatch(/connection|server words/);
    expect(another()).toBeNull();
  });

  it.each([
    [401, "UNAUTHORIZED", /signed out/],
    [429, "RATE_LIMITED", /Too many tries/],
  ])("for now (%s %s) says why, and another try is offered", async (status, code, words) => {
    expect(await choose(status, { code })).toMatch(words);
    expect(another()).not.toBeNull();
  });

  it("without a reason (500) still points at the connection, and another try is offered", async () => {
    expect(await choose(500, {})).toMatch(/Check your connection/);
    expect(another()).not.toBeNull();
  });
});
