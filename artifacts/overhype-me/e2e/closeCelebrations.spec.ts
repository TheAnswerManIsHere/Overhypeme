/**
 * The purchase suites' own helper that closes a celebration in the way of a
 * test's next step (`closeCelebrations`, Issue #2259), against a stand-in
 * celebration whose Close is slow, dead or out of reach. It must wait as long as
 * for any other press, and never take a celebration that ended by itself for one
 * that Close closed: either mistake shows in the suites only as a red run that
 * means nothing, or a green one that hides a broken Close.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { celebration, closeCelebrations } from "./acceptance/purchaseKit";

/** ready: when Close can be pressed; works: whether that closes it; ends: when, if ever, it ends by itself, after the press for `afterPress`; twice: two Close buttons; frame: how long each frame takes to draw; next: another celebration follows one that ended by itself, and its Close works, or cannot be pressed, or cannot and it ends by itself at 1.5 s; after: how long after; swap: it gives way to that one, or is joined by it, just after the helper reads which is up, or, as soon as the helper has first asked the page anything after three seconds, is gone, or is hidden from screen readers and still on the screen, or is gone and shows another that was hidden from them all along; named: its name is a heading with a mark in it that is not read out, and not the product's label; other: another dialog, open beside it, closes itself by a click of its own, this long after; left: the page is left just as the helper first asks it anything after three seconds. */
interface StandIn { ready?: number; works?: boolean; ends?: number; afterPress?: boolean; twice?: boolean; frame?: number; next?: "works" | "stuck" | "brief"; after?: number; swap?: boolean | "beside" | "gone" | "hidden" | "beneath"; named?: true; other?: number; left?: boolean }

