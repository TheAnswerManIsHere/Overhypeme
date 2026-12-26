// @vitest-environment node
/**
 * One build runs on every site (docs/plans/PLAN_AWS_HOSTING.md): the web
 * server writes the site's own settings into the page as it serves it, and as
 * the image's `web` role refuses to start without what it needs.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHandler, inlineScriptHashes, SERVED_SETTINGS, servedSettings } from "./serve.mjs";

const HERE = import.meta.dirname;
const SOURCE = readFileSync(path.join(HERE, "../index.html"), "utf8");
const TRICKY = "</script><script>alert(1)</script>$&";
let root;
let server;
let base;

beforeAll(async () => {
  root = mkdtempSync(path.join(tmpdir(), "web-settings-"));
  // The app's own page, so a change to its settings script that the server would not find fails here.
  writeFileSync(path.join(root, "index.html"), SOURCE);
  writeFileSync(path.join(root, "unavailable.html"), "<!doctype html><title>unavailable</title>");
  const settings = servedSettings({ APP_ENVIRONMENT: "staging", VITE_TURNSTILE_SITE_KEY: "site-key", VITE_SENTRY_DSN: TRICKY, VITE_GA_MEASUREMENT_ID: " ", OPENAI_API_KEY: "a-secret-value" });
  server = createServer(createHandler(root, { settings }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  rmSync(root, { recursive: true, force: true });
});

const settingsIn = (html) => {
  const window = {};
  new Function("window", /<script id="app-settings">([\s\S]*?)<\/script>/.exec(html)[1])(window);
  return window.__APP_SETTINGS__;
};

describe("the settings a page is served with", () => {
  it("are the site's name and the public identifiers it has, and nothing else the server holds", async () => {
    const html = await (await fetch(`${base}/facts/1`)).text();
    expect(settingsIn(html)).toEqual({ APP_ENVIRONMENT: "staging", VITE_TURNSTILE_SITE_KEY: "site-key", VITE_SENTRY_DSN: TRICKY });
    expect(html).not.toContain("a-secret-value");
  });

  it("cannot end their script, and the policy admits the page as it was sent", async () => {
    const res = await fetch(base);
    const html = await res.text();
    expect(html.match(/<script/g).length).toBe(SOURCE.match(/<script/g).length);
    expect(Number(res.headers.get("content-length"))).toBe(Buffer.byteLength(html));
    const policy = res.headers.get("content-security-policy");
    for (const hash of inlineScriptHashes(html)) expect(policy).toContain(hash);
  });

  it("are written before any script that reads them", () => {
    expect(SOURCE.indexOf('id="app-settings"')).toBeGreaterThan(0);
    expect(SOURCE.indexOf('id="app-settings"')).toBeLessThan(SOURCE.indexOf('id="history-patch"'));
  });

  it("are named the same on the server as in the app", () => {
    const app = readFileSync(path.join(HERE, "../src/lib/appSettings.ts"), "utf8");
    expect([...app.matchAll(/\| "(VITE_[A-Z_]+)"/g)].map((m) => m[1]).sort()).toEqual([...SERVED_SETTINGS].sort());
  });
});

describe("starting the web server", () => {
  /** What it said as it refused, or "" when it was still serving a moment later. */
  const start = (args, env) => {
    const run = spawnSync(process.execPath, [path.join(HERE, "serve.mjs"), ...args], { env: { PATH: process.env.PATH, WEB_PUBLIC_DIR: root, ...env }, encoding: "utf8", timeout: 1500 });
    return run.error?.code === "ETIMEDOUT" ? "" : run.stderr;
  };
  const PREVIEW = { APP_ENVIRONMENT: "preview", PORT: "0", SITE_BASE_URL: "http://localhost" };

  it("as a role, refuses without a setting it needs, naming it", () => {
    expect(start(["web"], { ...PREVIEW, SITE_BASE_URL: "" })).toMatch(/cannot start without: SITE_BASE_URL/);
    expect(start(["web"], { PORT: "0" })).toMatch(/cannot start without: APP_ENVIRONMENT/);
    expect(start(["web"], { ...PREVIEW, APP_ENVIRONMENT: "staging" })).toMatch(/cannot start without: VITE_TURNSTILE_SITE_KEY/);
    expect(start(["web"], PREVIEW)).toBe("");
  });

  it("refuses a name it does not know, and a production build that was given none", () => {
    expect(start([], { APP_ENVIRONMENT: "prod" })).toMatch(/APP_ENVIRONMENT/);
    expect(start([], { NODE_ENV: "production" })).toMatch(/APP_ENVIRONMENT is not set/);
  });

  it("starts as Replit runs it, with nothing named", () => {
    expect(start([], { REPLIT_DEPLOYMENT: "1", NODE_ENV: "production", PORT: "0" })).toBe("");
  });
});
