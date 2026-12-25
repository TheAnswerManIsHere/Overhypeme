-- The bare AI picture is stored as an AI Image (docs/plans/PLAN_OVERHYPE_RENAME.md,
-- increment 1; approved by David 2026-12-24; Issue #2297): the kind 'overhype'
-- becomes 'ai_image' everywhere it is an identity, so that increment 2 can give
-- the word to the finished thing. A finished one and an AI Image can share a
-- numeric id, so the kind is converted and no id is ever changed.
--
-- 1. Kind columns: reactions, heat_events, item_status_records, content_reports,
--    content_restrictions, preservation_claims, handling_copies, share_intents,
--    picture_enlargements, vendor_file_cleanups, picture_copy_conversion, with
--    their checks, a default and the two guard triggers of 0240.
-- 2. share_intents.overhype_id becomes ai_image_id, its index and key with it.
-- 3. Kinds inside JSON that a later step reads back: content_reports.known_copies,
--    and the child-safety case identity in quarantined_memes.request_metadata.
-- 4. Activity: the four kinds, the occurrence keys, and the entry's own kind and
--    address (/o/<slug> becomes /i/<slug>).
-- 5. Email not yet attempted: the address in it. One already attempted stays as
--    it was first sent, or the mail service refuses the retry.
--
-- Left as written, because they are records of what happened: a submitted report
-- (form, target_snapshot), ncmec_reports, admin_actions, evidence paths,
-- provenance snapshots, sent email.
--
-- Row-state matrix: an old kind becomes the new one, same id, same relations; a
-- row already converted is untouched (every statement matches the old value
-- only); soft-deleted, purged-source and restricted rows convert like any other;
-- a kind this migration does not know, or a reference it cannot read, stops it
-- with a count, and nothing is changed (one transaction).
--
-- Re-run, or after Replit's publish made the new shapes first: each rename looks
-- at what exists; where both the old and the new exist, the values move and the
-- old one goes.
--
-- Reverse: reverse/0253_ai_image_kind.sql, usable only while nothing has been
-- written under the new names. After that, fix forward.

-- ── The rules that would refuse the conversion go first ─────────────────────
ALTER TABLE "reactions" DROP CONSTRAINT IF EXISTS "reactions_target_type_check";
--> statement-breakpoint
ALTER TABLE "heat_events" DROP CONSTRAINT IF EXISTS "heat_events_item_kind_check";
--> statement-breakpoint
ALTER TABLE "content_reports" DROP CONSTRAINT IF EXISTS "content_reports_target_kind_chk";
--> statement-breakpoint
ALTER TABLE "content_restrictions" DROP CONSTRAINT IF EXISTS "content_restrictions_target_kind_chk";
--> statement-breakpoint
ALTER TABLE "share_intents" DROP CONSTRAINT IF EXISTS "share_intents_target_check";
--> statement-breakpoint
ALTER TABLE "picture_enlargements" DROP CONSTRAINT IF EXISTS "picture_enlargements_source_kind_check";
--> statement-breakpoint
DROP TRIGGER IF EXISTS "picture_enlargements_source_fixed" ON "picture_enlargements";
--> statement-breakpoint
DROP TRIGGER IF EXISTS "picture_enlargements_names_source" ON "picture_enlargements";
--> statement-breakpoint
-- ── share_intents.overhype_id → ai_image_id ─────────────────────────────────
DO $$
DECLARE
  has_old boolean := EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'share_intents' AND column_name = 'overhype_id');
  has_new boolean := EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'share_intents' AND column_name = 'ai_image_id');
