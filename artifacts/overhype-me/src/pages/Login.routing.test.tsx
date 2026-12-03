/**
 * @purpose Proves, with the real router rather than a mocked one, that the sign-in page's side follows its address (Issue #1541): a tab switch keeps what was typed and the `from` page, and navigating /signup → /login while the page is mounted lands on Sign in; and that Create account is still paused while the site is read-only, with Sign in still open.
 * @subsystem accounts-auth
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { navigate } from "wouter/use-browser-location";
import { Route as WRoute, Switch as WSwitch } from "wouter";

vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/legal/LegalLinks", () => ({ LegalNotice: () => null }));
vi.mock("@/hooks/use-person-name", () => ({ usePersonName: () => ({ name: "", pronouns: "", pronounsSupplied: false }) }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
const readOnly = vi.hoisted(() => ({ on: false }));
vi.mock("@/hooks/use-read-only", () => ({ useReadOnly: () => readOnly.on }));

import Login from "./Login";


function App() {
  return (
    <WSwitch>
      <WRoute path="/login" component={Login} />
      <WRoute path="/signup" component={Login} />
    </WSwitch>
  );
}

function selected(): string | null {
  return screen.getAllByRole("tab").find((t) => t.getAttribute("aria-selected") === "true")?.textContent ?? null;
}

afterEach(() => {
  readOnly.on = false;
  window.history.replaceState(null, "", "/");
});

describe("Login with the real router (Issue #1541)", () => {
  it("a tab switch keeps the typed email and `from`, and replaces the address", () => {
    window.history.replaceState(null, "", "/signup?from=%2Ffacts%2F7%2Fmeme");
    render(<App />);
    expect(selected()).toBe("Create account");
    fireEvent.change(screen.getByPlaceholderText("your@email.com"), { target: { value: "alex@example.com" } });
    const lengthBefore = window.history.length;
    fireEvent.click(screen.getByRole("tab", { name: "Sign in" }));
    expect(selected()).toBe("Sign in");
    expect(window.location.pathname + window.location.search).toBe("/login?from=%2Ffacts%2F7%2Fmeme");
    expect(window.history.length).toBe(lengthBefore);
    expect((screen.getByPlaceholderText("your@email.com") as HTMLInputElement).value).toBe("alex@example.com");
  });

  it("navigating /signup → /login while mounted (the header's Sign in) lands on Sign in", () => {
    window.history.replaceState(null, "", "/signup");
    render(<App />);
    expect(selected()).toBe("Create account");
    act(() => navigate("/login"));
    expect(selected()).toBe("Sign in");
  });

  it("pauses Create account while the site is read-only, and leaves Sign in open", () => {
    readOnly.on = true;
    window.history.replaceState(null, "", "/signup");
    render(<App />);
    expect(screen.getByTestId("read-only-paused")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Sign in" }));
    expect(screen.queryByTestId("read-only-paused")).toBeNull();
  });
});
