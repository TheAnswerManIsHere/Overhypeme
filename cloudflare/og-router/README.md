# overhype-og-router

Cloudflare Worker on overhype.me (routes in `wrangler.toml`). It routes social
crawlers on `/o/*`, `/i/*`, `/facts/*` and `/@*` (creator pages) to the api-server's OG shell and passes people
through to the SPA. It also serves Overhype images, AI Images' pictures and OG shells
without Google's `GAESA` cookie, from a five-minute edge cache when the origin
declares them public (`src/edgeCache.ts`, Issue #596 Phase Two). Plus the daily
maintenance call (below).

## The edge cache

- **The origin decides what is public**, in `X-Origin-Cache-Control`, which
  `setPublicCache` sets and `setNoStore` removes
  (`artifacts/api-server/src/lib/cacheHeaders.ts`). Google's front end rewrites
  every `Cache-Control: public` to `private`, so the Worker never reads
  Cache-Control for this. No header, or not public, means nothing is stored
  (fail-closed).
- **Only a fresh 200 GET is stored**, fetched with Cloudflare's fetch cache
  bypassed (`cache: "no-store"`) and without the client's conditional
  headers. A HEAD can be answered from a GET's entry but never fills one.
- **Five minutes at most** (`EDGE_TTL_SECONDS`; David, Q1, 2026-11-30): a
  picture made private, deleted or taken down may show from an edge copy for
  up to that long. The stored and returned `Cache-Control` is capped to it.
- **Keys:** the request URL, with `rv` (`OVERHYPE_IMAGE_EDGE_CACHE_VERSION`,
  `src/edgePaths.ts`) on Overhype images. A crawler's shell is keyed by its
  `/api/og/...` URL, and the permalink response carries `Vary: User-Agent`.
- **A fact card naming its recipient** (`/facts/:id?displayName=…&pronouns=…`,
  launch Phase 6) never touches the cache, read or write: its shell is fetched
  with those two parameters and no other, so a stray query makes no new key,
  and only the nameless card is stored (`src/route.ts`, `namesRecipient`).
- **A fact card's picture** is served at `/api/og/facts/<id>/image` (launch
  Phase 17, increment 7), not at the fact page's example address, so it comes
  through this path: Google's cookie stripped, kept at the edge for its five
  minutes like any public answer here, and no new route needed. A picture
  answered with a cookie is one a link preview may refuse.
- **A creator card** (`/@handle`, launch Phase 6 increment 5) is fetched from
  `/api/og/creators/<handle lowercased>`; the origin answers it no-store, so
  it is never kept at the edge and a suspended account's card goes with its page.
- **`/api/overhypes/ai-user/image`** (a member's own reference picture) never
  enters this path.
- **Diagnostics:** every response from this path carries `X-Edge-Cache: HIT |
  MISS-STORED | MISS-UNCACHEABLE | BYPASS`, and each logs one line (Worker Logs).

## Deploy

**Publish the app FIRST, confirm it, then deploy this Worker.** An origin
without the Phase Two fixes could mark an owner's own private share card as
public, and the Worker would store it for up to five minutes.

```bash
# 1. Confirm the published origin declares intent correctly. A throwaway query
#    param makes each request a fresh key, so it reaches the origin.
curl -sI "https://overhype.me/api/overhypes/<a public slug>/image?verify=$(date +%s)" | grep -i x-origin-cache-control
#    → present, starting "public".
#    A private Overhype's card fetched as its signed-in owner must carry no
#    x-origin-cache-control (the release check runs this with a test account).

# 2. Deploy this Worker, from the commit that was published. Until the move to
#    AWS is finished a session does it with its own Cloudflare key (David,
#    2026-12-26, Q9), once that commit has the *tested* verdict:
pnpm --filter @workspace/og-router exec wrangler deploy
```

On AWS the Worker goes out with the app, through the **Release** workflow and one
approval ([*The release gate*](../../docs/engineering/deploy-and-rollback.md#the-release-gate)).

The `account_id` and `zone_id` are wired in `wrangler.toml`. After a deploy,
`node scripts/check-cloudflare.mjs` confirms the live routes match the record.

## How crawlers reach the OG HTML

```
Twitterbot →  GET overhype.me/o/abc
              │
              ▼
  Cloudflare Worker (this)
              │  isbot(ua) === true
              ▼
  fetch(overhype.me/api/og/o/abc) → api-server returns OG shell
```

Humans:

```
Chrome →  GET overhype.me/o/abc
          │
          ▼
  Cloudflare Worker (this)
          │  isbot(ua) === false
          ▼
  fetch(passthrough) → static SPA `index.html` → client-side route
```

## Local test

```bash
pnpm --filter @workspace/og-router run dev
# in another shell:
curl -A "Twitterbot/1.0" http://localhost:8787/o/somesample
curl -A "Mozilla/5.0 (Macintosh)" http://localhost:8787/o/somesample
```

## The daily maintenance call

The Worker's `scheduled` handler (`src/maintenance.ts`) POSTs
`https://overhypeme.replit.app/api/jobs/maintenance` (Replit's own address,
so Cloudflare's country rule and its ~100-second origin wait do not apply)
once a day at 09:23 UTC with the
app's `CRON_SECRET` in `x-cron-secret`. The app scales to zero when idle and
its cleanup timers live inside that process, so this call is what runs the
retention jobs on a quiet day (launch Phase 14, plan S-i).

- **The secret** is a Worker secret named `CRON_SECRET`, equal to the app's.
  Set it in the dashboard before deploying; `[secrets] required` makes
  `wrangler deploy` refuse without it, and a deploy never removes it.
- **A failed day is a failed invocation**: the handler throws on a redirect,
  a refused secret, a run with any failed job, or an answer it does not
  recognise, and retries once only on a cold start (502/503/504 or no
  connection). Read it under the Worker's Logs and Cron Events.
- **Tests**: `pnpm --filter @workspace/og-router test` (run in CI's Build job).
