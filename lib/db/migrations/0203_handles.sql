-- Usernames: every member's public handle, the address of their creator page
-- `/@handle` (launch Phase 6, increment 5; plan
-- docs/plans/PLAN_PHASE6_THE_LOOP.md, Proposed Design 5 and Data Model and
-- Migration Impact, "Usernames", approved by David 2026-11-30; Issue #873).
-- EXPAND only: a nullable column, a new table and a backfill. The previous
-- release neither reads nor writes either.
--
-- What changes:
--   - users.handle: varchar(20), null until assigned. Stored lowercase, so the
--     unique index UQ_users_handle is unique without regard to case. A CHECK
--     holds the format rule: 3-20 of a-z, 0-9, `_` and `.`, not starting or
--     ending with `_` or `.` (the same rule as HANDLE_PATTERN in
--     @workspace/api-zod, handleRule.ts).
--   - handle_history: one row per handle let go of (changed by its member,
--     reassigned by an admin, or its account purged), the source of an old
--     handle's redirect, its 30-day hold and the two-changes-per-14-days limit.
--   - IDX_memes_created_by_id_id and IDX_facts_submitted_by_id: a creator
--     page's lists, by account, newest (highest id) first.
--   - Backfill: every onboarded, active account without a handle gets one
--     derived from its display name, oldest account first: lowercased, common
--     Latin accents folded, everything but a-z and 0-9 dropped, cut to 20.
--
-- Row states (each counted in a NOTICE):
--   - onboarded, active, no handle, usable base, free: assigned the base.
--   - same, base taken: assigned the base with a numeric suffix (2, 3, ...),
--     the base cut short enough that the whole stays within 20.
--   - same, display name yields fewer than 3 usable characters, or a reserved
--     word: assigned a generated one, `member` and six digits.
--   - not onboarded (onboarding_completed_at null) or inactive: skipped; no
--     handle and no page. Onboarding assigns one when it completes.
--   - already has a handle: untouched (idempotent; a re-run assigns nothing).
--
-- The reserved words below are a copy of RESERVED_HANDLES (@workspace/api-zod,
-- handleRule.ts) as of this migration; __tests__/handles.test.ts holds the two
-- equal, so adding a word there makes someone decide about existing holders.
--
-- Every constraint is written in the form Postgres prints it back after a
-- restore (pg_get_constraintdef), and none can fail an existing row: the
-- column starts null and the backfill writes only the format the CHECK holds.
--
-- Recovery: restore the previous application code; the column and table are
-- ignored by it. To undo the backfill: UPDATE users SET handle = NULL. The data
-- is test data until the seed.

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "handle" varchar(20);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_users_handle" ON "users" USING btree ("handle");
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_handle_format_check') THEN
    ALTER TABLE "users" ADD CONSTRAINT "users_handle_format_check"
      CHECK (((handle IS NULL) OR ((handle)::text ~ '^[a-z0-9][a-z0-9_.]{1,18}[a-z0-9]$'::text)));
  END IF;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "handle_history" (
  "id" serial PRIMARY KEY NOT NULL,
  "handle" varchar(20) NOT NULL,
  "user_id" varchar,
  "kind" varchar(16) NOT NULL,
  "actor_id" varchar,
  "released_at" timestamp with time zone DEFAULT now() NOT NULL,
  "held_until" timestamp with time zone NOT NULL,
  CONSTRAINT "handle_history_kind_check" CHECK (((kind)::text = ANY (ARRAY[('changed'::character varying)::text, ('admin'::character varying)::text, ('purged'::character varying)::text])))
);
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'handle_history_user_id_users_id_fk') THEN
    ALTER TABLE "handle_history" ADD CONSTRAINT "handle_history_user_id_users_id_fk"
      FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'handle_history_actor_id_users_id_fk') THEN
    ALTER TABLE "handle_history" ADD CONSTRAINT "handle_history_actor_id_users_id_fk"
      FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_handle_history_handle" ON "handle_history" USING btree ("handle", "held_until");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_handle_history_user" ON "handle_history" USING btree ("user_id", "released_at");
--> statement-breakpoint
-- A creator page lists a member's memes and facts newest first, a page at a time.
CREATE INDEX IF NOT EXISTS "IDX_memes_created_by_id_id" ON "memes" USING btree ("created_by_id", "id" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_facts_submitted_by_id" ON "facts" USING btree ("submitted_by_id", "id" DESC);
--> statement-breakpoint
DO $$
DECLARE
  reserved text[] := ARRAY[
    'about','account','admin','administrator','api','billing','contact','deleted','everyone','facts',
    'former','help','legal','member','members','mod','moderator','moderators','null','official',
    'overhype','overhypeme','overhypes','owner','privacy','root','security','settings','staff','support',
    'system','team','terms','undefined','anonymous','someone','nobody','abuse','safety','trust'
  ];
  r record;
  base text;
  candidate text;
  n integer;
  assigned integer := 0;
  suffixed integer := 0;
  generated integer := 0;
  skipped integer;
BEGIN
  SELECT count(*) INTO skipped FROM users
   WHERE handle IS NULL AND (onboarding_completed_at IS NULL OR is_active IS NOT TRUE);
  FOR r IN
    SELECT id, display_name FROM users
     WHERE handle IS NULL AND onboarding_completed_at IS NOT NULL AND is_active IS TRUE
     ORDER BY created_at, id
  LOOP
    base := left(regexp_replace(
      translate(lower(coalesce(r.display_name, '')),
        'àáâãäåāăąçćčďđèéêëēėęěğìíîïīįıľłñńňòóôõöøōőřśšşșťțùúûüūůűųýÿžźż',
        'aaaaaaaaacccddeeeeeeeegiiiiiiillnnnoooooooorssssttuuuuuuuuyyzzz'),
      '[^a-z0-9]', '', 'g'), 20);
    IF length(base) < 3 OR base = ANY (reserved) THEN
      LOOP
        candidate := 'member' || lpad((floor(random() * 1000000))::int::text, 6, '0');
        EXIT WHEN NOT EXISTS (SELECT 1 FROM users WHERE handle = candidate);
      END LOOP;
      generated := generated + 1;
    ELSIF NOT EXISTS (SELECT 1 FROM users WHERE handle = base) THEN
      candidate := base;
      assigned := assigned + 1;
    ELSE
      n := 2;
      LOOP
        candidate := left(base, 20 - length(n::text)) || n::text;
        EXIT WHEN NOT EXISTS (SELECT 1 FROM users WHERE handle = candidate);
        n := n + 1;
      END LOOP;
      suffixed := suffixed + 1;
    END IF;
    UPDATE users SET handle = candidate WHERE id = r.id;
  END LOOP;
  RAISE NOTICE '0203: handles assigned: % as derived, % with a suffix, % generated; % account(s) skipped (not onboarded or inactive)',
    assigned, suffixed, generated, skipped;
END $$;
