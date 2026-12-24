/**
 * The phone top bar (Issue #1616, increment 3; plan
 * docs/plans/PLAN_FACTS_PAGE_FOUR_TABS.md, Testing Plan, "Name editing"): the
 * name row under the top bar is gone on every screen; signed out with a name,
 * the name and pronouns editor opens from the top bar; signed in, the avatar
 * stands alone (it opens Profile); with no name yet, neither shows (the
 * identity sheet asks).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Navbar } from "./Navbar";

let auth: { user: unknown; isAuthenticated: boolean; isLoading: boolean; role: string } = { user: null, isAuthenticated: false, isLoading: false, role: "anonymous" };
let name = "Raena";
let profile: { profileImageUrl: string | null } | undefined;
const go = vi.fn();

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => auth }));
vi.mock("@/hooks/use-identity-gate", () => ({ useRenderIdentity: () => ({ name, pronouns: "she/her" }), useAskBefore: () => (fn: () => void) => fn() }));
vi.mock("@workspace/api-client-react", () => ({ useGetMyProfile: () => ({ data: profile }), getGetMyProfileQueryKey: () => ["me"] }));
vi.mock("@/components/NameTag", () => ({ NameTag: ({ compact }: { compact?: boolean }) => <span data-testid={compact ? "name-tag-compact" : "name-tag"} /> }));
vi.mock("@/components/layout/AccountMenu", () => ({ AccountMenuAvatarTrigger: ({ avatarUrl, onClick }: { avatarUrl: string | null; onClick: () => void }) => <button data-testid="avatar" data-photo={avatarUrl ?? ""} onClick={onClick} /> }));
vi.mock("@/components/layout/CreditsChip", () => ({ CreditsChip: () => <span data-testid="credits-chip" /> }));
vi.mock("@/components/search/GlobalSearchBox", () => ({ GlobalSearchBox: () => <input aria-label="Search Overhype.me" /> }));
vi.mock("wouter", () => ({ useLocation: () => ["/goat", (to: string) => go(to)], Link: ({ children, href: _href, ...rest }: { children: React.ReactNode; href: string }) => <a {...rest}>{children}</a> }));

const phoneBar = () => document.querySelector("header") as HTMLElement;

beforeEach(() => {
  auth = { user: null, isAuthenticated: false, isLoading: false, role: "anonymous" };
  name = "Raena";
  profile = undefined;
  go.mockClear();
});
afterEach(cleanup);

describe("the phone top bar", () => {
  it("signed out with a name: the editor is in the top bar, and there is no row under it", () => {
    render(<Navbar />);
    const bar = phoneBar();
    expect(within(bar).getByTestId("name-tag-compact")).toBeTruthy();
    expect(within(bar).queryByTestId("name-tag")).toBeNull();
    // One row: the top bar itself.
    expect(bar.children).toHaveLength(1);
  });

  it("signed in: the avatar alone, no name tag", () => {
    auth = { user: { id: "u1" }, isAuthenticated: true, isLoading: false, role: "registered" };
    render(<Navbar />);
    const bar = phoneBar();
    expect(within(bar).getByTestId("avatar")).toBeTruthy();
    expect(within(bar).queryByTestId("name-tag-compact")).toBeNull();
    expect(within(bar).queryByTestId("name-tag")).toBeNull();
  });

  it("signed in: the avatar is the member's photo, on a phone and on a desktop, and opens Profile", () => {
    auth = { user: { id: "u1" }, isAuthenticated: true, isLoading: false, role: "registered" };
    profile = { profileImageUrl: "/api/storage/objects/uploads/mine" };
    render(<Navbar />);
    const avatars = screen.getAllByTestId("avatar");
    expect(avatars.map((a) => a.dataset["photo"])).toEqual(["/api/storage/objects/uploads/mine", "/api/storage/objects/uploads/mine"]);
    for (const avatar of avatars) fireEvent.click(avatar);
    expect(go.mock.calls).toEqual([["/profile"], ["/profile"]]);
  });

  it("three taps on the wordmark ask for the dev admin's session once, with a POST; two do not", async () => {
    const asked: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => { asked.push([url, init?.method]); return new Response("", { status: 404 }); }));
    try {
      render(<Navbar />);
      const wordmark = within(phoneBar()).getByText(/OVERHYPE/).closest("button")!;
      fireEvent.touchEnd(wordmark);
      fireEvent.touchEnd(wordmark);
      expect(asked).toEqual([]);
      fireEvent.touchEnd(wordmark);
      await waitFor(() => expect(asked).toEqual([["/api/auth/dev-admin-login", "POST"]]));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("with no name yet: no name tag (the identity sheet asks)", () => {
    name = "";
    render(<Navbar />);
    expect(within(phoneBar()).queryByTestId("name-tag-compact")).toBeNull();
  });

  it("desktop keeps its inline name tag", () => {
    render(<Navbar />);
    expect(screen.getByTestId("name-tag")).toBeTruthy();
  });

  it("the credits chip is in both bars signed in, and in neither signed out or while sign-in is unknown (#1502)", () => {
    const { unmount } = render(<Navbar />);
    expect(screen.queryByTestId("credits-chip")).toBeNull();
    unmount();
    auth = { user: { id: "u1" }, isAuthenticated: true, isLoading: true, role: "registered" };
    const loading = render(<Navbar />);
    expect(screen.queryByTestId("credits-chip")).toBeNull();
    loading.unmount();
    auth = { user: { id: "u1" }, isAuthenticated: true, isLoading: false, role: "registered" };
    render(<Navbar />);
    expect(within(phoneBar()).getByTestId("credits-chip")).toBeTruthy();
    expect(within(document.querySelector("nav") as HTMLElement).getByTestId("credits-chip")).toBeTruthy();
  });
});
