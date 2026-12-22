import { sql } from "drizzle-orm";
import { type AnyPgColumn, boolean, check, date, index, jsonb, numeric, pgTable, pgEnum, serial, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/pg-core";

export const membershipTierEnum = pgEnum("membership_tier", ["unregistered", "registered", "legendary"]);

// Every account, whatever its sign-in method (email and password, Google,
// Apple). Replit Auth, which this table was first created for, is retired.
export const usersTable = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  email: varchar("email").unique(),
  pendingEmail: varchar("pending_email"),
  // Used for billing (Stripe customer name on invoices). Distinct from
  // displayName, which is a public-facing display alias. These should reflect
  // the user's legal name.
  firstName: varchar("first_name"),
  lastName: varchar("last_name"),
  displayName: varchar("display_name"),
  // The member's public handle, their creator page's address `/@handle`
  // (0203, launch Phase 6 increment 5). Stored lowercase, so the unique index
  // is unique without regard to case; 3-20 of a-z, 0-9, `_` and `.`, not
  // starting or ending with `_` or `.`. Null until onboarding assigns one: an
  // account with none has no page. Changes and holds: handle_history.
  handle: varchar("handle", { length: 20 }),
  profileImageUrl: varchar("profile_image_url"),
  // No automatic picture ever again (0164, plan PLAN_AVATAR_TAKEDOWN_AND_REMOVE.md,
  // Q16/Q17): set when the member removes their picture or an admin takes their
  // profile photo down. Only the Google copy reads it; a picture the member
  // chooses themselves is unaffected, and nothing clears it.
  noAutoPicture: boolean("no_auto_picture").notNull().default(false),
  // The same-site page a person registered from by email and password (0166,
  // plan PLAN_SIGNUP_RETURN.md, Issue #1203): written once at registration,
  // read and cleared when the registration email is verified, so set-up ends
  // back on that page. Null means no page: they land on their profile.
  signupReturnTo: text("signup_return_to"),
  passwordHash: varchar("password_hash"),
  googleLinked: boolean("google_linked").notNull().default(false),
  appleLinked: boolean("apple_linked").notNull().default(false),
  isAdmin: boolean("is_admin").notNull().default(false),
  adminNotifications: boolean("admin_notifications").notNull().default(true),
  disputeNotifications: boolean("dispute_notifications").notNull().default(true),
  // Who may make test-card purchases (0211, Issue #1604): an admin's explicit
  // choice, or null for "no one has chosen", which means "allowed if really an
  // admin". Read only through effectiveMayTestPurchase (api-server
  // lib/testPurchasePermission.ts). A plain account permission: never an input
  // to tier, role, entitlement or credits.
  mayTestPurchase: boolean("may_test_purchase"),
  // The lockout guard's purge reservation, and nothing else (plan S19).
  // Suspension never writes it.
  isActive: boolean("is_active").notNull().default(true),
  // Suspension (0120): set by an admin; the account cannot sign in or act.
  // The reason is shown to admins only. Catalogue content is untouched.
  suspendedAt: timestamp("suspended_at", { withTimezone: true }),
  suspendedReason: varchar("suspended_reason", { length: 500 }),
  suspendedBy: varchar("suspended_by").references((): AnyPgColumn => usersTable.id, { onDelete: "set null" }),
  stripeCustomerId: varchar("stripe_customer_id").unique(),
  membershipTier: membershipTierEnum("membership_tier").notNull().default("registered"),
  /**
   * The instant the stored `membership_tier` stops being valid in the absence of
   * new events — the horizon over the user's *whole* qualifying source set, not
   * one source's deadline. Null means no expiry (some qualifying source is
   * indefinitely valid, or the tier is already non-qualifying).
   *
   * Written by the same single derivation that writes `membership_tier`. The read
   * path enforces it (`effectiveTierExpr`), so grace expiry does not depend on a
   * scheduled job being healthy; the sweep only converges the stored tier.
   */
  membershipValidUntil: timestamp("membership_valid_until", { withTimezone: true }),
  /**
   * The start of the member's uninterrupted Legendary membership (migration
   * 0236; Phase 17 plan 2, C2): the redo's anniversary. Written only by the
   * single tier writer, beside `membership_tier`: set when the member becomes
   * Legendary, cleared when they stop; untouched while a change of source keeps
   * them Legendary. Null when not Legendary.
   */
  legendarySince: timestamp("legendary_since", { withTimezone: true }),
  // No default (launch Phase 5, 0114): null means "not chosen yet", and the
  // onboarding screen fills it. No account is assigned pronouns unseen.
  pronouns: varchar("pronouns", { length: 80 }),
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  /**
   * When the member last signed in with their password (0219, plan
   * PLAN_ADMIN_USERS_SUPPORT.md, increment 3), written with the session the
   * password sign-in creates. Null before that release: "not recorded".
   */
  lastPasswordSignInAt: timestamp("last_password_sign_in_at", { withTimezone: true }),
  // Onboarding (launch Phase 5, 0114): set once, when the one onboarding
  // screen is completed after verification. Null means the account is asked
  // at its next sign-in, and the verified-actor gate refuses its writes.
  onboardingCompletedAt: timestamp("onboarding_completed_at", { withTimezone: true }),
  // The half-finished form, so a reload resumes it. Cleared at completion.
  onboardingDraft: jsonb("onboarding_draft"),
  // True on an account that registered itself under the onboarding flow
  // (0118): the two sign-up paths set it, nothing else does. The never-
  // onboarded clean-up selects only these, 30 days after creation. No
  // default, so an account created before the flow, or by an admin, stays
  // null and is never selected.
  registeredUnderOnboarding: boolean("registered_under_onboarding"),
  // Age is derived from this at read time (18+), never stored as a flag. A
  // submitted date under 18 is never written here (launch Phase 14, increment 4).
  dateOfBirth: date("date_of_birth", { mode: "string" }),
  // When this account submitted a set-up form with a date under 18 (0162). The
  // account can then only sign out or ask for deletion, and set-up cannot be
  // resubmitted; the date itself is not stored. Null for everyone else.
  ageRefusedAt: timestamp("age_refused_at", { withTimezone: true }),
  // Marketing consent is a record, not a boolean: when, how it was given
  // ('default_checked' | 'ticked' | 'declined') and which wording was shown.
  marketingConsentAt: timestamp("marketing_consent_at", { withTimezone: true }),
  marketingConsentMethod: varchar("marketing_consent_method", { length: 20 }),
  marketingConsentWordingVersion: varchar("marketing_consent_wording_version", { length: 40 }),
  /** The account's own daily AI stop in USD (Issue #2071): null is the usual $10, 0 is no AI work. The name is from the older limit it replaced. */
  monthlyGenerationLimitOverrideUsd: numeric("monthly_generation_limit_override_usd", { precision: 10, scale: 4 }),
  /** When the account was verified as an adult by a provider (launch Phase 5, 0121). Read by nothing yet; separate from the date-derived 18+. */
  adultVerifiedAt: timestamp("adult_verified_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (t) => [
  uniqueIndex("UQ_users_handle").on(t.handle),
  check("users_handle_format_check", sql`${t.handle} IS NULL OR ${t.handle} ~ '^[a-z0-9][a-z0-9_.]{1,18}[a-z0-9]$'`),
  check(
    "users_marketing_consent_method_check",
    sql`${t.marketingConsentMethod} IS NULL OR ${t.marketingConsentMethod} IN ('default_checked', 'ticked', 'declined')`,
  ),
]);

