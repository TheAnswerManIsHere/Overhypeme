/**
 * @purpose The two report intakes (launch Phase 9, increment 2): `POST /reports` for a signed-in, eligible member's ordinary report (spam, harassment or hate, sexual or violent content, something else), and `POST /reports/legal` for the legal categories (involves a minor, a picture of me, copyright), open to anyone, signed out, suspended or not, behind Turnstile and address and network limits.
 * @subsystem community
 *
 * Both answer the same for an item that exists, is private, is deleted or
 * never existed (lib/reports/intake.ts). The legal intake is the only write
 * that bypasses account eligibility (`GATE_EXCEPTIONS`); it can create a
 * report and, for the two urgent categories, a restriction — nothing else.
 */
import { Router, type Request, type Response } from "express";
import { ipKeyGenerator } from "express-rate-limit";
import { z } from "zod";
import { REPORT_TARGET_KINDS } from "@workspace/db/schema";
import { checkSharedRateLimit } from "../lib/sharedRateLimiter";
import { verifyCaptcha } from "../lib/captcha";
import { ipFromRequest } from "../lib/transientRenderLog";
import { hashIp } from "../lib/ipSalt";
import { submitReport } from "../lib/reports/intake";
import { logger } from "../lib/logger";

const router = Router();

const HOUR = 3_600_000;
export const REPORT_LIMITS = {
  member: { limit: 20, windowMs: HOUR },
  legalPerAddress: { limit: 5, windowMs: HOUR },
  legalPerNetwork: { limit: 20, windowMs: HOUR },
} as const;

const Target = { kind: z.enum(REPORT_TARGET_KINDS), key: z.string().trim().min(1).max(300) };

const MemberReport = z.object({
  ...Target,
  category: z.enum(["spam", "harassment", "sexual_violent", "other"]),
  details: z.string().trim().max(1000).optional(),
});

/** What a statement of the published policy must be: ticked, word for word on the form. */
const affirmed = z.literal(true);

const LegalReport = z.discriminatedUnion("category", [
  z.object({
    ...Target,
    category: z.literal("minor"),
    details: z.string().trim().max(2000).optional(),
    name: z.string().trim().max(200).optional(),
    email: z.string().trim().toLowerCase().email().max(320).optional(),
    goodFaith: affirmed,
  }),
  z.object({
    ...Target,
    category: z.literal("about_me"),
    intimate: z.boolean(),
    details: z.string().trim().max(2000).optional(),
    // The complete request (Product Intent 13): who is asking, on whose behalf,
    // how to reach them, a signature, and the good-faith statement.
    name: z.string().trim().min(2).max(200),
    email: z.string().trim().toLowerCase().email().max(320),
    onBehalfOf: z.string().trim().max(200).optional(),
    signature: z.string().trim().min(2).max(200),
    goodFaith: affirmed,
  }),
  z.object({
    ...Target,
    category: z.literal("copyright"),
    details: z.string().trim().max(4000).optional(),
    // The notice's statutory elements, as the published Copyright policy
    // lists them: name, address, telephone and email (launch Phase 9,
    // increment 3), the work, a signature and the two statements.
    name: z.string().trim().min(2).max(200),
    email: z.string().trim().toLowerCase().email().max(320),
    address: z.string().trim().min(5).max(500),
    phone: z.string().trim().min(5).max(40),
    work: z.string().trim().min(3).max(2000),
    signature: z.string().trim().min(2).max(200),
    goodFaith: affirmed,
    accurate: affirmed,
  }),
]);

/**
 * The network an address belongs to: a /24 for IPv4 (an IPv4-mapped IPv6
 * address included), a /56 for IPv6. `ipKeyGenerator` groups IPv6 only and
 * returns an IPv4 address unchanged, so IPv4 is grouped here.
 */
export function networkOf(ip: string): string {
  const v4 = /^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/i.exec(ip);
  if (v4) return `${v4[1]}.${v4[2]}.${v4[3]}.0/24`;
  return ipKeyGenerator(ip, 56);
}

function rateLimited(res: Response): void {
  res.status(429).json({ error: "Too many reports from here. Please try again later.", code: "RATE_LIMITED" });
}

router.post("/reports", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Sign in to report this.", memberMessage: "Sign in to report this." }); return; }
  const parsed = MemberReport.safeParse(req.body ?? {});
  if (!parsed.success) {
    // An over-long description says so, not that the category is missing (Codex, PR #1517 round 8).
    const tooLong = parsed.error.issues.some((i) => i.path[0] === "details" && i.code === "too_big");
    res.status(400).json(tooLong
      ? { error: "Shorten what you wrote to 1,000 characters or fewer.", memberMessage: "Shorten what you wrote to 1,000 characters or fewer.", field: "details" }
      : { error: "Choose what is wrong with it.", memberMessage: "Choose what is wrong with it." });
    return;
  }

  const limit = await checkSharedRateLimit({ endpoint: "reports.member", userId: req.user.id }, REPORT_LIMITS.member);
  if (!limit.allowed) { rateLimited(res); return; }

  const b = parsed.data;
  const result = await submitReport({
    kind: b.kind, key: b.key, category: b.category, intimate: false, details: b.details ?? null, form: {},
    intake: "member", reporterUserId: req.user.id, reporterName: null, reporterEmail: null,
    addressHash: hashIp(ipFromRequest(req)), networkHash: null,
  }, req);
  if (result.outcome === "already_reported") {
    res.status(409).json({ error: "You've already reported this.", code: "already_reported" });
    return;
  }
  res.status(201).json({ reference: result.reference });
});

router.post("/reports/legal", async (req: Request, res: Response) => {
  const ip = ipFromRequest(req);
  const perAddress = await checkSharedRateLimit({ endpoint: "reports.legal", ip }, REPORT_LIMITS.legalPerAddress);
  if (!perAddress.allowed) { rateLimited(res); return; }
  const perNetwork = await checkSharedRateLimit({ endpoint: "reports.legal.network", ip: networkOf(ip) }, REPORT_LIMITS.legalPerNetwork);
  if (!perNetwork.allowed) { rateLimited(res); return; }

  const parsed = LegalReport.safeParse(req.body ?? {});
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    res.status(400).json({ error: "Some of the form is missing or not filled in right.", memberMessage: "Some of the form is missing or not filled in right.", field: typeof field === "string" ? field : undefined });
    return;
  }
  const token = typeof req.body?.captchaToken === "string" ? req.body.captchaToken : "";
  if (!token || !(await verifyCaptcha(token, ip === "unknown" ? undefined : ip))) {
    res.status(400).json({ error: "The challenge didn't pass. Try it again.", code: "CAPTCHA_FAILED" });
    return;
  }

  const b = parsed.data;
  const { kind, key, category, details, name, email, ...rest } = b;
  const intimate = b.category === "about_me" ? b.intimate : false;
  const result = await submitReport({
    kind, key, category, intimate, details: details ?? null,
    form: Object.fromEntries(Object.entries(rest).filter(([k]) => k !== "intimate")),
    intake: "legal", reporterUserId: req.user?.id ?? null,
    reporterName: name ?? null, reporterEmail: email ?? null,
    addressHash: hashIp(ip), networkHash: hashIp(networkOf(ip)),
  }, req);
  logger.info({ eventType: "legal_report", category, kind, signedIn: !!req.user }, "legal_report");
  // A legal report repeats freely: there is no "already reported" here.
  res.status(201).json({ reference: result.outcome === "received" ? result.reference : "received" });
});

export default router;