/** The helper, called on a stand-in as Playwright calls it: directly, because a failure inside Playwright's own call ends the test. */
async function reach(page: Page, o: StandIn): Promise<void> {
  let close!: (dialog: Locator) => Promise<unknown>;
  page.addLocatorHandler = async (_what, handler) => { close = handler; };
  await closeCelebrations(page);
  await page.route("http://celebration.test/", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><title>Stand-in</title>" }));
  await page.goto("http://celebration.test/");
  await page.evaluate(({ ready = 0, works = false, ends, afterPress = false, twice = false, frame = 0, next, after = 0, swap = false, named, other }) => {
    // As the real one does (stage.ts): Close takes it away during the press, and by itself it fades, out of reach, for 320 ms.
    const up = document.createElement("dialog");
    up.setAttribute("role", "dialog");
    if (named) {
      up.setAttribute("aria-labelledby", "its-name");
      Object.assign(up.appendChild(document.createElement("h2")), { id: "its-name", innerHTML: 'Purchase <span aria-hidden="true">★</span> complete' });
    } else up.setAttribute("aria-label", "Purchase complete");
    const follow = () => {
      const another = up.cloneNode() as HTMLDialogElement, button = another.appendChild(document.createElement("button"));
      for (const not of ["open", "data-dialog-number", "aria-labelledby"]) another.removeAttribute(not);
      another.setAttribute("aria-label", "Purchase complete");
      button.textContent = "Close";
      button.disabled = next !== "works";
      if (next === "brief") setTimeout(() => another.remove(), 1_500);
      button.addEventListener("click", () => another.remove());
      document.body.append(another);
      another.style.pointerEvents = "";
      another.showModal();
    };
    const end = () => { up.style.pointerEvents = "none"; setTimeout(() => { up.remove(); if (next) setTimeout(follow, after); }, 320); };
    for (let i = 0; i < (twice ? 2 : 1); i++) {
      const button = up.appendChild(document.createElement("button"));
      button.textContent = "Close";
      button.disabled = ready > 0;
      setTimeout(() => { button.disabled = false; }, ready);
      button.addEventListener("click", () => { if (works) up.remove(); if (afterPress) end(); });
    }
    document.body.append(up);
    up.showModal();
    if (swap === "gone") Object.assign(window, { __asked: () => up.remove() });
    else if (swap === "beneath") {
      follow();
      const beneath = up.nextElementSibling!;
      beneath.setAttribute("aria-hidden", "true");
      Object.assign(window, { __asked: () => { up.remove(); beneath.removeAttribute("aria-hidden"); } });
    } else if (swap === "hidden") Object.assign(window, { __asked: () => up.setAttribute("aria-hidden", "true") });
    else if (swap) Object.assign(window, { __looked: () => { if (!up.isConnected || up.nextSibling) return; if (swap !== "beside") up.remove(); follow(); } });
    if (other) {
      const beside = document.body.appendChild(document.createElement("div")), button = beside.appendChild(document.createElement("button"));
      beside.setAttribute("role", "dialog");
      beside.setAttribute("aria-label", "Another");
      button.addEventListener("click", () => beside.remove());
      setTimeout(() => button.click(), other);
    }
    if (ends !== undefined) setTimeout(end, ends);
    const draw = () => { for (const from = performance.now(); performance.now() - from < frame;); if (up.isConnected) requestAnimationFrame(draw); };
    if (frame) requestAnimationFrame(draw);
  }, o);
  // Two moments nothing in the page can tell: just after the helper reads which is up, and after it first asks the page anything past three seconds.
  const dialog = celebration(page), read = dialog.getAttribute.bind(dialog), ask = page.evaluate.bind(page) as (...what: unknown[]) => Promise<unknown>;
  const tell = (when: "__asked" | "__looked") => ask((when: string) => (window as unknown as Record<string, (() => void) | undefined>)[when]?.(), when);
  dialog.getAttribute = async (...what) => { const it = await read(...what); await tell("__looked"); return it; };
  const from = Date.now();
  let leave = !!o.left;
  page.evaluate = (async (...what: unknown[]) => {
    const late = Date.now() - from > 2_900;
    if (late && leave) { leave = false; await page.reload(); throw new Error("page.evaluate: Execution context was destroyed, most likely because of a navigation"); }
    const it = await ask(...what);
    if (late) await tell("__asked");
    return it;
  }) as typeof page.evaluate;
  await close(dialog);
}

const NEVER = 60_000;

test("a Close that takes over three seconds to be ready is pressed, as any other press would be", async ({ page }) => {
  await reach(page, { ready: 4_000, works: true });
  await expect(celebration(page)).toHaveCount(0);
});

test("a slow machine's press is not started again part way, so it lands before the celebration ends by itself", async ({ page }) => {
  await reach(page, { works: true, frame: 350, ends: 6_000 });
});

test("a celebration that ends by itself as Close is reached for is let go", async ({ page }) => {
  await reach(page, { ready: NEVER, ends: 1_500 });
  await expect(celebration(page)).toHaveCount(0);
});

test("and so it is when another dialog closes itself while the helper looks", async ({ page }) => {
  await reach(page, { ready: NEVER, ends: 1_500, other: 3_500 });
  await expect(celebration(page)).toHaveCount(0);
});

test("a page left while the helper looks takes its celebration with it", async ({ page }) => {
  await reach(page, { ready: NEVER, left: true });
  await expect(celebration(page)).toHaveCount(0);
});

test("one that takes the place of a celebration that ended by itself is closed too", async ({ page }) => {
  await reach(page, { ready: NEVER, ends: 1_500, next: "works" });
  await expect(celebration(page)).toHaveCount(0);
});

test("one that comes up just after three seconds has a turn of its own, and may end by itself in it", async ({ page }) => {
  await reach(page, { ready: NEVER, ends: 1_500, next: "brief", after: 1_700 });
  await expect(celebration(page)).toHaveCount(0);
});

for (const [broken, o, why] of [
  ["does nothing, though the celebration starts to end by itself at that moment", { afterPress: true }, /was pressed and did not close it/],
  ["cannot be pressed, though the celebration ends by itself later and one that can be closed follows", { ready: NEVER, ends: 5_000, next: "works" }, /Timeout/],
  ["cannot be pressed, though another dialog closes itself meanwhile,", { ready: NEVER, ends: 5_000, other: 500 }, /Timeout/],
  ["cannot be pressed on the one that takes the first one's place", { ready: NEVER, ends: 1_500, next: "stuck" }, /Timeout/],
  ["cannot be pressed on one that comes up just after three seconds", { ready: NEVER, ends: 1_500, next: "stuck", after: 1_700 }, /Timeout/],
  ["cannot be pressed, though the celebration goes between one question to the page after three seconds and the next,", { ready: NEVER, swap: "gone" }, /never seen to work|Timeout/],
  ["cannot be pressed, though a window beneath hides the celebration from screen readers between the two,", { ready: NEVER, swap: "hidden" }, /never seen to work|Timeout/],
  ["cannot be pressed, though the celebration goes between the two and shows another that was beneath it all along,", { ready: NEVER, next: "works", swap: "beneath" }, /never seen to work|Timeout/],
  ["cannot be pressed, though another takes the celebration's place just after it is looked at,", { ready: NEVER, next: "works", swap: true }, /never seen to work|Timeout/],
  ["cannot be pressed, though another opens beside it just after it is looked at,", { ready: NEVER, next: "works", swap: "beside" }, /Timeout/],
  ["cannot be pressed, though another takes the celebration's place just after it is looked at, and its name is not written as Playwright reads it,", { ready: NEVER, next: "works", swap: true, named: true }, /never seen to work|Timeout/],
  ["is there twice, though the celebration ends by itself soon", { twice: true, works: true, ends: 1_000 }, /strict mode violation/],
] as const) {
  test(`a Close that ${broken} is a failure`, async ({ page }) => {
    await expect(reach(page, o)).rejects.toThrow(why);
  });
}
