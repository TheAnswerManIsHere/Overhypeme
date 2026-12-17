import test from "node:test";
import assert from "node:assert/strict";

import { findBreaches, findCatalogueBreaches } from "../check-provider-seams.mjs";

test("a value import, a client built by hand, and a provider host are each refused, by line", () => {
  const hits = findBreaches('import OpenAI from "openai";\nimport { fal } from "@fal-ai/client";\nconst c = new OpenAI({});\nawait fetch("https://queue.fal.run/x");\nawait fetch("https://api.openai.com/v1/x");\n');
  assert.deepEqual(hits.map((h) => h.line), [1, 2, 3, 4, 5]);
});

test("type imports and calls through the controlled getters pass", () => {
  assert.deepEqual(findBreaches('import type OpenAI from "openai";\nconst c = getOpenAIClient();\nawait fal.subscribe("fal-ai/x", {});\n'), []);
});

test("a host that only ends in fal.run is not mistaken for one", () => {
  assert.deepEqual(findBreaches('const u = "https://myfal.run/x";\n'), []);
});

test("a Stripe catalogue list or write is refused by line; a retrieve is not (Phase 17, Plan 2, B5)", () => {
  const hits = findCatalogueBreaches('await stripe.prices.list({ limit: 100 });\nawait stripe.products.update("prod_x", {});\nawait stripe.paymentLinks.list();\nawait stripe.prices.retrieve("price_x");\nawait stripe.products.retrieve("prod_x");\n');
  assert.deepEqual(hits.map((h) => h.line), [1, 2, 3]);
});
