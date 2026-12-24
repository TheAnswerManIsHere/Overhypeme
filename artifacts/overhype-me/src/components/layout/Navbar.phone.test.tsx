/**
 * The phone top bar (Issue #1616, increment 3; plan
 * docs/plans/PLAN_FACTS_PAGE_FOUR_TABS.md, Testing Plan, "Name editing"): the
 * name row under the top bar is gone on every screen; signed out with a name,
 * the name and pronouns editor opens from the top bar; signed in, the avatar
 * stands alone (it opens Profile); with no name yet, neither shows (the
 * identity sheet asks).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { Navbar } from "./Navbar";

let auth: { user: unknown; isAuthenticated: boolean; isLoading: boolean; role: string } = { user: null, isAuthenticated: false, isLoading: false, role: "anonymous" };
let name = "Raena";

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => auth }));
vi.mock("@/hooks/use-identity-gate", () => ({ useRenderIdentity: () => ({ name, pronouns: "she/her" }), useAskBefore: () => (fn: () => void) => fn() }));
vi.mock("@workspace/api-client-react", () => ({ useGetMyProfile: () => ({ data: undefined }), getGetMyProfileQueryKey: () => ["me"] }));
vi.mock("@/components/NameTag", () => ({ NameTag: ({ compact }: { compact?: boolean }) => <span data-testid={compact ? "name-tag-compact" : "name-tag"} /> }));
vi.mock("@/components/layout/AccountMenu", () => ({ AccountMenuAvatarTrigger: () => <span data-testid="avatar" /> }));
vi.mock("@/components/layout/CreditsChip", () => ({ CreditsChip: () => <span data-testid="credits-chip" /> }));
vi.mock("@/components/search/GlobalSearchBox", () => ({ GlobalSearchBox: () => <input aria-label="Search Overhype.me" /> }));
vi.mock("wouter", () => ({ useLocation: () => ["/goat", vi.fn()], Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));

const phoneBar = () => document.querySelector("header") as HTMLElement;

beforeEach(() => {
  auth = { user: null, isAuthenticated: false, isLoading: false, role: "anonymous" };
  name = "Raena";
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
