/**
 * @purpose The Resend webhook endpoint (launch Phase 12, increment 4): answers a delivery whose signature verifies by applying it once (lib/emailWebhook.ts); a delivery that does not verify, or arrives with no secret configured, changes nothing.
 * @subsystem email
 */
import type { Request, Response } from "express";
import { applyResendEvent, resendWebhookSecret, verifyResendDelivery, WebhookSignatureError } from "../lib/emailWebhook";
import { logger } from "../lib/logger";

function header(req: Request, name: string): string | null {
  const v = req.headers[name];
  const one = Array.isArray(v) ? v[0] : v;
  return typeof one === "string" && one.length > 0 ? one : null;
}

export async function resendWebhookHandler(req: Request, res: Response): Promise<void> {
  res.set("cache-control", "no-store");
  const secret = resendWebhookSecret();
  if (!secret) {
    // Resend retries a 503, so nothing is lost while the secret is being set.
    logger.warn("[email] Resend report refused: no webhook secret is configured");
    res.status(503).json({ error: "not_configured" });
    return;
  }
  const id = header(req, "svix-id");
  const timestamp = header(req, "svix-timestamp");
  const signature = header(req, "svix-signature");
  const raw = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : null;
  if (!id || !timestamp || !signature || raw === null) {
    res.status(400).json({ error: "unsigned" });
    return;
  }
  try {
    const event = verifyResendDelivery(raw, { id, timestamp, signature }, secret);
    const outcome = await applyResendEvent(id, event);
    res.status(200).json({ received: true, outcome });
  } catch (err) {
    if (err instanceof WebhookSignatureError) {
      res.status(400).json({ error: "bad_signature" });
      return;
    }
    logger.error({ err }, "[email] Resend report failed to apply");
    res.status(500).json({ error: "try_again" });
  }
}
