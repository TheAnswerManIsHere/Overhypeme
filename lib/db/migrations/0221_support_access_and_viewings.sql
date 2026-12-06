-- The support desk, increment 5 (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md,
-- approved by David 2026-12-05; "Data Model and Migration Impact", increment
-- 5's row, and "Sign in as a member"). EXPAND only: two new tables. No
-- backfill: nothing existed before to record.
--
-- support_access_grants: an administrator's request to look at a member's
-- account as them, the member's Allow (24 hours of access) and Stop. Tokens are
-- SHA-256 hashes. Removed with the member's account.
--
-- support_viewings: one viewing under a grant, its support credential (hash),
-- the admin session it parked while live, and how it ended. Removed with the
-- member's account.
--
-- Row states:
--   - every existing row of every existing table: untouched.
--   - a re-run: IF NOT EXISTS on every table, constraint and index; a no-op.
--
-- Rollback (by hand; the runner has no down step): redeploy the previous
-- release and leave both tables in place. No earlier code reads them, so a
-- support credential authenticates nothing under it, and an admin session
-- parked here stays out of `sessions`: that admin signs in again.

CREATE TABLE IF NOT EXISTS "support_access_grants" (
  "id" bigserial PRIMARY KEY,
  "member_id" varchar(255) NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "admin_id" varchar(255) REFERENCES "users"("id") ON DELETE SET NULL,
  "requested_at" timestamp with time zone NOT NULL DEFAULT now(),
  "request_expires_at" timestamp with time zone NOT NULL,
  "allow_token_hash" text NOT NULL,
  "approved_at" timestamp with time zone,
  "access_expires_at" timestamp with time zone,
  "stop_token_hash" text,
  "stopped_at" timestamp with time zone,
  "stopped_by" varchar(16),
  CONSTRAINT "support_access_grants_stopped_by_check"
    CHECK ("stopped_by" IS NULL OR ("stopped_by")::text = ANY (ARRAY['member'::text, 'replaced'::text]))
);

CREATE INDEX IF NOT EXISTS "IDX_support_access_grants_member" ON "support_access_grants" ("member_id", "requested_at");
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_support_access_grants_allow_token" ON "support_access_grants" ("allow_token_hash");
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_support_access_grants_stop_token" ON "support_access_grants" ("stop_token_hash");

CREATE TABLE IF NOT EXISTS "support_viewings" (
  "id" bigserial PRIMARY KEY,
  "grant_id" bigint NOT NULL REFERENCES "support_access_grants"("id") ON DELETE CASCADE,
  "member_id" varchar(255) NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "operator_id" varchar(255) REFERENCES "users"("id") ON DELETE SET NULL,
  "authorising_session_hash" text NOT NULL,
  "credential_hash" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "started_at" timestamp with time zone,
  "hard_end_at" timestamp with time zone,
  "ended_at" timestamp with time zone,
  "end_reason" varchar(32),
  "parked_session" jsonb,
  "parked_expire" timestamp,
  "restored_at" timestamp with time zone,
  CONSTRAINT "support_viewings_end_reason_check"
    CHECK ("end_reason" IS NULL OR ("end_reason")::text = ANY (ARRAY[
      'exit'::text, 'time'::text, 'not_confirmed'::text, 'member_stopped'::text, 'access_expired'::text,
      'deletion'::text, 'member_gone'::text, 'member_admin'::text, 'operator_not_admin'::text, 'session_revoked'::text]))
);

CREATE UNIQUE INDEX IF NOT EXISTS "UQ_support_viewings_credential" ON "support_viewings" ("credential_hash");
CREATE INDEX IF NOT EXISTS "IDX_support_viewings_member" ON "support_viewings" ("member_id", "created_at");
CREATE INDEX IF NOT EXISTS "IDX_support_viewings_operator" ON "support_viewings" ("operator_id");
