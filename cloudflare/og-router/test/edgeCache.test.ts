// The worker's edge cache (src/edgeCache.ts, src/edgePaths.ts; Issue #596,
// Phase Two), with a stubbed origin and an in-memory Cache.
// Run by `pnpm --filter @workspace/og-router test` (node --test, type stripping).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  servePublicCached, storableIntent, cappedCacheControl, addVary,
  EDGE_TTL_SECONDS, INTENT_HEADER, EDGE_STATE_HEADER, type EdgeDeps, type OriginInit,
} from "../src/edgeCache.ts";
import { EDGE_PATH_RE, edgeUrl, OVERHYPE_IMAGE_EDGE_CACHE_VERSION } from "../src/edgePaths.ts";

const PUBLIC = "public, max-age=3600, s-maxage=86400";

/** An origin that answers from a queue and records every call. */
function originOf(...answers: Array<() => Response>) {
  const calls: Array<{ url: string; init: OriginInit }> = [];
  const fetch = async (url: string, init: OriginInit) => {
    calls.push({ url, init });
    const a = answers.shift();
    if (!a) throw new Error("origin called more than expected");
    return a();
  };
  return { calls, fetch };
}

/** An in-memory Cache keyed by URL, refusing non-GET keys as the Cache API does. */
function memoryCache() {
  const store = new Map<string, Response>();
  const puts: string[] = [];
  return {
    store, puts,
    async match(req: RequestInfo | URL) {
      const r = req instanceof Request ? req : new Request(String(req));
      const hit = store.get(r.url);
      return hit ? hit.clone() : undefined;
    },
    async put(req: RequestInfo | URL, res: Response) {
      const r = req instanceof Request ? req : new Request(String(req));
      if (r.method !== "GET") throw new TypeError("Cache API keys must be GET");
      puts.push(r.url);
      store.set(r.url, res.clone());
    },
  };
}

function deps(origin: ReturnType<typeof originOf>, cache = memoryCache()) {
  const pending: Promise<unknown>[] = [];
  const d: EdgeDeps = { fetch: origin.fetch, cache: cache as unknown as Cache, waitUntil: (p) => { pending.push(p); } };
  return { d, cache, settle: () => Promise.all(pending) };
}

const answer = (status: number, headers: Record<string, string>, body = "bytes") => () =>
  new Response(status === 304 ? null : body, { status, headers: { "Set-Cookie": "GAESA=x; path=/", "Cache-Control": "private, max-age=3600", ...headers } });

const URL_IMG = "https://overhype.me/api/overhypes/abc/image?rv=4";
const get = (url = URL_IMG, headers: Record<string, string> = {}) => new Request(url, { headers });

test("a public 200 is stored, and the next identical GET is served without reaching the origin", async () => {
  const origin = originOf(answer(200, { [INTENT_HEADER]: PUBLIC }));
  const { d, cache, settle } = deps(origin);
  const first = await servePublicCached(get(), URL_IMG, d);
  await settle();
  assert.equal(first.headers.get(EDGE_STATE_HEADER), "MISS-STORED");
  assert.equal(first.headers.get("Set-Cookie"), null, "the platform cookie is stripped");
  assert.equal(await first.text(), "bytes");
  assert.deepEqual(cache.puts, [URL_IMG]);
  const second = await servePublicCached(get(), URL_IMG, d);
  assert.equal(second.headers.get(EDGE_STATE_HEADER), "HIT");
  assert.equal(await second.text(), "bytes");
  assert.equal(origin.calls.length, 1, "the hit never reached the origin");
});

test("nothing is stored without public intent: absent, private, no-store, or a non-200", async () => {
  for (const [label, status, headers] of [
    ["no intent header (fail closed)", 200, {}],
    ["private intent", 200, { [INTENT_HEADER]: "private, max-age=3600" }],
    ["no-store intent", 200, { [INTENT_HEADER]: "no-store" }],
    ["public with no-store", 200, { [INTENT_HEADER]: "public, no-store" }],
    ["a 404 that declares public", 404, { [INTENT_HEADER]: PUBLIC }],
    ["a 410 that declares public", 410, { [INTENT_HEADER]: PUBLIC }],
    ["a 304", 304, { [INTENT_HEADER]: PUBLIC }],
  ] as const) {
    const origin = originOf(answer(status, headers));
    const { d, cache, settle } = deps(origin);
    const res = await servePublicCached(get(), URL_IMG, d);
    await settle();
    assert.equal(res.headers.get(EDGE_STATE_HEADER), "MISS-UNCACHEABLE", label);
    assert.equal(res.status, status, label);
    assert.equal(res.headers.get("Set-Cookie"), null, label);
    assert.deepEqual(cache.puts, [], label);
  }
});

test("a refill asks the origin afresh: Cloudflare's fetch cache bypassed, conditional headers dropped, credentials kept", async () => {
  const origin = originOf(answer(200, { [INTENT_HEADER]: PUBLIC }));
  const { d } = deps(origin);
  await servePublicCached(get(URL_IMG, { "If-None-Match": '"x"', "If-Modified-Since": "Mon, 01 Jan 2026 00:00:00 GMT", Cookie: "session=1" }), URL_IMG, d);
  const init = origin.calls[0].init;
  assert.equal(init.cache, "no-store");
  const h = new Headers(init.headers);
  assert.equal(h.get("if-none-match"), null);
  assert.equal(h.get("if-modified-since"), null);
  assert.equal(h.get("cookie"), "session=1", "the origin still sees who is asking");
});

