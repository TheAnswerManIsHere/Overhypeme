-- The reverse of 0254_overhype_kind.sql, for an operator, never run by the
-- migration runner (it is not in the journal). It is that file with the two
-- names exchanged, so it also refuses what it cannot read, and it refuses when a
-- finished item was made under the new names.
--
-- Usable ONLY while it can be established that no process has written under the
-- new names: the rehearsal, or a release cancelled before the new code started.
-- Starting the new release counts as writing (its background work does). After
-- that, fix forward. Run it whole, in one transaction (`psql -1 -v
-- ON_ERROR_STOP=1 -f`): its last statement takes 0254's row out of the migration
-- ledger, so the runner applies 0254 again the next time it runs. To go back
-- past 0253 as well, run this one first, then 0253's.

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
ALTER TABLE "image_provenance" DROP CONSTRAINT IF EXISTS "image_provenance_kind_check";
--> statement-breakpoint
-- ── The names: tables, columns, constraints, indexes, sequences ─────────────
DO $$
DECLARE r record; n integer := 0; done integer := 0;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('overhypes', 'memes'),
      ('overhype_enlargements', 'meme_enlargements'),
      ('quarantined_overhypes', 'quarantined_memes')
    ) AS v(was, becomes) LOOP
    IF to_regclass(quote_ident(r.was)) IS NOT NULL AND to_regclass(quote_ident(r.becomes)) IS NOT NULL THEN
      RAISE EXCEPTION '0254 reverse: both % and % exist; nothing is guessed', r.was, r.becomes;
    ELSIF to_regclass(quote_ident(r.was)) IS NOT NULL THEN EXECUTE format('ALTER TABLE %I RENAME TO %I', r.was, r.becomes); n := n + 1;
    ELSIF to_regclass(quote_ident(r.becomes)) IS NOT NULL THEN done := done + 1;
    ELSE RAISE EXCEPTION '0254 reverse: neither % nor % exists', r.was, r.becomes;
    END IF;
  END LOOP;
  FOR r IN SELECT v.*, EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = v.tbl::regclass AND attname = v.was AND NOT attisdropped) AS has_was,
                  EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = v.tbl::regclass AND attname = v.becomes AND NOT attisdropped) AS has_new FROM (VALUES
      ('meme_enlargements', 'overhype_id', 'meme_id'),
      ('quarantined_memes', 'overhype_id', 'meme_id'),
      ('share_intents', 'overhype_id', 'meme_id'),
      ('image_provenance', 'overhype_slug', 'meme_slug'),
      ('facts', 'legacy_ai_images', 'ai_meme_images')
    ) AS v(tbl, was, becomes) LOOP
    IF r.has_was AND r.has_new THEN RAISE EXCEPTION '0254 reverse: % has both % and %; nothing is guessed', r.tbl, r.was, r.becomes;
    ELSIF r.has_was THEN EXECUTE format('ALTER TABLE %I RENAME COLUMN %I TO %I', r.tbl, r.was, r.becomes); n := n + 1;
    ELSIF r.has_new THEN done := done + 1;
    ELSE RAISE EXCEPTION '0254 reverse: % has neither % nor %', r.tbl, r.was, r.becomes;
    END IF;
  END LOOP;
  -- A name a schema never had (built another way) is not needed by any reader, so it is skipped.
  FOR r IN SELECT * FROM (VALUES
      ('meme_enlargements', 'overhype_enlargements_ceiling_check', 'meme_enlargements_ceiling_check'),
      ('meme_enlargements', 'overhype_enlargements_done_check', 'meme_enlargements_done_check'),
      ('meme_enlargements', 'overhype_enlargements_enlargement_id_fkey', 'meme_enlargements_enlargement_id_fkey'),
      ('meme_enlargements', 'overhype_enlargements_overhype_id_fkey', 'meme_enlargements_meme_id_fkey'),
      ('meme_enlargements', 'overhype_enlargements_pkey', 'meme_enlargements_pkey'),
      ('meme_enlargements', 'overhype_enlargements_state_check', 'meme_enlargements_state_check'),
      ('memes', 'overhypes_audience_check', 'memes_audience_check'),
      ('memes', 'overhypes_created_by_id_users_id_fk', 'memes_created_by_id_users_id_fk'),
      ('memes', 'overhypes_fact_id_facts_id_fk', 'memes_fact_id_facts_id_fk'),
      ('memes', 'overhypes_image_transform_chk', 'memes_image_transform_chk'),
      ('memes', 'overhypes_permalink_slug_unique', 'memes_permalink_slug_unique'),
      ('memes', 'overhypes_pkey', 'memes_pkey'),
      ('memes', 'overhypes_status_check', 'memes_status_check'),
      ('quarantined_memes', 'quarantined_overhypes_content_origin_check', 'quarantined_memes_content_origin_check'),
      ('quarantined_memes', 'quarantined_overhypes_evidence_versions_check', 'quarantined_memes_evidence_versions_check'),
      ('quarantined_memes', 'quarantined_overhypes_overhype_id_overhypes_id_fk', 'quarantined_memes_meme_id_memes_id_fk'),
      ('quarantined_memes', 'quarantined_overhypes_pkey', 'quarantined_memes_pkey'),
      ('quarantined_memes', 'quarantined_overhypes_source_check', 'quarantined_memes_source_check'),
      ('quarantined_memes', 'quarantined_overhypes_user_id_users_id_fk', 'quarantined_memes_user_id_users_id_fk'),
      ('share_intents', 'share_intents_overhype_id_overhypes_id_fk', 'share_intents_meme_id_memes_id_fk')
    ) AS v(tbl, was, becomes) LOOP
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = r.tbl::regclass AND conname = r.was) THEN
      EXECUTE format('ALTER TABLE %I RENAME CONSTRAINT %I TO %I', r.tbl, r.was, r.becomes); n := n + 1;
    ELSE done := done + 1;
    END IF;
  END LOOP;
  FOR r IN SELECT * FROM (VALUES
      ('SEQUENCE', 'overhype_enlargements_id_seq', 'meme_enlargements_id_seq'),
      ('SEQUENCE', 'overhypes_id_seq', 'memes_id_seq'),
      ('SEQUENCE', 'quarantined_overhypes_id_seq', 'quarantined_memes_id_seq'),
      ('INDEX', 'IDX_image_provenance_overhype_slug', 'IDX_image_provenance_meme_slug'),
      ('INDEX', 'IDX_overhype_enlargements_enlargement', 'IDX_meme_enlargements_enlargement'),
      ('INDEX', 'IDX_overhype_enlargements_failed', 'IDX_meme_enlargements_failed'),
      ('INDEX', 'IDX_overhype_enlargements_overhype', 'IDX_meme_enlargements_meme'),
      ('INDEX', 'IDX_overhype_enlargements_open', 'IDX_meme_enlargements_open'),
      ('INDEX', 'IDX_overhype_enlargements_path', 'IDX_meme_enlargements_path'),
      ('INDEX', 'IDX_overhypes_artifact_type', 'IDX_memes_artifact_type'),
      ('INDEX', 'IDX_overhypes_created_by_id_id', 'IDX_memes_created_by_id_id'),
      ('INDEX', 'IDX_overhypes_deleted_at', 'IDX_memes_deleted_at'),
      ('INDEX', 'IDX_overhypes_image_source_ai_image', 'IDX_memes_image_source_ai_image'),
      ('INDEX', 'IDX_overhypes_image_source_upload_key', 'IDX_memes_image_source_upload_key'),
      ('INDEX', 'IDX_overhypes_purge_after', 'IDX_memes_purge_after'),
      ('INDEX', 'IDX_overhypes_reaction_people', 'IDX_memes_reaction_people'),
      ('INDEX', 'IDX_overhypes_reaction_total', 'IDX_memes_reaction_total'),
      ('INDEX', 'IDX_overhypes_status', 'IDX_memes_status'),
      ('INDEX', 'IDX_overhypes_unbaked', 'IDX_memes_unbaked'),
      ('INDEX', 'UQ_overhype_enlargements_active', 'UQ_meme_enlargements_active'),
      ('INDEX', 'idx_overhypes_created_by_id_created_at', 'idx_memes_created_by_id_created_at'),
      ('INDEX', 'idx_share_intents_overhype_created', 'idx_share_intents_meme_created')
    ) AS v(kind, was, becomes) LOOP
    IF to_regclass(quote_ident(r.was)) IS NOT NULL THEN EXECUTE format('ALTER %s %I RENAME TO %I', r.kind, r.was, r.becomes); n := n + 1;
    ELSE done := done + 1;
    END IF;
  END LOOP;
  RAISE NOTICE '0254 reverse: names: % changed, % already so', n, done;
