/**
 * The one onboarding screen (launch Phase 5, increment 3, #795; plan S22).
 *
 * @purpose Proves the display-name precedence (draft, the account's own display name, the browser's name, blank; a provider first name never counts) and that the screen leaves the browser copy to the account mirror, the pronoun precedence (draft, account, device for an account with none, name suggestion, blank), the client's age arithmetic to the day, that a reload brings the saved draft back into the form, that the date question states no age and a young date shows nothing before it is submitted, that Finish needs the Terms tick and posts every field with the challenge token and the legal versions shown, that a submitted under-age answer marks this browser and goes to the adults-only screen, and that a marked browser is sent there without being asked, except for an account with an adult date on file: a corrected one finishes set-up shown its date and reaches the photo step and its destination after Finish, and a finished adult is sent on.
 * @subsystem accounts-auth
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import Onboard, { ageFromParts, initialDisplayName, initialPronouns } from "./Onboard";
import { LEGAL_VERSIONS } from "@/generated/legal";

const setLocation = vi.fn();
const syncFromProfile = vi.fn();
let refreshLands = true;
let authUser: { eligibility: string; is18Plus: boolean | null } | null = null;
/** What the account reads as after a successful set-up's re-read; null leaves it unchanged. */
let afterRefresh: { eligibility: string; is18Plus: boolean | null } | null = null;
vi.mock("wouter", () => ({
  useLocation: () => ["/onboard", setLocation],
  Link: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => <a href={href} className={className}>{children}</a>,
}));
vi.mock("@workspace/replit-auth-web", () => ({
  useAuth: () => ({ isAuthenticated: true, isLoading: false, user: authUser, refreshUser: vi.fn(async () => {
    if (afterRefresh) authUser = afterRefresh;
    return refreshLands;
  }) }),
}));
vi.mock("@/hooks/use-person-name", () => ({
  usePersonName: () => ({ name: "Raena", pronouns: "they/them", pronounsSupplied: false, syncFromProfile }),
}));
const { trackSpy, personaliseSpy } = vi.hoisted(() => ({ trackSpy: vi.fn(), personaliseSpy: vi.fn() }));
vi.mock("@/lib/analytics", () => ({ track: trackSpy, trackPersonaliseOnce: personaliseSpy }));
vi.mock("@/components/ui/Turnstile", async () => {
  const React = await import("react");
  return {
    Turnstile: React.forwardRef(function T(props: { onVerify: (t: string) => void }, _ref) {
      return <button data-testid="turnstile-pass" onClick={() => props.onVerify("tok-1")}>pass</button>;
    }),
  };
});

describe("initialDisplayName — identity-flow Phase 2's precedence", () => {
  const blank = { draft: null, displayName: null };
  it("the saved draft first, so a reload resumes an edit", () => {
    expect(initialDisplayName({ draft: { displayName: "Raena C" }, displayName: "Raena" }, { name: "Alex" })).toBe("Raena C");
  });
  it("then the account's own display name", () => {
    expect(initialDisplayName({ ...blank, displayName: "Raena" }, { name: "Alex" })).toBe("Raena");
  });
  it("then the browser's name — a provider first name never displaces it", () => {
    // providerFirstName is not an input at all: the account's displayName is null.
    expect(initialDisplayName(blank, { name: " Sal " })).toBe("Sal");
  });
  it("else blank", () => {
    expect(initialDisplayName(blank, { name: "" })).toBe("");
  });
});

describe("initialPronouns — plan S22's precedence", () => {
  const blank = { draft: null, accountPronouns: null, name: null };
  it("the draft wins over everything", () => {
    expect(initialPronouns({ ...blank, draft: { pronouns: "xe/xem" }, accountPronouns: "he/him", name: "Raena" }, { pronouns: "she/her", supplied: true })).toBe("xe/xem");
  });
  it("then the account's stored choice, shown for confirmation", () => {
    expect(initialPronouns({ ...blank, accountPronouns: "he/him", name: "Raena" }, { pronouns: "she/her", supplied: true })).toBe("he/him");
  });
  it("then the device's own choice, for an account with none", () => {
    expect(initialPronouns({ ...blank, name: "Raena" }, { pronouns: "they/them", supplied: true })).toBe("they/them");
  });
  it("a device value the visitor never supplied is not a choice", () => {
    expect(initialPronouns({ ...blank, name: "Raena" }, { pronouns: "he/him", supplied: false })).toBe("she/her");
  });
  it("then the name suggestion, else blank and required", () => {
    expect(initialPronouns({ ...blank, name: "Raena" }, { pronouns: "", supplied: false })).toBe("she/her");
    expect(initialPronouns({ ...blank, name: "Zxq" }, { pronouns: "", supplied: false })).toBe("");
    expect(initialPronouns(blank, { pronouns: "", supplied: false })).toBe("");
  });
});

