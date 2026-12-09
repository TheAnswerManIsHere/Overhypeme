/**
 * @purpose The closed registry of every email kind the site sends and the one class each belongs to (launch Phase 12, increment 1; plan *Every email has a class*): account mail is always sent (subject to the suspension rule), list mail only while the recipient's choice for its topic is on, invite mail unless the address has blocked it. `sendEmail`'s `kind` is typed to this registry's keys, so an email cannot be added without classifying it.
 * @subsystem accounts-auth
 */
import type { EmailListTopic } from "@workspace/db/schema";

export type EmailClass =
  | { class: "account" }
  | { class: "list"; topic: EmailListTopic }
  | { class: "invite" };

const ACCOUNT = { class: "account" } as const;

export const EMAIL_KINDS = {
  email_verification: ACCOUNT,
  email_change_verification: ACCOUNT,
  /** Issue #1717: the account's current address is told a change was requested. */
  email_change_requested: ACCOUNT,
  /** Issue #1717: the code that confirms an email change from inside the Profile card. */
  email_change_code: ACCOUNT,
  password_reset: ACCOUNT,
  review_result: ACCOUNT,
  billing_payment_action: ACCOUNT,
  billing_renewal_reminder: ACCOUNT,
  billing_card_updated: ACCOUNT,
  access_revoked: ACCOUNT,
  account_suspended: ACCOUNT,
  account_reinstated: ACCOUNT,
  account_deletion_scheduled: ACCOUNT,
  account_deletion_cancelled: ACCOUNT,
  support_request: ACCOUNT,
  support_ack: ACCOUNT,
  /** Sent once when onboarding completes, whatever the marketing answer (Q4: 1). */
  welcome: ACCOUNT,
  /**
   * Launch Phase 9, increment 2: a member's item hidden while a report is
   * reviewed, and the outcome; delivered to a suspended account too.
   */
  report_owner_notice: ACCOUNT,
  /** A legal reporter who left an address is told the outcome (Q10: 1). */
  report_outcome: ACCOUNT,
  /** Sign in as a member (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 5): the request and the Allow's confirmation. */
  support_access_request: ACCOUNT,
  support_access_approved: ACCOUNT,
  admin_fact_notify: ACCOUNT,
  admin_dispute_notify: ACCOUNT,
  admin_abandoned_email_alert: ACCOUNT,
  admin_fraud_warning: ACCOUNT,
  admin_ncmec_alert: ACCOUNT,
  fact_of_the_day: { class: "list", topic: "fact_of_the_day" },
  /** No sender until after launch (Q3: 1); classified so the list exists when one does. */
  product_news: { class: "list", topic: "product_news" },
  share_invite: { class: "invite" },
  /** Launch Phase 13, increment 4: an admin's Seed invite, one per person (Q8: 1). */
  seed_invite: { class: "invite" },
} as const satisfies Record<string, EmailClass>;

export type EmailKind = keyof typeof EMAIL_KINDS;

/**
 * The class a queued job is judged by. A kind this release does not know (a
 * job with no kind, or one a later release wrote) is account mail, as today's
 * `effectiveEmailKind` handling treats it (plan: "Legacy queue rows with no
 * kind … are treated as account mail").
 */
export function emailClassOf(kind: string | null | undefined): EmailClass {
  if (kind && Object.prototype.hasOwnProperty.call(EMAIL_KINDS, kind)) return EMAIL_KINDS[kind as EmailKind];
  return ACCOUNT;
}
