/**
 * Identity-flow Phase 2's backstop: a set-up account missing its name or
 * pronouns is asked once through the welcome sheet, and the answer saves to
 * the account, not only to this browser.
 *
 * @purpose Proves the welcome sheet, for a signed-in account, saves through the validated profile write and then re-reads the account before closing; that a refused write or a re-read that does not land keeps what was typed, says so and offers Save again; that signed out it saves only to the browser; and that its close (× or Escape, #1557) saves nothing anywhere, typed text included.
 * @subsystem accounts-auth
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const mutateAsync = vi.fn();
const refreshUser = vi.fn();
const setName = vi.fn();
const setPronouns = vi.fn();
let signedIn = true;
let accountUser: { displayName: string | null; pronouns: string | null } | null = null;
let browser = { name: "Raena", pronouns: "she/her", pronounsSupplied: true };

vi.mock("@/components/facts/hero/heroPictures", () => ({ useHeroPictures: () => new Map() }));
vi.mock("@workspace/api-client-react", () => ({ useUpdateMyProfile: () => ({ mutateAsync }), useListFacts: () => ({ data: undefined }), getListFactsQueryKey: () => ["facts"] }));
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: signedIn, refreshUser, user: accountUser }) }));
const dismissIdentitySheet = vi.fn();
vi.mock("@/hooks/use-identity-gate", () => ({ useAskDecision: () => ({ decision: "dialog", waiting: false }), dismissIdentitySheet: () => dismissIdentitySheet() }));
vi.mock("@/hooks/use-person-name", () => ({
  usePersonName: () => ({ ...browser, setName, setPronouns }),
}));

import { IdentityAsk } from "./IdentityAsk";

async function openAndSave() {
  render(<IdentityAsk />);
  const save = (await screen.findAllByTestId("identity-save", {}, { timeout: 2000 }))[0]!;
  fireEvent.click(save);
}

beforeEach(() => {
  mutateAsync.mockReset();
  refreshUser.mockReset();
  setName.mockReset();
  setPronouns.mockReset();
  dismissIdentitySheet.mockReset();
  signedIn = true;
  accountUser = null;
  browser = { name: "Raena", pronouns: "she/her", pronounsSupplied: true };
});

describe("the welcome sheet for a signed-in account", () => {
  it("saves to the account, pre-filled from the browser, and re-reads it", async () => {
    mutateAsync.mockResolvedValue({});
    refreshUser.mockResolvedValue(true);
    await openAndSave();
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ data: { displayName: "Raena", pronouns: "she/her" } }));
    await waitFor(() => expect(refreshUser).toHaveBeenCalled());
    // The browser copy comes from the account mirror, not from this sheet.
    expect(setName).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryAllByTestId("identity-save")).toHaveLength(0));
  });

  it("keeps what was typed and offers Save again when the write is refused", async () => {
    mutateAsync.mockRejectedValue({ status: 400, data: { error: "Name contains disallowed text", memberMessage: "Name contains disallowed text" } });
    await openAndSave();
    expect((await screen.findAllByTestId("identity-save-error"))[0]!.textContent).toContain("disallowed");
    expect(screen.getAllByTestId("identity-save")[0]).not.toHaveProperty("disabled", true);
    expect((screen.getAllByTestId("identity-name-input")[0] as HTMLInputElement).value).toBe("Raena");
  });

  it("does not close when the re-read does not land", async () => {
    mutateAsync.mockResolvedValue({});
    refreshUser.mockResolvedValue(false);
    await openAndSave();
    expect((await screen.findAllByTestId("identity-save-error"))[0]!.textContent).toMatch(/couldn't confirm/);
    expect(screen.getAllByTestId("identity-save").length).toBeGreaterThan(0);
  });
});

describe("the welcome sheet keeps what the account already holds", () => {
  it("a nameless account keeps its own pronouns, not this browser's", async () => {
    accountUser = { displayName: null, pronouns: "she/her" };
    browser = { name: "David", pronouns: "he/him", pronounsSupplied: true };
    mutateAsync.mockResolvedValue({});
    refreshUser.mockResolvedValue(true);
    await openAndSave();
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ data: { displayName: "David", pronouns: "she/her" } }));
  });

  it("a nameless account keeps its pronouns in a browser that holds nothing, whatever name is typed", async () => {
    accountUser = { displayName: null, pronouns: "they/them" };
    browser = { name: "", pronouns: "he/him", pronounsSupplied: false };
    mutateAsync.mockResolvedValue({});
    refreshUser.mockResolvedValue(true);
    render(<IdentityAsk />);
    fireEvent.change((await screen.findAllByTestId("identity-name-input", {}, { timeout: 2000 }))[0]!, { target: { value: "Andrew" } });
    fireEvent.click(screen.getByTestId("identity-save"));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ data: { displayName: "Andrew", pronouns: "they/them" } }));
  });

  it("an account missing pronouns keeps its own name, not this browser's", async () => {
    accountUser = { displayName: "Raena Franklin", pronouns: null };
    browser = { name: "David", pronouns: "he/him", pronounsSupplied: true };
    mutateAsync.mockResolvedValue({});
    refreshUser.mockResolvedValue(true);
    await openAndSave();
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ data: { displayName: "Raena Franklin", pronouns: "he/him" } }));
  });
});

describe("the welcome sheet signed out", () => {
  it("saves to the browser only", async () => {
    signedIn = false;
    await openAndSave();
    await waitFor(() => expect(setName).toHaveBeenCalledWith("Raena"));
    expect(mutateAsync).not.toHaveBeenCalled();
  });
});

describe("closing the sheet (#1557)", () => {
  for (const how of ["the ×", "Escape"] as const) {
    it(`${how} closes it without saving anything, signed in or out, even with a name typed`, async () => {
      for (const who of [true, false]) {
        signedIn = who;
        const { unmount } = render(<IdentityAsk />);
        const input = (await screen.findAllByTestId("identity-name-input", {}, { timeout: 2000 }))[0]! as HTMLInputElement;
        fireEvent.change(input, { target: { value: "Someone Typed" } });
        if (how === "the ×") fireEvent.click(screen.getAllByTestId("identity-close")[0]!);
        else fireEvent.keyDown(document, { key: "Escape" });
        await waitFor(() => expect(screen.queryAllByTestId("identity-sheet")).toHaveLength(0));
        expect(dismissIdentitySheet).toHaveBeenCalledTimes(1);
        expect(mutateAsync).not.toHaveBeenCalled();
        expect(setName).not.toHaveBeenCalled();
        expect(setPronouns).not.toHaveBeenCalled();
        unmount();
        dismissIdentitySheet.mockReset();
      }
    });
  }
});
