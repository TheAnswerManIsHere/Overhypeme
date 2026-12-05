/**
 * @purpose A Turnstile stand-in for browser specs: the widget verifies at once with a fixed token, so a form behind the challenge completes without Cloudflare's network. Specs that check the real widget load it instead.
 */
import type { Page } from "@playwright/test";

/** Replaces Turnstile with one that verifies at once with the token "e2e-token". */
export async function passingTurnstile(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { turnstile: unknown }).turnstile = {
      render: (_el: HTMLElement, opts: { callback: (t: string) => void }) => { setTimeout(() => opts.callback("e2e-token"), 0); return "e2e-widget"; },
      reset: () => {},
      remove: () => {},
    };
  });
}
