/**
 * An open identity sheet and another tab (#726): a field the visitor has not
 * touched here follows what the other tab does, a removal included, so saving
 * never writes back a name or pronouns they cleared.
 *
 * @purpose Proves the open identity sheet follows a name or pronouns another tab stores or removes into its untouched fields, keeps what the visitor typed or picked here, and saves only what it shows.
 * @subsystem public-site
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const setName = vi.fn();
const setPronouns = vi.fn();
/** What this browser holds; another tab's change is a new value and a re-render. */
let stored = { name: "", pronouns: "" };

vi.mock("@/components/facts/hero/heroPictures", () => ({ useHeroPictures: () => new Map() }));
vi.mock("@workspace/api-client-react", () => ({ useUpdateMyProfile: () => ({ mutateAsync: vi.fn() }), useListFacts: () => ({ data: undefined }), getListFactsQueryKey: () => ["facts"] }));
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: false, refreshUser: vi.fn(), user: null }) }));
vi.mock("@/hooks/use-identity-gate", () => ({ useIdentityGate: () => ({ shouldAsk: true }), useIdentityRequest: () => null, clearIdentityRequest: () => {}, dismissIdentitySheet: () => {} }));
vi.mock("@/hooks/use-person-name", () => ({
  usePersonName: () => ({ name: stored.name, nameIsOwn: !!stored.name, pronouns: stored.pronouns || "he/him", pronounsSupplied: !!stored.pronouns, setName, setPronouns }),
}));

import { WelcomeModal } from "./WelcomeModal";

const nameField = () => screen.getByTestId<HTMLInputElement>("identity-name-input");
const save = () => screen.getByTestId<HTMLButtonElement>("identity-save");
const pick = (label: RegExp) => fireEvent.click(screen.getByRole("button", { name: label }));

/** The sheet, open on what this browser holds, and a way for another tab to change that. */
async function openOn(held: Partial<typeof stored>) {
  stored = { name: "", pronouns: "", ...held };
  const view = render(<WelcomeModal />);
  await screen.findByTestId("identity-save", {}, { timeout: 2000 });
  return (next: Partial<typeof stored>) => {
    stored = { name: "", pronouns: "", ...next };
    view.rerender(<WelcomeModal />);
  };
}

beforeEach(() => vi.clearAllMocks());

describe("an open identity sheet follows another tab", () => {
  it("a name cleared there is cleared here and asked for again, never written back", async () => {
    const otherTab = await openOn({ name: "Robin" });
    expect(nameField().value).toBe("Robin");
    otherTab({});
    expect(nameField().value).toBe("");
    expect(screen.queryByRole("heading", { name: /pick your pronouns/i })).toBeNull();
    pick(/they/i);
    expect(save().disabled).toBe(true);
    fireEvent.click(save());
    expect(setName).not.toHaveBeenCalled();
  });

  it("pronouns picked here survive the name's removal", async () => {
    const otherTab = await openOn({ name: "Robin" });
    pick(/they/i);
    otherTab({});
    fireEvent.change(nameField(), { target: { value: "Sam" } });
    fireEvent.click(save());
    expect(setName).toHaveBeenCalledWith("Sam");
    expect(setPronouns).toHaveBeenCalledWith("they/them");
  });

  it("pronouns cleared there go back to the suggestion, not the old choice", async () => {
    const otherTab = await openOn({ pronouns: "they/them" });
    otherTab({ name: "Robin", pronouns: "they/them" });
    otherTab({ name: "Robin" });
    fireEvent.click(save());
    expect(setName).toHaveBeenCalledWith("Robin");
    expect(setPronouns).not.toHaveBeenCalledWith("they/them");
  });

  it("a name typed here is kept whatever another tab clears", async () => {
    const otherTab = await openOn({ name: "Robin" });
    fireEvent.change(nameField(), { target: { value: "Sam" } });
    otherTab({});
    expect(nameField().value).toBe("Sam");
  });

  it("a name stored there still fills the empty field", async () => {
    const otherTab = await openOn({});
    otherTab({ name: "Robin" });
    expect(nameField().value).toBe("Robin");
  });
});
