/**
 * PR #2025, round 1: the minimum-photo-size check runs before the crop editor
 * opens, so a member can pick again while it runs. A check that finishes after
 * a newer pick is dropped: it opens no editor and shows no error.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PHOTO_TOO_SMALL_MESSAGE } from "@workspace/api-zod";

const assertPhotoMeetsMinimum = vi.hoisted(() => vi.fn());
vi.mock("@/lib/photo-size", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/photo-size")>()),
  assertPhotoMeetsMinimum,
}));
vi.mock("@/lib/image-upload", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/image-upload")>()),  uploadUserImage: vi.fn(async () => ({ objectPath: "/objects/uploads/new.jpg" })) }));
vi.mock("@/lib/readOnlyNotice", () => ({ isReadOnlyNow: () => false, noteReadOnlyRefusal: vi.fn() }));
vi.mock("@/components/PausedWhenReadOnly", () => ({ PausedWhenReadOnly: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/PhotoCropEditor", () => ({
  PhotoCropEditor: (p: { file: File }) => <div data-testid="stub-editor">{p.file.name}</div>,
}));

import { ProfilePhotoCard, useProfilePhoto } from "./ProfilePhotoCard";
import { photoTooSmallFailure } from "@/lib/photo-size";

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user: { id: "user-1" }, isLoading: false }) }));

function Card() {
  const photo = useProfilePhoto();
  return <ProfilePhotoCard photo={photo} imageUrl="/api/storage/objects/uploads/current.jpg" name="Alex" />;
}

describe("a superseded size check is dropped", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; assertPhotoMeetsMinimum.mockReset(); });

  it("the first pick's late refusal shows nothing, and the newer pick's editor stays", async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ uploads: [], uploadCount: 0, nextCursor: null }), { status: 200 })) as typeof fetch;
    let refuseFirst: (e: unknown) => void = () => {};
    assertPhotoMeetsMinimum
      .mockImplementationOnce(() => new Promise((_, reject) => { refuseFirst = reject; }))
      .mockImplementationOnce(async () => ({ width: 1200, height: 900 }));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(<QueryClientProvider client={queryClient}><Card /></QueryClientProvider>);
    const input = container.ownerDocument.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["x"], "first.jpg", { type: "image/jpeg" })] } });
    fireEvent.change(input, { target: { files: [new File(["y"], "second.jpg", { type: "image/jpeg" })] } });
    await waitFor(() => expect(screen.getByTestId("stub-editor").textContent).toBe("second.jpg"));
    await act(async () => { refuseFirst(photoTooSmallFailure()); });
    expect(screen.queryByText(PHOTO_TOO_SMALL_MESSAGE)).toBeNull();
    expect(screen.getByTestId("stub-editor").textContent).toBe("second.jpg");
  });
});
