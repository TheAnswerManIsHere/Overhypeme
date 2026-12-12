/**
 * @purpose The one onboarding screen's server side (launch Phase 5, plan S5, S8, S22): reads what the form starts from (the account's display name and a provider's first name kept apart), saves a half-finished form as a draft, and completes onboarding in one write — the display name (the shared name rule), date of birth (a submitted date under 18 recorded as a refusal on the account, the date not stored), agreement to the current Terms and Privacy page (recorded in legal_acceptances), pronouns, the sign-up answer for each mailing list (Issue #1535) and a fresh Turnstile challenge — for a verified account.
 * @subsystem accounts-auth
 */
import { writeSignupChoices, type SignupAnswers } from "../lib/emailChoices";
import { queueWelcomeEmail } from "../lib/welcomeEmail";
import { Router, type IRouter, type Request, type Response } from "express";
import { db } from "@workspace/db";
import { usersTable, EMAIL_LIST_TOPICS, type EmailListTopic } from "@workspace/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import { verifyCaptcha } from "../lib/captcha";
import { MINIMUM_AGE, ageInYears } from "../lib/eligibility";
import { checkAcceptance, recordLegalAcceptance } from "../lib/legalAcceptance";
import { ipFromRequest } from "../lib/transientRenderLog";
import { requireVerifiedAccount } from "../lib/verifiedAccount";
import { sanitizeAndValidatePersonalName, sanitizeAndValidatePronouns } from "../lib/validators/personalName";
import { assignFirstHandle, claimHandle, judgeHandle } from "../lib/handles";

const router: IRouter = Router();

import { LIST_WORDING_VERSION } from "../lib/listWording";

/** The mailing-list wording version (Issue #1535); defined in a module with no imports, re-exported here. */
export { LIST_WORDING_VERSION };

/**
 * Every list box's default (Q2: 1 of Issue #1535 applies it per box): ticked for a visitor Cloudflare places in the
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
  /** One answer per mailing list (Issue #1535). */
  listChoices?: unknown;
  /** The single box before Issue #1535: still read from a stored or autosaved draft, never at completion. */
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
  /** The answers so far, per list; a list not in it has not been touched. */
  listChoices?: Partial<Record<EmailListTopic, boolean>>;
}

/**
 * A draft's per-list answers, from either shape: the per-list map (only known
 * lists with a true/false answer kept), or the single box an older screen
 * saved, which answers every list (Issue #1535's settled call). The one reader
 * of both a stored draft and an incoming draft body, so an old tab's autosave
 * never erases a saved answer. Saving a draft records no consent.
 */
export function draftListChoices(raw: { listChoices?: unknown; marketingOptIn?: unknown }): Partial<Record<EmailListTopic, boolean>> | undefined {
  if (raw.listChoices && typeof raw.listChoices === "object" && !Array.isArray(raw.listChoices)) {
    const given = raw.listChoices as Record<string, unknown>;
    const out: Partial<Record<EmailListTopic, boolean>> = {};
    for (const topic of EMAIL_LIST_TOPICS) if (typeof given[topic] === "boolean") out[topic] = given[topic] as boolean;
    return Object.keys(out).length > 0 ? out : undefined;
  }
  if (typeof raw.marketingOptIn === "boolean") {
    const answer = raw.marketingOptIn;
    return Object.fromEntries(EMAIL_LIST_TOPICS.map((topic) => [topic, answer])) as Record<EmailListTopic, boolean>;
  }
  return undefined;
}

/**
 * The completion's per-list answers, strictly: a true/false answer for exactly
 * the registry's lists, or a reason it is refused. A missing or malformed
 * answer is never read as consent.
 */
