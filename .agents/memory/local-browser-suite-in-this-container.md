# Running the browser suites and API tests locally in a Claude container

From the 2026-11-21 → 11-29 harvest notes. Every line below was a red local
run that CI did not share.

**Browser (Playwright) suites**
- Set `E2E_CHROMIUM_PATH=/opt/pw-browsers/chromium`. The project pins a
  different Playwright build from the container's browser (`TESTING.md`).
- A full stack is needed, or every spec fails at `dev-admin-login`. Admin
  specs need the fake-Stripe database, built with `create-stripe-fake-db`,
  `migrate`, `seed-dev-admin` **and** `seed-e2e-test-accounts`. Without the
  last, the admin stops at the Terms gate and sheet tests time out.
- Specs that stub the API can run without `STRIPE_BACKEND=fake-double`; that
  backend refuses a database not created for it.
- Vite needs `PORT=5173 BASE_PATH=/`. A second Vite on another port fails
  every sign-in, because the local API's `ALLOWED_ORIGINS` names only `:5173`.
- Storage needs `STORAGE_DOUBLE_DIR`, `PRIVATE_OBJECT_DIR` and
  `PUBLIC_OBJECT_SEARCH_PATHS` beside `STORAGE_BACKEND=local-double`.
- Repeated local runs build up `rate_limit_counters` at 127.0.0.1 and turn
  into 429s; clear the table. CI starts clean. The per-account sign-in limit
  (30 per 15 minutes) is shared by every spec in a CI shard, so a spec with
  many tests signs in once and reuses the cookies.
- The production-mode journey runs under `env -i`, and its Turnstile
  siteverify fails on this container's proxy CA. Past onboarding, CI is the
  oracle.

**API tests**
- Use `scripts/run-test.sh`, not a bare `node --test`; it supplies
  `CRON_SECRET` and the test database. Paths are relative to
  `artifacts/api-server`, and `DATABASE_URL` must be exported.
- Its cached `heliumdb_test` schema goes stale after `main` brings a
  migration; use `--setup`. A branch's own new migration needs
  `pnpm --filter @workspace/db run migrate` first. After a dependency bump on
  `main`, run `pnpm install --frozen-lockfile` (e.g. `zod.int is not a
  function` after zod 4).
- `check:codegen-drift` diffs against the commit: commit first, then run it.

**Git:** this container's proxy refuses tag pushes. Push `pre-cut/` recovery
tags from the Repl.
