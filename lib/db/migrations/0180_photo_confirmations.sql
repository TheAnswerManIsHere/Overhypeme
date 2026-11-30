-- Launch Phase 14, increment 5 (Issue #1030; plan PLAN_PHASE14_COMPLIANCE.md,
-- Data Model "Photo confirmation (increment 5)"): a member's confirmation for
-- a photo is recorded in legal_acceptances, against the upload it covers.
--
-- 1. legal_acceptances.upload_path: the upload a photo confirmation covers, in
--    its `/objects/<subPath>` form. A plain string, not a foreign key: the row
--    is recorded before the photo is stored (and before any third party sees
--    it), it stays when an upload is rejected, and it outlives the photo's own
--    deletion as the record of what the member agreed to. It goes with the
--    account, by the existing cascade.
-- 2. Two new document kinds: 'photo_self' (a photo of the member, or of their
--    own pet) and 'photo_friend' (a photo of someone else, with permission).
--    A photo row always names its upload; a Terms or Privacy row never does.
-- 3. The (account, document, version) unique index now covers only rows with
--    no upload, as before, and a second one keeps one row per (account,
--    upload, document, version), so confirming the same photo twice adds
--    nothing while each photo gets its own row.
--
-- Row states: existing rows are Terms and Privacy acceptances with no upload,
-- which satisfy both new checks; no backfill: a photo stored before this
-- increment has no confirmation, which is the "asks at its first reuse"
-- state. A second run is a no-op at each statement.
--
-- Expand only: the previous release writes Terms and Privacy rows with no
-- upload (both checks hold) and its insert's ON CONFLICT DO NOTHING names no
-- target, so the narrower index still absorbs its duplicates. It never reads
-- or writes the new column. Rollback: revert the code; the previous release
-- ignores the column and the photo rows.

ALTER TABLE legal_acceptances ADD COLUMN IF NOT EXISTS upload_path varchar(512);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'legal_acceptances_document_check'
       AND conrelid = 'legal_acceptances'::regclass
       AND pg_get_constraintdef(oid) NOT LIKE '%photo_friend%'
  ) THEN
    ALTER TABLE legal_acceptances DROP CONSTRAINT legal_acceptances_document_check;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'legal_acceptances_document_check'
       AND conrelid = 'legal_acceptances'::regclass
  ) THEN
    -- Written in the form PostgreSQL prints back (0162's practice).
    ALTER TABLE legal_acceptances
      ADD CONSTRAINT legal_acceptances_document_check
      CHECK (((document)::text = ANY (ARRAY[('terms'::character varying)::text, ('privacy'::character varying)::text, ('photo_self'::character varying)::text, ('photo_friend'::character varying)::text])));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'legal_acceptances_upload_check'
       AND conrelid = 'legal_acceptances'::regclass
  ) THEN
    ALTER TABLE legal_acceptances
      ADD CONSTRAINT legal_acceptances_upload_check
      CHECK ((((document)::text = ANY (ARRAY[('photo_self'::character varying)::text, ('photo_friend'::character varying)::text])) = (upload_path IS NOT NULL)));
  END IF;
END $$;

-- The documents' index, narrowed to rows with no upload. Replaced only while
-- it is still the full one, so a second run leaves it alone.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE schemaname = 'public' AND indexname = 'idx_legal_acceptances_user_document'
       AND indexdef NOT LIKE '%WHERE%'
  ) THEN
    DROP INDEX idx_legal_acceptances_user_document;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_legal_acceptances_user_document
  ON legal_acceptances (user_id, document, version) WHERE (upload_path IS NULL);

CREATE UNIQUE INDEX IF NOT EXISTS idx_legal_acceptances_user_upload
  ON legal_acceptances (user_id, upload_path, document, version) WHERE (upload_path IS NOT NULL);

DO $$
DECLARE
  v_docs integer;
  v_photos integer;
BEGIN
  SELECT count(*) INTO v_docs FROM legal_acceptances WHERE upload_path IS NULL;
  SELECT count(*) INTO v_photos FROM legal_acceptances WHERE upload_path IS NOT NULL;
  RAISE NOTICE '[0180] Terms and Privacy rows % (unchanged), photo confirmation rows % (expected 0 on first run), backfilled 0, failed 0',
    v_docs, v_photos;
END $$;
