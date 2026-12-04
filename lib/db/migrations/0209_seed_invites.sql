-- Seed invites (launch Phase 13, increment 4; plan
-- docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md, approved by David 2026-12-03,
-- Q8: 1 — one emailed, single-use invite per person; Q11: 1 — whoever holds
-- the link may use it, once). EXPAND only: one new table, no backfill. The
-- previous release neither reads nor writes it.
--
-- seed_invites: one row per invite an admin sent.
--   email           the invited address, normalised; cleared 30 days after the
--                   invite expires or is revoked, and once a joined account is
--                   deleted (the retention-windows job). The row keeps its
--                   dates and state.
--   token_hash      sha256 (hex) of the link's 32 random bytes; only the hash
--                   is stored. Unique.
--   status          sent | opened | joined | revoked | expired
--   sent_at         the latest send (a resend moves it)
--   opened_at       when the link was last followed since the latest send
--   joined_at, joined_user_id
--                   the account whose creation consumed it (set null if that
--                   account is deleted; joined_at stays)
--   revoked_at, revoked_by
--   expires_at      30 days after the latest send
--   sent_by         the admin who last sent it
--   block_token     the random credential the invite email's "Don't send me
--                   these" link carries. It resolves to the invite's address
--                   only while the address is kept, so the link ends with the
--                   address and no second copy of it outlives the invite.
--
-- Constraints:
--   one live invite per address: a partial unique index on email where
--   status is sent or opened;
--   joined_at is set exactly when status is joined, and joined_user_id only
--   then; revoked_at exactly when status is revoked;
--   a live invite always has its address.
--
-- Row states: none exist before this migration, so there is nothing to
-- backfill and no production row can break a constraint; a re-run changes
-- nothing (every statement is IF NOT EXISTS).
-- Recovery: restore the previous application code and leave the table in
-- place; the previous release ignores it.

CREATE TABLE IF NOT EXISTS "seed_invites" (
  "id" serial PRIMARY KEY,
  "email" varchar(320),
  "token_hash" varchar(64) NOT NULL,
  "status" varchar(16) NOT NULL,
  "sent_at" timestamp with time zone NOT NULL,
  "opened_at" timestamp with time zone,
  "joined_at" timestamp with time zone,
  "joined_user_id" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  "revoked_at" timestamp with time zone,
  "revoked_by" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "sent_by" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  "block_token" varchar(32) NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "seed_invites_status_check" CHECK ((("status")::text = ANY (ARRAY['sent'::text, 'opened'::text, 'joined'::text, 'revoked'::text, 'expired'::text]))),
  CONSTRAINT "seed_invites_joined_check" CHECK (((("status")::text = 'joined'::text) = ("joined_at" IS NOT NULL)) AND (("joined_user_id" IS NULL) OR (("status")::text = 'joined'::text))),
  CONSTRAINT "seed_invites_revoked_check" CHECK (((("status")::text = 'revoked'::text) = ("revoked_at" IS NOT NULL))),
  CONSTRAINT "seed_invites_live_email_check" CHECK ((("email" IS NOT NULL) OR (("status")::text <> ALL (ARRAY['sent'::text, 'opened'::text]))))
);

CREATE UNIQUE INDEX IF NOT EXISTS "UQ_seed_invites_token_hash" ON "seed_invites" ("token_hash");
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_seed_invites_block_token" ON "seed_invites" ("block_token");
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_seed_invites_live_email" ON "seed_invites" ("email") WHERE (("status")::text = ANY (ARRAY['sent'::text, 'opened'::text]));
CREATE INDEX IF NOT EXISTS "idx_seed_invites_sent_at" ON "seed_invites" ("sent_at");
