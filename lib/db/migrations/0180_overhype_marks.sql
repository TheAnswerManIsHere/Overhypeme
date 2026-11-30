-- Someone Else from a stored photo, and the Overhype's drawn marks (plan
-- docs/plans/PLAN_OVERHYPE_WHO_2.md, Issue #1367). EXPAND only: every column
-- is nullable and new; nothing existing is rewritten or backfilled.
--
-- image_prompt_attempts:
--   member_reference_url           the engine copy of a stored (library) photo
--                                  drawn as Someone Else: 3-day vendor lifetime,
--                                  deleted once the attempt settles.
--   member_reference_cleaned_at    when that copy was deleted from the vendor.
--   member_reference_cleanup_error the last failed delete, retried next run.
--   member_watermark               the "overhype.me" mark choice frozen at
--                                  admission (Q41); NULL on older attempts = drawn.
--
-- user_ai_images:
--   marked_path                    the marked copy (both drawn marks) that every
--                                  member and public read serves; storage_path
--                                  stays the untouched engine original.

ALTER TABLE "image_prompt_attempts" ADD COLUMN IF NOT EXISTS "member_reference_url" text;
ALTER TABLE "image_prompt_attempts" ADD COLUMN IF NOT EXISTS "member_reference_cleaned_at" timestamp with time zone;
ALTER TABLE "image_prompt_attempts" ADD COLUMN IF NOT EXISTS "member_reference_cleanup_error" text;
ALTER TABLE "image_prompt_attempts" ADD COLUMN IF NOT EXISTS "member_watermark" boolean;

CREATE INDEX IF NOT EXISTS "IDX_ipa_member_reference_pending" ON "image_prompt_attempts" ("id") WHERE "member_reference_url" IS NOT NULL AND "member_reference_cleaned_at" IS NULL;

ALTER TABLE "user_ai_images" ADD COLUMN IF NOT EXISTS "marked_path" text;
--> statement-breakpoint

-- remove_watermark (Q41; decisions.md 2026-11-25): a member may leave the
-- visible "overhype.me" mark off a meme or an Overhype; "Made with AI" is never
-- removable. Legendary and admin on. ON CONFLICT DO NOTHING keeps any
-- operator's toggle.
INSERT INTO feature_flags (key, display_name, description) VALUES
  ('remove_watermark', 'Remove the Overhype.me watermark',
   'Leave the visible overhype.me mark off a meme or an Overhype. "Made with AI" is always drawn.')
ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint

INSERT INTO tier_feature_permissions (tier, feature_key, enabled) VALUES
  ('unregistered', 'remove_watermark', false),
  ('registered',   'remove_watermark', false),
  ('legendary',    'remove_watermark', true),
  ('admin',        'remove_watermark', true)
ON CONFLICT DO NOTHING;
--> statement-breakpoint

-- image_provenance.kind gains 'ai_marked': an Overhype's marked copy, whose
-- record is chained to its untouched engine original's. Widening only, so
-- every existing row still satisfies it.
ALTER TABLE "image_provenance" DROP CONSTRAINT IF EXISTS "image_provenance_kind_check";
--> statement-breakpoint
ALTER TABLE "image_provenance" ADD CONSTRAINT "image_provenance_kind_check" CHECK (((kind)::text = ANY (ARRAY[('ai_render'::character varying)::text, ('comparison_cell'::character varying)::text, ('workbench'::character varying)::text, ('upload'::character varying)::text, ('meme_bake'::character varying)::text, ('meme_live'::character varying)::text, ('preview'::character varying)::text, ('download'::character varying)::text, ('ai_marked'::character varying)::text])));
