/**
 * @purpose Stripe's webhook signature scheme for the fake Stripe driver (launch Phase 10, increment 1): sign a payload, and verify a delivery's `Stripe-Signature` header as the SDK's `webhooks.constructEventAsync` does, with no SDK and no network.
 * @subsystem membership
 *
 * Its own small module because the fake driver, which every build imports,
 * needs only this; the fake account's scenario code loads in tests alone.
 * The scheme is Stripe's documented one: `t=<seconds>,v1=<hex HMAC-SHA256
 * over "<t>.<payload>">`, accepted within a five-minute tolerance.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type Stripe from "stripe";

const SIGNATURE_TOLERANCE_SECONDS = 300;

export interface FakeSignatureVerificationError extends Error {
  type: "StripeSignatureVerificationError";
}

function signatureError(message: string): FakeSignatureVerificationError {
  return Object.assign(new Error(message), { type: "StripeSignatureVerificationError" as const });
}

/** Stripe's documented signature scheme, with a given secret and time. */
export function signFakeStripePayload(payload: string, secret: string, timestamp: number): string {
  const v1 = createHmac("sha256", secret).update(`${timestamp}.${payload}`, "utf8").digest("hex");
  return `t=${timestamp},v1=${v1}`;
}

/**
 * `webhooks.constructEventAsync`, as the SDK does it: the header's timestamp
 * must be within tolerance and one `v1` signature must match; otherwise a
 * signature-verification error, never a parsed event.
 */
export async function constructFakeEvent(
  payload: string | Buffer,
  header: string | string[] | Buffer,
  secret: string,
  now: number = Math.floor(Date.now() / 1000),
): Promise<Stripe.Event> {
  const body = Buffer.isBuffer(payload) ? payload.toString("utf8") : payload;
  const text = Buffer.isBuffer(header) ? header.toString("utf8") : Array.isArray(header) ? header[0] ?? "" : header;
  const parts = text.split(",").map((p) => p.split("="));
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  const signatures = parts.filter(([k]) => k === "v1").map(([, v]) => v ?? "");
  if (!Number.isFinite(t) || signatures.length === 0) {
    throw signatureError("Unable to extract timestamp and signatures from header");
  }
  const expected = Buffer.from(signFakeStripePayload(body, secret, t).split("v1=")[1]!, "hex");
  const ok = signatures.some((s) => {
    const given = Buffer.from(s, "hex");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!ok) throw signatureError("No signatures found matching the expected signature for payload");
  if (Math.abs(now - t) > SIGNATURE_TOLERANCE_SECONDS) {
    throw signatureError("Timestamp outside the tolerance zone");
  }
  return JSON.parse(body) as Stripe.Event;
}

