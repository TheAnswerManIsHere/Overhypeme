/**
 * Launch Phase 9, increment 1 (Issue #1497): what a member sees of comments
 * that wait. A held post says why it waits (new member, held by the screen,
 * screen unavailable); a published one is announced and leaves the form open;
 * a member's own waiting comment is shown to them marked, with no heart; their
 * own comments carry Delete and nobody else's do; a 429 says when to try again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { FactSummary } from "@workspace/api-client-react";
import { FactComments, heldMessage } from "./FactComments";

const toast = vi.fn();
let onSuccess: ((data: unknown) => void) | undefined;
let onError: ((err: unknown) => void) | undefined;
const deleteMutate = vi.fn();
let listed: unknown[] = [];

vi.mock("@/hooks/use-make", () => ({ useMake: () => ({ make: vi.fn(), asking: false }) }));
vi.mock("@workspace/replit-auth-web", () => ({
  useAuth: () => ({
    isAuthenticated: true,
    role: "registered",
    entitlements: {},
    can: () => true,
    user: { id: "me", displayName: "Me", firstName: "Me" },
  }),
}));
vi.mock("@workspace/api-client-react", () => ({
  useListComments: () => ({ data: { comments: listed, total: 0 }, isLoading: false }),
  getListCommentsQueryKey: () => ["comments"],
}));
vi.mock("@/hooks/use-mutations", () => ({
  useAppMutations: () => ({
    addComment: {
      mutate: (_vars: unknown, opts: { onSuccess: (d: unknown) => void; onError: (e: unknown) => void }) => {
        onSuccess = opts.onSuccess;
        onError = opts.onError;
      },
    },
    deleteComment: { mutate: deleteMutate },
    refreshFactComments: vi.fn(),
  }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));
vi.mock("@/hooks/use-identity-gate", () => ({
  useAskBefore: () => (_to: string, fn: () => void) => fn(),
  useAskBeforeSignedIn: () => (_to: string, fn: () => void) => fn(),
}));
vi.mock("@/components/reactions/ReactionRow", () => ({ ReactionRow: () => <span>heart</span> }));
vi.mock("@/components/AccessGate", () => ({ AccessGate: () => null }));
vi.mock("wouter", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  useLocation: () => ["/", vi.fn()],
}));
vi.mock("@/components/ui/Turnstile", () => ({ Turnstile: () => null }));

const fact = { id: 7, commentCount: 0 } as unknown as FactSummary;

function post(variant: "detail" | "feed") {
  render(<FactComments fact={fact} variant={variant} />);
  const box = (screen.queryByPlaceholderText("Smack some knowledge on us...") ??
    screen.getByPlaceholderText("Add a comment…")) as HTMLTextAreaElement;
  fireEvent.change(box, { target: { value: "Legend." } });
  fireEvent.submit(box.closest("form")!);
}

beforeEach(() => { toast.mockReset(); deleteMutate.mockReset(); listed = []; onSuccess = undefined; onError = undefined; });
afterEach(() => vi.restoreAllMocks());

describe("a held comment says why it waits", () => {
  for (const variant of ["detail", "feed"] as const) {
    for (const reason of ["new_member", "screen_held", "screen_unavailable"] as const) {
      it(`${variant}: ${reason}`, () => {
        post(variant);
        act(() => onSuccess!({ status: "held", holdReason: reason }));
        expect(screen.getByText(heldMessage(reason))).toBeTruthy();
      });
    }

    it(`${variant}: a published comment is announced and the form stays open`, () => {
      post(variant);
      act(() => onSuccess!({ status: "published", holdReason: null }));
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringMatching(/^Comment posted\./) }));
      expect(screen.queryByText(heldMessage("new_member"))).toBeNull();
    });

    it(`${variant}: a 429 says when to try again`, () => {
      post(variant);
      act(() => onError!({ status: 429, data: { retryAfterSeconds: 300 } }));
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining("5 minutes") }));
    });
  }
});

describe("own comments", () => {
  const base = { factId: 7, authorName: "x", authorImage: null, createdAt: new Date().toISOString(), reactionCounts: { like: 0, fire: 0, laugh: 0, love: 0, mindblown: 0 }, reactionTotal: 0, viewerReactions: [] };

  it("shows my waiting comment marked, without a heart, and Delete only on mine", () => {
    listed = [
      { ...base, id: 1, text: "mine waiting", authorId: "me", pending: true, holdReason: "new_member" },
      { ...base, id: 2, text: "mine live", authorId: "me" },
      { ...base, id: 3, text: "theirs", authorId: "someone" },
    ];
    render(<FactComments fact={fact} variant="detail" />);
    expect(screen.getByText(/Waiting for review/)).toBeTruthy();
    expect(screen.getAllByText("heart")).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Delete your comment" })).toHaveLength(2);
  });

  it("deletes only after the in-app confirmation, never a native box (Phase 17, increment 1)", () => {
    listed = [{ ...base, id: 2, text: "mine live", authorId: "me" }];
    render(<FactComments fact={fact} variant="detail" />);
    const confirm = vi.spyOn(window, "confirm");
    fireEvent.click(screen.getByRole("button", { name: "Delete your comment" }));
    expect(deleteMutate).not.toHaveBeenCalled();
    expect(screen.getByText("Delete for everyone? This can't be undone.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(deleteMutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete your comment" }));
    fireEvent.click(screen.getByTestId("comment-delete-yes-2"));
    expect(deleteMutate).toHaveBeenCalledWith({ id: 2 }, expect.anything());
    expect(confirm).not.toHaveBeenCalled();
  });
});
