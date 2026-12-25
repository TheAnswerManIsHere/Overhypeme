/**
 * Nobody signed in meets a challenge on a comment (David, 2026-12-22; walk item
 * W32, Issue #1566): a member without Legendary types and posts, in both forms,
 * with no person check in the way and no word about one.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { FactSummary } from "@workspace/api-client-react";
import { FactComments } from "./FactComments";

const { mutate } = vi.hoisted(() => ({ mutate: vi.fn() }));
vi.mock("@/hooks/use-make", () => ({ useMake: () => ({ make: vi.fn(), asking: false }) }));
vi.mock("@workspace/replit-auth-web", () => ({
  useAuth: () => ({
    isAuthenticated: true,
    role: "registered",
    entitlements: {},
    can: () => false, // no Legendary feature at all
    user: { id: "u2", displayName: "Reg", firstName: "Reg", onboardingCompleted: true },
  }),
}));
vi.mock("@workspace/api-client-react", () => ({
  useListComments: () => ({ data: { comments: [] }, isLoading: false }),
  getListCommentsQueryKey: () => ["comments"],
}));
vi.mock("@/hooks/use-mutations", () => ({ useAppMutations: () => ({ addComment: { mutate }, deleteComment: { mutate: vi.fn() }, refreshFactComments: vi.fn() }) }));
vi.mock("@/hooks/use-identity-gate", () => ({ useAskBefore: () => (f: () => void) => f(), useAskBeforeSignedIn: () => (_: string, f: () => void) => f() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/reactions/ReactionRow", () => ({ ReactionRow: () => null }));
vi.mock("@/components/AccessGate", () => ({ AccessGate: () => null }));
vi.mock("wouter", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  useLocation: () => ["/", vi.fn()],
}));

const fact = { id: 456, commentCount: 0 } as unknown as FactSummary;

beforeEach(() => { mutate.mockReset(); window.localStorage.clear(); });

describe("FactComments — no challenge for a member", () => {
  for (const [variant, placeholder, post] of [["detail", "Smack some knowledge on us...", /post comment/i], ["feed", "Add a comment…", /^post$/i]] as const) {
    it(`${variant} form: a member without Legendary posts with the words alone`, () => {
      render(<FactComments fact={fact} variant={variant} />);
      fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: "Legend." } });
      expect(screen.queryByTestId("turnstile-widget")).toBeNull();
      expect(document.body.textContent).not.toMatch(/captcha/i);
      const button = screen.getByRole("button", { name: post }) as HTMLButtonElement;
      expect(button.disabled).toBe(false);
      fireEvent.click(button);
      expect(mutate).toHaveBeenCalledTimes(1);
      expect(mutate.mock.calls[0]![0]).toEqual({ factId: 456, data: { text: "Legend." } });
    });
  }
});
