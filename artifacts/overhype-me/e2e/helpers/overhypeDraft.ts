/**
 * @purpose E2E helper: the unfinished Overhype the builder has kept for a fact, as stored on this device (src/lib/makingDrafts.ts). The one place the browser tests know where that is. An empty object when nothing is kept.
 * @subsystem studio
 */
import type { Page } from "@playwright/test";

/** The newest kept Overhype on this fact, or on one AI Image of it (`<fact>@<image>`). One account signs in per test, so the account is not named. */
export async function keptOverhype(page: Page, factId: number | string): Promise<Record<string, unknown>> {
  return page.evaluate((fact) => {
    const kept = Object.entries({ ...window.localStorage })
      .filter(([key]) => key.startsWith("overhype.making.draft.overhype.") && key.split(".").at(-2) === fact)
      .map(([, value]) => JSON.parse(value) as { savedAt: number; data: Record<string, unknown> })
      .sort((a, b) => b.savedAt - a.savedAt);
    return kept[0]?.data ?? {};
  }, String(factId));
}
