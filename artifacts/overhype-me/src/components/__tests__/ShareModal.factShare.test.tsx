/**
 * The fact share dialog (launch Phase 6, increment 2): the recipient's
 * pronouns are guessed in the browser, never by sending their name to the
 * server, and the second step is the one set of share options, recording the
 * share against the fact and ticking its counter.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

let signedIn = true;
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: signedIn }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

import { ShareModal } from "../ShareModal";

const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response("{}", { status: 200 }));

async function toShareStep(name: string) {
  render(<ShareModal open onClose={() => {}} path="/facts/42" factId={42} />);
  fireEvent.change(screen.getByPlaceholderText(/e\.g\. David/), { target: { value: name } });
  fireEvent.click(await screen.findByRole("button", { name: /next/i }));
}

describe("ShareModal — a fact", () => {
  beforeEach(() => {
    signedIn = true;
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("open", vi.fn());
  });

  it("guesses the pronouns from the name in the browser, with no request", async () => {
    await toShareStep("Raena");
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/api/ai/"))).toBe(false);
    expect(screen.getByText(/Personalised for/).textContent).toMatch(/she\/her/);
  });

  it("puts the recipient in the link and records a member's share against the fact, ticking its counter", async () => {
    await toShareStep("Raena");
    fireEvent.click(screen.getByTestId("share-modal-linkedin"));
    const opened = String((window.open as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![0]);
    expect(decodeURIComponent(opened)).toContain("/facts/42?displayName=Raena&pronouns=she%2Fher");
    const intent = fetchMock.mock.calls.find(([u]) => u === "/api/share-intents");
    expect(JSON.parse(String(intent![1]!.body))).toEqual({ kind: "fact", id: "42", platform: "linkedin" });
    expect(fetchMock.mock.calls.some(([u]) => u === "/api/facts/42/share")).toBe(true);
  });

  // Walk item W19, Issue #1566: X made "Overhype.me" in the words a second link and showed the home page's card.
  it.each([["a fact", "{NAME} never blinks."], ["no fact", undefined]])("%s: the words beside the link carry no web address of their own", async (_label, factTemplate) => {
    render(<ShareModal open onClose={() => {}} path="/facts/42" factId={42} factTemplate={factTemplate} />);
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. David/), { target: { value: "Raena" } });
    fireEvent.click(await screen.findByRole("button", { name: /next/i }));
    fireEvent.click(screen.getByTestId("share-modal-twitter"));
    const opened = new URL(String((window.open as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![0]));
    expect(opened.searchParams.get("text")).toMatch(/→$/);
    expect(opened.searchParams.get("text")).not.toMatch(/\w\.\w/);
    expect(opened.searchParams.get("url")).toContain("/facts/42?displayName=Raena");
  });

  it("a signed-out visitor's share ticks the counter and writes no record (Q9)", async () => {
    signedIn = false;
    await toShareStep("Sam");
    fireEvent.click(screen.getByTestId("share-modal-whatsapp"));
    expect(fetchMock.mock.calls.some(([u]) => u === "/api/share-intents")).toBe(false);
    expect(fetchMock.mock.calls.some(([u]) => u === "/api/facts/42/share")).toBe(true);
  });

  // Codex review, PR #1484 round 2: a guess never outlives the name it came from.
  describe("a guess follows the name in the box", () => {
    const shown = () => screen.getByText(/Personalised for/).textContent ?? "";
    const typeName = (v: string) => fireEvent.change(screen.getByPlaceholderText(/e\.g\. David/), { target: { value: v } });

    it.each([
      ["replaced by an unknown name", ["Raena", "Zorblax"]],
      ["extended into an unknown name", ["Rose", "Rosemarie"]],
      ["pasted, unknown", ["Rosemarie"]],
    ])("%s: they/them, as the old suggestion answered when unsure", async (_label, steps) => {
      render(<ShareModal open onClose={() => {}} path="/facts/42" factId={42} />);
      for (const v of steps) typeName(v);
      fireEvent.click(await screen.findByRole("button", { name: /next/i }));
      expect(shown()).toMatch(/they\/them/);
    });

    it("keeps the sender's own choice when the name changes", async () => {
      render(<ShareModal open onClose={() => {}} path="/facts/42" factId={42} />);
      typeName("Raena");
      fireEvent.click(screen.getByRole("button", { name: /^he\/him$/i }));
      typeName("Zorblax");
      fireEvent.click(await screen.findByRole("button", { name: /next/i }));
      expect(shown()).toMatch(/he\/him/);
    });
  });
});
