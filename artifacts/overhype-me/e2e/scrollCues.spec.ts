/**
 * Everything that scrolls inside a page shows it (walk item W15, Issue #1566;
 * decisions.md 2026-12-23). Every surface in the accessibility inventory
 * (`a11y/inventory.ts`), admin included, is opened with its open states, and
 * every area a reader could scroll there is read at phone and at computer
 * width. A new page is checked by having its entry.
 */
import { expect, test, type Page } from "@playwright/test";
import { INVENTORY } from "./a11y/inventory";
import { openEntry, settle } from "./a11y/open";
import { scrollAreasWithoutCues } from "./helpers/scrollAreas";

const PHONE = { width: 390, height: 844 };
const COMPUTER = { width: 1280, height: 800 };

async function expectCuesAtBothWidths(page: Page, what: string): Promise<void> {
  for (const viewport of [PHONE, COMPUTER]) {
    await page.setViewportSize(viewport);
    await settle(page);
    expect.soft(await scrollAreasWithoutCues(page), `${what}, ${viewport.width} px wide`).toEqual([]);
  }
}

test.describe("everything that scrolls shows it", () => {
  test.describe.configure({ mode: "parallel" });
  test.use({ viewport: PHONE });

  for (const entry of INVENTORY) {
    test.describe(() => {
      if (entry.firstVisit) test.use({ storageState: { cookies: [], origins: [] } });
      test(`${entry.id}`, async ({ page }) => {
        await openEntry(page, entry);
        await expectCuesAtBothWidths(page, entry.url);
        for (const state of entry.states ?? []) {
          await page.setViewportSize(PHONE);
          await page.goto(entry.url);
          await entry.ready(page);
          await state.open(page);
          await expectCuesAtBothWidths(page, `${entry.url}, ${state.name}`);
        }
      });
    });
  }

  test("the check sees an area with no cue, a missing fade and an arrow to nowhere, and passes what does not scroll", async ({ page }) => {
    const area = (id: string, height: number, mask = "", cue = "") => `<div>
      <div data-testid="${id}" style="height:100px;width:200px;overflow-y:auto;${mask}"><div style="height:${height}px">words</div></div>
      ${cue ? `<span data-scroll-cue="${cue}">v</span>` : ""}</div>`;
    await page.setContent([
      area("bare", 400),
      area("arrow-only", 400, "", "bottom"),
      area("nowhere", 400, "mask-image:linear-gradient(#000,transparent)", "top"),
      area("fits", 50),
      `<div style="height:50px;overflow:hidden"><div style="height:400px">cut off, not scrolled</div></div>`,
      `<textarea style="height:40px">${"line\n".repeat(40)}</textarea>`,
      `<div data-page-scroll style="height:50px;overflow:auto"><div style="height:400px">the page's own</div></div>`,
    ].join(""));
    const found = (await scrollAreasWithoutCues(page)).filter((f) => f.includes("as it opens"));
    expect(found.map((f) => /\[(.+?)\]/.exec(f)?.[1])).toEqual(["bare", "arrow-only", "nowhere"]);
    expect(found[1]).toContain("no fade");
  });
});