END $$;
--> statement-breakpoint
-- ── The recorded file places go: every file is where the old code looks ───
DO $$
DECLARE elsewhere integer := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'memes'::regclass AND attname = 'file_path' AND NOT attisdropped) THEN
    EXECUTE $q$SELECT count(*) FROM memes WHERE file_path LIKE '/objects/overhypes/%'$q$ INTO elsewhere;
  END IF;
  -- A file under the new prefix was made by the new release: the old one would not find it.
  IF elsewhere > 0 THEN RAISE EXCEPTION '0254 reverse: % finished item(s) were made under the new names; fix forward', elsewhere; END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "memes" DROP CONSTRAINT IF EXISTS "overhypes_baked_file_check";
--> statement-breakpoint
ALTER TABLE "memes" DROP COLUMN IF EXISTS "file_path";
--> statement-breakpoint
-- ── The conversion ──────────────────────────────────────────────────────────
DO $$
DECLARE
  t record; n integer; already integer; stray text; left_over integer;
BEGIN
  FOR t IN SELECT * FROM (VALUES
      ('reactions', 'target_type', 'overhype', 'meme', ARRAY['fact', 'meme', 'ai_image', 'comment']),
      ('heat_events', 'item_kind', 'overhype', 'meme', ARRAY['fact', 'meme', 'ai_image']),
      ('item_status_records', 'item_kind', 'overhype', 'meme', ARRAY['fact', 'meme', 'ai_image']),
      ('content_reports', 'target_kind', 'overhype', 'meme', ARRAY['meme', 'ai_image', 'photo', 'fact', 'comment']),
      ('content_restrictions', 'target_kind', 'overhype', 'meme', ARRAY['meme', 'ai_image', 'photo', 'fact', 'comment']),
      ('preservation_claims', 'target_kind', 'overhype', 'meme', ARRAY['meme', 'ai_image', 'photo', 'fact', 'comment']),
      ('handling_copies', 'target_kind', 'overhype', 'meme', ARRAY['meme', 'ai_image', 'photo', 'fact', 'comment']),
      ('share_intents', 'item_kind', 'overhype', 'meme', ARRAY['meme', 'ai_image', 'fact']),
      ('picture_copy_conversion', 'kind', 'overhype_bake', 'meme_bake', ARRAY['member_upload', 'meme_bake', 'ai_image']),
      ('image_provenance', 'kind', 'overhype_bake', 'meme_bake', ARRAY['ai_render', 'comparison_cell', 'workbench', 'upload', 'meme_bake', 'meme_live', 'preview', 'download', 'ai_marked', 'ai_enlarged', 'screen_copy', 'overhype_live']),
      ('image_provenance', 'kind', 'overhype_live', 'meme_live', ARRAY['ai_render', 'comparison_cell', 'workbench', 'upload', 'meme_bake', 'meme_live', 'preview', 'download', 'ai_marked', 'ai_enlarged', 'screen_copy'])
    ) AS v(tbl, col, was, becomes, known) LOOP
    EXECUTE format('SELECT count(*) FROM %I WHERE %I = $1', t.tbl, t.col) INTO already USING t.becomes;
    -- The conversion row is one per kind: where both exist, the old one keeps its dates.
    IF t.tbl = 'picture_copy_conversion' AND already > 0 THEN
      DELETE FROM picture_copy_conversion WHERE kind = t.becomes AND EXISTS (SELECT 1 FROM picture_copy_conversion WHERE kind = t.was);
    END IF;
    EXECUTE format('UPDATE %I SET %I = $1 WHERE %I = $2', t.tbl, t.col, t.col) USING t.becomes, t.was;
    GET DIAGNOSTICS n = ROW_COUNT;
    EXECUTE format('SELECT string_agg(DISTINCT %I, '', ''), count(*) FROM %I WHERE NOT (%I = ANY ($1))', t.col, t.tbl, t.col) INTO stray, left_over USING t.known;
    RAISE NOTICE '0254 reverse: %.% %: % converted, % already converted, % left', t.tbl, t.col, t.becomes, n, already, left_over;
    IF left_over > 0 THEN RAISE EXCEPTION '0254 reverse: %.% holds % row(s) of a kind this migration does not know: %', t.tbl, t.col, left_over, stray; END IF;
  END LOOP;

  -- A report's known copies, order kept.
  UPDATE content_reports r SET known_copies = (
      SELECT jsonb_agg(CASE WHEN e.c->>'kind' = 'overhype' THEN jsonb_set(e.c, '{kind}', '"meme"') ELSE e.c END ORDER BY e.ord)
        FROM jsonb_array_elements(r.known_copies) WITH ORDINALITY AS e(c, ord))
    WHERE r.known_copies @> '[{"kind": "overhype"}]';
  GET DIAGNOSTICS n = ROW_COUNT;
  SELECT count(*) INTO left_over FROM content_reports r
    WHERE jsonb_typeof(r.known_copies) IS DISTINCT FROM 'array'
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.known_copies) = 'array' THEN r.known_copies ELSE '[]' END) c
                   WHERE COALESCE(c->>'kind', '') NOT IN ('meme', 'ai_image', 'photo', 'fact', 'comment'));
  RAISE NOTICE '0254 reverse: content_reports.known_copies: % converted, % left', n, left_over;
  IF left_over > 0 THEN RAISE EXCEPTION '0254 reverse: % report(s) list a known copy this migration cannot read', left_over; END IF;

  -- The case a later report on the same item joins, and disposal reads.
  UPDATE quarantined_memes SET request_metadata = jsonb_set(request_metadata, '{targetKind}', '"meme"')
    WHERE request_metadata->>'targetKind' = 'overhype';
  GET DIAGNOSTICS n = ROW_COUNT;
  SELECT count(*) INTO left_over FROM quarantined_memes
    WHERE request_metadata ? 'targetKind' AND COALESCE(request_metadata->>'targetKind', '') NOT IN ('meme', 'ai_image', 'photo', 'fact', 'comment');
  RAISE NOTICE '0254 reverse: quarantined_memes targetKind: % converted, % left', n, left_over;
  IF left_over > 0 THEN RAISE EXCEPTION '0254 reverse: % child-safety case(s) name a kind this migration does not know', left_over; END IF;

  -- Activity: made:<kind>:…, reactions:<kind>:…, status:<kind>:….
  UPDATE activity_feed SET event_key = regexp_replace(event_key, '^(made|reactions|status):overhype:', '\1:meme:')
    WHERE event_key ~ '^(made|reactions|status):overhype:';
  GET DIAGNOSTICS n = ROW_COUNT;
  SELECT count(*) INTO left_over FROM activity_feed WHERE event_key ~ '(^|:)overhype(:|$)';
  RAISE NOTICE '0254 reverse: activity_feed.event_key: % converted, % left', n, left_over;
  IF left_over > 0 THEN RAISE EXCEPTION '0254 reverse: % activity key(s) name the old kind in a form this migration cannot read', left_over; END IF;
  UPDATE activity_feed SET metadata = jsonb_set(metadata, '{itemKind}', '"meme"') WHERE metadata->>'itemKind' = 'overhype';
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE '0254 reverse: activity_feed itemKind: % converted', n;
  UPDATE activity_feed SET metadata = jsonb_set(metadata, '{href}', to_jsonb(regexp_replace(metadata->>'href', '^/o/', '/m/'))) WHERE metadata->>'href' LIKE '/o/%';
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE '0254 reverse: activity_feed href: % converted', n;

  -- The picture address each finished item keeps.
  UPDATE memes SET image_url = regexp_replace(image_url, '^/api/overhypes/', '/api/memes/') WHERE image_url LIKE '/api/overhypes/%';
  GET DIAGNOSTICS n = ROW_COUNT;
  SELECT count(*) INTO left_over FROM memes WHERE image_url LIKE '%/api/overhypes/%';
  RAISE NOTICE '0254 reverse: memes.image_url: % converted, % left', n, left_over;
  IF left_over > 0 THEN RAISE EXCEPTION '0254 reverse: % picture address(es) hold the old route in a form this migration cannot read', left_over; END IF;

  -- The larger files: why one failed, and the jobs making them, whatever their state.
  UPDATE meme_enlargements SET failure_code = regexp_replace(failure_code, '^overhype_enlargement_', 'meme_enlargement_') WHERE failure_code LIKE 'overhype\_enlargement\_%';
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE '0254 reverse: meme_enlargements.failure_code: % converted', n;
  UPDATE async_jobs SET queue = 'meme_enlargement', dedupe_key = regexp_replace(dedupe_key, '^overhype-enlargement:', 'meme-enlargement:'),
      payload = CASE WHEN payload ? 'overhypeEnlargementId' THEN (payload - 'overhypeEnlargementId') || jsonb_build_object('memeEnlargementId', payload->'overhypeEnlargementId') ELSE payload END
    WHERE queue = 'overhype_enlargement';
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE '0254 reverse: async_jobs meme_enlargement: % converted', n;

  -- The two feature keys: the new row first, then what refers to the old one, then the old one, which would cascade.
  FOR t IN SELECT * FROM (VALUES ('overhype_private_visibility', 'meme_private_visibility'), ('overhype_rate_limit_high', 'meme_rate_limit_high')) AS v(was, becomes) LOOP
    INSERT INTO feature_flags (key, display_name, description, created_at)
      SELECT t.becomes, display_name, description, created_at FROM feature_flags WHERE key = t.was ON CONFLICT (key) DO NOTHING;
    DELETE FROM tier_feature_permissions p WHERE p.feature_key = t.becomes AND EXISTS (SELECT 1 FROM tier_feature_permissions o WHERE o.feature_key = t.was AND o.tier = p.tier);
    UPDATE tier_feature_permissions SET feature_key = t.becomes WHERE feature_key = t.was;
    GET DIAGNOSTICS n = ROW_COUNT;
    DELETE FROM feature_flags WHERE key = t.was;
    RAISE NOTICE '0254 reverse: % is now %, % permission row(s) with it', t.was, t.becomes, n;
  END LOOP;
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
ALTER TABLE "image_provenance" ADD CONSTRAINT "image_provenance_kind_check" CHECK (("kind")::text = ANY (ARRAY[('ai_render'::character varying)::text, ('comparison_cell'::character varying)::text, ('workbench'::character varying)::text, ('upload'::character varying)::text, ('meme_bake'::character varying)::text, ('meme_live'::character varying)::text, ('preview'::character varying)::text, ('download'::character varying)::text, ('ai_marked'::character varying)::text, ('ai_enlarged'::character varying)::text, ('screen_copy'::character varying)::text]));
--> statement-breakpoint
ALTER TABLE "share_intents" ALTER COLUMN "item_kind" SET DEFAULT 'meme';
--> statement-breakpoint
ALTER TABLE "share_intents" ADD CONSTRAINT "share_intents_target_check" CHECK (
    ("item_kind" = 'meme' AND "meme_id" IS NOT NULL AND "ai_image_id" IS NULL AND "fact_id" IS NULL)
    OR ("item_kind" = 'ai_image' AND "ai_image_id" IS NOT NULL AND "meme_id" IS NULL AND "fact_id" IS NULL)
    OR ("item_kind" = 'fact' AND "fact_id" IS NOT NULL AND "meme_id" IS NULL AND "ai_image_id" IS NULL));
--> statement-breakpoint
-- A child-safety report finds its case by this table's name.
CREATE OR REPLACE FUNCTION ncmec_reports_link_quarantine() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  raw text;
BEGIN
  -- An explicit value always wins: the reconciler sets this column directly, and the
  -- trigger must never second-guess a caller that knows the linkage.
  IF NEW.quarantine_id IS NOT NULL THEN RETURN NEW; END IF;

  raw := NEW.request_metadata->>'quarantineId';
  -- Same bounded pattern as the backfill, for the same reason: a digit-only value can
  -- overflow bigint, and an exception here would abort the caller's quarantine transaction.
  IF raw IS NULL OR raw !~ '^[0-9]{1,18}$' THEN RETURN NEW; END IF;

  IF EXISTS (SELECT 1 FROM quarantined_memes q WHERE q.id = raw::bigint) THEN
    NEW.quarantine_id := raw::bigint;
  END IF;
  RETURN NEW;
END; $$;
--> statement-breakpoint
-- ── The ledger: 0254 is no longer applied (the row is known by its journal `when`) ──
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1794212400000;
