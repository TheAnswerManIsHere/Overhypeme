/**
 * Plan PLAN_PROFILE_PHOTO_CHECK.md: Profile's photo card while the AI Image
 * photo check decides whether a photo can be the profile photo — the busy
 * control says it is checking, a refusal shows the server's reason and keeps
 * the current picture, a refused upload appears in the picker no more, and
 * a photo that cannot be the profile photo is left out of the picker (walk item W13).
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

const REFUSAL = "Sorry, we can't use this as your profile picture: no clear subject. We've saved it in your Library, so you can still use it in an Overhype. Try a photo with one clear face, or a pet.";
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

/** The photos in the picker's row, by name. */
const listed = () => [...document.querySelectorAll('img[src*="size=thumb"]')].map((i) => /uploads\/(\w+)\./.exec(i.getAttribute("src")!)![1]);

describe("Profile's photo card applies the AI Image photo check", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  it("says it is checking while the check runs, then shows the refusal, and the refused photo is not offered", async () => {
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
    await waitFor(() => expect(served.uploadReads).toBeGreaterThan(1));
    expect(document.querySelector('img[src*="new.gif"]')).toBeNull();
  });

  it("leaves out a photo the check already refused and one under the minimum, keeps the current picture whatever it is, and says what a photo needs", async () => {
    serve({
      uploads: [
        { objectPath: "/objects/uploads/current.jpg", isProfile: true, width: 200, height: 200, subjectCheck: UNUSABLE },
        { objectPath: "/objects/uploads/landscape.jpg", isProfile: false, subjectCheck: UNUSABLE },
        { objectPath: "/objects/uploads/tiny.jpg", isProfile: false, width: 511, height: 900 },
        { objectPath: "/objects/uploads/dog.jpg", isProfile: false, subjectCheck: { state: "checked", subject: "pet" } },
      ],
      choose: async () => new Response("{}", { status: 200 }),
    });
    renderCard();
    await screen.findByText("Pick from your uploads");
    expect(listed()).toEqual(["current", "dog"]);
    expect(screen.getByTestId("usable-photos-line").textContent).toContain("at least 512 pixels");
  });

  it("a photo refused when chosen says why and leaves the row, even when the list cannot be read again", async () => {
    const why = "Sorry, we can't use this as your profile picture: no clear subject. Try a photo with one clear face, or a pet.";
    const served = serve({
      uploads: [
        { objectPath: "/objects/uploads/current.jpg", isProfile: true },
        { objectPath: "/objects/uploads/checking.jpg", isProfile: false, subjectCheck: { state: "pending" } },
        { objectPath: "/objects/uploads/dog.jpg", isProfile: false },
      ],
      choose: async () => new Response(JSON.stringify({ error: why, memberMessage: why, code: "photo_unusable" }), { status: 422 }),
    });
    renderCard();
    await screen.findByText("Pick from your uploads");
    // The stub keeps answering "pending": what the page just learned still wins.
    fireEvent.click(document.querySelector('img[src*="checking.jpg"]')!.closest("button")!);
    expect((await screen.findByTestId("profile-photo-error")).textContent).toBe(why);
    expect(served.chosen[0]).toEqual({ objectPath: "/objects/uploads/checking.jpg" });
    expect(listed()).toEqual(["current", "dog"]);
  });

  it("with nothing to switch to the row goes; the line stays when photos were left out", async () => {
    serve({
      uploads: [{ objectPath: "/objects/uploads/current.jpg", isProfile: true }, { objectPath: "/objects/uploads/landscape.jpg", isProfile: false, subjectCheck: UNUSABLE }],
      choose: async () => new Response("{}", { status: 200 }),
    });
    renderCard();
    expect(await screen.findByTestId("usable-photos-line")).toBeTruthy();
    expect(screen.queryByText("Pick from your uploads")).toBeNull();
  });
});
