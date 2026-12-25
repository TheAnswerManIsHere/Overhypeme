# Cloudflare rate-limit rules — the edge limit on the render endpoints

The edge's rate limit on the two render endpoints, and how to recreate it. The
rest of the Cloudflare configuration, and the evidence for this rule, is
[`cloudflare-configuration.md`](cloudflare-configuration.md). Cloudflare's
dashboard is the source of truth; `scripts/check-cloudflare.mjs` compares it
with these values.

**History.** This file used to specify two hourly rules, `RL-PREVIEW` (30 per
hour) and `RL-DOWNLOAD` (10 per hour), with a custom JSON 429 body. **They were
never created**: on 2026-11-26 the zone's `http_ratelimit` phase had no rules
(launch Phase 15, increment 1; Issue #1306). The zone is on Cloudflare's
**Free plan**, which cannot hold them: one rule, path-only expressions, a
10-second counting period and a 10-second block, with no custom response.

## The rule — `RL-RENDER burst`

Created 2026-11-26 through the API (rule `d322a6ccefd341eca0f048444fafe352`).

| Field | Value |
| --- | --- |
| Phase | `http_ratelimit` (WAF → Rate limiting rules) |
| Expression | `(lower(http.request.uri.path) in {"/api/render-preview" "/api/render-preview/" "/api/render-download" "/api/render-download/"})` |
| Counting | IP (Cloudflare adds the data centre: `ip.src`, `cf.colo.id`) |
| Threshold | 10 requests per 10 seconds |
| Action | Block for 10 seconds |
| Response | Cloudflare's default 429, `retry-after: 10`; body `error code: 1015` (or its HTML error-1015 page, depending on the client) |

**Why these numbers.** Each render burns seconds of `node-canvas` time, so no
person makes ten in ten seconds; the rule refuses a script hammering the
endpoint without touching a real session. Both endpoints are signed-in only
(`artifacts/api-server/src/routes/render.ts`), so the edge limit is a backstop,
not the main control. **Next:** a per-account limit in the app (Issue #1306).

**Recreate it** with `PUT /zones/{zone_id}/rulesets/phases/http_ratelimit/entrypoint`
and the body
`{"rules":[{"description":"RL-RENDER burst","expression":"(lower(http.request.uri.path) in {\"/api/render-preview\" \"/api/render-preview/\" \"/api/render-download\" \"/api/render-download/\"})","action":"block","ratelimit":{"characteristics":["ip.src","cf.colo.id"],"period":10,"requests_per_period":10,"mitigation_timeout":10},"enabled":true}]}`.

**Why every spelling.** The API's router is case-insensitive and ignores a
trailing slash, so each spelling in the expression reaches the same handler;
lower-casing the path covers the mixed-case ones. The Free plan accepts
`lower()` here (measured 2026-11-26).

**Verify it** with `node scripts/check-cloudflare.mjs --burst`. It sends GETs
to `/api/render-download` every 250 ms until Cloudflare refuses, then one
request per spelling inside the 10-second block, each of which must be refused.
GET, because the rule matches the path whatever the method and a GET reaches no
render handler, so production records nothing (a rejected POST is written to the
render abuse log). Paced, because Cloudflare's counter catches up within a few
seconds: a parallel burst finished in under two seconds is never refused.

## Storage divergence note

The project principle says "Cloudflare R2" but the current artifact persists
Overhype images in **Google Cloud Storage** via the Replit sidecar (see
`artifacts/api-server/src/lib/objectStorage.ts`). Cloudflare here refers only
to the CDN / WAF / DNS layer in front of the origin — the rate-limit rule is
unaffected. Consolidating the storage layer to R2 is a separate workstream.

## Application-layer divergence note

The edge rule covers the two render endpoints. The authenticated save
endpoint `POST /api/overhypes` is rate-limited at the application layer instead:
a rolling 24 h cap counted against the `overhypes` table (see
`overhypes.free_tier_daily_save_cap` / `overhypes.legendary_tier_daily_save_cap` in
`admin_config`). Edge limits cannot read the user's tier and would also fail
to respect soft-deleted rows.

## IP source — `CF-Connecting-IP`, only from Cloudflare

Cloudflare's rate limiting counts by the connecting IP automatically, and the
application's own per-address limits and hashed audit rows read the visitor's
address through one function, `ipFromRequest()` (`lib/transientRenderLog.ts`,
delegating to `lib/clientAddress.ts`). **The header is believed only when the
request came through a Cloudflare address** (Issue #1715): the API also answers
on Replit's own address with no Cloudflare in front (`cloudflare-configuration.md`,
*The origin's exposure*), where a caller writes the header themselves.

- **The connecting peer** is read off `X-Forwarded-For` from the right. Google's
  load balancer, which the deployment sits behind, appends the connecting
  address and then its own forwarding-rule address, and hops behind it append
  theirs (Google's *X-Forwarded-For header* documentation). The walk steps over
  internal entries (private, loopback, link-local, CGNAT, unique-local IPv6),
  Google's front-end proxy ranges, and the forwarding-rule addresses — an exact,
  dated list in `clientAddress.ts` (`34.111.179.208` for `overhype.me`'s origin,
  `34.117.33.233` for `overhypeme.replit.app`), never a range, since a caller on
  Google Cloud has a Google address too. The first entry left is the peer. A
  caller can only add entries to the left of it, so those are never read.
- **Peer in Cloudflare's published ranges** (the list in `clientAddress.ts`,
  read from `api.cloudflare.com/client/v4/ips` with its date): the header is
  the address. Otherwise the peer is. A direct local request (no forwarding
  header, loopback socket: tests, a local server) also believes the header.
- **If Replit moves a forwarding-rule address**, every visitor through it reads
  as that one address (one shared count) until the list is updated.
- **When the header is ignored**, a throttled warning is logged with each
  forwarding entry's class and no address: `[clientAddress] CF-Connecting-IP
  ignored`, `chain: [...]` of `internal`, `google-front-end`,
  `forwarding-rule`, `cloudflare`, `public`. A caller going around Cloudflare
  reads `…, public, forwarding-rule, …`; ordinary traffic through `overhype.me`
  logging it (`…, cloudflare, public, …`) means a forwarding-rule address or
  Cloudflare's ranges changed: update the list.
- **What it does not close:** a request through another Cloudflare customer's
  Worker reaches the origin from a Cloudflare address, but Cloudflare sets that
  subrequest's `CF-Connecting-IP` itself, so it cannot be varied per request.
  Sealing the origin (the deferred secret header, S-e) is Phase 20's.

