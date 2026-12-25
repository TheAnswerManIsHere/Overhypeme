/**
 * The copyright counter-notice page (launch Phase 9, increment 3; Issue #1551).
 *
 * @purpose Proves the page reads its token from the URL fragment (never a query string a server would log), says plainly when a link names nothing or a notice is no longer open, shows the removal it answers, refuses to send until all three statements are ticked, and sends the token with every element the published policy lists.
 * @subsystem community
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import CounterNotice, { tokenFromHash, COUNTER_MISTAKE, COUNTER_JURISDICTION, COUNTER_SERVICE } from "./CounterNotice";

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user: { id: "user-1" }, isLoading: false }) }));

vi.mock("wouter", () => ({
  Link: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => <a href={href} className={className}>{children}</a>,
}));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  window.location.hash = "";
});

function answer(status: number, body: unknown) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
}

const OPEN = { reference: "R-2A", kind: "overhype", removedOn: "2026-12-03T20:00:00Z", what: "https://overhype.me/o/abc", work: "My lighthouse photograph", open: true };

describe("CounterNotice", () => {
  it("takes the token from the fragment only", () => {
    expect(tokenFromHash("#t=abc123")).toBe("abc123");
    expect(tokenFromHash("#t=a%2Bb&utm_source=email")).toBe("a+b");
    expect(tokenFromHash("")).toBe("");
  });

  it("a link with no token, or one naming nothing, says so and asks the server nothing it cannot answer", async () => {
    render(<CounterNotice />);
    expect(screen.getByText(/doesn't name a removal/)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();

    window.location.hash = "#t=wrongtoken";
    fetchMock.mockImplementation(() => answer(404, { error: "no" }));
    render(<CounterNotice />);
    await waitFor(() => expect(screen.getAllByText(/doesn't name a removal/).length).toBe(2));
  });

  it("a notice no longer open says so and shows no form", async () => {
    window.location.hash = "#t=tok";
    fetchMock.mockImplementation(() => answer(200, { ...OPEN, open: false }));
    render(<CounterNotice />);
    await screen.findByText(/no longer open to a counter-notice/);
    expect(screen.queryByTestId("counter-submit")).toBeNull();
  });

  it("shows the removal, needs all three statements, then sends the token and every element", async () => {
    window.location.hash = "#t=tok-123";
    fetchMock.mockImplementation((url: string) => (String(url).endsWith("/lookup") ? answer(200, OPEN) : answer(201, { reference: "R-2A" })));
    render(<CounterNotice />);
    await screen.findByText(/My lighthouse photograph/);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ token: "tok-123" });

    const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    type(/Your full name/, "Poster Person");
    type(/postal address/, "2 Side St, Shelbyville");
    type(/telephone/, "555-0199");
    type(/Your email/, "poster@example.com");
    type(/Signature/, "Poster Person");

    fireEvent.click(screen.getByLabelText(COUNTER_MISTAKE));
    fireEvent.click(screen.getByLabelText(COUNTER_JURISDICTION));
    fireEvent.click(screen.getByTestId("counter-submit"));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByLabelText(COUNTER_SERVICE));
    fireEvent.click(screen.getByTestId("counter-submit"));
    await screen.findByTestId("counter-done");
    const sent = JSON.parse(String(fetchMock.mock.calls[1][1].body));
    expect(sent).toEqual({
      token: "tok-123", name: "Poster Person", email: "poster@example.com", address: "2 Side St, Shelbyville", phone: "555-0199",
      signature: "Poster Person", material: "https://overhype.me/o/abc", mistake: true, jurisdiction: true, service: true,
    });
  });
});
