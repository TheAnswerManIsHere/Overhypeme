-- Someone Else permission events, and consent out of provenance (plan
-- docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 2, product intent 6;
-- Q47: 1, David 2026-12-03; Issue #1542).
--
-- someone_permission_events: one row per Someone Else Overhype admitted from
-- now on: account id, picture id, which tick, its wording version, when. The
-- account and picture ids are plain values with no foreign key, so no purge or
-- content deletion cascades into the table. Kept 3 years from created_at
-- (the retention-windows job). No backfill: an Overhype admitted before this
-- release gets no manufactured wording version.
--
-- image_provenance.snapshot: the consent field (snapshot.attempt.memberConsent)
-- is removed from every existing snapshot; every other field is untouched.
-- New snapshots no longer carry it (imagePromptJobs.ts, attemptLineage).
--
-- Row states (snapshots): with the field -> stripped; without it (new, already
-- stripped, or never a member picture) -> untouched; a snapshot with no
-- attempt object -> untouched. A re-run finds nothing to strip and changes
-- nothing; every DDL is IF NOT EXISTS. The count stripped is raised as a
-- NOTICE for the merge report.
-- Recovery: restore the previous code; the new table is ignored by it. The
-- strip is deliberately irreversible: the consent field must not survive
-- anywhere but the permission record (Q47: 1).

CREATE TABLE IF NOT EXISTS "someone_permission_events" (
  "id" bigserial PRIMARY KEY,
  "user_id" varchar(255) NOT NULL,
  "attempt_id" bigint NOT NULL,
  "wording" varchar(16) NOT NULL,
  "wording_version" varchar(40) NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_someone_permission_events_created_at" ON "someone_permission_events" ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_someone_permission_events_attempt" ON "someone_permission_events" ("attempt_id");
--> statement-breakpoint
DO $$
DECLARE stripped integer;
BEGIN
  UPDATE "image_provenance"
     SET "snapshot" = jsonb_set("snapshot", '{attempt}', ("snapshot"->'attempt') - 'memberConsent')
   WHERE jsonb_typeof("snapshot"->'attempt') = 'object'
     AND ("snapshot"->'attempt') ? 'memberConsent';
  GET DIAGNOSTICS stripped = ROW_COUNT;
  RAISE NOTICE '0203: consent stripped from % provenance snapshot(s)', stripped;
END $$;
