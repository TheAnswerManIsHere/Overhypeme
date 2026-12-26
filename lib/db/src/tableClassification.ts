/**
 * @purpose The one committed classification of every table in the public schema — product data, configuration, runtime state, or one of the excluded classes — and, for each configuration table, which columns the code, an admin, or the runtime owns.
 * @subsystem data-lifecycle
 *
 * Launch Phase 3, increment 3 (#770; plan docs/plans/PLAN_PHASE3_DATA_ENVIRONMENTS.md
 * §3). What it is for:
 *
 *   - the config diff (artifacts/api-server/scripts/config-diff.ts) compares the
 *     configuration tables of an existing database against a freshly built one,
 *     and reads from here which differences are a missing seed (code-owned), an
 *     operator's setting (admin-owned) or noise (runtime-owned);
 *   - the boot-preservation test sets every admin-owned column, reboots, and
 *     reads it back;
 *   - a test fails when a table exists that this file does not name, or a
 *     configuration table has a column no owner claims, so a table or column
 *     added later cannot slip past the diff.
 *
 * Classes:
 *   - `product`  — users and what they make. Disposable before launch (the
 *                  2026-08-28 decision), never seeded, never diffed.
 *   - `config`   — decisions about how the system behaves. Code-owned values
 *                  must come from a migration or a boot seed; admin-owned
 *                  values are an operator's to set and no boot may overwrite.
 *   - `runtime`  — counters, caches, heartbeats, logs and audit trails the
 *                  system writes for itself.
 *   - `excluded` — the four row classes the 2026-08-28 decision keeps out of
 *                  "disposable" (excludedClassesInventory.ts reads them):
 *                  sessions and auth state, non-terminal jobs, child-safety
 *                  records, and payment records.
 */

export type TableClass = "product" | "config" | "runtime" | "excluded";

export type ExcludedClass = "sessions" | "jobs" | "childSafety" | "payments";

export interface ConfigOwnership {
  /** Columns that identify a row; a row missing from a fresh build is a missing seed. */
  key: readonly string[];
  /** Set by migrations, seeds or boot reconciliation; a difference is a gap in code. */
  code: readonly string[];
  /** An operator's to set; no boot overwrites them. A difference is an operator setting. */
  admin: readonly string[];
  /** Timestamps and bookkeeping; ignored. */
  runtime: readonly string[];
  /**
   * An admin-owned column that is admin-owned only on the rows a SQL predicate
   * selects; on every other row the code owns it. (Its one user, the engines
   * table's endpoint_id, went with that table in migration 0138; the
   * mechanism and its tests remain.)
   */
  adminOnlyWhere?: Readonly<Record<string, string>>;
  /**
   * An admin can create rows here, not only change them: a row the target
   * holds and code does not produce is then an operator's setting, not a
   * missing seed. The entitlement grid: toggling a cell upserts its row.
   */
  adminMayAddRows?: boolean;
}

export type TableEntry =
  | { class: "product" | "runtime" }
  | { class: "excluded"; excluded: ExcludedClass }
  | { class: "config"; columns: ConfigOwnership };

