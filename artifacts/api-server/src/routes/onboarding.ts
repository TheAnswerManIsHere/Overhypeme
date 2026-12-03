/**
 * @purpose The one onboarding screen's server side (launch Phase 5, plan S5, S8, S22): reads what the form starts from (the account's display name and a provider's first name kept apart), saves a half-finished form as a draft, and completes onboarding in one write — the display name (the shared name rule), date of birth (a submitted date under 18 recorded as a refusal on the account, the date not stored), agreement to the current Terms and Privacy page (recorded in legal_acceptances), pronouns, the marketing-consent record and a fresh Turnstile challenge — for a verified account.
 * @subsystem accounts-auth
 */
import { writeSignupChoices } from "../lib/emailChoices";
import { queueWelcomeEmail } from "../lib/welcomeEmail";
import { Router, type IRouter, type Request, type Response } from "express";
import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import { verifyCaptcha } from "../lib/captcha";
import { MINIMUM_AGE, ageInYears } from "../lib/eligibility";
import { checkAcceptance, recordLegalAcceptance } from "../lib/legalAcceptance";
import { ipFromRequest } from "../lib/transientRenderLog";
import { REFUSAL_CODE } from "../middlewares/requireEligibleActor";
import { sanitizeAndValidatePersonalName, sanitizeAndValidatePronouns } from "../lib/validators/personalName";
import { assignFirstHandle, claimHandle, judgeHandle } from "../lib/handles";

const router: IRouter = Router();

/**
 * The version of the marketing-consent sentence the screen shows. Stored with
 * every decision, so a later wording change can tell who agreed to which.
 * Change it whenever the sentence in `Onboard.tsx` changes.
 */
export const MARKETING_WORDING_VERSION = "marketing-2026-11-01";

/**
 * The marketing box's default: ticked for a visitor Cloudflare places in the
 * United States (CAN-SPAM is opt-out), unticked everywhere else and whenever
 * the header is absent (CASL and ACMA forbid a pre-ticked box). David,
 * 2026-10-30, pick 1 of 3.
 */
export function marketingDefaultFor(req: Request): boolean {
  const country = req.get("cf-ipcountry");
  return typeof country === "string" && country.trim().toUpperCase() === "US";
}

/** How the stored decision was given, from the box's final state and its default. */
export function consentMethod(optIn: boolean, defaultChecked: boolean): "default_checked" | "ticked" | "declined" {
  if (!optIn) return "declined";
  return defaultChecked ? "default_checked" : "ticked";
}

interface DraftBody {
  displayName?: unknown;
  /** The handle the member left on the screen (launch Phase 6, increment 5); absent means take the suggestion. */
  handle?: unknown;
  pronouns?: unknown;
  dobYear?: unknown;
  dobMonth?: unknown;
  dobDay?: unknown;
  marketingOptIn?: unknown;
}

/** The draft as stored: only the fields the form has, each as the visitor typed it. */
interface OnboardingDraft {
  displayName?: string;
  handle?: string;
  pronouns?: string;
  dobYear?: string;
  dobMonth?: string;
  dobDay?: string;
  marketingOptIn?: boolean;
}

function shortString(v: unknown, max: number): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t.length > 0 && t.length <= max ? t : undefined;
}

function toDraft(body: DraftBody): OnboardingDraft {
  const draft: OnboardingDraft = {};
  // Kept as typed, so a reload resumes an edit; judged by the shared name
  // rule at completion (identity-flow Phase 2).
  const displayName = shortString(body.displayName, 200);
  if (displayName) draft.displayName = displayName;
  const handle = shortString(body.handle, 40);
  if (handle) draft.handle = handle;
  const pronouns = shortString(body.pronouns, 80);
  if (pronouns) draft.pronouns = pronouns;
  const y = shortString(body.dobYear, 4);
  const m = shortString(body.dobMonth, 2);
  const d = shortString(body.dobDay, 2);
  if (y && /^\d+$/.test(y)) draft.dobYear = y;
  if (m && /^\d+$/.test(m)) draft.dobMonth = m;
  if (d && /^\d+$/.test(d)) draft.dobDay = d;
  if (typeof body.marketingOptIn === "boolean") draft.marketingOptIn = body.marketingOptIn;
  return draft;
}

/** `YYYY-MM-DD` from the three parts, or null when any is missing. */
function birthDateOf(draft: OnboardingDraft): string | null {
  if (!draft.dobYear || !draft.dobMonth || !draft.dobDay) return null;
  return `${draft.dobYear.padStart(4, "0")}-${draft.dobMonth.padStart(2, "0")}-${draft.dobDay.padStart(2, "0")}`;
}

