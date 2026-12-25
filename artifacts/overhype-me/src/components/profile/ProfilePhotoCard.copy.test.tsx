/**
 * Issue #2002: the Your picture card says what the photo is for, AI Images and
 * Overhypes, both on the card and in the Remove your picture? note.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { ProfilePhotoCard, useProfilePhoto } from "./ProfilePhotoCard";

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user: { id: "user-1" }, isLoading: false }) }));

vi.mock("@/lib/readOnlyNotice", () => ({ isReadOnlyNow: () => false, noteReadOnlyRefusal: vi.fn() }));
vi.mock("@/components/PausedWhenReadOnly", () => ({
  PausedWhenReadOnly: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

function Card() {
  const photo = useProfilePhoto();
  return <ProfilePhotoCard photo={photo} imageUrl="/api/storage/objects/uploads/current.jpg" name="Alex" />;
}

describe("Your picture card's copy (#2002)", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  it("names AI Images and Overhypes on the card and in the remove note", () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ uploads: [], uploadCount: 0, nextCursor: null }), { status: 200 })) as typeof fetch;
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={queryClient}><Card /></QueryClientProvider>);

    expect(screen.getByText("This photo is your picture and your face in AI Images and Overhypes.")).toBeTruthy();
    fireEvent.click(screen.getByTestId("remove-picture"));
    expect(screen.getByTestId("remove-picture-confirm").textContent).toContain(
      "Your picture becomes your initial. Your photos stay in your library. AI Images and Overhypes still need a photo — pick a saved one or upload one when you make one.",
    );
  });
});
