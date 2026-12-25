import { createHash } from "node:crypto";
import { Router, type IRouter, type Request, type Response } from "express";
import { sendEmail, buildShareInviteEmail } from "../lib/email";
import { issueInviteToken } from "../lib/emailChoices";
import { inviteBlockUrl } from "../lib/emailLinks";
import { getSessionId, getSession } from "../lib/auth";
import { verifyCaptcha } from "../lib/captcha";
import { logger } from "../lib/logger";
import { getSiteBaseUrl } from "../lib/siteUrl";
import { db, usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { checkPersonalName } from "@workspace/api-zod";
import { recipientPronouns, recipientQuery } from "../lib/recipientLink";
import { overhypeForRequest } from "../lib/overhypeVisibility";
import { aiImageForRequest } from "../lib/aiImages";
import { recordShareOpen, withShareMarker } from "../lib/shareOpens";
import { ipFromRequest } from "../lib/transientRenderLog";

const router: IRouter = Router();

const INVITE_WINDOW_MS = 60 * 60 * 1000;
const RATE_LIMIT_PER_WINDOW = 20;
const RECIPIENT_LIMIT_PER_WINDOW = 3;
const ORIGIN_LIMIT_PER_WINDOW = 10;
const MIN_REQUEST_AGE_MS = 1200;
const RECENT_FINGERPRINT_WINDOW_MS = 10 * 60 * 1000;
// The pages a share invite may point at: the home page, a fact page, an Overhype
// (`/o/<slug>`) and an AI Image (`/i/<slug>`; launch Phase 6, increment 2). The
// link the email carries is rebuilt on our own address from these, never sent
// as the client wrote it (#374): the old allowlist named a placeholder host and
// a /share/ path no page has, so every real invite was refused.
const SHARE_PATH = /^\/(?:facts\/[1-9][0-9]{0,9})?$/;
const ITEM_PATH = /^\/(o|i)\/([A-Za-z0-9]{1,16})$/;

type Bucket = { count: number; resetAt: number };
const routeRateLimiter = new Map<string, Bucket>();
const recipientLimiter = new Map<string, Bucket>();
const originLimiter = new Map<string, Bucket>();
const seenFingerprints = new Map<string, number>();

function checkBucket(limitMap: Map<string, Bucket>, key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const entry = limitMap.get(key);
  if (!entry || now > entry.resetAt) {
    limitMap.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= max) return false;
  entry.count += 1;
  return true;
}

function trimAndLower(v: string): string {
  return v.trim().toLowerCase();
}

/**
 * The caller's address for the open and invite limits: the one reading every
 * per-address limit shares (Issue #1715). The left-hand `X-Forwarded-For`
 * entry this used to read is whatever the caller sent.
 */
function getClientIp(req: Request): string {
  return ipFromRequest(req);
}

/** What an invite links to: a page personalised for the recipient, or an Overhype or an AI Image, which is the same for everyone. */
export type ShareTarget =
  | { kind: "page"; path: string; pronouns: string | null }
  | { kind: "overhype" | "ai_image"; path: string; slug: string };

/**
 * The page the client's link names, or null when it is not one a share may
 * point at. Only the path (and, for a page, the pronouns) is kept: the
 * client's host, port, other query parameters and fragment are dropped, so the
 * email can never carry someone else's link (#374).
 */
export function shareTargetOf(value: string): ShareTarget | null {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  const path = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, "") : parsed.pathname;
  const item = ITEM_PATH.exec(path);
  if (item) return { kind: item[1] === "o" ? "overhype" : "ai_image", path, slug: item[2]! };
  if (!SHARE_PATH.test(path)) return null;
  return { kind: "page", path, pronouns: recipientPronouns(parsed.searchParams.get("pronouns")) };
}

/**
 * The link an invite email carries, rebuilt on the site's own address
 * (`getSiteBaseUrl`) from the page the client named (`shareTargetOf`), or null
 * for a page with no recipient name. A page carries the validated recipient name
 * (not whatever the URL held) and the pronouns; an Overhype's or an AI Image's link
 * carries nothing, since it shows the same thing to everyone.
 */
export function canonicalShareUrl(target: ShareTarget, recipientName: string | null): string | null {
  // Every shared link carries the share marker, so its opening is counted
  // (launch Phase 13, increment 1); it identifies nobody.
  if (target.kind !== "page") return withShareMarker(`${getSiteBaseUrl()}${target.path}`);
  if (!recipientName) return null;
  return pageUrl(target, recipientName);
}

