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

/** ready: when Close can be pressed; works: whether that closes it; ends: when, if ever, it ends by itself, after the press for `afterPress`; twice: two Close buttons; frame: how long each frame takes to draw; next: another celebration follows one that ended by itself, and its Close works, or cannot be pressed; swap: it gives way to that one, or is joined by it, as the helper looks, after three seconds, at what is up; named: what gives the celebration its name, when it is not the label the product gives it. */
interface StandIn { ready?: number; works?: boolean; ends?: number; afterPress?: boolean; twice?: boolean; frame?: number; next?: "works" | "stuck"; swap?: boolean | "beside"; named?: "spaced" | "heading" | "title" }

/** The helper, called on a stand-in as Playwright calls it: directly, because a failure inside Playwright's own call ends the test. */
async function reach(page: Page, o: StandIn): Promise<void> {
  let close!: (dialog: Locator) => Promise<unknown>;
  page.addLocatorHandler = async (_what, handler) => { close = handler; };
  await closeCelebrations(page);
  await page.route("http://celebration.test/", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><title>Stand-in</title>" }));
  await page.goto("http://celebration.test/");
  await page.evaluate(({ ready = 0, works = false, ends, afterPress = false, twice = false, frame = 0, next, swap = false, named }) => {
    // As the real one does (stage.ts): Close takes it away during the press, and by itself it fades, out of reach, for 320 ms.
    const up = document.createElement("dialog");
    up.setAttribute("role", "dialog");
    if (named === "heading") {
      up.setAttribute("aria-labelledby", "its-name");
      Object.assign(up.appendChild(document.createElement("h2")), { id: "its-name", textContent: "Purchase complete" });
    } else if (named === "title") up.title = "Purchase complete";
    else up.setAttribute("aria-label", named === "spaced" ? " Purchase  complete " : "Purchase complete");
    const follow = () => {
      const another = up.cloneNode() as HTMLDialogElement, button = another.appendChild(document.createElement("button"));
      for (const not of ["open", "data-closing", "aria-labelledby", "title"]) another.removeAttribute(not);
      another.setAttribute("aria-label", "Purchase complete");
      button.textContent = "Close";
      button.disabled = next === "stuck";
      button.addEventListener("click", () => another.remove());
      document.body.append(another);
      another.style.pointerEvents = "";
      another.showModal();
    };
    const end = () => { up.style.pointerEvents = "none"; setTimeout(() => { up.remove(); if (next) follow(); }, 320); };
    for (let i = 0; i < (twice ? 2 : 1); i++) {
      const button = up.appendChild(document.createElement("button"));
      button.textContent = "Close";
      button.disabled = ready > 0;
      setTimeout(() => { button.disabled = false; }, ready);
      button.addEventListener("click", () => { if (works) up.remove(); if (afterPress) end(); });
    }
    document.body.append(up);
    up.showModal();
    // Playwright's own waiting looks from a world of its own, so only the helper's look is seen here.
    if (swap) setTimeout(() => {
      document.querySelectorAll = ((what: string) => {
        if (swap === "beside" && document.querySelector("[title]") === up && !up.nextSibling) follow();
        else if (up.isConnected && swap !== "beside") queueMicrotask(() => { up.remove(); follow(); });
        return Document.prototype.querySelectorAll.call(document, what);
      }) as typeof document.querySelectorAll;
    }, 2_000);
    if (ends !== undefined) setTimeout(end, ends);
    const draw = () => { for (const from = performance.now(); performance.now() - from < frame;); if (up.isConnected) requestAnimationFrame(draw); };
    if (frame) requestAnimationFrame(draw);
  }, o);
  await close(celebration(page));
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

test("one that takes the place of a celebration that ended by itself is closed too", async ({ page }) => {
  await reach(page, { ready: NEVER, ends: 1_500, next: "works" });
  await expect(celebration(page)).toHaveCount(0);
});

for (const [broken, o, why] of [
  ["does nothing, though the celebration starts to end by itself at that moment", { afterPress: true }, /was pressed and did not close it/],
  ["cannot be pressed, though the celebration ends by itself later and one that can be closed follows", { ready: NEVER, ends: 5_000, next: "works" }, /Timeout/],
  ["cannot be pressed on the one that takes the first one's place", { ready: NEVER, ends: 1_500, next: "stuck" }, /Timeout/],
  ["cannot be pressed, though another takes the celebration's place just as it is looked at", { ready: NEVER, next: "works", swap: true }, /Timeout/],
  ["cannot be pressed, on a celebration whose label has other spaces in it,", { ready: NEVER, ends: 5_000, named: "spaced" }, /Timeout/],
  ["cannot be pressed, on a celebration named by its heading, though another takes its place as it is looked at,", { ready: NEVER, next: "works", swap: true, named: "heading" }, /Timeout/],
  ["cannot be pressed, on a celebration named in a way the helper does not know, though another takes its place as it is looked at,", { ready: NEVER, next: "works", swap: true, named: "title" }, /does not recognise|Timeout/],
  ["cannot be pressed, on a celebration named in a way the helper does not know, though another opens beside it,", { ready: NEVER, next: "works", swap: "beside", named: "title" }, /strict mode violation|does not recognise|Timeout/],
  ["is there twice, though the celebration ends by itself soon", { twice: true, works: true, ends: 1_000 }, /strict mode violation/],
] as const) {
  test(`a Close that ${broken} is a failure`, async ({ page }) => {
    await expect(reach(page, o)).rejects.toThrow(why);
  });
}
