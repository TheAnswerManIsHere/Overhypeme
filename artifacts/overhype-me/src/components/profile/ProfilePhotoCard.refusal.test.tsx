/**
 * #1836: on Profile, after the AI Image photo check refuses a framed photo, the
 * crop dialog offers "Upload a different photo" (not the same photo again), and
 * pressing it closes the dialog and opens the file chooser, the refusal still on
 * the card. Any other failure keeps "Use this photo". The crop editor itself is
 * stubbed: jsdom cannot decode a picture, and the editor's own button is proven
 * in PhotoCropEditor.test.tsx.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { ProfilePhotoCard, useProfilePhoto } from "./ProfilePhotoCard";

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user: { id: "user-1" }, isLoading: false }) }));
// jsdom decodes no image: every picked photo here reads as one that meets the minimum photo size (plan PLAN_MIN_PHOTO_SIZE.md).
vi.mock("@/lib/photo-size", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/photo-size")>()),
  readPhotoSize: vi.fn(async () => ({ width: 1200, height: 900 })),
  assertPhotoMeetsMinimum: vi.fn(async () => ({ width: 1200, height: 900 })),
}));


vi.mock("@/lib/image-upload", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/image-upload")>()), 
  uploadUserImage: vi.fn(async () => ({ objectPath: "/objects/uploads/new.jpg" })),
}));
vi.mock("@/lib/readOnlyNotice", () => ({ isReadOnlyNow: () => false, noteReadOnlyRefusal: vi.fn() }));
vi.mock("@/components/PausedWhenReadOnly", () => ({
  PausedWhenReadOnly: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/PhotoCropEditor", () => ({
  PhotoCropEditor: (p: { onConfirm: (f: File) => void; refused?: boolean; onChooseAnother?: () => void; error?: string }) => (
    <div data-testid="stub-editor">
      {p.error && <p data-testid="stub-editor-error">{p.error}</p>}
      {p.refused && p.onChooseAnother ? (
        <button type="button" data-testid="photo-crop-choose-another" onClick={p.onChooseAnother}>Upload a different photo</button>
      ) : (
        <button type="button" data-testid="photo-crop-confirm" onClick={() => p.onConfirm(new File(["x"], "framed.jpg", { type: "image/jpeg" }))}>Use this photo</button>
      )}
    </div>
  ),
}));

const REFUSAL = "Sorry, we can't use this as your profile picture: Person's eyes are obscured by sunglasses. We've saved it in your Library, so you can still use it in an Overhype. Try a photo with one clear face, or a pet.";

function serve(choose: () => Response) {
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const u = String(url);
    if (u.includes("api/users/me/uploads")) return new Response(JSON.stringify({ uploads: [], uploadCount: 0, nextCursor: null }), { status: 200 });
    if (u.endsWith("api/users/me/profile-image") && init?.method === "POST") return choose();
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
}

function Card() {
  const photo = useProfilePhoto();
  return <ProfilePhotoCard photo={photo} imageUrl="/api/storage/objects/uploads/current.jpg" name="Alex" />;
}

function renderCard() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  return render(<QueryClientProvider client={queryClient}><Card /></QueryClientProvider>);
}

function pickJpeg(container: HTMLElement): HTMLInputElement {
  const input = container.ownerDocument.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File(["x"], "me.jpg", { type: "image/jpeg" })] } });
  return input;
}

describe("Profile's crop dialog after a refusal (#1836)", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  it("offers Upload a different photo, which closes the dialog and opens the file chooser", async () => {
    serve(() => new Response(JSON.stringify({ error: REFUSAL, memberMessage: REFUSAL, code: "photo_unusable" }), { status: 422 }));
    const { container } = renderCard();
    const input = pickJpeg(container);
    fireEvent.click(await screen.findByTestId("photo-crop-confirm"));

    expect((await screen.findByTestId("stub-editor-error")).textContent).toBe(REFUSAL);
    const another = await screen.findByTestId("photo-crop-choose-another");
    expect(screen.queryByTestId("photo-crop-confirm")).toBeNull();

    const opened = vi.spyOn(input, "click");
    fireEvent.click(another);
    expect(opened).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByTestId("profile-photo-crop-dialog")).toBeNull());
    expect(screen.getByTestId("profile-photo-error").textContent).toBe(REFUSAL);

    // The next photo starts fresh: Use this photo, and no leftover refusal on the card.
    pickJpeg(container);
    expect(await screen.findByTestId("photo-crop-confirm")).toBeTruthy();
    expect(screen.queryByTestId("profile-photo-error")).toBeNull();
  });

  it("keeps Use this photo after a failure that is not a refusal", async () => {
    serve(() => new Response(JSON.stringify({ error: "Internal server error", code: "INTERNAL" }), { status: 500 }));
    const { container } = renderCard();
    pickJpeg(container);
    fireEvent.click(await screen.findByTestId("photo-crop-confirm"));
    // Worded by the copy table, never the server's text (Phase 17, increment 1).
    expect((await screen.findByTestId("stub-editor-error")).textContent).toBe("Something went wrong on our side. Try again in a moment.");
    expect(screen.getByTestId("photo-crop-confirm")).toBeTruthy();
    expect(screen.queryByTestId("photo-crop-choose-another")).toBeNull();
  });

  it("refuses a file that is not a photo, and frames one over 5 MB like any other", async () => {
    serve(() => new Response("{}", { status: 200 }));
    const { container } = renderCard();
    const pick = (file: File) => fireEvent.change(container.ownerDocument.querySelector('input[type="file"]')!, { target: { files: [file] } });
    pick(new File(["%PDF"], "notes.pdf", { type: "application/pdf" }));
    expect((await screen.findByTestId("profile-photo-error")).textContent).toBe("Use a JPEG, PNG, WebP, HEIC or GIF image.");
    expect(screen.queryByTestId("stub-editor")).toBeNull();
    pick(new File([new Uint8Array(6 * 1024 * 1024)], "large.jpg", { type: "image/jpeg" }));
    expect(await screen.findByTestId("stub-editor")).toBeTruthy();
    expect(screen.queryByTestId("profile-photo-error")).toBeNull();
  });
});
