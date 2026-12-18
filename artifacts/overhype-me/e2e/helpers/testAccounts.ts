/**
 * The ordinary E2E accounts (one free, one paid) and the real sign-in path.
 *
 * Accounts are defined once, in `artifacts/api-server/scripts/e2e-test-accounts.json`,
 * and seeded by `scripts/seed-e2e-test-accounts.ts` (paid through an admin
 * grant, never by setting the tier). This helper reads the same file, so the
 * spec and the seed cannot drift.
 *
 * Each Playwright worker signs in as its own copy of the two accounts (CI
 * Phase 2a, Issue #1971), so workers running at once never edit or throttle
 * one another's account. The copy is the worker's parallelIndex, which
 * Playwright sets as TEST_PARALLEL_INDEX in the worker process before any spec
 * module loads; outside a worker (`--list`, a helper script) it is copy 0, the
 * account as defined.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";
import { accountCopy } from "../../../api-server/scripts/e2e-test-accounts.mjs";

export interface TestAccount {
  email: string;
  displayName: string;
  firstName: string;
  lastName: string;
  pronouns: string;
}

const definitionsPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../api-server/scripts/e2e-test-accounts.json",
);
const definitions = JSON.parse(fs.readFileSync(definitionsPath, "utf8")) as {
  password: string;
  free: TestAccount;
  paid: TestAccount;
  workerCopies: { count: number };
};

/** How many copies of each account the seed writes: the most workers a browser run may use. */
export const ACCOUNT_COPIES = definitions.workerCopies.count;

/** This worker's copy index (its parallelIndex), refused when the seed wrote no such copy. */
export function workerCopyIndex(env: NodeJS.ProcessEnv = process.env): number {
  const k = Number(env["TEST_PARALLEL_INDEX"] ?? 0);
  if (!Number.isInteger(k) || k < 0 || k >= ACCOUNT_COPIES) {
    throw new Error(
      `worker ${env["TEST_PARALLEL_INDEX"]} has no seeded test account: the seed writes ${ACCOUNT_COPIES} copies ` +
        "(workerCopies in e2e-test-accounts.json), and playwright.config.ts must never run more workers than that",
    );
  }
  return k;
}

export const TEST_ACCOUNT_PASSWORD = definitions.password;
export const FREE_ACCOUNT: TestAccount = accountCopy(definitions.free, workerCopyIndex());
export const PAID_ACCOUNT: TestAccount = accountCopy(definitions.paid, workerCopyIndex());

/** Fill and submit the real login form, without waiting for the outcome (a refusal stays on /login). */
export async function submitLoginForm(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.getByPlaceholder("your@email.com").fill(email);
  await page.getByPlaceholder("Enter your password").fill(password);
  await page.getByRole("button", { name: /sign in/i }).and(page.locator('[type="submit"]')).click();
}

/** Sign in through the real login form and wait until the session is live. */
export async function signInThroughForm(page: Page, email: string, password: string): Promise<void> {
  await submitLoginForm(page, email, password);
  await page.waitForURL((url) => url.pathname !== "/login");
}

/** The CSRF token the server issued this browser, for a mutating request's `X-CSRF-Token` header. */
export async function csrfToken(page: Page): Promise<string> {
  const cookie = (await page.context().cookies()).find((c) => c.name === "csrf_token");
  expect(cookie?.value, "a csrf_token cookie should have been issued").toBeTruthy();
  return cookie!.value;
}

/** The signed-in user as the server sees it, read through the page's own cookies. */
export async function currentUser(page: Page): Promise<Record<string, unknown> | null> {
  const response = await page.request.get("/api/auth/user");
  expect(response.ok(), `GET /api/auth/user → ${response.status()}`).toBeTruthy();
  const body = (await response.json()) as { user?: Record<string, unknown> | null };
  return body.user ?? null;
}