describe("ageFromParts", () => {
  const now = new Date(Date.UTC(2026, 10, 1));
  it("counts the birthday itself, and refuses an impossible or future date", () => {
    expect(ageFromParts("2013", "11", "1", now)).toBe(13);
    expect(ageFromParts("2013", "11", "2", now)).toBe(12);
    expect(ageFromParts("2001", "2", "29", now)).toBeNull();
    expect(ageFromParts("2027", "1", "1", now)).toBeNull();
    expect(ageFromParts("2000", "", "1", now)).toBeNull();
  });
});

describe("Onboard screen", () => {
  let calls: Array<{ url: string; init?: RequestInit }> = [];
  beforeEach(() => {
    calls = [];
    setLocation.mockReset();
    syncFromProfile.mockReset();
    refreshLands = true;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith("api/auth/onboarding")) {
        return new Response(JSON.stringify({
          completed: false, emailVerified: true, marketingDefault: true, lists: [{ topic: "fact_of_the_day", checked: true }, { topic: "product_news", checked: true }], listWordingVersion: "v",
          accountPronouns: null, displayName: null, providerFirstName: "Google-Raena",
          draft: { pronouns: "they/them", dobYear: "1990", dobMonth: "6", dobDay: "15" },
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ saved: true, completed: true }), { status: 200 });
    }));
  });

  // Launch Phase 16, increment 3: a provider sign-up and an email verification
  // arrive as one-time markers on this address, and are counted exactly once.
  it("counts a marked sign-up and verification once, then drops the markers", async () => {
    trackSpy.mockReset();
    window.history.replaceState(null, "", "/onboard?returnTo=%2Fprofile&signup=google&verified=1");
    const first = render(<Onboard />);
    expect(trackSpy).toHaveBeenCalledWith("sign_up", { method: "google" });
    expect(trackSpy).toHaveBeenCalledWith("verify");
    expect(window.location.search).toBe("?returnTo=%2Fprofile");
    first.unmount();
    render(<Onboard />);
    expect(trackSpy).toHaveBeenCalledTimes(2);
    window.history.replaceState(null, "", "/");
  });

  it("an address without a marker counts nothing; an unknown provider is ignored", async () => {
    trackSpy.mockReset();
    window.history.replaceState(null, "", "/onboard?returnTo=%2Fprofile&signup=Raena");
    render(<Onboard />);
    expect(trackSpy).not.toHaveBeenCalled();
    window.history.replaceState(null, "", "/");
  });

  it("a reload brings the draft back into the form", async () => {
    render(<Onboard />);
    expect(await screen.findByLabelText("Year")).toHaveProperty("value", "1990");
    expect((screen.getByLabelText("Month") as HTMLInputElement).value).toBe("6");
    expect((screen.getByLabelText("Day") as HTMLInputElement).value).toBe("15");
    expect((screen.getByRole("checkbox", { name: /Fact of the Day/ }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: /Product news/ }) as HTMLInputElement).checked).toBe(true);
  });

  // Issue #1535: one box per mailing list, named as Profile names them, each
  // starting where the server says and answered on its own.
  it("shows one box per list in the server's order, each answered on its own and posted with the wording shown", async () => {
    const posts: unknown[] = [];
    const drafts: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("api/auth/onboarding")) {
        return new Response(JSON.stringify({
          completed: false, emailVerified: true, marketingDefault: true,
          lists: [{ topic: "fact_of_the_day", checked: true }, { topic: "product_news", checked: false }], listWordingVersion: "lists-test",
          accountPronouns: null, displayName: "Raena", providerFirstName: null,
          draft: { pronouns: "they/them", dobYear: "1990", dobMonth: "6", dobDay: "15", listChoices: { product_news: false } },
        }), { status: 200 });
      }
      if (url.endsWith("onboarding/draft")) { drafts.push(JSON.parse(String(init!.body))); return new Response("{}", { status: 200 }); }
      if (url.endsWith("api/users/me/onboarding")) { posts.push(JSON.parse(String(init!.body))); return new Response(JSON.stringify({ completed: true }), { status: 200 }); }
      return new Response("{}", { status: 200 });
    }));
    render(<Onboard />);
    await screen.findByLabelText("Year");
    const boxes = screen.getAllByRole("checkbox").filter((b) => /Fact of the Day|Product news/.test(b.closest("label")?.textContent ?? ""));
    expect(boxes.map((b) => b.closest("label")?.textContent)).toEqual([
      "Fact of the DayOne fact a day, made about you. Daily.",
      "Product newsWhat's new on Overhype.me. Occasional — none yet.",
    ]);
    expect(boxes.map((b) => (b as HTMLInputElement).checked)).toEqual([true, false]);
    fireEvent.click(screen.getByRole("checkbox", { name: /Fact of the Day/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Product news/ }));
    await waitFor(() => expect(drafts.length).toBeGreaterThan(0), { timeout: 2000 });
    expect((drafts.at(-1) as { listChoices: unknown }).listChoices).toEqual({ fact_of_the_day: false, product_news: true });
    fireEvent.click(screen.getByTestId("turnstile-pass"));
    fireEvent.click(screen.getByTestId("onboard-legal-agree"));
    fireEvent.click(screen.getByRole("button", { name: "Finish set-up" }));
    await waitFor(() => expect(posts.length).toBe(1));
    expect(posts[0]).toMatchObject({ listChoices: { fact_of_the_day: false, product_news: true }, listWordingVersion: "lists-test" });
    expect(posts[0]).not.toHaveProperty("marketingOptIn");
  });

  // PR #1543 round 1: a typed handle is saved with the draft and comes back as
  // the member's own after a reload; an untouched suggestion is never saved.
  it("a typed handle is saved with the draft and comes back as theirs; a suggestion never is", async () => {
    const drafts: unknown[] = [];
    const posts: unknown[] = [];
    let draftHandle: string | undefined = "my.handle";
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("api/auth/onboarding")) {
        return new Response(JSON.stringify({
          completed: false, emailVerified: true, marketingDefault: true, lists: [{ topic: "fact_of_the_day", checked: true }, { topic: "product_news", checked: true }], listWordingVersion: "v",
          accountPronouns: null, displayName: "Raena", providerFirstName: null,
          draft: { pronouns: "they/them", dobYear: "1990", dobMonth: "6", dobDay: "15", ...(draftHandle ? { handle: draftHandle } : {}) },
        }), { status: 200 });
      }
      if (url.includes("/api/handles/check")) return new Response(JSON.stringify({ available: true, handle: "x" }), { status: 200 });
      if (url.includes("/api/handles/suggest")) return new Response(JSON.stringify({ handle: "raena" }), { status: 200 });
      if (url.endsWith("onboarding/draft")) { drafts.push(JSON.parse(String(init!.body))); return new Response("{}", { status: 200 }); }
      if (url.endsWith("api/users/me/onboarding")) { posts.push(JSON.parse(String(init!.body))); return new Response(JSON.stringify({ completed: true }), { status: 200 }); }
      return new Response("{}", { status: 200 });
    }));
    const first = render(<Onboard />);
    const input = await screen.findByTestId("onboard-handle-field-input");
    expect((input as HTMLInputElement).value).toBe("my.handle");
    await waitFor(() => expect(screen.getByTestId("onboard-handle-field-status").dataset.state).toBe("available"));
    fireEvent.click(screen.getByTestId("turnstile-pass"));
    fireEvent.click(screen.getByTestId("onboard-legal-agree"));
    fireEvent.click(screen.getByRole("button", { name: "Finish set-up" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect((posts[0] as { handle?: string }).handle).toBe("my.handle");
    first.unmount();

    // With no handle in the draft, the suggestion fills the field, and no draft save carries it.
    draftHandle = undefined;
    render(<Onboard />);
    await waitFor(() => expect((screen.getByTestId("onboard-handle-field-input") as HTMLInputElement).value).toBe("raena"));
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "16" } });
    await waitFor(() => expect(drafts.length).toBeGreaterThan(0), { timeout: 3000 });
    expect(drafts.every((d) => !("handle" in (d as object)))).toBe(true);
    fireEvent.change(screen.getByTestId("onboard-handle-field-input"), { target: { value: "typed.one" } });
    await waitFor(() => expect(drafts.some((d) => (d as { handle?: string }).handle === "typed.one")).toBe(true), { timeout: 3000 });
  });

  // Names-and-fonts plan: a Google or Apple name the rule can't hold is not
  // stored, so the name field asks for it in English letters.
  it("asks for the name in English letters", async () => {
    render(<Onboard />);
    expect((await screen.findByTestId("onboard-name-guidance")).textContent).toMatch(/Write your name in English letters/);
  });

  // Launch Phase 14, increment 4 (Q3): the question is neutral — no age is
  // stated before it is answered, and a young date says nothing until submitted.
  it("states no age, and a young date shows nothing and blocks nothing before it is submitted", async () => {
    const { container } = render(<Onboard />);
    const year = await screen.findByLabelText("Year");
    // Each piece of text by itself: `textContent` runs them together ("Date of birth18 and up"), where a whole word is never found.
    const said: string[] = [];
    const texts = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) said.push(texts.currentNode.textContent ?? "");
    expect(said.join(" | ")).not.toMatch(/\b(13|18)\b|adult|over\b/i);
    fireEvent.change(year, { target: { value: String(new Date().getUTCFullYear() - 15) } });
    fireEvent.click(screen.getByTestId("turnstile-pass"));
    fireEvent.click(screen.getByTestId("onboard-legal-agree"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect((screen.getByRole("button", { name: "Finish set-up" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("Finish needs the Terms tick", async () => {
    render(<Onboard />);
    await screen.findByLabelText("Year");
    fireEvent.click(screen.getByTestId("turnstile-pass"));
    expect((screen.getByRole("button", { name: "Finish set-up" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId("onboard-legal-agree"));
    expect((screen.getByRole("button", { name: "Finish set-up" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("Finish posts every field with the challenge token and the legal versions shown", async () => {
    render(<Onboard />);
    await screen.findByLabelText("Year");
    fireEvent.click(screen.getByTestId("turnstile-pass"));
    fireEvent.click(screen.getByTestId("onboard-legal-agree"));
    fireEvent.click(screen.getByRole("button", { name: "Finish set-up" }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("api/users/me/onboarding") && c.init?.method === "POST")).toBe(true));
    const post = calls.find((c) => c.url.endsWith("api/users/me/onboarding") && c.init?.method === "POST")!;
    expect(JSON.parse(String(post.init!.body))).toEqual({
      displayName: "Raena", pronouns: "they/them", dobYear: "1990", dobMonth: "6", dobDay: "15", listChoices: { fact_of_the_day: true, product_news: true }, listWordingVersion: "v", captchaToken: "tok-1",
      legalAcceptance: { terms: LEGAL_VERSIONS.terms, privacy: LEGAL_VERSIONS.privacy },
    });
  });

  it("a submitted under-age answer marks this browser and goes to the adults-only screen", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith("api/auth/onboarding")) {
        return new Response(JSON.stringify({
          completed: false, emailVerified: true, marketingDefault: false, lists: [{ topic: "fact_of_the_day", checked: false }, { topic: "product_news", checked: false }], listWordingVersion: "v",
          accountPronouns: null, displayName: "Alex", providerFirstName: null,
          draft: { pronouns: "they/them", dobYear: "2012", dobMonth: "6", dobDay: "15" },
        }), { status: 200 });
      }
      if (url.endsWith("api/users/me/onboarding") && init?.method === "POST") {
        return new Response(JSON.stringify({ error: "Overhype.me is for adults.", code: "UNDER_AGE" }), { status: 422 });
      }
      return new Response(JSON.stringify({ saved: true }), { status: 200 });
    }));
    render(<Onboard />);
    await screen.findByLabelText("Year");
    fireEvent.click(screen.getByTestId("turnstile-pass"));
    fireEvent.click(screen.getByTestId("onboard-legal-agree"));
    fireEvent.click(screen.getByRole("button", { name: "Finish set-up" }));
    await waitFor(() => expect(setLocation).toHaveBeenCalledWith("/account/adults-only"));
    expect(window.localStorage.getItem("overhype.ageRefused")).toBe("1");
    window.localStorage.removeItem("overhype.ageRefused");
  });

  it("a browser marked by an earlier under-age answer is sent to the adults-only screen without being asked", async () => {
    window.localStorage.setItem("overhype.ageRefused", "1");
    render(<Onboard />);
    await waitFor(() => expect(setLocation).toHaveBeenCalledWith("/account/adults-only"));
    window.localStorage.removeItem("overhype.ageRefused");
  });

  it("an account support corrected finishes set-up in a marked browser, shown its corrected date; the mark stays", async () => {
    window.localStorage.setItem("overhype.ageRefused", "1");
    authUser = { eligibility: "unonboarded", is18Plus: true };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      completed: false, emailVerified: true, marketingDefault: false, lists: [{ topic: "fact_of_the_day", checked: false }, { topic: "product_news", checked: false }], listWordingVersion: "v",
      accountPronouns: null, displayName: null, providerFirstName: null, draft: null, dateOfBirth: "1990-06-15",
    }), { status: 200 })));
    render(<Onboard />);
    expect((await screen.findByTestId("onboard-dob-corrected")).textContent).toMatch(/6\/15\/1990.*corrected by support/);
    expect(setLocation).not.toHaveBeenCalledWith("/account/adults-only");
    expect(window.localStorage.getItem("overhype.ageRefused")).toBe("1");
    authUser = null;
    window.localStorage.removeItem("overhype.ageRefused");
  });

  it("a corrected account that finishes set-up in a marked browser reaches the photo step and its destination, and the mark stays", async () => {
    window.localStorage.setItem("overhype.ageRefused", "1");
    authUser = { eligibility: "unonboarded", is18Plus: true };
    afterRefresh = { eligibility: "eligible", is18Plus: true };
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("api/auth/onboarding")) {
        return new Response(JSON.stringify({
          completed: false, emailVerified: true, marketingDefault: false, lists: [{ topic: "fact_of_the_day", checked: false }, { topic: "product_news", checked: false }], listWordingVersion: "v",
          accountPronouns: "they/them", displayName: "Alex", providerFirstName: null, draft: null, dateOfBirth: "1990-06-15",
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ saved: true, completed: true }), { status: 200 });
    }));
    window.history.replaceState(null, "", "/onboard?returnTo=%2Ffacts%2F7%2Foverhype");
    render(<Onboard />);
    await screen.findByTestId("onboard-dob-corrected");
    fireEvent.click(screen.getByTestId("turnstile-pass"));
    fireEvent.click(screen.getByTestId("onboard-legal-agree"));
    fireEvent.click(screen.getByRole("button", { name: "Finish set-up" }));
    await screen.findByText("Add a real photo of you");
    fireEvent.click(screen.getByRole("button", { name: "Skip for now" }));
    expect(setLocation, "the page the sign-up came from").toHaveBeenLastCalledWith("/facts/7/overhype");
    window.history.replaceState(null, "", "/");
    expect(setLocation).not.toHaveBeenCalledWith("/account/adults-only");
    expect(window.localStorage.getItem("overhype.ageRefused")).toBe("1");
    authUser = null;
    afterRefresh = null;
    window.localStorage.removeItem("overhype.ageRefused");
  });

  it("a finished adult opening set-up in a marked browser is sent on, not to the adults-only screen", async () => {
    window.localStorage.setItem("overhype.ageRefused", "1");
    authUser = { eligibility: "eligible", is18Plus: true };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ completed: true, emailVerified: true }), { status: 200 })));
    render(<Onboard />);
    await waitFor(() => expect(setLocation).toHaveBeenCalledWith("/"));
    expect(setLocation).not.toHaveBeenCalledWith("/account/adults-only");
    authUser = null;
    window.localStorage.removeItem("overhype.ageRefused");
  });

  it("in a marked browser, no account, an unverified one and an under-age one are sent to the adults-only screen", async () => {
    window.localStorage.setItem("overhype.ageRefused", "1");
    for (const u of [null, { eligibility: "unverified", is18Plus: null }, { eligibility: "underage", is18Plus: false }, { eligibility: "underage", is18Plus: true }]) {
      setLocation.mockReset();
      authUser = u;
      const { unmount } = render(<Onboard />);
      await waitFor(() => expect(setLocation).toHaveBeenCalledWith("/account/adults-only"));
      unmount();
    }
    authUser = null;
    window.localStorage.removeItem("overhype.ageRefused");
  });

  it("after that, a fresh sign-up in the same browser is still sent to the adults-only screen", async () => {
    window.localStorage.setItem("overhype.ageRefused", "1");
    authUser = { eligibility: "unonboarded", is18Plus: false };
    render(<Onboard />);
    await waitFor(() => expect(setLocation).toHaveBeenCalledWith("/account/adults-only"));
    authUser = null;
    window.localStorage.removeItem("overhype.ageRefused");
  });

  it("starts the name from the browser, not the provider's first name, and requires one", async () => {
    render(<Onboard />);
    const name = (await screen.findByRole("textbox", { name: "Your name" })) as HTMLInputElement;
    expect(name.value).toBe("Raena");
    fireEvent.click(screen.getByTestId("turnstile-pass"));
    fireEvent.change(name, { target: { value: "" } });
    expect((screen.getByRole("button", { name: "Finish set-up" }) as HTMLButtonElement).disabled).toBe(true);
  });

  // Launch Phase 16, increment 3 (PR #1059 round 2): set-up confirmed by the
  // server is a name saved for rendering, counted once per browser by the
  // analytics module (which skips it when the sheet or tag already counted).
  it("counts personalise once the server confirms set-up", async () => {
    personaliseSpy.mockReset();
    render(<Onboard />);
    await screen.findByLabelText("Year");
    expect(personaliseSpy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("turnstile-pass"));
    fireEvent.click(screen.getByTestId("onboard-legal-agree"));
    fireEvent.click(screen.getByRole("button", { name: "Finish set-up" }));
    await waitFor(() => expect(personaliseSpy).toHaveBeenCalledTimes(1));
  });

  it("a refused set-up counts nothing", async () => {
    personaliseSpy.mockReset();
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith("api/auth/onboarding")) {
        return new Response(JSON.stringify({
          completed: false, emailVerified: true, marketingDefault: true, lists: [{ topic: "fact_of_the_day", checked: true }, { topic: "product_news", checked: true }], listWordingVersion: "v",
          accountPronouns: null, displayName: null, providerFirstName: null,
          draft: { pronouns: "they/them", dobYear: "1990", dobMonth: "6", dobDay: "15" },
        }), { status: 200 });
      }
      if (url.endsWith("api/users/me/onboarding") && init?.method === "POST") {
        return new Response(JSON.stringify({ error: "The challenge didn't pass. Try it again.", code: "CAPTCHA_FAILED" }), { status: 400 });
      }
      return new Response(JSON.stringify({ saved: true }), { status: 200 });
    }));
    render(<Onboard />);
    await screen.findByLabelText("Year");
    fireEvent.click(screen.getByTestId("turnstile-pass"));
    fireEvent.click(screen.getByTestId("onboard-legal-agree"));
    fireEvent.click(screen.getByRole("button", { name: "Finish set-up" }));
    await screen.findByText("The check that you're a person didn't pass. Try it again.");
    expect(personaliseSpy).not.toHaveBeenCalled();
  });

  it("re-reads the account and leaves the browser copy to the account mirror", async () => {
    render(<Onboard />);
    await screen.findByLabelText("Year");
    fireEvent.click(screen.getByTestId("turnstile-pass"));
    fireEvent.click(screen.getByTestId("onboard-legal-agree"));
    fireEvent.click(screen.getByRole("button", { name: "Finish set-up" }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("api/users/me/onboarding") && c.init?.method === "POST")).toBe(true));
    await new Promise((r) => setTimeout(r, 20));
    // AccountIdentityMirror is the one writer (identity-flow Phase 2).
    expect(syncFromProfile).not.toHaveBeenCalled();
  });
});
