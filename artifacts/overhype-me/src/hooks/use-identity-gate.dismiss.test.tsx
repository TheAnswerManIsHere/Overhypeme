/**
 * @purpose Proves the name sheet's close (#1557) at the gate: a closed tab renders with the fallback identity (Your Name, he/him) only for the halves nobody supplied, account first when signed in; the fallback is never written to the browser copy and never makes the identity complete; a waiting in-page action runs exactly once on the close; saving a name afterwards replaces the fallback and lets a builder start; the close lasts the tab's session storage and sign-out's forget clears it.
 * @subsystem public-site
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";

const auth = {
  user: null as null | { displayName?: string | null; pronouns?: string | null; eligibility?: string },
  isAuthenticated: false,
  isLoading: false,
  status: "resolved" as string,
};
let location = "/search";
const listeners = new Set<() => void>();
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => auth }));
vi.mock("wouter", async () => {
  const React = await import("react");
  return {
    useLocation: () => {
      const [, force] = React.useReducer((n: number) => n + 1, 0);
      React.useEffect(() => {
        listeners.add(force);
        return () => void listeners.delete(force);
      }, []);
      return [location, () => {}];
    },
  };
});

import { PersonNameProvider, usePersonName } from "./use-person-name";
import {
  clearIdentityDismissal,
  dismissIdentitySheet,
  PendingActionRunner,
  renderIdentityFor,
  resetIdentityGateForTest,
  ShareLinkResolver,
  useAskBefore,
  useAskDecision,
  useIdentityGate,
  useRenderIdentity,
} from "./use-identity-gate";

function go(path: string) {
  location = path;
  act(() => listeners.forEach((l) => l()));
}

function setup() {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <PersonNameProvider>
      <PendingActionRunner />
      <ShareLinkResolver />
      {children}
    </PersonNameProvider>
  );
  return renderHook(
    () => ({ askBefore: useAskBefore(), gate: useIdentityGate(), asks: useAskDecision(false).decision === "dialog", person: usePersonName(), shown: useRenderIdentity() }),
    { wrapper },
  );
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetIdentityGateForTest();
  auth.user = null;
  auth.isAuthenticated = false;
  auth.isLoading = false;
  auth.status = "resolved";
  location = "/search";
});

describe("renderIdentityFor", () => {
  const empty = { name: "", pronouns: "he/him", pronounsSupplied: false };

  it("is the browser copy, unchanged, until the tab is dismissed; a nameless visitor reads Your Name (Issue #1731)", () => {
    expect(renderIdentityFor(false, "signedOut", null, empty)).toEqual({ name: "Your Name", pronouns: "he/him", isFallback: true });
  });

  it("fills both halves with the fallback for a dismissed visitor with nothing", () => {
    expect(renderIdentityFor(true, "signedOut", null, empty)).toEqual({ name: "Your Name", pronouns: "he/him", isFallback: true });
  });

  it("keeps a typed name and falls back only for the pronouns nobody picked", () => {
    expect(renderIdentityFor(true, "signedOut", null, { name: "Raena", pronouns: "he/him", pronounsSupplied: false }))
      .toEqual({ name: "Raena", pronouns: "he/him", isFallback: true });
  });

  it("keeps an account's own pronouns when the account has no name, which the browser mirror does not copy", () => {
    expect(renderIdentityFor(true, "signedIn", { displayName: null, pronouns: "she/her" }, empty))
      .toEqual({ name: "Your Name", pronouns: "she/her", isFallback: true });
  });

  it("knows the fallback by where it came from: a chosen David Franklin is not a fallback", () => {
    expect(renderIdentityFor(true, "signedOut", null, { name: "David Franklin", pronouns: "they/them", pronounsSupplied: true }))
      .toEqual({ name: "David Franklin", pronouns: "they/them", isFallback: false });
  });
});

describe("closing the sheet", () => {
  it("renders with the fallback, writes nothing, and leaves the identity incomplete", () => {
    const { result } = setup();
    expect(result.current.asks).toBe(true);
    act(() => dismissIdentitySheet());
    expect(result.current.asks).toBe(false);
    expect(result.current.gate.contentReady).toBe(true);
    expect(result.current.gate.builderReady).toBe(false);
    expect(result.current.shown).toEqual({ name: "Your Name", pronouns: "he/him", isFallback: true });
    expect(result.current.person.name).toBe("");
    expect(localStorage.getItem("fact_db_name")).toBeNull();
    expect(sessionStorage.getItem("identity_sheet_dismissed")).toBe("1");
  });

  it("runs an action that was waiting on the sheet exactly once, and later actions at once", () => {
    const { result } = setup();
    const waiting = vi.fn();
    act(() => result.current.askBefore(waiting));
    expect(waiting).not.toHaveBeenCalled();
    act(() => dismissIdentitySheet());
    expect(waiting).toHaveBeenCalledTimes(1);
    const later = vi.fn();
    act(() => result.current.askBefore(later));
    expect(later).toHaveBeenCalledTimes(1);
    expect(waiting).toHaveBeenCalledTimes(1);
  });

  it("never asks a signed-out visitor on a creation route, which goes to Create account (Issue #1731, version 3)", () => {
    const { result } = setup();
    act(() => dismissIdentitySheet());
    go("/facts/7/meme");
    expect(result.current.asks).toBe(false);
    go("/facts/7");
    expect(result.current.asks).toBe(false);
  });

  it("gives way to a name saved afterwards, which lets a builder start", () => {
    const { result } = setup();
    act(() => dismissIdentitySheet());
    act(() => {
      result.current.person.setName("Raena");
      result.current.person.setPronouns("she/her");
    });
    expect(result.current.shown).toEqual({ name: "Raena", pronouns: "she/her", isFallback: false });
    expect(result.current.gate.builderReady).toBe(true);
  });

  it("is forgotten by sign-out's clear", () => {
    const { result } = setup();
    act(() => dismissIdentitySheet());
    act(() => clearIdentityDismissal());
    expect(sessionStorage.getItem("identity_sheet_dismissed")).toBeNull();
    expect(result.current.asks).toBe(true);
    // A nameless visitor still reads "Your Name" (Issue #1731); what the clear restores is the ask.
    expect(result.current.shown.name).toBe("Your Name");
  });
});

describe("a retried sign-in check while an ask is open (Issue #1731)", () => {
  it("keeps the ask it was, and only the check's own answer changes it", () => {
    const { result, rerender } = renderHook(({ open }) => useAskDecision(open), {
      initialProps: { open: false },
      wrapper: ({ children }: { children: ReactNode }) => <PersonNameProvider>{children}</PersonNameProvider>,
    });
    const check = (status: string, open: boolean) => {
      auth.status = status;
      auth.isLoading = status === "loading";
      rerender({ open });
      return result.current;
    };
    go("/goat");
    try {
      // A first check: nothing is asked yet, and the front door waits.
      expect(check("loading", false)).toEqual({ decision: null, waiting: true });
      expect(check("failed", false)).toEqual({ decision: "page", waiting: false });
      expect(check("loading", true)).toEqual({ decision: "page", waiting: false });
      auth.isAuthenticated = true;
      auth.user = { displayName: "Casey", pronouns: "they/them", eligibility: "eligible" };
      expect(check("resolved", true)).toEqual({ decision: null, waiting: false });
    } finally {
      Object.assign(auth, { user: null, isAuthenticated: false, isLoading: false, status: "resolved" });
      go("/search");
    }
  });
});
