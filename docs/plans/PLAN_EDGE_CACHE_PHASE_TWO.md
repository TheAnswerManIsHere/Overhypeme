# Plan: Issue #596 Phase Two — Cloudflare serves public pictures and share cards from its cache

## Summary for David

1. **Problem.** Every view of a shared meme or Overhype picture, and every link preview a crawler fetches, is served by our server, because Cloudflare caches nothing today. Sharing is how the product grows, so server load grows with every share.
2. **What you get.** Once deployed, Cloudflare answers repeat requests for **public** meme pictures, Overhype pictures and share-card previews from its own copy, kept for at most **5 minutes** (your Q1 answer). A picture made private, deleted or taken down can still show from that copy for up to 5 minutes, after which Cloudflare stops serving its old copy (its owner keeps their usual access). Private pictures, owner-only pictures and anything not explicitly marked public are never stored. Overhype links (`/o/…`) get link previews through the same path as meme links. Two latent faults are fixed first: an owner or admin opening their own **private** meme's share card got a response marked public (from Phase One), and a private meme's picture could answer "unchanged" without saying "don't cache". Both response-policy faults are fixed before edge caching is enabled.
3. **What it leaves out.** Instant clearing of Cloudflare's copy on a visibility change; edge-caching the app's own files (Phase Three).
4. **Questions for David.** None. Q1 is answered (5 minutes).
5. **How you'll check it.** Nothing to click. After you publish the app and approve the worker deploy, I run the live checks: a public picture is served from cache on the second request, a private one never is, and a cached copy stops after 5 minutes.
6. **Costs and risks that are yours.** Two release steps are on your irreversible list, and I'll ask for each in words when the code is merged: **publishing the app** (the origin fix must be live first), then **deploying the Cloudflare worker**. Accepted trade-off (yours, Q1): up to 5 minutes of a taken-down picture still showing. No paid runs.

## Problem

Nothing served by overhype.me is cached at Cloudflare's edge (Issue #596; re-measured 2026-11-30). Google's front end rewrites every origin `public` Cache-Control to `private`, so the worker's `isPrivate` guard (`cloudflare/og-router/src/index.ts`) refuses every response, and Cloudflare never considers the extensionless image URLs anyway. Every image view and crawler unfurl reaches the origin.

## Direction

Issue #596, *Approved shape* (David, 2026-08-29). Phase One (PR #1382, a587b0e) made the origin declare its true intent in `X-Origin-Cache-Control`. This increment makes the worker act on it.

## Product Intent

Public meme images, Overhype images and share-card (OG) pages are served from Cloudflare's cache rather than rendered/served by the origin on every view and every link unfurl, so sharing — the growth mechanic — does not scale origin load with views.

## Must Not Change

- Private pictures, deleted pictures, taken-down pictures and owner-only responses are never stored in a shared cache. The worker is **fail-closed**: a response without the intent header, or whose intent is not public, is treated as private.
- `/api/memes/ai-user/image` (owner-only reference images) is not touched by the worker's cookie-strip/caching path at all.
- What any page or picture contains; the bot-vs-human routing of `/m/*` and `/o/*`; the worker's daily maintenance call.
- Only successful (200) public responses are cached.

## Settled Decisions

- Re-key the worker's `isPrivate` guard to the intent header, fail-closed (David, 2026-08-29).
- Narrow `STRIP_COOKIE_RE` so `/api/memes/ai-user/image` is excluded (David, 2026-08-29).
- Explicit edge caching via the Workers Cache API on the cleaned response, keyed by the existing `rv`-versioned URL, making `MEME_IMAGE_EDGE_CACHE_VERSION` real (David, 2026-08-29).
- Deploy order origin-then-worker per the existing runbook (David, 2026-08-29).
- **Q1 = option 2 (David, 2026-11-30):** Cloudflare may keep serving a picture's old copy for about 5 minutes at most after it is made private, deleted or taken down. No instant purge, no new Cloudflare API key in the app. The edge lifetime is ≤ 300 s, not 24 h.
- (Planning, Astra scope C1–C3, accepted.) The origin fix for owner/admin private meme cards is a prerequisite; the crawler permalink path uses the same cache helper; the missing `/o/*` and `/api/overhypes/*` worker routes are added; the runbook's obsolete version check is replaced.

## Source-of-Truth Analysis

Public eligibility has one source of truth: the origin's `X-Origin-Cache-Control`, set only by `setPublicCache` and withdrawn by `setNoStore` (Phase One). The worker never infers eligibility from paths, status text or `Cache-Control`; it adds no second classification. The cache lifetime has one source in the worker (one constant, 300 s).

