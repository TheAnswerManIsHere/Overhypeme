-- The reverse of 0253_ai_image_kind.sql, for an operator, never run by the
-- migration runner (it is not in the journal). It is that file with the two
-- names exchanged, so it also refuses what it cannot read.
--
-- Usable ONLY while it can be established that no process has written under the
-- new names: the rehearsal, or a release cancelled before the new code started.
-- Starting the new release counts as writing (its background work does). After
-- that, fix forward. Delete 0253's row from the migration ledger with it, or the
-- runner will not apply 0253 again.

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
-- ── share_intents.ai_image_id → overhype_id ─────────────────────────────────
DO $$
DECLARE
  has_old boolean := EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'share_intents' AND column_name = 'ai_image_id');
  has_new boolean := EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'share_intents' AND column_name = 'overhype_id');
BEGIN
  IF has_old AND NOT has_new THEN
    ALTER TABLE share_intents RENAME COLUMN ai_image_id TO overhype_id;
  ELSIF has_old THEN
    EXECUTE 'UPDATE share_intents SET overhype_id = ai_image_id WHERE overhype_id IS NULL AND ai_image_id IS NOT NULL';
    ALTER TABLE share_intents DROP COLUMN ai_image_id;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'share_intents_ai_image_id_user_ai_images_id_fk' AND conrelid = 'share_intents'::regclass) THEN
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'share_intents_overhype_id_user_ai_images_id_fk' AND conrelid = 'share_intents'::regclass) THEN
      ALTER TABLE share_intents DROP CONSTRAINT share_intents_ai_image_id_user_ai_images_id_fk;
    ELSE
      ALTER TABLE share_intents RENAME CONSTRAINT share_intents_ai_image_id_user_ai_images_id_fk TO share_intents_overhype_id_user_ai_images_id_fk;
    END IF;
  END IF;
  IF to_regclass('idx_share_intents_ai_image_created') IS NOT NULL THEN
    IF to_regclass('idx_share_intents_overhype_created') IS NOT NULL THEN DROP INDEX idx_share_intents_ai_image_created;
    ELSE ALTER INDEX idx_share_intents_ai_image_created RENAME TO idx_share_intents_overhype_created;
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
    IF EXISTS (SELECT 1 FROM pg_enum WHERE enumtypid = 'activity_type'::regtype AND enumlabel = 'ai_image_' || k) THEN
      IF EXISTS (SELECT 1 FROM pg_enum WHERE enumtypid = 'activity_type'::regtype AND enumlabel = 'overhype_' || k) THEN doubled := true;
      ELSE EXECUTE format('ALTER TYPE activity_type RENAME VALUE %L TO %L', 'ai_image_' || k, 'overhype_' || k);
      END IF;
    END IF;
  END LOOP;
  -- Both names exist only on a schema built out of order: the type is rebuilt without the old ones.
  IF doubled THEN
    SELECT string_agg(quote_literal(enumlabel), ', ' ORDER BY enumsortorder) INTO labels FROM pg_enum
      WHERE enumtypid = 'activity_type'::regtype AND enumlabel NOT IN ('ai_image_finished', 'ai_image_failed', 'ai_image_fact_off', 'ai_image_fact_back');
    ALTER TYPE activity_type RENAME TO activity_type_before_0253_reverse;
    EXECUTE 'CREATE TYPE activity_type AS ENUM (' || labels || ')';
    ALTER TABLE activity_feed ALTER COLUMN action_type TYPE activity_type
      USING regexp_replace(action_type::text, '^ai_image_', 'overhype_')::activity_type;
    DROP TYPE activity_type_before_0253_reverse;
  END IF;
END $$;
--> statement-breakpoint
-- ── The conversion ──────────────────────────────────────────────────────────
DO $$
DECLARE
  t record; n integer; already integer; stray text; left_over integer;
