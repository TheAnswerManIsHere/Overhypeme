-- The old AI pictures leave the site, except the ones a meme needs, and so does the
-- retired CAPTCHA perk's settings row (W24 and W32 of David's walk; plan
-- docs/plans/PLAN_WALK_REMOVALS.md, approved by David 2026-12-22, amended
-- 2026-12-23; Issue #1566).
-- DATA ONLY, no DDL. DESTRUCTIVE ON PURPOSE. David is keeping these pictures: it
-- runs on a shared database only once api-server
-- scripts/archive-old-ai-pictures.ts has copied every one it holds into the
-- archive folder and checked it (the plan, amendment 1).
--
-- An old AI picture is a user_ai_images row of image_type 'reference' or
-- 'generic', made by styling that launch Phase 4 retired. Overhypes
-- ('member_picture') and ordinary uploads are never selected.
--
-- Kept, row, upload record and file, when any of these holds:
--   - any memes row, whatever its state, names it: its stored recipe
--     (image_source) or its image address contains the picture's path, or the
--     recipe holds its id (aiImageId);
--   - the same file is an upload record that is not the retired styling's
--     (transform 'pulid'), or is a profile photo, or is a member's current
--     profile picture;
--   - the same file is a quarantined meme's evidence.
-- facts.ai_meme_images, the old fact gallery, does not keep a picture: no page
-- serves it.
--
-- Row states:
--   - an old picture nothing above names: its row is deleted, the retired
--     styling's upload record of the same file is deleted, and the file is
--     queued in stored_file_deletions, whose hourly sweep removes it and its
--     screen-size copies (api-server lib/storedFileDeletions.ts);
--   - the same, where an Overhype, a kept picture or a recorded render
--     (image_prompt_attempts) has the same file: the row goes and the file is
--     not queued;
--   - none (production on 2026-12-23, a fresh database): only the settings row goes;
--   - a re-run, or a run after an interruption: the transaction rolled back or
--     committed whole, so it finds everything or nothing to do, and the queue
--     holds one open row per path.
--   - the previous release, while it still serves during a publish, lists fewer
--     old pictures and is otherwise unaffected; it writes no new ones.
--
-- comment_captcha_bypass: no code reads it since increment 1 of the same plan;
-- its tier permissions go with it (ON DELETE CASCADE, and by name here in case a
-- database's key was made without it).
--
-- Locks: memes is held against writes for the length of the run, so no meme can
-- come to name a picture between the reading and the deleting.
--
-- Rollback: none for the rows. The pictures are in the archive folder, whose
-- manifest keeps what each row said, and a snapshot of the development database
-- is taken before the run.
DO $$
DECLARE
  n_found integer; n_kept integer; n_rows integer; n_uploads integer; n_files integer; n_flags integer;
BEGIN
  -- A re-run in the same transaction finds its own working table.
  DROP TABLE IF EXISTS pg_temp.old_ai_pictures_going;
  LOCK TABLE memes IN SHARE MODE;

  SELECT count(*) INTO n_found FROM user_ai_images WHERE image_type IN ('reference', 'generic');

  CREATE TEMP TABLE old_ai_pictures_going ON COMMIT DROP AS
    SELECT u.id, u.storage_path
      FROM user_ai_images u
     WHERE u.image_type IN ('reference', 'generic')
       AND NOT EXISTS (
         SELECT 1 FROM memes m
          WHERE strpos(COALESCE(m.image_source::text, ''), u.storage_path) > 0
             OR strpos(m.image_url, u.storage_path) > 0
             OR m.image_source ->> 'aiImageId' = u.id::text)
       AND NOT EXISTS (
         SELECT 1 FROM upload_image_metadata x
          WHERE x.object_path = u.storage_path AND (x.transform IS DISTINCT FROM 'pulid' OR x.is_profile))
       AND NOT EXISTS (SELECT 1 FROM users p WHERE strpos(p.profile_image_url, u.storage_path) > 0)
       AND NOT EXISTS (SELECT 1 FROM quarantined_memes q WHERE q.evidence_object_path = u.storage_path);

  -- The file goes only when no row that stays has it.
  INSERT INTO stored_file_deletions (path, reason)
    SELECT DISTINCT g.storage_path, 'old_ai_pictures'
      FROM old_ai_pictures_going g
     WHERE NOT EXISTS (
       SELECT 1 FROM user_ai_images s
        WHERE (s.storage_path = g.storage_path OR s.marked_path = g.storage_path)
          AND s.id NOT IN (SELECT id FROM old_ai_pictures_going))
       AND NOT EXISTS (SELECT 1 FROM image_prompt_attempts a WHERE a.generated_image_object_path = g.storage_path)
  ON CONFLICT (path) WHERE done_at IS NULL DO NOTHING;
  GET DIAGNOSTICS n_files = ROW_COUNT;

  DELETE FROM upload_image_metadata x
   USING (SELECT DISTINCT storage_path FROM old_ai_pictures_going) g
   WHERE x.object_path = g.storage_path;
  GET DIAGNOSTICS n_uploads = ROW_COUNT;

  DELETE FROM user_ai_images WHERE id IN (SELECT id FROM old_ai_pictures_going);
  GET DIAGNOSTICS n_rows = ROW_COUNT;
  n_kept := n_found - n_rows;

  DELETE FROM tier_feature_permissions WHERE feature_key = 'comment_captcha_bypass';
  DELETE FROM feature_flags WHERE key = 'comment_captcha_bypass';
  GET DIAGNOSTICS n_flags = ROW_COUNT;

  RAISE NOTICE '[0248] old AI pictures %: kept for what still needs them %, deleted % (their upload records %), files queued for removal %; retired settings rows deleted %',
    n_found, n_kept, n_rows, n_uploads, n_files, n_flags;
END $$;
