/**
 * The cost inventory check (launch Phase 11, increment 3; Issue #1460): a
 * planted vendor credential or SDK the inventory does not name fails it; the
 * inventory's own vendors and NOT_A_COST entries pass.
 *
 * Run with tsx (the check imports the TypeScript inventory):
 *   pnpm --filter @workspace/api-server exec tsx --test ../../scripts/__tests__/check-cost-inventory.test.mjs
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { credentialsIn, unnamed, vendorPackagesIn } from "../check-cost-inventory.mjs";

describe("check-cost-inventory", () => {
  it("reads every way a credential is read, and only credential-shaped names", () => {
    const text = `const a = process.env.ACME_API_KEY; const b = process.env["ACME_SECRET"]; const c = import.meta.env.VITE_ACME_TOKEN; const d = process.env.LOG_LEVEL;`;
    assert.deepEqual(credentialsIn(text).sort(), ["ACME_API_KEY", "ACME_SECRET", "VITE_ACME_TOKEN"]);
  });

  it("fails on a planted new vendor credential", () => {
    const problems = unnamed({ credentials: [{ name: "TWILIO_AUTH_TOKEN", where: "artifacts/api-server/src/lib/sms.ts" }], packages: [] });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /TWILIO_AUTH_TOKEN/);
  });

  it("fails on a planted vendor SDK dependency", () => {
    const pkgs = vendorPackagesIn({ dependencies: { twilio: "^5.0.0", express: "^5.0.0" } });
    assert.deepEqual(pkgs, ["twilio"]);
    assert.equal(unnamed({ credentials: [], packages: pkgs.map((name) => ({ name, where: "artifacts/api-server/package.json" })) }).length, 1);
  });

  it("passes the inventory's vendors, prefixes and not-a-cost entries", () => {
    const credentials = ["FAL_KEY", "OPENAI_ADMIN_KEY", "STRIPE_SECRET_KEY_LIVE", "RESEND_API_KEY_PROD", "VITE_SENTRY_DSN", "CRON_SECRET", "GOOGLE_CLIENT_SECRET", "AI_INTEGRATIONS_ANTHROPIC_API_KEY"]
      .map((name) => ({ name, where: "x" }));
    const packages = ["@fal-ai/client", "openai", "stripe", "@sentry/node", "posthog-js", "@replit/vite-plugin-cartographer", "@anthropic-ai/sdk"].map((name) => ({ name, where: "x" }));
    assert.deepEqual(unnamed({ credentials, packages }), []);
  });
});
