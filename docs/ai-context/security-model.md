# Security model

> Agent-facing operational spec for Overhype.me's security posture — the auth,
> authorization, payment-trust, header, and secrets boundaries. Read this before
> touching auth, object/media serving, Stripe/membership grants, the Express
> middleware stack, or anything that decides who can see or do what.
>
> Established by the security review + remediation slice (findings C1–C10,
> PRs #210, #212, #213, #214, #215, #217, #218, #221). Rationale history for the
> settled calls lives in [`decisions.md`](./decisions.md); the generalizing
> traps live in [`known-failure-patterns.md`](./known-failure-patterns.md).

## dev-admin-login backdoor (C1)

`POST /api/auth/dev-admin-login` (`artifacts/api-server/src/routes/localAuth.ts`)
mints a **bootstrap-admin** session for *any* caller — the review's
highest-severity finding (unauthenticated privilege escalation). It is now
**hardened fail-closed** (PR #221) via one source-of-truth predicate,
`isDevAdminLoginEnabled()` (`devAdminLogin.ts`):

- OFF by default; opt-in only via `ENABLE_DEV_ADMIN_LOGIN=true` for a
  **non-production** preview; and **NEVER** enabled in production even if the
  flag is set (`REPLIT_DEPLOYMENT==="1" || NODE_ENV==="production"` wins).
- When disabled, `handleDevAdminLogin` returns 404 with no session/cookie (the
  authoritative request-time guard), and the Navbar triple-tap trigger no-ops
  outside a dev build (`import.meta.env.DEV`).
- The enabled path **rotates** the session (fresh sid, delete old — closes
  fixation).
- **Launch Phase 15, increment 2 made it safe to keep** (plan
  `PLAN_PHASE15_SECURITY_HARDENING.md`): **POST only** — no GET mints a
  session, and the executable page that wrote the token into `localStorage`
  is gone; **no origin-check exemption and no permissive CORS**, so it passes
  the same origin and CSRF checks as every other write and a page on another
  site cannot sign a browser in; the SPA calls it from the wordmark gesture
  through its own fetch, and because the Replit canvas iframe drops the
  cookie, this one gated route returns the session token in its JSON body
  (`token`), which the SPA stores in the existing Bearer slot
  (`auth_token`). Normal sign-in never returns a token. Through the public
  preview the caller still needs `DEV_PREVIEW_KEY` (`previewKeyAdmits()`).
  Whether production keeps any admin override is Phase 18's decision.

The local dev entrypoint (`artifacts/api-server/scripts/dev-run.sh`) sets the flag, so the Replit
preview and the Playwright e2e admin flows keep working; production
(`pnpm start`, `REPLIT_DEPLOYMENT=1`) can never enable it. See the decision in
[`decisions.md`](./decisions.md). **Lifecycle:** the route and the triple-tap
stay through launch Phase 4, and Phase 15 redesigns them as a safe, easy admin
entry (David, 2026-10-21; [`decisions.md`](./decisions.md#2026-10-21--the-dev-admin-login-backdoor-stays-through-phase-4-phase-15-redesigns-it)).

## Authentication & sessions

- **Server-side opaque session tokens.** A `sid` cookie (with a Bearer-header
  fallback) maps to a `sessions` row; there is no client-trusted JWT. The
  Bearer-vs-cookie precedence gotcha is its own note —
  [`auth-bearer-cookie-fallback.md`](../../.agents/memory/auth-bearer-cookie-fallback.md).
- **`authMiddleware` rebuilds `req.user` from the DB every request** — admin,
  membership and account state are never trusted from the session blob (the
  captcha flag that was OR-ed in from it went in launch Phase 5).
  `req.user.isRealAdmin` / `realUserRole` are the canonical role signals;
  `requireRole` / `requireAdmin` gate on them.
- **One gate decides whether a signed-in account may write** (launch Phase 5,
  #795): `requireEligibleActor` refuses every unsafe request from an account
  that is suspended, pending deletion, unverified or un-onboarded, outside the
  routes its `GATE_EXCEPTIONS` table opens to that state. It matches paths and
  methods the way Express does — case-insensitively, HEAD as GET — because a
  stricter match than the router's is a bypass. The states, the table and the
  test that diffs it are
  [`accounts-and-auth.md`](./accounts-and-auth.md#account-creation).
- **An anonymous auth route reads its target's state itself, before any
  write.** A route that acts on an email, a token or a provider claim
  (forgot/reset password, verification, the OAuth callbacks) runs outside the
  gate, which only sees signed-in accounts.
- **A session is created under a share lock on the account row**
  (`createSignInSession`, `artifacts/api-server/src/lib/auth.ts`), in the same transaction as the
  `suspended_at` check, so it serializes with a suspension's `FOR UPDATE` and
  revoke-all. A session created after a decision read on an unlocked row races
  any revoke-all. Suspension's two layers — every sign-in door refuses, and
  the gate refuses a held session's writes while letting it read — and its
  one recorded gap are in
  [`accounts-and-auth.md`](./accounts-and-auth.md#suspension).
- **Removing access never removes the last administrator.** Suspension and
  the acceptance of an account deletion both run under the admin population
  lock (`adminLockoutGuard.ts`) and revoke sessions in the same transaction,
  and a suspended or departing admin is not counted as reachable
  (`isReachableAdminSql`;
  [`accounts-and-auth.md`](./accounts-and-auth.md#account-lifecycle-suspension-and-deletion)).
- **Deleting your own account re-authenticates**: the password, or for a
  Google- or Apple-only account a provider sign-in from the last ten minutes,
  rate-limited per account
  ([`accounts-and-auth.md`](./accounts-and-auth.md#account-deletion)).
  Recovery is closed while suspended: forgot-password
  issues nothing behind the same generic reply, so it discloses nothing, and
  reset refuses a suspended owner's link before claiming it.
- **A provider's unverified email claim never attaches to an existing
  account** — matching by email alone would hand the account to whoever
  controls the claim (`UnverifiedProviderEmailError`); a verified claim is
  `email_verified: true` (Google) or `"true"` (Apple) and nothing else.
- **Rate limits** (C4) via the DB-backed `checkSharedRateLimit`, keyed on
  **`ipFromRequest()`** (CF-Connecting-IP, believed only when the connecting
  peer is a Cloudflare address, else that peer; the left-hand
  `X-Forwarded-For` entries are the caller's and never read — Issue #1715,
  `artifacts/api-server/src/lib/clientAddress.ts`,
  `docs/cloudflare-rate-limits.md`): `POST /auth/local-login` is limited per IP
  **and**, by a separate counter, per normalized email. The per-IP counter
  counts only **failed** sign-ins (Q5, Issue #1043): every attempt is counted
  on arrival, so concurrent guesses cannot slip past together, and a correct
  password refunds its hit (`refundSharedRateLimit`). The per-email counter
  counts every attempt; `POST /auth/register`
  is limited per IP only (`localAuth.ts:52-56`, `:100-108`, `:237-272`).
  Provider sign-in (Google, Apple) has no narrow limiter of its own.
  **Every per-address limit and recorded caller address reads
  `ipFromRequest()`, never Express's `req.ip`** (Issue #1742, PR #1799):
  behind Cloudflare and Google's load balancer, with `trust proxy` 1,
  `req.ip` is a platform hop every visitor shares. `trust proxy` stays at 1
  only for `req.secure` (cookies). A guard in
  `src/__tests__/rateLimit.perVisitor.test.ts` refuses `req.ip` in non-test
  source. Raising `trust proxy` to a hop count was rejected: the chain's
  length differs between `overhype.me` (through Cloudflare) and
  `overhypeme.replit.app` (without it).
- **Every password change invalidates the user's other sessions** (C8;
  widened from password reset alone in launch Phase 5, increment 2): reset
  and admin set-password end all of them, set-password keeps only the
  caller's, each in the same transaction as the hash write, through one
  indexed DELETE (`revokeUserSessions`: `sessions.userId` = user, plus the
  legacy `sess -> 'user' ->> 'id'` JSON path). A reset token is consumed by a
  conditional claim, so it is single-use under concurrency. Admin
  set-password and registration enforce an **8-char minimum** (C7).
- **CSRF**: double-submit `csrf_token` cookie + `x-csrf-token` header on
  cookie-session unsafe methods; origin allowlist enforced except for the
  intentional `ORIGIN_EXEMPT_PATHS` (Stripe webhook, Apple form_post callback).
- **CodeQL doesn't recognize either hand-rolled control** as satisfying its
  `js/missing-rate-limiting` / `js/missing-token-validation` (CSRF) queries —
  see [`codeql-missing-rate-limiting-csrf-false-positive.md`](../../.agents/memory/codeql-missing-rate-limiting-csrf-false-positive.md)
  before treating a new alert on either as a real gap. **The `js/missing-rate-limiting`
  triage rule:** a route with a workload-appropriate **narrow** control CodeQL
  merely fails to recognize (checked against this repo's established
  patterns) is the false-positive case: fix by confirming the control, not by
  adding a redundant one. A route with **no narrow control** — including one
  that relies on the global rate-limiter backstop below alone — is never
  eligible for that class on consistency grounds; matching an unprotected
  sibling is not evidence of safety, since the siblings may just share the
  same latent gap, and the coarse per-instance backstop existing on every
  non-exempt `/api` route (two route/handler exemptions below) doesn't settle
  whether *this* route's own workload is cheap to hit repeatedly. Route it to
  a real cost/abuse assessment (or add a narrow control, if cheap and
  pattern-matched) instead. **This narrow-control test is specific to
  `js/missing-rate-limiting`** — a `js/missing-token-validation` (CSRF) alert
  is checked against the global double-submit CSRF middleware above instead,
  since CSRF is intentionally enforced globally rather than per-route, so the
  absence of a *narrow* control on a CSRF-flagged route is expected, not a
  signal to escalate. That memory doc also covers the **re-attribution trap**:
  restructuring `app.ts` (e.g. wrapping it in a
  factory function) shifts every line number, and GitHub's diff-based
  code-scanning UI can re-flag a byte-identical pre-existing alert as "new in
  this PR." Byte-identical flagged lines are necessary but **not sufficient**
  to dismiss it — in Express the *relative order* middleware registers in is
  often the actual security behavior, so also confirm the surrounding
  `app.use(...)` sequence is unchanged, not just the flagged line's content.
  `git diff origin/main -- artifacts/api-server/src/app.ts` is the starting
  check (there is no `app.ts` at the repo root; a bare-path diff silently
  produces an empty, falsely-reassuring result) — see the memory doc for the
  full two-part rule before assuming a fresh alert on a restructuring-only PR
  is real.
- **Global rate-limiter backstop** (`artifacts/api-server/src/lib/rateLimit.ts`'s
  `createGlobalLimiter`, mounted at `app.use("/api", ...)`): a coarse,
  `express-rate-limit`-backed, per-instance, per-IP ceiling covering **every**
  `/api` route — the first *application-level* rate limiting for
  approximately 18 of this repo's 31 route files (an upper-bound estimate,
  not an exhaustive count — see the 2026-08-04 `decisions.md` entry's
  "accepted trade-off" note for the full breakdown and why the exact number
  can only shrink, not grow, on a future audit, and has already
  been revised across five Codex review rounds). This exists specifically to satisfy CodeQL's
  `js/missing-rate-limiting` query (which only recognizes a hardcoded list of
  npm packages, not `checkSharedRateLimit`) and does **not** replace or change
  any narrow, DB-backed limiter above — it is a blast-radius backstop layered
  on top. Exactly two **route/handler** exemptions (`/api/healthz`, the
  Stripe webhook); backed by a bounded in-memory store (`BoundedMemoryStore`,
  capped and FIFO-evicted, not `checkSharedRateLimit`'s DB table), so it is
  **per-instance**, not fleet-wide. **Separately, CORS preflight (`OPTIONS`)
  requests through the *global* CORS middleware bypass the limiter ONLY for
  a no-origin or allowed-origin request** — `cors()` is registered in
  `app.ts` before
  `createGlobalLimiter()` mounts, with no `preflightContinue` override, so an
  allowed preflight is answered and ends there. A **rejected-origin**
  preflight behaves differently: `cors@2.8.6`'s dynamic-origin callback path
  calls `next(err2)` (with no error) when the origin callback returns a
  falsy value, which does **not** short-circuit the response — the request
  falls through past `cors()` unanswered and continues into
  `createGlobalLimiter`, so rejected-origin preflights ARE metered (verified
  against the installed package's source, not assumed). Don't treat "OPTIONS
  bypasses the limiter" as universally true — it depends on the origin
  decision. **This qualification is scoped to the global CORS middleware
  specifically — `/api/auth/dev-admin-login` has its own, more permissive
  bypass** when `ENABLE_DEV_ADMIN_LOGIN=true` (never in production):
  `app.ts` mounts `cors({ origin: true, credentials: true })` on that one
  path, before both the global `cors()` and `createGlobalLimiter()`, and
  `cors@2.8.6` answers OPTIONS preflights by default when
  `preflightContinue` is unset — so a dev-admin-login preflight is answered
  (and unmetered) regardless of origin, allowed or rejected, in a
  non-production preview. See the 2026-08-04 `decisions.md` entry for why an in-memory
  store was chosen over a
  DB-backed one.

## Authorization — objects, media, and memes

The rule that drove the C2/C3 fixes: **authorize by resolved ownership/visibility,
never by URL shape.** Each surface routes through one shared helper so the
decision can't drift (see the "duplicate source of truth" and path-classification
traps in [`known-failure-patterns.md`](./known-failure-patterns.md)).

- **A member's picture** — the one setter (`makeProfilePhoto`) makes the chosen
  upload public before pointing the account at it, and the one reader
  (`profilePictureUrl`) passes only a first-party storage path, so no
  third-party URL is ever served as a picture. Google sign-in makes one
  server-side fetch, to Google's image host only, over https, with no
  redirects, a timeout and a 5 MB cap, then the full upload pipeline. Home:
  [*A member's picture*](./accounts-and-auth.md#a-members-picture).
- **No uploaded file's embedded data reaches storage** (#1716, #1744;
  `processAndStoreUserUpload`, `artifacts/api-server/src/lib/userImageUpload.ts`).
  A profile photo is opened and re-encoded in its own declared format (a GIF
  stays animated), so what is stored is pixels the server decoded, never the
  bytes as sent; its moderation scans read the bytes as sent. A meme photo is
  stored as JPEG with its embedded data cut out (`artifacts/api-server/src/lib/jpegEmbeddedData.ts`):
  the colour profile and orientation tag stay, and a PNG or HEIC is converted
  to JPEG first, its scans reading that converted JPEG before the cut. The
  format rules' one home is
  [`meme-and-video-studio.md`](./meme-and-video-studio.md). Meme photos
  stored before #1744 still carry theirs (Issue #1805).
- **Object ACLs** — `canAccessObjectEntity({ userId, objectFile, READ })` in
  `storage.ts` is the base gate. `userCanReadObject()` layers the legacy
  `upload_image_metadata` owner fallback + ACL heal; `userOwnsAiReferenceImage()`
  gates AI-reference images by `user_ai_images` owner. The video IDOR (C2) was a
  `storagePath → getObjectEntityFile` with no ACL; its fix,
  `uploadPrivateImageToFalCdn`, classified the URL form and authorized each by
  its serving route's policy, failing closed with 403 **before** any download/fal
  upload. The helper went with video in launch Phase 4 (ledger
  [`docs/retired/README.md`](../retired/README.md)); the rule — authorize by the
  serving route's policy before re-hosting private bytes — binds any successor.
- **Meme visibility** — one rule for memes and Overhypes, `memeVisibility.ts`:
  the audience `canViewMeme(meme, req)` = `public OR owner OR admin`, a
  null-creator private item admin-only (fail closed); `itemAccess` adds the
  item's state (a meme not `live` by moderation status is not found to everyone, admins included);
  `publiclyListable` is the rule as SQL for every public listing. Proven
  surface by surface in `__tests__/phase6.privacyRule.test.ts` (launch Phase 6,
  increment 1), which also fails on a route file that reads memes or
  Overhypes without being listed there.
  **`isPublic === false` means owner-only/secret** (David's product call, C3 —
  see [`decisions.md`](./decisions.md)). Every slug-resolving surface gates on it
  *before* the `deletedAt` 410 branch, so a deleted private meme is a **404**
  (not 410) to non-owners. One deliberate disclosure: `GET /memes/:slug`
  answers a **live** private meme with **403 `{ private: true }`** and nothing
  else, so its page reads "this meme is private" rather than as an error (#591;
  David, 2026-11-21, superseding the 2026-07 "404, not 403" — `decisions.md`).
  Surfaces: `GET /memes/:slug` + `/image`, the file on `/storage/objects`,
  the OG shell (`og.ts`), share-copy/share-intents, `POST /memes/:id/heart`
  (#375, PR #1143), and the fact's public meme listing. (The
  Zazzle export and redirect went with merch in launch Phase 4; ledger
  [`docs/retired/README.md`](../retired/README.md).)
- **Overhype visibility is meme visibility** (plan
  `docs/plans/PLAN_PHASE7_OVERHYPES.md` §2; Q21: 2). One lookup and one rule,
  `artifacts/api-server/src/lib/overhypes.ts` (`loadOverhype`, `accessOf`, which calls `itemAccess`):
  a public Overhype is open to everyone; a live private one to its owner and
  admins, with `GET /overhypes/:slug` answering anyone else **403
  `{ private: true }`** and nothing more, and its image, share copy
  (`/share-copy/o/:slug/:platform`) and preview card (`/og/o/:slug`) answering
  404; a deleted or taken-down Overhype, or one on a fact not live, is **404**
  to everyone, owner included. Its image is publicly edge-cached only while
  public; otherwise `no-store`. The owner-only `GET /memes/ai-user/image` is
  unchanged and is never widened for this. Every delivered picture starts
  private (`user_ai_images.is_public` default false, migration 0177), and only
  its owner switches it, private needing `meme_private_visibility`.
- **A screen-size copy has no access decision of its own** (Issue #2017; plan
  `docs/plans/PLAN_SCREEN_SIZE_COPIES.md`). A sized request (`?size=` on
  `/storage/objects/*` and the admin member-content image) runs the route's
  existing decision on the source, unchanged, and only then chooses the copy;
  a copy gets the cache decision its source gets, and a fallback to the source
  while a copy is not ready is always `no-store`. A copy's own object path is
  refused as if it did not exist, and every path-keyed reader resolves it to
  its source through `picture_copies` (`artifacts/api-server/src/lib/pictureCopies/paths.ts`):
  `childSafetyRefusesPath` answers for a copy what it answers for its source,
  `destroyStoredFiles` keeps a copy while a claim keeps its source and removes
  it with its source, and Image Trace shows a copy's source record. Phase 1
  copies member uploads only.
- **Non-owner response is 404, not 403** — for owner-only content, so its
  existence stays hidden. Admin-workflow routes may use 403 where existence is
  already known.

## Caching & the Cloudflare worker

Private responses must never be publicly/edge-cached. `setNoStore()` on private
meme images/objects; the `og-router` worker stores only a 200 the origin declares public (below)
and strips `Set-Cookie` on public-asset paths
(a `Set-Cookie` downgrades Cloudflare's `public` cache to `private` and breaks OG
unfurls). See [`architecture-map.md`](./architecture-map.md) for the worker's
place in the request path.

**The worker stores only what the origin declares public** (Issue #596).
Google's front end rewrites every `public` Cache-Control to `private`, so
eligibility travels in `X-Origin-Cache-Control` instead: `setPublicCache()`
copies the true policy into it (only the public `CACHE` constants, checked at
compile time) and `setNoStore()` removes it, so its **absence means private**.
The worker (`cloudflare/og-router/src/edgeCache.ts`) stores a fresh 200 GET
only with that header, for at most five minutes (David, Q1, 2026-11-30: a
picture made private, deleted or taken down may show from an edge copy for up
to that long). **A producer decides before it answers**: a route declares
public intent only once the response is known public, and withdraws it before
any early return, a 304 included. `/og/m/:slug` withdraws it for an owner's
or admin's view of a private meme, and `/memes/:slug/image` sets `no-store`
before its conditional checks (`memes.privacy-cache.test.ts`).
`/api/memes/ai-user/image` never enters the worker's cache path. The web
app's own server (`artifacts/overhype-me/server/serve.mjs`) gives
content-hashed `/assets/*` files a year's immutable browser lifetime and
everything else, `index.html` included, plain `private`.

## Payment trust — membership grants (C6)

**Source of truth for "does paying for this grant Legendary?" is the Stripe
*product* metadata tag `overhype_membership=true`** — set in the Stripe
dashboard next to the price, so the catalog can grow (render credits, merch,
tips) without a non-membership purchase minting Legendary. See the decision in
[`decisions.md`](./decisions.md).

The non-obvious part: **the gate lives at the *grant* layer, not just checkout.**
Checkout is not the only door that flips a user to Legendary — the webhook and
the synchronous confirm endpoint are. So `artifacts/api-server/src/lib/membershipPricing.ts` is
single-sourced and enforced at **every** grant surface:

- `POST /stripe/checkout` and subscription `switch-plan`/`switch-preview` reject
  non-membership prices up front.
- The **confirm** endpoint and the **webhook** verify the actual purchased
  product before granting: subscriptions read `sub.items[].price.product`;
  one-time payments read the **Checkout Session's line items** — deliberately
  NOT the mutable `membership=true` PI metadata stamp our own checkout sets,
  because a legacy pre-allowlist session carries that stamp on a non-membership
  price and could otherwise mint Legendary across the deploy (see the
  "trust self-set metadata" trap in
  [`known-failure-patterns.md`](./known-failure-patterns.md)).
- **Cancellation is symmetric with the grant** — `handleSubscriptionCancelled`
  also checks membership, so canceling a future non-membership subscription
  can't downgrade a still-active member. Everything fails closed: a
  *settled* negative — the product list was fully enumerated and none of them
  is a tagged, non-deleted membership product — is treated as non-membership.
  An *unobservable* result (a pagination or retrieval failure mid-check) is
  not decided against the customer; it retries instead of settling false, so
  a transient failure can't silently strip access from a real member.
- **The display/selection layer must apply the same filter, even though it
  isn't a grant surface.** `/api/stripe/plans` returns every active product in
  the catalog (render credits, merch, tips, ...), not just membership ones —
  so code that turns that list into "which plan should the customer see?"
  (the pricing page's `selectPlanPrices()` in
  `artifacts/overhype-me/src/pages/pricingPlans.ts`) filters to
  `overhype_membership=true` products before picking a price. Skipping this
  filter here isn't a grant-bypass risk (checkout still rejects a
  non-membership price), but it does mean the pricing page could advertise a
  plan checkout will then refuse — caught in Codex review on PR #255. See the
  decision in
  [`decisions.md`](./decisions.md#2026-07-25--stripe-plan-selection-classifies-by-each-prices-own-recurring-field-and-only-from-membership-tagged-products).

Webhook signature verification is delegated to `stripe-replit-sync` (Replit's
fork of Supabase's stripe-sync-engine); it sits in the payment-critical path and
is pinned exact + Dependabot-monitored.

**Which Stripe account a credential reaches is verified, not assumed** (PR
#577). No operational Stripe client is handed out until the account behind the
active mode's key matches the deployment's declared `STRIPE_ACCOUNT_ID_<mode>`. A confirmed
mismatch refuses to boot, and an indefinite answer boots without payments.
The account is read with `stripe.accounts.retrieve()` on a raw client, never
with the sync library's `getAccountId()`, which answers from a local cache
and writes what it finds. The operator diagnostic names account ids and is
never sent on an end-user payment response; the admin mode toggle returns it
to the authenticated admin by design. Full mechanics:
[`membership-entitlements.md`](./membership-entitlements.md#the-account-guard--no-operational-stripe-client-until-its-account-verifies).

## The AI cost record (launch Phase 11)

What the platform spends on AI, recorded for David's burn-rate view (plan
`docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md`, approved 2026-12-02; module
`artifacts/api-server/src/lib/costLedger/`). Distinct from the per-account backstop below, which it
never feeds.

- **One seam.** Every paid submission to fal or OpenAI passes one fetch
  wrapper (`costLedger/fetch.ts`): the OpenAI clients in `aiClients.ts`, the
  fal client in `falClient.ts` and the two queue transports are built with it,
  so the SDKs' own retries are each recorded. `scripts/check-provider-seams.mjs`
  (CI) refuses a provider reached from any other server file. The recorded
  AI double records its stand-in calls the same way.
- **No person in it.** `ai_cost_records` holds no account id, job id, fact id,
  file name or prompt text; a fal request id, which image provenance links to
  an account, is blanked in the account's purge under the user row's lock,
  and the detail itself goes at 120 days, a whole day at a time after the day
  is final. `ai_cost_daily_totals` is kept for good with no identifier.
- **Who started it and who paid.** A request's initiator comes from its
  session; a job restores what its enqueuer stored (`async_jobs.cost_context`).
  Funding is paid only where a member picture's admission drew a purchased
  credit; anything else, or anything unreadable, is unpaid.
- **Never in the way.** A record is written after the submission resolves,
  detached; a failed write is counted, and only persistent failure rings
  (David, 2026-12-02), by the database-independent alert route.
- **The bills and revenue (increment 2).** fal's bills are read with the
  read-only billing key (`FAL_BILLING_API_KEY`); OpenAI's daily costs with an
  organisation admin key (`OPENAI_ADMIN_KEY`, David's Q4: 1), which has wider
  reach than the calling key and is used only by `costLedger/bills.ts`'s daily
  read, never logged; Stripe's balance through the verified client. What is
  stored (`provider_daily_bills`, `revenue_daily_totals`) is per day with no
  payment, customer, request or person. The Costs page and its on-demand read
  (`routes/adminCosts.ts`) are behind `requireAdmin`; the read is
  rate-limited. A source unread for two days rings once (`cost_source_unread`).
- **Entered costs and shares (increment 3).** Every vendor is in
  `costLedger/inventory.ts`; `check:cost-inventory` fails CI on a credential
  or vendor SDK it does not name. Entering, correcting, ending or removing a
  cost and setting a share (`routes/adminCosts.ts`) are behind `requireAdmin`,
  validated with explicit bounds (`costLedger/entries.ts`), never hard-delete,
  and each is written to `cost_ledger_changes` with the admin and the values
  before and after, in the same transaction. On a vendor whose bill is read,
  an entry can only divide that bill. The admin's id on these rows is cleared
  when that account is deleted (ON DELETE SET NULL); no member is named.
- **The pause (increment 4).** One stored state (`admin_config` `ai_pause`)
  with a reason, the stop or the tripwire (`costLedger/pause.ts`). While it
  is on, the seams refuse every new paid submission before anything is sent
  (`AiPausedError`); a request already sent is still collected, and a render
  request refused before dispatch is marked `REFUSED` so the receipt repair
  never counts it. **Fail-closed both ways**: a stored value that cannot be
  read is the stop, and a server that cannot confirm the state for five
  minutes refuses. **A safety check is never skipped for a pause**: the NSFW
  classifier answers `paused`, never fail-open, and the upload is refused
  (503, `AI_PAUSED`); the output check withholds the picture. The tripwire
  runs every minute, counts only `funding = 'unpaid'` spending, and rings
  `ai_tripwire`. Stopping, resuming and setting the level are behind
  `requireAdmin`, the level bounded ($0.01–$100,000), and each is written to
  `cost_ledger_changes` with the admin. It is **not a spending limit**: it
  acts within about a minute and a half and running calls finish.

## Generation spend enforcement

Distinct from the membership-grant trust above: this is the per-user **spend
ceiling** on paid generation (fal.ai image calls), and it is a
fail-closed control, not just a budgeting nicety — an unbounded generation path
spends real money with no upper limit.

**Its one caller is the member picture** (launch Phase 7): `gateMemberCall`
(`artifacts/api-server/src/lib/memberPictures/spend.ts`) checks it before each paid render and photo
check. The platform's own spending record is the separate AI cost record
above (launch Phase 11), which this gate never reads.

**One layer now; there were two.** `checkBudget` (`budgetGate.ts`) is the
**durable, ledger-backed per-user ceiling** and is what the rest of this
section describes. `enforceGovernance` (`resourceGovernance.ts`) used to run
*first* on the synchronous user image route in `routes/memes.ts`, with an
**in-memory, per-process** spend, rate, concurrency and payload backstop; that
route went with PuLID in launch Phase 4, and the module, with its admin read
`GET /admin/resource-governance`, went in removal 11 once nothing called it (same ledger).
Its [decision record](./decisions.md) is history.

**The ledger the gate reads is part of the control too.** PRs #474/#498
hardened the gate; PR #498 hardened what it counts. The SUM is only an
enforcement figure if every gated generation leaves a row — a generation that
was checked, ran, and cost money but recorded nothing makes the ceiling
progressively stop binding, silently, with nothing erroring. Three CI guards now
hold the three halves of that, and each documents its own residual limits:

| guard | what it actually checks |
| --- | --- |
| `check-budget-gate-unconditional.mjs` | of the `checkBudget` calls that **exist**, none sits inside a price-named conditional |
| `check-record-cost-unconditional.mjs` | of the `recordCost` calls that **exist**, a price-named conditional does not write in one branch only |
| `check-budget-gate-thunk.mjs` | every `checkBudget` call passes a thunk, never a value (see [`decisions.md`](./decisions.md)) |

**Read that table narrowly — it is deliberately not phrased as "the gate is
never skipped."** All three are conditional-shape tripwires over calls that are
already present: a new spend path that never calls `checkBudget` at all passes
every one of them, as does a conditional hidden behind a helper or a
non-price-named flag like `resolved`. They stop a specific regression from
returning; they do not establish that every paid-generation path is gated. A
green CI is not that proof, and treating it as such is the failure mode
[`known-failure-patterns.md`](./known-failure-patterns.md)'s *guard that
encodes the shape that occurred* entry exists to describe.

Two properties of the ledger follow from that, both settled in
[`decisions.md`](./decisions.md): every row **written by the Release B writers
onward** records **provenance** (`is_estimated` — a provider-resolved rate, or
an operator-configured estimate), and estimated rows **count toward the
ceiling** exactly like provider-resolved ones. **Never call the
`is_estimated = false` side "measured"** — see the glossary: no ledger row holds
an actual provider charge, so that word invites a reader to treat these rows as
billing measurements when they are a published rate times a computed quantity. `is_estimated` is nullable and **rows
predating Release B are `NULL`** until Release C's classification backfill
runs — a query or review that treats `NULL` as impossible is wrong today. A writer that
cannot obtain its figure skips the row and increments `ledger_write_failures`
rather than substituting a constant; a fabricated figure, and especially a
zero, is worse than an absent row because it exists and hides itself. (The one
known exception, `recordStage2Cost`, which read its engine before its own `try`
— the 2026-08-18 skip-and-count entry in [`decisions.md`](./decisions.md) and
#511 — lived in the video pipeline and went with it in launch Phase 4; ledger
[`docs/retired/README.md`](../retired/README.md).)

`checkBudget`'s contract, established across #409 / PR #443 / PR #474:

- **It denies when it cannot answer.** A config-read, tier-lookup, or ledger-sum
  failure throws `BudgetGateError` rather than returning `{allowed: true}`. That
  error is deliberately distinct from `BudgetExceededError`: the first is a
  retry-able 503 ("we could not tell"), the second a 429 that sends the user to
  the upgrade path ("you are over"). **Never conflate them** — telling someone
  hitting a transient database error to go buy more credit is the failure this
  split exists to prevent.
- **The gate's input is part of the gate.** Resolving the fal price can fail, and
  a call site that skips the check when it does leaves the ceiling unenforced at
  precisely the wrong moment. Every call site therefore either degrades to a
  defensible estimate and still gates, or denies. See the
  [precondition failure pattern](./known-failure-patterns.md) for the general
  shape. `scripts/check-budget-gate-unconditional.mjs` is a CI guard that walks
  the TypeScript AST and fails the build when an **existing** `checkBudget` call
  sits inside a **price-named** conditional — the exact regression that occurred.
  Read it with the narrowing above: it does not see a conditional behind a helper
  or a non-price-named flag, and it cannot see a spend path that never calls
  `checkBudget` at all. A backstop against one recurrence, not the control.
- **The fallback estimate's persisted-row path is gone.** It preferred an
  `engines` row's `estimatedCostUsdPerCall` over the code catalogue's and denied
  when that row could not be read; migration 0138 dropped the table, so an
  engine's estimate is its code definition's and that deny path no longer
  exists ([decisions.md, 2026-11-14](./decisions.md#2026-11-14--the-stored-ai-settings-and-the-engines-table-are-deleted-a-read-only-page-shows-the-values)).
- **The admin exemption precedes the *cost* resolution and the config/ledger
  reads — not every fallible read.** `checkBudget` must first read the user row
  to know whether the caller is an admin at all, and that read sits inside the
  same fail-closed catch, so a `users`-table failure denies an admin like anyone
  else. What the exemption does guarantee is that an admin never triggers, or is
  denied by, the *proposed-cost* lookup or the downstream config/ledger reads: a
  caller whose cost is itself fallible to determine passes a **thunk**, which
  `checkBudget` invokes only after the exemption.
- **The ledger records how a figure was arrived at, from Release B onward.**
  `is_estimated` distinguishes a provider-resolved rate (`false`) from an
  estimate (`true`); **no row is a reconciled provider charge either way** — see
  the glossary, and never call the `false` side "measured". One live residual,
  stated above rather than repeated here: rows predating Release B are `NULL`
  until Release C's backfill. (A second, the `recordStage2Cost` path of #511,
  went with video in launch Phase 4.) **What Release B
  changed for this gate:** an unpriced generation on a synchronous path is now
  recorded from a fallback estimate rather than skipped, so a sustained pricing
  outage no longer freezes recorded spend while generations continue — the
  failure this bullet used to describe as current. Which writers produce which
  kind of figure is **not** enumerated here: derive it from the code rather than
  from any doc, because that breakdown was mis-stated three times in one review.

## HTTP security headers (C5)

`artifacts/api-server/src/lib/securityHeaders.ts`, mounted **first** in `app.ts` so every response
(including the webhook and error paths) carries the baseline. The API server
serves only `/api` JSON, the OG HTML shells, and public image bytes — **the SPA
is a separate, same-origin static artifact** (Replit's application router / the
Vite dev server), so a CSP here governs only this server's responses and can't
break the SPA's inline scripts. Deliberate, env/route-aware choices:

- **CSP is enforced** (since Phase 15, increment 3d; report-only before), in
  three route classes: strict `default-src 'none'` for JSON; `img-src` added for
  OG shells; and the OAuth popup callback (`routes/auth.ts`), the one response
  that runs script, whose policy is set per response by
  `setOAuthCallbackCsp()` and admits only its own inline script by a fresh
  128-bit nonce (`script-src 'nonce-…'`, nothing else). JSON and OG also carry
  `style-src-attr 'unsafe-inline'`: an image or JSON response opened directly in
  a tab is shown in the browser's own viewer, which styles itself with inline
  style attributes (measured in Chromium: blocked styling and one report per
  view without it). The callback escapes `<` in the destination it embeds.
  Every policy reports to the collector (below) by `report-uri
  /api/csp-report/api` alone.
- **Frame policy is env-aware** — `X-Frame-Options: DENY` + `frame-ancestors
  'none'` in production, **omitted when `REPLIT_DEV_DOMAIN` is set** because the
  app runs inside the Replit webview iframe in dev.
- **HSTS comes from Replit's front end alone** (Phase 15, increment 3e;
  David, Q21 → 1): `max-age=63072000; includeSubDomains` on every response.
  Neither app server and not Cloudflare sends one. `scripts/check-cloudflare.mjs`
  fails if the header disappears, drops below a year, loses `includeSubDomains`
  or doubles, and a daily workflow (`cloudflare-check.yml`) runs that check from
  outside. Preload, which needs a header we can edit, is Phase 20's question.
- **CORP is classified by visibility, not path** — `setPublicCors()`
  (`cacheHeaders.ts`) sets `cross-origin` and is called *only* after a response
  is confirmed public; private responses call `setNoStore` and keep helmet's
  `same-origin`. This is why the middleware itself never guesses CORP from a URL.
- **COOP disabled** (would sever an OAuth-popup `window.opener`); COEP off.
- Canonical prod predicate: `REPLIT_DEPLOYMENT === "1" || NODE_ENV ===
  "production"` (mirrors `siteUrl.ts`).

### The web app's own headers, and the CSP report collector (Phase 15, increment 3)

- **The published web server** (`artifacts/overhype-me/server/serve.mjs`, which
  runs only in the published deployment; the workspace preview runs Vite) sends
  `X-Content-Type-Options: nosniff` and `Referrer-Policy:
  strict-origin-when-cross-origin` on every response, `X-Frame-Options: DENY`
  and `frame-ancestors 'none'` in the deployment, and on every HTML page the web
  app's CSP, **enforced** since Phase 15, increment 3f (report-only from
  2026-11-26 until then). Its `script-src` admits `'self'`, the sha256 of
  each inline script in the served `index.html` (computed from the file, so a
  rebuilt page is always matched), and the named third-party script hosts; no
  `'unsafe-inline'` or `'unsafe-eval'` for scripts. Its `connect-src` names
  `https://www.google.com` beside the analytics hosts, because Google
  Analytics 4 sends page views to `www.google.com/g/collect` (measured under
  enforcement, 3f). It still reports every violation by `report-uri
  /api/csp-report/web`.
- **A third-party host is added to the policy in the change that starts
  loading it**, or the browser blocks it. The `enforced-csp` E2E shard is the
  guard: it serves the production build through `serve.mjs` (Vite sends no
  policy) via `e2e/servers/builtSite.mjs`, runs the journeys there, proves a
  disallowed script is blocked (`enforcedWebCsp.spec.ts`), and fails on any
  report the browser files (`assertNoCspReports.mjs`).
- **What the platform and the edge add is checked on the live site, daily**
  (Issue #1134). The shard above sees only our build; Replit's publish pane
  and Cloudflare's edge once each added a script to every production page
  that no test could see (Issue #1124). `scripts/check-live-scripts.mjs`, run
  by `.github/workflows/live-site-check.yml` daily and on demand, loads public
  pages of https://overhype.me in Chromium and fails when a page contacts a
  host outside the providers it allows (Google Analytics, PostHog, Sentry,
  Cloudflare), when the live Privacy page stops naming one of those, when
  `/unavailable` has any script or contacts anything outside, or when the
  policy blocked something put in a page. A new provider is added there in
  the change that discloses it.
- **`report-uri` only, never `report-to`**, on both servers: Chromium ignores
  `report-uri` whenever `report-to` is present, and measured on 2026-11-25 in
  headless Chromium the `report-to` path delivered nothing in 75 seconds while
  `report-uri` delivered every violation.
- **zod runs `jitless` in the browser** (`src/lib/zodConfig.ts`, imported
  first in `main.tsx`): zod 4's probe for `new Function` is a CSP violation
  report on every page load even though zod swallows the error.
- **The collector** (`artifacts/api-server/src/lib/cspReport.ts`, `POST
  /api/csp-report/:source`, source `web` or `api`) is unauthenticated by
  necessity and mounted ahead of the cookie parser, the body parsers, the origin
  and CSRF checks and the auth chain. It reads only `application/csp-report`
  and `application/reports+json`, refuses a body over 16 KB (413), sheds more
  than 60 reports a minute from one address (429), and answers with an empty
  body. Each violation becomes one `csp_report` log line of fixed fields;
  every URL keeps only its scheme, host and path, the script sample is dropped,
  and the raw body is cleared before the request logger runs.

## Secrets & supply chain (C10)

- **Never commit env files or DB dumps.** `.gitignore` carries narrow rules
  (`/prod-backup-*.sql`, `/backups/`, `*.dump`, `.env`/`.env.*` with `*.example`
  allowed) — deliberately **not** a blanket `*.sql`, which would hide the 87 real
  Drizzle migrations. A prod `pg_dump` was committed in #165 and removed from
  HEAD in #217; the historical blob and rotation of what it exposed are handled
  out-of-band (rotation, not history-purge, is the real mitigation).
- **Dependabot** (`.github/dependabot.yml`) covers the whole pnpm workspace via
  `directories` globs (`directory: "/"` alone misses every workspace manifest —
  see [`dependabot-pnpm-workspace-directories.md`](../../.agents/memory/dependabot-pnpm-workspace-directories.md)).

### Boot-time configuration assertions

Some configuration is required for a security control to *be* a security
control, and the only loud moment to check it is boot. `IP_HASH_SALT` is the
worked example: `transient_renders.ip_hash` exists so source-IP abuse queries
work without retaining PII, and that only holds while the salt is secret — the
dev fallback is a literal in this **public** repository, so hashing production
IPs with it makes them reversible while the schema still presents them as a
privacy control. Production now refuses to start without a >= 16-character
`IP_HASH_SALT` (PR #484, closing a deferral first raised on PR #299).

Two structural constraints, both learned the hard way and both load-bearing
for anything similar added later:

- **The check runs at boot, not at the point of use**, because
  `logTransientRender` catches and swallows its own errors by design — the
  audit insert must never fail a user's render — so a runtime throw would be
  absorbed by that same catch and never surface.
- **The check is a side-effecting IMPORT, not a statement in `index.ts`.** ES
  imports are all evaluated before the importing module's first statement, so
  a statement-form check runs *after* the database-backed graph has loaded and
  (in the bundle) already opened a pool. `artifacts/api-server/src/lib/bootChecks.ts`
  is imported second, after `./instrument` only, and its import graph is kept
  minimal on purpose — `artifacts/api-server/src/lib/ipSalt.ts` and
  `artifacts/api-server/src/lib/env.ts` deliberately never reach
  `@workspace/db`. Adding a new boot assertion means adding it *there*, not in
  the entrypoint body. See
  [`known-failure-patterns.md`](./known-failure-patterns.md)'s boot-ordering
  entry for the full mechanism.

Non-production keeps the dev fallback: dev, test and Replit preview must boot
with no secret configured.

## Admin surface (C9)

Every admin handler sits behind `requireAdmin`: an admin session, and nothing
else. The static `ADMIN_API_KEY` header that once also opened `set-password`,
the backfill launchers and Stripe sync is **gone** (#455; David, 2026-11-21,
superseding the 2026-10-13 "scope, not delete";
[`decisions.md`](./decisions.md)); a request carrying it is refused like any
other request without a session. Input validation uses the repo's
`z.object` + `safeParse` idiom (from `routes/reviews.ts`); the sweep hardened the
genuinely-risky inputs (a **path-traversal** in the video-style preview-gif
storage key — sanitized via `safeStylePreviewKey`, not rejected, so legacy ids
weren't orphaned; that surface went with video in launch Phase 4, ledger
[`docs/retired/README.md`](../retired/README.md); bulk-import size caps; the API-key `set-password` email). Lower-
risk field-length tidying (folded into launch Phase 13) and `confirm`/`limit`
gates on the admin-session backfill and Stripe-sync launchers are deferred
follow-ups ([`deferred-work.md`](../engineering/deferred-work.md)); nothing
calls those launchers with a key any more.

## Deliberately out of scope / deferred

Enumerated so a later reader knows what this review did *not* do: a full auth
rewrite, live pentest, Cloudflare WAF/dashboard actions, CSP *enforcement*
(report-only first), HSTS preload/subdomains, the `ADMIN_API_KEY` scoping (since removed, #455), the
git-history purge, and the admin field-bounding follow-up. The live list of
these deferrals is tracked in
[`docs/engineering/deferred-work.md`](../engineering/deferred-work.md#security--patching). (The C1 dev-admin-login hardening — deferred when this doc was
first written — shipped in PR #221.)