function pageUrl(target: Extract<ShareTarget, { kind: "page" }>, recipientName: string): string {
  return withShareMarker(`${getSiteBaseUrl()}${target.path}?${recipientQuery(recipientName, target.pronouns)}`);
}

/**
 * Whether the sender may view the Overhype or AI Image the invite names, by the
 * one privacy rule: a private item is its owner's (and an admin's) to send, a
 * removed or missing one nobody's. A refusal answers like a bad path, so it
 * says nothing of whether a private item exists.
 */
async function senderMayView(target: Extract<ShareTarget, { kind: "overhype" | "ai_image" }>, req: Request): Promise<boolean> {
  if (target.kind === "ai_image") return (await aiImageForRequest(target.slug, req)).status === "viewable";
  return (await overhypeForRequest(target.slug, req)).access === "viewable";
}

function audit(event: Record<string, unknown>): void {
  logger.info({ eventType: "share_invite", ...event }, "share_invite");
}

export function __resetShareInviteGuardsForTests(): void {
  routeRateLimiter.clear();
  openLimiter.clear();
  recipientLimiter.clear();
  originLimiter.clear();
  seenFingerprints.clear();
}

/**
 * A shared link was opened (launch Phase 13, increment 1): the page that loaded
 * with the share marker sends this once per browser session. It takes no body
 * and stores nothing about the visitor: its one effect is a per-day count, so
 * abuse inflates one internal number and nothing else.
 */
const openLimiter = new Map<string, Bucket>();
const OPENS_PER_IP_PER_HOUR = 30;
router.post("/share/opened", async (req: Request, res: Response) => {
  if (!checkBucket(openLimiter, getClientIp(req), OPENS_PER_IP_PER_HOUR, 60 * 60 * 1000)) {
    res.status(429).json({ error: "Too many requests" });
    return;
  }
  await recordShareOpen().catch((err: unknown) => logger.warn({ err }, "[share] an open could not be counted"));
  res.status(204).end();
});

