/**
 * The admin-action record's vocabulary (plan PLAN_FACT_LIFECYCLE_REBUILD.md 1I
 * and 3C; PLAN_ADMIN_USERS_SUPPORT.md, "History recording"): one value per
 * kind of admin action on a fact, a review or a member. Written by
 * recordAdminAction (api-server lib/adminActions.ts) into admin_actions.action;
 * read by Phase 3's History tab. A new mutation adds its value here and records
 * it in the same change.
 */
export const ADMIN_ACTION_VALUES = [
  // Moderation
  "provisional_approval",
  "wording_edit",
  "duplicate_check",
  "reading_requested",
  "reading_approval",
  "humor_note_save",
  "hashtags_save",
  "gag_approval",
  "back_to_gags",
  "test_renders_requested",
  "approve_for_production",
  "reject",
  // Classification
  "classification_edit",
  "classification_rerun",
  // A live fact
  "fact_edit",
  "publish",
  "discard",
  "deactivate",
  "reactivate",
  "delete",
  // Gags (in moderation and on a live fact)
  "gag_create",
  "gag_save",
  "gag_discard",
  "gag_remove",
  "gag_render_approval",
  // A gag's one-line description written or reviewed (Issue #1331)
  "gag_description_review",
  "gag_ideas_requested",
  "gag_renders_requested",
  "render_delete",
  // Imports
  "import",
  // A member's Overhype or photo taken down (image-surface audit R9, #875)
  "content_takedown",
  // Launch Phase 9, increment 2: a report decided on the Reports page, a
  // restriction lifted, the one audited view of a minor report, and its
  // hand-off to child safety or release. None destroys content.
  "report_upheld",
  "report_dismissed",
  "report_assess_view",
  "report_child_safety",
  "report_not_child_safety",
  "restriction_lifted",
  // An identical copy of an upheld intimate image restricted when it arrived (#1635); the system acts, no admin
  "known_copy_restricted",
  // A friend's photo, increment 4: an upheld "that's me" report on a Someone
  // Else picture switched Someone Else off for its uploader, and David's
  // restore that switches it back on.
  "someone_else_account_restricted",
  "someone_else_account_restored",
  // What child safety governed, destroyed by reports upkeep once every case's
  // evidence is destroyed and no open matter claims it (Issue #1636). The
  // one report-side action that destroys content; written by the system.
  "child_safety_disposal",
  // Launch Phase 9, increment 3: a copyright notice entered by hand, a
  // counter-notice entered, accepted or rejected, sent by post, a court action
  // reported, and the restoration that voids the strike.
  "copyright_notice_entered",
  "copyright_counter_entered",
  "copyright_counter_accepted",
  "copyright_counter_rejected",
  "copyright_counter_posted",
  "copyright_court_action",
  "copyright_restored",
  // A missed Stripe event replayed from the admin Billing page (Issue #1244)
  "stripe_event_replayed",
  // A run of the automatic check against Stripe, scheduled or started by an admin (launch Phase 10, increment 4)
  "stripe_check_run",
  // One repair from Stripe of a finding of that check: an attempt row before, an outcome row after; by the check itself or an admin (launch Phase 10, increment 4b)
  "stripe_check_repair",
  // An apply of the approved launch catalogue to one Stripe account, from admin
  // Billing's Offers (Phase 17, Plan 2, B5): who, which account and mode, and
  // every change it made in Stripe.
  "stripe_catalogue_applied",
  // A look's site-wide sample set from an engine-evaluation picture (launch Phase 7, increment 6)
  "look_sample_set",
  // An admin change to a member, from Admin → Users (PLAN_ADMIN_USERS_SUPPORT.md,
  // increment 1). Each is written in the change's own transaction and names
  // the member (admin_actions.subject_member_id). A change a domain history
  // already records with its actor (membership grants, credit adjustments,
  // handle reassignment) is not repeated here.
  "member_edit",
  "member_email_verified",
  "member_date_of_birth_corrected",
  "member_suspended",
  "member_admitted",
  "member_unsuspended",
  "member_deletion_purge_now",
  "member_deletion_cancelled",
  // A repair a member's re-check against Stripe applied for them, written in
  // the repair's own transaction and naming the admin who started the
  // re-check (PLAN_ADMIN_USERS_SUPPORT.md, increment 2).
  "member_stripe_repair",
  // An admin ended a membership record whose Stripe object this account does
  // not have (Issue #1820), in the ending's own transaction; no
  // membership_history row is written for it.
  "member_membership_record_ended",
  // The Sign-in and Email and support tabs (PLAN_ADMIN_USERS_SUPPORT.md,
  // increment 3), each in the change's own transaction. An email is recorded
  // as queued, never as delivered; an email choice is switched off only.
  "member_password_reset_sent",
  "member_verification_sent",
  "member_signed_out_everywhere",
  "member_sign_in_throttle_cleared",
  "member_email_choice_off",
] as const;

export type AdminAction = (typeof ADMIN_ACTION_VALUES)[number];
