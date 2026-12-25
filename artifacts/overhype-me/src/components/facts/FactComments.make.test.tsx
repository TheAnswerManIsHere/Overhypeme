/**
 * "Make an Overhype of this" under a card's comments goes where the card's own orange button goes: a signed-out
 * visitor on a fact with nothing to draw reaches the builder, which says so, and any other goes to Create account
 * (plan docs/plans/PLAN_ONE_BUILDER.md; the making pages' MNC-4).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { FactSummary } from "@workspace/api-client-react";
import { FactComments } from "./FactComments";

const went = vi.fn();
let canDrawAiImage = true;

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: false, status: "resolved", role: "anonymous", entitlements: {}, can: () => false, user: null }) }));
vi.mock("@workspace/api-client-react", () => ({
  useListComments: () => ({ data: { comments: [] }, isLoading: false }),
  getListCommentsQueryKey: () => ["comments"],
  getGetFactQueryOptions: (id: number) => ({ queryKey: ["fact", id], queryFn: async () => ({ id, canDrawAiImage }) }),
}));
vi.mock("@/hooks/use-mutations", () => ({ useAppMutations: () => ({ addComment: { mutate: vi.fn() } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/hooks/use-identity-gate", () => ({ useAskBefore: () => vi.fn(), useAskBeforeSignedIn: () => vi.fn() }));
vi.mock("@/components/reactions/ReactionRow", () => ({ ReactionRow: () => null }));
vi.mock("@/components/AccessGate", () => ({ AccessGate: () => null }));
vi.mock("@/components/ui/Turnstile", () => ({ Turnstile: () => null }));
vi.mock("wouter", () => ({ Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span>, useLocation: () => ["/", went] }));

const press = () => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FactComments fact={{ id: 456, commentCount: 0 } as unknown as FactSummary} variant="feed" />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /make an overhype of this/i }));
};

describe("Make an Overhype of this, signed out", () => {
  beforeEach(() => went.mockClear());

  it("opens the builder on a fact with nothing to draw", async () => {
    canDrawAiImage = false;
    press();
    await waitFor(() => expect(went).toHaveBeenCalledWith("/facts/456/ai-image"));
  });

  it("goes to Create account on a fact with something to draw", async () => {
    canDrawAiImage = true;
    press();
    await waitFor(() => expect(went).toHaveBeenCalledWith(expect.stringContaining("/signup")));
  });
});
