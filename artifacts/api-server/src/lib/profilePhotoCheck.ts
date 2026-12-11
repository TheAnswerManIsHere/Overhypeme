/**
 * @purpose The Overhype photo check applied when a member chooses their profile photo (plan docs/plans/PLAN_PROFILE_PHOTO_CHECK.md, Issue #1826): read the photo's stored check, waiting a bounded time while it is pending, and word the refusal for a photo the check found unusable. Read only: it never asks for a check, so it never causes a paid call; a fresh upload's one check was admitted at upload (lib/userImageUpload.ts).
 * @subsystem accounts-auth
 */
import { readSubjectCheckWithAnalysis, type AnalysisVerdictFields, type StoredSubjectCheck } from "./photoSubjectCheck";

/**
 * The longest choosing a profile photo waits for its check. The check runs on
 * the fast job lane (a 2 s tick) and takes a few seconds; past this the photo
 * is accepted without a verdict, as when the check cannot run (Q2: 1).
 * `PROFILE_PHOTO_CHECK_WAIT_MS` overrides it: the API test runner sets 0,
 * because no job worker runs there to finish a check.
 */
export const PROFILE_PHOTO_CHECK_WAIT_MS = 30_000;
const POLL_MS = 500;

let waitOverrideForTest: number | null = null;
/** Tests: the wait, in ms, or null to go back to the environment's. */
export function __setProfileCheckWaitForTest(ms: number | null): void { waitOverrideForTest = ms; }

function waitMs(): number {
  if (waitOverrideForTest != null) return waitOverrideForTest;
  const raw = process.env["PROFILE_PHOTO_CHECK_WAIT_MS"];
  const n = raw == null || raw === "" ? NaN : Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : PROFILE_PHOTO_CHECK_WAIT_MS;
}

export type ProfilePhotoCheck =
  | { outcome: "passed" }
  | { outcome: "not_checked" }
  | { outcome: "refused"; analysis: AnalysisVerdictFields | null };

/**
 * The stored check of a photo being chosen as the profile photo: a person or
 * pet passes; an unusable verdict refuses; anything else (still pending at the
 * bound, failed, never checked) is accepted without a verdict (Q2: 1, Q3: 1).
 */
export async function awaitProfilePhotoCheck(objectPath: string, userId: string): Promise<ProfilePhotoCheck> {
  const deadline = Date.now() + waitMs();
  let read = await readSubjectCheckWithAnalysis(objectPath, userId);
  while (read.check.state === "pending" && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, Math.min(POLL_MS, Math.max(0, deadline - Date.now()))));
    read = await readSubjectCheckWithAnalysis(objectPath, userId);
  }
  return outcomeOf(read.check, read.analysis);
}

function outcomeOf(check: StoredSubjectCheck, analysis: AnalysisVerdictFields | null): ProfilePhotoCheck {
  if (check.state !== "checked") return { outcome: "not_checked" };
  return check.subject === "unusable" ? { outcome: "refused", analysis } : { outcome: "passed" };
}

const SAVED = " We've saved it in your Library, so you can still use it in a meme.";
const TRY = " Try a photo with one clear face, or a pet.";

/**
 * What a member reads when the photo they chose cannot be their profile
 * picture (Q5: 1, David's copy rewritten): the check's own reason, that a
 * just-uploaded photo was kept in their Library, and what to try instead. Its
 * own wording: the Overhype step's refusal is unchanged.
 */
export function profilePhotoRefusal(analysis: AnalysisVerdictFields | null, opts: { justUploaded: boolean }): string {
  if (analysis?.plainlyChild === true) {
    return "Sorry, we can't use this as your profile picture: it looks like it shows a child, and we only make pictures from photos of adults (or pets)."
      + (opts.justUploaded ? " We've saved it in your Library." : "")
      + " Try a photo of yourself.";
  }
  const reasons = (analysis?.warnings ?? []).map((w) => w.trim().replace(/[.\s]+$/, "")).filter(Boolean);
  const head = reasons.length
    ? `Sorry, we can't use this as your profile picture: ${reasons.join("; ")}.`
    : "Sorry, we can't use this as your profile picture.";
  return head + (opts.justUploaded ? SAVED : "") + TRY;
}
