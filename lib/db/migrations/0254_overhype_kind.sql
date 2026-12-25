-- The finished, captioned thing is stored as an Overhype (docs/plans/PLAN_OVERHYPE_RENAME.md,
-- increment 2; approved by David 2026-12-24; Issue #2297): the kind 'meme' becomes
-- 'overhype' everywhere it is an identity, and the tables, columns, constraints and
-- indexes take the same name. 0253 gave the word up first, so it never means two
-- things. A finished one and an AI Image can share a numeric id: the kind is
-- converted and no id is ever changed.
--
-- 1. Names: memes, meme_enlargements and quarantined_memes, the columns meme_id and
--    meme_slug, facts.ai_meme_images (now legacy_ai_images: pictures without words,
--    from the pipeline before AI Images), and everything named after them.
-- 2. overhypes.file_path records where each baked file already is. Files do not move:
--    a new one is stored under overhypes/, an existing one is read at its recorded place.
-- 3. Kind columns: reactions, heat_events, item_status_records, content_reports,
--    content_restrictions, preservation_claims, handling_copies, share_intents,
--    picture_copy_conversion, image_provenance (meme_bake, meme_live), with their
--    checks and a default.
-- 4. Kinds and addresses inside JSON or text that a later step reads back: known
--    copies, the child-safety case identity, activity keys, kinds and addresses
--    (/m/<slug> becomes /o/<slug>), image_url, the larger files' failure codes and jobs.
-- 5. The two feature keys, moved without touching what any tier may do.
--
-- Left as written, because they are records of what happened: a submitted report
-- (form, target_snapshot), ncmec_reports, admin_actions, the permission audit and
-- retired-settings captures, evidence paths, provenance snapshots and object paths,
-- and every email, one still queued included.
--
-- Row-state matrix: an old kind or name becomes the new one, same id, same
-- relations; a row already converted is untouched (every statement matches the old
-- value only); soft-deleted, quarantined and restricted rows convert like any other;
-- a kind this migration does not know, a reference it cannot read, or a schema that
-- holds a name in both forms stops it, and nothing is changed (one transaction).
--
-- Reverse: reverse/0254_overhype_kind.sql, usable only while nothing has been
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
ALTER TABLE "image_provenance" DROP CONSTRAINT IF EXISTS "image_provenance_kind_check";
--> statement-breakpoint
-- ── The names: tables, columns, constraints, indexes, sequences ─────────────
DO $$
DECLARE r record; n integer := 0; done integer := 0;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('memes', 'overhypes'),
      ('meme_enlargements', 'overhype_enlargements'),
      ('quarantined_memes', 'quarantined_overhypes')
    ) AS v(was, becomes) LOOP
    IF to_regclass(quote_ident(r.was)) IS NOT NULL AND to_regclass(quote_ident(r.becomes)) IS NOT NULL THEN
      RAISE EXCEPTION '0254: both % and % exist; nothing is guessed', r.was, r.becomes;
    ELSIF to_regclass(quote_ident(r.was)) IS NOT NULL THEN EXECUTE format('ALTER TABLE %I RENAME TO %I', r.was, r.becomes); n := n + 1;
    ELSIF to_regclass(quote_ident(r.becomes)) IS NOT NULL THEN done := done + 1;
    ELSE RAISE EXCEPTION '0254: neither % nor % exists', r.was, r.becomes;
    END IF;
  END LOOP;
  FOR r IN SELECT v.*, EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = v.tbl::regclass AND attname = v.was AND NOT attisdropped) AS has_was,
                  EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = v.tbl::regclass AND attname = v.becomes AND NOT attisdropped) AS has_new FROM (VALUES
      ('overhype_enlargements', 'meme_id', 'overhype_id'),
      ('quarantined_overhypes', 'meme_id', 'overhype_id'),
      ('share_intents', 'meme_id', 'overhype_id'),
      ('image_provenance', 'meme_slug', 'overhype_slug'),
      ('facts', 'ai_meme_images', 'legacy_ai_images')
    ) AS v(tbl, was, becomes) LOOP
    IF r.has_was AND r.has_new THEN RAISE EXCEPTION '0254: % has both % and %; nothing is guessed', r.tbl, r.was, r.becomes;
    ELSIF r.has_was THEN EXECUTE format('ALTER TABLE %I RENAME COLUMN %I TO %I', r.tbl, r.was, r.becomes); n := n + 1;
    ELSIF r.has_new THEN done := done + 1;
    ELSE RAISE EXCEPTION '0254: % has neither % nor %', r.tbl, r.was, r.becomes;
    END IF;
  END LOOP;
  -- A name a schema never had (built another way) is not needed by any reader, so it is skipped.
  FOR r IN SELECT * FROM (VALUES
      ('overhype_enlargements', 'meme_enlargements_ceiling_check', 'overhype_enlargements_ceiling_check'),
      ('overhype_enlargements', 'meme_enlargements_done_check', 'overhype_enlargements_done_check'),
      ('overhype_enlargements', 'meme_enlargements_enlargement_id_fkey', 'overhype_enlargements_enlargement_id_fkey'),
      ('overhype_enlargements', 'meme_enlargements_meme_id_fkey', 'overhype_enlargements_overhype_id_fkey'),
      ('overhype_enlargements', 'meme_enlargements_pkey', 'overhype_enlargements_pkey'),
      ('overhype_enlargements', 'meme_enlargements_state_check', 'overhype_enlargements_state_check'),
      ('overhypes', 'memes_audience_check', 'overhypes_audience_check'),
      ('overhypes', 'memes_created_by_id_users_id_fk', 'overhypes_created_by_id_users_id_fk'),
      ('overhypes', 'memes_fact_id_facts_id_fk', 'overhypes_fact_id_facts_id_fk'),
      ('overhypes', 'memes_image_transform_chk', 'overhypes_image_transform_chk'),
      ('overhypes', 'memes_permalink_slug_unique', 'overhypes_permalink_slug_unique'),
      ('overhypes', 'memes_pkey', 'overhypes_pkey'),
      ('overhypes', 'memes_status_check', 'overhypes_status_check'),
      ('quarantined_overhypes', 'quarantined_memes_content_origin_check', 'quarantined_overhypes_content_origin_check'),
      ('quarantined_overhypes', 'quarantined_memes_evidence_versions_check', 'quarantined_overhypes_evidence_versions_check'),
      ('quarantined_overhypes', 'quarantined_memes_meme_id_memes_id_fk', 'quarantined_overhypes_overhype_id_overhypes_id_fk'),
      ('quarantined_overhypes', 'quarantined_memes_pkey', 'quarantined_overhypes_pkey'),
      ('quarantined_overhypes', 'quarantined_memes_source_check', 'quarantined_overhypes_source_check'),
      ('quarantined_overhypes', 'quarantined_memes_user_id_users_id_fk', 'quarantined_overhypes_user_id_users_id_fk'),
      ('share_intents', 'share_intents_meme_id_memes_id_fk', 'share_intents_overhype_id_overhypes_id_fk')
    ) AS v(tbl, was, becomes) LOOP
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = r.tbl::regclass AND conname = r.was) THEN
      EXECUTE format('ALTER TABLE %I RENAME CONSTRAINT %I TO %I', r.tbl, r.was, r.becomes); n := n + 1;
    ELSE done := done + 1;
    END IF;
  END LOOP;
  FOR r IN SELECT * FROM (VALUES
      ('SEQUENCE', 'meme_enlargements_id_seq', 'overhype_enlargements_id_seq'),
      ('SEQUENCE', 'memes_id_seq', 'overhypes_id_seq'),
      ('SEQUENCE', 'quarantined_memes_id_seq', 'quarantined_overhypes_id_seq'),
      ('INDEX', 'IDX_image_provenance_meme_slug', 'IDX_image_provenance_overhype_slug'),
      ('INDEX', 'IDX_meme_enlargements_enlargement', 'IDX_overhype_enlargements_enlargement'),
      ('INDEX', 'IDX_meme_enlargements_failed', 'IDX_overhype_enlargements_failed'),
      ('INDEX', 'IDX_meme_enlargements_meme', 'IDX_overhype_enlargements_overhype'),
      ('INDEX', 'IDX_meme_enlargements_open', 'IDX_overhype_enlargements_open'),
      ('INDEX', 'IDX_meme_enlargements_path', 'IDX_overhype_enlargements_path'),
      ('INDEX', 'IDX_memes_artifact_type', 'IDX_overhypes_artifact_type'),
      ('INDEX', 'IDX_memes_created_by_id_id', 'IDX_overhypes_created_by_id_id'),
      ('INDEX', 'IDX_memes_deleted_at', 'IDX_overhypes_deleted_at'),
      ('INDEX', 'IDX_memes_image_source_ai_image', 'IDX_overhypes_image_source_ai_image'),
      ('INDEX', 'IDX_memes_image_source_upload_key', 'IDX_overhypes_image_source_upload_key'),
      ('INDEX', 'IDX_memes_purge_after', 'IDX_overhypes_purge_after'),
      ('INDEX', 'IDX_memes_reaction_people', 'IDX_overhypes_reaction_people'),
      ('INDEX', 'IDX_memes_reaction_total', 'IDX_overhypes_reaction_total'),
      ('INDEX', 'IDX_memes_status', 'IDX_overhypes_status'),
      ('INDEX', 'IDX_memes_unbaked', 'IDX_overhypes_unbaked'),
      ('INDEX', 'UQ_meme_enlargements_active', 'UQ_overhype_enlargements_active'),
      ('INDEX', 'idx_memes_created_by_id_created_at', 'idx_overhypes_created_by_id_created_at'),
      ('INDEX', 'idx_share_intents_meme_created', 'idx_share_intents_overhype_created')
    ) AS v(kind, was, becomes) LOOP
    IF to_regclass(quote_ident(r.was)) IS NOT NULL THEN EXECUTE format('ALTER %s %I RENAME TO %I', r.kind, r.was, r.becomes); n := n + 1;
    ELSE done := done + 1;
    END IF;
  END LOOP;
  RAISE NOTICE '0254: names: % changed, % already so', n, done;
