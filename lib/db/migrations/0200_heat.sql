-- Heat: what is hot now, a property of a fact (launch Phase 6, increment 4
-- part 2; plan docs/plans/PLAN_PHASE6_THE_LOOP.md, Proposed Design 4 and Data
-- Model and Migration Impact, approved by David 2026-11-30; Issue #873).
-- Pre-seed, and purely additive (expand only): the previous release neither
-- reads nor writes anything here, and the table is new, so its checks hold for
-- every row production holds (none).
--
-- What changes:
--   - heat_events: one row per credited event, unique per person, kind and
--     item. kind is reaction (a first counted reaction), share (a signed-in
--     member's share) or made (a meme or an Overhype made, once per person per
--     fact, so its item is the fact). Every event credits its fact. A member
--     who leaves keeps their credit with user_id set null; an admin's removal
--     deletes the person's events (lib/accountDeletion.ts).
--   - facts.heat and facts.heat_at: the cache of the definition (the sum of
--     each retained event's current weight, decayed by the current half-life
--     from the event's time), as a value and the time it was brought up to
--     date. Both start at zero/now, so every ordering begins as today's Wilson
--     order: no events are backfilled from earlier reactions, shares or memes.
--   - Four admin_config rows: the weights (reaction 1, share 3, made 5) and
--     the half-life in days (90).
--
-- Row states:
--   - every existing fact: heat 0 (the column default); no-op on a re-run.
--   - the config rows: inserted, or left as an admin set them on a re-run
--     (ON CONFLICT DO NOTHING keeps a human's value).
--   - a re-run: every DDL step finds its work done.
--
-- Rollback (by hand; the runner has no down step): drop heat_events, the two
-- facts columns and the four config rows. Nothing else reads them.

CREATE TABLE IF NOT EXISTS "heat_events" (
  "id" serial PRIMARY KEY NOT NULL,
  "user_id" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  "fact_id" integer NOT NULL REFERENCES "facts"("id") ON DELETE CASCADE,
  "kind" varchar(16) NOT NULL,
  "item_kind" varchar(16) NOT NULL,
  "item_id" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_heat_events_person_kind_item" ON "heat_events" ("user_id", "kind", "item_kind", "item_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_heat_events_fact" ON "heat_events" ("fact_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_heat_events_user" ON "heat_events" ("user_id");
--> statement-breakpoint
-- Written in the form Postgres deparses after a dump and restore (as 0199's
-- target-type check is), so production's adopted structure matches it.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'heat_events_kind_check') THEN
    ALTER TABLE "heat_events" ADD CONSTRAINT "heat_events_kind_check" CHECK (("kind")::text = ANY (ARRAY[('reaction'::character varying)::text, ('share'::character varying)::text, ('made'::character varying)::text]));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'heat_events_item_kind_check') THEN
    ALTER TABLE "heat_events" ADD CONSTRAINT "heat_events_item_kind_check" CHECK (("item_kind")::text = ANY (ARRAY[('fact'::character varying)::text, ('meme'::character varying)::text, ('overhype'::character varying)::text]));
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "facts" ADD COLUMN IF NOT EXISTS "heat" double precision DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "facts" ADD COLUMN IF NOT EXISTS "heat_at" timestamp with time zone DEFAULT now() NOT NULL;
--> statement-breakpoint
INSERT INTO admin_config (key, value, data_type, label, description, min_value, max_value, is_public)
VALUES
  ('heat_weight_reaction', '1', 'integer', 'Heat: a first reaction',
   'Heat a fact gains when a verified member first reacts (any of the five, not 👎) to it, or to a meme or Overhype of it. Saving recomputes every fact''s heat from its events.',
   0, 100, false),
  ('heat_weight_share', '3', 'integer', 'Heat: a share',
   'Heat a fact gains the first time a verified member shares it, or a meme or Overhype of it. Signed-out shares earn nothing. Saving recomputes every fact''s heat from its events.',
   0, 100, false),
  ('heat_weight_made', '5', 'integer', 'Heat: a meme or Overhype made',
   'Heat a fact gains when a verified member first makes a meme or an Overhype of it (once per person per fact). Saving recomputes every fact''s heat from its events.',
   0, 100, false),
  ('heat_half_life_days', '90', 'integer', 'Heat: half-life (days)',
   'How many days it takes an event''s heat to halve. Trending, the home page''s random fact and Trending Topics follow heat. Saving recomputes every fact''s heat from its events.',
   1, 3650, false)
ON CONFLICT (key) DO NOTHING;
