-- The look catalogue cut to the short list (launch Phase 7, increment 6; plan
-- docs/plans/PLAN_PHASE7_IMAGE_OFFERING.md §6, approved by David 2026-11-25,
-- Issue #1289; the list itself is David's, Issue #888, Q2 → 1, 2026-11-28:
-- photoreal plus anime, 3D cartoon, caricature, retro photo and painting, in
-- that order, and the rest deleted, since deprecated means removed).
--
-- 1. Deletes every look_styles row outside the short list (sixteen on a
--    database that ran 0057 and 0123). Nothing references look_styles by
--    foreign key. What names a deleted id keeps it as history: a picture's
--    user_ai_images.look_style_id, an attempt's frozen style snapshot (which
--    carries the copy it drew with), a comparison panel. A request naming a
--    deleted id is refused as before (resolveRenderStyle: not_found).
--
-- 2. Writes the short list from artifacts/api-server/src/config/imageStyles.ts
--    (IMAGE_STYLES): label, description, copy, order, active. 'retro-photo' is
--    new; 'oil-painting' keeps its id and is labelled "Painting". The
--    preview_image_path of a row already present is left as it is.
--
-- Row-state matrix: a short-list row present → rewritten to the code copy;
-- absent → inserted; any other row → deleted; a re-run finds nothing to delete
-- and rewrites the same values. No admin path edits look_styles, so nothing
-- hand-made is overwritten.
--
-- Recovery: the previous release reads only active rows by id, so it runs
-- against this catalogue unchanged; the deleted rows' copy is in migrations
-- 0057, 0088 and 0123 if one is ever wanted back.

DO $$
DECLARE v_deleted integer; v_present integer;
BEGIN
  SELECT count(*) INTO v_present FROM "look_styles" WHERE "id" IN ('none', 'anime', '3d-cartoon', 'caricature', 'retro-photo', 'oil-painting');
  DELETE FROM "look_styles" WHERE "id" NOT IN ('none', 'anime', '3d-cartoon', 'caricature', 'retro-photo', 'oil-painting');
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RAISE NOTICE '0188: look_styles — deleted %, short-list rows already present %', v_deleted, v_present;
END $$;--> statement-breakpoint
INSERT INTO "look_styles" ("id", "label", "description", "prompt_suffix", "prompt_suffix_reference", "sort_order", "is_active")
VALUES
  ('none', 'Default (No Style)', 'No style transformation — render naturally.', '', '', 1, true),
  ('anime', 'Anime', 'A hand-drawn Japanese animation still.', 'Illustrated in detailed Japanese anime style: bold outlines, cel-shaded rendering, expressive features, and vibrant color saturation.', 'Reimagine this person/scene in detailed Japanese anime style: bold outlines, cel-shaded rendering, expressive features, and vibrant color saturation.', 2, true),
  ('3d-cartoon', '3D Cartoon', 'A still from a 3D animated feature film.', 'Rendered as a 3D animated feature-film still: stylized cartoon proportions, soft rounded forms, smooth subsurface-lit materials, and bright global illumination.', 'Reimagine this person/scene as a 3D animated feature-film still: stylized cartoon proportions, soft rounded forms, smooth subsurface-lit materials, and bright global illumination.', 3, true),
  ('caricature', 'Caricature', 'A classic hand-drawn caricature.', 'Drawn as a classic caricature illustration: exaggerated signature features on an oversized head, a small body, expressive linework, and bold painted color.', 'Transform this person into a classic caricature illustration: exaggerated signature features on an oversized head, a small body, expressive linework, and bold painted color.', 4, true),
  ('retro-photo', 'Retro Photo', 'A 1990s snapshot on film.', 'Rendered as a 1990s film snapshot: direct on-camera flash, slightly faded warm color, soft film grain, and the look of a drugstore print.', 'Reimagine this as a 1990s film snapshot: direct on-camera flash, slightly faded warm color, soft film grain, and the look of a drugstore print.', 5, true),
  ('oil-painting', 'Painting', 'A classical oil painting.', 'Rendered as a classical oil painting: visible brushstrokes, rich impasto texture, and Rembrandt-style chiaroscuro.', 'Transform this into a classical oil painting: visible brushstrokes, rich impasto texture, and Rembrandt-style chiaroscuro.', 6, true)
ON CONFLICT ("id") DO UPDATE SET
  "label" = EXCLUDED."label",
  "description" = EXCLUDED."description",
  "prompt_suffix" = EXCLUDED."prompt_suffix",
  "prompt_suffix_reference" = EXCLUDED."prompt_suffix_reference",
  "sort_order" = EXCLUDED."sort_order",
  "is_active" = true,
  "updated_at" = now();
