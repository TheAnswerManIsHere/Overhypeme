/**
 * @purpose Opening an inventory entry in a real browser (Issue #1596, plan PLAN_ACCESSIBILITY.md): the shared step of the accessibility guard's scans and the keyboard walks — the account it needs (one form sign-in per account per run, cookies reused after), its stubbed data, the address, the check that the intended surface rendered, and a wait for its animations to settle.
 */
import { expect, type BrowserContext, type Page } from "@playwright/test";
import type { ScanEntry } from "./inventory";
import { seedIdentity } from "../helpers/identity";
import { FREE_ACCOUNT, PAID_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "../helpers/testAccounts";

const sessions = new Map<"free" | "paid", Awaited<ReturnType<BrowserContext["cookies"]>>>();

/**
 * Signs `page` in as the seeded free or paid account. One form sign-in per account per worker;
 * later uses reuse its session cookies, since the E2E job shares one per-IP sign-in budget.
 */
export async function signedIn(page: Page, account: "free" | "paid"): Promise<void> {
  const saved = sessions.get(account);
  if (saved) { await page.context().addCookies(saved); return; }
  const who = account === "free" ? FREE_ACCOUNT : PAID_ACCOUNT;
  await signInThroughForm(page, who.email, TEST_ACCOUNT_PASSWORD);
  // The form lands on the home page, which is still loading when it arrives.
  // Leaving it mid-load cancels its requests at once, and WebKit's network
  // process can crash on that (a libsoup assertion), so the next page never
  // loads: the rendering check's 45-second timeouts (Issue #1863). Let the
  // landing page finish first; a page that never goes quiet costs 15 s, no more.
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => { /* carry on as before */ });
  sessions.set(account, await page.context().cookies());
}

export async function openEntry(page: Page, entry: ScanEntry): Promise<void> {
  if (entry.firstVisit) {
    await page.context().clearCookies();
    await page.addInitScript(() => { try { localStorage.clear(); } catch { /* storage blocked */ } });
  } else {
    await seedIdentity(page);
  }
  if (entry.account === "admin") {
    expect((await page.context().request.post("/api/auth/dev-admin-login")).ok(), "dev admin sign-in").toBe(true);
  } else if (entry.account === "free" || entry.account === "paid") {
    await signedIn(page, entry.account);
  }
  await entry.prepare?.(page);
  await page.goto(entry.url);
  await entry.ready(page);
  await settle(page);
}

/** Waits for every finite animation to finish, so contrast is read on the settled screen. */
export async function settle(page: Page): Promise<void> {
  await page.waitForFunction(() => document.getAnimations().every((a) => {
    const iterations = a.effect?.getTiming().iterations;
    return iterations === Infinity || a.playState !== "running";
  }), undefined, { timeout: 10_000 }).catch(() => { /* an animation that never ends is scanned as it stands */ });
  await page.waitForTimeout(400);
}

