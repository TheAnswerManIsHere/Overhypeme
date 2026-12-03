-- Reports and restrictions (launch Phase 9, increment 2; plan
-- docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md, approved by David 2026-12-03;
-- Issue #1512). EXPAND only: four new tables, two widened CHECKs. The previous
-- release neither reads nor writes any of it.
--
-- Targets are named by (target_kind, target_key), never by a foreign key to
-- the content row: a report, a restriction, a claim and a handling copy all
-- outlive the content they name (Q13), and a SET NULL key would forget what
-- was reported. target_key is the content's own key as text:
--   meme      -> memes.id
--   overhype  -> user_ai_images.id (image_type 'member_picture')
--   photo     -> upload_image_metadata.object_path
--   fact      -> facts.id
--   comment   -> comments.id
-- People are foreign keys ON DELETE SET NULL, with a snapshot on the row.
--
-- Row-state matrix: every table is new, so every existing row is "no row";
-- nothing is backfilled and nothing is restricted by this migration. The two
-- CHECKs only gain a value, so no existing row can break them; each is rebuilt
-- unconditionally in the form PostgreSQL prints back.
--
-- Recovery: restore the previous code; it ignores the tables. The widened
-- CHECKs admit a value the previous code never writes.

CREATE TABLE IF NOT EXISTS "content_reports" (
  "id" bigserial PRIMARY KEY,
  "target_kind" varchar(10) NOT NULL,
  "target_key" text NOT NULL,
  -- Who owned the item and what it showed, as of intake.
  "target_snapshot" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "category" varchar(20) NOT NULL,
  -- "It's a picture of me": the "intimate or sexual" tick (Q2: 1).
  "intimate" boolean NOT NULL DEFAULT false,
  -- 'member' (ordinary categories, signed in and eligible) or 'legal'.
  "intake" varchar(10) NOT NULL,
  "reporter_user_id" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  -- Legal reporters' contact details, cleared 3 years after closure (Q13).
  "reporter_name" text,
  "reporter_email" text,
  "reporter_contact_cleared_at" timestamp with time zone,
  -- Keyed hashes, never the address itself: the abuse bounds and the
  -- false-report count per address.
  "reporter_address_hash" varchar(64),
  "reporter_network_hash" varchar(64),
  "details" text,
  -- The intimate-image request's elements (Product Intent 13) and any other
  -- form fields, as submitted.
  "form" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "status" varchar(20) NOT NULL DEFAULT 'open',
  -- Only intimate-image reports carry a time: 48 clock hours from receipt (Q3, Q6).
  "deadline_at" timestamp with time zone,
  "alerted_at" timestamp with time zone,
  "realerts_sent" integer NOT NULL DEFAULT 0,
  -- Known copies found at intake (intimate image): [{kind, key, why}].
  "known_copies" jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- Involves a minor: the one audited "view to assess" (Q12: 1).
  "assessed_at" timestamp with time zone,
  "assessed_by" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  -- The child-safety case this report was handed to, once accepted.
  "quarantine_id" bigint,
  "closed_at" timestamp with time zone,
  "closed_by" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  "resolution" varchar(30),
  "resolution_note" text,
  "reporter_notified_at" timestamp with time zone,
  "owner_notified_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE "content_reports" DROP CONSTRAINT IF EXISTS "content_reports_target_kind_chk";
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_target_kind_chk"
  CHECK (((target_kind)::text = ANY (ARRAY[('meme'::character varying)::text, ('overhype'::character varying)::text, ('photo'::character varying)::text, ('fact'::character varying)::text, ('comment'::character varying)::text])));
ALTER TABLE "content_reports" DROP CONSTRAINT IF EXISTS "content_reports_category_chk";
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_category_chk"
  CHECK (((category)::text = ANY (ARRAY[('spam'::character varying)::text, ('harassment'::character varying)::text, ('sexual_violent'::character varying)::text, ('minor'::character varying)::text, ('about_me'::character varying)::text, ('copyright'::character varying)::text, ('other'::character varying)::text])));
ALTER TABLE "content_reports" DROP CONSTRAINT IF EXISTS "content_reports_intake_chk";
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_intake_chk"
  CHECK (((intake)::text = ANY (ARRAY[('member'::character varying)::text, ('legal'::character varying)::text])));
ALTER TABLE "content_reports" DROP CONSTRAINT IF EXISTS "content_reports_status_chk";
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_status_chk"
  CHECK (((status)::text = ANY (ARRAY[('open'::character varying)::text, ('awaiting_handoff'::character varying)::text, ('closed'::character varying)::text])));

-- A member reports a given item once per category.
CREATE UNIQUE INDEX IF NOT EXISTS "uq_content_reports_member_once"
  ON "content_reports" ("reporter_user_id", "target_kind", "target_key", "category")
  WHERE reporter_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS "idx_content_reports_target" ON "content_reports" ("target_kind", "target_key");
CREATE INDEX IF NOT EXISTS "idx_content_reports_open" ON "content_reports" ("created_at") WHERE status <> 'closed';
CREATE INDEX IF NOT EXISTS "idx_content_reports_address" ON "content_reports" ("reporter_address_hash") WHERE reporter_address_hash IS NOT NULL;

-- One row per (target, cause). An item is restricted while any row is unlifted.
CREATE TABLE IF NOT EXISTS "content_restrictions" (
  "id" bigserial PRIMARY KEY,
  "target_kind" varchar(10) NOT NULL,
  "target_key" text NOT NULL,
  "cause" varchar(20) NOT NULL,
  "report_id" bigint REFERENCES "content_reports"("id") ON DELETE SET NULL,
  "placed_by" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  "placed_at" timestamp with time zone NOT NULL DEFAULT now(),
  "lifted_at" timestamp with time zone,
  "lifted_by" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  "lift_reason" text
);
ALTER TABLE "content_restrictions" DROP CONSTRAINT IF EXISTS "content_restrictions_target_kind_chk";
ALTER TABLE "content_restrictions" ADD CONSTRAINT "content_restrictions_target_kind_chk"
  CHECK (((target_kind)::text = ANY (ARRAY[('meme'::character varying)::text, ('overhype'::character varying)::text, ('photo'::character varying)::text, ('fact'::character varying)::text, ('comment'::character varying)::text])));
-- 'report': a report hid it (intimate image, involves a minor, or David confirmed);
-- 'member_threshold': three distinct members reported a comment;
-- 'known_copy': a confirmed copy of an intimate image;
-- 'child_safety': child safety accepted the hand-off (its disposition governs).
ALTER TABLE "content_restrictions" DROP CONSTRAINT IF EXISTS "content_restrictions_cause_chk";
ALTER TABLE "content_restrictions" ADD CONSTRAINT "content_restrictions_cause_chk"
  CHECK (((cause)::text = ANY (ARRAY[('report'::character varying)::text, ('member_threshold'::character varying)::text, ('known_copy'::character varying)::text, ('child_safety'::character varying)::text])));
CREATE INDEX IF NOT EXISTS "idx_content_restrictions_active"
  ON "content_restrictions" ("target_kind", "target_key") WHERE lifted_at IS NULL;
-- One active restriction per (target, cause, report): a repeated place is a no-op.
CREATE UNIQUE INDEX IF NOT EXISTS "uq_content_restrictions_active"
  ON "content_restrictions" ("target_kind", "target_key", "cause", (COALESCE("report_id", 0))) WHERE lifted_at IS NULL;

-- A durable claim placed at intake: the claimed material is not destroyed
-- while the claim is unsatisfied and unreleased. 'copy' is satisfied by a
-- handling copy; 'hold' (involves a minor) is satisfied by nothing and is
-- released only by David's decision.
CREATE TABLE IF NOT EXISTS "preservation_claims" (
  "id" bigserial PRIMARY KEY,
  "target_kind" varchar(10) NOT NULL,
  "target_key" text NOT NULL,
  "report_id" bigint REFERENCES "content_reports"("id") ON DELETE SET NULL,
  "kind" varchar(10) NOT NULL,
  -- Where the claimed material lives, recorded at intake so the claim still
  -- names it after the content row is gone (an account cascade, a purge):
  -- {"objectPaths": [...], "text": "...", "ownerId": "..."}.
  "material" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "satisfied_at" timestamp with time zone,
  -- The material was verifiably gone when the claim was placed.
  "unavailable_at" timestamp with time zone,
  "last_error" text,
  "released_at" timestamp with time zone,
  "released_by" varchar REFERENCES "users"("id") ON DELETE SET NULL
);
ALTER TABLE "preservation_claims" DROP CONSTRAINT IF EXISTS "preservation_claims_kind_chk";
ALTER TABLE "preservation_claims" ADD CONSTRAINT "preservation_claims_kind_chk"
  CHECK (((kind)::text = ANY (ARRAY[('copy'::character varying)::text, ('hold'::character varying)::text])));
CREATE INDEX IF NOT EXISTS "idx_preservation_claims_blocking"
  ON "preservation_claims" ("target_kind", "target_key")
  WHERE released_at IS NULL AND satisfied_at IS NULL AND unavailable_at IS NULL;

-- A copy of reported material, readable only through admin handling.
CREATE TABLE IF NOT EXISTS "handling_copies" (
  "id" bigserial PRIMARY KEY,
  "claim_id" bigint NOT NULL REFERENCES "preservation_claims"("id") ON DELETE RESTRICT,
  "report_id" bigint REFERENCES "content_reports"("id") ON DELETE SET NULL,
  "target_kind" varchar(10) NOT NULL,
  "target_key" text NOT NULL,
  -- Picture bytes under the restricted prefix, or the text itself.
  "object_path" text,
  "content_type" varchar(60),
  "text_content" text,
  -- Who owned the item when the copy was made.
  "owner_snapshot" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  -- Empty while the matter is open; set at closure on the Q13 schedule.
  "expires_at" timestamp with time zone,
  -- Child safety accepted a hand-off about the same item: its disposition
  -- governs this copy, which no ordinary path reads or releases.
  "child_safety_quarantine_id" bigint,
  "destroyed_at" timestamp with time zone,
  CONSTRAINT "handling_copies_has_material" CHECK (((destroyed_at IS NOT NULL) OR (object_path IS NOT NULL) OR (text_content IS NOT NULL)))
);
CREATE INDEX IF NOT EXISTS "idx_handling_copies_target" ON "handling_copies" ("target_kind", "target_key");
CREATE INDEX IF NOT EXISTS "idx_handling_copies_due" ON "handling_copies" ("expires_at") WHERE destroyed_at IS NULL AND expires_at IS NOT NULL;

-- The child-safety hand-off (agreed on Issue #1030, 2026-12-03): a new,
-- human-confirmed source on the case and the report row.
ALTER TABLE "quarantined_memes" DROP CONSTRAINT IF EXISTS "quarantined_memes_source_check";
ALTER TABLE "quarantined_memes" ADD CONSTRAINT "quarantined_memes_source_check"
  CHECK (((source)::text = ANY (ARRAY[('arachnid'::character varying)::text, ('fal_safety'::character varying)::text, ('classifier'::character varying)::text, ('manual'::character varying)::text, ('human_report'::character varying)::text])));
ALTER TABLE "ncmec_reports" DROP CONSTRAINT IF EXISTS "ncmec_reports_match_source_check";
ALTER TABLE "ncmec_reports" ADD CONSTRAINT "ncmec_reports_match_source_check"
  CHECK (((match_source)::text = ANY (ARRAY[('arachnid'::character varying)::text, ('classifier'::character varying)::text, ('human_report'::character varying)::text])));
