-- One name everywhere, increment 4 (docs/plans/PLAN_OVERHYPE_RENAME.md, PI-11;
-- Issue #2297): the names and descriptions the read-only Features screen shows
-- say "Overhype" for the finished thing and "AI Image" for the bare AI picture.
-- Words only: no key, no row and no permission changes, and what a tier may do
-- is the code's (featureAccess.ts, ENTITLEMENT_GRID).
--
-- Row states: a wording some migration once wrote, or one dev has held since
-- before the first of them ("Private Memes") -> the new one; the new one,
-- a re-run included -> kept; any other wording -> kept, and named in the log;
-- no such row -> nothing.
--
-- Rollback: reverse/0255_feature_labels.sql. An older release only shows these
-- words, so it runs correctly without it.

DO $$
DECLARE
  w record;
  n integer;
  converted integer := 0;
  already integer := 0;
  unknown integer := 0;
BEGIN
  CREATE TEMP TABLE label_words (key text, col text, was text, becomes text) ON COMMIT DROP;
  INSERT INTO label_words VALUES
    ('overhype_private_visibility', 'display_name', 'Private Meme Visibility', 'Private Overhypes'),
    ('overhype_private_visibility', 'display_name', 'Private Memes', 'Private Overhypes'),
    ('overhype_private_visibility', 'description', 'Ability to create private (unlisted) memes', 'Make Overhypes that are not visible to the public.'),
    ('overhype_private_visibility', 'description', 'Allows users to create memes that are not visible to the public', 'Make Overhypes that are not visible to the public.'),
    ('overhype_rate_limit_high', 'display_name', 'High Meme Rate Limit', 'High Overhype Rate Limit'),
    ('overhype_rate_limit_high', 'description', 'Higher daily meme save cap (200/day instead of 30/day).', 'Higher daily Overhype save cap (200/day instead of 30/day).'),
    ('overhype_rate_limit_high', 'description', 'Grants a higher meme generation rate limit (100/hour instead of 10/hour)', 'Higher daily Overhype save cap (200/day instead of 30/day).'),
    ('remove_watermark', 'description', 'Leave the visible overhype.me mark off a meme or an Overhype. "Made with AI" is always drawn.', 'Leave the visible overhype.me mark off an Overhype or an AI Image. "Made with AI" is always drawn.'),
    ('styled_looks', 'description', 'Pick the styled looks (anime, 3D cartoon, caricature, retro photo, painting) for an Overhype. Anyone may pick any look for the Overhype their free Hy pays for.', 'Pick the styled looks (anime, 3D cartoon, caricature, retro photo, painting) for an AI Image. Anyone may pick any look for the AI Image their free Hy pays for.'),
    ('max_it', 'description', 'Enlarge one of your own Overhypes once, so its full-screen view and download are sharper and higher resolution.', 'Enlarge one of your own AI Images, or the picture an Overhype of yours was made from, once, so its full-screen view and download are sharper and higher resolution.'),
    ('virtual_outfits', 'description', 'Put the star of an Overhype in one of our outfits. Anyone may use any outfit for the Overhype their free Hy pays for.', 'Put the star of an AI Image in one of our outfits. Anyone may use any outfit for the AI Image their free Hy pays for.');

  FOR w IN SELECT f.key, c.col, CASE c.col WHEN 'display_name' THEN f.display_name ELSE f.description END AS says
             FROM feature_flags f JOIN (SELECT DISTINCT key, col FROM label_words) c ON c.key = f.key ORDER BY 1, 2 LOOP
    IF EXISTS (SELECT 1 FROM label_words l WHERE l.key = w.key AND l.col = w.col AND l.becomes = w.says) THEN
      already := already + 1;
    ELSIF EXISTS (SELECT 1 FROM label_words l WHERE l.key = w.key AND l.col = w.col AND l.was = w.says) THEN
      IF w.col = 'display_name' THEN
        UPDATE feature_flags f SET display_name = l.becomes FROM label_words l WHERE f.key = w.key AND l.key = f.key AND l.col = w.col AND l.was = f.display_name;
      ELSE
        UPDATE feature_flags f SET description = l.becomes FROM label_words l WHERE f.key = w.key AND l.key = f.key AND l.col = w.col AND l.was = f.description;
      END IF;
      GET DIAGNOSTICS n = ROW_COUNT;
      converted := converted + n;
    ELSE
      unknown := unknown + 1;
      RAISE NOTICE '0255: feature_flags % %: left as it is, not a wording this migration knows: %', w.key, w.col, coalesce(w.says, '(empty)');
    END IF;
  END LOOP;
  RAISE NOTICE '0255: feature_flags labels: % converted, % already converted, % left', converted, already, unknown;
END $$;
