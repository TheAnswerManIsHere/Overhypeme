/**
 * Plan PLAN_PROFILE_PHOTO_CHECK.md: Profile's photo card while the Overhype
 * photo check decides whether a photo can be the profile photo — the busy
 * control says it is checking, a refusal shows the server's reason and keeps
 * the current picture, a refused upload appears in the picker (marked) without
 * a reload, and a photo the check already refused is marked in the picker.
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
  uploadUserImage: vi.fn(async () => ({ objectPath: "/objects/uploads/new.gif" })),
}));
vi.mock("@/lib/readOnlyNotice", () => ({ isReadOnlyNow: () => false, noteReadOnlyRefusal: vi.fn() }));
vi.mock("@/components/PausedWhenReadOnly", () => ({
  PausedWhenReadOnly: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const REFUSAL = "Sorry, we can't use this as your profile picture: no clear subject. We've saved it in your Library, so you can still use it in a meme. Try a photo with one clear face, or a pet.";
const UNUSABLE = { state: "checked", subject: "unusable", reason: "This photo cannot be used: no clear subject. Use a photo with one clear face or pet." };

interface Served { uploads: Array<Record<string, unknown>>; choose: (body: Record<string, unknown>) => Promise<Response>; chosen: Array<Record<string, unknown>>; uploadReads: number }

function serve(s: Omit<Served, "chosen" | "uploadReads">): Served {
  const out: Served = { ...s, chosen: [], uploadReads: 0 };
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const u = String(url);
    if (u.includes("api/users/me/uploads")) {
      out.uploadReads += 1;
      return new Response(JSON.stringify({ uploads: out.uploads, uploadCount: out.uploads.length, nextCursor: null }), { status: 200 });
    }
    if (u.endsWith("api/users/me/profile-image") && init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      out.chosen.push(body);
      return out.choose(body);
    }
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  return out;
}

function Card() {
  const photo = useProfilePhoto();
  return <ProfilePhotoCard photo={photo} imageUrl="/api/storage/objects/uploads/current.jpg" name="Alex" />;
}

function renderCard() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  return render(<QueryClientProvider client={queryClient}><Card /></QueryClientProvider>);
}

const pickGif = (container: HTMLElement) => {
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File([new Uint8Array([71, 73, 70])], "a.gif", { type: "image/gif" })] } });
};

describe("Profile's photo card applies the Overhype photo check", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  it("says it is checking while the check runs, then shows the refusal and the refused photo in the picker, marked", async () => {
    let release!: (r: Response) => void;
    const served = serve({
      uploads: [{ objectPath: "/objects/uploads/current.jpg", isProfile: true }],
      choose: () => new Promise<Response>((r) => { release = r; }),
    });
    const { container } = renderCard();
    await waitFor(() => expect(served.uploadReads).toBe(1));
    pickGif(container);

    await waitFor(() => expect(screen.getByTestId("profile-photo-choose").textContent).toContain("Checking your photo…"));
    expect(served.chosen[0]).toEqual({ objectPath: "/objects/uploads/new.gif", justUploaded: true });

    served.uploads = [...served.uploads, { objectPath: "/objects/uploads/new.gif", isProfile: false, subjectCheck: UNUSABLE }];
    release(new Response(JSON.stringify({ error: REFUSAL, memberMessage: REFUSAL, code: "photo_unusable" }), { status: 422 }));

    expect((await screen.findByTestId("profile-photo-error")).textContent).toBe(REFUSAL);
    expect((screen.getByTestId("profile-picture") as HTMLImageElement).getAttribute("src")).toBe("/api/storage/objects/uploads/current.jpg?size=avatar");
    expect(await screen.findByTestId("profile-picker-unusable")).toBeTruthy();
  });

  it("marks a photo the check already refused, and choosing it shows the refusal", async () => {
    const older = "Sorry, we can't use this as your profile picture: no clear subject. Try a photo with one clear face, or a pet.";
    const served = serve({
      uploads: [
        { objectPath: "/objects/uploads/current.jpg", isProfile: true },
        { objectPath: "/objects/uploads/landscape.jpg", isProfile: false, subjectCheck: UNUSABLE },
        { objectPath: "/objects/uploads/dog.jpg", isProfile: false, subjectCheck: { state: "checked", subject: "pet" } },
      ],
      choose: async () => new Response(JSON.stringify({ error: older, memberMessage: older, code: "photo_unusable" }), { status: 422 }),
    });
    renderCard();
    const marks = await screen.findAllByTestId("profile-picker-unusable");
    expect(marks).toHaveLength(1);
    const button = marks[0]!.closest("button")!;
    expect(button.getAttribute("title")).toContain("Can't be your profile picture.");
    fireEvent.click(button);
    expect((await screen.findByTestId("profile-photo-error")).textContent).toBe(older);
    expect(served.chosen[0]).toEqual({ objectPath: "/objects/uploads/landscape.jpg" });
  });
});