test("a HEAD never fills the cache, but is answered from a GET's entry with no body", async () => {
  const origin = originOf(answer(200, { [INTENT_HEADER]: PUBLIC }, ""), answer(200, { [INTENT_HEADER]: PUBLIC }));
  const { d, cache, settle } = deps(origin);
  const head = await servePublicCached(new Request(URL_IMG, { method: "HEAD" }), URL_IMG, d);
  await settle();
  assert.equal(origin.calls[0].init.method, "HEAD");
  assert.equal(head.headers.get(EDGE_STATE_HEADER), "MISS-UNCACHEABLE");
  assert.deepEqual(cache.puts, []);
  await servePublicCached(get(), URL_IMG, d);
  await settle();
  const headHit = await servePublicCached(new Request(URL_IMG, { method: "HEAD" }), URL_IMG, d);
  assert.equal(headHit.headers.get(EDGE_STATE_HEADER), "HIT");
  assert.equal(headHit.body, null);
});

test("what is stored, and what the client gets, is kept by no shared cache past five minutes", async () => {
  const origin = originOf(answer(200, { [INTENT_HEADER]: PUBLIC }));
  const { d, cache, settle } = deps(origin);
  const res = await servePublicCached(get(), URL_IMG, d);
  await settle();
  const expected = `public, max-age=${EDGE_TTL_SECONDS}, s-maxage=${EDGE_TTL_SECONDS}`;
  assert.equal(res.headers.get("Cache-Control"), expected);
  assert.equal(cache.store.get(URL_IMG)!.headers.get("Cache-Control"), expected);
  assert.equal(cache.store.get(URL_IMG)!.headers.get(EDGE_STATE_HEADER), null, "the diagnostic is not stored");
  assert.equal(EDGE_TTL_SECONDS, 300, "David, Q1: five minutes at most");
});

test("the capped policy never lengthens a shorter browser lifetime", () => {
  assert.equal(cappedCacheControl("public, max-age=60, s-maxage=86400"), "public, max-age=60, s-maxage=300");
  assert.equal(cappedCacheControl("public, s-maxage=86400"), "public, max-age=300, s-maxage=300");
  assert.equal(cappedCacheControl("public, max-age=31536000, immutable"), "public, max-age=300, s-maxage=300");
});

test("storableIntent reads only the intent header, never Cache-Control", () => {
  const r = (status: number, h: Record<string, string>) => new Response("x", { status, headers: h });
  assert.equal(storableIntent(r(200, { "Cache-Control": "public, max-age=60" })), null, "public Cache-Control alone is not intent");
  assert.equal(storableIntent(r(200, { [INTENT_HEADER]: "Public, max-age=60" })), "Public, max-age=60");
  assert.equal(storableIntent(r(200, { [INTENT_HEADER]: "max-age=60" })), null);
});

test("the edge path covers Overhype pictures, AI Images and OG shells, never the owner-only reference image", () => {
  for (const p of ["/api/overhypes/abc/image", "/api/ai-images/abc/image", "/api/og/o/abc", "/api/og/i/abc", "/api/og"]) assert.ok(EDGE_PATH_RE.test(p), p);
  for (const p of ["/api/overhypes/ai-user/image", "/api/overhypes/abc", "/api/ai-images/abc", "/api/overhypes/abc/image/x", "/o/abc", "/api/facts"]) assert.ok(!EDGE_PATH_RE.test(p), p);
});

test("an Overhype image's origin URL and key carry rv; other paths and their query strings are kept as they are", () => {
  assert.equal(edgeUrl(new URL("https://overhype.me/api/overhypes/abc/image")), `https://overhype.me/api/overhypes/abc/image?rv=${OVERHYPE_IMAGE_EDGE_CACHE_VERSION}`);
  assert.equal(edgeUrl(new URL("https://overhype.me/api/og/o/abc?noredirect=1")), "https://overhype.me/api/og/o/abc?noredirect=1");
  assert.notEqual(edgeUrl(new URL("https://overhype.me/api/og/o/abc?noredirect=1")), edgeUrl(new URL("https://overhype.me/api/og/o/abc")));
});

test("addVary adds User-Agent once and keeps what is there", () => {
  const v = (h?: string) => addVary(new Response("x", { headers: h ? { Vary: h } : {} }), "User-Agent").headers.get("Vary");
  assert.equal(v(), "User-Agent");
  assert.equal(v("Origin"), "Origin, User-Agent");
  assert.equal(v("user-agent"), "user-agent");
});

test("the origin's no-index signal reaches a crawler at the edge, on the stored copy and every hit after it (friend-photo protections, intent 7)", async () => {
  const NOINDEX = "noindex, noimageindex";
  const url = "https://overhype.me/api/ai-images/abc/image";
  const origin = originOf(answer(200, { [INTENT_HEADER]: PUBLIC, "X-Robots-Tag": NOINDEX }));
  const { d, settle } = deps(origin);
  const first = await servePublicCached(get(url), url, d);
  await settle();
  assert.equal(first.headers.get("X-Robots-Tag"), NOINDEX, "the miss");
  const hit = await servePublicCached(get(url), url, d);
  assert.equal(hit.headers.get(EDGE_STATE_HEADER), "HIT");
  assert.equal(hit.headers.get("X-Robots-Tag"), NOINDEX, "the cached copy keeps it");
});