export const TABLE_CLASSIFICATION: Readonly<Record<string, TableEntry>> = {
  // ── Configuration ─────────────────────────────────────────────────────────
  admin_config: {
    class: "config",
    columns: {
      key: ["key"],
      // Seeded by migrations and ensureSchema() with ON CONFLICT DO NOTHING.
      code: ["data_type", "label", "description", "min_value", "max_value", "is_public"],
      // PATCH /admin/config/:key writes value and value_label.
      admin: ["value", "value_label"],
      runtime: ["updated_at", "updated_by_id"],
    },
  },
  feature_flags: {
    class: "config",
    // The feature registry, written by migrations only.
    columns: { key: ["key"], code: ["display_name", "description"], admin: [], runtime: ["created_at"] },
  },
  look_styles: {
    class: "config",
    // Seeded by migration 0057 onward; no admin route writes it.
    columns: {
      key: ["id"],
      code: ["label", "description", "prompt_suffix", "prompt_suffix_reference", "preview_image_path", "sort_order", "is_active", "members_only"],
      admin: [],
      runtime: ["created_at", "updated_at"],
    },
  },
  tier_feature_permissions: {
    class: "config",
    // The entitlement grid's old home: emptied by migration 0222 (launch
    // Phase 13, increment 6) once the grid moved into code
    // (featureAccess.ts, ENTITLEMENT_GRID); nothing reads or writes it, and
    // the table is dropped in a later release.
    columns: { key: ["tier", "feature_key"], code: ["enabled"], admin: [], runtime: ["updated_at"] },
  },

  // ── Runtime state ─────────────────────────────────────────────────────────
  entitlement_grid_revision: { class: "runtime" },
  fal_pricing_cache: { class: "runtime" },
  feature_permissions_migration_log: { class: "runtime" },
  rate_limit_counters: { class: "runtime" },
  // Picture files still to delete after their rows went (migration 0174, Issue #1304).
  stored_file_deletions: { class: "runtime" },
  reference_research_cache: { class: "runtime" },
  tier_feature_permission_audit: { class: "runtime" },
  // Settings and grid rows retired into code, with their values (0222).
  retired_settings_capture: { class: "runtime" },
  transient_renders: { class: "runtime" },
  worker_lane_heartbeats: { class: "runtime" },
  // The daily maintenance run's record (0185, launch Phase 14 increment 7).
  maintenance_runs: { class: "runtime" },
  // Which fact Fact of the Day sent on each New York day (0195, launch Phase 12 increment 2).
  fact_of_the_day_sends: { class: "runtime" },
  email_webhook_events: { class: "runtime" },
  share_link_open_days: { class: "runtime" },
  // Someone Else permission events (0204; plan PLAN_FRIEND_PHOTO_PROTECTIONS.md,
  // intent 6): an audit trail of each tick, kept 3 years (Q47: 1).
  someone_permission_events: { class: "runtime" },
  // Engine cleanup of a member's photo (0215; plan PLAN_FRIEND_PHOTO_PROTECTIONS.md,
  // intent 8): each copy at the image engine, until it is deleted there.
  vendor_file_cleanups: { class: "runtime" },
  // The health-transition record (0228; plan PLAN_PHASE18_SEED.md, increment 2):
  // each change of the operational-health verdict, kept 30 days.
  health_transitions: { class: "runtime" },
  // The delivery checks' current results (0238; plan PLAN_OPS_CANARY.md):
  // one row per check, current state only.
  delivery_check_results: { class: "runtime" },
  item_status_records: { class: "product" },

  // ── Excluded classes ──────────────────────────────────────────────────────
  sessions: { class: "excluded", excluded: "sessions" },
  email_verification_tokens: { class: "excluded", excluded: "sessions" },
  password_reset_tokens: { class: "excluded", excluded: "sessions" },
  oauth_pending_states: { class: "excluded", excluded: "sessions" },
  // A provider sign-in waiting on "Sign in and connect it" or "Create" (0183, Issue #846).
  pending_sign_in_identities: { class: "excluded", excluded: "sessions" },
  // Sign in as a member (0221, plan PLAN_ADMIN_USERS_SUPPORT.md increment 5):
  // a viewing holds an admin's parked session; a grant holds link tokens.
  support_access_grants: { class: "excluded", excluded: "sessions" },
  support_viewings: { class: "excluded", excluded: "sessions" },
  async_jobs: { class: "excluded", excluded: "jobs" },
  // The fold's reversal record (0147): names gags by this environment's ids.
  fact_gag_fold_archive: { class: "excluded", excluded: "jobs" },
  // An admin's test renders of a Reel (0251, prototype #2235): paid requests, each naming fal's receipt.
  reel_takes: { class: "excluded", excluded: "jobs" },
  reel_readings: { class: "excluded", excluded: "jobs" },
  // The video gags those takes belong to (0256): dev site only.
  reel_gags: { class: "excluded", excluded: "jobs" },
  // Scheduled destructive work (launch Phase 5, 0117): copied elsewhere, a
  // request would purge an account there.
  account_deletion_requests: { class: "excluded", excluded: "jobs" },
  ncmec_reports: { class: "excluded", excluded: "childSafety" },
  ncmec_safety_audit_log: { class: "excluded", excluded: "childSafety" },
  quarantined_overhypes: { class: "excluded", excluded: "childSafety" },
  // Launch Phase 9, increment 2 (0202): reports (some about minors, with
  // legal reporters' contact details), what they keep hidden, the claims on
  // reported material and its handling copies. Never copied between
  // environments: a report outlives what it names and copying one would
  // restrict or preserve material that is not there.
  content_reports: { class: "excluded", excluded: "childSafety" },
  content_restrictions: { class: "excluded", excluded: "childSafety" },
  report_match_hashes: { class: "excluded", excluded: "childSafety" },
  preservation_claims: { class: "excluded", excluded: "childSafety" },
  handling_copies: { class: "excluded", excluded: "childSafety" },
  // A friend's photo, increment 4 (0218): an upheld "that's me" report's
  // consequences hang off a report, which is never copied.
  someone_else_account_restrictions: { class: "excluded", excluded: "childSafety" },
  someone_else_refused_photos: { class: "excluded", excluded: "childSafety" },
  // Launch Phase 9, increment 3: copyright notices, counter-notices and
  // strikes hang off a report, which is never copied, and name real people.
  copyright_notices: { class: "excluded", excluded: "childSafety" },
  copyright_counter_notices: { class: "excluded", excluded: "childSafety" },
  copyright_strikes: { class: "excluded", excluded: "childSafety" },
  entitlement_source_disputes: { class: "excluded", excluded: "payments" },
  membership_entitlements: { class: "excluded", excluded: "payments" },
  credit_ledger: { class: "excluded", excluded: "payments" },
  credit_purchases: { class: "excluded", excluded: "payments" },
  credit_movement_causes: { class: "excluded", excluded: "payments" },
  membership_history: { class: "excluded", excluded: "payments" },
  membership_leases: { class: "excluded", excluded: "payments" },
  stripe_checkout_request_ledger: { class: "excluded", excluded: "payments" },
  stripe_processed_events: { class: "excluded", excluded: "payments" },
  stripe_webhook_audit: { class: "excluded", excluded: "payments" },
  // The check against Stripe's worklist and coverage (launch Phase 10, increment 4).
  stripe_check_items: { class: "excluded", excluded: "payments" },
  stripe_check_coverage: { class: "excluded", excluded: "payments" },

  // ── Product data ──────────────────────────────────────────────────────────
  activity_feed: { class: "product" },
  admin_actions: { class: "product" },
  fact_readings: { class: "product" },
  comments: { class: "product" },
  comparison_cells: { class: "product" },
  comparison_panels: { class: "product" },
  comparison_picks: { class: "product" },
  comparison_reservations: { class: "product" },
  comparison_runs: { class: "product" },
  comparison_sets: { class: "product" },
  external_links: { class: "product" },
  fact_taxonomy_runs: { class: "product" },
  fact_gags: { class: "product" },
  fact_gag_examples: { class: "product" },
  example_face_masks: { class: "product" },
  fact_gag_descriptions: { class: "product" },
  fact_hashtags: { class: "product" },
  facts: { class: "product" },
  hashtags: { class: "product" },
  // Image tracing (PLAN_IMAGE_TRACING.md): how each picture was made. Product
  // data like the pictures it describes; it outlives them by design.
  image_generation_requests: { class: "product" },
  // The AI cost record (launch Phase 11): what the platform spends, which the
  // system writes for itself; none of it is configuration or a person's work.
  ai_cost_records: { class: "runtime" },
  ai_cost_daily_totals: { class: "runtime" },
  ai_cost_days: { class: "runtime" },
  ai_account_costs: { class: "runtime" },
  ai_spend_alerts: { class: "runtime" },
  ai_deleted_account_returns: { class: "runtime" },
  server_starts: { class: "runtime" },
  cost_recording_observations: { class: "runtime" },
  provider_daily_bills: { class: "runtime" },
  revenue_daily_totals: { class: "runtime" },
  cost_source_reads: { class: "runtime" },
  vendor_cost_entries: { class: "product" },
  vendor_cost_shares: { class: "product" },
  cost_ledger_changes: { class: "product" },
  image_prompt_attempts: { class: "product" },
  image_provenance: { class: "product" },
  overhypes: { class: "product" },
  pending_reviews: { class: "product" },
  // The prompt tuner (PLAN_PROMPT_TUNER.md): admin-authored prompt wording and
  // its promotions, product data like the comparison sets that test it. Not
  // config: a version is never edited, and which one is live is a promotion's
  // history, not a setting copied between environments.
  prompt_recipe_promotions: { class: "product" },
  prompt_recipe_versions: { class: "product" },
  reactions: { class: "product" },
  search_history: { class: "product" },
  share_intents: { class: "product" },
  // What heated each fact (0200, launch Phase 6): facts.heat is derived from it.
  heat_events: { class: "product" },
  // Handles let go of (0203, launch Phase 6): redirects, holds, the change limit.
  handle_history: { class: "product" },
  legal_acceptances: { class: "product" },
  // Google and Apple identities connected to an account (0183, Issue #846).
  user_sign_in_identities: { class: "product" },
  support_requests: { class: "product" },
  email_list_choices: { class: "product" },
  email_list_choice_history: { class: "product" },
  email_address_tokens: { class: "product" },
  email_suppressions: { class: "product" },
  // Seed invites an admin sent (0209, launch Phase 13, increment 4).
  seed_invites: { class: "product" },
  upload_image_metadata: { class: "product" },
  user_ai_images: { class: "product" },
  picture_enlargements: { class: "product" },
  overhype_enlargements: { class: "product" },
  // Screen-size copies of pictures (0241; Issue #2017): published copies are derived product data; attempts
  // and the per-kind conversion gate are this environment's own working state.
  picture_copies: { class: "product" },
  picture_copy_attempts: { class: "runtime" },
  picture_copy_conversion: { class: "runtime" },
  user_fact_preferences: { class: "product" },
  user_generation_costs: { class: "product" },
  users: { class: "product" },
};

/** The configuration tables and their column ownership, in a stable order. */
export function configTables(): Array<[string, ConfigOwnership]> {
  return Object.entries(TABLE_CLASSIFICATION)
    .flatMap(([t, e]) => (e.class === "config" ? [[t, e.columns] as [string, ConfigOwnership]] : []))
    .sort(([a], [b]) => a.localeCompare(b));
}
