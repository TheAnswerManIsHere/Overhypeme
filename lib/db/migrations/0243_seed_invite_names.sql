-- Seed invites carry the invitee's name (#1600; docs/plans/PLAN_INVITE_NAMES_PREFILL.md,
-- approved by David 2026-12-18). EXPAND only: two nullable columns, each its own
-- statement with IF NOT EXISTS, because the runner rolls a whole statement back
-- on a duplicate-column error and then records the migration as applied, so a
-- combined ADD of two columns could leave one missing for good. No backfill:
-- an invite sent before this change keeps null names (its link still works,
-- email-only pre-fill; a resend asks the admin for names). Null also means an
-- admission row (nobody typed a name) or names cleared by the retention job.
-- Names are required on a new send by the route and sendSeedInvite, not by a
-- column constraint, because those three null cases are legitimate.
-- Unbounded, like users.first_name / last_name: the name rule bounds a name at
-- 50 visible characters, which in some scripts is far more than 100 code units,
-- so a length here could refuse a name sign-up accepts.
-- Forward-only: a code rollback leaves the columns in place.
ALTER TABLE seed_invites ADD COLUMN IF NOT EXISTS first_name varchar;
--> statement-breakpoint
ALTER TABLE seed_invites ADD COLUMN IF NOT EXISTS last_name varchar;
