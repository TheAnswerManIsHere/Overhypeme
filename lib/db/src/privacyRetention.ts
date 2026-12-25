/**
 * @purpose The Privacy page's "How long we keep it" table, as data: each public row names the database tables (`retentionSchedule.ts`) and the stores outside the database it speaks for, so a test can fail when a store of personal data has no row, and the legal-page generator renders the table from here (launch Phase 14, increment 6b; plan increment 6, "The Privacy page's table is rendered from the schedule").
 * @subsystem data-lifecycle
 *
 * Two rules every row keeps (plan, increment 6):
 * - It promises only what a running mechanism or a provider's published
 *   terms support. Where a provider's period depends on an account plan or a
 *   setting the repository cannot show, the row states the longest that
 *   provider allows ("up to"), which stays true whatever the setting.
 * - A provider with no published period is named "under that provider's own
 *   terms", never given a number.
 *
 * The evidence for each store outside the database is the 2026-11-19
 * working-notes comment on Issue #1030 (code lines and provider pages).
 *
 * Changing a row's words changes the rendered Privacy text, so the legal
 * generator's version lock makes the change carry a new Privacy version.
 */

/** A copy of personal data held outside the app's database. */
export interface OffDatabaseStore {
  holds: string;
  period: string;
  mechanism: "app job" | "provider setting" | "provider default" | "provider terms";
}

export const OFF_DATABASE_STORES: Readonly<Record<string, OffDatabaseStore>> = {
  "media-backup": {
    holds: "copies of stored photos, Overhypes and pictures, and a full database dump in each restore point",
    period: "a copy stays while any retained restore point includes it: about 7 days after it is removed from live storage (restore points are kept 7 days, mediaBackup/config.ts BACKUP_RETENTION_DAYS), and the latest complete restore point is kept until a newer one replaces it (mediaBackup/expiry.ts)",
    mechanism: "app job",
  },
  "database-restore": {
    holds: "the database's point-in-time restore history",
    period: "7 days on Replit Core, up to 28 on Pro (replit-platform.md)",
    mechanism: "provider setting",
  },
  "server-logs": {
    holds: "the app's request and error logs",
    period: "30 days (replit-platform.md, Logs)",
    mechanism: "provider default",
  },
  "worker-logs": {
    holds: "the Cloudflare Worker's logs: the address and time of share-preview and image requests",
    period: "3 days on Workers Free, at most 7",
    mechanism: "provider default",
  },
  sentry: {
    holds: "error reports, page-speed samples, feedback sent through its button",
    period: "errors up to 90 days by plan; performance samples up to 13 months on its largest plan",
    mechanism: "provider default",
  },
  "google-analytics": {
    holds: "visits and steps, with a random identifier",
    period: "2 or 14 months, the property's setting",
    mechanism: "provider setting",
  },
  posthog: {
    holds: "visits and steps, with a random identifier",
    period: "1 year on the Free plan this project is on (billing overview, 2026-11-20); 2 years on pay-as-you-go",
    mechanism: "provider default",
  },
  "fal-classifier-photo": {
    holds: "a member's photo, for the upload safety check",
    period: "1 hour (X-Fal-Object-Lifecycle-Preference); the request is not kept (X-Fal-Store-IO: 0)",
    mechanism: "provider setting",
  },
  "fal-member-reference": {
    holds: "a copy of a member's photo (a friend's, or the member's own), for drawing one AI Image",
    period: "recorded before it is sent and deleted once its AI Image is ready or has failed (a friend's photo: when the photo is cleaned up), within minutes of the account's deletion or the photo's takedown; set to expire after 3 days in any case (vendorCleanup.ts, MEMBER_REFERENCE_UPLOAD_LIFECYCLE)",
    mechanism: "app job",
  },
  "fal-enlargement-source": {
    holds: "a copy of a member's finished AI Image, for enlarging it (\"Max it\")",
    period: "recorded before it is sent and deleted once the larger version is ready or has failed; set to expire after 1 day in any case (enlargements/recipe.ts, ENLARGEMENT_UPLOAD_LIFECYCLE)",
    mechanism: "app job",
  },
  "fal-generated": {
    holds: "generated pictures and the requests that made them",
    period: "pictures 30 days; request history 90 days (falRetention.ts)",
    mechanism: "provider setting",
  },
  openai: {
    holds: "text sent for writing aids and checks, a photo in some checks",
    period: "up to 30 days (OpenAI's API data controls)",
    mechanism: "provider default",
  },
  resend: {
    holds: "sent emails and their delivery logs",
    period: "30 days (Resend)",
    mechanism: "provider default",
  },
  stripe: {
    holds: "payments and the customer record",
    period: "under Stripe's own terms, including after an account closes where the law requires",
    mechanism: "provider terms",
  },
  "project-arachnid": {
    holds: "uploaded images, for matching against known child sexual abuse material",
    period: "under the Canadian Centre for Child Protection's own terms",
    mechanism: "provider terms",
  },
  cloudflare: {
    holds: "IP addresses and requests, bot-check results, and the routing of email sent to our addresses",
    period: "under Cloudflare's own terms",
    mechanism: "provider terms",
  },
  "support-mailbox": {
    holds: "emails people send to legal@, privacy@, copyright@ and support@overhype.me, and a copy of every contact-page message (sent to support@), forwarded to the site's Gmail mailbox",
    period: "kept in the mailbox until deleted by hand; no automatic deletion and no rule",
    mechanism: "provider terms",
  },
  "sign-in-providers": {
    holds: "what a member approves in Google's or Apple's sign-in screen",
    period: "under Google's or Apple's own terms",
    mechanism: "provider terms",
  },
};

