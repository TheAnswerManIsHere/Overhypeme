// The worker's routing (src/route.ts), driven with a stubbed origin and an
// in-memory Cache: each permalink family reaches its own shell, a person
// passes through, and a fact card naming its recipient is never stored or
// served from the cache (launch Phase 6, increment 2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { route, type RouteDeps } from "../src/route.ts";
import { INTENT_HEADER, EDGE_STATE_HEADER, type OriginInit } from "../src/edgeCache.ts";

const BOT = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)";
const PERSON = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

/** An origin that echoes the URL it was asked for, public unless the URL names a recipient (as the API does). */
function harness() {
  const store = new Map<string, Response>();
  const calls: string[] = [];
  const passed: string[] = [];
  const pending: Promise<unknown>[] = [];
  const deps: RouteDeps = {
    fetch: async (url: string, _init: OriginInit) => {
      calls.push(url);
      const named = new URL(url).searchParams.has("displayName");
      return new Response(`<title>${url}</title>`, {
        status: 200,
        headers: { "Content-Type": "text/html", ...(named ? {} : { [INTENT_HEADER]: "public, max-age=300" }) },
      });
    },
    passThrough: async (r) => { passed.push(r.url); return new Response("spa"); },
    cache: {
      async match(req: RequestInfo | URL) {
        const hit = store.get(req instanceof Request ? req.url : String(req));
        return hit ? hit.clone() : undefined;
      },
      async put(req: RequestInfo | URL, res: Response) { store.set(req instanceof Request ? req.url : String(req), res.clone()); },
    } as unknown as Cache,
    waitUntil: (p) => { pending.push(p); },
  };
  return { deps, store, calls, passed, settle: () => Promise.all(pending) };
}

const req = (path: string, ua = BOT) => new Request(`https://overhype.me${path}`, { headers: { "user-agent": ua } });

test("each permalink family sends a crawler to its own shell, and a person to the site", async () => {
  const h = harness();
  for (const [path, shell] of [
    ["/o/abc", "https://overhype.me/api/og/o/abc"],
    ["/i/xyz", "https://overhype.me/api/og/i/xyz"],
    ["/facts/7", "https://overhype.me/api/og/facts/7"],
    ["/@Chuck.Norris", "https://overhype.me/api/og/creators/chuck.norris"],
  ] as const) {
    const res = await route(req(path), h.deps);
    assert.equal(await res.text(), `<title>${shell}</title>`, path);
    assert.match(res.headers.get("Vary") ?? "", /User-Agent/);
    await route(req(path, PERSON), h.deps);
  }
  assert.deepEqual(h.passed, ["https://overhype.me/o/abc", "https://overhype.me/i/xyz", "https://overhype.me/facts/7", "https://overhype.me/@Chuck.Norris"]);
});

test("with the nameless fact card cached, two recipients each get their own card, and neither is stored", async () => {
  const h = harness();
  await route(req("/facts/7"), h.deps);
  await h.settle();
  assert.deepEqual([...h.store.keys()], ["https://overhype.me/api/og/facts/7"]);

  const raena = await route(req("/facts/7?displayName=Raena&pronouns=she%2Fher"), h.deps);
  const sam = await route(req("/facts/7?displayName=Sam"), h.deps);
  await h.settle();
  assert.match(await raena.text(), /displayName=Raena&pronouns=she%2Fher/);
  assert.match(await sam.text(), /displayName=Sam</);
  assert.equal(raena.headers.get(EDGE_STATE_HEADER), "BYPASS");
  assert.equal(sam.headers.get(EDGE_STATE_HEADER), "BYPASS");
  assert.deepEqual([...h.store.keys()], ["https://overhype.me/api/og/facts/7"]);

  // The nameless card is still a hit.
  const again = await route(req("/facts/7"), h.deps);
  assert.equal(again.headers.get(EDGE_STATE_HEADER), "HIT");
});

test("a named shell asked for directly bypasses the cache too", async () => {
  const h = harness();
  const res = await route(req("/api/og/facts/7?displayName=Sam", PERSON), h.deps);
  await h.settle();
  assert.equal(res.headers.get(EDGE_STATE_HEADER), "BYPASS");
  assert.equal(h.store.size, 0);
});

test("anything but GET or HEAD passes straight through", async () => {
  const h = harness();
  await route(new Request("https://overhype.me/facts/7", { method: "POST", headers: { "user-agent": BOT } }), h.deps);
  assert.deepEqual(h.passed, ["https://overhype.me/facts/7"]);
  assert.equal(h.calls.length, 0);
});

test("a fact card's picture is served through the edge path, for a crawler and a person alike, its cookie stripped and its public answer stored (launch Phase 17, increment 7)", async () => {
  const h = harness();
  const origin = h.deps.fetch;
  h.deps.fetch = async (url, init) => {
    const res = await origin(url, init);
    res.headers.set("Set-Cookie", "GAESA=x; path=/");
    return res;
  };
  for (const ua of [BOT, PERSON]) {
    const res = await route(req("/api/og/facts/7/image", ua), h.deps);
    assert.equal(res.headers.get("Set-Cookie"), null, ua);
  }
  await h.settle();
  assert.deepEqual(h.passed, [], "nothing passes straight through to the origin");
  assert.deepEqual(h.calls, ["https://overhype.me/api/og/facts/7/image"], "the second request is answered from the cache");
  assert.ok(h.store.has("https://overhype.me/api/og/facts/7/image"));
});
