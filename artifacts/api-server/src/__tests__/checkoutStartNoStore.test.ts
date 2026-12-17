/**
 * Both purchase starts answer Cache-Control: no-store (PLAN_OWN_CHECKOUT_PAGE.md,
 * Phase 1, C5). Each will answer a checkout session's payment secret once the
 * embedded form ships (Phase 2), so neither response may be kept by a browser
 * or proxy. The membership start was already on the app's no-store list; the
 * credit-pack start was not. The header is set before authentication, so an
 * anonymous request shows it.
 */
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { createApp } from "../app.js";

describe("purchase starts are never cached", () => {
  const server = createApp().listen(0);
  after(() => new Promise<void>((done) => server.close(() => done())));

  for (const path of ["/api/stripe/checkout", "/api/stripe/credit-pack/checkout"]) {
    it(`POST ${path} answers no-store`, async () => {
      const res = await request(server).post(path).send({ priceId: "price_x" });
      assert.equal(res.headers["cache-control"], "no-store", `status ${res.status}`);
    });
  }
});