router.post("/share/invite", async (req: Request, res: Response) => {
  const { recipientEmail, recipientName, shareUrl, captchaToken, hpField, formStartedAt } = req.body as {
    recipientEmail?: string;
    recipientName?: string;
    shareUrl?: string;
    captchaToken?: string;
    hpField?: string;
    formStartedAt?: number;
  };

  const ip = getClientIp(req);
  const sid = getSessionId(req);
  const routeKey = `${ip}:${sid ?? "anon"}`;
  if (!checkBucket(routeRateLimiter, routeKey, RATE_LIMIT_PER_WINDOW, INVITE_WINDOW_MS)) {
    audit({ outcome: "rate_limited", ip, sid: !!sid });
    res.status(429).json({ error: "Too many requests. Try again later." });
    return;
  }

  if (!recipientEmail || typeof recipientEmail !== "string") {
    res.status(400).json({ error: "recipientEmail is required" });
    return;
  }
  if (!shareUrl || typeof shareUrl !== "string") {
    res.status(400).json({ error: "shareUrl is required" });
    return;
  }
  const target = shareTargetOf(shareUrl.trim());
  // A page is personalised for the recipient, so it needs their name; an Overhype
  // or an AI Image is the same for everyone, so the name is optional there.
  const nameGiven = typeof recipientName === "string" && recipientName.trim().length > 0;
  if (!nameGiven && (!target || target.kind === "page")) {
    res.status(400).json({ error: "recipientName is required" });
    return;
  }
  // The recipient's name follows the shared name rule (identity-flow Phase 2):
  // it goes into the invite email and, for a page, the link's personalisation.
  const recipientNameCheck = nameGiven ? checkPersonalName(recipientName!) : null;
  if (recipientNameCheck && !recipientNameCheck.ok) {
    res.status(400).json({ error: recipientNameCheck.error });
    return;
  }
  const checkedName = recipientNameCheck?.ok ? recipientNameCheck.value : null;

  if (typeof hpField === "string" && hpField.trim().length > 0) {
    audit({ outcome: "blocked_honeypot", ip, sid: !!sid });
    res.status(400).json({ error: "Invalid request" });
    return;
  }

  if (typeof formStartedAt === "number" && Date.now() - formStartedAt < MIN_REQUEST_AGE_MS) {
    audit({ outcome: "blocked_min_age", ip, sid: !!sid });
    res.status(400).json({ error: "Form submission too fast" });
    return;
  }

  const recipientNormalized = trimAndLower(recipientEmail);
  const fingerprint = createHash("sha256")
    .update(`${ip}|${recipientNormalized}|${trimAndLower(checkedName ?? "")}|${trimAndLower(shareUrl)}`)
    .digest("hex");
  const prevSeenAt = seenFingerprints.get(fingerprint);
  if (prevSeenAt && Date.now() - prevSeenAt < RECENT_FINGERPRINT_WINDOW_MS) {
    audit({ outcome: "blocked_fingerprint", ip, sid: !!sid, recipientEmail: recipientNormalized });
    res.status(429).json({ error: "Duplicate invite detected" });
    return;
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(recipientNormalized)) {
    res.status(400).json({ error: "Invalid email address" });
    return;
  }
  const inviteUrl = target && canonicalShareUrl(target, checkedName);
  if (!inviteUrl || (target.kind !== "page" && !(await senderMayView(target, req)))) {
    res.status(400).json({ error: "shareUrl host/path not allowed" });
    return;
  }

  let sessionUserId: string | null = null;
  if (sid) {
    try {
      const session = await getSession(sid);
      if (session?.user?.id) sessionUserId = session.user.id;
    } catch {
      // treat invalid session lookup as anonymous
    }
  }

  const hasValidatedSession = !!sessionUserId;
  if (!hasValidatedSession) {
    if (!captchaToken || typeof captchaToken !== "string" || !(await verifyCaptcha(captchaToken))) {
      audit({ outcome: "blocked_captcha", ip, sid: false });
      // The client words it by its code (Phase 17, increment 1).
      res.status(403).json({ error: "CAPTCHA required", code: "CAPTCHA_FAILED" });
      return;
    }
  }
  // Recorded once the invite has passed the person check, so a sender who completes the check
  // can send the same invite again rather than meet the duplicate refusal (Astra, PR #1846 round 1).
  seenFingerprints.set(fingerprint, Date.now());

  if (!checkBucket(recipientLimiter, recipientNormalized, RECIPIENT_LIMIT_PER_WINDOW, INVITE_WINDOW_MS)) {
    audit({ outcome: "recipient_throttled", ip, sid: !!sid, recipientEmail: recipientNormalized });
    res.status(429).json({ error: "Recipient throttle exceeded" });
    return;
  }
  // Keyed on the page alone (its path), never on the name or pronouns the
  // sender typed, so changing either cannot buy a fresh allowance for the same
  // page (build report on PR #1150).
  const originKey = `${ip}:${new URL(inviteUrl).pathname}`;
  if (!checkBucket(originLimiter, originKey, ORIGIN_LIMIT_PER_WINDOW, INVITE_WINDOW_MS)) {
    audit({ outcome: "origin_throttled", ip, sid: !!sid, shareUrl });
    res.status(429).json({ error: "Origin throttle exceeded" });
    return;
  }

  let senderName: string | null = null;
  try {
    if (sessionUserId) {
      const [dbUser] = await db
        .select({ displayName: usersTable.displayName })
        .from(usersTable)
        .where(eq(usersTable.id, sessionUserId));
      if (dbUser?.displayName) senderName = dbUser.displayName;
    }
  } catch {
    // best effort only
  }

  try {
    // Launch Phase 12, increment 4: every invite carries the recipient's
    // "Don't send me these" link. A blocked address is skipped at delivery,
    // never here, so the sender's answer is the same either way.
    const blockUrl = inviteBlockUrl(getSiteBaseUrl(), await issueInviteToken(db, recipientNormalized));
    const payload = buildShareInviteEmail(checkedName, inviteUrl, senderName, target.kind, blockUrl);
    await sendEmail({
      to: recipientNormalized,
      kind: "share_invite",
      ...payload,
    }, db);
  } catch {
    audit({ outcome: "provider_error", ip, sid: !!sid });
    res.status(502).json({ error: "Unable to process invite at this time" });
    return;
  }

  audit({ outcome: "success", ip, sid: !!sid, recipientEmail: recipientNormalized, shareUrl: inviteUrl });
  res.json({ success: true });
});

export default router;
