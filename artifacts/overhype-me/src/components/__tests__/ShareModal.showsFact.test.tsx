/**
 * The fact share dialog shows the fact being shared (Issue #1526, plan
 * docs/plans/PLAN_SHARE_DIALOG_FACT.md). Invariants:
 * - both steps show the stored template rendered for the recipient, live on
 *   step 1, with a stand-in ("Your friend") before a name is typed;
 * - no template token survives anywhere in the dialog or the outgoing text;
 * - the outgoing text carries exactly the sentence the dialog shows;
 * - back keeps the inputs and the fact; reopening starts again from the stand-in;
 * - without a template the dialog shows no fact and sends its generic sentence.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

import { ShareModal } from "../ShareModal";
import { renderFact } from "@/lib/render-fact";

const TEMPLATE = "{NAME} can divide by zero, and {SUBJ} {does|do} it before {POSS} coffee.";

const fact = () => screen.getByTestId("share-modal-fact").textContent ?? "";
const quoted = (sentence: string) => `"${sentence}"`;
const typeName = (v: string) => fireEvent.change(screen.getByPlaceholderText(/e\.g\. David/), { target: { value: v } });
const next = async () => fireEvent.click(await screen.findByRole("button", { name: /next/i }));
const openedUrls = () => (window.open as unknown as ReturnType<typeof vi.fn>).mock.calls.map(([u]) => decodeURIComponent(String(u)));

function renderModal(props: Partial<React.ComponentProps<typeof ShareModal>> = {}) {
  return render(<ShareModal open onClose={() => {}} path="/facts/42" factId={42} factTemplate={TEMPLATE} {...props} />);
}

describe("ShareModal — shows the fact, rendered for the recipient", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    vi.stubGlobal("open", vi.fn());
  });

  it("previews the fact about a stand-in before a name is typed, with no token left", () => {
    renderModal();
    expect(fact()).toBe(quoted(renderFact(TEMPLATE, "your friend", "he/him", { nameIsFallback: true })));
    expect(fact()).toMatch(/^"Your friend can divide by zero/);
    expect(document.body.textContent).not.toMatch(/[{}]/);
  });

  it("follows the name and the pronouns live on the first step", () => {
    renderModal();
    typeName("Raena");
    expect(fact()).toBe(quoted("Raena can divide by zero, and she does it before her coffee."));

    fireEvent.click(screen.getByRole("button", { name: /^they\/them$/i }));
    expect(fact()).toBe(quoted(renderFact(TEMPLATE, "Raena", "they/them")));
    expect(fact()).toContain("they do it before their coffee");

    typeName("Sam");
    expect(fact()).toMatch(/^"Sam can divide by zero/);
  });

  it("renders a full custom pronoun set", () => {
    renderModal();
    typeName("Raena");
    fireEvent.click(screen.getByRole("button", { name: /custom/i }));
    const fields: [RegExp, string][] = [
      [/^xe, fae/, "xe"], [/^xem, faer/, "xem"], [/^xyr, faer/, "xyr"], [/^xyrs, faers/, "xyrs"], [/^xemself/, "xemself"],
    ];
    for (const [placeholder, value] of fields) {
      fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } });
    }
    expect(fact()).toContain("xe does it before xyr coffee");
    expect(document.body.textContent).not.toMatch(/[{}]/);
  });

  it("shows the same fact on the second step, and the outgoing text carries exactly it", async () => {
    renderModal();
    typeName("Raena");
    const onStepOne = fact();
    await next();
    expect(fact()).toBe(onStepOne);

    const sentence = onStepOne.slice(1, -1);
    for (const id of ["share-modal-twitter", "share-modal-whatsapp", "share-modal-telegram"]) {
      fireEvent.click(screen.getByTestId(id));
    }
    const urls = openedUrls();
    expect(urls).toHaveLength(3);
    for (const u of urls) {
      expect(u).toContain(`"${sentence}"`);
      expect(u).not.toMatch(/\{(NAME|SUBJ|POSS)|\{does\|do\}/);
      // The link itself is unchanged: the fact, personalised for the recipient.
      expect(u).toContain("/facts/42?displayName=Raena&pronouns=she%2Fher");
    }
  });

  it("keeps the inputs and the fact on going back, and starts again from the stand-in on reopening", async () => {
    const { rerender } = renderModal();
    typeName("Raena");
    await next();
    fireEvent.click(screen.getByText(/Change name \/ pronouns/));
    expect((screen.getByPlaceholderText(/e\.g\. David/) as HTMLInputElement).value).toBe("Raena");
    expect(fact()).toMatch(/^"Raena can divide/);

    rerender(<ShareModal open={false} onClose={() => {}} path="/facts/42" factId={42} factTemplate={TEMPLATE} />);
    rerender(<ShareModal open onClose={() => {}} path="/facts/42" factId={42} factTemplate={TEMPLATE} />);
    expect(fact()).toMatch(/^"Your friend can divide/);
  });

  it("shows no fact and sends the generic sentence when given no template", async () => {
    renderModal({ factTemplate: undefined });
    expect(screen.queryByTestId("share-modal-fact")).toBeNull();
    typeName("Raena");
    await next();
    expect(screen.queryByTestId("share-modal-fact")).toBeNull();
    fireEvent.click(screen.getByTestId("share-modal-whatsapp"));
    expect(openedUrls()[0]).toContain("Someone thinks Raena're legendary");
  });
});