/**
 * The answer to a date under 18. The same words the adults-only screen shows;
 * a mistyped date is corrected through support (launch Phase 14, Q3).
 */
function refuseUnderAge(res: Response): void {
  res.status(422).json({
    error: "Overhype.me is for adults.",
    code: "UNDER_AGE",
  });
}

/**
 * Who may use these routes: a signed-in, verified account (plan S8; the
 * transition table's "onboarding draft and completion" row). The gate admits
 * an un-onboarded account here; this is the route's own check.
 */
function requireVerified(req: Request, res: Response): req is Request & { user: NonNullable<Request["user"]> } {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Not authenticated" });
    return false;
  }
  if (!req.user.emailVerified) {
    res.status(403).json({ error: "Verify your email address to continue.", code: "EMAIL_VERIFICATION_REQUIRED" });
    return false;
  }
  if (req.user.eligibility === "suspended" || req.user.eligibility === "deletion_pending" || req.user.eligibility === "underage") {
    res.status(403).json({ error: "This account cannot be set up now.", code: REFUSAL_CODE[req.user.eligibility] });
    return false;
  }
  return true;
}

// What the form starts from. The pronoun suggestion from the name is the
// browser's (`infer-pronouns.ts`, the table the Login page uses), so the
// server sends the name and the account's stored choice, not a guess.
router.get("/auth/onboarding", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  // The rest is on req.user already; only the draft is not.
  const [row] = await db
    .select({ onboardingDraft: usersTable.onboardingDraft, dateOfBirth: usersTable.dateOfBirth })
    .from(usersTable)
    .where(eq(usersTable.id, req.user.id))
    .limit(1);
  res.json({
    completed: !!req.user.onboardingCompleted,
    emailVerified: !!req.user.emailVerified,
    marketingDefault: marketingDefaultFor(req),
    marketingWordingVersion: MARKETING_WORDING_VERSION,
    accountPronouns: req.user.pronouns ?? null,
    // The account's own display name and a provider's first name, kept apart
    // (identity-flow Phase 2): a Google or Apple first name is never an
    // existing display name, so it must not displace the visitor's browser
    // name in the form.
    displayName: req.user.displayName ?? null,
    providerFirstName: req.user.firstName ?? null,
    draft: (row?.onboardingDraft as OnboardingDraft | null) ?? null,
    // A date already on an un-onboarded account was stored by support's
    // correction (launch Phase 14, increment 4); set-up keeps it, so the form
    // shows it rather than asking. A fresh account has none.
    dateOfBirth: row?.dateOfBirth ?? null,
  });
});

// Saves progress. A complete date under 18 is refused and nothing is written,
// not even the other fields (plan S4, S22): a draft is not a submission, so it
// records no refusal (launch Phase 14, increment 4).
router.put("/users/me/onboarding/draft", async (req: Request, res: Response) => {
  if (!requireVerified(req, res)) return;
  if (req.user.onboardingCompleted) {
    res.status(409).json({ error: "Onboarding is already complete." });
    return;
  }
  const draft = toDraft((req.body ?? {}) as DraftBody);
  const age = ageInYears(birthDateOf(draft));
  if (age != null && age < MINIMUM_AGE) {
    refuseUnderAge(res);
    return;
  }
  await db
    .update(usersTable)
    .set({ onboardingDraft: draft })
    .where(and(eq(usersTable.id, req.user.id), isNull(usersTable.onboardingCompletedAt)));
  res.json({ saved: true });
});

