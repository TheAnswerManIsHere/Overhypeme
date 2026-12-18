/**
 * Following a seed invite before a sign-up journey (launch Phase 18: sign-up
 * needs a working invite). The E2E seed writes a pool of live (opened) invites whose
 * tokens are derived from `invitePool` in `e2e-test-accounts.json`; this takes
 * one that still works and follows it through the real API the invite page
 * calls (each is named, as every invite is since #1600), so the browser holds the invite cookie the sign-up consumes.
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
const { invitePool } = JSON.parse(fs.readFileSync(definitionsPath, "utf8")) as {
  invitePool: { tokenSeed: string; size: number; firstName: string; lastName: string };
};

/** The name every pool invite was sent to (#1600), which Create account fills in. */
export const POOL_INVITEE = { firstName: invitePool.firstName, lastName: invitePool.lastName };

/** Invite i's address, as the seed writes it. */
export function seededInviteEmail(i: number): string {
  return `e2e-invite-${i}@example.test`;
}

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
  return (await followSeededInviteIndexed(page)).token;
}

/** As `followSeededInvite`, also saying which pool invite it followed, so a spec knows the address it was sent to. */
export async function followSeededInviteIndexed(page: Page): Promise<{ token: string; index: number }> {
  const start = inviteStart();
  for (let k = 0; k < invitePool.size; k++) {
    const index = (start + k) % invitePool.size;
    const token = seededInviteToken(index);
    const res = await page.request.post("/api/invite/open", { data: { token } });
    expect(res.ok(), `following a seeded invite answered ${res.status()}`).toBe(true);
    if (((await res.json()) as { state?: string }).state === "valid") return { token, index };
  }
  throw new Error("Every invite in the E2E pool is used: re-run scripts/seed-e2e-test-accounts.ts on a fresh test database.");
}

/**
 * Answers Create account's invite read as held, by an invite with no name or
 * address to fill in (#1600), for a spec that only needs the invited form on
 * screen (#1816) and creates no account; a spec that signs up follows a real
 * invite with `followSeededInvite`.
 */
export async function stubInviteHeld(page: Page): Promise<void> {
  await page.route(/\/api\/invite\/registration$/, (r) =>
    r.fulfill({ json: { held: true, invitee: { firstName: null, lastName: null, email: null } } }));
}
