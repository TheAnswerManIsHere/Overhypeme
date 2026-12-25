/**
 * The Report control on each fact, Overhype, AI Image and comment (launch Phase 9, Issue #1634).
 *
 * @purpose Proves a signed-out visitor is offered only the three legal categories and is sent to the fuller form with the item and category filled in; a member is offered all seven, sends an ordinary report from the window with the item's kind and key, and sees each outcome — received with its reference, already reported, rate-limited and failed — while a legal category never posts from the window.
 * @subsystem community
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ReportControl } from "./ReportControl";
import { REPORT_CATEGORIES } from "@/lib/reportCategories";

let authUser: { id: string } | null = null;
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user: authUser }) }));
vi.mock("wouter", () => ({
  Link: ({ href, children, className, ...rest }: { href: string; children: React.ReactNode; className?: string }) => <a href={href} className={className} {...rest}>{children}</a>,
}));

const fetchMock = vi.fn();
beforeEach(() => {
  authUser = null;
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

function answer(status: number, body: unknown) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
}

function openWindow(kind: "overhype" | "comment" = "overhype") {
  render(kind === "overhype"
    ? <ReportControl kind="overhype" targetKey="abc123" />
    : <ReportControl kind="comment" targetKey="77" factId={5} />);
  fireEvent.click(screen.getByTestId(`report-${kind}`));
  return screen.getByTestId("report-window");
}

const choose = (label: RegExp) => fireEvent.click(screen.getByLabelText(label));

describe("ReportControl", () => {
  it("names what it reports to assistive technology", () => {
    render(<><ReportControl kind="ai_image" targetKey="o1" /><ReportControl kind="overhype" targetKey="m1" /></>);
    expect(screen.getByTestId("report-ai-image").getAttribute("aria-label")).toBe("Report this AI Image");
    expect(screen.getByTestId("report-overhype").getAttribute("aria-label")).toBe("Report this Overhype");
  });

  it("signed out: only the legal categories, and a legal choice continues to the fuller form with the item and category", () => {
    openWindow("comment");
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect(screen.queryByLabelText("Spam")).toBeNull();
    expect(screen.getByTestId("report-signed-out-note")).toBeTruthy();

    choose(/Involves a minor/);
    const href = screen.getByTestId("report-continue").getAttribute("href")!;
    const params = new URLSearchParams(href.split("?")[1]);
    expect(href.startsWith("/report?")).toBe(true);
    expect(params.get("category")).toBe("minor");
    expect(params.get("link")).toBe(`${window.location.origin}/facts/5#comment-77`);
    expect(screen.queryByTestId("report-send")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a member sees all seven, and a legal category still goes to the fuller form, never posted from here", () => {
    authUser = { id: "u1" };
    openWindow();
    expect(screen.getAllByRole("radio")).toHaveLength(REPORT_CATEGORIES.length);
    expect(screen.queryByTestId("report-signed-out-note")).toBeNull();
    choose(/^Copyright$/);
    expect(screen.getByTestId("report-continue")).toBeTruthy();
    expect(screen.queryByTestId("report-send")).toBeNull();
  });

  it("a member sends an ordinary report with the item's kind and key, and sees it received", async () => {
    authUser = { id: "u1" };
    fetchMock.mockImplementation(() => answer(201, { reference: "R-2A" }));
    openWindow();
    expect((screen.getByTestId("report-send") as HTMLButtonElement).disabled).toBe(true);
    choose(/^Spam$/);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "  bot account  " } });
    fireEvent.click(screen.getByTestId("report-send"));
    await screen.findByTestId("report-result");
    expect(screen.getByText("R-2A")).toBeTruthy();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/reports");
    expect(JSON.parse(init.body)).toEqual({ kind: "overhype", key: "abc123", category: "spam", details: "bot account" });
  });

  it("already reported says so in place of the form", async () => {
    authUser = { id: "u1" };
    fetchMock.mockImplementation(() => answer(409, { code: "already_reported" }));
    openWindow();
    choose(/Harassment or hate/);
    fireEvent.click(screen.getByTestId("report-send"));
    await screen.findByText(/already reported this Overhype/);
  });

  it("rate-limited and failed keep the form and say why", async () => {
    authUser = { id: "u1" };
    fetchMock.mockImplementationOnce(() => answer(429, { code: "RATE_LIMITED" }));
    openWindow();
    choose(/Something else/);
    fireEvent.click(screen.getByTestId("report-send"));
    await waitFor(() => expect(screen.getByTestId("report-error").textContent).toMatch(/Try again later/));
    expect(screen.getByTestId("report-send")).toBeTruthy();

    fetchMock.mockImplementationOnce(() => answer(403, { error: "server words", code: "EMAIL_VERIFICATION_REQUIRED" }));
    fireEvent.click(screen.getByTestId("report-send"));
    await waitFor(() => expect(screen.getByTestId("report-error").textContent).toBe("Verify your email address to continue. The link is in the email we sent you."));

    fetchMock.mockImplementationOnce(() => Promise.reject(new Error("offline")));
    fireEvent.click(screen.getByTestId("report-send"));
    await waitFor(() => expect(screen.getByTestId("report-error").textContent).toMatch(/Check your connection/));
  });
});