END $$;
--> statement-breakpoint
-- ── Where each baked file already is ───────────────────────────────────────
ALTER TABLE "overhypes" ADD COLUMN IF NOT EXISTS "file_path" text;
--> statement-breakpoint
DO $$
DECLARE n integer; left_over integer;
BEGIN
  -- The one key a baked file was ever stored under before this: memes/<first two hex of sha256 of "<slug>.jpg">/<slug>.jpg.
  UPDATE overhypes SET file_path = '/objects/memes/' || left(encode(sha256(convert_to(permalink_slug || '.jpg', 'UTF8')), 'hex'), 2) || '/' || permalink_slug || '.jpg'
    WHERE baked_at IS NOT NULL AND file_path IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  SELECT count(*) INTO left_over FROM overhypes WHERE baked_at IS NOT NULL AND file_path IS NULL;
  RAISE NOTICE '0254: overhypes.file_path: % recorded, % left', n, left_over;
END $$;
--> statement-breakpoint
ALTER TABLE "overhypes" DROP CONSTRAINT IF EXISTS "overhypes_baked_file_check";
--> statement-breakpoint
ALTER TABLE "overhypes" ADD CONSTRAINT "overhypes_baked_file_check" CHECK ("baked_at" IS NULL OR "file_path" IS NOT NULL);
--> statement-breakpoint
-- ── The conversion ──────────────────────────────────────────────────────────
DO $$
DECLARE
  t record; n integer; already integer; stray text; left_over integer;
