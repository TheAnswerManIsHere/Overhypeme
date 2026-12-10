/**
 * @purpose Gives a test account what every account created since launch Phase 18 holds: a seed invite it joined with (`seed_invites.joined_user_id`), so a test of something else is not refused by the verified-actor gate's invite check. Writes the joined row directly; the sign-up's own consume is tested in phase18.inviteGate.test.ts.
 * @subsystem accounts-auth
 */
import { randomBytes, createHash, randomUUID } from "node:crypto";
import { db } from "@workspace/db";
import { seedInvitesTable } from "@workspace/db/schema";
import { INVITE_COOKIE } from "../../lib/seedInvites.js";

export async function joinBySeedInvite(...userIds: string[]): Promise<void> {
  for (const userId of userIds) {
    const now = new Date();
    await db.insert(seedInvitesTable).values({
      email: null,
      tokenHash: createHash("sha256").update(randomBytes(32)).digest("hex"),
      status: "joined",
      sentAt: now,
      joinedAt: now,
      joinedUserId: userId,
      expiresAt: new Date(now.getTime() + 30 * 86_400_000),
      blockToken: randomUUID().replace(/-/g, ""),
    });
  }
}

/**
 * A fresh, sent invite this test can follow: returns the `Cookie` pair a
 * browser that followed its link would send to the sign-up that consumes it.
 */
export async function inviteCookie(): Promise<string> {
  const token = randomBytes(32).toString("hex");
  const now = new Date();
  await db.insert(seedInvitesTable).values({
    email: `invite-${randomUUID()}@test.local`,
    tokenHash: createHash("sha256").update(token).digest("hex"),
    status: "sent",
    sentAt: now,
    expiresAt: new Date(now.getTime() + 30 * 86_400_000),
    blockToken: randomUUID().replace(/-/g, ""),
  });
  return `${INVITE_COOKIE}=${token}`;
}

/**
 * A pool of fresh invite cookies, filled in a `before` hook and taken
 * synchronously where a request builder cannot await (a supertest chain).
 */
export function invitePool(size = 40): { fill: () => Promise<void>; take: () => string; with: (cookie: string) => string } {
  const cookies: string[] = [];
  const take = (): string => {
    const cookie = cookies.shift();
    if (!cookie) throw new Error("the test's invite pool is empty: fill it with more");
    return cookie;
  };
  return {
    fill: async () => { for (let i = 0; i < size; i++) cookies.push(await inviteCookie()); },
    take,
    with: (cookie: string) => [cookie, take()].filter(Boolean).join("; "),
  };
}
