/**
 * Launch Phase 14, increment 5: an older photo is confirmed once through the
 * prompt, which records it and lets the caller try again, or declines; and the
 * meme builder's upload zone sends nothing until its box is ticked, then sends
 * the ticked version in the upload's header.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PhotoConfirmProvider, useConfirmPhoto } from "../PhotoConfirmProvider";
import { SelfUploadZone } from "@/components/meme-builder/parts/SelfUploadZone";

const WORDINGS = { self: { version: "v-self", text: "This photo shows me." }, friend: { version: "v-friend", text: "I have permission." } };
let calls: Array<{ url: string; init?: RequestInit }> = [];

beforeEach(() => {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url === "/api/photo-confirmation") return new Response(JSON.stringify(WORDINGS));
    if (url === "/api/users/me/uploads/confirm") return new Response(JSON.stringify({ confirmed: true }));
    if (url === "/api/storage/upload-meme") return new Response(JSON.stringify({ objectPath: "/objects/uploads/new.jpg", width: 10, height: 10, isLowRes: false, fileSizeBytes: 1 }));
    return new Response("{}", { status: 404 });
  }));
  globalThis.URL.createObjectURL ??= () => "blob:x";
  globalThis.URL.revokeObjectURL ??= () => {};
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient()}><PhotoConfirmProvider>{ui}</PhotoConfirmProvider></QueryClientProvider>);

function Asker({ onAnswer }: { onAnswer: (ok: boolean) => void }) {
  const confirmPhoto = useConfirmPhoto();
  return <button type="button" onClick={() => void confirmPhoto("/objects/uploads/old.jpg").then(onAnswer)}>use</button>;
}

describe("confirming an older photo", () => {
  it("records the confirmation at the ticked version and answers yes", async () => {
    const onAnswer = vi.fn();
    wrap(<Asker onAnswer={onAnswer} />);
    fireEvent.click(screen.getByText("use"));
    const box = await screen.findByTestId("photo-confirm-dialog-check-box") as HTMLInputElement;
    expect((screen.getByTestId("photo-confirm-dialog-confirm") as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() => expect(box.disabled).toBe(false));
    fireEvent.click(box);
    await act(async () => { fireEvent.click(screen.getByTestId("photo-confirm-dialog-confirm")); });
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(true));
    const posted = calls.find((c) => c.url === "/api/users/me/uploads/confirm");
    expect(JSON.parse(String(posted!.init!.body))).toEqual({ path: "/objects/uploads/old.jpg", version: "v-self" });
  });

  it("answers no on \"Not now\", and records nothing", async () => {
    const onAnswer = vi.fn();
    wrap(<Asker onAnswer={onAnswer} />);
    fireEvent.click(screen.getByText("use"));
    fireEvent.click(await screen.findByTestId("photo-confirm-dialog-cancel"));
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(false));
    expect(calls.some((c) => c.url === "/api/users/me/uploads/confirm")).toBe(false);
  });
});

describe("the meme builder's upload zone", () => {
  it("cannot choose a file until the box is ticked, then sends the ticked version with the photo", async () => {
    const onUploaded = vi.fn();
    const { container } = wrap(<SelfUploadZone onUploaded={onUploaded} />);
    const choose = screen.getByText("Choose file").closest("button") as HTMLButtonElement;
    expect(choose.disabled).toBe(true);
    const box = await screen.findByTestId("self-upload-confirmation-box") as HTMLInputElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    fireEvent.click(box);
    expect(choose.disabled).toBe(false);
    const input = container.querySelector("input[type=file]") as HTMLInputElement;
    await act(async () => { fireEvent.change(input, { target: { files: [new File(["x"], "me.jpg", { type: "image/jpeg" })] } }); });
    await waitFor(() => expect(onUploaded).toHaveBeenCalledWith("/objects/uploads/new.jpg"));
    const sent = calls.find((c) => c.url === "/api/storage/upload-meme");
    expect((sent!.init!.headers as Record<string, string>)["X-Photo-Confirmation"]).toBe("v-self");
  });
});
