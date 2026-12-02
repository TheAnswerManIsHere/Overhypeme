/**
 * The Library's tab row (David, 2026-12-01): My Overhypes first and open by
 * default, then My Memes, My Photos, Liked Facts, Submissions,
 * Search History and Recently Deleted. Overhypes have a tab of their own,
 * and "My Images" is now My Photos, its old link still opening it. Activity
 * is no longer a tab: it is a link in the top navigation (David, 2026-12-02).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import Library from "./Library";

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: true, isLoading: false }) }));
vi.mock("@workspace/api-client-react", () => ({
  useGetMyProfile: () => ({ data: { likedFacts: [], searchHistory: [] }, isLoading: false }),
  getGetMyProfileQueryKey: () => ["my-profile"],
}));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/library/SubmissionsPanel", () => ({
  SubmissionsPanel: () => null, submissionTotal: () => null, useSubmissionCounts: () => ({ data: undefined }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

function renderAt(path: string) {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.includes("recently-deleted")) return ok({ items: [], truncated: false, restoreWindowDays: 30 });
    if (url.includes("member-pictures")) return ok({ pictures: [] });
    if (url.includes("ai-images")) return ok({ images: [], nextCursor: null });
    if (url.includes("uploads")) return ok({ uploads: [], nextCursor: null });
    return ok({ memes: [], nextCursor: null });
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Router hook={memoryLocation({ path }).hook}><Library /></Router>
    </QueryClientProvider>,
  );
}

const current = () => screen.getAllByRole("button").find((b) => b.getAttribute("aria-current") === "page")?.textContent?.trim();

afterEach(() => { vi.unstubAllGlobals(); });

describe("the Library's tabs", () => {
  it("are in David's order, with no Activity tab", () => {
    renderAt("/library");
    const labels = screen.getAllByRole("button").map((b) => b.textContent?.trim().replace(/\s*\(.*\)$/, ""))
      .filter((t) => t && !/submit a fact/i.test(t));
    expect(labels).toEqual([
      "My Overhypes", "My Memes", "My Photos", "Liked Facts", "Submissions", "Search History", "Recently Deleted",
    ]);
  });

  it("opens on My Overhypes, which has its own empty state", async () => {
    renderAt("/library");
    expect(current()).toBe("My Overhypes");
    expect(await screen.findByTestId("my-overhypes-empty")).toBeTruthy();
  });

  it("an old My Images link opens My Photos, which no longer holds the Overhypes", async () => {
    renderAt("/library?tab=images");
    expect(current()).toBe("My Photos");
    expect(await screen.findByText("No photos uploaded yet.")).toBeTruthy();
    expect(screen.queryByTestId("my-overhypes-empty")).toBeNull();
  });

  it("Liked Facts still opens by its own link", () => {
    renderAt("/library?tab=liked");
    expect(current()).toMatch(/^Liked Facts/);
  });
});