BEGIN
  FOR t IN SELECT * FROM (VALUES
      ('reactions', 'target_type', ARRAY['fact', 'meme', 'overhype', 'comment']),
      ('heat_events', 'item_kind', ARRAY['fact', 'meme', 'overhype']),
      ('item_status_records', 'item_kind', ARRAY['fact', 'meme', 'overhype']),
      ('content_reports', 'target_kind', ARRAY['meme', 'overhype', 'photo', 'fact', 'comment']),
      ('content_restrictions', 'target_kind', ARRAY['meme', 'overhype', 'photo', 'fact', 'comment']),
      ('preservation_claims', 'target_kind', ARRAY['meme', 'overhype', 'photo', 'fact', 'comment']),
      ('handling_copies', 'target_kind', ARRAY['meme', 'overhype', 'photo', 'fact', 'comment']),
      ('share_intents', 'item_kind', ARRAY['meme', 'overhype', 'fact']),
      ('picture_enlargements', 'source_kind', ARRAY['overhype', 'photo']),
      ('vendor_file_cleanups', 'kind', ARRAY['friend_photo', 'member_photo', 'overhype']),
      ('picture_copy_conversion', 'kind', ARRAY['member_upload', 'meme_bake', 'overhype'])
    ) AS v(tbl, col, known) LOOP
    EXECUTE format('SELECT count(*) FROM %I WHERE %I = ''overhype''', t.tbl, t.col) INTO already;
    -- The conversion row is one per kind: where both exist, the old one keeps its dates.
    IF t.tbl = 'picture_copy_conversion' AND already > 0 THEN
      DELETE FROM picture_copy_conversion WHERE kind = 'overhype' AND EXISTS (SELECT 1 FROM picture_copy_conversion WHERE kind = 'ai_image');
    END IF;
    EXECUTE format('UPDATE %I SET %I = ''overhype'' WHERE %I = ''ai_image''', t.tbl, t.col, t.col);
    GET DIAGNOSTICS n = ROW_COUNT;
    EXECUTE format('SELECT string_agg(DISTINCT %I, '', ''), count(*) FROM %I WHERE NOT (%I = ANY ($1))', t.col, t.tbl, t.col) INTO stray, left_over USING t.known;
    RAISE NOTICE '0253 reverse: %.%: % converted, % already converted, % left', t.tbl, t.col, n, already, left_over;
    IF left_over > 0 THEN RAISE EXCEPTION '0253 reverse: %.% holds % row(s) of a kind this migration does not know: %', t.tbl, t.col, left_over, stray; END IF;
  END LOOP;

  -- A report's known copies, order kept.
  UPDATE content_reports r SET known_copies = (
      SELECT jsonb_agg(CASE WHEN e.c->>'kind' = 'ai_image' THEN jsonb_set(e.c, '{kind}', '"overhype"') ELSE e.c END ORDER BY e.ord)
        FROM jsonb_array_elements(r.known_copies) WITH ORDINALITY AS e(c, ord))
    WHERE r.known_copies @> '[{"kind": "ai_image"}]';
  GET DIAGNOSTICS n = ROW_COUNT;
  SELECT count(*) INTO left_over FROM content_reports r
    WHERE jsonb_typeof(r.known_copies) IS DISTINCT FROM 'array'
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.known_copies) = 'array' THEN r.known_copies ELSE '[]' END) c
                   WHERE COALESCE(c->>'kind', '') NOT IN ('meme', 'overhype', 'photo', 'fact', 'comment'));
  RAISE NOTICE '0253 reverse: content_reports.known_copies: % converted, % left', n, left_over;
  IF left_over > 0 THEN RAISE EXCEPTION '0253 reverse: % report(s) list a known copy this migration cannot read', left_over; END IF;

  -- The case a later report on the same item joins, and disposal reads.
  UPDATE quarantined_memes SET request_metadata = jsonb_set(request_metadata, '{targetKind}', '"overhype"')
    WHERE request_metadata->>'targetKind' = 'ai_image';
  GET DIAGNOSTICS n = ROW_COUNT;
  SELECT count(*) INTO left_over FROM quarantined_memes
    WHERE request_metadata ? 'targetKind' AND COALESCE(request_metadata->>'targetKind', '') NOT IN ('meme', 'overhype', 'photo', 'fact', 'comment');
  RAISE NOTICE '0253 reverse: quarantined_memes targetKind: % converted, % left', n, left_over;
  IF left_over > 0 THEN RAISE EXCEPTION '0253 reverse: % child-safety case(s) name a kind this migration does not know', left_over; END IF;

  -- Activity: made:<kind>:…, reactions:<kind>:…, status:<kind>:…, and <kind>:finished|failed:….
  UPDATE activity_feed SET event_key = regexp_replace(event_key, '^((?:made|reactions|status):)?ai_image:', '\1overhype:')
    WHERE event_key ~ '^((made|reactions|status):)?ai_image:';
  GET DIAGNOSTICS n = ROW_COUNT;
  SELECT count(*) INTO left_over FROM activity_feed WHERE event_key ~ '(^|:)ai_image(:|$)';
  RAISE NOTICE '0253 reverse: activity_feed.event_key: % converted, % left', n, left_over;
  IF left_over > 0 THEN RAISE EXCEPTION '0253 reverse: % activity key(s) name the old kind in a form this migration cannot read', left_over; END IF;

  UPDATE activity_feed SET metadata = jsonb_set(metadata, '{itemKind}', '"overhype"') WHERE metadata->>'itemKind' = 'ai_image';
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE '0253 reverse: activity_feed itemKind: % converted', n;
  UPDATE activity_feed SET metadata = jsonb_set(metadata, '{href}', to_jsonb(regexp_replace(metadata->>'href', '^/i/', '/o/'))) WHERE metadata->>'href' LIKE '/i/%';
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE '0253 reverse: activity_feed href: % converted', n;

  UPDATE async_jobs SET payload = regexp_replace(payload::text, '(://[^/"\\\s]+)/i/([A-Za-z0-9]{4,16})(?![A-Za-z0-9/])', '\1/o/\2', 'g')::jsonb
    WHERE queue = 'email' AND status = 'pending' AND attempts = 0 AND payload::text ~ '://[^/"\\\s]+/i/[A-Za-z0-9]{4,16}(?![A-Za-z0-9/])';
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE '0253 reverse: unsent email naming an AI Image''s address: % converted', n;
END $$;
--> statement-breakpoint
-- ── The same rules, in the new words ────────────────────────────────────────
ALTER TABLE "reactions" ADD CONSTRAINT "reactions_target_type_check" CHECK (("target_type")::text = ANY (ARRAY[('fact'::character varying)::text, ('meme'::character varying)::text, ('overhype'::character varying)::text, ('comment'::character varying)::text]));
--> statement-breakpoint
ALTER TABLE "heat_events" ADD CONSTRAINT "heat_events_item_kind_check" CHECK (("item_kind")::text = ANY (ARRAY[('fact'::character varying)::text, ('meme'::character varying)::text, ('overhype'::character varying)::text]));
--> statement-breakpoint
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_target_kind_chk" CHECK (("target_kind")::text = ANY (ARRAY[('meme'::character varying)::text, ('overhype'::character varying)::text, ('photo'::character varying)::text, ('fact'::character varying)::text, ('comment'::character varying)::text]));
--> statement-breakpoint
ALTER TABLE "content_restrictions" ADD CONSTRAINT "content_restrictions_target_kind_chk" CHECK (("target_kind")::text = ANY (ARRAY[('meme'::character varying)::text, ('overhype'::character varying)::text, ('photo'::character varying)::text, ('fact'::character varying)::text, ('comment'::character varying)::text]));
--> statement-breakpoint
ALTER TABLE "share_intents" ADD CONSTRAINT "share_intents_target_check" CHECK (
    ("item_kind" = 'meme' AND "meme_id" IS NOT NULL AND "overhype_id" IS NULL AND "fact_id" IS NULL)
    OR ("item_kind" = 'overhype' AND "overhype_id" IS NOT NULL AND "meme_id" IS NULL AND "fact_id" IS NULL)
    OR ("item_kind" = 'fact' AND "fact_id" IS NOT NULL AND "meme_id" IS NULL AND "overhype_id" IS NULL));
--> statement-breakpoint
ALTER TABLE "picture_enlargements" ALTER COLUMN "source_kind" SET DEFAULT 'overhype';
--> statement-breakpoint
ALTER TABLE "picture_enlargements" ADD CONSTRAINT "picture_enlargements_source_kind_check" CHECK (("source_kind" = 'overhype' AND "photo_path" IS NULL) OR ("source_kind" = 'photo' AND "image_id" IS NULL));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION picture_enlargement_names_its_source() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.source_kind = 'overhype' AND NEW.image_id IS NULL) OR (NEW.source_kind = 'photo' AND NEW.photo_path IS NULL) THEN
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
