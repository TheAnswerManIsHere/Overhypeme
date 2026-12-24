/**
 * The submit page's answer to a fact like one already here (plan docs/plans/PLAN_FACT_LIFECYCLE_REBUILD.md, item 2 and
 * 1G; Issue #1018): a "duplicate" verdict warns, with a way back and Submit anyway; identical wording is refused, before
 * the click when the preview's exact check found it and after it when the server does; a retired fact's is refused as
 * retired, linking nothing. And the preview's house style (PLAN_FACT_HOUSE_STYLE.md, I3). These were browser tests
 * (`e2e/submitDuplicate.spec.ts`, `e2e/submitHouseStyle.spec.ts`) until Issue #1971. The page whole, in a browser, is
 * the locked `acceptance/submitPreviewWords.spec.ts`'s and the keyboard journey's in `a11yJourneys.spec.ts`.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import SubmitFact from "./SubmitFact";

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user: { id: "u1", captchaVerified: true }, isAuthenticated: true, isLoading: false, can: () => true }) }));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/ui/Turnstile", () => ({ Turnstile: ({ onVerify }: { onVerify: (t: string) => void }) => <button onClick={() => onVerify("tok")}>pass</button> }));

const TEMPLATE = "{NAME} out-stared a lighthouse.";
const MATCH = "Alex out-stared a lighthouse until it blinked.";
const duplicate = { outcome: "duplicate", isDuplicate: true, confidence: 82, matchingFactId: 4242, matchingFactText: TEMPLATE, matchingCanonicalText: MATCH, llmChecked: true };
const distinct = { outcome: "distinct", isDuplicate: false, confidence: 10, llmChecked: true };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const wording = () => screen.queryByPlaceholderText(/When David does pushups/) as HTMLTextAreaElement | null;
const submit = () => screen.getByTestId("submit-fact") as HTMLButtonElement;

/** Writes a fact and presses Preview; the preview's own check for a fact like it, a pause later, says `verdict`. */
async function preview(verdict: object, opts: { template?: string; refusal?: object } = {}): Promise<{ checked: string[] }> {
  const checked: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("tokenize-fact")) return json({ template: opts.template ?? TEMPLATE });
    if (url.includes("check-duplicate")) { checked.push((JSON.parse(String(init!.body)) as { text: string }).text); return json(verdict); }
    if (url.includes("submit-review")) return json(opts.refusal ?? {}, opts.refusal ? 409 : 200);
    return json({ hashtags: [] });
  }));
  render(<QueryClientProvider client={new QueryClient()}><SubmitFact /></QueryClientProvider>);
  await waitFor(() => expect(wording()).toBeTruthy());
  const pass = screen.queryByText("pass");
  if (pass) fireEvent.click(pass);
  fireEvent.change(wording()!, { target: { value: "Alex out-stared a lighthouse, and it looked away first." } });
  fireEvent.click(screen.getByRole("button", { name: /Preview/ }));
  await screen.findByTestId("submit-fact");
  return { checked };
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/submit");
  vi.stubGlobal("scrollTo", vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

it("a duplicate verdict shows the matching fact, a way back, and Submit anyway", async () => {
  const { checked } = await preview(duplicate);
  const warning = await screen.findByTestId("duplicate-warning", {}, { timeout: 4000 });
  expect(checked, "what is checked is the fact as it will be sent").toEqual([TEMPLATE]);
  expect(warning.textContent).toContain("Great legends think alike.");
  expect(within(warning).getByTestId("duplicate-match-text").textContent).toBe(`"${MATCH}"`);
  expect(within(warning).getByRole("link", { name: /See the original legend/ }).getAttribute("href")).toBe("/facts/4242");
  expect(submit().textContent).toMatch(/Submit anyway/);
  expect(submit().disabled).toBe(false);
  fireEvent.click(within(warning).getByTestId("duplicate-back-out"));
  await waitFor(() => expect(wording(), "backing out returns to the wording").toBeTruthy());
});

it("an exact match is refused before the click, with no Submit anyway", async () => {
  await preview({ ...duplicate, confidence: 100, llmChecked: false });
  expect((await screen.findByTestId("identical-refusal", {}, { timeout: 4000 })).textContent).toContain("Even legends can't happen twice.");
  expect(screen.queryByTestId("duplicate-warning")).toBeNull();
  expect(submit().disabled).toBe(true);
  expect(submit().textContent).not.toMatch(/Submit anyway/);
});

it.each([
  ["waiting for review", { matchingReviewId: 77 }, "already waiting in line for review"],
  ["retired", { matchingFactRetired: true }, "it's been retired"],
])("the server's refusal of wording already %s says so, shows it and links nothing", async (_, match, says) => {
  await preview(distinct, { refusal: { error: "Refused.", code: "IDENTICAL_FACT", matchingCanonicalText: MATCH, ...match } });
  await act(async () => { fireEvent.click(submit()); });
  const refusal = await screen.findByTestId("identical-refusal");
  expect(refusal.textContent).toContain(says);
  expect(refusal.textContent).not.toContain("already on Overhype.me");
  expect(within(refusal).getByTestId("duplicate-match-text").textContent).toBe(`"${MATCH}"`);
  expect(within(refusal).queryByRole("link")).toBeNull();
  expect(submit().disabled).toBe(true);
  expect(submit().textContent).not.toMatch(/Submit anyway/);
});

it("the preview is in the house style, after an Advanced edit too, and the editor keeps what was typed", async () => {
  await preview(distinct, { template: "{NAME} out-stared a lighthouse" });
  const examples = () => screen.getAllByTestId("submit-preview-example").map((e) => e.textContent ?? "");
  expect(examples()).toHaveLength(1);
  expect(examples()[0]).toContain("David Franklin out-stared a lighthouse.");
  expect(screen.getByTestId("submit-preview-intro").textContent).not.toMatch(/grammar|pronoun/i);

  fireEvent.click(screen.getByRole("button", { name: /Advanced — view & edit template/ }));
  const editor = screen.getAllByRole("textbox").find((el) => el.tagName === "TEXTAREA") as HTMLTextAreaElement;
  fireEvent.change(editor, { target: { value: "{SUBJ} out-ran a train," } });
  expect(editor.value, "the editor is not rewritten as it is typed").toBe("{SUBJ} out-ran a train,");
  await waitFor(() => expect(examples()).toHaveLength(3));
  for (const [i, words] of ["He out-ran a train.", "She out-ran a train.", "They out-ran a train."].entries()) expect(examples()[i]).toContain(words);
});
