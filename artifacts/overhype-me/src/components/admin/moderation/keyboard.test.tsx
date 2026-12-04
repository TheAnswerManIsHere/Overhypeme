/**
 * Keyboard review (launch Phase 13, increment 3; plan
 * docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md, *Testing Plan*, Keyboard):
 *  - keys never act while typing in a field, as part of a modifier chord, or
 *    as a held key's repeats;
 *  - a gag's or render's key acts only on the one last touched: never a
 *    disabled or absent button's sibling, another gag's, or anything once
 *    the touched button is gone; a key no gag owns presses its one button;
 *  - with two candidates and nothing touched, a key presses nothing;
 *  - the triage suggestion card shows each of its states, and a wording
 *    edit marks the suggestion as out of date.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { findShortcutButton, isTypingTarget, useShortcutKeys, REJECT_KEYS } from "./keyboard";
import { TriageSuggestionCard, type TriageSuggestionView } from "../TriageSuggestionCard";

afterEach(cleanup);

function Harness({ onKey }: { onKey: (k: string) => boolean }) {
  useShortcutKeys(onKey);
  return (
    <div>
      <input data-testid="field" />
      <textarea data-testid="note" />
      <select data-testid="pick"><option>x</option></select>
      <button data-testid="plain">plain</button>
    </div>
  );
}

describe("keys and fields", () => {
  it("never acts while typing in a field, or with a modifier held", () => {
    const onKey = vi.fn(() => true);
    render(<Harness onKey={onKey} />);
    for (const id of ["field", "note", "pick"]) fireEvent.keyDown(screen.getByTestId(id), { key: "a" });
    fireEvent.keyDown(screen.getByTestId("plain"), { key: "a", ctrlKey: true });
    fireEvent.keyDown(screen.getByTestId("plain"), { key: "a", metaKey: true });
    expect(onKey).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByTestId("plain"), { key: "a" });
    expect(onKey).toHaveBeenCalledWith("a", expect.anything());
  });

  it("ignores a held key's repeats", () => {
    const onKey = vi.fn(() => true);
    render(<Harness onKey={onKey} />);
    fireEvent.keyDown(screen.getByTestId("plain"), { key: "2" });
    fireEvent.keyDown(screen.getByTestId("plain"), { key: "2", repeat: true });
    fireEvent.keyDown(screen.getByTestId("plain"), { key: "2", repeat: true });
    expect(onKey).toHaveBeenCalledTimes(1);
  });

  it("reads a contenteditable as a field", () => {
    const el = document.createElement("div");
    el.setAttribute("contenteditable", "true");
    document.body.appendChild(el);
    expect(isTypingTarget({ target: el, ctrlKey: false, metaKey: false, altKey: false } as unknown as KeyboardEvent)).toBe(true);
    el.remove();
  });

  it("maps 1–4 to the reject reasons in order", () => {
    expect(REJECT_KEYS).toEqual({ "1": "duplicate", "2": "spam", "3": "offensive", "4": "lame" });
  });
});

describe("which button a key presses", () => {
  const GAG = `data-shortcut-scope="gag" data-shortcut-owns="s d e"`;
  const RENDER = `data-shortcut-scope="render" data-shortcut-owns="e"`;
  function mount(html: string) {
    const root = document.createElement("div");
    root.innerHTML = html;
    document.body.appendChild(root);
    return root;
  }
  function twoGags(disableSecond = false) {
    return mount(`
      <div ${GAG} id="g1"><p id="t1">gag 1</p><button data-shortcut="s" id="s1">Save</button></div>
      <div ${GAG} id="g2"><p id="t2">gag 2</p><button data-shortcut="s" id="s2" ${disableSecond ? "disabled" : ""}>Save</button></div>
      <button data-shortcut="a" id="accept">Accept</button>`);
  }

  it("presses the button in the gag last touched", () => {
    const root = twoGags();
    expect(findShortcutButton(root, "s", root.querySelector("#t2"))?.id).toBe("s2");
    expect(findShortcutButton(root, "s", root.querySelector("#t1"))?.id).toBe("s1");
    root.remove();
  });

  it("presses nothing when the touched gag shows several renders, until one is touched", () => {
    const root = mount(`
      <div ${GAG}><p id="title">gag 1</p>
        <div ${RENDER}><p id="male">male</p><button data-shortcut="e" id="em">Approve</button></div>
        <div ${RENDER}><p id="pet">pet</p><button data-shortcut="e" id="ep">Approve</button></div>
      </div>`);
    expect(findShortcutButton(root, "e", root.querySelector("#title"))).toBeNull();
    expect(findShortcutButton(root, "e", root.querySelector("#pet"))?.id).toBe("ep");
    root.remove();
  });

  it("never approves a sibling or another gag's render when the touched render has no Approve", () => {
    const root = mount(`
      <div ${GAG}><p>gag 1</p>
        <div ${RENDER}><p id="approved">male, already approved</p></div>
        <div ${RENDER}><p>female</p><button data-shortcut="e" id="ef">Approve</button></div>
      </div>
      <div ${GAG}><p>gag 2</p><div ${RENDER}><p>male</p><button data-shortcut="e" id="other">Approve</button></div></div>`);
    expect(findShortcutButton(root, "e", root.querySelector("#approved"))).toBeNull();
    root.remove();
  });

  it("presses nothing once the touched Approve button is gone, nor with nothing touched", () => {
    const root = mount(`
      <div ${GAG}><p>gag 1</p><div ${RENDER}><button data-shortcut="e" id="clicked">Approve</button></div></div>
      <div ${GAG}><p>gag 2</p><div ${RENDER}><button data-shortcut="e" id="other">Approve</button></div></div>`);
    const clicked = root.querySelector("#clicked")!;
    clicked.remove(); // approving unmounts the button
    expect(findShortcutButton(root, "e", clicked), "a removed button is not a place to start from").toBeNull();
    root.querySelector("#other")!.closest("[data-shortcut-scope=gag]")!.previousElementSibling!.remove();
    expect(findShortcutButton(root, "e", null), "one candidate left, but nothing touched").toBeNull();
    root.remove();
  });

  it("never presses a disabled button, nor another gag's in its place", () => {
    const root = twoGags(true);
    expect(findShortcutButton(root, "s", root.querySelector("#t2")), "the touched gag's Save is disabled: nothing").toBeNull();
    expect(findShortcutButton(root, "s", null), "nothing touched: a gag's key presses nothing").toBeNull();
    root.remove();
  });

  it("presses the one button for a key no gag owns, wherever David last clicked", () => {
    const root = twoGags();
    expect(findShortcutButton(root, "a", null)?.id).toBe("accept");
    expect(findShortcutButton(root, "a", root.querySelector("#t1"))?.id).toBe("accept");
    root.remove();
  });
});

describe("the triage suggestion card", () => {
  const view = (over: Partial<TriageSuggestionView>): TriageSuggestionView => ({ status: "ok", suggestion: "spam", reason: "An advert for a crypto coin.", model: "m", at: null, note: null, ...over });

  it("shows the suggestion with its reason and that David decides", () => {
    render(<TriageSuggestionCard view={view({})} />);
    const card = screen.getByTestId("triage-suggestion");
    expect(card.dataset.status).toBe("ok");
    expect(card.textContent).toContain("AI suggests: Reject: spam");
    expect(card.textContent).toContain("An advert for a crypto coin.");
    expect(card.textContent).toContain("You decide");
  });

  it("says why there is none", () => {
    render(<TriageSuggestionCard view={view({ status: "unavailable", suggestion: null, note: "Paid AI is paused." })} />);
    expect(screen.getByTestId("triage-suggestion").textContent).toContain("Suggestion unavailable: Paid AI is paused.");
    cleanup();
    render(<TriageSuggestionCard view={view({ status: "pending", suggestion: null })} />);
    expect(screen.getByTestId("triage-suggestion").dataset.status).toBe("pending");
    cleanup();
    render(<TriageSuggestionCard view={view({ status: "pending", suggestion: null, note: "Paid AI is paused; the suggestion waits for it." })} />);
    const waiting = screen.getByTestId("triage-suggestion");
    expect(waiting.dataset.status, "a paused suggestion is still watched").toBe("pending");
    expect(waiting.textContent).toContain("Suggestion unavailable: Paid AI is paused");
  });

  it("says plainly when it disagrees with the duplicate check, and nothing when it agrees (#1593)", () => {
    render(<TriageSuggestionCard view={view({ suggestion: "duplicate", reason: "It repeats an existing joke.", differsFromDuplicateCheck: "distinct" })} />);
    const card = screen.getByTestId("triage-suggestion");
    expect(card.dataset.disagrees).toBe("distinct");
    expect(screen.getByTestId("triage-suggestion-disagrees").textContent).toContain("disagrees with the duplicate check, which says it is not a duplicate");
    cleanup();
    render(<TriageSuggestionCard view={view({ suggestion: "accept", differsFromDuplicateCheck: "duplicate" })} />);
    expect(screen.getByTestId("triage-suggestion-disagrees").textContent).toContain("which says it is a duplicate");
    cleanup();
    render(<TriageSuggestionCard view={view({ differsFromDuplicateCheck: null })} />);
    expect(screen.queryByTestId("triage-suggestion-disagrees")).toBeNull();
  });

  it("marks a shown suggestion out of date while the wording is being edited", () => {
    render(<TriageSuggestionCard view={view({})} wordingDirty />);
    const card = screen.getByTestId("triage-suggestion");
    expect(card.dataset.status).toBe("stale");
    expect(card.textContent).not.toContain("Reject: spam");
  });
});
