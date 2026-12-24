/**
 * @purpose The Facts page's slim row on a short screen (Issue #1738): each of its buttons opens what the phone header's does. That the row fits, stands in for the header and slides away is e2e/factsPhone.spec.ts.
 * @subsystem public-site
 */
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FactsSlimRow } from "./FactsSlimRow";

const openMemberHelp = vi.fn(), setLocation = vi.fn();
let signedIn = false;
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: signedIn, isLoading: false, user: signedIn ? { id: "u1" } : null }) }));
vi.mock("@workspace/api-client-react", () => ({ useGetMyProfile: () => ({ data: undefined }), getGetMyProfileQueryKey: () => ["me"] }));
vi.mock("@/hooks/use-identity-gate", () => ({ useAskBefore: () => (run: () => void) => run() }));
vi.mock("@/components/help/MemberHelpContext", () => ({ useMemberHelp: () => ({ openMemberHelp }) }));
vi.mock("@/components/search/GlobalSearchBox", () => ({ GlobalSearchBox: () => <input aria-label="Search Overhype.me" /> }));
vi.mock("@/components/feedback/ReportBugButton", () => ({ ReportBugButton: () => null }));
vi.mock("@/components/NameTag", () => ({ NameTag: () => <span data-testid="name-editor" /> }));
vi.mock("@/components/layout/AccountMenu", () => ({ AccountMenuAvatarTrigger: ({ onClick }: { onClick: () => void }) => <button onClick={onClick}>avatar</button> }));
vi.mock("wouter", () => ({ useLocation: () => ["/goat", setLocation] }));

const draw = () => render(<FactsSlimRow tabs={<nav>tabs</nav>} filter={<input aria-label="Filter" />} filterActive={false} />);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
afterEach(() => { cleanup(); vi.clearAllMocks(); signedIn = false; });

it("Search, the filter and the signed-out account each open under the row, one at a time, and close again", () => {
  draw();
  press("Search");
  expect(screen.getByLabelText("Search Overhype.me")).toBeTruthy();
  press("Filter these facts");
  expect(screen.queryByLabelText("Search Overhype.me")).toBeNull();
  expect(screen.getByLabelText("Filter")).toBeTruthy();
  press("Your name and sign in");
  expect(screen.queryByLabelText("Filter")).toBeNull();
  expect(screen.getByTestId("name-editor")).toBeTruthy();
  press(/^sign in$/i);
  expect(setLocation).toHaveBeenCalledWith(expect.stringContaining("/login"));
  press("Your name and sign in");
  expect(screen.queryByTestId("name-editor")).toBeNull();
});

it("help opens this page's help, and signed in the avatar opens Profile", () => {
  signedIn = true;
  draw();
  press("Help for this page");
  expect(openMemberHelp).toHaveBeenCalledTimes(1);
  press("avatar");
  expect(setLocation).toHaveBeenCalledWith("/profile");
});
