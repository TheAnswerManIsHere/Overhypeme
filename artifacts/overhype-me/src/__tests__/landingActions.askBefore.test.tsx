/**
 * The in-page actions on the fact and meme pages go through the identity module's one operation (identity-flow Phase 3). Only the meme page is a content-first landing page; a fact page asks on arrival (Phase 4), so there the operation runs at once for nearly every visitor.
 *
 * @purpose Proves each wired action family hands its effect to `askBefore` and that the effect runs once when the operation runs it: the fact card's share opens the share modal only through it, its comment button and a signed-in vote likewise; a signed-out vote and a signed-out heart go straight to sign-in without asking (P3-1, David 2026-11-04); the gallery card's copy-link and open-full shortcuts copy or open at once when nothing must wait, and when it must, the deferred action opens the card's menu so the browser gesture is the visitor's next tap; the card menu's opener goes through it.
 * @subsystem public-site
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

import { resetIdentityGateForTest, setAskSnapshotForTest, takePendingActionForTest, useAskBefore } from "@/hooks/use-identity-gate";

// `useAskBefore` subscribes to nothing; it returns the module's operation.
const askBefore = useAskBefore();

/** Whether an action taken now must wait for the identity sheet. */
function mustWait(wait: boolean) {
  setAskSnapshotForTest({ mustWait: wait, location: "/facts/7" });
}
/** The identity sheet was saved: the runner runs the waiting action. */
function runWaiting() {
  const run = takePendingActionForTest();
  expect(run).not.toBeNull();
  act(() => run!());
}

const setLocation = vi.fn();
vi.mock("wouter", () => ({ useLocation: () => ["/facts/7", setLocation], Link: (p: { children: React.ReactNode }) => <a>{p.children}</a> }));

let isAuthenticated = false;
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated }) }));

const reactMutate = vi.fn();
vi.mock("@workspace/api-client-react", () => ({ useSetReaction: () => ({ mutate: reactMutate }) }));
// The reaction row's cache upkeep and its one-save-at-a-time rule need a query
// client; this suite is about who is asked first, so both are inert here.
vi.mock("@tanstack/react-query", async (orig) => ({
  ...(await orig<typeof import("@tanstack/react-query")>()),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useIsMutating: () => 0,
}));
vi.mock("@/components/ShareModal", () => ({
  ShareModal: ({ open, factTemplate }: { open: boolean; factTemplate?: string }) =>
    (open ? <div data-testid="share-modal-open" data-fact-template={factTemplate} /> : null),
}));
const toast = vi.fn();
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));

import { FactActionCluster } from "@/components/facts/FactActionCluster";
import { ReactionRow, EMPTY_COUNTS } from "@/components/reactions/ReactionRow";
import { ImageCard } from "@/components/ui/ImageCard";

const fact = { id: 7, text: "{NAME} wins.", reactionCounts: { like: 1, fire: 0, laugh: 0, love: 0, mindblown: 0 }, reactionTotal: 1, viewerReactions: [], commentCount: 0, shareCount: 0 } as never;

beforeEach(() => {
  resetIdentityGateForTest();
  mustWait(false);
  setLocation.mockClear();
  reactMutate.mockClear();
  isAuthenticated = false;
});

describe("the fact card's two actions, as on the fact page (#1350, #1360)", () => {
  it("show by default, as on the feed: Overhype me first, to the fact's Overhype page, and Make a meme second, to its builder", () => {
    render(<FactActionCluster fact={fact} onCommentClick={() => {}} />);
    const buttons = screen.getByTestId("fact-card-actions").querySelectorAll("button");
    expect([...buttons].map((b) => b.getAttribute("data-testid"))).toEqual(["fact-card-overhype", "fact-card-make-meme"]);
    expect(screen.getByTestId("fact-card-overhype").textContent).toMatch(/Overhype me/i);
    fireEvent.click(screen.getByTestId("fact-card-overhype"));
    expect(setLocation).toHaveBeenLastCalledWith("/facts/7/overhype");
    fireEvent.click(screen.getByTestId("fact-card-make-meme"));
    expect(setLocation).toHaveBeenLastCalledWith("/facts/7/meme");
  });

  it("are left out when the card says so, as on the fact page", () => {
    render(<FactActionCluster fact={fact} onCommentClick={() => {}} showMakeMeme={false} />);
    expect(screen.queryByTestId("fact-card-make-meme")).toBeNull();
    expect(screen.queryByTestId("fact-card-overhype")).toBeNull();
    // The rest of the row stays.
    expect(screen.getByTitle("Share")).toBeTruthy();
    expect(screen.getByTitle("Comments")).toBeTruthy();
  });
});

