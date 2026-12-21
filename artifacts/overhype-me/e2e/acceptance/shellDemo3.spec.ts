/**
 * The Shell demonstration feature's increment 3 (KITT #370, Phase 2;
 * docs/plans/PLAN_SHELL_DEMO.md, revision 2). Its own file, because adding a
 * test to an already locked spec file would be an edit to a locked file.
 * Throwaway: removed with the feature.
 */
import { expect, obligation, test } from "./fixture";
import { readDemoPage } from "./shellDemoHelper";

test.describe("shell demo", () => {
  test("PI-3: the page also reads that increment 3 was delivered", async ({ page }) => {
    const text = await readDemoPage(page);
    await obligation("PI-3", async () => {
      // A line of its own, so text that merely mentions increment 3 cannot pass;
      // a closing full stop and surrounding spaces are allowed, as PI-3's wording
      // does not decide them (Astra, PR #2065 round 1).
      expect(text).toMatch(/^[ \t]*Increment 3 delivered\.?[ \t]*$/m);
    });
  });
});