BEGIN
  FOR t IN SELECT * FROM (VALUES
      ('reactions', 'target_type', 'meme', 'overhype', ARRAY['fact', 'overhype', 'ai_image', 'comment']),
      ('heat_events', 'item_kind', 'meme', 'overhype', ARRAY['fact', 'overhype', 'ai_image']),
      ('item_status_records', 'item_kind', 'meme', 'overhype', ARRAY['fact', 'overhype', 'ai_image']),
      ('content_reports', 'target_kind', 'meme', 'overhype', ARRAY['overhype', 'ai_image', 'photo', 'fact', 'comment']),
      ('content_restrictions', 'target_kind', 'meme', 'overhype', ARRAY['overhype', 'ai_image', 'photo', 'fact', 'comment']),
      ('preservation_claims', 'target_kind', 'meme', 'overhype', ARRAY['overhype', 'ai_image', 'photo', 'fact', 'comment']),
      ('handling_copies', 'target_kind', 'meme', 'overhype', ARRAY['overhype', 'ai_image', 'photo', 'fact', 'comment']),
      ('share_intents', 'item_kind', 'meme', 'overhype', ARRAY['overhype', 'ai_image', 'fact']),
      ('picture_copy_conversion', 'kind', 'meme_bake', 'overhype_bake', ARRAY['member_upload', 'overhype_bake', 'ai_image']),
      ('image_provenance', 'kind', 'meme_bake', 'overhype_bake', ARRAY['ai_render', 'comparison_cell', 'workbench', 'upload', 'overhype_bake', 'overhype_live', 'preview', 'download', 'ai_marked', 'ai_enlarged', 'screen_copy', 'meme_live']),
      ('image_provenance', 'kind', 'meme_live', 'overhype_live', ARRAY['ai_render', 'comparison_cell', 'workbench', 'upload', 'overhype_bake', 'overhype_live', 'preview', 'download', 'ai_marked', 'ai_enlarged', 'screen_copy'])
    ) AS v(tbl, col, was, becomes, known) LOOP
    EXECUTE format('SELECT count(*) FROM %I WHERE %I = $1', t.tbl, t.col) INTO already USING t.becomes;
    -- The conversion row is one per kind: where both exist, the old one keeps its dates.
    IF t.tbl = 'picture_copy_conversion' AND already > 0 THEN
      DELETE FROM picture_copy_conversion WHERE kind = t.becomes AND EXISTS (SELECT 1 FROM picture_copy_conversion WHERE kind = t.was);
    END IF;
    EXECUTE format('UPDATE %I SET %I = $1 WHERE %I = $2', t.tbl, t.col, t.col) USING t.becomes, t.was;
    GET DIAGNOSTICS n = ROW_COUNT;
    EXECUTE format('SELECT string_agg(DISTINCT %I, '', ''), count(*) FROM %I WHERE NOT (%I = ANY ($1))', t.col, t.tbl, t.col) INTO stray, left_over USING t.known;
    RAISE NOTICE '0254: %.% %: % converted, % already converted, % left', t.tbl, t.col, t.becomes, n, already, left_over;
    IF left_over > 0 THEN RAISE EXCEPTION '0254: %.% holds % row(s) of a kind this migration does not know: %', t.tbl, t.col, left_over, stray; END IF;
  END LOOP;

  -- A report's known copies, order kept.
  UPDATE content_reports r SET known_copies = (
      SELECT jsonb_agg(CASE WHEN e.c->>'kind' = 'meme' THEN jsonb_set(e.c, '{kind}', '"overhype"') ELSE e.c END ORDER BY e.ord)
        FROM jsonb_array_elements(r.known_copies) WITH ORDINALITY AS e(c, ord))
    WHERE r.known_copies @> '[{"kind": "meme"}]';
  GET DIAGNOSTICS n = ROW_COUNT;
  SELECT count(*) INTO left_over FROM content_reports r
    WHERE jsonb_typeof(r.known_copies) IS DISTINCT FROM 'array'
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.known_copies) = 'array' THEN r.known_copies ELSE '[]' END) c
                   WHERE COALESCE(c->>'kind', '') NOT IN ('overhype', 'ai_image', 'photo', 'fact', 'comment'));
  RAISE NOTICE '0254: content_reports.known_copies: % converted, % left', n, left_over;
  IF left_over > 0 THEN RAISE EXCEPTION '0254: % report(s) list a known copy this migration cannot read', left_over; END IF;

  -- The case a later report on the same item joins, and disposal reads.
  UPDATE quarantined_overhypes SET request_metadata = jsonb_set(request_metadata, '{targetKind}', '"overhype"')
    WHERE request_metadata->>'targetKind' = 'meme';
  GET DIAGNOSTICS n = ROW_COUNT;
  SELECT count(*) INTO left_over FROM quarantined_overhypes
    WHERE request_metadata ? 'targetKind' AND COALESCE(request_metadata->>'targetKind', '') NOT IN ('overhype', 'ai_image', 'photo', 'fact', 'comment');
  RAISE NOTICE '0254: quarantined_overhypes targetKind: % converted, % left', n, left_over;
  IF left_over > 0 THEN RAISE EXCEPTION '0254: % child-safety case(s) name a kind this migration does not know', left_over; END IF;

  -- Activity: made:<kind>:…, reactions:<kind>:…, status:<kind>:….
  UPDATE activity_feed SET event_key = regexp_replace(event_key, '^(made|reactions|status):meme:', '\1:overhype:')
    WHERE event_key ~ '^(made|reactions|status):meme:';
  GET DIAGNOSTICS n = ROW_COUNT;
  SELECT count(*) INTO left_over FROM activity_feed WHERE event_key ~ '(^|:)meme(:|$)';
  RAISE NOTICE '0254: activity_feed.event_key: % converted, % left', n, left_over;
  IF left_over > 0 THEN RAISE EXCEPTION '0254: % activity key(s) name the old kind in a form this migration cannot read', left_over; END IF;
  UPDATE activity_feed SET metadata = jsonb_set(metadata, '{itemKind}', '"overhype"') WHERE metadata->>'itemKind' = 'meme';
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE '0254: activity_feed itemKind: % converted', n;
  UPDATE activity_feed SET metadata = jsonb_set(metadata, '{href}', to_jsonb(regexp_replace(metadata->>'href', '^/m/', '/o/'))) WHERE metadata->>'href' LIKE '/m/%';
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE '0254: activity_feed href: % converted', n;

  -- The picture address each finished item keeps.
  UPDATE overhypes SET image_url = regexp_replace(image_url, '^/api/memes/', '/api/overhypes/') WHERE image_url LIKE '/api/memes/%';
  GET DIAGNOSTICS n = ROW_COUNT;
  SELECT count(*) INTO left_over FROM overhypes WHERE image_url LIKE '%/api/memes/%';
  RAISE NOTICE '0254: overhypes.image_url: % converted, % left', n, left_over;
  IF left_over > 0 THEN RAISE EXCEPTION '0254: % picture address(es) hold the old route in a form this migration cannot read', left_over; END IF;

  -- The larger files: why one failed, and the jobs making them, whatever their state.
  UPDATE overhype_enlargements SET failure_code = regexp_replace(failure_code, '^meme_enlargement_', 'overhype_enlargement_') WHERE failure_code LIKE 'meme\_enlargement\_%';
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE '0254: overhype_enlargements.failure_code: % converted', n;
  UPDATE async_jobs SET queue = 'overhype_enlargement', dedupe_key = regexp_replace(dedupe_key, '^meme-enlargement:', 'overhype-enlargement:'),
      payload = CASE WHEN payload ? 'memeEnlargementId' THEN (payload - 'memeEnlargementId') || jsonb_build_object('overhypeEnlargementId', payload->'memeEnlargementId') ELSE payload END
    WHERE queue = 'meme_enlargement';
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE '0254: async_jobs overhype_enlargement: % converted', n;

  -- The two feature keys: the new row first, then what refers to the old one, then the old one, which would cascade.
  FOR t IN SELECT * FROM (VALUES ('meme_private_visibility', 'overhype_private_visibility'), ('meme_rate_limit_high', 'overhype_rate_limit_high')) AS v(was, becomes) LOOP
    INSERT INTO feature_flags (key, display_name, description, created_at)
      SELECT t.becomes, display_name, description, created_at FROM feature_flags WHERE key = t.was ON CONFLICT (key) DO NOTHING;
    DELETE FROM tier_feature_permissions p WHERE p.feature_key = t.becomes AND EXISTS (SELECT 1 FROM tier_feature_permissions o WHERE o.feature_key = t.was AND o.tier = p.tier);
    UPDATE tier_feature_permissions SET feature_key = t.becomes WHERE feature_key = t.was;
    GET DIAGNOSTICS n = ROW_COUNT;
    DELETE FROM feature_flags WHERE key = t.was;
    RAISE NOTICE '0254: % is now %, % permission row(s) with it', t.was, t.becomes, n;
  END LOOP;
