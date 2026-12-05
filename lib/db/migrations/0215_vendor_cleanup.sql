-- Engine cleanup of a member's photo (plan
-- docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 3, product intent 8;
-- Issue #1365, Issue #1637). EXPAND only: one new table, five nullable or
-- defaulted columns, indexes, and a backfill of what can still be located.
--
-- vendor_file_cleanups: one row per copy of a member's photo handed to the
-- image engine, written before the bytes are sent from the next release on.
-- The account, the upload and the attempt are plain values, never foreign
-- keys, so no purge or takedown cascades into it. A row ends only by being
-- cleaned (api-server lib/vendorCleanup.ts).
--
-- image_generation_requests.vendor_cleanup (+ attempts, tried-at, error,
-- cleaned-at): the cleanup of each request made with a member's photo, on the
-- row that already records it and that no purge deletes. Null for every other
-- request (an admin render of the bundled default photos, a comparison cell).
--
-- Backfill, each step idempotent (ON CONFLICT DO NOTHING / IS NULL guards):
--   1. a friend's photo's engine copy not yet cleaned
--      (upload_image_metadata.friend_reference_url, friend_cleaned_at NULL):
--      kind friend_photo, held until its deadline plus the picture deadline.
--   2. a stored photo's copy drawn as Someone Else not yet cleaned
--      (image_prompt_attempts.member_reference_url, member_reference_cleaned_at
--      NULL): kind member_photo, linked to its attempt.
--   3. the photo copy frozen in a member picture's render controls
--      (render_controls->>'referenceImageUrl' on an attempt with a
--      member_request_id): Me and pet copies, made on the one-year lifetime and
--      never tracked before. Linked to their attempt.
--   4. every image_urls entry of a member picture's generation request, which
--      also names the copies of accounts already purged (the purge removed the
--      render-controls copy, never the request). A member picture's request:
--      its attempt has a member_request_id, or, where the attempt is gone, the
--      request was a product render started by a member.
--   5. those same requests: vendor_cleanup = 'pending'.
--   Rows 2-4 whose time has passed are due at once; the cleanup deletes each
--   at fal, and a copy or request fal no longer has counts as cleaned.
--
-- Row states:
--   - a friend's copy already cleaned, a member reference already cleaned: not
--     backfilled (its vendor delete already ran).
--   - a copy named twice (a friend's copy also in a request): one row, first
--     writer wins (unique file_url).
--   - a non-member request: vendor_cleanup stays null; untouched.
--   - a request already marked by a re-run: untouched.
--   - copies nothing of ours names any more (a friend's upload row deleted by
--     an earlier purge before this release, with no request naming it):
--     cannot be located; they expire at fal within their original lifetime
--     (3 days for a friend's copy).
-- A row names an account only while that account exists: an account already
-- purged (whose id a request or attempt keeps) is written as NULL, so the
-- table never names a deleted account (PR #1639, round 1).
-- Counts of every step are raised as NOTICEs for the merge report.
--
-- Rollback (by hand; the runner has no down step): redeploy the previous
-- release, which neither reads nor writes the new table or columns. Rows
-- written meanwhile are an inert record.
--
-- During a publish, the previous release may still record Me and pet copies
-- (render controls) and member requests without the marker after this
-- backfill has run; the new release adopts only the two reference columns
-- then. Accepted before Seed (rollout tolerance binds from Seed; Seed starts
-- on a fresh production database). If this migration first reaches a
-- database with real members' pictures after Seed, or such a database rolls
-- back past it, run its DO block once more after the old instances stop: it
-- is idempotent (PR #1639, round 1).

CREATE TABLE IF NOT EXISTS "vendor_file_cleanups" (
  "id" bigserial PRIMARY KEY,
  "file_url" text NOT NULL,
  "kind" varchar(16) NOT NULL,
  "user_id" varchar(255),
  "upload_object_path" text,
  "attempt_id" bigint,
  "hold_until" timestamp with time zone NOT NULL,
  "source" varchar(12) NOT NULL DEFAULT 'recorded',
  "attempts" integer NOT NULL DEFAULT 0,
  "last_error" text,
  "last_attempt_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "cleaned_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_vendor_file_cleanups_file_url" ON "vendor_file_cleanups" ("file_url");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_vendor_file_cleanups_outstanding" ON "vendor_file_cleanups" ("last_attempt_at" NULLS FIRST, "id") WHERE cleaned_at IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_vendor_file_cleanups_attempt" ON "vendor_file_cleanups" ("attempt_id") WHERE attempt_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_vendor_file_cleanups_user" ON "vendor_file_cleanups" ("user_id") WHERE user_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_vendor_file_cleanups_upload" ON "vendor_file_cleanups" ("upload_object_path") WHERE cleaned_at IS NULL;
--> statement-breakpoint
ALTER TABLE "image_generation_requests" ADD COLUMN IF NOT EXISTS "vendor_cleanup" varchar(12);
--> statement-breakpoint
ALTER TABLE "image_generation_requests" ADD COLUMN IF NOT EXISTS "vendor_cleanup_attempts" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "image_generation_requests" ADD COLUMN IF NOT EXISTS "vendor_cleanup_tried_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "image_generation_requests" ADD COLUMN IF NOT EXISTS "vendor_cleanup_error" text;
--> statement-breakpoint
ALTER TABLE "image_generation_requests" ADD COLUMN IF NOT EXISTS "vendor_cleaned_at" timestamp with time zone;
--> statement-breakpoint
DO $$
DECLARE n integer;
BEGIN
  INSERT INTO "vendor_file_cleanups" ("file_url", "kind", "user_id", "upload_object_path", "hold_until", "source")
  SELECT u.friend_reference_url, 'friend_photo', (SELECT x.id FROM "users" x WHERE x.id = u.user_id), u.object_path,
         coalesce(u.friend_deadline, now()) + interval '2 hours 15 minutes', 'backfill'
    FROM "upload_image_metadata" u
   WHERE u.purpose = 'friend' AND u.friend_reference_url IS NOT NULL AND u.friend_cleaned_at IS NULL
  ON CONFLICT ("file_url") DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE '0215: % friend''s photo engine copy(ies) recorded', n;

  INSERT INTO "vendor_file_cleanups" ("file_url", "kind", "user_id", "attempt_id", "hold_until", "source")
  SELECT a.member_reference_url, 'member_photo', (SELECT x.id FROM "users" x WHERE x.id = a.user_id), a.id, a.created_at + interval '2 hours 15 minutes', 'backfill'
    FROM "image_prompt_attempts" a
   WHERE a.member_reference_url IS NOT NULL AND a.member_reference_cleaned_at IS NULL
  ON CONFLICT ("file_url") DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE '0215: % stored photo engine copy(ies) drawn as Someone Else recorded', n;

  INSERT INTO "vendor_file_cleanups" ("file_url", "kind", "user_id", "attempt_id", "hold_until", "source")
  SELECT DISTINCT ON (a.render_controls->>'referenceImageUrl')
         a.render_controls->>'referenceImageUrl', 'member_photo', (SELECT x.id FROM "users" x WHERE x.id = a.user_id), a.id, a.created_at + interval '2 hours 15 minutes', 'backfill'
    FROM "image_prompt_attempts" a
   WHERE a.member_request_id IS NOT NULL
     AND jsonb_typeof(a.render_controls->'referenceImageUrl') = 'string'
     AND a.render_controls->>'referenceImageUrl' <> ''
   ORDER BY a.render_controls->>'referenceImageUrl', a.id DESC
  ON CONFLICT ("file_url") DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE '0215: % member photo engine copy(ies) from render controls recorded', n;

  CREATE TEMP TABLE "_0215_member_requests" ON COMMIT DROP AS
  SELECT r.id, r.request, r.attempt_id, r.created_at, r.actor_user_id
    FROM "image_generation_requests" r
    LEFT JOIN "image_prompt_attempts" a ON a.id = r.attempt_id
   WHERE (a.member_request_id IS NOT NULL)
      OR (a.id IS NULL AND r.producer = 'product_render' AND r.actor_kind = 'member');

  INSERT INTO "vendor_file_cleanups" ("file_url", "kind", "user_id", "attempt_id", "hold_until", "source")
  SELECT DISTINCT ON (u.url) u.url, 'member_photo', (SELECT x.id FROM "users" x WHERE x.id = m.actor_user_id), m.attempt_id, m.created_at + interval '2 hours 15 minutes', 'backfill'
    FROM "_0215_member_requests" m
    CROSS JOIN LATERAL jsonb_array_elements_text(
      CASE WHEN jsonb_typeof(m.request->'image_urls') = 'array' THEN m.request->'image_urls' ELSE '[]'::jsonb END
    ) AS u(url)
   WHERE u.url <> ''
   ORDER BY u.url, m.id DESC
  ON CONFLICT ("file_url") DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE '0215: % more member photo engine copy(ies) from generation requests recorded', n;

  UPDATE "image_generation_requests" r
     SET "vendor_cleanup" = 'pending'
    FROM "_0215_member_requests" m
   WHERE r.id = m.id AND r."vendor_cleanup" IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE '0215: % member picture generation request(s) marked for engine cleanup', n;
END $$;
--> statement-breakpoint
-- After the backfill, so the marking above writes no index entries one by one;
-- in the order the cleanup claims pending requests (lib/vendorCleanup.ts).
CREATE INDEX IF NOT EXISTS "IDX_igr_vendor_cleanup_pending" ON "image_generation_requests" ("vendor_cleanup_tried_at" NULLS FIRST, "id") WHERE vendor_cleanup = 'pending';