## Proposed Design

**Origin (deploys first).** The rule for every producer: the cache decision is made before any response leaves, including an early 304. In `routes/og.ts` `/og/m/:slug`, public intent is declared only once the response is known to be a live, **public** meme's 200 card. Today the handler declares it up front, and `canViewMeme` admits owners and admins to private memes, so their 200 private card keeps public intent. After the change: a private meme's card served to its owner or admin is `setNoStore`. The not-found/removed generic cards keep their current policy (they are not 200, so the worker never stores them). Nothing else in the card changes. In `routes/memes.ts` `/memes/:slug/image`, both 304 paths (stored file and live render) set `no-store` on a private or deleted meme before the conditional check returns, so a private 304 can never be merged with an earlier public entry. Every other `setPublicCache` caller already decides on `isPublic` before declaring: the overhypes image, `/og/o` (404 for any non-public Overhype, owners included) and storage's public-object namespace (public objects only).

**Worker.**
- `STRIP_COOKIE_RE` no longer matches `/api/memes/ai-user/image`. That request passes straight through, credentials intact, with no strip, no key rewrite and no cache operation.
- One helper, `servePublicCached(request, originUrl, cacheKeyUrl)`, serves both entry paths:
  - direct `/api/memes/*/image`, `/api/overhypes/*/image` and `/api/og/*` requests (the key is the request URL; meme images keep the `rv` override on both the origin URL and the key);
  - the crawler path for `/m/*` and `/o/*`, whose key is the rewritten OG URL, so crawler HTML never shares a key with the human SPA response at the permalink.
- For a GET, the helper looks up the key in `caches.default`. A hit is returned as is; reading never extends its lifetime. On a miss it fetches the origin with Cloudflare's own fetch cache bypassed (`cache: "no-store"`, available at this worker's compatibility date) and without the client's conditional headers (`If-None-Match`, `If-Modified-Since`), keeping the caller's credentials. It then strips `Set-Cookie`. A refill therefore requires a **fresh** 200 with public intent; a 304, a private response or an error can never renew or repopulate an entry. It stores a copy only when **all** hold: status 200, `X-Origin-Cache-Control` present and starting with `public` and naming neither `private` nor `no-store`, and the method is GET. The stored copy's `Cache-Control` is the intent value with its shared lifetime forced to `s-maxage=300` (max-age capped at 300 too, so the Cache API honours ≤ 300 s). Anything failing a condition is returned uncached, with its origin headers.
- HEAD may be answered from a GET entry, but a HEAD never populates the cache (the Cache API accepts only GET keys, and a HEAD body is empty).
- The response a client receives on a cacheable 200 carries the same capped `Cache-Control`, so no downstream shared cache holds it longer than 5 minutes.
- Crawler responses at a permalink (`/m/*`, `/o/*`) go out with `Vary: User-Agent` added (existing `Vary` values kept), so a downstream cache never hands crawler HTML to a person at the same address. The stored OG entry does not carry it, so one entry serves every crawler.
- Each response the helper returns carries a small diagnostic header, `X-Edge-Cache: HIT | MISS-STORED | MISS-UNCACHEABLE`, and a matching log line. This is the live signal for cache reuse.
- The worker's own query parameters on the key: unchanged apart from `rv`. `noredirect` and other query strings stay in the key, so variants never collide.
- `wrangler.toml` routes gain `overhype.me/o/*` and `overhype.me/api/overhypes/*`. `scripts/check-cloudflare.mjs`'s `WORKER_ROUTES` and `docs/cloudflare-configuration.md` record the same five routes.
- The comment claiming the crawler sub-fetch re-enters the worker is corrected (same-zone `fetch` does not trigger a route).

**Runbook.** `cloudflare/og-router/README.md` and the constant's comment drop the `MEME_RENDER_VERSION` / `meme-v<N>` ETag check, which no longer exists in the API. The order stays origin first, then worker. The pre-deploy check becomes: the published origin returns `x-origin-cache-control` on a public meme image and a public card, and none on a private one. The 24 h wording becomes 5 minutes. `cloudflare-configuration.md` and `security-model.md` stop saying the edge caches nothing.

Rejected alternative: storing only requests that carry no cookie. Nearly every browser request carries the app's CSRF cookie, so only crawlers would populate the cache, which defeats the intent. Eligibility stays the origin's decision, as settled.

## Security, Permissions, and Validation

