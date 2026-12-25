-- Virtual outfits (Issue #2281; docs/plans/PLAN_VIRTUAL_OUTFITS_LIVE.md,
-- approved by David 2026-12-25). EXPAND only: the label row of a new grid
-- feature, which the read-only Features page shows. The grid itself lives in
-- code (featureAccess.ts, ENTITLEMENT_GRID), so the previous release never
-- consults a label it does not list.
--
-- Row states: absent -> inserted; present, a re-run included -> kept as it is
-- (ON CONFLICT DO NOTHING).
--
-- Rollback: nothing to undo; an unlisted label is ignored.

INSERT INTO "feature_flags" ("key", "display_name", "description") VALUES
  ('virtual_outfits', 'Virtual outfits',
   'Put the star of an Overhype in one of our outfits. Anyone may use any outfit for the Overhype their free Hy pays for.')
ON CONFLICT ("key") DO NOTHING;
