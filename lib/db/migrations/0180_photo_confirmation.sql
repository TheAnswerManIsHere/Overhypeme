-- Launch Phase 14, increment 5 (Issue #1030; plan PLAN_PHASE14_COMPLIANCE.md,
-- Data Model "Photo confirmation"): a member's confirmation for a photo is
-- recorded in legal_acceptances, against the upload it covers.
--
-- EXPAND only. The previous release neither reads nor writes the new column,
-- its rows all satisfy the widened CHECKs, and its one write
-- (recordLegalAcceptance: INSERT ... ON CONFLICT DO NOTHING, no conflict
-- target) is still deduplicated by the partial index that replaces the full
-- one, because every row it writes has upload_object_path NULL.
--
-- 1. upload_object_path: the stored object path of the photo a 'photo' or
--    'friend_photo' row confirms; NULL for 'terms' and 'privacy'. Deliberately
--    no foreign key to upload_image_metadata: a confirmation is recorded
--    before the photo is sent to any outside service, so an upload the
--    moderation scans then refuse has a confirmation and never gets an upload
--    row. Removed with the account by the existing cascade.
-- 2. document: 'photo' (a member's own photo, or their own pet) and
--    'friend_photo' (a photo of someone else, uploaded for one Overhype) join
--    'terms' and 'privacy'.
-- 3. A photo row names its upload, and a terms/privacy row does not.
-- 4. The unique (user, document, version) index becomes partial, on the
--    terms/privacy rows only, so an account can confirm many photos at one
--    wording version; a photo is confirmed once per wording version. A plain,
--    non-unique index on the same columns is kept for every reader keyed by
--    account: the per-request Terms check (whose conditions do not name the
--    partial index's predicate, so it cannot use it), the cascade from users,
--    and the previous release's copy of the check (PR #1371 round 3).
--
-- Row states: every existing row is 'terms' or 'privacy' with the new column
-- NULL, which satisfies both CHECKs and the partial index; there are no photo
-- rows, which is the correct state: a photo uploaded before this increment
-- has no confirmation, and its first new use asks (no backfill). A second
-- run is a no-op at each statement. Rollback: revert the code; the previous
-- release runs unchanged on this schema.

ALTER TABLE legal_acceptances ADD COLUMN IF NOT EXISTS upload_object_path text;

DO $$
BEGIN
  -- Widen the document CHECK: drop 0162's form if it is still the narrow one,
  -- then add the wide one. Written in the form PostgreSQL prints back, so a
  -- dump and restore compares equal to a migrated database (0156's practice).
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'legal_acceptances_document_check'
       AND conrelid = 'legal_acceptances'::regclass
       AND pg_get_constraintdef(oid) NOT LIKE '%friend_photo%'
  ) THEN
    ALTER TABLE legal_acceptances DROP CONSTRAINT legal_acceptances_document_check;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'legal_acceptances_document_check'
       AND conrelid = 'legal_acceptances'::regclass
  ) THEN
    ALTER TABLE legal_acceptances
      ADD CONSTRAINT legal_acceptances_document_check
      CHECK (((document)::text = ANY (ARRAY[('terms'::character varying)::text, ('privacy'::character varying)::text, ('photo'::character varying)::text, ('friend_photo'::character varying)::text])));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'legal_acceptances_upload_check'
       AND conrelid = 'legal_acceptances'::regclass
  ) THEN
    ALTER TABLE legal_acceptances
      ADD CONSTRAINT legal_acceptances_upload_check
      CHECK ((((document)::text = ANY (ARRAY[('photo'::character varying)::text, ('friend_photo'::character varying)::text])) = (upload_object_path IS NOT NULL)));
  END IF;
END $$;

-- The full index from 0162 is replaced by a partial one over the same
-- columns. Dropped only when it is still the full form, so a second run keeps
-- the partial one.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE schemaname = current_schema()
       AND indexname = 'idx_legal_acceptances_user_document'
       AND indexdef NOT LIKE '%WHERE%'
  ) THEN
    DROP INDEX idx_legal_acceptances_user_document;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_legal_acceptances_user_document
  ON legal_acceptances (user_id, document, version)
  WHERE upload_object_path IS NULL;

-- The lookup index for every reader keyed by account (item 4).
CREATE INDEX IF NOT EXISTS idx_legal_acceptances_user_lookup
  ON legal_acceptances (user_id, document, version);

CREATE UNIQUE INDEX IF NOT EXISTS idx_legal_acceptances_upload
  ON legal_acceptances (upload_object_path, document, version)
  WHERE upload_object_path IS NOT NULL;

DO $$
DECLARE
  v_rows integer;
  v_photo integer;
BEGIN
  SELECT count(*) INTO v_rows FROM legal_acceptances;
  SELECT count(*) INTO v_photo FROM legal_acceptances WHERE upload_object_path IS NOT NULL;
  RAISE NOTICE '[0180] acceptance rows % (all kept), photo confirmations % (expected 0 on first run), backfilled 0, failed 0',
    v_rows, v_photo;
END $$;