END $$;
--> statement-breakpoint
-- ── The same rules, in the new words ────────────────────────────────────────
ALTER TABLE "reactions" ADD CONSTRAINT "reactions_target_type_check" CHECK (("target_type")::text = ANY (ARRAY[('fact'::character varying)::text, ('overhype'::character varying)::text, ('ai_image'::character varying)::text, ('comment'::character varying)::text]));
--> statement-breakpoint
ALTER TABLE "heat_events" ADD CONSTRAINT "heat_events_item_kind_check" CHECK (("item_kind")::text = ANY (ARRAY[('fact'::character varying)::text, ('overhype'::character varying)::text, ('ai_image'::character varying)::text]));
--> statement-breakpoint
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_target_kind_chk" CHECK (("target_kind")::text = ANY (ARRAY[('overhype'::character varying)::text, ('ai_image'::character varying)::text, ('photo'::character varying)::text, ('fact'::character varying)::text, ('comment'::character varying)::text]));
--> statement-breakpoint
ALTER TABLE "content_restrictions" ADD CONSTRAINT "content_restrictions_target_kind_chk" CHECK (("target_kind")::text = ANY (ARRAY[('overhype'::character varying)::text, ('ai_image'::character varying)::text, ('photo'::character varying)::text, ('fact'::character varying)::text, ('comment'::character varying)::text]));
--> statement-breakpoint
ALTER TABLE "image_provenance" ADD CONSTRAINT "image_provenance_kind_check" CHECK (("kind")::text = ANY (ARRAY[('ai_render'::character varying)::text, ('comparison_cell'::character varying)::text, ('workbench'::character varying)::text, ('upload'::character varying)::text, ('overhype_bake'::character varying)::text, ('overhype_live'::character varying)::text, ('preview'::character varying)::text, ('download'::character varying)::text, ('ai_marked'::character varying)::text, ('ai_enlarged'::character varying)::text, ('screen_copy'::character varying)::text]));
--> statement-breakpoint
ALTER TABLE "share_intents" ALTER COLUMN "item_kind" SET DEFAULT 'overhype';
--> statement-breakpoint
ALTER TABLE "share_intents" ADD CONSTRAINT "share_intents_target_check" CHECK (
    ("item_kind" = 'overhype' AND "overhype_id" IS NOT NULL AND "ai_image_id" IS NULL AND "fact_id" IS NULL)
    OR ("item_kind" = 'ai_image' AND "ai_image_id" IS NOT NULL AND "overhype_id" IS NULL AND "fact_id" IS NULL)
    OR ("item_kind" = 'fact' AND "fact_id" IS NOT NULL AND "overhype_id" IS NULL AND "ai_image_id" IS NULL));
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

  IF EXISTS (SELECT 1 FROM quarantined_overhypes q WHERE q.id = raw::bigint) THEN
    NEW.quarantine_id := raw::bigint;
  END IF;
  RETURN NEW;
END; $$;