export interface PrivacyRetentionRow {
  /** The "Information" cell, in plain words. */
  information: string;
  /** The "How long" cell. */
  howLong: string;
  /** The database tables (retentionSchedule.ts keys) and off-database stores (OFF_DATABASE_STORES keys) the row speaks for. */
  covers: readonly string[];
}

export const PRIVACY_RETENTION_ROWS: readonly PrivacyRetentionRow[] = [
  {
    information: "Your account",
    howLong: "Until you delete it. Deletion takes effect 14 days after you ask, so you can change your mind; an open payment dispute delays it until the dispute is settled",
    covers: ["users", "account_deletion_requests", "activity_feed", "user_fact_preferences", "image_prompt_attempts", "legal_acceptances", "user_sign_in_identities", "email_list_choices", "email_list_choice_history", "email_address_tokens"],
  },
  {
    information: "Your old handles",
    howLong: "30 days after you change your handle, so links to the old one still reach your page, then deleted. If our staff replace a handle, that record is kept",
    covers: ["handle_history"],
  },
  {
    information: "An email address that bounced, reported our email as spam, or asked for no more invites",
    howLong: "Kept, as the address and the reason only, so we keep honouring it, even after an account that used the address is deleted",
    covers: ["email_suppressions"],
  },
  {
    information: "The name and email address we invited to join",
    howLong: "Until the invite expires or is cancelled, then 30 days more if you don't join, then deleted. If you join, they are kept with the invite while your account exists; your account holds the name and address you signed up with",
    covers: ["seed_invites"],
  },
  {
    information: "An account that never finished signing up",
    howLong: "Once it is 30 days old it is scheduled for deletion and we email you; it is deleted 14 days later unless you choose to keep it. An account you choose to keep is then kept like any other",
    covers: ["users"],
  },
  {
    information: "Sign-in sessions and sign-in links",
    howLong: "Removed once they expire (a session 7 days after its last use; a sign-in or password link when its time runs out; a Google or Apple sign-in step after 10 minutes), and when your account is deleted",
    covers: ["sessions", "email_verification_tokens", "password_reset_tokens", "oauth_pending_states", "pending_sign_in_identities"],
  },
  {
    information: "Photos, Overhypes and pictures you delete",
    howLong: "Removed 30 days after you delete them. Our backups keep them about 7 more days after that; if newer backups fail, the latest complete backup is kept until a newer one replaces it",
    covers: ["overhypes", "upload_image_metadata", "picture_copies", "user_ai_images", "share_intents", "media-backup"],
  },
  {
    information: "A photo of someone else you upload for an AI Image",
    howLong: "Used for that one AI Image only and never kept in your photos. Deleted once the AI Image is ready, or 24 hours after you upload it if you never finish; an AI Image already being drawn may finish first. The copy given to fal.ai for drawing is deleted at the same time and expires after 3 days in any case. Our backups keep it about 7 more days, under the same backup rule",
    covers: ["upload_image_metadata", "fal-member-reference", "media-backup"],
  },
  {
    information: "A photo of someone else you choose from your photos for an AI Image",
    howLong: "Stays in your photos until you delete it, like any of your photos. The copy given to fal.ai for drawing is deleted once the AI Image is ready or has failed, and expires after 3 days in any case",
    covers: ["upload_image_metadata", "image_prompt_attempts", "fal-member-reference"],
  },
  {
    information: "An AI Image or photo you max",
    howLong: "Its larger version is kept with the AI Image or photo and deleted with it, under the same rules. Each Overhype you made from it gets a larger version too, kept with the Overhype and deleted with it. The copy given to fal.ai to enlarge it is deleted once the larger version is ready or has failed, and expires after 1 day in any case. A note of each AI Image or photo you maxed is kept so your allowance counts it, until your account is deleted",
    covers: ["picture_enlargements", "overhype_enlargements", "fal-enlargement-source"],
  },
  {
    information: "Your own photo, when you make an AI Image of yourself or your pet",
    howLong: "Stays in your photos until you delete it. The copy given to fal.ai for drawing is deleted once the AI Image is ready or has failed, and expires after 3 days in any case. We keep a note that each copy was deleted, which stops naming your account when your account is deleted",
    covers: ["upload_image_metadata", "image_prompt_attempts", "fal-member-reference", "vendor_file_cleanups"],
  },
  {
    information: "Your photos, Overhypes and pictures when your account is deleted",
    howLong: "Removed when the deletion takes effect, then kept in our backups about 7 more days, under the same backup rule",
    covers: ["overhypes", "upload_image_metadata", "user_ai_images", "media-backup"],
  },
  {
    information: "Facts you submitted",
    howLong: "Kept in the catalogue after you leave, credited to \"a former member\"",
    covers: ["facts", "pending_reviews"],
  },
  {
    information: "Comments, votes and reactions",
    howLong: "Kept without your name after you leave; deleted if we remove your account for abuse",
    covers: ["comments", "external_links", "reactions", "heat_events"],
  },
  {
    information: "Your searches",
    howLong: "90 days",
    covers: ["search_history"],
  },
  {
    information: "What your use of AI costs us, and any alert we get about it",
    howLong: "13 months for each picture, and 35 days for everything else. Both are removed when your account is deleted",
    // The AI cost record's detail (launch Phase 11) is held to this promise
    // and shorter: 120 days, and its request id removed at the purge.
    covers: ["user_generation_costs", "ai_cost_records", "ai_account_costs", "ai_spend_alerts"],
  },
  {
    information: "Payment records",
    howLong: "While your account exists. Stripe keeps its own record of each payment under its terms; records of payment notices are kept 90 days",
    covers: ["membership_entitlements", "credit_ledger", "credit_purchases", "credit_movement_causes", "entitlement_source_disputes", "membership_history", "stripe_checkout_request_ledger", "stripe_processed_events", "stripe_webhook_audit", "stripe_check_items", "stripe"],
  },
  {
    information: "Messages you send to support",
    howLong: "Our record is kept until your account is deleted, or kept to answer a request you made without an account. Each message also arrives in our mailbox as an email, and that copy is kept until we delete it, as are emails you send to our addresses",
    covers: ["support_requests", "support-mailbox"],
  },
  {
    information: "Your confirmation that you know the person in a friend's photo, have their permission and that they're 18 or older (or have a pet's owner's permission)",
    howLong: "3 years from the day you made that AI Image, even if your account, the picture or the fact is deleted first; it holds your account id, the picture, which confirmation and its wording, never the photo",
    covers: ["someone_permission_events"],
  },
  {
    information: "Records of how each picture was made",
    howLong: "Kept indefinitely, including the account and email address that made it, so a picture can be traced if it is misused",
    covers: ["image_provenance", "image_generation_requests"],
  },
  {
    information: "Abuse limits (your IP address, account, session or an email address you entered)",
    howLong: "While a limit's window runs, which is at most a day (the daily upload limit), then removed within about a day after it ends; a scrambled form of your IP address for preview pictures, 30 days",
    covers: ["rate_limit_counters", "transient_renders"],
  },
  {
    information: "Emails we send you",
    howLong: "Our record of each email is removed 30 days after it was queued. Our email provider, Resend, keeps sent emails and their logs for 30 days",
    covers: ["async_jobs", "resend"],
  },
  {
    information: "Records of what our staff did",
    howLong: "Kept; a staff member's name is removed when their account is deleted",
    covers: [
      "admin_actions", "support_access_grants", "support_viewings", "tier_feature_permission_audit", "retired_settings_capture", "fact_taxonomy_runs", "fact_readings", "fact_gags", "fact_gag_examples", "fact_gag_descriptions", "example_face_masks",
      "prompt_recipe_versions", "prompt_recipe_promotions", "comparison_sets", "comparison_panels",
      "comparison_cells", "comparison_picks", "comparison_runs", "comparison_reservations",
      "vendor_cost_entries", "vendor_cost_shares", "cost_ledger_changes",
    ],
  },
  {
    information: "Database backups",
    howLong: "Up to 28 days in our hosting provider's restore history, to restore the service after a fault; copies inside our own backups follow the backup rule above",
    covers: ["database-restore", "media-backup"],
  },
  {
    information: "Server and edge logs",
    howLong: "Up to 30 days in our hosting provider's logs, and up to 7 days in our Cloudflare Worker's logs",
    covers: ["server-logs", "worker-logs"],
  },
  {
    information: "Network and security records at Cloudflare (your IP address, requests, bot checks, and the routing of email you send us)",
    howLong: "Under Cloudflare's own terms",
    covers: ["cloudflare"],
  },
  {
    information: "Emails you send to our addresses (legal@, privacy@, copyright@, support@)",
    howLong: "Kept in our mailbox until we delete them",
    covers: ["support-mailbox"],
  },
  {
    information: "Error reports (Sentry)",
    howLong: "Up to 90 days; page-speed samples up to 13 months",
    covers: ["sentry"],
  },
  {
    information: "Visit statistics (Google Analytics and PostHog)",
    howLong: "Up to 14 months in Google Analytics and up to 2 years in PostHog",
    covers: ["google-analytics", "posthog"],
  },
  {
    information: "Your photo, when we check it for safety at upload",
    howLong: "fal.ai is asked to delete it within an hour and not to keep the request. Photos checked before we put this in place follow fal.ai's account settings",
    covers: ["fal-classifier-photo"],
  },
  {
    information: "Pictures made by AI, at fal.ai",
    howLong: "For an AI Image, made from a photo of you, your pet or someone else, we delete the request and the pictures it made at fal.ai once the AI Image is ready or has failed. Other pictures: fal.ai is asked to delete each picture after 30 days and keeps its request for up to 90 days. Pictures made before we put this in place follow fal.ai's account settings. We keep our own copy as described above",
    covers: ["fal-generated"],
  },
  {
    information: "Text and images sent to OpenAI",
    howLong: "Up to 30 days, under OpenAI's API data controls",
    covers: ["openai"],
  },
  {
    information: "Images checked against known child sexual abuse material, and sign-ins through Google or Apple",
    howLong: "Under the Canadian Centre for Child Protection's, Google's and Apple's own terms",
    covers: ["project-arachnid", "sign-in-providers"],
  },
  {
    information: "Reports you make, and reports about what you post",
    howLong: "A report is kept as the record of what we decided, after the item and accounts it names are gone. If you report something as a picture of you, a minor or copyright, the name and email you give are deleted 3 years after we close it. A copy of reported material kept to handle the report is deleted 30 days after a matter about a picture of someone closes, and 12 months after a copyright matter closes, unless another open report still needs it",
    covers: ["content_reports", "content_restrictions", "preservation_claims", "handling_copies", "report_match_hashes"],
  },
  {
    information: "When we agree that an AI Image of someone else shows them without their permission",
    howLong: "A short code calculated from the photo file (a hash, which cannot recreate the photo or recognise a face), so the same photo cannot be used again to make an AI Image of someone else, kept while the removal stands and deleted when it is reversed. A note that making AI Images of other people was turned off on the account that made it, and when it was restored, kept as the record of what we did until the account is deleted",
    covers: ["someone_else_refused_photos", "someone_else_account_restrictions"],
  },
  {
    information: "Copyright notices, counter-notices and strikes",
    howLong: "A notice, a counter-notice and a strike are kept as the record of what we removed and restored, and of an account's repeat-infringer standing. The name, email, postal address, telephone and signature in a notice or a counter-notice are deleted 3 years after the matter closes",
    covers: ["copyright_notices", "copyright_counter_notices", "copyright_strikes"],
  },
  {
    information: "Child-safety evidence and reports",
    howLong: "As long as the law requires, and longer if we must preserve it",
    covers: ["quarantined_overhypes", "ncmec_reports", "ncmec_safety_audit_log"],
  },
];

/** Escapes a cell for a Markdown table. */
function cell(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

/** The table as Markdown, for the Privacy page's `{{retention-table}}` line. */
export function renderPrivacyRetentionTable(rows: readonly PrivacyRetentionRow[] = PRIVACY_RETENTION_ROWS): string {
  return [
    "| Information | How long |",
    "|---|---|",
    ...rows.map((r) => `| ${cell(r.information)} | ${cell(r.howLong)} |`),
  ].join("\n");
}
