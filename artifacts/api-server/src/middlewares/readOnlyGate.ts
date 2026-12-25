/**
 * @purpose Read-only mode's one gate (launch Phase 16, increment 4, plan design D): while the switch is on, refuses every state-changing request a visitor or member makes on purpose, with one code the web app recognises, by one classification table that names every state-changing route as refused or allowed. Admin routes and signing in are let through before the switch is looked up, so David can always turn it off.
 * @subsystem operations
 */
import type { Request, Response, NextFunction } from "express";
import { apiPath, isStateChanging, matcher, type RouteKey } from "./requireEligibleActor";
import { isReadOnly, READ_ONLY_CODE, READ_ONLY_MESSAGE } from "../lib/readOnlyMode";

/**
 * Every state-changing route outside `/admin`, with what read-only mode does
 * to it and why. A route a router declares that is missing here fails CI
 * (`phase16.readOnlyMode.test.ts`), so a new write is a visible decision.
 * Every `/admin/...` route is allowed by the prefix rule below and the test
 * checks each one is behind `requireAdmin`.
 */
/** `beforeLookup`: let through without reading the switch, so it can always be turned off. */
export const READ_ONLY_ROUTES: Readonly<Record<RouteKey, { allowed: boolean; why: string; beforeLookup?: true }>> = {
  // Signing in and out, and recovering a sign-in (plan D: "signing in and out").
  "POST /auth/local-login": { allowed: true, why: "signing in", beforeLookup: true },
  "POST /auth/logout": { allowed: true, why: "signing out", beforeLookup: true },
  // Signing in with Google or Apple stays open; the callback itself refuses a
  // first sign-in, which would create the account (Q3: 1; routes/auth.ts, ReadOnlySignupError).
  "POST /callback/apple": { allowed: true, why: "signing in with Apple (a first sign-in, which creates the account, is refused in the callback)", beforeLookup: true },
  "POST /auth/dev-admin-login": { allowed: true, why: "signing in (dev admin)", beforeLookup: true },
  "POST /auth/forgot-password": { allowed: true, why: "recovering a sign-in, so an admin can reach the switch", beforeLookup: true },
  "POST /auth/reset-password": { allowed: true, why: "recovering a sign-in, so an admin can reach the switch", beforeLookup: true },
  // Behind real admin privilege, checked in the handler.
  "POST /auth/toggle-admin-mode": { allowed: true, why: "admin only", beforeLookup: true },
  "POST /ai/tokenize-enrichment": { allowed: true, why: "admin only (requireAdmin)" },
  // Background jobs keep running (Q3: 1); each needs the cron secret.
  "POST /jobs/fact-of-the-day": { allowed: true, why: "background job" },
  "POST /jobs/data-retention": { allowed: true, why: "background job" },
  "POST /jobs/maintenance": { allowed: true, why: "background job" },
  // Personalising stays up: these render an image and write nothing.
  "POST /render-preview": { allowed: true, why: "renders a personalised image; writes nothing" },
  "POST /render-download": { allowed: true, why: "renders a personalised image; writes nothing" },
  // Bookkeeping a page or a share makes on its own (plan D: not a database freeze).
  "POST /users/me/search-history": { allowed: true, why: "bookkeeping a search makes" },
  "POST /activity-feed/mark-read": { allowed: true, why: "bookkeeping opening the activity feed makes" },
  "POST /facts/:factId/share": { allowed: true, why: "the share count opening the share sheet bumps" },
  "POST /fact-views": { allowed: true, why: "the seen list a page records as facts are shown (Issue #1616)" },
  "POST /fact-views/returning-pick": { allowed: true, why: "reads which fact the returning-visitor strip offers; writes nothing" },
  "POST /share-intents": { allowed: true, why: "the record of which way an Overhype was shared" },
  // Undoing harm the pause must not make worse: the deletion job keeps running
  // (Q3: 1), and a buyer back from Stripe has already paid.
  "POST /users/me/deletion/cancel": { allowed: true, why: "keeps an account the still-running deletion job would remove" },
  // A change's emailed link works during a pause, so stopping one must too (Issue #2083).
  "POST /users/me/email-change/cancel": { allowed: true, why: "keeps the address an account already has; the change's link still works while paused" },
  "POST /stripe/checkout/confirm": { allowed: true, why: "confirms a purchase already paid for" },
  // Stripe keeps renewing while paused, so a member can still stop paying.
  "POST /stripe/subscription/cancel": { allowed: true, why: "stops a subscription Stripe keeps renewing while paused" },
  "POST /stripe/portal": { allowed: true, why: "opens Stripe's billing page, where a member can cancel or fix payment" },
  // Q7: 1 — the contact form keeps working, so a member can reach a person during a pause.
  "POST /support/contact": { allowed: true, why: "a support request (Q7: 1)" },
  // Launch Phase 9, increment 2: a legal report is a legal notice and is
  // taken whatever the site's state; an ordinary report waits.
  "POST /reports/legal": { allowed: true, why: "a legal report (intimate image, a minor, copyright)" },
  "POST /reports": { allowed: false, why: "an ordinary report: a member action" },
  // Launch Phase 9, increment 3: a copyright counter-notice is a legal notice,
  // taken whatever the site's state, like the report intake.
  "POST /copyright/counter-notice/lookup": { allowed: true, why: "reads which notice a counter-notice link names" },
  "POST /copyright/counter-notice": { allowed: true, why: "a copyright counter-notice (a legal notice)" },
  "PUT /users/me/handle": { allowed: false, why: "changes a member's public handle and the address of their page" },
  // Q11: 1 — a member may save a name and pronouns, and nothing else (checked on the body below).
  "PATCH /users/me": { allowed: true, why: "a name and pronouns only (Q11); any other field is refused" },
  // Launch Phase 12: list email keeps going during a pause (background jobs run,
  // Q3: 1), so a member can still change whether they get it.
  // Unsubscribing by an email's link, and a mail client's one-click button:
  // mounted ahead of this gate (app.ts), listed here so the decision is visible.
  "POST /email/unsubscribe": { allowed: true, why: "stops list email by an email's link; the token is the authority (launch Phase 12)", beforeLookup: true },
  "POST /email/unsubscribe/one-click": { allowed: true, why: "a mail client's one-click unsubscribe (RFC 8058; launch Phase 12)", beforeLookup: true },
  "POST /email/unsubscribe/invites": { allowed: true, why: "blocks share invites by an invite's link; the token is the authority (launch Phase 12, increment 4)", beforeLookup: true },
  "PUT /users/me/email-choices": { allowed: true, why: "list email keeps sending during a pause, so a member can still stop it (launch Phase 12)" },
  // Sign in as a member (PLAN_ADMIN_USERS_SUPPORT.md, increment 5). Mounted
  // ahead of this gate (app.ts); the decision is recorded here. Stop always
  // works; the Allow checks the switch in its handler and refuses with this
  // gate's code. The viewing's confirm and Exit write only the viewing's own
  // rows and the operator's session, which the plan permits.
  "POST /support-access/allow": { allowed: true, why: "the member's Allow by an emailed link; refused in its handler while paused", beforeLookup: true },
  "POST /support-access/stop": { allowed: true, why: "ends access an admin was given; never paused", beforeLookup: true },
  "POST /support-viewing/confirm": { allowed: true, why: "starts a look-only viewing: its own row and parking the admin's session", beforeLookup: true },
  "POST /support-viewing/exit": { allowed: true, why: "ends a viewing and signs the admin back in", beforeLookup: true },

  // Refused: what visitors and members do on purpose.
  "POST /auth/register": { allowed: false, why: "creates an account" },
  "POST /auth/resend-verification": { allowed: false, why: "part of creating an account" },
  "POST /auth/set-password": { allowed: false, why: "changes an account" },
  "DELETE /auth/unlink-provider": { allowed: false, why: "changes an account" },
  "GET /link/:provider": { allowed: false, why: "links a sign-in provider to an account" },
  "POST /auth/pending-identity/cancel": { allowed: true, why: "drops a waiting sign-in; writes nothing an account holds", beforeLookup: true },
  "POST /auth/connect-proof": { allowed: false, why: "part of linking a sign-in provider to an account" },
  "POST /auth/pending-identity/connect": { allowed: false, why: "links a sign-in provider to an account" },
  "POST /auth/pending-identity/create": { allowed: false, why: "creates an account" },
  "PUT /users/me/onboarding/draft": { allowed: false, why: "account set-up" },
  "POST /users/me/onboarding": { allowed: false, why: "account set-up" },
  "POST /users/me/legal-acceptance": { allowed: false, why: "account set-up: agreeing to the current Terms (launch Phase 14)" },
  "POST /users/me/deletion": { allowed: false, why: "schedules an account deletion" },

  "PATCH /users/me/notifications": { allowed: false, why: "changes a profile setting" },
  "POST /users/me/profile-image": { allowed: false, why: "changes a profile" },
  "DELETE /users/me/profile-image": { allowed: false, why: "changes a profile" },
  "DELETE /users/me/uploads": { allowed: false, why: "deletes uploads" },
  "POST /users/me/uploads/restore": { allowed: false, why: "restores uploads" },
  "POST /users/me/uploads/confirm": { allowed: false, why: "records a photo's confirmation" },
  "POST /users/me/provider-picture-offer": { allowed: false, why: "copies Google's picture in as the member's photo" },
  "POST /users/me/recently-deleted/purge": { allowed: false, why: "permanently deletes content" },
  "DELETE /users/me/ai-images/:id": { allowed: false, why: "deletes an image" },
  "POST /users/me/ai-images/:id/restore": { allowed: false, why: "restores an image" },
  "POST /storage/upload-avatar": { allowed: false, why: "uploads a photo" },
  "POST /storage/upload-overhype": { allowed: false, why: "uploads a photo" },
  "POST /storage/:address": { allowed: false, why: "a photo sent to an upload address of an earlier release" },
  "POST /storage/prepare-heic": { allowed: false, why: "makes a photo ready to be uploaded" },
  "POST /ai/check-duplicate": { allowed: false, why: "part of submitting a fact" },
  "POST /ai/tokenize-fact": { allowed: false, why: "part of submitting a fact" },
  "POST /ai/suggest-hashtags": { allowed: false, why: "part of submitting a fact" },
  "POST /facts/submit-review": { allowed: false, why: "submits a fact" },
  "POST /facts/:factId/comments": { allowed: false, why: "posts a comment" },
  "PUT /reactions/:target/:targetId": { allowed: false, why: "reacts to a fact, Overhype, AI Image or comment" },
  "DELETE /comments/:id": { allowed: false, why: "deletes a member's own comment" },
  "POST /overhypes": { allowed: false, why: "makes an Overhype" },
  "POST /facts/:factId/member-pictures": { allowed: false, why: "makes an AI picture, spending 1 Hy" },
  "POST /member-pictures/photo-check": { allowed: false, why: "runs the paid person-or-pet check on a photo" },
  "DELETE /overhypes/:slug": { allowed: false, why: "deletes an Overhype" },
  "PATCH /overhypes/:slug/visibility": { allowed: false, why: "changes who can see an Overhype" },
  "PATCH /ai-images/:slug/visibility": { allowed: false, why: "changes who can see an AI Image" },
  "POST /ai-images/:slug/redo": { allowed: false, why: "returns an AI Image for 1 Hy, using the month's redo" },
  "POST /ai-images/:slug/max": { allowed: false, why: "starts \"Max it\": an unpaid AI enlargement of an AI Image" },
  "POST /overhypes/:slug/max": { allowed: false, why: "starts \"Max it\" from an Overhype: an unpaid AI enlargement of its AI Image or photo, or its free redraw" },
  "POST /users/me/uploads/subject-check": { allowed: false, why: "queues the paid person-or-pet check on a photo" },
  "POST /overhypes/:slug/restore": { allowed: false, why: "restores an Overhype" },
  "POST /share/invite": { allowed: false, why: "sends an invitation email" },
  "POST /share/opened": { allowed: false, why: "counts an opened shared link; a count lost while paused is harmless" },
  "POST /invite/open": { allowed: true, why: "reads what a Seed invite link shows and keeps its token for the sign-up; the route records no open while paused" },
  "POST /stripe/checkout": { allowed: false, why: "starts a purchase" },
  "POST /stripe/credit-pack/checkout": { allowed: false, why: "starts a purchase" },

  "POST /stripe/subscription/reactivate": { allowed: false, why: "changes a subscription" },
  "POST /stripe/subscription/switch-plan": { allowed: false, why: "changes a subscription" },
};

