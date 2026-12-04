-- The brake on removals of the automatic check against Stripe (launch Phase 10,
-- increment 4b; plan docs/plans/PLAN_PHASE10_MEMBERSHIP_MONEY.md, section E,
-- *The brake on removing access*; Q5: 1, David, 2026-12-03 — five members
-- per run, an admin setting). DATA only: one admin_config row, no DDL.
--
-- stripe_check_removal_brake: how many members one run of the check may
-- remove access or credits from by its repairs. Above it, the run applies no
-- removal at all, lists each as held, and alerts; restorations still apply.
-- 0 holds every removal for a person. Read by lib/stripeCheck/run.ts, which
-- falls back to 5 when the row is absent (before this migration, or after a
-- rollback), so the previous release and this one behave the same without it.
--
-- Row states:
--   - absent (every database today): inserted with 5.
--   - present (a re-run, or an admin already set it): left alone
--     (ON CONFLICT DO NOTHING keeps a human's value).
--
-- Rollback (by hand; the runner has no down step): delete the row. The check
-- then uses its default of 5.

INSERT INTO admin_config (key, value, data_type, label, description, min_value, max_value, is_public)
VALUES
  ('stripe_check_removal_brake', '5', 'integer', 'Payment check: members a run may remove access or credits from',
   'The automatic check against Stripe repairs what it finds. A repair that restores access or credits always applies; one that ends access or takes credits back applies only while one run''s removals reach this many members or fewer. Above it, the run removes nothing, lists each removal as held on admin Billing, and alerts. 0 holds every removal for a person to apply.',
   0, 1000, false)
ON CONFLICT (key) DO NOTHING;
