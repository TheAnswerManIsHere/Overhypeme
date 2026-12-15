/**
 * Starts Sentry with its real feedback widget, from the app's own Sentry
 * module, for a spec that checks where "Report a Bug" sits. CI's dev servers
 * run without a DSN, and without one Sentry sets up no integration, so the
 * in-bar buttons (`components/feedback/ReportBugButton.tsx`) would have
 * nothing to attach to. A placeholder DSN on a reserved name turns the client
 * on; `beforeSend` drops every event, so nothing is ever sent.
 *
 * Call it on a page already loaded, before the screen under test renders:
 * an in-bar button attaches when it mounts.
 */
import { expect, type Locator, type Page } from "@playwright/test";

export async function startSentryFeedback(page: Page): Promise<{ actor: Locator }> {
  await page.evaluate(async () => {
    const { Sentry } = await import(/* @vite-ignore */ "/src/lib/sentry.ts");
    Sentry.init({
      dsn: "https://public@sentry.invalid/1",
      beforeSend: () => null,
      integrations: [Sentry.feedbackIntegration({ colorScheme: "system" })],
    });
    // What startMonitoring does after its own init, with a DSN.
    const { guardFeedbackKeysWhenReady } = await import(/* @vite-ignore */ "/src/lib/feedbackKeys.ts");
    guardFeedbackKeysWhenReady();
  });
  const host = page.locator("#sentry-feedback");
  await expect(host, "Sentry's feedback widget is mounted").toHaveCount(1);
  return { actor: host.locator(".widget__actor") };
}

/** Moves the app to `path` without a reload, so Sentry, started on the page, stays started. */
export async function navigateInApp(page: Page, path: string): Promise<void> {
  await page.evaluate((to) => window.history.pushState({}, "", to), path);
}

/**
 * True when nothing covers `locator` anywhere on a grid of points across it
 * (3 rows, 5 columns): the whole button is tappable. The grid stands half
 * the button's height in from the sides and 3px from the top and bottom, so
 * a rounded end's outside, which belongs to whatever is behind the button,
 * is not sampled, however round the button is.
 */
export async function tappableAcross(page: Page, locator: Locator): Promise<boolean> {
  const box = await locator.boundingBox();
  if (!box) return false;
  const handle = await locator.elementHandle();
  return page.evaluate(
    ({ el, box }) => {
      const inset = box.height / 2;
      const xs = [0, 0.25, 0.5, 0.75, 1].map((f) => box.x + inset + (box.width - 2 * inset) * f);
      const ys = [0, 0.5, 1].map((f) => box.y + 3 + (box.height - 6) * f);
      return ys.every((y) => xs.every((x) => {
        const hit = document.elementFromPoint(x, y);
        return !!hit && !!el && (hit === el || el.contains(hit));
      }));
    },
    { el: handle, box },
  );
}

/**
 * Scrolls `scroller` so `target`'s middle sits level with `over`'s middle:
 * the position where a floating button would cover it, whether or not the
 * floating button is shown now.
 */
export async function scrollLevelWith(scroller: Locator, target: Locator, over: Locator): Promise<void> {
  const [t, o] = [await target.boundingBox(), await over.boundingBox()];
  if (!t || !o) throw new Error("scrollLevelWith: both elements must be laid out");
  await scroller.evaluate((el, dy) => { el.scrollTop += dy; }, (t.y + t.height / 2) - (o.y + o.height / 2));
}

/** What holds focus inside Sentry's form: the focused element's tag and label, or null when focus is outside the form. */
export async function focusInForm(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const root = document.getElementById("sentry-feedback")?.shadowRoot;
    const el = root?.activeElement as HTMLElement | null | undefined;
    if (!el || !el.closest("dialog")) return null;
    return `${el.tagName.toLowerCase()}:${(el.getAttribute("aria-label") ?? el.textContent ?? el.getAttribute("name") ?? "").trim()}`;
  });
}