/** The profile fields a member may save while read-only mode is on (Q11: 1). */
export const READ_ONLY_PROFILE_FIELDS: readonly string[] = ["displayName", "pronouns"];

const allowedKeys = (Object.keys(READ_ONLY_ROUTES) as RouteKey[]).filter((k) => READ_ONLY_ROUTES[k].allowed);
const isAllowed = matcher(allowedKeys);
const isBeforeLookup = matcher(allowedKeys.filter((k) => READ_ONLY_ROUTES[k].beforeLookup));
const isNameSave = matcher(["PATCH /users/me"]);

/** A profile save names only the fields Q11 allows. */
function isNameOnlyProfileSave(req: Request): boolean {
  const body = req.body as Record<string, unknown> | undefined;
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const keys = Object.keys(body);
  return keys.length > 0 && keys.every((k) => READ_ONLY_PROFILE_FIELDS.includes(k));
}

function refuse(res: Response): void {
  res.status(503).json({ error: READ_ONLY_MESSAGE, code: READ_ONLY_CODE });
}

export async function readOnlyGate(req: Request, res: Response, next: NextFunction): Promise<void> {
  const path = apiPath(req);
  if (path === null) return next();
  const requested = req.method.toUpperCase();
  const method = requested === "HEAD" ? "GET" : requested;
  if (!isStateChanging(method, path)) return next();
  // Admin routes and signing in never wait on the switch, so it can always be turned off.
  if (/^\/admin(\/|$)/i.test(path) || isBeforeLookup(method, path)) return next();
  if (!(await isReadOnly())) return next();
  if (isNameSave(method, path)) return isNameOnlyProfileSave(req) ? next() : refuse(res);
  if (isAllowed(method, path)) return next();
  refuse(res);
}
