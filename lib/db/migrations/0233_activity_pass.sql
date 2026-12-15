-- The Activity feed's recurring pass (launch Phase 17, plan 1, increment 6c; approved by David 2026-12-12 and
-- 2026-12-14, Amendment 1; Issue #1566). EXPAND only: three indexes, no table (the plan adds none for
-- increment 6). The pass's cutoff and watermark are two running-state rows in admin_config, written by the pass
-- itself (artifacts/api-server/src/lib/activityPass.ts), not by this migration.
--
-- Each run reads one span of about 65 minutes from three tables. These indexes let it read only that span:
-- credit_ledger by created_at, image_prompt_attempts by member_delivered_at (delivered member pictures only)
-- and membership_history by created_at. Plain CREATE INDEX: the tables are small before launch, and the
-- brief write lock is taken once.
--
-- Row-state matrix: no row changes; the indexes are built over existing rows. Absent -> created. Present ->
-- untouched.
--
-- Recovery: an earlier release ignores the indexes; dropping them is safe and costs only the pass's speed.

CREATE INDEX IF NOT EXISTS "IDX_credit_ledger_created_at" ON "credit_ledger" ("created_at");
CREATE INDEX IF NOT EXISTS "IDX_ipa_member_delivered_at" ON "image_prompt_attempts" ("member_delivered_at") WHERE "member_delivered_at" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "idx_membership_history_created_at" ON "membership_history" ("created_at");