export function completionListChoices(
  body: { listChoices?: unknown; listWordingVersion?: unknown },
): { ok: true; answers: Record<EmailListTopic, boolean> } | { ok: false; reload: boolean } {
  // An older screen still open in a browser sends the single box and no
  // wording version; its answer was given to other wording, so it is refused
  // with a reload rather than recorded under this one.
  if (body.listChoices === undefined || body.listWordingVersion !== LIST_WORDING_VERSION) return { ok: false, reload: true };
  const given = body.listChoices;
  if (!given || typeof given !== "object" || Array.isArray(given)) return { ok: false, reload: false };
  const keys = Object.keys(given);
  if (keys.length !== EMAIL_LIST_TOPICS.length) return { ok: false, reload: false };
  const answers = {} as Record<EmailListTopic, boolean>;
  for (const topic of EMAIL_LIST_TOPICS) {
    const v = (given as Record<string, unknown>)[topic];
    if (typeof v !== "boolean") return { ok: false, reload: false };
    answers[topic] = v;
  }
  return { ok: true, answers };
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
  const lists = draftListChoices(body);
  if (lists) draft.listChoices = lists;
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
  return requireVerifiedAccount(req, res, "This account cannot be set up now.");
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
  // A stored draft is read through the same function as an incoming one, so an
  // older single-box draft opens with its answer on every list.
  const stored = (row?.onboardingDraft as (OnboardingDraft & { marketingOptIn?: unknown }) | null) ?? null;
  let draft: OnboardingDraft | null = null;
  if (stored) {
    const { marketingOptIn: _legacy, listChoices: _raw, ...rest } = stored;
    const lists = draftListChoices(stored);
    draft = lists ? { ...rest, listChoices: lists } : rest;
  }
  const listDefault = marketingDefaultFor(req);
  res.json({
    completed: !!req.user.onboardingCompleted,
    emailVerified: !!req.user.emailVerified,
    marketingDefault: listDefault,
    // The mailing lists, in the registry's order, each with where its box
    // starts: the draft's answer, else the default (Issue #1535).
    lists: EMAIL_LIST_TOPICS.map((topic) => ({ topic, checked: draft?.listChoices?.[topic] ?? listDefault })),
    listWordingVersion: LIST_WORDING_VERSION,
    accountPronouns: req.user.pronouns ?? null,
    // The account's own display name and a provider's first name, kept apart
    // (identity-flow Phase 2): a Google or Apple first name is never an
    // existing display name, so it must not displace the visitor's browser
    // name in the form.
    displayName: req.user.displayName ?? null,
    providerFirstName: req.user.firstName ?? null,
    draft,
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
  const body = (req.body ?? {}) as DraftBody & { captchaToken?: unknown; legalAcceptance?: unknown; listWordingVersion?: unknown };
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
    res.status(400).json({ error: "Enter your date of birth.", memberMessage: "Enter your date of birth.", field: "dateOfBirth" });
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
    res.status(400).json({ error: "Enter your name.", memberMessage: "Enter your name.", field: "displayName" });
    return;
  }
  const displayName = await sanitizeAndValidatePersonalName(draft.displayName);
  if (!displayName.ok) {
    res.status(400).json({ error: displayName.error, memberMessage: displayName.error, field: "displayName" });
    return;
  }
  if (!draft.pronouns) {
    res.status(400).json({ error: "Choose your pronouns.", memberMessage: "Choose your pronouns.", field: "pronouns" });
    return;
  }
  const pronouns = await sanitizeAndValidatePronouns(draft.pronouns);
  if (!pronouns.ok) {
    res.status(400).json({ error: pronouns.error, memberMessage: pronouns.error, field: "pronouns" });
    return;
  }
  // The handle the member left on the screen, judged before the challenge is
  // spent; claimed again under its lock inside the completion, where a race
  // lost since this check is reported the same way.
  if (draft.handle !== undefined) {
    const verdict = await judgeHandle(draft.handle, req.user.id);
    if (!verdict.ok) {
      res.status(400).json({ error: verdict.message, memberMessage: verdict.message, code: `HANDLE_${verdict.reason.toUpperCase()}`, field: "handle" });
      return;
    }
  }
  const lists = completionListChoices(body);
  if (!lists.ok) {
    if (lists.reload) {
      // Nothing is written and the draft is kept, so the reloaded screen
      // starts from the answers already saved.
      res.status(400).json({ error: "This page has been updated. Reload it to finish setting up — your answers are saved.", memberMessage: "This page has been updated. Reload it to finish setting up — your answers are saved.", code: "ONBOARDING_RELOAD" });
    } else {
      res.status(400).json({ error: "Choose yes or no for each email list.", memberMessage: "Choose yes or no for each email list.", field: "listChoices" });
    }
    return;
  }
  // Agreeing to the Terms and acknowledging the Privacy page is part of
  // set-up, checked against the current versions here, not trusted from the
  // form (launch Phase 14, increment 4).
  const acceptance = checkAcceptance(body.legalAcceptance);
  if (!acceptance.ok) {
    res.status(400).json({ error: acceptance.error, memberMessage: acceptance.error, code: acceptance.code, field: "legalAcceptance" });
    return;
  }
  const token = typeof body.captchaToken === "string" ? body.captchaToken : "";
  const ip = ipFromRequest(req);
  if (!token || !(await verifyCaptcha(token, ip === "unknown" ? undefined : ip))) {
    res.status(400).json({ error: "The challenge didn't pass. Try it again.", code: "CAPTCHA_FAILED" });
    return;
  }

  const now = new Date();
  const listDefault = marketingDefaultFor(req);
  const answers = Object.fromEntries(
    EMAIL_LIST_TOPICS.map((topic) => [topic, consentMethod(lists.answers[topic], listDefault)]),
  ) as SignupAnswers;
  const userId = req.user.id;
  // A chosen handle is claimed first, under its lock, and nothing else is
  // written when it has gone since the check above.
  const refused = await db.transaction(async (tx) => {
    if (draft.handle !== undefined) {
      const claimed = await claimHandle(userId, draft.handle, { mode: "first", tx, now });
      if (!claimed.ok) return claimed;
    }
    const completed = await tx
      .update(usersTable)
      .set({
        dateOfBirth: dob,
        displayName: displayName.value,
        pronouns: pronouns.value,
        onboardingCompletedAt: now,
        onboardingDraft: null,
      })
      .where(and(eq(usersTable.id, userId), isNull(usersTable.onboardingCompletedAt), isNull(usersTable.ageRefusedAt)))
      .returning({ id: usersTable.id, email: usersTable.email });
    // The acceptance is recorded only with the completion it belongs to.
    if (completed.length > 0) {
      // The handle (launch Phase 6, increment 5): the suggestion from the
      // display name when the member left none of their own.
      if (draft.handle === undefined) await assignFirstHandle(userId, displayName.value, tx, now);
      await recordLegalAcceptance(tx, userId, now);
      // Each list's sign-up answer as its consent record and its starting
      // choice (Issue #1535), in the completion's own transaction, so neither
      // exists without the completion. The account's single-answer consent
      // columns are no longer written; they are frozen history.
      await writeSignupChoices(tx, userId, answers, now, LIST_WORDING_VERSION);
      // The welcome (launch Phase 12, increment 3): queued here, only when this
      // transaction completed onboarding, so there is exactly one per account
      // and none if the completion rolls back.
      await queueWelcomeEmail(tx, { id: userId, email: completed[0]!.email, displayName: displayName.value });
    }
    return null;
  });
  if (refused) {
    res.status(400).json({ error: refused.message, memberMessage: refused.message, code: `HANDLE_${refused.reason.toUpperCase()}`, field: "handle" });
    return;
  }

  res.json({ completed: true });
});

export default router;
