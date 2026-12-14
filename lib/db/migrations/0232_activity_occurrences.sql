-- The Activity feed's rule (launch Phase 17, plan 1, increment 6; Q55: 1, Q59: 1; Amendment 1, D; approved by
-- David 2026-12-12 and 2026-12-14; Issue #1566). EXPAND only: new kind labels, one nullable column, one partial
-- unique index, one NOT NULL relaxed. Nothing the previous release writes changes meaning.
--
-- 1. activity_type gains the families an entry can now be: what was decided about something the member
--    submitted, or what happened to them or their content. Every label is added at once, including those a
--    later step of the increment writes first; an unused label is inert.
--
-- 2. activity_feed.event_key: an entry's occurrence identity, its family plus the record that caused it
--    ("report:41:outcome", "comment:9", "reactions:meme:12:2026-12-14"). Unique per member, so delivering one
--    occurrence twice writes once and a second genuine occurrence writes again. Existing rows keep NULL and
--    are outside the index.
--
-- 3. activity_feed.message becomes nullable: an entry written from now on is worded when the feed is read,
--    from its kind and its structured data (metadata), so formatting can never fail the transition that
--    wrote it. Existing rows keep their stored words, which the feed shows as before.
--
-- Row-state matrix: no backfill and no row changes. Old rows (NULL key, message present) read as before.
-- New rows (key present, message NULL) are worded at read. A partially applied run re-runs to the same end.
--
-- Idempotent: ADD VALUE IF NOT EXISTS (PostgreSQL 12+ runs it in the migration's transaction; no label is
-- used before a later transaction), ADD COLUMN IF NOT EXISTS, CREATE UNIQUE INDEX IF NOT EXISTS, and DROP NOT
-- NULL, which is a no-op when already dropped.
--
-- Recovery: an earlier release reading a row with a NULL message renders an empty line for it; the way back
-- is forward repair. PostgreSQL cannot drop an enum label; an unused one is harmless.

ALTER TYPE activity_type ADD VALUE IF NOT EXISTS 'report_received';
ALTER TYPE activity_type ADD VALUE IF NOT EXISTS 'report_outcome';
ALTER TYPE activity_type ADD VALUE IF NOT EXISTS 'reactions_received';
ALTER TYPE activity_type ADD VALUE IF NOT EXISTS 'comment_on_your_fact';
ALTER TYPE activity_type ADD VALUE IF NOT EXISTS 'made_from_your_fact';
ALTER TYPE activity_type ADD VALUE IF NOT EXISTS 'overhype_finished';
ALTER TYPE activity_type ADD VALUE IF NOT EXISTS 'overhype_failed';
ALTER TYPE activity_type ADD VALUE IF NOT EXISTS 'credits_arrived';
ALTER TYPE activity_type ADD VALUE IF NOT EXISTS 'credits_taken_back';
ALTER TYPE activity_type ADD VALUE IF NOT EXISTS 'content_hidden';
ALTER TYPE activity_type ADD VALUE IF NOT EXISTS 'content_restored';
ALTER TYPE activity_type ADD VALUE IF NOT EXISTS 'content_removed';
ALTER TYPE activity_type ADD VALUE IF NOT EXISTS 'overhype_fact_off';
ALTER TYPE activity_type ADD VALUE IF NOT EXISTS 'overhype_fact_back';
ALTER TYPE activity_type ADD VALUE IF NOT EXISTS 'membership_started';
ALTER TYPE activity_type ADD VALUE IF NOT EXISTS 'membership_renewed';
ALTER TYPE activity_type ADD VALUE IF NOT EXISTS 'membership_set_to_end';
ALTER TYPE activity_type ADD VALUE IF NOT EXISTS 'membership_ending_undone';
ALTER TYPE activity_type ADD VALUE IF NOT EXISTS 'membership_ended';

ALTER TABLE "activity_feed" ADD COLUMN IF NOT EXISTS "event_key" text;
ALTER TABLE "activity_feed" ALTER COLUMN "message" DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "uq_activity_feed_occurrence" ON "activity_feed" ("user_id", "event_key") WHERE "event_key" IS NOT NULL;
