/**
 * Following a seed invite before a sign-up journey (launch Phase 18: sign-up
 * needs a working invite). The E2E seed writes a pool of live (opened) invites whose
 * tokens are derived from `invitePool` in `e2e-test-accounts.json`; this takes
 * one that still works and follows it through the real API the invite page
 * calls, so the browser holds the invite cookie the sign-up consumes.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";
import { ACCOUNT_COPIES, workerCopyIndex } from "./testAccounts";

const definitionsPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../api-server/scripts/e2e-test-accounts.json",
);
const { invitePool } = JSON.parse(fs.readFileSync(definitionsPath, "utf8")) as { invitePool: { tokenSeed: string; size: number } };

/** Invite i's token, as the seed derives it. */
export function seededInviteToken(i: number): string {
  return createHash("sha256").update(`${invitePool.tokenSeed}${i}`).digest("hex");
}

/**
 * Where this worker starts in the pool: the pool split evenly across the
 * workers that may run at once (CI Phase 2a, Issue #1971), by the worker's
 * parallelIndex. Workers start apart, so two at once never follow the same
 * unused invite and race to sign up with it; a worker that uses up its part
 * walks on into the next.
 */
export function inviteStart(env: NodeJS.ProcessEnv = process.env): number {
  return (workerCopyIndex(env) * Math.floor(invitePool.size / ACCOUNT_COPIES)) % invitePool.size;
}

/**
 * Follows a working invite from the pool in this page's browser context and
 * returns its token, starting from this worker's part of the pool; an invite
 * an earlier journey already used is skipped.
 */
export async function followSeededInvite(page: Page): Promise<string> {
  const start = inviteStart();
  for (let k = 0; k < invitePool.size; k++) {
    const token = seededInviteToken((start + k) % invitePool.size);
    const res = await page.request.post("/api/invite/open", { data: { token } });
    expect(res.ok(), `following a seeded invite answered ${res.status()}`).toBe(true);
    if (((await res.json()) as { state?: string }).state === "valid") return token;
  }
  throw new Error("Every invite in the E2E pool is used: re-run scripts/seed-e2e-test-accounts.ts on a fresh test database.");
}

/**
 * Answers the page's invite check as held, for a spec that only needs the
 * invited Create account form on screen (#1816) and creates no account; a
 * spec that signs up follows a real invite with `followSeededInvite`.
 */
export async function stubInviteHeld(page: Page): Promise<void> {
  await page.route(/\/api\/invite\/held$/, (r) => r.fulfill({ json: { held: true } }));
}