BEGIN
  IF has_old AND NOT has_new THEN
    ALTER TABLE share_intents RENAME COLUMN overhype_id TO ai_image_id;
  ELSIF has_old THEN
    EXECUTE 'UPDATE share_intents SET ai_image_id = overhype_id WHERE ai_image_id IS NULL AND overhype_id IS NOT NULL';
    ALTER TABLE share_intents DROP COLUMN overhype_id;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'share_intents_overhype_id_user_ai_images_id_fk' AND conrelid = 'share_intents'::regclass) THEN
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'share_intents_ai_image_id_user_ai_images_id_fk' AND conrelid = 'share_intents'::regclass) THEN
      ALTER TABLE share_intents DROP CONSTRAINT share_intents_overhype_id_user_ai_images_id_fk;
    ELSE
      ALTER TABLE share_intents RENAME CONSTRAINT share_intents_overhype_id_user_ai_images_id_fk TO share_intents_ai_image_id_user_ai_images_id_fk;
    END IF;
  END IF;
  IF to_regclass('idx_share_intents_overhype_created') IS NOT NULL THEN
    IF to_regclass('idx_share_intents_ai_image_created') IS NOT NULL THEN DROP INDEX idx_share_intents_overhype_created;
    ELSE ALTER INDEX idx_share_intents_overhype_created RENAME TO idx_share_intents_ai_image_created;
    END IF;
  END IF;
END $$;
--> statement-breakpoint
-- ── Activity's four kinds ───────────────────────────────────────────────────
DO $$
DECLARE
  k text; labels text; doubled boolean := false;
BEGIN
  FOREACH k IN ARRAY ARRAY['finished', 'failed', 'fact_off', 'fact_back'] LOOP
    IF EXISTS (SELECT 1 FROM pg_enum WHERE enumtypid = 'activity_type'::regtype AND enumlabel = 'overhype_' || k) THEN
      IF EXISTS (SELECT 1 FROM pg_enum WHERE enumtypid = 'activity_type'::regtype AND enumlabel = 'ai_image_' || k) THEN doubled := true;
      ELSE EXECUTE format('ALTER TYPE activity_type RENAME VALUE %L TO %L', 'overhype_' || k, 'ai_image_' || k);
      END IF;
    END IF;
  END LOOP;
  -- Both names exist only on a schema built out of order: the type is rebuilt without the old ones.
  IF doubled THEN
    SELECT string_agg(quote_literal(enumlabel), ', ' ORDER BY enumsortorder) INTO labels FROM pg_enum
      WHERE enumtypid = 'activity_type'::regtype AND enumlabel NOT IN ('overhype_finished', 'overhype_failed', 'overhype_fact_off', 'overhype_fact_back');
    ALTER TYPE activity_type RENAME TO activity_type_before_0253;
    EXECUTE 'CREATE TYPE activity_type AS ENUM (' || labels || ')';
    ALTER TABLE activity_feed ALTER COLUMN action_type TYPE activity_type
      USING regexp_replace(action_type::text, '^overhype_', 'ai_image_')::activity_type;
    DROP TYPE activity_type_before_0253;
  END IF;
END $$;
--> statement-breakpoint
-- ── The conversion ──────────────────────────────────────────────────────────
DO $$
DECLARE
  t record; n integer; already integer; stray text; left_over integer;
