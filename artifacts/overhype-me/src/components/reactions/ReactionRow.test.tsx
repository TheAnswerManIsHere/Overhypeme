/**
 * The reaction row (launch Phase 6, increment 4; plan PLAN_PHASE6_THE_LOOP.md,
 * Admin/User UX Impact): switching moves a count rather than adding one; the
 * member's own choice is marked; tapping it again clears it; a failed write
 * restores the previous state and says so; 👎 shows no count.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

let mutate: (...a: unknown[]) => unknown;
vi.mock("@workspace/api-client-react", () => ({ useSetReaction: () => ({ mutate: (...a: unknown[]) => mutate(...a) }) }));
vi.mock("@/hooks/use-identity-gate", () => ({ useAskBeforeSignedIn: () => (_href: string, run: () => void) => run() }));
vi.mock("@/hooks/use-read-only", () => ({ useReadOnly: () => false }));
const toast = vi.fn();
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));

import { ReactionRow, applyReaction, EMPTY_COUNTS } from "./ReactionRow";

beforeEach(() => { mutate = vi.fn(); toast.mockClear(); });

describe("applyReaction", () => {
  it("moves a count on a switch, adds one on a first reaction, removes one on a clear, and never counts 👎", () => {
    const c = { ...EMPTY_COUNTS, like: 2 };
    expect(applyReaction(c, "like", "fire")).toEqual({ ...EMPTY_COUNTS, like: 1, fire: 1 });
    expect(applyReaction(c, null, "love")).toEqual({ ...EMPTY_COUNTS, like: 2, love: 1 });
    expect(applyReaction(c, "like", null)).toEqual({ ...EMPTY_COUNTS, like: 1 });
    expect(applyReaction(c, "like", "dislike")).toEqual({ ...EMPTY_COUNTS, like: 1 });
    expect(applyReaction(c, "dislike", null)).toEqual(c);
  });
});

describe("ReactionRow", () => {
  const row = () => render(<ReactionRow targetType="fact" targetId={5} initialCounts={{ ...EMPTY_COUNTS, like: 2 }} initialViewerReaction="like" />);

  it("marks the member's own reaction, and switching moves the count", () => {
    row();
    expect(screen.getByTestId("reaction-like").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByTitle("Fire"));
    expect(mutate).toHaveBeenCalledWith({ targetType: "fact", targetId: 5, data: { reaction: "fire" } }, expect.anything());
    expect(screen.getByTestId("reaction-like").textContent).toContain("1");
    expect(screen.getByTestId("reaction-fire").textContent).toContain("1");
    expect(screen.getByTestId("reaction-fire").getAttribute("aria-pressed")).toBe("true");
  });

  it("tapping your own reaction clears it", () => {
    row();
    fireEvent.click(screen.getByTitle("Like"));
    expect(mutate).toHaveBeenCalledWith({ targetType: "fact", targetId: 5, data: { reaction: null } }, expect.anything());
    expect(screen.getByTestId("reaction-like").getAttribute("aria-pressed")).toBe("false");
  });

  it("a failed write restores the previous state and says so", () => {
    mutate = vi.fn((_v: unknown, opts: { onError: () => void }) => opts.onError()) as never;
    row();
    fireEvent.click(screen.getByTitle("Love"));
    expect(screen.getByTestId("reaction-like").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("reaction-like").textContent).toContain("2");
    expect(screen.getByTestId("reaction-love").textContent).not.toMatch(/\d/);
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Your reaction wasn't saved" }));
  });

  it("👎 shows no count", () => {
    row();
    fireEvent.click(screen.getByTitle("Not for me"));
    expect(screen.getByTestId("reaction-dislike").textContent).not.toMatch(/\d/);
    expect(screen.getByTestId("reaction-like").textContent).toContain("1");
  });
});