The privacy boundary is the intent header, and the worker is fail-closed on it. The two ways a private response could enter the shared cache are closed in code and tested:

1. **An origin producer declares public intent for a private 200.** Fixed for `/og/m`. Every producer is swept, and a test asserts it per route: owner and admin access to private memes and Overhypes, each image and card route.
2. **The worker stores without the header.** Worker tests assert that it does not.

Credentials are still forwarded to the origin on every path, so origin access rules are unchanged. `/api/memes/ai-user/image` leaves the worker's caching path entirely.

## Testing Plan

Invariants, each with negative cases:
- **Origin, no non-public response declares public intent**, with each route's existing response contract unchanged. For the meme image and `/og/m`, a private meme fetched by its owner and by an admin, and a deleted meme fetched by its owner (served uncached even where its stored `isPublic` is true), carry no `X-Origin-Cache-Control`, including on a 304. `/og/o` and the Overhype image: a private Overhype carries none for its owner or admin. A public item, fetched anonymously, carries it. The release prerequisite is specifically the **authenticated owner/admin private meme card**, since an anonymous private card already lacked intent. Runner: `pnpm --filter @workspace/api-server test`; single files with `bash artifacts/api-server/scripts/run-test.sh src/__tests__/<file>.test.ts` (never bare `node --test`, which bypasses the test-database guard).
- **Worker, stores only public 200 GETs:** with a mocked `fetch` and `caches.default`, a second identical GET is served without an origin fetch when the first was a 200 with public intent. Nothing is stored for a missing header, private/no-store intent, a non-200, a HEAD, or `/api/memes/ai-user/image` (which is also not stripped or rewritten). The stored and returned `Cache-Control` never exceeds 300 s. The crawler path keys by the OG URL and a human permalink is passed through untouched. A meme image's key carries `rv`; `noredirect` variants keep separate keys. The miss fetch uses `cache: "no-store"` and drops conditional headers; a 304 from origin is never stored. Crawler permalink responses carry `Vary: User-Agent`. Repeated hits never extend an entry past 300 s from its storing. Runner: `pnpm --filter @workspace/og-router test` and `typecheck`.
- **Config:** `check-cloudflare.mjs`'s unit test covers the five routes.

No UAT section: no screen changes. The live checks are post-release verification (below).

## Implementation Steps

1. Origin: the `/og/m` public-intent fix plus the per-route private-intent tests (and the sweep confirming the other producers).
2. Worker: the helper, the regex narrowing, the crawler path, HEAD handling, the 300 s cap, and the new tests.
3. Config: wrangler routes, `check-cloudflare.mjs`, the config doc.
4. Runbook and docs.
5. One PR, through the full review loop. After merge, with David's go-ahead for each: **publish the app**; verify the origin pre-deploy check live; **deploy the worker**; run the live verification (a public image's second request reads `X-Edge-Cache: HIT` from the same data centre, with no origin request logged; a private one, and an owner's private card, never reads HIT; an entry is refetched within 300 s of storing despite intervening hits; after a test meme is made private, requests stop returning HIT within 300 s and then follow the origin's access rules; crawler unfurl of `/m/<slug>` and `/o/<slug>` gives the card; a human gets the SPA; the daily maintenance schedule is unchanged per `check-cloudflare.mjs`).

## Risks and Mitigations

- **Collision with the live AI picture flow session:** `routes/memes.ts` is changed on branch `overhype-who-2` ("Building the AI picture flow screens"). Implementation of the memes.ts 304 fix starts after that branch merges, or merges `main` first and keeps the edit to the two `checkConditional` sites. The worker, config and `og.ts` work does not wait.

- **Worker deployed before the origin fix:** an owner/admin opening their private meme card could seed a 5-minute shared copy. Mitigated by the order (origin first) and the pre-deploy check, which fails if a private card carries intent.
- **Cache API semantics** (per-data-centre, lifetime from the stored `Cache-Control`): tested against the mocked API, then measured live after deploy.
- **A future producer declares intent too early:** the per-route origin test catches the existing routes; the `setPublicCache` doc comment states the rule (declare only once the response is known public).

## Questions for David

None open. Q1 answered 2026-11-30: option 2, at most 5 minutes.

## Definition of Done

- The tests above pass in CI; the code-review loop ends on a reviewed head; merged.
- After David's publish and worker-deploy go-aheads, every live verification in step 5 passes and is reported.
- The docs (`cloudflare-configuration.md`, `security-model.md`, worker README) describe the deployed behaviour.
