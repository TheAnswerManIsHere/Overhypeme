/**
 * Security-header regression (C5) for lib/securityHeaders.ts.
 *
 * Asserts the env-aware + route-class-aware policy end-to-end on a bare Express
 * app (modeled on phase5.og.routes.test.ts) with env save/restore around each
 * case (modeled on siteUrl.test.ts). The middleware reads the environment at
 * call time, so each app is built after the env is set.
 *
 * Matrix: production vs Replit-dev-preview × { JSON, OG shell, public image,
 * private object }.
 */
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import express, { type Express } from "express";
import request from "supertest";

import { securityHeaders } from "../lib/securityHeaders.js";

const ENV_KEYS = ["APP_ENVIRONMENT", "NODE_ENV", "REPLIT_DEPLOYMENT", "REPLIT_DEV_DOMAIN"] as const;
let saved: Record<string, string | undefined>;

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("securityHeaders", () => {
beforeEach(() => {
  saved = {};
  for (const k of ENV_KEYS) saved[k] = process.env[k];
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

type Mode = "prod" | "dev" | "prod-via-deployment";

function setEnv(mode: Mode): void {
  delete process.env.APP_ENVIRONMENT;
  delete process.env.NODE_ENV;
  delete process.env.REPLIT_DEPLOYMENT;
  delete process.env.REPLIT_DEV_DOMAIN;
  if (mode === "prod") {
    process.env.APP_ENVIRONMENT = "production";
  } else if (mode === "prod-via-deployment") {
    process.env.REPLIT_DEPLOYMENT = "1";
  } else {
    process.env.NODE_ENV = "development";
    process.env.REPLIT_DEV_DOMAIN = "myrepl.replit.dev";
  }
}

// Note: we deliberately do NOT call app.disable("x-powered-by") here — Express
// sets it by default, so an absent header proves helmet's hidePoweredBy removed it.
function makeApp(mode: Mode): Express {
  setEnv(mode);
  const app = express();
  app.use(...securityHeaders());
  app.get("/api/foo", (_req, res) => { res.json({ ok: true }); });
  app.get("/api/og/o/:slug", (_req, res) => { res.type("html").send("<html></html>"); });
  app.get("/api/overhypes/:slug/image", (_req, res) => { res.type("jpeg").send(Buffer.from("x")); });
  app.get("/api/storage/objects/:k", (_req, res) => { res.json({ ok: true }); });
  return app;
}

describe("securityHeaders — baseline (all responses)", () => {
  it("sets nosniff + referrer-policy and removes x-powered-by", async () => {
    const res = await request(makeApp("prod")).get("/api/foo");
    assert.equal(res.headers["x-content-type-options"], "nosniff");
    assert.equal(res.headers["referrer-policy"], "no-referrer");
    assert.equal(res.headers["x-powered-by"], undefined, "x-powered-by must be removed");
  });

  it("enforces CSP, and sends no report-only copy (launch Phase 15, increment 3d)", async () => {
    for (const mode of ["prod", "dev"] as const) {
      const res = await request(makeApp(mode)).get("/api/foo");
      assert.ok(res.headers["content-security-policy"], `${mode}: expected an enforced CSP`);
      assert.equal(res.headers["content-security-policy-report-only"], undefined, `${mode}: no report-only header`);
    }
  });
});

describe("securityHeaders — production env", () => {
  it("JSON: strict default-src 'none' + frame-ancestors, DENY frame, and no HSTS of its own", async () => {
    const res = await request(makeApp("prod")).get("/api/foo");
    const csp = res.headers["content-security-policy"];
    assert.equal(
      csp,
      "default-src 'none'; base-uri 'none'; form-action 'none'; style-src-attr 'unsafe-inline'; frame-ancestors 'none'; report-uri /api/csp-report/api",
    );
    assert.equal(res.headers["x-frame-options"], "DENY");
    // Replit's front end sends the site's one HSTS header (Phase 15, 3e; Q21 → 1).
    assert.equal(res.headers["strict-transport-security"], undefined, "the app adds no second HSTS header");
  });

  it("REPLIT_DEPLOYMENT=1 alone is treated as production (frame refused, still no HSTS of its own)", async () => {
    const res = await request(makeApp("prod-via-deployment")).get("/api/foo");
    assert.equal(res.headers["strict-transport-security"], undefined, "the app adds no HSTS header in the deployment");
    assert.equal(res.headers["x-frame-options"], "DENY");
  });

  it("OG shell: adds img-src for the card image", async () => {
    const res = await request(makeApp("prod")).get("/api/og/o/abc");
    const csp = res.headers["content-security-policy"];
    assert.match(csp, /img-src 'self' https: data:/);
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /frame-ancestors 'none'/);
  });
});

describe("securityHeaders — Replit dev preview env", () => {
  it("omits HSTS and frame headers so the webview iframe still works", async () => {
    const res = await request(makeApp("dev")).get("/api/foo");
    assert.equal(res.headers["strict-transport-security"], undefined, "no HSTS in dev");
    assert.equal(res.headers["x-frame-options"], undefined, "no X-Frame-Options in dev preview");
    const csp = res.headers["content-security-policy"];
    assert.doesNotMatch(csp, /frame-ancestors/, "no frame-ancestors in dev preview");
    assert.match(csp, /default-src 'none'/);
  });
});

describe("securityHeaders — CORP baseline", () => {
  // CORP is decided by VISIBILITY, not path: the middleware sets only helmet's
  // safe `same-origin` default; the `cross-origin` relaxation for genuinely
  // public responses is applied by setPublicCors() in the routes (covered in
  // cacheHeaders.test.ts). This prevents a path like /api/overhypes/:slug/image —
  // which also matches the owner-gated /api/overhypes/ai-user/image and private
  // Overhypes — from wrongly marking owner-only bytes cross-origin embeddable.
  it("leaves same-origin on every path (incl. image-shaped paths)", async () => {
    for (const path of [
      "/api/foo",
      "/api/og/o/abc",
      "/api/overhypes/abc/image",       // could be a PRIVATE Overhype — must not be pre-marked cross-origin
      "/api/storage/objects/secret",
    ]) {
      const res = await request(makeApp("prod")).get(path);
      assert.equal(res.headers["cross-origin-resource-policy"], "same-origin", `expected same-origin baseline for ${path}`);
    }
  });
});

describe("securityHeaders — CSP reporting (launch Phase 15, increment 3b)", () => {
  it("every route class's policy reports to the collector by report-uri alone, in every environment", async () => {
    for (const mode of ["prod", "dev"] as const) {
      for (const path of ["/api/foo", "/api/og/o/abc"]) {
        const res = await request(makeApp(mode)).get(path);
        const csp = res.headers["content-security-policy"] ?? "";
        assert.match(csp, /(^|; )report-uri \/api\/csp-report\/api(;|$)/, `${mode} ${path}`);
        // report-to would make Chromium ignore report-uri (lib/securityHeaders.ts).
        assert.doesNotMatch(csp, /report-to/, `${mode} ${path}`);
      }
    }
  });

  it("JSON and OG stay script-free", async () => {
    for (const path of ["/api/foo", "/api/og/o/abc"]) {
      const csp = (await request(makeApp("prod")).get(path)).headers["content-security-policy"] ?? "";
      assert.doesNotMatch(csp, /script-src/, path);
      assert.match(csp, /default-src 'none'/, path);
    }
  });
});
});
