import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scanSource, scanTree } from "../check-pricing-route.mjs";

const at = "artifacts/overhype-me/src/pages/Anything.tsx";
const caught = (line, rel = at) => scanSource(rel, line).length === 1;

describe("a Pricing or checkout address is written in one place", () => {
  it("catches every way one gets written", () => {
    for (const line of [
      `<Link href="/pricing">Go Legendary</Link>`,
      `<a href='/pricing#credits'>More</a>`,
      `setLocation("/pricing")`,
      `pageNavigation.go("/pricing")`,
      "window.location.assign(`/checkout?price=${id}`)",
      "window.location.href = `/checkout?${query}`",
      "go(`${BASE_URL}pricing`)",
      "go(`${origin}/checkout?price=1`)",
      `go(import.meta.env.BASE_URL + "pricing")`,
      `const to = wants ? "/pricing" : "/profile";`,
      `navigate("/pricing/")`,
    ]) assert.ok(caught(line), line);
  });

  it("leaves alone what is not one", () => {
    for (const line of [
      `fetch("/api/stripe/checkout", {})`,
      "fetch(`${BASE_URL}api/stripe/checkout/confirm`)",
      `import { checkoutHref } from "@/components/checkout/checkoutFlow";`,
      `import x from "./pricingPlans";`,
      `params.get("checkout")`,
      `const to = pricingHrefHere();`,
      `// goes to "/pricing"`,
      `/* "/pricing" */`,
      `<Link href="/pricing-history">`,
    ]) assert.ok(!caught(line), line);
  });

  it("allows only the module, generated help and the admin console", () => {
    const line = `const p = "/pricing";`;
    for (const rel of ["lib/pricingRoute.ts", "generated/memberHelp/content/x.ts", "pages/admin/billing.tsx", "components/admin/X.tsx"]) {
      assert.ok(!caught(line, `artifacts/overhype-me/src/${rel}`), rel);
    }
    assert.ok(caught(line, "artifacts/overhype-me/src/lib/pricingRouteOther.ts"));
  });

  it("allows the routes' own declarations in App.tsx, and nothing else there", () => {
    const app = "artifacts/overhype-me/src/App.tsx";
    const route = `        <Route path="/pricing" component={Pricing} />`;
    assert.ok(!caught(route, app));
    assert.ok(caught(route), "in any other file");
    assert.ok(caught(`<Link href="/pricing">Upgrade</Link>`, app));
  });

  it("holds in the tree today", () => {
    const { files, violations } = scanTree();
    assert.ok(files > 100);
    assert.deepEqual(violations, []);
  });
});
