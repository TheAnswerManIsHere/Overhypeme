/**
 * @purpose Resend's bounce and complaint reports (launch Phase 12, increment 4; plan docs/plans/PLAN_PHASE12_EMAIL_AND_LIST.md, *Bounces, complaints and blocks*): verifies a webhook delivery's signature on the raw body, and for a permanent bounce or a spam complaint suppresses each recipient address and turns off the list choices of any member at it — once per event, however often it is redelivered.
 * @subsystem email
 */
import { Resend } from "resend";
import { db, emailWebhookEventsTable, usersTable } from "@workspace/db";
import { sql } from "drizzle-orm";
import { EMAIL_LIST_TOPICS, type EmailSuppressionReason } from "@workspace/db/schema";
import { normalizeAddress, setChoice, suppressAddress } from "./emailChoices";
import { isProductionEnv } from "./env";
import { logger } from "./logger";

import { RESEND_WEBHOOK_PATH } from "./geography";
export { RESEND_WEBHOOK_PATH };

/**
 * The signing secret of the Resend webhook pointed at this environment.
 * Production and the dev workspace each have their own endpoint, so each has
 * its own secret, as with the API key (lib/email.ts).
 */
export function resendWebhookSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  const secret = isProductionEnv(env)
    ? env.RESEND_WEBHOOK_SECRET_PROD || env.RESEND_WEBHOOK_SECRET
    : env.RESEND_WEBHOOK_SECRET_DEV || env.RESEND_WEBHOOK_SECRET;
  return secret || null;
}

/** The parts of a verified event this module reads. */
export interface ResendEvent {
  type: string;
  data?: { to?: unknown; bounce?: { type?: unknown } };
}

export class WebhookSignatureError extends Error {
  constructor() {
    super("the webhook delivery's signature did not verify");
    this.name = "WebhookSignatureError";
  }
}

/**
 * Verify a delivery and return its event. Resend signs with Svix; the
 * library's own verifier checks the signature over `svix-id`, the timestamp
 * (refusing one outside its tolerance) and the raw body. The client it hangs
 * off makes no request here, so it needs no API key of ours.
 */
export function verifyResendDelivery(rawBody: string, headers: { id: string; timestamp: string; signature: string }, secret: string): ResendEvent {
  try {
    return new Resend("re_verify_only").webhooks.verify({ payload: rawBody, headers, webhookSecret: secret }) as ResendEvent;
  } catch {
    throw new WebhookSignatureError();
  }
}

/** What a verified event means for us: a reason to suppress its recipients, or nothing. */
export function suppressionReasonOf(event: ResendEvent): Extract<EmailSuppressionReason, "complaint" | "hard_bounce"> | null {
  if (event.type === "email.complained") return "complaint";
  if (event.type === "email.bounced") {
    // Only a permanent bounce. A transient or undetermined one (a full inbox,
    // a server down for an hour) says nothing lasting about the address.
    const bounceType = event.data?.bounce?.type;
    return typeof bounceType === "string" && bounceType.toLowerCase() === "permanent" ? "hard_bounce" : null;
  }
  return null;
}

function recipientsOf(event: ResendEvent): string[] {
  const to = event.data?.to;
  const list = Array.isArray(to) ? to : typeof to === "string" ? [to] : [];
  return [...new Set(list.filter((a): a is string => typeof a === "string" && a.includes("@")).map(normalizeAddress))];
}

export type WebhookOutcome = "already_processed" | "ignored" | "suppressed";

/**
 * Apply one verified event, in one transaction: record its id (a redelivery
 * finds it and changes nothing), then for a permanent bounce or a complaint
 * suppress every recipient address and turn off both list choices of every
 * member at it, with the matching history source. Account mail is untouched:
 * the gate never asks a suppression about it.
 */
export async function applyResendEvent(eventId: string, event: ResendEvent): Promise<WebhookOutcome> {
  return db.transaction(async (tx) => {
    const fresh = await tx
      .insert(emailWebhookEventsTable)
      .values({ eventId: eventId.slice(0, 128), eventType: String(event.type).slice(0, 64) })
      .onConflictDoNothing()
      .returning({ id: emailWebhookEventsTable.id });
    if (fresh.length === 0) return "already_processed";
    const reason = suppressionReasonOf(event);
    if (!reason) return "ignored";
    for (const address of recipientsOf(event)) {
      await suppressAddress(tx, address, reason);
      const members = await tx.select({ id: usersTable.id }).from(usersTable).where(sql`lower(${usersTable.email}) = ${address}`);
      for (const member of members) {
        for (const topic of EMAIL_LIST_TOPICS) await setChoice(tx, member.id, topic, false, reason);
      }
    }
    logger.info({ eventType: event.type, reason }, "[email] provider report applied: address suppressed");
    return "suppressed";
  });
}