export type UpsertUser = typeof usersTable.$inferInsert;
export type User = typeof usersTable.$inferSelect;

// The API server's session store (`artifacts/api-server/src/lib/auth.ts`).
// Replit Auth, which this table was first created for, is retired.
// userId is nullable — guest/anonymous sessions have no associated user.
// ON DELETE CASCADE: deleting a user automatically removes all their sessions.
export const sessionsTable = pgTable(
  "sessions",
  {
    sid: varchar("sid").primaryKey(),
    sess: jsonb("sess").notNull(),
    expire: timestamp("expire").notNull(),
    userId: varchar("user_id").references(() => usersTable.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("IDX_session_expire").on(table.expire),
    index("IDX_session_user_id").on(table.userId),
  ],
);

export const emailVerificationTokensTable = pgTable(
  "email_verification_tokens",
  {
    id: serial("id").primaryKey(),
    userId: varchar("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    pendingEmail: varchar("pending_email"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("IDX_evt_token_hash").on(table.tokenHash)],
);

export const passwordResetTokensTable = pgTable(
  "password_reset_tokens",
  {
    id: serial("id").primaryKey(),
    userId: varchar("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("IDX_prt_token_hash").on(table.tokenHash)],
);

// Persists OAuth PKCE state across server restarts so that a restart mid-flow
// does not cause an infinite redirect loop back to the provider.
export const oauthPendingStatesTable = pgTable(
  "oauth_pending_states",
  {
    state: varchar("state").primaryKey(),
    codeVerifier: text("code_verifier").notNull(),
    nonce: text("nonce").notNull(),
    returnTo: text("return_to").notNull().default("/"),
    isPopup: boolean("is_popup").notNull().default(false),
    // When set, the callback links the OAuth provider to this existing user
    // instead of creating/logging-in a new session.
    linkUserId: varchar("link_user_id").references(() => usersTable.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    // The hash of a per-journey value held in a cookie set when the journey
    // starts (0183, Issue #846): the callback refuses a journey finished in a
    // browser that did not start it. Null on a row written before 0183, which
    // is refused like an expired one.
    browserBindingHash: varchar("browser_binding_hash", { length: 64 }),
    // The journey is the "Sign in and connect it" step's sign-in (0183): an
    // unrecognised result leaves the person's pending identity in place.
    connectPending: boolean("connect_pending").notNull().default(false),
  },
  (table) => [index("IDX_oauth_pending_states_expires_at").on(table.expiresAt)],
);

/**
 * A Google or Apple identity connected to an account, keyed by the provider's
 * permanent subject (`sub`), never by email (0183, plan PLAN_LINKED_SIGN_IN.md).
 * `email` is a contact fact only. A disconnected row is kept so the email rule
 * never reattaches it; a row with a null subject records a provider disconnected
 * while it was still an unconverted legacy flag. `users.google_linked` /
 * `apple_linked` stay true exactly while the account has a connected identity of
 * that provider or is unconverted for it (lib/signInIdentities.ts).
 */
export const userSignInIdentitiesTable = pgTable(
  "user_sign_in_identities",
  {
    id: serial("id").primaryKey(),
    userId: varchar("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
    provider: varchar("provider", { length: 16 }).notNull(),
    subject: text("subject"),
    email: text("email"),
    connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
    disconnectedAt: timestamp("disconnected_at", { withTimezone: true }),
    lastSignInAt: timestamp("last_sign_in_at", { withTimezone: true }),
  },
  (table) => [
    check("usii_provider_chk", sql`${table.provider} IN ('google', 'apple')`),
    check("usii_subject_chk", sql`${table.subject} IS NOT NULL OR ${table.disconnectedAt} IS NOT NULL`),
    uniqueIndex("usii_provider_subject_uq").on(table.provider, table.subject).where(sql`${table.subject} IS NOT NULL`),
    index("usii_user_idx").on(table.userId),
  ],
);

/**
 * A provider sign-in that matched no account, held while the person chooses
 * "Sign in and connect it" or "Create a new account" (0183). Keyed by the hash
 * of a random token in an HTTP-only cookie in the browser that completed the
 * provider sign-in; consumed only by a completion that commits.
 */
export const pendingSignInIdentitiesTable = pgTable(
  "pending_sign_in_identities",
  {
    tokenHash: varchar("token_hash", { length: 64 }).primaryKey(),
    provider: varchar("provider", { length: 16 }).notNull(),
    subject: text("subject").notNull(),
    email: text("email"),
    emailVerified: boolean("email_verified").notNull().default(false),
    firstName: varchar("first_name"),
    lastName: varchar("last_name"),
    // Google's picture address, offered after a Create exactly as a sign-in offers it (Q28 → 1).
    pictureUrl: text("picture_url"),
    returnTo: text("return_to").notNull().default("/"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    check("psii_provider_chk", sql`${table.provider} IN ('google', 'apple')`),
    index("psii_expires_idx").on(table.expiresAt),
  ],
);
