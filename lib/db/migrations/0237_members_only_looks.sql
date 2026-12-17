-- Members-only looks (launch Phase 17, plan 3, increment 2, L1-L8;
-- docs/plans/PLAN_PHASE17_LOOKS_MAXIT.md, approved by David 2026-12-13;
-- Q80: 3; Issue #1566). EXPAND only: one new column with a default, and the
-- label row of a new grid feature. Nothing the previous release reads changes
-- meaning: it never reads the column, and the grid lives in code
-- (featureAccess.ts, ENTITLEMENT_GRID), so a feature_flags label it does not
-- list is never consulted by it.
--
-- 1. look_styles.members_only: whether a look is chosen only with Legendary
--    (the grid feature `styled_looks`) or for the picture a member's free
--    Hy pays for. NOT NULL DEFAULT true, so a row added later is locked until
--    someone opens it: `/look-styles` lists every active row and style
--    resolution accepts any active row with valid copy, so the safe default
--    is locked. artifacts/api-server/src/config/imageStyles.ts carries the
--    code copy (`membersOnly`); lookCatalogue.test.ts asserts the two agree.
--
-- 2. feature_flags gains the label of `styled_looks`, which the read-only
--    Features page shows. ON CONFLICT DO NOTHING keeps any existing label.
--
-- Row-state matrix (look_styles):
--   'none' (photoreal)                         -> false
--   'anime', '3d-cartoon', 'caricature',
--   'retro-photo', 'oil-painting'              -> true
--   any other row (none exist after 0188)      -> true, by the default
--   a re-run                                   -> the same values; "changed"
--                                                 counts 0
-- The NOTICE reports how many rows were set each way, so a run on a database
-- that holds more or fewer rows than expected shows it.
--
-- Rollback: the previous release ignores the column; dropping it is not
-- needed to roll back. Opening a look later is a one-line migration setting
-- its row to false.

ALTER TABLE "look_styles" ADD COLUMN IF NOT EXISTS "members_only" boolean NOT NULL DEFAULT true;
--> statement-breakpoint
DO $$
DECLARE v_open integer; v_locked integer; v_total integer;
BEGIN
  UPDATE "look_styles" SET "members_only" = false, "updated_at" = now()
    WHERE "id" = 'none' AND "members_only" IS DISTINCT FROM false;
  GET DIAGNOSTICS v_open = ROW_COUNT;
  UPDATE "look_styles" SET "members_only" = true, "updated_at" = now()
    WHERE "id" IN ('anime', '3d-cartoon', 'caricature', 'retro-photo', 'oil-painting') AND "members_only" IS DISTINCT FROM true;
  GET DIAGNOSTICS v_locked = ROW_COUNT;
  SELECT count(*) INTO v_total FROM "look_styles";
  RAISE NOTICE '0237: look_styles — % rows; changed to open %, changed to members-only %', v_total, v_open, v_locked;
END $$;
--> statement-breakpoint
INSERT INTO "feature_flags" ("key", "display_name", "description") VALUES
  ('styled_looks', 'Members-only looks',
   'Pick the styled looks (anime, 3D cartoon, caricature, retro photo, painting) for an Overhype. Anyone may pick any look for the Overhype their free Hy pays for.')
ON CONFLICT ("key") DO NOTHING;
