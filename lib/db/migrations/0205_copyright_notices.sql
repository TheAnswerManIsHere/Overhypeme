-- Copyright notices, counter-notices and strikes (launch Phase 9, increment 3;
-- plan docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md, approved by David
-- 2026-12-03; Issue #1551). EXPAND only: three new tables and a backfill of
-- one notice row per existing copyright report. The previous release neither
-- reads nor writes any of it.
--
-- A notice IS a copyright report (content_reports, category 'copyright'): the
-- report carries the target, the complainant, the preservation claim and
-- David's decision (resolution 'upheld' = accepted, 'dismissed' = rejected).
-- copyright_notices adds only what a report does not hold: when the notice
-- truly reached us (an email or letter David enters later carries its real
-- receipt date) and by which channel.
--
-- Row-state matrix (content_reports, category 'copyright', as of this release):
--   no notice row yet                -> one notice row, received_at = the
--                                       report's created_at, channel 'form'
--                                       (every such report came by the form)
--   already has a notice row         -> skipped (a re-run is a no-op)
--   closed 'upheld' before this      -> its notice row is backfilled and NO
--                                       strike is created: the strike rule
--                                       arrives with this release, and a strike
--                                       recorded after the fact would carry a
--                                       date nobody chose; the NOTICE counts them
--   any other category               -> untouched
-- The three tables are otherwise new: nothing is restricted, struck or
-- scheduled by this migration.
--
-- Recovery: restore the previous code; it ignores the tables.

CREATE TABLE IF NOT EXISTS "copyright_notices" (
  "id" bigserial PRIMARY KEY,
  "report_id" bigint NOT NULL REFERENCES "content_reports"("id") ON DELETE CASCADE,
  -- When it reached us: the form's submission, or the true date of an email
  -- or letter David enters later.
  "received_at" timestamp with time zone NOT NULL,
  "channel" varchar(10) NOT NULL,
  -- The admin who entered a notice that came by email or post.
  "entered_by" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  -- SHA-256 of the random token in the poster's removal mail: the
  -- counter-notice link, bound to this notice, needing no session.
  "counter_token_hash" varchar(64),
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
ALTER TABLE "copyright_notices" DROP CONSTRAINT IF EXISTS "copyright_notices_channel_chk";
ALTER TABLE "copyright_notices" ADD CONSTRAINT "copyright_notices_channel_chk"
  CHECK (((channel)::text = ANY (ARRAY[('form'::character varying)::text, ('email'::character varying)::text, ('post'::character varying)::text])));
CREATE UNIQUE INDEX IF NOT EXISTS "uq_copyright_notices_report" ON "copyright_notices" ("report_id");
CREATE UNIQUE INDEX IF NOT EXISTS "uq_copyright_notices_counter_token" ON "copyright_notices" ("counter_token_hash") WHERE counter_token_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS "copyright_counter_notices" (
  "id" bigserial PRIMARY KEY,
  "notice_id" bigint NOT NULL REFERENCES "copyright_notices"("id") ON DELETE CASCADE,
  "received_at" timestamp with time zone NOT NULL,
  "channel" varchar(10) NOT NULL,
  "entered_by" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  -- The sender's contact details and signature; cleared 3 years after the
  -- matter closes (Q13).
  "name" text,
  "email" text,
  "address" text,
  "phone" text,
  "signature" text,
  "contact_cleared_at" timestamp with time zone,
  -- The material and the statements affirmed, as submitted.
  "statement" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "status" varchar(20) NOT NULL DEFAULT 'received',
  "decided_at" timestamp with time zone,
  "decided_by" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  "decision_note" text,
  -- Sent to the complainant: by email at acceptance, or recorded as posted.
  "forwarded_at" timestamp with time zone,
  "forwarded_how" varchar(10),
  -- Not before 10, not after 14 US federal business days from receipt.
  "restore_after" timestamp with time zone,
  "restore_by" timestamp with time zone,
  -- "Court action reported" cancels the restoration.
  "court_action_at" timestamp with time zone,
  "court_action_by" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  "court_action_note" text,
  "restored_at" timestamp with time zone,
  "restore_note" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
ALTER TABLE "copyright_counter_notices" DROP CONSTRAINT IF EXISTS "copyright_counter_notices_channel_chk";
ALTER TABLE "copyright_counter_notices" ADD CONSTRAINT "copyright_counter_notices_channel_chk"
  CHECK (((channel)::text = ANY (ARRAY[('form'::character varying)::text, ('email'::character varying)::text, ('post'::character varying)::text])));
ALTER TABLE "copyright_counter_notices" DROP CONSTRAINT IF EXISTS "copyright_counter_notices_status_chk";
ALTER TABLE "copyright_counter_notices" ADD CONSTRAINT "copyright_counter_notices_status_chk"
  CHECK (((status)::text = ANY (ARRAY[('received'::character varying)::text, ('accepted'::character varying)::text, ('rejected'::character varying)::text])));
-- An accepted counter-notice always has its restoration window.
ALTER TABLE "copyright_counter_notices" DROP CONSTRAINT IF EXISTS "copyright_counter_notices_window_chk";
ALTER TABLE "copyright_counter_notices" ADD CONSTRAINT "copyright_counter_notices_window_chk"
  CHECK ((((status)::text <> 'accepted'::text) OR ((restore_after IS NOT NULL) AND (restore_by IS NOT NULL))));
CREATE INDEX IF NOT EXISTS "idx_copyright_counter_notices_notice" ON "copyright_counter_notices" ("notice_id");
-- One accepted counter-notice per notice: it alone schedules the restoration.
CREATE UNIQUE INDEX IF NOT EXISTS "uq_copyright_counter_notices_accepted"
  ON "copyright_counter_notices" ("notice_id") WHERE status = 'accepted';
-- What the restoration task scans.
CREATE INDEX IF NOT EXISTS "idx_copyright_counter_notices_due"
  ON "copyright_counter_notices" ("restore_after")
  WHERE status = 'accepted' AND restored_at IS NULL AND court_action_at IS NULL;

-- A strike per removal on an accepted notice; restoration voids it. "Three in
-- any twelve months" is computed from unvoided rows at read time.
CREATE TABLE IF NOT EXISTS "copyright_strikes" (
  "id" bigserial PRIMARY KEY,
  "notice_id" bigint NOT NULL REFERENCES "copyright_notices"("id") ON DELETE CASCADE,
  "user_id" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  "struck_at" timestamp with time zone NOT NULL DEFAULT now(),
  "voided_at" timestamp with time zone,
  "void_reason" text
);
CREATE UNIQUE INDEX IF NOT EXISTS "uq_copyright_strikes_notice" ON "copyright_strikes" ("notice_id");
CREATE INDEX IF NOT EXISTS "idx_copyright_strikes_active" ON "copyright_strikes" ("user_id", "struck_at") WHERE voided_at IS NULL;

DO $$
DECLARE added int; upheld int;
BEGIN
  INSERT INTO copyright_notices (report_id, received_at, channel)
  SELECT r.id, r.created_at, 'form' FROM content_reports r
   WHERE r.category = 'copyright'
     AND NOT EXISTS (SELECT 1 FROM copyright_notices n WHERE n.report_id = r.id);
  GET DIAGNOSTICS added = ROW_COUNT;

  SELECT count(*) INTO upheld FROM content_reports r
   WHERE r.category = 'copyright' AND r.resolution = 'upheld'
     AND NOT EXISTS (SELECT 1 FROM copyright_strikes s JOIN copyright_notices n ON n.id = s.notice_id WHERE n.report_id = r.id);

  RAISE NOTICE '0205: % copyright reports given a notice row; % upheld before strikes existed (no strike recorded)', added, upheld;
END $$;
