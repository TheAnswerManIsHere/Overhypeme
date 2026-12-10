/**
 * Per-address limits count each visitor, not the proxy in front of them
 * (Issue #1742).
 *
 * In production every request reaches the app through Cloudflare and then
 * Google's load balancer, so `X-Forwarded-For` ends in the platform's own
 * hops and `CF-Connecting-IP` carries the visitor. With `trust proxy` set to 1,
 * Express's `req.ip` is the right-most forwarded entry: a platform hop, the
 * same for every visitor. A limit keyed on it is one count shared by everyone,
 * so one busy visitor refuses all the others. `ipFromRequest()` reads the
 * visitor (Issue #1715) and is the one reader a per-address limit may use.
 *
 *   - two visitors behind the same proxy chain get a count each, on the
 *     DB-backed middleware limiter and on the share-copy limiter;
 *   - one visitor still fills their own count;
 *   - no non-test source file in the API server reads `req.ip`, so a new
 *     limit cannot reintroduce the shared count.
 */
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import express, { type Express } from "express";
import request from "supertest";

import { createRateLimiter } from "../lib/rateLimit.js";
import shareCopyRouter, { __resetShareCopyRateLimitForTests } from "../routes/shareCopy.js";

/**
 * The production shape: Cloudflare's address connected to Google's load
 * balancer, which appended its forwarding-rule address, and a front-end hop
 * appended its own. Identical for every visitor; only `CF-Connecting-IP`
 * differs.
 */
const PLATFORM_CHAIN = "173.245.48.5, 34.111.179.208, 35.191.4.4";

function asVisitor(r: request.Test, visitor: string): request.Test {
  return r.set("X-Forwarded-For", PLATFORM_CHAIN).set("CF-Connecting-IP", visitor);
}

/** An app configured as production is: one trusted proxy hop. */
function productionShapedApp(mount: (app: Express) => void): Express {
  const app = express();
  app.set("trust proxy", 1);
  mount(app);
  return app;
}

describe("per-address limits count each visitor behind the shared proxy (#1742)", () => {
  it("the DB-backed middleware limiter gives two visitors a count each", async () => {
    // A route name of its own, so no other test's counts reach this one.
    const limiter = createRateLimiter(`t1742-${randomUUID()}`, 2, 60_000);
    const app = productionShapedApp((a) => a.get("/x", limiter, (_req, res) => { res.status(200).end(); }));

    for (let i = 0; i < 2; i++) assert.equal((await asVisitor(request(app).get("/x"), "198.51.100.1")).status, 200);
    assert.equal((await asVisitor(request(app).get("/x"), "198.51.100.1")).status, 429, "one visitor still fills their own count");
    assert.equal((await asVisitor(request(app).get("/x"), "198.51.100.2")).status, 200, "a second visitor is not refused by the first one's count");
  });

  describe("share copy, signed out", () => {
    beforeEach(() => __resetShareCopyRateLimitForTests());

    it("gives two visitors a count each", async () => {
      const app = productionShapedApp((a) => {
        a.use((req, _res, next) => {
          req.isAuthenticated = (() => false) as typeof req.isAuthenticated;
          next();
        });
        a.use(shareCopyRouter);
      });
      // The limit is taken before the lookup, so an unknown slug still counts.
      const path = `/share-copy/t1742-${randomUUID()}/copy_link`;
      for (let i = 0; i < 60; i++) assert.notEqual((await asVisitor(request(app).get(path), "198.51.100.3")).status, 429);
      assert.equal((await asVisitor(request(app).get(path), "198.51.100.3")).status, 429, "one visitor still fills their own count");
      assert.notEqual((await asVisitor(request(app).get(path), "198.51.100.4")).status, 429, "a second visitor is not refused by the first one's count");
    });
  });

  it("no API server source file reads req.ip (use ipFromRequest)", () => {
    const srcRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
          if (name !== "__tests__" && name !== "node_modules") walk(path);
          continue;
        }
        if (!/\.(ts|tsx|mts|cts|js|mjs)$/.test(name) || /\.test\./.test(name)) continue;
        readFileSync(path, "utf8").split("\n").forEach((line, i) => {
          if (/\breq\??\.ip\b/.test(line)) offenders.push(`${relative(srcRoot, path)}:${i + 1}`);
        });
      }
    };
    walk(srcRoot);
    assert.deepEqual(offenders, [], "read the caller's address with ipFromRequest(req), never req.ip");
  });
});