describe("the fact card's actions", () => {
  it("share opens the share modal only through askBefore, once it runs", () => {
    mustWait(true);
    render(<FactActionCluster fact={fact} onCommentClick={() => {}} />);
    fireEvent.click(screen.getByTitle("Share"));
    expect(screen.queryByTestId("share-modal-open")).toBeNull();
    // The identity sheet is saved: the operation runs the deferred action.
    runWaiting();
    expect(screen.getByTestId("share-modal-open")).toBeTruthy();
  });

  it("share opens at once when nothing has to wait", () => {
    render(<FactActionCluster fact={fact} onCommentClick={() => {}} />);
    fireEvent.click(screen.getByTitle("Share"));
    expect(screen.getByTestId("share-modal-open")).toBeTruthy();
  });

  it("hands the share dialog the fact's stored template, for it to render for the recipient (Issue #1526)", () => {
    render(<FactActionCluster fact={fact} onCommentClick={() => {}} />);
    fireEvent.click(screen.getByTitle("Share"));
    expect(screen.getByTestId("share-modal-open").getAttribute("data-fact-template")).toBe("{NAME} wins.");
  });

  it("the comment button hands its effect to askBefore", () => {
    const onCommentClick = vi.fn();
    mustWait(true);
    render(<FactActionCluster fact={fact} onCommentClick={onCommentClick} />);
    fireEvent.click(screen.getByTitle("Comments"));
    expect(onCommentClick).not.toHaveBeenCalled();
    runWaiting();
    expect(onCommentClick).toHaveBeenCalledTimes(1);
  });

  it("a signed-out reaction goes straight to sign-up (a device with no sign-in history, Issue #1541) without asking (P3-1)", () => {
    render(<FactActionCluster fact={fact} onCommentClick={() => {}} />);
    fireEvent.click(screen.getByTitle("Like"));
    expect(setLocation).toHaveBeenCalledWith(expect.stringMatching(/^\/signup(\?from=|$)/));
    expect(takePendingActionForTest()).toBeNull();
    expect(reactMutate).not.toHaveBeenCalled();
  });

  it("a signed-in reaction goes through askBefore", () => {
    isAuthenticated = true;
    mustWait(true);
    render(<FactActionCluster fact={fact} onCommentClick={() => {}} />);
    fireEvent.click(screen.getByTitle("Like"));
    expect(reactMutate).not.toHaveBeenCalled();
    runWaiting();
    expect(reactMutate).toHaveBeenCalledTimes(1);
  });
});

describe("a meme's reaction row", () => {
  it("a signed-out reaction goes straight to sign-up (a device with no sign-in history, Issue #1541) without asking (P3-1)", () => {
    render(<ReactionRow ownContent={false} targetType="meme" targetId={3} initialCounts={EMPTY_COUNTS} initialViewerReactions={[]} />);
    fireEvent.click(screen.getByTitle("Fire"));
    expect(setLocation).toHaveBeenCalledWith(expect.stringMatching(/^\/signup(\?from=|$)/));
    expect(takePendingActionForTest()).toBeNull();
    expect(reactMutate).not.toHaveBeenCalled();
  });

  it("a signed-in reaction goes through askBefore", () => {
    isAuthenticated = true;
    mustWait(true);
    render(<ReactionRow ownContent={false} targetType="meme" targetId={3} initialCounts={EMPTY_COUNTS} initialViewerReactions={[]} />);
    fireEvent.click(screen.getByTitle("Fire"));
    expect(reactMutate).not.toHaveBeenCalled();
    runWaiting();
    expect(reactMutate).toHaveBeenCalledWith({ targetType: "meme", targetId: 3, data: { reaction: "fire", on: true } }, expect.anything());
  });
});

describe("the gallery card", () => {
  function card() {
    return render(
      <ImageCard src="/x.jpg" permalink="https://overhype.me/m/x" actions={["copyLink", "openFull"]} askBefore={askBefore} compact />,
    );
  }

  it("copy link copies at once when nothing has to wait", () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.assign(navigator, { clipboard: { writeText } });
    card();
    fireEvent.click(screen.getByLabelText("Copy link"));
    expect(writeText).toHaveBeenCalledWith("https://overhype.me/m/x");
  });

  it("copy link that must wait opens the card's menu instead, never copying from the delayed callback", () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.assign(navigator, { clipboard: { writeText } });
    mustWait(true);
    card();
    fireEvent.click(screen.getByLabelText("Copy link"));
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).toBeNull();
    runWaiting();
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Image actions").getAttribute("aria-expanded")).toBe("true");
  });

  it("open full size that must wait opens the menu instead of a window", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    mustWait(true);
    card();
    fireEvent.click(screen.getByLabelText("Open full resolution"));
    runWaiting();
    expect(open).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Image actions").getAttribute("aria-expanded")).toBe("true");
    open.mockRestore();
  });

  it("the menu opener goes through askBefore", () => {
    mustWait(true);
    card();
    fireEvent.click(screen.getByLabelText("Image actions"));
    expect(screen.getByLabelText("Image actions").getAttribute("aria-expanded")).toBe("false");
    runWaiting();
    expect(screen.getByLabelText("Image actions").getAttribute("aria-expanded")).toBe("true");
  });
});