BEGIN
  FOR t IN SELECT * FROM (VALUES
      ('reactions', 'target_type', ARRAY['fact', 'meme', 'ai_image', 'comment']),
      ('heat_events', 'item_kind', ARRAY['fact', 'meme', 'ai_image']),
      ('item_status_records', 'item_kind', ARRAY['fact', 'meme', 'ai_image']),
      ('content_reports', 'target_kind', ARRAY['meme', 'ai_image', 'photo', 'fact', 'comment']),
      ('content_restrictions', 'target_kind', ARRAY['meme', 'ai_image', 'photo', 'fact', 'comment']),
      ('preservation_claims', 'target_kind', ARRAY['meme', 'ai_image', 'photo', 'fact', 'comment']),
      ('handling_copies', 'target_kind', ARRAY['meme', 'ai_image', 'photo', 'fact', 'comment']),
      ('share_intents', 'item_kind', ARRAY['meme', 'ai_image', 'fact']),
      ('picture_enlargements', 'source_kind', ARRAY['ai_image', 'photo']),
      ('vendor_file_cleanups', 'kind', ARRAY['friend_photo', 'member_photo', 'ai_image']),
      ('picture_copy_conversion', 'kind', ARRAY['member_upload', 'meme_bake', 'ai_image'])
    ) AS v(tbl, col, known) LOOP
    EXECUTE format('SELECT count(*) FROM %I WHERE %I = ''ai_image''', t.tbl, t.col) INTO already;
    -- The conversion row is one per kind: where both exist, the old one keeps its dates.
    IF t.tbl = 'picture_copy_conversion' AND already > 0 THEN
      DELETE FROM picture_copy_conversion WHERE kind = 'ai_image' AND EXISTS (SELECT 1 FROM picture_copy_conversion WHERE kind = 'overhype');
    END IF;
    EXECUTE format('UPDATE %I SET %I = ''ai_image'' WHERE %I = ''overhype''', t.tbl, t.col, t.col);
    GET DIAGNOSTICS n = ROW_COUNT;
    EXECUTE format('SELECT string_agg(DISTINCT %I, '', ''), count(*) FROM %I WHERE NOT (%I = ANY ($1))', t.col, t.tbl, t.col) INTO stray, left_over USING t.known;
    RAISE NOTICE '0253: %.%: % converted, % already converted, % left', t.tbl, t.col, n, already, left_over;
    IF left_over > 0 THEN RAISE EXCEPTION '0253: %.% holds % row(s) of a kind this migration does not know: %', t.tbl, t.col, left_over, stray; END IF;
  END LOOP;

  -- A report's known copies, order kept.
  UPDATE content_reports r SET known_copies = (
      SELECT jsonb_agg(CASE WHEN e.c->>'kind' = 'overhype' THEN jsonb_set(e.c, '{kind}', '"ai_image"') ELSE e.c END ORDER BY e.ord)
        FROM jsonb_array_elements(r.known_copies) WITH ORDINALITY AS e(c, ord))
    WHERE r.known_copies @> '[{"kind": "overhype"}]';
  GET DIAGNOSTICS n = ROW_COUNT;
  SELECT count(*) INTO left_over FROM content_reports r
    WHERE jsonb_typeof(r.known_copies) IS DISTINCT FROM 'array'
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.known_copies) = 'array' THEN r.known_copies ELSE '[]' END) c
                   WHERE COALESCE(c->>'kind', '') NOT IN ('meme', 'ai_image', 'photo', 'fact', 'comment'));
  RAISE NOTICE '0253: content_reports.known_copies: % converted, % left', n, left_over;
  IF left_over > 0 THEN RAISE EXCEPTION '0253: % report(s) list a known copy this migration cannot read', left_over; END IF;

  -- The case a later report on the same item joins, and disposal reads.
  UPDATE quarantined_memes SET request_metadata = jsonb_set(request_metadata, '{targetKind}', '"ai_image"')
    WHERE request_metadata->>'targetKind' = 'overhype';
  GET DIAGNOSTICS n = ROW_COUNT;
  SELECT count(*) INTO left_over FROM quarantined_memes
    WHERE request_metadata ? 'targetKind' AND COALESCE(request_metadata->>'targetKind', '') NOT IN ('meme', 'ai_image', 'photo', 'fact', 'comment');
  RAISE NOTICE '0253: quarantined_memes targetKind: % converted, % left', n, left_over;
  IF left_over > 0 THEN RAISE EXCEPTION '0253: % child-safety case(s) name a kind this migration does not know', left_over; END IF;

  -- Activity: made:<kind>:…, reactions:<kind>:…, status:<kind>:…, and <kind>:finished|failed:….
  UPDATE activity_feed SET event_key = regexp_replace(event_key, '^((?:made|reactions|status):)?overhype:', '\1ai_image:')
    WHERE event_key ~ '^((made|reactions|status):)?overhype:';
  GET DIAGNOSTICS n = ROW_COUNT;
  SELECT count(*) INTO left_over FROM activity_feed WHERE event_key ~ '(^|:)overhype(:|$)';
  RAISE NOTICE '0253: activity_feed.event_key: % converted, % left', n, left_over;
  IF left_over > 0 THEN RAISE EXCEPTION '0253: % activity key(s) name the old kind in a form this migration cannot read', left_over; END IF;

  UPDATE activity_feed SET metadata = jsonb_set(metadata, '{itemKind}', '"ai_image"') WHERE metadata->>'itemKind' = 'overhype';
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE '0253: activity_feed itemKind: % converted', n;
  UPDATE activity_feed SET metadata = jsonb_set(metadata, '{href}', to_jsonb(regexp_replace(metadata->>'href', '^/o/', '/i/'))) WHERE metadata->>'href' LIKE '/o/%';
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE '0253: activity_feed href: % converted', n;

  UPDATE async_jobs SET payload = regexp_replace(payload::text, '(://[^/"\\\s]+)/o/([A-Za-z0-9]{4,16})(?![A-Za-z0-9/])', '\1/i/\2', 'g')::jsonb
    WHERE queue = 'email' AND status = 'pending' AND attempts = 0 AND payload::text ~ '://[^/"\\\s]+/o/[A-Za-z0-9]{4,16}(?![A-Za-z0-9/])';
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE '0253: unsent email naming an AI Image''s address: % converted', n;
END $$;
--> statement-breakpoint
-- ── The same rules, in the new words ────────────────────────────────────────
ALTER TABLE "reactions" ADD CONSTRAINT "reactions_target_type_check" CHECK (("target_type")::text = ANY (ARRAY[('fact'::character varying)::text, ('meme'::character varying)::text, ('ai_image'::character varying)::text, ('comment'::character varying)::text]));
--> statement-breakpoint
ALTER TABLE "heat_events" ADD CONSTRAINT "heat_events_item_kind_check" CHECK (("item_kind")::text = ANY (ARRAY[('fact'::character varying)::text, ('meme'::character varying)::text, ('ai_image'::character varying)::text]));
--> statement-breakpoint
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_target_kind_chk" CHECK (("target_kind")::text = ANY (ARRAY[('meme'::character varying)::text, ('ai_image'::character varying)::text, ('photo'::character varying)::text, ('fact'::character varying)::text, ('comment'::character varying)::text]));
--> statement-breakpoint
ALTER TABLE "content_restrictions" ADD CONSTRAINT "content_restrictions_target_kind_chk" CHECK (("target_kind")::text = ANY (ARRAY[('meme'::character varying)::text, ('ai_image'::character varying)::text, ('photo'::character varying)::text, ('fact'::character varying)::text, ('comment'::character varying)::text]));
--> statement-breakpoint
ALTER TABLE "share_intents" ADD CONSTRAINT "share_intents_target_check" CHECK (
    ("item_kind" = 'meme' AND "meme_id" IS NOT NULL AND "ai_image_id" IS NULL AND "fact_id" IS NULL)
    OR ("item_kind" = 'ai_image' AND "ai_image_id" IS NOT NULL AND "meme_id" IS NULL AND "fact_id" IS NULL)
    OR ("item_kind" = 'fact' AND "fact_id" IS NOT NULL AND "meme_id" IS NULL AND "ai_image_id" IS NULL));
--> statement-breakpoint
ALTER TABLE "picture_enlargements" ALTER COLUMN "source_kind" SET DEFAULT 'ai_image';
--> statement-breakpoint
ALTER TABLE "picture_enlargements" ADD CONSTRAINT "picture_enlargements_source_kind_check" CHECK (("source_kind" = 'ai_image' AND "photo_path" IS NULL) OR ("source_kind" = 'photo' AND "image_id" IS NULL));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION picture_enlargement_names_its_source() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.source_kind = 'ai_image' AND NEW.image_id IS NULL) OR (NEW.source_kind = 'photo' AND NEW.photo_path IS NULL) THEN
    RAISE EXCEPTION 'a new "Max it" run names its % source', NEW.source_kind USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "picture_enlargements_names_source" BEFORE INSERT ON "picture_enlargements"
  FOR EACH ROW EXECUTE FUNCTION picture_enlargement_names_its_source();
--> statement-breakpoint
CREATE TRIGGER "picture_enlargements_source_fixed" BEFORE UPDATE ON "picture_enlargements"
  FOR EACH ROW EXECUTE FUNCTION picture_enlargement_source_fixed();