// Completes onboarding: every field in one write, the draft cleared, behind a
// fresh challenge (Turnstile tokens are single-use and live five minutes).
router.post("/users/me/onboarding", async (req: Request, res: Response) => {
  if (!requireVerified(req, res)) return;
  if (req.user.onboardingCompleted) {
    res.json({ completed: true });
    return;
  }
  const body = (req.body ?? {}) as DraftBody & { captchaToken?: unknown; legalAcceptance?: unknown };
  const draft = toDraft(body);

  // A date support stored when it corrected a mistyped one is the answer, and
  // whatever the form sends cannot replace it (launch Phase 14, increment 4).
  const [stored] = await db
    .select({ dateOfBirth: usersTable.dateOfBirth })
    .from(usersTable)
    .where(eq(usersTable.id, req.user.id))
    .limit(1);
  const dob = stored?.dateOfBirth ?? birthDateOf(draft);
  const age = ageInYears(dob);
  if (!dob || age == null) {
    res.status(400).json({ error: "Enter your date of birth.", field: "dateOfBirth" });
    return;
  }
  if (age < MINIMUM_AGE) {
    // A submitted date under 18 is a refusal recorded on the account, and the
    // date itself is not kept (launch Phase 14, increment 4; Q3). Nothing
    // else is destroyed (decisions.md, 2026-10-30): the unfinished-sign-up
    // clean-up removes the account at 30 days as before. The gate then admits
    // only signing out and asking for deletion, so set-up cannot be
    // resubmitted with another date.
    await db
      .update(usersTable)
      .set({ ageRefusedAt: new Date(), onboardingDraft: null })
      .where(and(eq(usersTable.id, req.user.id), isNull(usersTable.onboardingCompletedAt), isNull(usersTable.ageRefusedAt)));
    refuseUnderAge(res);
    return;
  }
  if (!draft.displayName) {
    res.status(400).json({ error: "Enter your name.", field: "displayName" });
    return;
  }
  const displayName = await sanitizeAndValidatePersonalName(draft.displayName);
  if (!displayName.ok) {
    res.status(400).json({ error: displayName.error, field: "displayName" });
    return;
  }
  if (!draft.pronouns) {
    res.status(400).json({ error: "Choose your pronouns.", field: "pronouns" });
    return;
  }
  const pronouns = await sanitizeAndValidatePronouns(draft.pronouns);
  if (!pronouns.ok) {
    res.status(400).json({ error: pronouns.error, field: "pronouns" });
    return;
  }
  // The handle the member left on the screen, judged before the challenge is
  // spent; claimed again under its lock inside the completion, where a race
  // lost since this check is reported the same way.
  if (draft.handle !== undefined) {
    const verdict = await judgeHandle(draft.handle, req.user.id);
    if (!verdict.ok) {
      res.status(400).json({ error: verdict.message, code: `HANDLE_${verdict.reason.toUpperCase()}`, field: "handle" });
      return;
    }
  }
  if (typeof draft.marketingOptIn !== "boolean") {
    res.status(400).json({ error: "marketingOptIn is required", field: "marketingOptIn" });
    return;
  }
  // Agreeing to the Terms and acknowledging the Privacy page is part of
  // set-up, checked against the current versions here, not trusted from the
  // form (launch Phase 14, increment 4).
  const acceptance = checkAcceptance(body.legalAcceptance);
  if (!acceptance.ok) {
    res.status(400).json({ error: acceptance.error, code: acceptance.code, field: "legalAcceptance" });
    return;
  }
  const token = typeof body.captchaToken === "string" ? body.captchaToken : "";
  const ip = ipFromRequest(req);
  if (!token || !(await verifyCaptcha(token, ip === "unknown" ? undefined : ip))) {
    res.status(400).json({ error: "The challenge didn't pass. Try it again.", code: "CAPTCHA_FAILED" });
    return;
  }

  const now = new Date();
  const method = consentMethod(draft.marketingOptIn, marketingDefaultFor(req));
  const userId = req.user.id;
  class HandleLost extends Error {}
  try {
    await db.transaction(async (tx) => {
      const completed = await tx
        .update(usersTable)
        .set({
          dateOfBirth: dob,
          displayName: displayName.value,
          pronouns: pronouns.value,
          marketingConsentAt: now,
          marketingConsentMethod: method,
          marketingConsentWordingVersion: MARKETING_WORDING_VERSION,
          onboardingCompletedAt: now,
          onboardingDraft: null,
        })
        .where(and(eq(usersTable.id, userId), isNull(usersTable.onboardingCompletedAt), isNull(usersTable.ageRefusedAt)))
        .returning({ id: usersTable.id, email: usersTable.email });
      // The acceptance is recorded only with the completion it belongs to.
      if (completed.length > 0) {
        // The handle (launch Phase 6, increment 5): the member's own choice, or
        // the suggestion from their display name when they left none.
        if (draft.handle !== undefined) {
          const claimed = await claimHandle(userId, draft.handle, { mode: "first", tx, now });
          if (!claimed.ok) throw new HandleLost(claimed.message);
        } else {
          await assignFirstHandle(userId, displayName.value, tx, now);
        }
        await recordLegalAcceptance(tx, userId, now);
        // The sign-up answer as both starting list choices (launch Phase 12,
        // Q2: 1), with their history, in the same transaction as the record of
        // that answer, so the two cannot disagree at birth.
        await writeSignupChoices(tx, userId, method !== "declined", now, MARKETING_WORDING_VERSION);
        // The welcome (launch Phase 12, increment 3): queued here, only when this
        // transaction completed onboarding, so there is exactly one per account
        // and none if the completion rolls back.
        await queueWelcomeEmail(tx, { id: userId, email: completed[0]!.email, displayName: displayName.value });
      }
    });
  } catch (err) {
    if (!(err instanceof HandleLost)) throw err;
    res.status(400).json({ error: err.message, code: "HANDLE_TAKEN", field: "handle" });
    return;
  }

  res.json({ completed: true });
});

export default router;
