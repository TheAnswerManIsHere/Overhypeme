/** Focus kept when its control is disabled (Issue #1596, increment 2): lib/focusKeeper.ts. jsdom does not drop focus from a disabled control itself, so each test blurs it as the browser does. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installFocusKeeper } from "./focusKeeper";

const tick = () => new Promise((r) => setTimeout(r, 0));
let uninstall: () => void;

beforeEach(() => {
  document.body.innerHTML = `
    <main id="main-content">
      <section data-testid="card"><input data-testid="field" /><button data-testid="save">Save</button></section>
      <button data-testid="elsewhere">Elsewhere</button>
    </main>`;
  uninstall = installFocusKeeper(document);
});
afterEach(() => { uninstall(); document.body.innerHTML = ""; });

const $ = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;

/** What a browser does when the focused button is disabled: it loses focus to the body. */
async function disableFocused(id: string) {
  const el = $(id) as HTMLButtonElement;
  el.focus();
  // jsdom will not blur a disabled element, so the blur comes first; the keeper looks after the event.
  el.blur();
  el.disabled = true;
  await tick();
}

describe("a control disabled while it has focus", () => {
  it("keeps the reader in its section, then gives focus back when it is enabled again", async () => {
    await disableFocused("save");
    expect(document.activeElement).toBe($("card"));
    ($("save") as HTMLButtonElement).disabled = false;
    await tick();
    expect(document.activeElement).toBe($("save"));
  });

  it("stays out of the way once the reader has moved on", async () => {
    await disableFocused("save");
    $("elsewhere").focus();
    ($("save") as HTMLButtonElement).disabled = false;
    await tick();
    expect(document.activeElement).toBe($("elsewhere"));
  });

  it("does nothing when focus simply leaves an enabled control", async () => {
    $("field").focus();
    $("field").blur();
    await tick();
    expect(document.activeElement).toBe(document.body);
  });

  it("does nothing for a control removed from the page", async () => {
    const save = $("save") as HTMLButtonElement;
    save.focus();
    // jsdom sends no focusout for a removed element, so the browser's is sent by hand.
    save.disabled = true;
    save.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null }));
    save.remove();
    await tick();
    expect(document.activeElement).toBe(document.body);
  });
});

describe("a control disabled and enabled again before the keeper looks (Issue #1618)", () => {
  it("gets focus straight back", async () => {
    const save = $("save") as HTMLButtonElement;
    save.focus();
    save.blur();
    await tick();
    // jsdom will not blur a disabled element, so the browser's focusout is sent by hand, disabled.
    save.disabled = true;
    save.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null }));
    save.disabled = false;
    await tick();
    expect(document.activeElement).toBe(save);
  });

  it("is left alone when focus left it while it was enabled (a click elsewhere on the page)", async () => {
    const save = $("save");
    save.focus();
    save.blur();
    await tick();
    expect(document.activeElement).toBe(document.body);
  });
});
