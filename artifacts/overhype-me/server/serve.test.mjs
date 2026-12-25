// @vitest-environment node
/**
 * The published web server (server/serve.mjs): it must answer as Replit's
 * static service did, so moving the app's files behind our own process
 * (launch Phase 14, increment 3, the feasibility step) changes nothing a
 * visitor sees.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer, get } from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readdirSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHandler, isHashedAsset, IMMUTABLE_CACHE } from "./serve.mjs";

let root;
let server;
let base;

beforeAll(async () => {
  root = mkdtempSync(path.join(tmpdir(), "web-serve-"));
  mkdirSync(path.join(root, "assets"));
  mkdirSync(path.join(root, "fonts"));
  writeFileSync(path.join(root, "index.html"), "<!doctype html><title>app</title>");
  writeFileSync(path.join(root, "assets", "index-abc.js"), "console.log(1)");
  writeFileSync(path.join(root, "assets", "index-WhbB9sA6.js"), "console.log(2)");
  writeFileSync(path.join(root, "assets", "index-Dq_1x-Z9.css"), "body{}");
  writeFileSync(path.join(root, "fonts", "inter.woff2"), "w2");
  writeFileSync(path.join(root, "favicon.svg"), "<svg/>");
  writeFileSync(path.join(root, "unavailable.html"), "<!doctype html><title>unavailable</title>");
  writeFileSync(path.join(root, "unsubscribe.html"), "<!doctype html><title>unsubscribe</title><script>1</script>");
  writeFileSync(path.join(root, "support-access.html"), "<!doctype html><title>support-access</title><script>2</script>");
  writeFileSync(path.join(root, "assets", "big.js"), Buffer.alloc(8 * 1024 * 1024, 97));
  writeFileSync(path.join(path.dirname(root), "outside-secret.txt"), "secret");
  server = createServer(createHandler(root));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise((r) => server.close(r));
  rmSync(root, { recursive: true, force: true });
  rmSync(path.join(path.dirname(root), "outside-secret.txt"), { force: true });
});

describe("the published web server", () => {
  it("answers the home page with index.html, privately cached", async () => {
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("private");
    expect(await res.text()).toContain("<title>app</title>");
  });

  it("answers an in-app address with index.html, so navigation and deep links work", async () => {
    for (const p of ["/facts/12", "/facts/12/overhypes", "/o/some-slug", "/admin/help/rate-limits", "/profile/"]) {
      const res = await fetch(`${base}${p}`);
      expect(res.status, p).toBe(200);
      expect(await res.text(), p).toContain("<title>app</title>");
    }
  });

  it("answers a built file as itself, with its type", async () => {
    const js = await fetch(`${base}/assets/index-abc.js`);
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(await js.text()).toBe("console.log(1)");
    expect((await fetch(`${base}/fonts/inter.woff2`)).headers.get("content-type")).toBe("font/woff2");
    expect((await fetch(`${base}/favicon.svg`)).headers.get("content-type")).toBe("image/svg+xml");
  });

  it("lets the browser keep a content-hashed build file for a year (Issue #596, Phase One)", async () => {
    for (const p of ["/assets/index-WhbB9sA6.js", "/assets/index-Dq_1x-Z9.css"]) {
      const res = await fetch(`${base}${p}`);
      expect(res.status, p).toBe(200);
      expect(res.headers.get("cache-control"), p).toBe(IMMUTABLE_CACHE);
    }
  });

  it("uses the same immutable policy as the API's CACHE.STATIC_IMMUTABLE", () => {
    const api = readFileSync(new URL("../../api-server/src/lib/cacheHeaders.ts", import.meta.url), "utf8");
    expect(api).toContain(`STATIC_IMMUTABLE: "${IMMUTABLE_CACHE}"`);
  });

  it("has no unhashed files that could land under /assets/: the app's public/ folder holds no assets/ folder", () => {
    // Vite copies public/ to the build root unhashed; a public/assets/x-abcdefgh.js
    // would match the hashed-name test and be cached for a year.
    expect(existsSync(new URL("../public/assets", import.meta.url))).toBe(false);
  });

  it("never gives the page, an unhashed file, or a missing file a lifetime, so a new build shows on the next load", async () => {
    for (const p of ["/", "/index.html", "/o/some-slug", "/assets/index-abc.js", "/fonts/inter.woff2", "/favicon.svg", "/unavailable"]) {
      const res = await fetch(`${base}${p}`);
      expect(res.headers.get("cache-control"), p).toBe("private");
    }
    const missing = await fetch(`${base}/assets/index-ZZZZZZZZ.js`);
    expect(missing.status).toBe(404);
    expect(missing.headers.get("cache-control")).toBe("private");
  });

  it("recognises a hashed build file only under /assets/", () => {
    expect(isHashedAsset("/assets/index-WhbB9sA6.js")).toBe(true);
    expect(isHashedAsset("/assets/chunks/vendor-AbCdEf12.mjs")).toBe(true);
    expect(isHashedAsset("/index-WhbB9sA6.js")).toBe(false);
    expect(isHashedAsset("/fonts/inter-WhbB9sA6.woff2")).toBe(false);
    expect(isHashedAsset("/assets/index.js")).toBe(false);
    expect(isHashedAsset("/assets/index-abc.js")).toBe(false);
    expect(isHashedAsset("/assets/")).toBe(false);
  });

  it("answers a missing script or font with 404, not the app's page", async () => {
    expect((await fetch(`${base}/assets/index-gone.js`)).status).toBe(404);
    expect((await fetch(`${base}/fonts/gone.woff2`)).status).toBe(404);
  });

  it("never serves a file outside the built app", async () => {
    for (const p of ["/../outside-secret.txt", "/%2e%2e/outside-secret.txt", "/assets/..%2f..%2foutside-secret.txt"]) {
      const res = await fetch(`${base}${p}`);
      expect(await res.text(), p).not.toContain("secret");
    }
  });

  it("answers HEAD without a body and refuses other methods", async () => {
    const head = await fetch(`${base}/`, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    const post = await fetch(`${base}/`, { method: "POST" });
    expect(post.status).toBe(405);
  });

  // PR #1049's build report: a download cut off part-way left its file open
  // for the life of the process.
  it.runIf(existsSync("/proc/self/fd"))("closes the file when a visitor goes away mid-download", async () => {
    const openFiles = () => readdirSync("/proc/self/fd").length;
    const abortOne = () => new Promise((resolve) => {
      const req = get(`${base}/assets/big.js`, (res) => {
        res.once("data", () => { req.destroy(); resolve(undefined); });
      });
      req.on("error", () => resolve(undefined));
    });
    const before = openFiles();
    for (let i = 0; i < 20; i++) await abortOne();
    await new Promise((r) => setTimeout(r, 300));
    expect(openFiles() - before).toBeLessThan(5);
  });
});


describe("the published web server's Replit-address redirect (launch Phase 14, increment 3)", () => {
  let published;
  let pbase;

  /** A raw request, so the Host header can be set (fetch forbids it). */
  function hit(p, headers = {}) {
    return new Promise((resolve, reject) => {
      const u = new URL(p, pbase);
      get({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, headers }, (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
      }).on("error", reject);
    });
  }

  beforeAll(async () => {
    published = createServer(createHandler(root, { redirectReplitHost: true, canonicalOrigin: "https://overhype.me" }));
    await new Promise((r) => published.listen(0, "127.0.0.1", r));
    pbase = `http://127.0.0.1:${published.address().port}`;
  });
  afterAll(async () => {
    await new Promise((r) => published.close(r));
  });

  it("sends a request on Replit's address to overhype.me, with none of the app's files", async () => {
    for (const p of ["/", "/assets/index-abc.js", "/facts/1?x=1"]) {
      const res = await hit(p, { host: "overhypeme.replit.app" });
      expect(res.status, p).toBe(308);
      expect(res.headers.location, p).toBe(`https://overhype.me${p}`);
      expect(res.body, p).not.toContain("console.log");
    }
  });

  it("serves the app on the canonical host and on any other non-Replit host", async () => {
    for (const host of ["overhype.me", "localhost:26169"]) {
      const res = await hit("/facts/1", { host });
      expect(res.status, host).toBe(200);
      expect(res.body, host).toContain("<title>app</title>");
    }
  });

  it("answers the health check on any address", async () => {
    const res = await hit("/__health", { host: "overhypeme.replit.app" });
    expect(res.status).toBe(200);
    expect(res.body).toBe("ok");
  });

  it("serves the explanation page at /unavailable", async () => {
    const res = await hit("/unavailable", { host: "overhype.me" });
    expect(res.status).toBe(200);
    expect(res.body).toContain("<title>unavailable</title>");
  });

  it("serves the standalone unsubscribe page at /unsubscribe, uncached, with its inline script admitted by hash (launch Phase 12)", async () => {
    const res = await fetch(`${base}/unsubscribe`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<title>unsubscribe</title>");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-security-policy")).toMatch(/script-src 'self' 'sha256-/);
  });

  it("serves the sign-in-as-a-member page at /support-access/allow and /support-access/stop, uncached, with its inline script admitted by hash", async () => {
    for (const p of ["/support-access/allow", "/support-access/stop"]) {
      const res = await fetch(`${base}${p}`);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("<title>support-access</title>");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("content-security-policy")).toMatch(/script-src 'self' 'sha256-/);
    }
  });

  it("does not redirect unless told to, as in development", async () => {
    const dev = createServer(createHandler(root));
    await new Promise((r) => dev.listen(0, "127.0.0.1", r));
    const res = await new Promise((resolve) => get({ hostname: "127.0.0.1", port: dev.address().port, path: "/", headers: { host: "x.replit.app" } }, resolve));
    res.resume();
    await new Promise((r) => dev.close(r));
    expect(res.statusCode).toBe(200);
  });
});
